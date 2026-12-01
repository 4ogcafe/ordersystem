import { useEffect, useState, type CSSProperties } from 'react';
import { toast } from 'react-hot-toast';
import { UtensilsCrossed, QrCode, Printer, CheckCircle2, Sliders, ExternalLink, Info, Store, CreditCard } from 'lucide-react';
import { apiFetch, errorMessage } from '../../lib/api';
import { DEFAULT_STORE_LOCATIONS, type StoreLocation } from '../../lib/stores';
import { generateQrSvg, printHtml } from '../../lib/receipt';
import {
  ALL_CASHIER_PAYMENT_METHODS,
  normalizeCashierPaymentMethods,
  type CashierPaymentMethodFlags,
} from '../../lib/payment-methods';

interface TableOrderingForm {
  dineInHours: string;
  dineInLeadMinutes: number;
  dineInTaxRatePercent: number;
  dineInTableCount: number;
  dineInTablePrefix: string;
  dineInTableNames: string;
  dineInRequireTableNumber: boolean;
  dineInAllowPayAtRegister: boolean;
  dineInAllowOnlinePay: boolean;
  dineInNoteJa: string;
  cashierPaymentMethods: CashierPaymentMethodFlags;
}

interface TableQrItem {
  id: string;
  storeId: string;
  tableNumber: string;
  qrCode: string;
  isActive: boolean;
  expiresAt?: string;
  lastScannedAt?: string;
}

const DEFAULT_TABLE_NAMES = '1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, カウンター1, カウンター2, カウンター3';
const DEFAULT_PUBLIC_SITE = 'https://adarsha.jp';
const PUBLIC_SITE_PREF_KEY = 'adarsha_table_qr_public_origin';
const PREVIEW_STORE_PREF_KEY = 'adarsha_table_qr_preview_store';

function parseQrList(qrPayload: unknown): TableQrItem[] {
  if (Array.isArray(qrPayload)) return qrPayload as TableQrItem[];
  if (qrPayload && typeof qrPayload === 'object' && Array.isArray((qrPayload as { tables?: unknown }).tables)) {
    return (qrPayload as { tables: TableQrItem[] }).tables;
  }
  return [];
}

/** Normalize a site hostname/URL to https origin (no trailing slash). */
function normalizePublicOrigin(raw: string | null | undefined): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  const withProto = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  try {
    const u = new URL(withProto);
    if (!u.hostname || u.hostname === 'localhost' || u.hostname.endsWith('.local')) return '';
    if (/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(u.hostname)) return '';
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

function resolveDefaultPublicOrigin(settingsWebsiteUrl?: string): string {
  try {
    const saved = normalizePublicOrigin(localStorage.getItem(PUBLIC_SITE_PREF_KEY) || '');
    if (saved) return saved;
  } catch {
    // ignore
  }
  const fromSettings = normalizePublicOrigin(settingsWebsiteUrl);
  if (fromSettings) return fromSettings;
  if (typeof window !== 'undefined') {
    const fromWindow = normalizePublicOrigin(window.location.origin);
    if (fromWindow) return fromWindow;
  }
  return DEFAULT_PUBLIC_SITE;
}

export default function TableOrderingSettings({ onSaved }: { onSaved?: () => void }) {
  const [form, setForm] = useState<TableOrderingForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [stores, setStores] = useState<StoreLocation[]>(DEFAULT_STORE_LOCATIONS);
  const [previewStoreId, setPreviewStoreId] = useState<string>(() => {
    try {
      return localStorage.getItem(PREVIEW_STORE_PREF_KEY) || 'musashisakai';
    } catch {
      return 'musashisakai';
    }
  });
  const [previewTable, setPreviewTable] = useState<string>('1');
  const [tableQrs, setTableQrs] = useState<TableQrItem[]>([]);
  const [syncingQr, setSyncingQr] = useState(false);
  const [squareConfigured, setSquareConfigured] = useState<boolean | null>(null);
  const [publicOrigin, setPublicOrigin] = useState<string>(DEFAULT_PUBLIC_SITE);

  const refreshTableQrs = async (opts?: { silent?: boolean }) => {
    setSyncingQr(true);
    try {
      const res = await apiFetch('/api/v1/admin/tables/qr');
      if (!res.ok) {
        if (!opts?.silent) toast.error('テーブルQRの同期に失敗しました');
        return [] as TableQrItem[];
      }
      const qrList = parseQrList(await res.json());
      setTableQrs(qrList);
      return qrList;
    } catch {
      if (!opts?.silent) toast.error('テーブルQRの同期に失敗しました');
      return [] as TableQrItem[];
    } finally {
      setSyncingQr(false);
    }
  };

  useEffect(() => {
    Promise.all([
      apiFetch('/api/v1/settings').then(r => r.json()).catch(() => ({})),
      apiFetch('/api/v1/stores').then(r => r.json()).catch(() => DEFAULT_STORE_LOCATIONS),
      apiFetch('/api/v1/admin/tables/qr').then(r => r.ok ? r.json() : null).catch(() => null),
      apiFetch('/api/v1/square/public-config').then(r => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([settings, storeList, qrPayload, square]) => {
      if (Array.isArray(storeList) && storeList.length > 0) {
        setStores(storeList);
        setPreviewStoreId(prev => {
          if (storeList.some((s: StoreLocation) => s.id === prev)) return prev;
          return storeList[0].id;
        });
      }
      const qrList = parseQrList(qrPayload);
      if (qrList.length > 0) {
        setTableQrs(qrList);
      }
      setSquareConfigured(square ? Boolean(square.configured) : false);
      setPublicOrigin(resolveDefaultPublicOrigin(settings.websiteUrl || settings.siteUrl || settings.publicSiteUrl));
      setForm({
        dineInHours: settings.dineInHours || settings.pickupHours || '11:00-15:00, 17:00-22:30',
        dineInLeadMinutes: settings.dineInLeadMinutes ?? 0,
        dineInTaxRatePercent: settings.dineInTaxRatePercent ?? 10,
        dineInTableCount: settings.dineInTableCount ?? 15,
        dineInTablePrefix: settings.dineInTablePrefix ?? 'テーブル ',
        dineInTableNames: settings.dineInTableNames || DEFAULT_TABLE_NAMES,
        dineInRequireTableNumber: settings.dineInRequireTableNumber !== false,
        dineInAllowPayAtRegister: settings.dineInAllowPayAtRegister !== false,
        dineInAllowOnlinePay: settings.dineInAllowOnlinePay !== false,
        dineInNoteJa: settings.dineInNoteJa || 'お席のQRコードまたはスマートフォンからそのままご注文いただけます。お会計は食後にレジにてお願いいたします。',
        cashierPaymentMethods: normalizeCashierPaymentMethods(settings.cashierPaymentMethods),
      });
    });
  }, []);

  // When 対象店舗 changes, re-sync QR rows so printed links bind that branch + table
  useEffect(() => {
    if (!previewStoreId) return;
    try {
      localStorage.setItem(PREVIEW_STORE_PREF_KEY, previewStoreId);
    } catch {
      // ignore
    }
    void refreshTableQrs({ silent: true });
  }, [previewStoreId]);

  if (!form) return null;

  const update = (patch: Partial<TableOrderingForm>) => setForm(prev => prev ? { ...prev, ...patch } : null);

  const parsedTables = form.dineInTableNames
    .split(/[,、\n]+/)
    .map(t => t.trim())
    .filter(Boolean);

  const selectedStore = stores.find(s => s.id === previewStoreId) || stores[0];
  const storeQrRows = tableQrs.filter(q => q.storeId === previewStoreId);
  const storeQrReadyCount = parsedTables.filter(tNum =>
    storeQrRows.some(q => String(q.tableNumber) === String(tNum) && q.isActive !== false && Boolean(q.qrCode)),
  ).length;

  const siteOrigin = normalizePublicOrigin(publicOrigin) || DEFAULT_PUBLIC_SITE;
  const publicOriginLooksLocal =
    /localhost|127\.0\.0\.1|192\.168\.|10\./i.test(publicOrigin) ||
    (!normalizePublicOrigin(publicOrigin) && /localhost|127\.|192\.168\./i.test(String(publicOrigin)));

  const persistPublicOrigin = (value: string) => {
    setPublicOrigin(value);
    const normalized = normalizePublicOrigin(value);
    if (!normalized) return;
    try {
      localStorage.setItem(PUBLIC_SITE_PREF_KEY, normalized);
    } catch {
      // ignore
    }
  };

  const getTableOrderUrl = (tableNum: string, storeId = previewStoreId) => {
    const origin = siteOrigin;
    const found = tableQrs.find(q => q.storeId === storeId && String(q.tableNumber) === String(tableNum));
    // Use /order?query — path /qr/:code 404s on the Laravel marketing site unless SPA routes are mounted.
    const params = new URLSearchParams({
      fulfillment: 'DINE_IN',
      store: storeId,
      table: String(tableNum),
    });
    if (found?.qrCode) params.set('qr', found.qrCode);
    return `${origin}/order?${params.toString()}`;
  };

  const currentPreviewUrl = getTableOrderUrl(previewTable);
  const currentQrSvg = generateQrSvg(currentPreviewUrl, 160);

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/api/v1/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (res.ok) {
        toast.success('店内・テーブル注文設定を保存しました！');
        onSaved?.();
      } else {
        toast.error(await errorMessage(res, '設定の保存に失敗しました'));
      }
    } catch {
      toast.error('通信エラーが発生しました');
    } finally {
      setSaving(false);
    }
  };

  const escapeHtml = (value: unknown): string =>
    String(value ?? '').replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);

  const handlePrintSingleTableQr = (tableNum: string) => {
    const url = getTableOrderUrl(tableNum, selectedStore.id);
    const qrSvg = generateQrSvg(url, 200);
    const safeStoreName = escapeHtml(selectedStore.name);
    const safePrefix = escapeHtml(form.dineInTablePrefix);
    const safeTable = escapeHtml(tableNum);
    const safeUrl = escapeHtml(url);
    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>テーブル ${safeTable} - QRコードスタンド</title>
  <style>
    @page { size: A5 portrait; margin: 10mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; text-align: center; color: #111; padding: 20px; }
    .card { border: 3px solid #ea580c; border-radius: 16px; padding: 24px; max-width: 420px; margin: 0 auto; box-shadow: 0 4px 12px rgba(0,0,0,0.08); }
    .store-name { font-size: 18px; font-weight: 800; color: #ea580c; margin-bottom: 4px; }
    .title { font-size: 24px; font-weight: 900; margin: 8px 0; }
    .table-badge { display: inline-block; background: #000; color: #fff; font-size: 26px; font-weight: 900; padding: 6px 20px; border-radius: 999px; margin: 12px 0; }
    .qr-box { margin: 16px auto; width: 200px; height: 200px; }
    .instructions { font-size: 14px; font-weight: 700; line-height: 1.6; margin: 12px 0; }
    .step { font-size: 13px; color: #4b5563; margin-top: 8px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="store-name">本格インド料理 アダルサ ${safeStoreName}</div>
    <div class="title">お席からスマホでご注文</div>
    <div class="table-badge">${safePrefix}${safeTable} 番席</div>
    <div class="qr-box">${qrSvg}</div>
    <div class="instructions">カメラアプリでQRコードを読み取ってください。<br />メニューの閲覧とお席からのご注文が可能です。</div>
    <div class="step" style="font-size:11px;word-break:break-all;color:#6b7280;margin-top:10px;">${safeUrl}</div>
    <div class="step">※ お会計は食後にレジカウンターにてお申し付けください</div>
  </div>
</body>
</html>`;
    printHtml(html);
  };

  const handleBatchPrintAllTables = () => {
    const safeStoreName = escapeHtml(selectedStore.name);
    const safePrefix = escapeHtml(form.dineInTablePrefix);
    const cardsHtml = parsedTables.map(tNum => {
      const url = getTableOrderUrl(tNum, selectedStore.id);
      const qrSvg = generateQrSvg(url, 180);
      const safeT = escapeHtml(tNum);
      return `
      <div class="card" style="page-break-after: always; margin-bottom: 30px;">
        <div class="store-name">本格インド料理 アダルサ ${safeStoreName}</div>
        <div class="title">お席からスマホでラクラク注文</div>
        <div class="table-badge">${safePrefix}${safeT} 番席</div>
        <div class="qr-box">${qrSvg}</div>
        <div class="instructions">カメラでQRコードを読み取って注文画面へ</div>
        <div class="step">テーブル番号: <strong>${safeT}</strong>（食後にレジにてお会計）</div>
      </div>
      `;
    }).join('\n');

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>全テーブルQRコード一括印刷 - ${safeStoreName}</title>
  <style>
    @page { size: A5 portrait; margin: 10mm; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; text-align: center; color: #111; margin: 0; padding: 10px; }
    .card { border: 3px solid #ea580c; border-radius: 16px; padding: 24px; max-width: 420px; margin: 0 auto 30px auto; }
    .store-name { font-size: 16px; font-weight: 800; color: #ea580c; margin-bottom: 4px; }
    .title { font-size: 22px; font-weight: 900; margin: 8px 0; }
    .table-badge { display: inline-block; background: #000; color: #fff; font-size: 24px; font-weight: 900; padding: 6px 20px; border-radius: 999px; margin: 12px 0; }
    .qr-box { margin: 16px auto; width: 180px; height: 180px; }
    .instructions { font-size: 14px; font-weight: 700; line-height: 1.5; margin: 8px 0; }
    .step { font-size: 12px; color: #4b5563; margin-top: 6px; }
  </style>
</head>
<body>
  ${cardsHtml}
</body>
</html>`;
    printHtml(html);
  };

  return (
    <div style={panelStyle}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '14px', borderBottom: '1px solid #e5e7eb', paddingBottom: '1rem', marginBottom: '1.25rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{ width: '38px', height: '38px', borderRadius: '10px', backgroundColor: '#fff7ed', color: '#ea580c', display: 'grid', placeItems: 'center' }}>
            <UtensilsCrossed size={22} />
          </div>
          <div>
            <h3 style={{ fontSize: '1.18rem', fontWeight: 800, margin: 0, color: '#111827' }}>
              Table Ordering & Dine-in System（店内・テーブル注文システム設定）
            </h3>
            <p style={{ margin: 0, fontSize: '0.84rem', color: '#6b7280' }}>
              お客様がテーブルのQRコードをスキャンして店内から直接スマートフォンで注文できるシステムです。
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          style={saveButtonStyle}
        >
          <CheckCircle2 size={16} />
          {saving ? '保存中…' : 'テーブル注文設定を保存'}
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px' }}>
        {/* Left Column: Form Controls */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Operating Hours & Tax Rate */}
          <div style={cardStyle}>
            <h4 style={cardHeadingStyle}>
              <Sliders size={16} color="#ea580c" /> 営業時間・消費税率
            </h4>

            <div style={{ marginBottom: '14px' }}>
              <label style={labelStyle}>店内テーブル注文 受付時間帯</label>
              <input
                type="text"
                value={form.dineInHours}
                onChange={e => update({ dineInHours: e.target.value })}
                placeholder="11:00-15:00, 17:00-22:30"
                style={inputStyle}
              />
              <p style={helpTextStyle}>「開始-終了」をカンマで区切って入力（例: 11:00-15:00, 17:00-22:30）</p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={labelStyle}>店内飲食 消費税率 (%)</label>
                <input
                  type="number"
                  min="0"
                  max="25"
                  value={form.dineInTaxRatePercent}
                  onChange={e => update({ dineInTaxRatePercent: Number(e.target.value) || 10 })}
                  style={inputStyle}
                />
                <p style={helpTextStyle}>店内飲食は標準税率10%（テイクアウトは8%軽減税率）</p>
              </div>

              <div>
                <label style={labelStyle}>テーブル番号プレフィックス</label>
                <input
                  type="text"
                  value={form.dineInTablePrefix}
                  onChange={e => update({ dineInTablePrefix: e.target.value })}
                  placeholder="テーブル "
                  style={inputStyle}
                />
                <p style={helpTextStyle}>例: 「テーブル 」「T-」など</p>
              </div>
            </div>
          </div>

          {/* Tables Management */}
          <div style={cardStyle}>
            <h4 style={cardHeadingStyle}>
              <Store size={16} color="#ea580c" /> 席数・テーブル番号リスト
            </h4>

            <div style={{ marginBottom: '12px' }}>
              <label style={labelStyle}>登録テーブル・座席名（カンマまたは改行区切り）</label>
              <textarea
                rows={3}
                value={form.dineInTableNames}
                onChange={e => update({ dineInTableNames: e.target.value })}
                placeholder="1, 2, 3, 4, 5, 6, 7, 8, 9, 10, カウンター1, カウンター2"
                style={{ ...inputStyle, minHeight: '80px', resize: 'vertical' }}
              />
              <p style={helpTextStyle}>
                現在登録席数: <strong>{parsedTables.length} 席</strong>（カンマで区切ると個別QRコードが生成されます）
              </p>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingTop: '4px' }}>
              <label style={checkboxLabelStyle}>
                <input
                  type="checkbox"
                  checked={form.dineInRequireTableNumber}
                  onChange={e => update({ dineInRequireTableNumber: e.target.checked })}
                  style={checkboxStyle}
                />
                <span>注文時にテーブル番号の選択・指定を必須にする</span>
              </label>

              <label style={checkboxLabelStyle}>
                <input
                  type="checkbox"
                  checked={form.dineInAllowPayAtRegister}
                  onChange={e => update({ dineInAllowPayAtRegister: e.target.checked })}
                  style={checkboxStyle}
                />
                <span>食後にレジカウンターでのお会計を許可する（現金・電子マネー対応）</span>
              </label>

              <label style={checkboxLabelStyle}>
                <input
                  type="checkbox"
                  checked={form.dineInAllowOnlinePay}
                  onChange={e => update({ dineInAllowOnlinePay: e.target.checked })}
                  style={checkboxStyle}
                />
                <span>お席でのカード／キャッシュレス会計リクエストを許可する</span>
              </label>
              {squareConfigured === false && form.dineInAllowOnlinePay && (
                <p style={{ ...helpTextStyle, margin: '0 0 0 28px', color: '#b45309' }}>
                  Square はサーバー未設定です。ゲストには「スタッフが端末を持参」と表示され、お会計通知のみ行われます。
                </p>
              )}
              {squareConfigured === true && (
                <p style={{ ...helpTextStyle, margin: '0 0 0 28px', color: '#047857' }}>
                  Square 接続済み（環境変数）。スタッフ端末・リンク決済が利用可能です。
                </p>
              )}
            </div>
          </div>

          {/* Cashier tender types */}
          <div style={cardStyle}>
            <h4 style={cardHeadingStyle}>
              <CreditCard size={16} color="#ea580c" /> レジ精算で使える支払い方法
            </h4>
            <p style={{ ...helpTextStyle, marginTop: 0 }}>
              現金カウンター／POS に表示する決済手段です。最低1つは有効にしてください。
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
              {ALL_CASHIER_PAYMENT_METHODS.map(method => (
                <label key={method.id} style={checkboxLabelStyle}>
                  <input
                    type="checkbox"
                    checked={form.cashierPaymentMethods[method.id] !== false}
                    onChange={e => {
                      const next = { ...form.cashierPaymentMethods, [method.id]: e.target.checked };
                      const anyOn = Object.values(next).some(Boolean);
                      if (!anyOn) {
                        toast.error('少なくとも1つの支払い方法を有効にしてください');
                        return;
                      }
                      update({ cashierPaymentMethods: next });
                    }}
                    style={checkboxStyle}
                  />
                  <span>{method.labelJa}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Customer Note */}
          <div style={cardStyle}>
            <h4 style={cardHeadingStyle}>
              <Info size={16} color="#ea580c" /> お客様への案内メッセージ
            </h4>
            <textarea
              rows={2}
              value={form.dineInNoteJa}
              onChange={e => update({ dineInNoteJa: e.target.value })}
              style={{ ...inputStyle, resize: 'vertical' }}
              placeholder="テーブルのお席からご注文いただけます。お会計は食後にレジにてお願いいたします。"
            />
          </div>
        </div>

        {/* Right Column: Instant QR Generator & Stand Printing */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <h4 style={{ ...cardHeadingStyle, margin: 0 }}>
              <QrCode size={18} color="#ea580c" /> テーブル用QRコード生成＆印刷
            </h4>
            <span style={{ fontSize: '0.78rem', color: '#ea580c', fontWeight: 800, backgroundColor: '#fff7ed', padding: '3px 8px', borderRadius: '6px' }}>
              各席設置用スタンド
            </span>
          </div>

          <p style={{ margin: '0 0 12px', fontSize: '0.82rem', color: '#6b7280', lineHeight: 1.5 }}>
            「対象店舗」を選ぶとその店舗専用のQRを発行します。お客様がスキャンすると、<strong>店舗とテーブルが自動選択</strong>された店内注文画面が開きます（GPSの最寄店では上書きしません）。
          </p>

          <div style={{ marginBottom: '14px' }}>
            <label style={labelStyle}>公開サイトURL（スマホが開く先）</label>
            <input
              style={inputStyle}
              value={publicOrigin}
              onChange={e => persistPublicOrigin(e.target.value)}
              onBlur={e => {
                const normalized = normalizePublicOrigin(e.target.value) || DEFAULT_PUBLIC_SITE;
                persistPublicOrigin(normalized);
              }}
              placeholder="https://adarsha.jp"
              autoComplete="off"
            />
            <p style={{ margin: '6px 0 0', fontSize: '0.75rem', color: publicOriginLooksLocal ? '#b91c1c' : '#6b7280', lineHeight: 1.45 }}>
              {publicOriginLooksLocal
                ? 'localhost / 社内IP だとお客様のスマホで「サイトにアクセスできません」になります。公開ドメイン（例: https://adarsha.jp）を入れてから印刷してください。'
                : `印刷されるQRは ${siteOrigin} を開きます。AdminのURLではなく、お客様向け公開サイトを指定してください。`}
            </p>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
            <div>
              <label style={labelStyle}>対象店舗</label>
              <select
                value={previewStoreId}
                onChange={e => {
                  setPreviewStoreId(e.target.value);
                  toast.success(`対象店舗を切り替えました。QRは「${stores.find(s => s.id === e.target.value)?.name || e.target.value}」用に同期します`, {
                    id: 'qr-target-store',
                    duration: 2200,
                  });
                }}
                style={inputStyle}
              >
                {stores.map(st => (
                  <option key={st.id} value={st.id}>
                    No.{st.number} {st.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={labelStyle}>プレビュー座席</label>
              <select
                value={previewTable}
                onChange={e => setPreviewTable(e.target.value)}
                style={inputStyle}
              >
                {parsedTables.map(tNum => (
                  <option key={tNum} value={tNum}>
                    {form.dineInTablePrefix}{tNum} 番席
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              marginBottom: 14,
              padding: '10px 12px',
              borderRadius: 8,
              background: storeQrReadyCount >= parsedTables.length ? '#ecfdf5' : '#fff7ed',
              border: `1px solid ${storeQrReadyCount >= parsedTables.length ? '#a7f3d0' : '#fed7aa'}`,
            }}
          >
            <div style={{ fontSize: '0.78rem', color: '#374151', lineHeight: 1.45 }}>
              <strong style={{ color: '#111827' }}>{selectedStore.name}</strong>
              {' · '}
              QR発行済み {storeQrReadyCount}/{parsedTables.length} 席
              {storeQrReadyCount < parsedTables.length ? '（未発行席は印刷時に store+table で自動解決）' : '（スキャンで店舗・席を自動セット）'}
            </div>
            <button
              type="button"
              disabled={syncingQr}
              onClick={async () => {
                const list = await refreshTableQrs();
                const ready = parsedTables.filter(tNum =>
                  list.some(q => q.storeId === previewStoreId && String(q.tableNumber) === String(tNum) && q.qrCode),
                ).length;
                toast.success(`${selectedStore.name} のQRを同期しました（${ready}/${parsedTables.length}席）`, {
                  id: 'qr-sync-store',
                });
              }}
              style={{
                ...printSingleButtonStyle,
                padding: '6px 10px',
                fontSize: '0.78rem',
                opacity: syncingQr ? 0.65 : 1,
                cursor: syncingQr ? 'wait' : 'pointer',
              }}
            >
              <Store size={14} />
              {syncingQr ? '同期中…' : 'この店舗のQRを同期'}
            </button>
          </div>

          {/* QR Code Stand Preview Card */}
          <div style={{ border: '2px dashed #ea580c', borderRadius: '14px', padding: '20px', textAlign: 'center', backgroundColor: '#fffdfb', marginBottom: '16px' }}>
            <div style={{ fontSize: '0.86rem', fontWeight: 800, color: '#ea580c' }}>
              本格インド料理 アダルサ {selectedStore.name}
            </div>
            <div style={{ fontSize: '1.15rem', fontWeight: 900, color: '#111827', margin: '4px 0' }}>
              お席からスマホでご注文
            </div>
            <div style={{ display: 'inline-block', backgroundColor: '#111827', color: '#fff', fontWeight: 900, fontSize: '1.05rem', padding: '4px 16px', borderRadius: '999px', margin: '8px 0' }}>
              {form.dineInTablePrefix}{previewTable} 番席
            </div>

            <div style={{ margin: '14px auto', width: '160px', height: '160px' }} dangerouslySetInnerHTML={{ __html: currentQrSvg }} />

            <div style={{ fontSize: '0.78rem', color: '#4b5563', lineHeight: 1.4, wordBreak: 'break-all' }}>
              <code>{currentPreviewUrl}</code>
            </div>
          </div>

          {/* Actions */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <button
              type="button"
              onClick={() => {
                if (publicOriginLooksLocal) {
                  toast.error('公開サイトURLを https://adarsha.jp などに設定してから印刷してください');
                  return;
                }
                handlePrintSingleTableQr(previewTable);
              }}
              style={printSingleButtonStyle}
            >
              <Printer size={16} />
              <span>「{form.dineInTablePrefix}{previewTable} 番席」のQRコードを印刷</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (publicOriginLooksLocal) {
                  toast.error('公開サイトURLを https://adarsha.jp などに設定してから印刷してください');
                  return;
                }
                handleBatchPrintAllTables();
              }}
              style={printBatchButtonStyle}
            >
              <QrCode size={16} />
              <span>全テーブル（{parsedTables.length}席）のQRコードを一括印刷</span>
            </button>

            <a
              href={(() => {
                // Local admin preview should open this SPA origin so it never 404s on the marketing site.
                if (typeof window === 'undefined') return currentPreviewUrl;
                const local = window.location.origin;
                if (/localhost|127\.0\.0\.1/.test(local)) {
                  try {
                    const u = new URL(currentPreviewUrl);
                    return `${local}${u.pathname}${u.search}`;
                  } catch {
                    return `${local}/order`;
                  }
                }
                return currentPreviewUrl;
              })()}
              target="_blank"
              rel="noreferrer"
              style={previewLinkStyle}
            >
              <ExternalLink size={14} />
              <span>お客様のスマホ注文画面を別タブでテスト表示</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

const panelStyle: CSSProperties = {
  backgroundColor: '#fff',
  border: '1px solid #e5e7eb',
  borderRadius: '12px',
  padding: '20px',
  boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
};

const cardStyle: CSSProperties = {
  backgroundColor: '#f9fafb',
  border: '1px solid #e5e7eb',
  borderRadius: '10px',
  padding: '16px',
};

const cardHeadingStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  fontSize: '0.94rem',
  fontWeight: 700,
  margin: '0 0 12px',
  color: '#1f2937',
};

const labelStyle: CSSProperties = {
  display: 'block',
  fontSize: '0.84rem',
  fontWeight: 700,
  color: '#374151',
  marginBottom: '5px',
};

const helpTextStyle: CSSProperties = {
  margin: '4px 0 0',
  fontSize: '0.76rem',
  color: '#6b7280',
};

const inputStyle: CSSProperties = {
  width: '100%',
  padding: '8px 12px',
  borderRadius: '8px',
  border: '1px solid #d1d5db',
  backgroundColor: '#fff',
  fontSize: '0.88rem',
  fontWeight: 600,
  color: '#1f2937',
  boxSizing: 'border-box',
};

const checkboxLabelStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  fontSize: '0.84rem',
  fontWeight: 600,
  color: '#374151',
  cursor: 'pointer',
};

const checkboxStyle: CSSProperties = {
  width: '16px',
  height: '16px',
  accentColor: '#ea580c',
  cursor: 'pointer',
};

const saveButtonStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  padding: '9px 18px',
  backgroundColor: '#ea580c',
  color: '#fff',
  border: 'none',
  borderRadius: '8px',
  fontWeight: 700,
  fontSize: '0.88rem',
  cursor: 'pointer',
  boxShadow: '0 2px 6px rgba(234, 88, 12, 0.25)',
};

const printSingleButtonStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '6px',
  padding: '10px 14px',
  backgroundColor: '#fff',
  color: '#1f2937',
  border: '1.5px solid #d1d5db',
  borderRadius: '8px',
  fontWeight: 700,
  fontSize: '0.86rem',
  cursor: 'pointer',
};

const printBatchButtonStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '6px',
  padding: '10px 14px',
  backgroundColor: '#ea580c',
  color: '#fff',
  border: 'none',
  borderRadius: '8px',
  fontWeight: 700,
  fontSize: '0.86rem',
  cursor: 'pointer',
  boxShadow: '0 2px 6px rgba(234, 88, 12, 0.2)',
};

const previewLinkStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '6px',
  padding: '8px 12px',
  color: '#2563eb',
  fontSize: '0.82rem',
  fontWeight: 700,
  textDecoration: 'none',
};
