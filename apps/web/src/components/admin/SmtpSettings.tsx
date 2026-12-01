import { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { CheckCircle2, Eye, EyeOff, Mail, Send, ShieldAlert, Trash2 } from 'lucide-react';
import { apiFetch, errorMessage } from '../../lib/api';

type SmtpEncryption = 'smtps' | 'starttls' | 'none';

interface SmtpEvents {
  verification: boolean;
  newOrderRestaurant: boolean;
  newOrderCustomer: boolean;
  orderReadyCustomer: boolean;
  contactAlert: boolean;
  contactAutoReply: boolean;
  newsletterAlert: boolean;
  newsletterWelcome: boolean;
}

interface SmtpState {
  enabled: boolean;
  host: string;
  port: number;
  encryption: SmtpEncryption;
  username: string;
  password: string;
  hasPassword: boolean;
  passwordSource: 'database' | 'env' | 'none';
  fromAddress: string;
  fromName: string;
  replyTo: string;
  notifyEmail: string;
  events: SmtpEvents;
}

const DEFAULT_EVENTS: SmtpEvents = {
  verification: true,
  newOrderRestaurant: true,
  newOrderCustomer: true,
  orderReadyCustomer: true,
  contactAlert: true,
  contactAutoReply: true,
  newsletterAlert: true,
  newsletterWelcome: true,
};

const INITIAL_STATE: SmtpState = {
  enabled: true,
  host: 'smtp.hostinger.com',
  port: 465,
  encryption: 'smtps',
  username: 'info@adarsha.jp',
  password: '',
  hasPassword: false,
  passwordSource: 'none',
  fromAddress: 'info@adarsha.jp',
  fromName: 'アダルサ (Adarsha)',
  replyTo: 'info@adarsha.jp',
  notifyEmail: 'info@adarsha.jp',
  events: DEFAULT_EVENTS,
};

const EVENT_ROWS: Array<{ key: keyof SmtpEvents; title: string; desc: string }> = [
  { key: 'newOrderRestaurant', title: 'New order alert (Restaurant)', desc: '注文が入ったら店舗通知メールアドレスへ即時通知' },
  { key: 'newOrderCustomer', title: 'Order confirmation (Customer)', desc: 'メールアドレスを入力したお客様へ注文受付メールを送信' },
  { key: 'orderReadyCustomer', title: 'Order ready alert (Customer)', desc: 'キッチンで調理完了 (READY) にした際にお客様へ通知' },
  { key: 'contactAlert', title: 'Contact & Reservation alert (Restaurant)', desc: 'お問い合わせ・席予約・ケータリング受信時に店舗へ通知' },
  { key: 'contactAutoReply', title: 'Contact & Reservation auto-reply (Customer)', desc: 'お問い合わせ・席予約の自動受付メールをお客様へ返信' },
  { key: 'newsletterWelcome', title: 'Newsletter welcome (Subscriber)', desc: 'ニュースレター新規登録時に購読完了メールを送信' },
  { key: 'newsletterAlert', title: 'Newsletter alert (Restaurant)', desc: 'ニュースレター新規登録があった際に店舗へ通知' },
  { key: 'verification', title: 'Member account verification', desc: '会員登録・確認コード再送時の認証メールを送信' },
];

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '0.84rem',
  fontWeight: 600,
  color: '#374151',
  marginBottom: '0.4rem',
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '0.68rem 0.78rem',
  border: '1px solid #d1d5db',
  borderRadius: '8px',
  outline: 'none',
  backgroundColor: '#f9fafb',
  fontSize: '0.92rem',
};

export default function SmtpSettings() {
  const [form, setForm] = useState<SmtpState>(INITIAL_STATE);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch('/api/v1/settings/smtp')
      .then(async (res) => {
        if (!res.ok) return;
        const data = await res.json();
        if (!active || !data) return;
        setForm({
          enabled: data.enabled !== false,
          host: String(data.host || 'smtp.hostinger.com'),
          port: Number(data.port) || 465,
          encryption: (data.encryption === 'starttls' || data.encryption === 'none' ? data.encryption : 'smtps'),
          username: String(data.username || ''),
          password: '',
          hasPassword: Boolean(data.hasPassword),
          passwordSource: data.passwordSource === 'database' || data.passwordSource === 'env' ? data.passwordSource : 'none',
          fromAddress: String(data.fromAddress || ''),
          fromName: String(data.fromName || 'アダルサ (Adarsha)'),
          replyTo: String(data.replyTo || ''),
          notifyEmail: String(data.notifyEmail || ''),
          events: { ...DEFAULT_EVENTS, ...(data.events || {}) },
        });
        setTestTo(String(data.notifyEmail || data.fromAddress || ''));
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const applyPreset = (preset: 'hostinger' | 'gmail' | 'starttls') => {
    setTestResult(null);
    if (preset === 'hostinger') {
      setForm((prev) => ({
        ...prev,
        host: 'smtp.hostinger.com',
        port: 465,
        encryption: 'smtps',
        username: prev.username || 'info@adarsha.jp',
        fromAddress: prev.fromAddress || 'info@adarsha.jp',
        replyTo: prev.replyTo || 'info@adarsha.jp',
        notifyEmail: prev.notifyEmail || 'info@adarsha.jp',
      }));
    } else if (preset === 'gmail') {
      setForm((prev) => ({
        ...prev,
        host: 'smtp.gmail.com',
        port: 465,
        encryption: 'smtps',
      }));
    } else {
      setForm((prev) => ({
        ...prev,
        port: 587,
        encryption: 'starttls',
      }));
    }
  };

  const buildPayload = () => ({
    enabled: form.enabled,
    host: form.host.trim(),
    port: Number(form.port) || 465,
    encryption: form.encryption,
    username: form.username.trim(),
    ...(form.password.trim() ? { password: form.password.trim() } : {}),
    fromAddress: form.fromAddress.trim(),
    fromName: form.fromName.trim(),
    replyTo: form.replyTo.trim(),
    notifyEmail: form.notifyEmail.trim(),
    events: form.events,
  });

  const handleSave = async () => {
    setSaving(true);
    setTestResult(null);
    try {
      const res = await apiFetch('/api/v1/settings/smtp', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload()),
      });
      if (!res.ok) {
        toast.error(await errorMessage(res, 'SMTP設定の保存に失敗しました。'));
        return;
      }
      const saved = await res.json();
      setForm((prev) => ({
        ...prev,
        ...saved,
        password: '',
        hasPassword: Boolean(saved?.hasPassword),
        passwordSource: saved?.passwordSource || prev.passwordSource,
        events: { ...DEFAULT_EVENTS, ...(saved?.events || prev.events) },
      }));
      toast.success('SMTPメール設定を保存しました。');
    } catch {
      toast.error('ネットワークエラーが発生しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleClearPassword = async () => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/v1/settings/smtp', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearPassword: true }),
      });
      if (!res.ok) {
        toast.error(await errorMessage(res, 'パスワードの削除に失敗しました。'));
        return;
      }
      const saved = await res.json();
      setForm((prev) => ({
        ...prev,
        password: '',
        hasPassword: Boolean(saved?.hasPassword),
        passwordSource: saved?.passwordSource || 'none',
      }));
      toast.success('保存済みのSMTPパスワードを削除しました。');
    } catch {
      toast.error('通信エラーが発生しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch('/api/v1/settings/smtp/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...buildPayload(),
          to: testTo.trim() || form.notifyEmail.trim() || form.fromAddress.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        const msg = String(data.message || 'テストメールを送信しました。');
        setTestResult({ ok: true, text: msg });
        toast.success(msg);
      } else {
        const msg = String(data?.error?.message || data?.message || 'テストメール送信に失敗しました。');
        setTestResult({ ok: false, text: msg });
        toast.error(msg);
      }
    } catch {
      const msg = 'テスト送信中にネットワークエラーが発生しました。';
      setTestResult({ ok: false, text: msg });
      toast.error(msg);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div style={{ backgroundColor: '#fff', borderRadius: '12px', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', border: '1px solid #e5e7eb', overflow: 'hidden' }}>
      <div style={{ padding: '1.5rem', borderBottom: '1px solid #e5e7eb', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{ width: '38px', height: '38px', borderRadius: '10px', backgroundColor: '#fff7ed', color: '#b5451b', display: 'grid', placeItems: 'center' }}>
            <Mail size={20} aria-hidden="true" />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: 600 }}>SMTP Mail Notifications</h3>
            <p style={{ margin: '0.2rem 0 0 0', color: '#6b7280', fontSize: '0.85rem' }}>
              Configure Hostinger or custom SMTP for order alerts, reservations, newsletters, and verification emails.
            </p>
          </div>
        </div>

        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '5px 12px',
            borderRadius: '9999px',
            fontSize: '0.78rem',
            fontWeight: 700,
            backgroundColor: form.hasPassword ? '#ecfdf3' : '#fef3c7',
            color: form.hasPassword ? '#067647' : '#92400e',
            border: `1px solid ${form.hasPassword ? '#abefc6' : '#fde68a'}`,
          }}
        >
          {form.hasPassword ? <CheckCircle2 size={14} aria-hidden="true" /> : <ShieldAlert size={14} aria-hidden="true" />}
          {form.hasPassword
            ? form.passwordSource === 'database'
              ? 'SMTP Password Saved (Encrypted)'
              : 'Using Server .env / config.php'
            : 'SMTP Password Required'}
        </span>
      </div>

      <div style={{ padding: '1.75rem', display: 'flex', flexDirection: 'column', gap: '1.5rem', opacity: loading ? 0.65 : 1 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '0.9rem 1rem', borderRadius: '10px', backgroundColor: '#faf7f2', border: '1px solid #eadfce' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', cursor: 'pointer', fontWeight: 600, fontSize: '0.92rem', color: '#111827' }}>
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => setForm((prev) => ({ ...prev, enabled: e.target.checked }))}
              style={{ width: '17px', height: '17px', accentColor: '#b5451b' }}
            />
            Enable SMTP email notifications
          </label>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <button type="button" onClick={() => applyPreset('hostinger')} style={{ padding: '6px 12px', borderRadius: '9999px', border: '1px solid #d6c5b3', backgroundColor: '#fff', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer', color: '#374151' }}>
              Hostinger (465 SSL)
            </button>
            <button type="button" onClick={() => applyPreset('gmail')} style={{ padding: '6px 12px', borderRadius: '9999px', border: '1px solid #d6c5b3', backgroundColor: '#fff', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer', color: '#374151' }}>
              Gmail SMTP (465 SSL)
            </button>
            <button type="button" onClick={() => applyPreset('starttls')} style={{ padding: '6px 12px', borderRadius: '9999px', border: '1px solid #d6c5b3', backgroundColor: '#fff', fontSize: '0.78rem', fontWeight: 600, cursor: 'pointer', color: '#374151' }}>
              STARTTLS (587)
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1.1rem' }}>
          <div>
            <label htmlFor="smtp-host" style={labelStyle}>SMTP Host</label>
            <input
              id="smtp-host"
              type="text"
              value={form.host}
              onChange={(e) => setForm((prev) => ({ ...prev, host: e.target.value }))}
              placeholder="smtp.hostinger.com"
              style={inputStyle}
            />
          </div>

          <div>
            <label htmlFor="smtp-port" style={labelStyle}>SMTP Port</label>
            <input
              id="smtp-port"
              type="number"
              min={1}
              max={65535}
              value={form.port}
              onChange={(e) => setForm((prev) => ({ ...prev, port: Number(e.target.value) || 465 }))}
              style={inputStyle}
            />
          </div>

          <div>
            <label htmlFor="smtp-enc" style={labelStyle}>Security / Encryption</label>
            <select
              id="smtp-enc"
              value={form.encryption}
              onChange={(e) => {
                const enc = e.target.value as SmtpEncryption;
                setForm((prev) => ({
                  ...prev,
                  encryption: enc,
                  port: enc === 'smtps' && prev.port === 587 ? 465 : enc === 'starttls' && prev.port === 465 ? 587 : prev.port,
                }));
              }}
              style={inputStyle}
            >
              <option value="smtps">SMTPS (SSL/TLS — Port 465)</option>
              <option value="starttls">STARTTLS (Port 587)</option>
              <option value="none">None (Plain / Port 25)</option>
            </select>
          </div>

          <div>
            <label htmlFor="smtp-user" style={labelStyle}>SMTP Username</label>
            <input
              id="smtp-user"
              type="text"
              autoComplete="username"
              value={form.username}
              onChange={(e) => setForm((prev) => ({ ...prev, username: e.target.value }))}
              placeholder="info@adarsha.jp"
              style={inputStyle}
            />
          </div>

          <div>
            <label htmlFor="smtp-pass" style={labelStyle}>
              SMTP Password {form.hasPassword ? '(leave blank to keep current)' : ''}
            </label>
            <div style={{ display: 'flex', gap: '6px' }}>
              <input
                id="smtp-pass"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={form.password}
                onChange={(e) => setForm((prev) => ({ ...prev, password: e.target.value }))}
                placeholder={form.hasPassword ? '••••••••••••' : 'Mailbox password / App Password'}
                style={{ ...inputStyle, flex: 1 }}
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((v) => !v)}
                style={{ padding: '0 10px', borderRadius: '8px', border: '1px solid #d1d5db', backgroundColor: '#fff', cursor: 'pointer', color: '#4b5563' }}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
              {form.hasPassword && form.passwordSource === 'database' && (
                <button
                  type="button"
                  title="Clear saved password"
                  aria-label="Clear saved password"
                  onClick={handleClearPassword}
                  disabled={saving}
                  style={{ padding: '0 10px', borderRadius: '8px', border: '1px solid #fecaca', backgroundColor: '#fef2f2', cursor: 'pointer', color: '#dc2626' }}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="smtp-from" style={labelStyle}>From Email</label>
            <input
              id="smtp-from"
              type="email"
              value={form.fromAddress}
              onChange={(e) => setForm((prev) => ({ ...prev, fromAddress: e.target.value }))}
              placeholder="info@adarsha.jp"
              style={inputStyle}
            />
          </div>

          <div>
            <label htmlFor="smtp-from-name" style={labelStyle}>From Name</label>
            <input
              id="smtp-from-name"
              type="text"
              value={form.fromName}
              onChange={(e) => setForm((prev) => ({ ...prev, fromName: e.target.value }))}
              placeholder="アダルサ (Adarsha)"
              style={inputStyle}
            />
          </div>

          <div>
            <label htmlFor="smtp-reply" style={labelStyle}>Reply-To Email</label>
            <input
              id="smtp-reply"
              type="email"
              value={form.replyTo}
              onChange={(e) => setForm((prev) => ({ ...prev, replyTo: e.target.value }))}
              placeholder="info@adarsha.jp"
              style={inputStyle}
            />
          </div>

          <div>
            <label htmlFor="smtp-notify" style={labelStyle}>Notification Recipient Email (Store Alerts)</label>
            <input
              id="smtp-notify"
              type="email"
              value={form.notifyEmail}
              onChange={(e) => setForm((prev) => ({ ...prev, notifyEmail: e.target.value }))}
              placeholder="info@adarsha.jp"
              style={inputStyle}
            />
          </div>
        </div>

        <div>
          <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.98rem', fontWeight: 600, color: '#111827' }}>
            Email Notification Events
          </h4>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
            {EVENT_ROWS.map((row) => (
              <label
                key={row.key}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border: '1px solid #e5e7eb',
                  backgroundColor: form.events[row.key] ? '#fffdf9' : '#f9fafb',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={form.events[row.key]}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      events: { ...prev.events, [row.key]: e.target.checked },
                    }))
                  }
                  style={{ marginTop: '3px', width: '16px', height: '16px', accentColor: '#b5451b', flexShrink: 0 }}
                />
                <span>
                  <span style={{ display: 'block', fontSize: '0.86rem', fontWeight: 600, color: '#111827' }}>{row.title}</span>
                  <span style={{ display: 'block', fontSize: '0.76rem', color: '#6b7280', marginTop: '2px' }}>{row.desc}</span>
                </span>
              </label>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px', paddingTop: '1rem', borderTop: '1px solid #e5e7eb' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', flex: '1 1 320px' }}>
            <input
              type="email"
              aria-label="Test recipient email"
              value={testTo}
              onChange={(e) => setTestTo(e.target.value)}
              placeholder="test@example.com"
              style={{ ...inputStyle, maxWidth: '260px', backgroundColor: '#fff' }}
            />
            <button
              type="button"
              onClick={handleSendTest}
              disabled={testing || saving}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '0.68rem 1.15rem',
                borderRadius: '8px',
                border: '1px solid #b5451b',
                backgroundColor: '#fff7ed',
                color: '#b5451b',
                fontWeight: 600,
                fontSize: '0.88rem',
                cursor: testing ? 'wait' : 'pointer',
              }}
            >
              <Send size={15} aria-hidden="true" />
              {testing ? 'Sending Test…' : 'Send Test Email'}
            </button>
          </div>

          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            style={{
              padding: '0.75rem 1.5rem',
              backgroundColor: '#000',
              color: '#fff',
              border: 'none',
              borderRadius: '8px',
              fontWeight: 600,
              cursor: saving ? 'wait' : 'pointer',
            }}
          >
            {saving ? 'Saving…' : 'Save SMTP Settings'}
          </button>
        </div>

        {testResult && (
          <div
            role="status"
            style={{
              padding: '10px 14px',
              borderRadius: '8px',
              fontSize: '0.86rem',
              fontWeight: 500,
              backgroundColor: testResult.ok ? '#ecfdf3' : '#fef2f2',
              color: testResult.ok ? '#067647' : '#b91c1c',
              border: `1px solid ${testResult.ok ? '#abefc6' : '#fecaca'}`,
            }}
          >
            {testResult.text}
          </div>
        )}
      </div>
    </div>
  );
}
