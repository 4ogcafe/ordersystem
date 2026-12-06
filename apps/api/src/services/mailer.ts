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

function formatRfc2822Date(date = new Date()): string {
  return date.toUTCString().replace(/GMT$/, '+0000');
}

function senderDomain(fromAddress: string): string {
  const at = fromAddress.lastIndexOf('@');
  const domain = at >= 0 ? fromAddress.slice(at + 1).trim().toLowerCase() : '';
  return /^[a-z0-9.-]+$/.test(domain) && domain.includes('.') ? domain : 'adarsha.jp';
}

function decodeBasicEntities(text: string): string {
  return text
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&yen;', '¥');
}

export function htmlToPlainText(html: string): string {
  return decodeBasicEntities(
    html
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<title[\s\S]*?<\/title>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href, label) => {
        const cleanLabel = String(label).replace(/<[^>]+>/g, '').trim();
        const cleanHref = String(href).trim();
        if (!cleanLabel || cleanLabel === cleanHref) return cleanHref;
        return `${cleanLabel} (${cleanHref})`;
      })
      .replace(/<\/td>\s*<td[^>]*>/gi, ': ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(tr|p|div|h1|h2|h3|h4|li|table)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Keeps SMTP body lines safely below the RFC 5322 998-byte limit without breaking UTF-8 or HTML tags. */
function wrapSmtpLines(input: string, maxBytes = 760): string {
  const normalized = input.replace(/\r\n|\r|\n/g, '\r\n');
  const out: string[] = [];
  for (const line of normalized.split('\r\n')) {
    if (Buffer.byteLength(line, 'utf8') <= maxBytes) {
      out.push(line);
      continue;
    }
    let remaining = line;
    while (Buffer.byteLength(remaining, 'utf8') > maxBytes) {
      let charLimit = Math.min(remaining.length, maxBytes);
      while (charLimit > 1 && Buffer.byteLength(remaining.slice(0, charLimit), 'utf8') > maxBytes) {
        charLimit = Math.max(1, Math.floor(charLimit * 0.75));
      }
      let splitAt = remaining.lastIndexOf('><', charLimit);
      if (splitAt > 0) {
        splitAt += 1;
      } else {
        splitAt = remaining.lastIndexOf(' ', charLimit);
      }
      if (splitAt <= 0) {
        splitAt = charLimit;
      }
      while (splitAt > 1 && Buffer.byteLength(remaining.slice(0, splitAt), 'utf8') > maxBytes) {
        splitAt--;
      }
      out.push(remaining.slice(0, splitAt).trimEnd());
      remaining = remaining.slice(splitAt).trimStart();
    }
    if (remaining) out.push(remaining);
  }
  return out.join('\r\n');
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
  text?: string;
  extraHeaders?: string[];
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

    const boundary = `=_adarsha_${crypto.randomBytes(12).toString('hex')}`;
    const plainText = (opts.text && opts.text.trim()) || htmlToPlainText(opts.html) || opts.subject;
    const wrappedText = wrapSmtpLines(plainText, 760);
    const wrappedHtml = wrapSmtpLines(opts.html, 760);
    const domain = senderDomain(opts.fromAddress);
    const msgId = `<${crypto.randomBytes(12).toString('hex')}@${domain}>`;
    const safeExtra = (opts.extraHeaders ?? []).filter((h) => h && !/[\r\n\0]/.test(h));
    const headers = [
      `Date: ${formatRfc2822Date()}`,
      `Message-ID: ${msgId}`,
      `From: ${encodeMimeHeader(opts.fromName)} <${opts.fromAddress}>`,
      `To: <${opts.to}>`,
      ...(opts.replyTo && isValidEmail(opts.replyTo) ? [`Reply-To: <${opts.replyTo}>`] : []),
      `Subject: ${encodeMimeHeader(opts.subject)}`,
      'MIME-Version: 1.0',
      'Content-Language: ja',
      ...safeExtra,
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ].join('\r\n');

    const mimeBody = [
      'This is a multi-part message in MIME format.',
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      wrappedText,
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      wrappedHtml,
      '',
      `--${boundary}--`,
    ]
      .join('\r\n')
      .replace(/^\./gm, '..');

    await io.cmd(`${headers}\r\n\r\n${mimeBody}\r\n.`, [250], 'message');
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

function renderInfoCard(rows: Array<{ label: string; valueHtml: string }>): string {
  const filtered = rows.filter((r) => r.valueHtml !== '');
  if (filtered.length === 0) return '';
  const body = filtered
    .map(
      (r, idx) =>
        `<tr>`
        + `<td style="padding:10px 14px;border-bottom:${idx === filtered.length - 1 ? '0' : '1px solid #efe6da'};width:34%;color:#7a6554;font-size:13px;font-weight:700;vertical-align:top;">${escapeHtml(r.label)}</td>`
        + `<td style="padding:10px 14px;border-bottom:${idx === filtered.length - 1 ? '0' : '1px solid #efe6da'};color:#2b211c;font-size:14px;line-height:1.6;vertical-align:top;">${r.valueHtml}</td>`
        + `</tr>`,
    )
    .join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:separate;border-spacing:0;background-color:#fbf8f3;border:1px solid #eadfce;border-radius:10px;margin:18px 0;">${body}</table>`;
}

function renderOrderItemsCard(
  items: Array<{ nameEn?: string; nameJa?: string | null; quantity: number; lineTotal: number }>,
): string {
  if (items.length === 0) return '';
  const rows = items
    .map((line, idx) => {
      const border = idx === items.length - 1 ? '0' : '1px solid #efe6da';
      return (
        `<tr>`
        + `<td style="padding:9px 14px;border-bottom:${border};color:#2b211c;font-size:14px;">${escapeHtml(line.nameJa || line.nameEn || '商品')} <span style="color:#7a6554;">× ${line.quantity}</span></td>`
        + `<td align="right" style="padding:9px 14px;border-bottom:${border};color:#2b211c;font-size:14px;font-weight:700;white-space:nowrap;">¥${line.lineTotal.toLocaleString('ja-JP')}</td>`
        + `</tr>`
      );
    })
    .join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:separate;border-spacing:0;background-color:#ffffff;border:1px solid #eadfce;border-radius:10px;margin:16px 0;">`
    + `<tr><td colspan="2" style="padding:10px 14px;background-color:#f7f1e7;border-bottom:1px solid #eadfce;font-size:12px;font-weight:700;color:#6e5a49;letter-spacing:0.06em;">ご注文明細</td></tr>`
    + rows
    + `</table>`;
}

function renderPrimaryButton(label: string, href: string): string {
  const safeHref = escapeHtml(href);
  const safeLabel = escapeHtml(label);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:24px auto 8px auto;">`
    + `<tr><td align="center" bgcolor="#b5451b" style="background-color:#b5451b;border-radius:9999px;">`
    + `<a href="${safeHref}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 30px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:9999px;">${safeLabel}</a>`
    + `</td></tr></table>`;
}

function buildEmailLayout(
  heading: string,
  badge: string,
  bodyHtml: string,
  senderEmail = 'info@adarsha.jp',
  opts: { preheader?: string; footerReason?: string } = {},
): string {
  const fontStack = '"Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP","Yu Gothic",Meiryo,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif';
  const preheader = escapeHtml(opts.preheader || `${heading} — 本格インド・ネパール料理 アダルサ (ADARSHA)`);
  const footerReason = escapeHtml(
    opts.footerReason || '本メールはアダルサ公式サイト（https://adarsha.jp）をご利用いただいたお客様・店舗宛に送信しています。',
  );
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f6f1ea;color:#2b211c;font-family:${fontStack};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${preheader}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#f6f1ea" style="background-color:#f6f1ea;width:100%;">
  <tr>
    <td align="center" style="padding:28px 14px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #eadfce;border-radius:14px;overflow:hidden;">
        <tr>
          <td bgcolor="#d99b43" style="background-color:#d99b43;height:4px;font-size:0;line-height:0;">&nbsp;</td>
        </tr>
        <tr>
          <td align="center" bgcolor="#3c1c0d" style="background-color:#3c1c0d;background-image:linear-gradient(135deg,#34170b 0%,#833114 100%);padding:26px 24px;color:#ffffff;">
            <div style="font-size:11px;font-weight:700;letter-spacing:0.18em;color:#f4c57e;margin:0 0 8px 0;">ADARSHA &nbsp;|&nbsp; AUTHENTIC INDIAN &amp; NEPALESE CUISINE</div>
            <div style="display:inline-block;padding:4px 12px;border-radius:9999px;background-color:#5b2914;border:1px solid #a9693f;color:#ffe5cf;font-size:11px;font-weight:700;letter-spacing:0.06em;margin:0 0 10px 0;">${escapeHtml(badge)}</div>
            <h1 style="margin:0;font-size:21px;line-height:1.4;font-weight:800;color:#ffffff;">${escapeHtml(heading)}</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 26px;font-size:15px;line-height:1.75;color:#2b211c;">
            ${bodyHtml}
          </td>
        </tr>
        <tr>
          <td align="center" bgcolor="#f9f5ee" style="background-color:#f9f5ee;padding:20px 24px;border-top:1px solid #eadfce;font-size:12px;line-height:1.7;color:#6e5a49;">
            <div style="font-weight:700;color:#3c1c0d;font-size:13px;margin-bottom:4px;">本格インド・ネパール料理 アダルサ（ADARSHA）</div>
            <div>東京・千葉・神奈川エリア店舗 &nbsp;|&nbsp; <a href="https://adarsha.jp" target="_blank" rel="noopener noreferrer" style="color:#9e3c16;text-decoration:underline;">https://adarsha.jp</a> &nbsp;|&nbsp; <a href="mailto:${escapeHtml(senderEmail)}" style="color:#9e3c16;text-decoration:underline;">${escapeHtml(senderEmail)}</a></div>
            <div style="margin-top:8px;font-size:11px;color:#8c7866;">${footerReason}</div>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

export async function sendMail(opts: {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  extraHeaders?: string[];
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
      text: opts.text,
      extraHeaders: opts.extraHeaders,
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
  const infoCard = renderInfoCard([
    { label: 'SMTPホスト', valueHtml: escapeHtml(`${host}:${port}`) },
    { label: '暗号化方式', valueHtml: escapeHtml(encryption.toUpperCase()) },
    { label: '送信元', valueHtml: escapeHtml(fromAddress) },
    { label: '送信日時', valueHtml: escapeHtml(new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })) },
  ]);
  const html = buildEmailLayout(
    'SMTP メール配信確認テスト',
    '配信テスト / SMTP TEST',
    `<p style="margin:0 0 12px 0;">アダルサ管理画面からのSMTP接続テストメールです。</p>
    ${infoCard}
    <p style="margin:12px 0 0 0;">このメールが受信トレイに届いていれば、ドメイン認証およびSMTP送信設定は正常に稼働しています。</p>`,
    fromAddress,
    { preheader: 'アダルサ管理画面からのSMTP接続および配信テストです。' },
  );
  try {
    await sendMail({
      to,
      subject: '【アダルサ】SMTP メール配信確認テスト',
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
  const body = `<p style="margin:0 0 14px 0;font-weight:700;">${escapeHtml(params.name || 'お客様')} 様</p>
    <p style="margin:0 0 14px 0;">アダルサ公式メンバーズクラブへご登録いただき、誠にありがとうございます。</p>
    <p style="margin:0 0 18px 0;">ログイン後、事前テイクアウト注文・デリバリー・お気に入り店舗でのポイントおよびスタンプ特典をすぐにご利用いただけます。</p>
    ${renderPrimaryButton('マイページを開く', 'https://adarsha.jp/account')}`;
  await sendMail({
    to: params.email,
    subject: '【アダルサ】会員登録ありがとうございます',
    html: buildEmailLayout('アダルサへようこそ', '会員登録完了 / WELCOME', body, smtp.fromAddress, {
      preheader: 'アダルサ公式メンバーズクラブへのご登録ありがとうございます。マイページより特典をご確認いただけます。',
    }),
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
      const body = '<p style="margin:0 0 14px 0;">アダルサ ニュースレター（SPICE CLUB）へのご登録ありがとうございます。</p>'
        + '<p style="margin:0 0 18px 0;">季節限定メニューのご案内や会員様向けキャンペーン情報をお届けいたします。</p>'
        + renderPrimaryButton('公式サイトを見る', 'https://adarsha.jp');
      await sendMail({
        to: msg.email,
        subject: '【アダルサ】ニュースレターご登録ありがとうございます',
        html: buildEmailLayout('ニュースレターご登録ありがとうございます', 'SPICE CLUB', body, smtp.fromAddress, {
          preheader: '季節限定メニューやお知らせをお届けするアダルサ SPICE CLUB へようこそ。',
          footerReason: `配信停止をご希望の場合は ${smtp.fromAddress} までメールにてお知らせください。`,
        }),
        extraHeaders: [`List-Unsubscribe: <mailto:${smtp.fromAddress}?subject=unsubscribe>`],
      });
    }
    if (smtp.events.newsletterAlert && isValidEmail(smtp.notifyEmail)) {
      const body = '<p style="margin:0 0 12px 0;">ホームページのニュースレターフォームから新規登録がありました。</p>'
        + renderInfoCard([{ label: 'メールアドレス', valueHtml: escapeHtml(msg.email) }]);
      await sendMail({
        to: smtp.notifyEmail,
        subject: `【アダルサ】ニュースレター新規登録: ${msg.email}`,
        html: buildEmailLayout('ニュースレター新規購読', '店舗通知 / NEWSLETTER', body, smtp.fromAddress, {
          preheader: `ニュースレター新規登録: ${msg.email}`,
        }),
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
    const infoCard = renderInfoCard([
      { label: '種別', valueHtml: `<strong>${escapeHtml(typeJa)}</strong>` },
      ...(reservedStore ? [{ label: '予約店舗', valueHtml: `<strong>${escapeHtml(reservedStore)}</strong>` }] : []),
      { label: 'お名前', valueHtml: escapeHtml(msg.name) },
      { label: 'メール', valueHtml: escapeHtml(msg.email) },
      ...(msg.phone ? [{ label: 'お電話', valueHtml: escapeHtml(msg.phone) }] : []),
      ...(dateFormatted ? [{ label: '希望日時', valueHtml: `<strong>${escapeHtml(dateFormatted)}</strong>` }] : []),
      ...(msg.guests ? [{ label: '人数', valueHtml: `<strong>${msg.guests}名様</strong>` }] : []),
      { label: '内容', valueHtml: msgHtml },
    ]);
    const body = `<p style="margin:0 0 12px 0;">${escapeHtml(typeJa)}フォームから新しいメッセージが届きました。</p>${infoCard}`;
    const subjectDetail =
      msg.type === 'RESERVATION' && (reservedStore || dateFormatted || msg.guests)
        ? `（${[reservedStore, dateFormatted, msg.guests ? `${msg.guests}名` : ''].filter(Boolean).join(' / ')}）`
        : `（${msg.name} 様）`;
    await sendMail({
      to: smtp.notifyEmail,
      subject: `【アダルサ】${typeJa}: ${msg.name} 様${subjectDetail}`,
      html: buildEmailLayout(
        `新規${typeJa}`,
        msg.type === 'RESERVATION' ? '店舗通知 / オンライン席予約' : '店舗通知 / お問い合わせ',
        body,
        smtp.fromAddress,
        { preheader: `${typeJa}: ${msg.name} 様${subjectDetail}` },
      ),
      replyTo: isValidEmail(msg.email) ? msg.email : smtp.replyTo,
    });
  }

  if (smtp.events.contactAutoReply && isValidEmail(msg.email)) {
    const summaryCard = renderInfoCard([
      ...(reservedStore ? [{ label: 'ご予約店舗', valueHtml: `<strong>${escapeHtml(reservedStore)}</strong>` }] : []),
      ...(dateFormatted ? [{ label: 'ご希望日時', valueHtml: `<strong>${escapeHtml(dateFormatted)}</strong>` }] : []),
      ...(msg.guests ? [{ label: 'ご利用人数', valueHtml: `<strong>${msg.guests}名様</strong>` }] : []),
      { label: '送信内容', valueHtml: msgHtml },
    ]);
    const body = `<p style="margin:0 0 14px 0;font-weight:700;">${escapeHtml(msg.name)} 様</p>
      <p style="margin:0 0 12px 0;">この度はアダルサへ「${escapeHtml(typeJa)}」をお送りいただき、誠にありがとうございます。</p>
      <p style="margin:0 0 16px 0;">内容を確認のうえ、担当者より順次ご連絡いたします。お急ぎの場合は各店舗までお電話にてお問い合わせください。</p>
      ${summaryCard}`;
    await sendMail({
      to: msg.email,
      subject: `【アダルサ】${typeJa}を受け付けました`,
      html: buildEmailLayout(
        `${typeJa}を受け付けました`,
        msg.type === 'RESERVATION' ? '受付確認 / オンライン席予約' : '受付確認 / AUTO REPLY',
        body,
        smtp.fromAddress,
        { preheader: `${msg.name} 様、アダルサにて「${typeJa}」を受け付けました。` },
      ),
      extraHeaders: ['Auto-Submitted: auto-replied'],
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
  const itemsCard = renderOrderItemsCard(order.items);

  if (smtp.events.newOrderRestaurant && isValidEmail(smtp.notifyEmail)) {
    const typeText = `${fulfillJa}${order.tableNumber ? ` (席: ${order.tableNumber})` : ''}`;
    const infoCard = renderInfoCard([
      { label: '注文番号', valueHtml: `<strong>${numLabel}</strong>` },
      { label: '種別', valueHtml: escapeHtml(typeText) },
      { label: '店舗', valueHtml: escapeHtml(storeName) },
      { label: 'お名前', valueHtml: escapeHtml(order.customerName) },
      { label: 'お電話', valueHtml: escapeHtml(order.phone) },
      { label: '希望日時', valueHtml: escapeHtml(timeStr) },
      ...(deliveryAddrText ? [{ label: 'お届け先', valueHtml: escapeHtml(deliveryAddrText) }] : []),
      { label: '合計金額', valueHtml: `<strong style="color:#b5451b;font-size:17px;">¥${grandTotal}</strong>` },
      ...(order.note ? [{ label: '備考', valueHtml: escapeHtml(order.note).replace(/\n/g, '<br>') }] : []),
    ]);
    const adminBody = `<p style="margin:0 0 12px 0;">新しいオンライン注文を受け付けました。</p>${infoCard}${itemsCard}`;
    await sendMail({
      to: smtp.notifyEmail,
      subject: `【新規注文 ${numLabel}】${fulfillJa} - ${storeName} (¥${grandTotal})`,
      html: buildEmailLayout(`新規注文受付 ${numLabel}`, '店舗通知 / NEW ORDER', adminBody, smtp.fromAddress, {
        preheader: `${storeName} に新しい${fulfillJa}注文 (${numLabel} / ¥${grandTotal}) が入りました。`,
      }),
      replyTo: order.email && isValidEmail(order.email) ? order.email : smtp.replyTo,
    });
  }

  if (smtp.events.newOrderCustomer && order.email && isValidEmail(order.email)) {
    const trackUrl = `https://adarsha.jp/order/status/${encodeURIComponent(order.token)}`;
    const infoCard = renderInfoCard([
      { label: '注文番号', valueHtml: `<strong>${numLabel}</strong>` },
      { label: '受取方法', valueHtml: escapeHtml(fulfillJa) },
      { label: '店舗', valueHtml: escapeHtml(storeName) },
      { label: '予定日時', valueHtml: escapeHtml(timeStr) },
      ...(deliveryAddrText ? [{ label: 'お届け先', valueHtml: escapeHtml(deliveryAddrText) }] : []),
      { label: 'お支払い合計', valueHtml: `<strong style="color:#b5451b;font-size:17px;">¥${grandTotal}</strong>` },
    ]);
    const custBody = `<p style="margin:0 0 14px 0;font-weight:700;">${escapeHtml(order.customerName)} 様</p>
      <p style="margin:0 0 14px 0;">この度はアダルサをご利用いただき誠にありがとうございます。下記内容にてご注文を承りました。</p>
      ${infoCard}
      ${itemsCard}
      ${renderPrimaryButton('注文状況を確認する', trackUrl)}`;
    await sendMail({
      to: order.email,
      subject: `【アダルサ】ご注文ありがとうございます (${numLabel})`,
      html: buildEmailLayout(`ご注文ありがとうございます (${numLabel})`, 'ご注文確認 / ORDER', custBody, smtp.fromAddress, {
        preheader: `${storeName} でのご注文 (${numLabel} / ¥${grandTotal}) を承りました。`,
      }),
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
  const body = `<p style="margin:0 0 14px 0;font-weight:700;">${escapeHtml(order.customerName || 'お客様')} 様</p>
    <p style="margin:0 0 16px 0;">大変お待たせいたしました。ご注文 <strong>${numLabel}</strong> のお料理が仕上がりました。</p>
    <p style="margin:0 0 18px 0;color:#6e5a49;font-size:14px;">店舗カウンターにて注文番号「<strong>${numLabel}</strong>」をお伝えください。</p>
    ${renderPrimaryButton('注文詳細を開く', trackUrl)}`;
  await sendMail({
    to,
    subject: `【アダルサ】ご注文 ${numLabel} の準備が整いました`,
    html: buildEmailLayout(`お料理の準備が整いました (${numLabel})`, '調理完了 / ORDER READY', body, smtp.fromAddress, {
      preheader: `ご注文 ${numLabel} の準備が整いました。店舗にてお受け取りいただけます。`,
    }),
  });
}
