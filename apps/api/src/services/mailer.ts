import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';

export type SmtpEncryption = 'smtps' | 'starttls' | 'none';

export interface SmtpEventsConfig {
  verification: boolean;
  newOrderRestaurant: boolean;
  newOrderCustomer: boolean;
  orderReadyCustomer: boolean;
  contactAlert: boolean;
  contactAutoReply: boolean;
  newsletterAlert: boolean;
  newsletterWelcome: boolean;
}

export interface SmtpConfig {
  enabled: boolean;
  host: string;
  port: number;
  encryption: SmtpEncryption;
  username: string;
  password: string;
  passwordSource: 'database' | 'env' | 'none';
  hasPassword: boolean;
  fromAddress: string;
  fromName: string;
  replyTo: string;
  notifyEmail: string;
  events: SmtpEventsConfig;
}

export type PublicSmtpView = Omit<SmtpConfig, 'password'>;

export interface SmtpSaveInput {
  enabled?: boolean;
  host?: string;
  port?: number;
  encryption?: SmtpEncryption;
  username?: string;
  password?: string;
  clearPassword?: boolean;
  fromAddress?: string;
  fromName?: string;
  replyTo?: string;
  notifyEmail?: string;
  events?: Partial<SmtpEventsConfig>;
}

const DEFAULT_EVENTS: SmtpEventsConfig = {
  verification: true,
  newOrderRestaurant: true,
  newOrderCustomer: true,
  orderReadyCustomer: true,
  contactAlert: true,
  contactAutoReply: true,
  newsletterAlert: true,
  newsletterWelcome: true,
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidEmail(email: string): boolean {
  return email.length > 3 && email.length <= 254 && !/[\r\n\0]/.test(email) && EMAIL_PATTERN.test(email);
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function encodeMimeHeader(value: string): string {
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

function mailCryptoKey(): Buffer {
  return crypto.createHash('sha256').update(`adarsha-smtp:${config.jwtSecret}`).digest();
}

export function encryptMailSecret(plaintext: string): string {
  if (!plaintext) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', mailCryptoKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptMailSecret(stored: string): string {
  if (!stored) return '';
  if (!stored.startsWith('enc:v1:')) return stored;
  const parts = stored.split(':');
  if (parts.length !== 5) return '';
  try {
    const iv = Buffer.from(parts[2], 'hex');
    const tag = Buffer.from(parts[3], 'hex');
    const data = Buffer.from(parts[4], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', mailCryptoKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export interface SmtpMessageOptions {
  host: string;
  port: number;
  encryption: SmtpEncryption;
  username: string;
  password: string;
  fromAddress: string;
  fromName: string;
  replyTo?: string;
  to: string;
  subject: string;
  html: string;
  timeoutMs?: number;
  rejectUnauthorized?: boolean;
  socket?: net.Socket | tls.TLSSocket;
}

function createLineReader(socket: net.Socket | tls.TLSSocket, timeoutMs: number) {
  let buffer = '';
  let closed = false;
  let failure: Error | null = null;
  const waiters: Array<{
    resolve: (line: string) => void;
    reject: (err: Error) => void;
  }> = [];

  const flushError = (err: Error) => {
    failure = err;
    while (waiters.length > 0) {
      waiters.shift()!.reject(err);
    }
  };

  socket.setEncoding('utf8');
  socket.setTimeout(timeoutMs);

  const onData = (chunk: string) => {
    buffer += chunk;
    while (waiters.length > 0) {
      const idx = buffer.indexOf('\n');
      if (idx === -1) break;
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      waiters.shift()!.resolve(line);
    }
  };
  const onTimeout = () => flushError(new Error('SMTP connection timed out'));
  const onError = (err: Error) => flushError(err);
  const onClose = () => {
    closed = true;
    flushError(new Error('SMTP connection closed unexpectedly'));
  };

  socket.on('data', onData);
  socket.on('timeout', onTimeout);
  socket.on('error', onError);
  socket.on('close', onClose);

  const nextLine = (): Promise<string> => {
    const idx = buffer.indexOf('\n');
    if (idx !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      return Promise.resolve(line);
    }
    if (failure) return Promise.reject(failure);
    if (closed) return Promise.reject(new Error('SMTP socket closed'));
    return new Promise((resolve, reject) => {
      waiters.push({ resolve, reject });
    });
  };

  const expect = async (codes: number[], label: string): Promise<string> => {
    const lines: string[] = [];
    while (true) {
      const line = await nextLine();
      lines.push(line);
      if (/^\d{3}(?:\s|$)/.test(line)) {
        const code = Number(line.slice(0, 3));
        if (!codes.includes(code)) {
          throw new Error(`${label} failed: ${lines.join(' ')}`);
        }
        return lines.join('\n');
      }
      if (!/^\d{3}-/.test(line)) {
        throw new Error(`${label} invalid SMTP response: ${line}`);
      }
    }
  };

  const cmd = async (command: string, codes: number[], label: string): Promise<string> => {
    await new Promise<void>((resolve, reject) => {
      socket.write(`${command}\r\n`, 'utf8', (err) => (err ? reject(err) : resolve()));
    });
    return expect(codes, label);
  };

  const detach = () => {
    socket.off('data', onData);
    socket.off('timeout', onTimeout);
    socket.off('error', onError);
    socket.off('close', onClose);
  };

  return { expect, cmd, detach };
}

export async function sendSmtpRaw(opts: SmtpMessageOptions): Promise<void> {
  for (const field of [opts.host, opts.username, opts.fromAddress, opts.to, opts.replyTo ?? '']) {
    if (field && /[\r\n\0]/.test(field)) {
      throw new Error('Invalid control character in SMTP header field');
    }
  }
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const rejectUnauthorized = opts.rejectUnauthorized !== false;
  const encryption: SmtpEncryption =
    opts.encryption === 'smtps' || opts.encryption === 'starttls' || opts.encryption === 'none'
      ? opts.encryption
      : opts.port === 465
        ? 'smtps'
        : 'starttls';

  let socket: net.Socket | tls.TLSSocket =
    opts.socket ??
    (encryption === 'smtps'
      ? tls.connect({
          host: opts.host,
          port: opts.port,
          servername: opts.host,
          rejectUnauthorized,
        })
      : net.connect({ host: opts.host, port: opts.port }));

  if (!opts.socket) {
    await new Promise<void>((resolve, reject) => {
      const connectEvent = encryption === 'smtps' ? 'secureConnect' : 'connect';
      const onOk = () => {
        socket.off('error', onErr);
        resolve();
      };
      const onErr = (err: Error) => {
        socket.off(connectEvent, onOk);
        reject(err);
      };
      socket.once(connectEvent, onOk);
      socket.once('error', onErr);
    });
  }

  let io = createLineReader(socket, timeoutMs);
  try {
    await io.expect([220], 'greeting');
    await io.cmd('EHLO adarsha.jp', [250], 'EHLO');

    if (encryption === 'starttls') {
      await io.cmd('STARTTLS', [220], 'STARTTLS');
      io.detach();
      socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const tlsSock = tls.connect(
          {
            socket,
            servername: opts.host,
            rejectUnauthorized,
          },
          () => resolve(tlsSock),
        );
        tlsSock.once('error', reject);
      });
      io = createLineReader(socket, timeoutMs);
      await io.cmd('EHLO adarsha.jp', [250], 'EHLO');
    }

    if (opts.username && opts.password) {
      await io.cmd('AUTH LOGIN', [334], 'AUTH');
      await io.cmd(Buffer.from(opts.username, 'utf8').toString('base64'), [334], 'AUTH');
      await io.cmd(Buffer.from(opts.password, 'utf8').toString('base64'), [235], 'AUTH');
    }

    await io.cmd(`MAIL FROM:<${opts.fromAddress}>`, [250], 'MAIL FROM');
    await io.cmd(`RCPT TO:<${opts.to}>`, [250, 251], 'RCPT TO');
    await io.cmd('DATA', [354], 'DATA');

    const body = opts.html.replace(/\r\n|\r|\n/g, '\r\n').replace(/^\./gm, '..');
    const msgId = `<${crypto.randomBytes(12).toString('hex')}@adarsha.jp>`;
    const headers = [
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: ${msgId}`,
      `From: ${encodeMimeHeader(opts.fromName)} <${opts.fromAddress}>`,
      `To: <${opts.to}>`,
      ...(opts.replyTo && isValidEmail(opts.replyTo) ? [`Reply-To: <${opts.replyTo}>`] : []),
      `Subject: ${encodeMimeHeader(opts.subject)}`,
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: 8bit',
    ].join('\r\n');

    await io.cmd(`${headers}\r\n\r\n${body}\r\n.`, [250], 'message');
    await io.cmd('QUIT', [221], 'QUIT').catch(() => undefined);
  } finally {
    io.detach();
    socket.destroy();
  }
}

export async function getSmtpConfig(): Promise<SmtpConfig> {
  const [secretRow, settingsRow] = await Promise.all([
    prisma.appSecret.findUnique({ where: { id: 'SMTP_SETTINGS' } }).catch(() => null),
    prisma.settings.findFirst({ select: { email: true } }).catch(() => null),
  ]);

  let dbCfg: Record<string, unknown> = {};
  if (secretRow?.publicKey) {
    try {
      const parsed = JSON.parse(secretRow.publicKey);
      if (parsed && typeof parsed === 'object') dbCfg = parsed as Record<string, unknown>;
    } catch {
      dbCfg = {};
    }
  }

  const dbPass = secretRow?.privateKey ? decryptMailSecret(secretRow.privateKey) : '';
  const envPass = config.mail.password;
  const storeEmail =
    settingsRow?.email && isValidEmail(settingsRow.email.trim()) ? settingsRow.email.trim() : 'info@adarsha.jp';

  const port = Number(dbCfg.port) || config.mail.port || 465;
  const rawEnc = String(dbCfg.encryption || config.mail.encryption || (port === 587 ? 'starttls' : 'smtps')).toLowerCase();
  const encryption: SmtpEncryption =
    rawEnc === 'smtps' || rawEnc === 'starttls' || rawEnc === 'none'
      ? rawEnc
      : port === 465
        ? 'smtps'
        : 'starttls';

  const host = String(dbCfg.host || config.mail.host || 'smtp.hostinger.com').trim() || 'smtp.hostinger.com';
  const username = String(dbCfg.username || config.mail.username || 'info@adarsha.jp').trim();
  const fromAddress = String(dbCfg.fromAddress || config.mail.fromAddress || username || 'info@adarsha.jp').trim();
  const fromName = String(dbCfg.fromName || config.mail.fromName || 'アダルサ (Adarsha)').trim() || 'アダルサ (Adarsha)';
  const replyTo = String(dbCfg.replyTo || fromAddress || storeEmail).trim();
  const notifyEmail = String(dbCfg.notifyEmail || config.mail.notifyAddress || storeEmail || fromAddress).trim();

  const dbEvents = (dbCfg.events && typeof dbCfg.events === 'object' ? dbCfg.events : {}) as Record<string, unknown>;
  const events: SmtpEventsConfig = {
    verification: dbEvents.verification !== undefined ? Boolean(dbEvents.verification) : DEFAULT_EVENTS.verification,
    newOrderRestaurant:
      dbEvents.newOrderRestaurant !== undefined ? Boolean(dbEvents.newOrderRestaurant) : DEFAULT_EVENTS.newOrderRestaurant,
    newOrderCustomer:
      dbEvents.newOrderCustomer !== undefined ? Boolean(dbEvents.newOrderCustomer) : DEFAULT_EVENTS.newOrderCustomer,
    orderReadyCustomer:
      dbEvents.orderReadyCustomer !== undefined ? Boolean(dbEvents.orderReadyCustomer) : DEFAULT_EVENTS.orderReadyCustomer,
    contactAlert: dbEvents.contactAlert !== undefined ? Boolean(dbEvents.contactAlert) : DEFAULT_EVENTS.contactAlert,
    contactAutoReply:
      dbEvents.contactAutoReply !== undefined ? Boolean(dbEvents.contactAutoReply) : DEFAULT_EVENTS.contactAutoReply,
    newsletterAlert:
      dbEvents.newsletterAlert !== undefined ? Boolean(dbEvents.newsletterAlert) : DEFAULT_EVENTS.newsletterAlert,
    newsletterWelcome:
      dbEvents.newsletterWelcome !== undefined ? Boolean(dbEvents.newsletterWelcome) : DEFAULT_EVENTS.newsletterWelcome,
  };

  const password = dbPass || envPass;
  const passwordSource: 'database' | 'env' | 'none' = dbPass ? 'database' : envPass ? 'env' : 'none';
  const enabled = dbCfg.enabled !== undefined ? Boolean(dbCfg.enabled) : true;

  return {
    enabled,
    host,
    port,
    encryption,
    username,
    password,
    passwordSource,
    hasPassword: Boolean(password),
    fromAddress,
    fromName,
    replyTo,
    notifyEmail,
    events,
  };
}

export async function getPublicSmtpView(): Promise<PublicSmtpView> {
  const { password: _password, ...rest } = await getSmtpConfig();
  return rest;
}

export async function saveSmtpConfig(input: SmtpSaveInput): Promise<PublicSmtpView> {
  const current = await getSmtpConfig();
  const existingRow = await prisma.appSecret.findUnique({ where: { id: 'SMTP_SETTINGS' } }).catch(() => null);

  const host = (input.host ?? current.host).trim();
  const port = input.port ?? current.port;
  const encryption = input.encryption ?? current.encryption;
  const username = (input.username ?? current.username).trim();
  const fromAddress = (input.fromAddress ?? current.fromAddress).trim() || username || 'info@adarsha.jp';
  const fromName = (input.fromName ?? current.fromName).trim() || 'アダルサ (Adarsha)';
  const replyTo = (input.replyTo ?? current.replyTo).trim() || fromAddress;
  const notifyEmail = (input.notifyEmail ?? current.notifyEmail).trim() || fromAddress;

  const publicPayload = {
    enabled: input.enabled ?? current.enabled,
    host,
    port,
    encryption,
    username,
    fromAddress,
    fromName,
    replyTo,
    notifyEmail,
    events: {
      ...current.events,
      ...(input.events ?? {}),
    },
  };

  let privateKey = existingRow?.privateKey ?? '';
  if (input.clearPassword) {
    privateKey = '';
  } else if (input.password && input.password.trim() !== '') {
    privateKey = encryptMailSecret(input.password.trim());
  }

  await prisma.appSecret.upsert({
    where: { id: 'SMTP_SETTINGS' },
    create: {
      id: 'SMTP_SETTINGS',
      publicKey: JSON.stringify(publicPayload),
      privateKey,
    },
    update: {
      publicKey: JSON.stringify(publicPayload),
      privateKey,
    },
  });

  return getPublicSmtpView();
}

function buildEmailLayout(heading: string, badge: string, bodyHtml: string, senderEmail = 'info@adarsha.jp'): string {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(heading)}</title>
<style>
  body { margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Hiragino Sans", "Noto Sans JP", sans-serif; background-color: #faf7f2; color: #2a2321; line-height: 1.65; }
  .email-container { max-width: 580px; margin: 28px auto; background: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 8px 28px rgba(43,22,9,0.08); border: 1px solid #eadfce; }
  .header { background: linear-gradient(135deg, #3c1c0d 0%, #8a3516 100%); padding: 28px 24px; text-align: center; color: #ffffff; }
  .badge { display: inline-block; padding: 4px 12px; border-radius: 9999px; background: rgba(242,168,59,0.2); border: 1px solid rgba(255,217,191,0.35); color: #ffd9bf; font-size: 11px; font-weight: 700; letter-spacing: 0.1em; margin-bottom: 10px; }
  .header h1 { margin: 0; font-size: 21px; letter-spacing: 0.04em; font-weight: 800; }
  .content { padding: 28px 26px; font-size: 15px; }
  .box { background: #fffaf3; border: 1px solid #f2dfc8; border-radius: 12px; padding: 16px 18px; margin: 18px 0; }
  .btn { display: inline-block; background: #b5451b; color: #ffffff !important; text-decoration: none; padding: 12px 28px; border-radius: 9999px; font-weight: 700; font-size: 14px; }
  .meta-table { width: 100%; border-collapse: collapse; font-size: 14px; }
  .meta-table td { padding: 7px 0; border-bottom: 1px solid #f3ece2; vertical-align: top; }
  .meta-table td:first-child { color: #7a6a5c; width: 34%; font-weight: 600; }
  .footer { background: #f7f1e7; padding: 18px 24px; text-align: center; font-size: 12px; color: #6e5f52; border-top: 1px solid #eadfce; }
</style>
</head>
<body>
<div class="email-container">
  <div class="header">
    <div class="badge">${escapeHtml(badge)}</div>
    <h1>${escapeHtml(heading)}</h1>
  </div>
  <div class="content">${bodyHtml}</div>
  <div class="footer">
    <strong>本格インド・ネパール料理 アダルサ (ADARSHA)</strong><br>
    東京都・千葉県・神奈川県にて展開中 / Contact: ${escapeHtml(senderEmail)}
  </div>
</div>
</body>
</html>`;
}

export async function sendMail(opts: {
  to: string;
  subject: string;
  html: string;
  replyTo?: string;
  override?: SmtpSaveInput;
  forceSend?: boolean;
  throwOnError?: boolean;
  timeoutMs?: number;
}): Promise<boolean> {
  if (!isValidEmail(opts.to)) return false;
  const smtp = await getSmtpConfig();
  const host = (opts.override?.host ?? smtp.host).trim();
  const port = opts.override?.port ?? smtp.port;
  const encryption = opts.override?.encryption ?? smtp.encryption;
  const username = (opts.override?.username ?? smtp.username).trim();
  const password = opts.override?.password?.trim() ? opts.override.password.trim() : smtp.password;
  const fromAddress = (opts.override?.fromAddress ?? smtp.fromAddress).trim() || username;
  const fromName = (opts.override?.fromName ?? smtp.fromName).trim() || 'アダルサ (Adarsha)';
  const replyTo = (opts.replyTo ?? opts.override?.replyTo ?? smtp.replyTo ?? fromAddress).trim();
  const enabled = opts.forceSend ? true : (opts.override?.enabled ?? smtp.enabled);

  if (!enabled) return false;
  if (!host || !fromAddress || (!password && encryption !== 'none')) {
    if (opts.throwOnError) {
      throw new Error('SMTPパスワードまたはホスト設定が未入力です。');
    }
    return false;
  }

  try {
    await sendSmtpRaw({
      host,
      port,
      encryption,
      username,
      password,
      fromAddress,
      fromName,
      replyTo,
      to: opts.to,
      subject: opts.subject,
      html: opts.html,
      timeoutMs: opts.timeoutMs ?? 8000,
    });
    return true;
  } catch (err) {
    logger.warn({ err, subject: opts.subject }, 'SMTP mail send failed');
    if (opts.throwOnError) throw err;
    return false;
  }
}

export async function sendSmtpTestEmail(
  input: SmtpSaveInput & { to?: string },
  fallbackEmail: string,
): Promise<{ ok: boolean; to?: string; message: string }> {
  const smtp = await getSmtpConfig();
  const to = String(input.to || smtp.notifyEmail || fallbackEmail || smtp.fromAddress).trim();
  if (!isValidEmail(to)) {
    return { ok: false, message: '送信先テストメールアドレスの形式が正しくありません。' };
  }
  const host = (input.host ?? smtp.host).trim();
  const port = input.port ?? smtp.port;
  const encryption = input.encryption ?? smtp.encryption;
  const fromAddress = (input.fromAddress ?? smtp.fromAddress).trim() || 'info@adarsha.jp';
  const html = buildEmailLayout(
    'SMTP メール通知テスト',
    'SMTP CONNECTION TEST',
    `<p>アダルサ管理画面からのSMTPテストメールです。</p>
    <div class="box"><table class="meta-table">
      <tr><td>SMTPホスト</td><td>${escapeHtml(host)}:${port}</td></tr>
      <tr><td>暗号化方式</td><td>${escapeHtml(encryption.toUpperCase())}</td></tr>
      <tr><td>送信元</td><td>${escapeHtml(fromAddress)}</td></tr>
      <tr><td>送信日時</td><td>${escapeHtml(new Date().toISOString())}</td></tr>
    </table></div>
    <p>このメールが届いていれば、SMTP設定は正常に動作しています。</p>`,
    fromAddress,
  );
  try {
    await sendMail({
      to,
      subject: '【アダルサ】SMTP メール通知テスト',
      html,
      override: input,
      forceSend: true,
      throwOnError: true,
      timeoutMs: 15_000,
    });
    return { ok: true, to, message: `${to} 宛にテストメールを送信しました。` };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `送信エラー: ${detail}` };
  }
}

export async function notifyMemberWelcome(params: { email: string; name: string }): Promise<void> {
  const smtp = await getSmtpConfig();
  if (!smtp.enabled || !smtp.events.verification || !isValidEmail(params.email)) return;
  const body = `<p>${escapeHtml(params.name || 'お客様')} 様</p>
    <p>アダルサ会員登録ありがとうございます。ログイン後、テイクアウト・デリバリーのご注文やポイント・スタンプ特典をご利用いただけます。</p>
    <p style="text-align:center;margin:24px 0;"><a class="btn" href="https://adarsha.jp/account" target="_blank">マイページを見る</a></p>`;
  await sendMail({
    to: params.email,
    subject: '【アダルサ】会員登録ありがとうございます',
    html: buildEmailLayout('アダルサへようこそ', 'MEMBER WELCOME', body, smtp.fromAddress),
  });
}

export async function notifyContactSubmission(
  msg: {
    name: string;
    email: string;
    phone?: string;
    type: string;
    message: string;
    date?: Date | null;
    guests?: number | null;
  },
  isNewsletter: boolean,
): Promise<void> {
  const smtp = await getSmtpConfig();
  if (!smtp.enabled) return;

  if (isNewsletter) {
    if (smtp.events.newsletterWelcome && isValidEmail(msg.email)) {
      const body = '<p>アダルサ ニュースレター（SPICE CLUB）へのご登録ありがとうございます。</p>'
        + '<p>季節限定メニューのご案内や限定特典、お得なイベント情報をメールでお届けいたします。</p>';
      await sendMail({
        to: msg.email,
        subject: '【アダルサ】ニュースレターのご登録ありがとうございます',
        html: buildEmailLayout('ニュースレターご登録ありがとうございます', 'NEWSLETTER', body, smtp.fromAddress),
      });
    }
    if (smtp.events.newsletterAlert && isValidEmail(smtp.notifyEmail)) {
      const body = '<p>ホームページのニュースレターフォームから新規登録がありました。</p>'
        + `<div class="box"><table class="meta-table"><tr><td>メールアドレス</td><td>${escapeHtml(msg.email)}</td></tr></table></div>`;
      await sendMail({
        to: smtp.notifyEmail,
        subject: `【アダルサ】ニュースレター新規登録: ${msg.email}`,
        html: buildEmailLayout('ニュースレター新規購読', 'NEW SUBSCRIBER', body, smtp.fromAddress),
      });
    }
    return;
  }

  const typeLabels: Record<string, string> = {
    RESERVATION: 'オンライン席予約',
    CATERING: 'ケータリングのご相談',
    FEEDBACK: 'ご意見・ご感想',
    GENERAL: 'お問い合わせ',
  };
  const typeJa = typeLabels[msg.type] || 'お問い合わせ';
  const msgHtml = escapeHtml(msg.message).replace(/\n/g, '<br>');
  const storeMatch = msg.message.match(/【ご予約希望店舗:\s*([^】]+)】/);
  const reservedStore = storeMatch ? storeMatch[1].trim() : '';
  const dateFormatted = msg.date
    ? msg.date.toLocaleString('ja-JP', {
        timeZone: 'Asia/Tokyo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

  if (smtp.events.contactAlert && isValidEmail(smtp.notifyEmail)) {
    const storeRow = reservedStore ? `<tr><td>予約店舗</td><td><strong>${escapeHtml(reservedStore)}</strong></td></tr>` : '';
    const dateRow = dateFormatted ? `<tr><td>希望日時</td><td><strong>${escapeHtml(dateFormatted)}</strong></td></tr>` : '';
    const guestsRow = msg.guests ? `<tr><td>人数</td><td><strong>${msg.guests}名様</strong></td></tr>` : '';
    const phoneRow = msg.phone ? `<tr><td>お電話</td><td>${escapeHtml(msg.phone)}</td></tr>` : '';
    const body = `<p>${escapeHtml(typeJa)}フォームから新しいメッセージが届きました。</p>
      <div class="box"><table class="meta-table">
        <tr><td>種別</td><td><strong>${escapeHtml(typeJa)}</strong></td></tr>
        ${storeRow}
        <tr><td>お名前</td><td>${escapeHtml(msg.name)}</td></tr>
        <tr><td>メール</td><td>${escapeHtml(msg.email)}</td></tr>
        ${phoneRow}${dateRow}${guestsRow}
        <tr><td>内容</td><td>${msgHtml}</td></tr>
      </table></div>`;
    const subjectDetail =
      msg.type === 'RESERVATION' && (reservedStore || dateFormatted || msg.guests)
        ? `（${[reservedStore, dateFormatted, msg.guests ? `${msg.guests}名` : ''].filter(Boolean).join(' / ')}）`
        : `（${msg.name} 様）`;
    await sendMail({
      to: smtp.notifyEmail,
      subject: `【アダルサ】${typeJa}: ${msg.name} 様${subjectDetail}`,
      html: buildEmailLayout(`新規${typeJa}`, msg.type === 'RESERVATION' ? 'RESERVATION ALERT' : 'CONTACT ALERT', body, smtp.fromAddress),
      replyTo: isValidEmail(msg.email) ? msg.email : smtp.replyTo,
    });
  }

  if (smtp.events.contactAutoReply && isValidEmail(msg.email)) {
    const summaryRows = [
      reservedStore ? `<tr><td>ご予約店舗</td><td>${escapeHtml(reservedStore)}</td></tr>` : '',
      dateFormatted ? `<tr><td>ご希望日時</td><td>${escapeHtml(dateFormatted)}</td></tr>` : '',
      msg.guests ? `<tr><td>人数</td><td>${msg.guests}名様</td></tr>` : '',
    ]
      .filter(Boolean)
      .join('');
    const body = `<p>${escapeHtml(msg.name)} 様</p>
      <p>この度はアダルサへ「${escapeHtml(typeJa)}」をお送りいただき、誠にありがとうございます。</p>
      <p>内容を確認のうえ、担当者より折り返しご連絡いたします。お急ぎの場合はお電話にてお問い合わせください。</p>
      ${summaryRows ? `<div class="box"><table class="meta-table">${summaryRows}</table></div>` : ''}
      <div class="box"><strong>送信内容の控え</strong><br>${msgHtml}</div>`;
    await sendMail({
      to: msg.email,
      subject: `【アダルサ】${typeJa}を受け付けました`,
      html: buildEmailLayout(`${typeJa}を受け付けました`, msg.type === 'RESERVATION' ? 'RESERVATION RECEIVED' : 'AUTO REPLY', body, smtp.fromAddress),
    });
  }
}

function formatDeliveryAddress(addr: unknown): string {
  if (!addr) return '';
  if (typeof addr === 'string') return addr.trim();
  if (typeof addr !== 'object') return '';
  const a = addr as Record<string, unknown>;
  return [a.postalCode ? `〒${String(a.postalCode)}` : '', a.prefecture, a.city, a.line1, a.building]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean)
    .join(' ');
}

export async function notifyNewOrderEmails(order: {
  number: number;
  token: string;
  fulfillment: string;
  customerName: string;
  phone: string;
  email?: string | null;
  note?: string | null;
  pickupAt: Date;
  storeName?: string | null;
  tableNumber?: string | null;
  deliveryAddress?: unknown;
  grandTotal: number;
  items: Array<{ nameEn?: string; nameJa?: string | null; quantity: number; lineTotal: number }>;
}): Promise<void> {
  const smtp = await getSmtpConfig();
  if (!smtp.enabled) return;

  const numLabel = `#${String(order.number).padStart(3, '0')}`;
  const fulfillMap: Record<string, string> = {
    PICKUP: 'テイクアウト',
    DELIVERY: 'デリバリー',
    DINE_IN: '店内飲食',
  };
  const fulfillJa = fulfillMap[order.fulfillment] || 'ご注文';
  const storeName = order.storeName?.trim() || 'アダルサ';
  const grandTotal = order.grandTotal.toLocaleString('ja-JP');
  const timeStr = order.pickupAt.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
  const deliveryAddrText = order.fulfillment === 'DELIVERY' ? formatDeliveryAddress(order.deliveryAddress) : '';
  const deliveryAddrRow = deliveryAddrText ? `<tr><td>お届け先</td><td>${escapeHtml(deliveryAddrText)}</td></tr>` : '';
  const itemsRows = order.items
    .map(
      (line) =>
        `<tr><td>${escapeHtml(line.nameJa || line.nameEn || '商品')} × ${line.quantity}</td><td style="text-align:right;font-weight:700;">¥${line.lineTotal.toLocaleString('ja-JP')}</td></tr>`,
    )
    .join('');

  if (smtp.events.newOrderRestaurant && isValidEmail(smtp.notifyEmail)) {
    const typeText = `${fulfillJa}${order.tableNumber ? ` (席: ${order.tableNumber})` : ''}`;
    const noteRow = order.note ? `<tr><td>備考</td><td>${escapeHtml(order.note).replace(/\n/g, '<br>')}</td></tr>` : '';
    const adminBody = `<p>新しいオンライン注文が入りました。</p>
      <div class="box"><table class="meta-table">
        <tr><td>注文番号</td><td><strong>${numLabel}</strong></td></tr>
        <tr><td>種別</td><td>${escapeHtml(typeText)}</td></tr>
        <tr><td>店舗</td><td>${escapeHtml(storeName)}</td></tr>
        <tr><td>お名前</td><td>${escapeHtml(order.customerName)}</td></tr>
        <tr><td>お電話</td><td>${escapeHtml(order.phone)}</td></tr>
        <tr><td>希望日時</td><td>${escapeHtml(timeStr)}</td></tr>
        ${deliveryAddrRow}
        <tr><td>合計金額</td><td><strong style="color:#b5451b;font-size:17px;">¥${grandTotal}</strong></td></tr>
        ${noteRow}
      </table></div>
      ${itemsRows ? `<div class="box"><table class="meta-table">${itemsRows}</table></div>` : ''}`;
    await sendMail({
      to: smtp.notifyEmail,
      subject: `【新規注文 ${numLabel}】${fulfillJa} - ${storeName} (¥${grandTotal})`,
      html: buildEmailLayout(`新規注文受付 ${numLabel}`, 'NEW ORDER ALERT', adminBody, smtp.fromAddress),
      replyTo: order.email && isValidEmail(order.email) ? order.email : smtp.replyTo,
    });
  }

  if (smtp.events.newOrderCustomer && order.email && isValidEmail(order.email)) {
    const trackUrl = `https://adarsha.jp/order/status/${encodeURIComponent(order.token)}`;
    const custBody = `<p>${escapeHtml(order.customerName)} 様</p>
      <p>この度はアダルサをご利用いただき誠にありがとうございます。下記内容でご注文を承りました。</p>
      <div class="box"><table class="meta-table">
        <tr><td>注文番号</td><td><strong>${numLabel}</strong></td></tr>
        <tr><td>受取方法</td><td>${escapeHtml(fulfillJa)}</td></tr>
        <tr><td>店舗</td><td>${escapeHtml(storeName)}</td></tr>
        <tr><td>予定日時</td><td>${escapeHtml(timeStr)}</td></tr>
        ${deliveryAddrRow}
        <tr><td>お支払い合計</td><td><strong style="color:#b5451b;font-size:17px;">¥${grandTotal}</strong></td></tr>
      </table></div>
      ${itemsRows ? `<div class="box"><table class="meta-table">${itemsRows}</table></div>` : ''}
      <p style="text-align:center;margin:24px 0;"><a class="btn" href="${trackUrl}" target="_blank">注文状況を確認する</a></p>`;
    await sendMail({
      to: order.email,
      subject: `【アダルサ】ご注文ありがとうございます (${numLabel})`,
      html: buildEmailLayout(`ご注文ありがとうございます (${numLabel})`, 'ORDER CONFIRMATION', custBody, smtp.fromAddress),
    });
  }
}

export async function notifyOrderReadyEmail(order: {
  number: number;
  token?: string | null;
  customerName?: string | null;
  email?: string | null;
}): Promise<void> {
  const smtp = await getSmtpConfig();
  if (!smtp.enabled || !smtp.events.orderReadyCustomer) return;
  const to = String(order.email ?? '').trim();
  if (!isValidEmail(to)) return;
  const numLabel = `#${String(order.number).padStart(3, '0')}`;
  const trackUrl = `https://adarsha.jp/order/status/${encodeURIComponent(String(order.token ?? ''))}`;
  const body = `<p>${escapeHtml(order.customerName || 'お客様')} 様</p>
    <p>お待たせいたしました。ご注文 <strong>${numLabel}</strong> の準備が整いました。</p>
    <p style="text-align:center;margin:24px 0;"><a class="btn" href="${trackUrl}" target="_blank">注文詳細を開く</a></p>`;
  await sendMail({
    to,
    subject: `【アダルサ】ご注文 ${numLabel} の準備が整いました`,
    html: buildEmailLayout(`お料理の準備が整いました (${numLabel})`, 'ORDER READY', body, smtp.fromAddress),
  });
}
