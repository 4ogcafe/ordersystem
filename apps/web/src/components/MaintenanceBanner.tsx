import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Wrench } from 'lucide-react';
import { getPublic } from '../lib/api';

const POLL_MS = 20_000;
const DEFAULT_JA = 'ただいまWebアプリはメンテナンス中です。しばらくしてから再度アクセスしてください。';
const DEFAULT_EN = 'This web app is currently under maintenance. Please check back soon.';

function readLangPreference(search: string): 'ja' | 'en' {
  try {
    const q = new URLSearchParams(search).get('lang');
    if (q === 'en' || q === 'ja') return q;
    const saved = localStorage.getItem('adarsha_dine_lang');
    if (saved === 'en' || saved === 'ja') return saved;
  } catch {
    // ignore storage access issues
  }
  return 'ja';
}

/**
 * Public-site & customer-app notification banner when maintenance mode is enabled in Admin Dashboard.
 */
export default function MaintenanceBanner() {
  const location = useLocation();
  const [notice, setNotice] = useState<{ ja: string; en: string } | null>(null);

  const checkStatus = useCallback(() => {
    let cancelled = false;
    getPublic<{
      maintenanceMode?: boolean;
      maintenanceMessageJa?: string | null;
      maintenanceMessageEn?: string | null;
    }>('/api/v1/settings', { fresh: true })
      .then(data => {
        if (cancelled) return;
        if (!data?.maintenanceMode) {
          setNotice(null);
          return;
        }
        const ja = (data.maintenanceMessageJa || '').trim() || DEFAULT_JA;
        const en = (data.maintenanceMessageEn || '').trim() || DEFAULT_EN;
        setNotice({ ja, en });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const cancel = checkStatus();
    return cancel;
  }, [checkStatus, location.pathname, location.search]);

  useEffect(() => {
    const onFocus = () => checkStatus();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkStatus();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('adarsha:settings-updated', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    const intervalId = setInterval(checkStatus, POLL_MS);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('adarsha:settings-updated', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(intervalId);
    };
  }, [checkStatus]);

  if (!notice) return null;

  const lang = readLangPreference(location.search);
  const primary = lang === 'en' ? notice.en : notice.ja;
  const secondary = lang === 'en' ? notice.ja : notice.en;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'relative',
        zIndex: 120,
        background: 'linear-gradient(90deg, #451a03 0%, #78350f 50%, #451a03 100%)',
        borderBottom: '2px solid #f59e0b',
        color: '#fffbeb',
        padding: '10px 16px',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '8px 12px',
        fontSize: '0.88rem',
        fontWeight: 600,
        textAlign: 'center',
        lineHeight: 1.45,
      }}
    >
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          backgroundColor: '#f59e0b',
          color: '#1c1917',
          padding: '2px 8px',
          borderRadius: '9999px',
          fontSize: '0.72rem',
          fontWeight: 800,
          letterSpacing: '0.03em',
        }}
      >
        <Wrench size={13} aria-hidden="true" />
        <span>MAINTENANCE</span>
      </span>
      <span>{primary}</span>
      {secondary && secondary !== primary && (
        <span style={{ fontSize: '0.8rem', fontWeight: 500, color: '#fde68a' }}>
          ({secondary})
        </span>
      )}
    </div>
  );
}
