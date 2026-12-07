import { useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'react-hot-toast';
import { Banknote, Bell, Gift, Mail, Pencil, Plus, Search, ShoppingBag, Stamp, UserCircle, UserPlus, UtensilsCrossed, Wrench } from 'lucide-react';
import { apiFetch, errorMessage } from '../../lib/api';
import { formatOrderNumber, yen } from '../../lib/format';

/** What a tab should do when it opens from the top bar (e.g. open its "add" form). */
export interface TabIntent {
  action: 'add-item' | 'new-offer' | 'add-user' | 'stamp' | 'search' | 'section';
  value?: string;
  /** Sub-section for combined admin pages (Staff & Members / Messages & LINE / Stamps & Loyalty). */
  section?: 'staff' | 'members' | 'messages' | 'line' | 'offers';
  nonce: number;
}
export type Navigate = (tab: string, intent?: Omit<TabIntent, 'nonce'>) => void;

interface SearchResults {
  orders: { id: string; number: number; status: string; fulfillment: string; customerName: string; createdAt: string }[];
  members: { id: string; name: string; email: string; phone: string }[];
  menuItems: { id: string; nameEn: string; nameJa: string | null; price: number; isSoldOut: boolean }[];
  messages: { id: string; name: string; type: string; createdAt: string; isRead: boolean }[];
}
interface Note {
  id: string;
  tone: 'critical' | 'warning' | 'info';
  title: string;
  detail?: string;
  tab: string;
  at?: string;
}

const SEARCH_DELAY_MS = 250;
const NOTIFY_POLL_MS = 20_000;
const STATUS: Record<string, string> = { NEW: 'New', CONFIRMED: 'Cooking', READY: 'Ready', COMPLETED: 'Done', CANCELLED: 'Cancelled' };

/** Closes a popover on outside click or Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => ref.current && !ref.current.contains(e.target as Node) && close();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);
  return ref;
}

export function GlobalSearch({ isAdmin: _isAdmin, onNavigate }: { isAdmin: boolean; onNavigate: Navigate }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResults | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const inputRef = useRef<HTMLInputElement>(null);

  // "/" focuses the search from anywhere in the admin.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) && !target.isContentEditable) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiFetch(`/api/v1/dashboard/search?q=${encodeURIComponent(q)}`);
        if (!cancelled && res.ok) setResults(await res.json());
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, SEARCH_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const go = (tab: string, intent?: Omit<TabIntent, 'nonce'>) => {
    onNavigate(tab, intent);
    setOpen(false);
    setQuery('');
    setResults(null);
  };
  const shown = query.trim() ? results : null;
  const total = shown ? shown.orders.length + shown.members.length + shown.menuItems.length + shown.messages.length : 0;

  return (
    <div ref={ref} className="tb-search">
      <Search size={18} className="tb-search-icon" aria-hidden="true" />
      <input
        ref={inputRef}
        type="search"
        value={query}
        onChange={e => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder="Search orders, members, menu…  ( / )"
        aria-label="Search the admin"
        aria-expanded={open && Boolean(shown)}
        aria-controls="admin-search-results"
      />
      {open && query.trim() && (
        <div id="admin-search-results" className="tb-pop tb-search-pop" role="listbox" aria-busy={loading}>
          {!shown ? (
            <p className="tb-pop-empty">Searching…</p>
          ) : total === 0 ? (
            <p className="tb-pop-empty">Nothing found for “{query.trim()}”.</p>
          ) : (
            <>
              <Group title="Orders" items={shown.orders.map(order => ({
                key: order.id,
                icon: <ShoppingBag size={16} />,
                title: `#${formatOrderNumber(order.number)} · ${order.customerName}`,
                detail: `${STATUS[order.status] ?? order.status} · ${new Date(order.createdAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`,
                onSelect: () => go('Orders'),
              }))} />
              <Group title="Members" items={shown.members.map(member => ({
                key: member.id,
                icon: <UserCircle size={16} />,
                title: member.name,
                detail: [member.email, member.phone].filter(Boolean).join(' · '),
                onSelect: () => go('Staff & Members', { action: 'search', value: member.email, section: 'members' }),
              }))} />
              <Group title="Menu" items={shown.menuItems.map(item => ({
                key: item.id,
                icon: <UtensilsCrossed size={16} />,
                title: item.nameJa || item.nameEn,
                detail: `${item.nameEn} · ${yen(item.price)}${item.isSoldOut ? ' · sold out' : ''}`,
                onSelect: () => go('Menu Management'),
              }))} />
              <Group title="Messages" items={shown.messages.map(message => ({
                key: message.id,
                icon: <Mail size={16} />,
                title: message.name,
                detail: `${message.type.toLowerCase()}${message.isRead ? '' : ' · unread'}`,
                onSelect: () => go('Messages & LINE', { action: 'section', section: 'messages' }),
              }))} />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Group({ title, items }: { title: string; items: { key: string; icon: ReactNode; title: string; detail: string; onSelect: () => void }[] }) {
  if (items.length === 0) return null;
  return (
    <div className="tb-group">
      <div className="tb-group-title">{title}</div>
      {items.map(item => (
        <button key={item.key} type="button" role="option" aria-selected="false" className="tb-row" onClick={item.onSelect}>
          <span className="tb-row-icon">{item.icon}</span>
          <span className="tb-row-text">
            <strong>{item.title}</strong>
            {item.detail && <small>{item.detail}</small>}
          </span>
        </button>
      ))}
    </div>
  );
}

export function NotificationBell({ onNavigate }: { onNavigate: Navigate }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));

  useEffect(() => {
    const load = () =>
      apiFetch('/api/v1/dashboard/notifications')
        .then(res => (res.ok ? res.json() : null))
        .then(data => {
          if (!data) return;
          setNotes(data.items);
          setCount(data.count);
        })
        .catch(() => undefined);
    load();
    const onSettingsUpdated = () => load();
    window.addEventListener('adarsha:settings-updated', onSettingsUpdated);
    const intervalId = setInterval(load, NOTIFY_POLL_MS);
    return () => {
      window.removeEventListener('adarsha:settings-updated', onSettingsUpdated);
      clearInterval(intervalId);
    };
  }, []);

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="tb-icon-btn" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label={count ? `${count} notifications` : 'Notifications'}>
        <Bell size={22} />
        {count > 0 && <span className="tb-count">{count > 99 ? '99+' : count}</span>}
      </button>
      {open && (
        <div className="tb-pop tb-pop-right" role="dialog" aria-label="Notifications">
          <div className="tb-pop-head">Notifications</div>
          {notes.length === 0 ? (
            <p className="tb-pop-empty">All caught up — nothing needs attention.</p>
          ) : (
            notes.map(note => (
              <button key={note.id} type="button" className={`tb-row tb-note is-${note.tone}`} onClick={() => { onNavigate(note.tab); setOpen(false); }}>
                <span className="tb-dot" aria-hidden="true" />
                <span className="tb-row-text">
                  <strong>{note.title}</strong>
                  {(note.detail || note.at) && (
                    <small>{[note.detail, note.at && new Date(note.at).toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ')}</small>
                  )}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function QuickAdd({ isAdmin, onNavigate }: { isAdmin: boolean; onNavigate: Navigate }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const actions: { label: string; detail: string; icon: ReactNode; tab: string; action?: TabIntent['action']; adminOnly?: boolean }[] = [
    { label: 'Cash Counter / POS', detail: 'Settle bills & drawer cash', icon: <Banknote size={16} />, tab: 'Cash Counter' },
    { label: 'Menu item', detail: 'Add a dish to the menu', icon: <UtensilsCrossed size={16} />, tab: 'Menu Management', action: 'add-item' },
    { label: 'Give a stamp', detail: 'Scan a member at the counter', icon: <Stamp size={16} />, tab: 'Stamps, Offers & Points', action: 'stamp' },
    { label: 'Offer', detail: 'Discount or member special', icon: <Gift size={16} />, tab: 'Stamps, Offers & Points', action: 'new-offer', adminOnly: true },
    { label: 'Staff user', detail: 'Admin, staff or kitchen account', icon: <UserPlus size={16} />, tab: 'Staff & Members', action: 'add-user', adminOnly: true },
  ];
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" className="tb-add-btn" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-haspopup="menu">
        <Plus size={18} />
        <span className="adm-hide-sm">Quick Add</span>
      </button>
      {open && (
        <div className="tb-pop tb-pop-right" role="menu">
          {actions.filter(a => isAdmin || !a.adminOnly).map(a => (
            <button
              key={a.label}
              type="button"
              role="menuitem"
              className="tb-row"
              onClick={() => {
                onNavigate(
                  a.tab,
                  a.action
                    ? { action: a.action, ...(a.action === 'add-user' ? { section: 'staff' as const } : {}) }
                    : undefined,
                );
                setOpen(false);
              }}
            >
              <span className="tb-row-icon">{a.icon}</span>
              <span className="tb-row-text"><strong>{a.label}</strong><small>{a.detail}</small></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function OrderingStatusToggle() {
  const [orderingEnabled, setOrderingEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const loadGen = useRef(0);

  const load = () => {
    const gen = ++loadGen.current;
    apiFetch('/api/v1/settings')
      .then(res => res.json())
      .then(data => {
        if (gen === loadGen.current) setOrderingEnabled(data.orderingEnabled !== false);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, []);

  const toggle = async () => {
    if (orderingEnabled === null || saving) return;
    const next = !orderingEnabled;
    setSaving(true);
    try {
      const res = await apiFetch('/api/v1/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderingEnabled: next }),
      });
      if (res.ok) {
        loadGen.current += 1;
        setOrderingEnabled(next);
        toast.success(
          next
            ? '注文受付システムを ON にしました。（フードカードに注文ボタンが表示されます）'
            : '注文受付システムを OFF にしました。（フードカードの注文ボタンが非表示になります）'
        );
      } else {
        toast.error('切り替えに失敗しました。');
      }
    } catch {
      toast.error('通信エラーが発生しました。');
    } finally {
      setSaving(false);
    }
  };

  if (orderingEnabled === null) return null;

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={saving}
      title={orderingEnabled ? '注文受付中 (クリックで受付停止・注文ボタン非表示)' : '注文受付停止中 (クリックで注文受付開始)'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        padding: '0.4rem 0.85rem',
        borderRadius: '9999px',
        border: `1px solid ${orderingEnabled ? '#86efac' : '#fca5a5'}`,
        backgroundColor: orderingEnabled ? '#f0fdf4' : '#fef2f2',
        color: orderingEnabled ? '#15803d' : '#b91c1c',
        fontSize: '0.82rem',
        fontWeight: 600,
        cursor: 'pointer',
        transition: 'all 0.2s ease',
      }}
    >
      <span
        style={{
          width: '8px',
          height: '8px',
          borderRadius: '50%',
          backgroundColor: orderingEnabled ? '#22c55e' : '#ef4444',
          display: 'inline-block',
          boxShadow: orderingEnabled ? '0 0 6px rgba(34, 197, 94, 0.6)' : 'none',
        }}
      />
      <span>{orderingEnabled ? '注文システム: ON' : '注文システム: OFF'}</span>
    </button>
  );
}

const DEFAULT_MAINTENANCE_JA = 'ただいまWebアプリはメンテナンス中です。しばらくしてから再度アクセスしてください。';
const DEFAULT_MAINTENANCE_EN = 'This web app is currently under maintenance. Please check back soon.';

export function MaintenanceNoticeToggle({ isAdmin }: { isAdmin: boolean }) {
  const [maintenanceMode, setMaintenanceMode] = useState<boolean | null>(null);
  const [messageJa, setMessageJa] = useState(DEFAULT_MAINTENANCE_JA);
  const [messageEn, setMessageEn] = useState(DEFAULT_MAINTENANCE_EN);
  const [saving, setSaving] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const loadGen = useRef(0);
  const editorRef = useDismiss(editorOpen, () => setEditorOpen(false));

  const load = () => {
    const gen = ++loadGen.current;
    apiFetch('/api/v1/settings')
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!data || gen !== loadGen.current) return;
        setMaintenanceMode(Boolean(data.maintenanceMode));
        if (typeof data.maintenanceMessageJa === 'string' && data.maintenanceMessageJa.trim()) {
          setMessageJa(data.maintenanceMessageJa.trim());
        }
        if (typeof data.maintenanceMessageEn === 'string' && data.maintenanceMessageEn.trim()) {
          setMessageEn(data.maintenanceMessageEn.trim());
        }
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    load();
    const onSettingsUpdated = () => load();
    window.addEventListener('adarsha:settings-updated', onSettingsUpdated);
    const timer = setInterval(load, 15_000);
    return () => {
      window.removeEventListener('adarsha:settings-updated', onSettingsUpdated);
      clearInterval(timer);
    };
  }, []);

  const saveMaintenance = async (nextMode: boolean, nextJa: string, nextEn: string) => {
    if (!isAdmin) {
      toast.error('メンテナンス通知の変更は管理者のみ可能です');
      return;
    }
    setSaving(true);
    try {
      const cleanJa = nextJa.trim() || DEFAULT_MAINTENANCE_JA;
      const cleanEn = nextEn.trim() || DEFAULT_MAINTENANCE_EN;
      const res = await apiFetch('/api/v1/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          maintenanceMode: nextMode,
          maintenanceMessageJa: cleanJa,
          maintenanceMessageEn: cleanEn,
        }),
      });
      if (!res.ok) {
        toast.error(await errorMessage(res, 'メンテナンス通知の更新に失敗しました。'));
        return;
      }
      loadGen.current += 1;
      setMaintenanceMode(nextMode);
      setMessageJa(cleanJa);
      setMessageEn(cleanEn);
      setEditorOpen(false);
      window.dispatchEvent(new Event('adarsha:settings-updated'));
      toast.success(
        nextMode
          ? 'メンテナンス通知を ON にしました。（フロントエンドに表示されます）'
          : 'メンテナンス通知を OFF にしました。（フロントエンドから非表示になります）',
      );
    } catch {
      toast.error('通信エラーが発生しました。');
    } finally {
      setSaving(false);
    }
  };

  if (maintenanceMode === null) return null;

  return (
    <div ref={editorRef} style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
      <button
        type="button"
        onClick={() => saveMaintenance(!maintenanceMode, messageJa, messageEn)}
        disabled={saving || !isAdmin}
        aria-pressed={maintenanceMode}
        title={
          !isAdmin
            ? '管理者のみ変更できます'
            : maintenanceMode
              ? 'メンテナンス通知を表示中（クリックで解除）'
              : 'クリックでフロントエンドにメンテナンス通知を表示'
        }
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          padding: '0.4rem 0.75rem',
          borderRadius: isAdmin ? '9999px 0 0 9999px' : '9999px',
          border: `1px solid ${maintenanceMode ? '#f59e0b' : '#d1d5db'}`,
          backgroundColor: maintenanceMode ? '#fffbeb' : '#f9fafb',
          color: maintenanceMode ? '#b45309' : '#4b5563',
          fontSize: '0.82rem',
          fontWeight: 600,
          cursor: !isAdmin ? 'not-allowed' : 'pointer',
          opacity: !isAdmin ? 0.7 : 1,
          whiteSpace: 'nowrap',
          transition: 'all 0.2s ease',
        }}
      >
        <Wrench size={14} aria-hidden="true" />
        <span
          style={{
            width: '8px',
            height: '8px',
            borderRadius: '50%',
            backgroundColor: maintenanceMode ? '#f59e0b' : '#9ca3af',
            display: 'inline-block',
            boxShadow: maintenanceMode ? '0 0 6px rgba(245, 158, 11, 0.7)' : 'none',
          }}
        />
        <span><span className="adm-hide-sm">Maintenance: </span>{maintenanceMode ? 'ON' : 'OFF'}</span>
      </button>
      {isAdmin && (
        <button
          type="button"
          onClick={() => setEditorOpen(o => !o)}
          disabled={saving}
          aria-expanded={editorOpen}
          aria-label="Edit maintenance notification message"
          title="通知メッセージ編集 / Edit notification"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '0.4rem 0.55rem',
            borderRadius: '0 9999px 9999px 0',
            border: `1px solid ${maintenanceMode ? '#f59e0b' : '#d1d5db'}`,
            borderLeft: 'none',
            backgroundColor: maintenanceMode ? '#fef3c7' : '#f3f4f6',
            color: maintenanceMode ? '#92400e' : '#4b5563',
            cursor: 'pointer',
            height: '32px',
          }}
        >
          <Pencil size={13} aria-hidden="true" />
        </button>
      )}
      {editorOpen && isAdmin && (
        <div className="tb-pop tb-pop-right" role="dialog" aria-label="Maintenance notification settings" style={{ width: '340px', padding: '14px' }}>
          <div className="tb-pop-head" style={{ padding: '0 0 8px 0', borderBottom: '1px solid #e5e7eb', marginBottom: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Web App Maintenance Notice</span>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: maintenanceMode ? '#b45309' : '#6b7280' }}>
              {maintenanceMode ? 'ACTIVE' : 'OFF'}
            </span>
          </div>
          <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: '#374151', marginBottom: '4px' }}>
            Japanese message (日本語)
          </label>
          <textarea
            rows={2}
            value={messageJa}
            onChange={e => setMessageJa(e.target.value)}
            maxLength={500}
            style={{ width: '100%', padding: '7px 9px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.82rem', marginBottom: '10px', resize: 'vertical' }}
          />
          <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: '#374151', marginBottom: '4px' }}>
            English message
          </label>
          <textarea
            rows={2}
            value={messageEn}
            onChange={e => setMessageEn(e.target.value)}
            maxLength={500}
            style={{ width: '100%', padding: '7px 9px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '0.82rem', marginBottom: '12px', resize: 'vertical' }}
          />
          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
            {maintenanceMode && (
              <button
                type="button"
                disabled={saving}
                onClick={() => saveMaintenance(false, messageJa, messageEn)}
                style={{ padding: '6px 11px', borderRadius: '8px', border: '1px solid #d1d5db', backgroundColor: '#fff', color: '#374151', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}
              >
                Turn OFF
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={() => saveMaintenance(true, messageJa, messageEn)}
              style={{ padding: '6px 12px', borderRadius: '8px', border: 'none', backgroundColor: '#b45309', color: '#fff', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}
            >
              {maintenanceMode ? 'Update Notice' : 'Show on Frontend'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

