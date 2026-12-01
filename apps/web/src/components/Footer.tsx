import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import BrandMark from './BrandMark';
import { DEFAULT_FOOTER_LINKS } from '../lib/footer';

const SOCIALS = [
  {
    key: 'instagram',
    label: 'Instagram',
    url: 'https://instagram.com/adarsha_restro',
    path: 'M12 2.2c3.2 0 3.6 0 4.8.1 1.2.1 1.8.2 2.2.4.6.2 1 .5 1.4.9.4.4.7.8.9 1.4.2.4.4 1.1.4 2.2.1 1.3.1 1.6.1 4.8s0 3.6-.1 4.8c-.1 1.2-.2 1.8-.4 2.2-.2.6-.5 1-.9 1.4-.4.4-.8.7-1.4.9-.4.2-1.1.4-2.2.4-1.3.1-1.6.1-4.8.1s-3.6 0-4.8-.1c-1.2-.1-1.8-.2-2.2-.4-.6-.2-1-.5-1.4-.9-.4-.4-.7-.8-.9-1.4-.2-.4-.4-1.1-.4-2.2C2.2 15.6 2.2 15.2 2.2 12s0-3.6.1-4.8c.1-1.2.2-1.8.4-2.2.2-.6.5-1 .9-1.4.4-.4.8-.7 1.4-.9.4-.2 1.1-.4 2.2-.4C8.4 2.2 8.8 2.2 12 2.2zm0 4.7a5.1 5.1 0 1 0 0 10.2 5.1 5.1 0 0 0 0-10.2zm0 8.4a3.3 3.3 0 1 1 0-6.6 3.3 3.3 0 0 1 0 6.6zm5.3-9.8a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4z',
  },
  {
    key: 'facebook',
    label: 'Facebook',
    url: 'https://facebook.com',
    path: 'M13.5 21v-8h2.7l.4-3.2h-3.1V7.7c0-.9.2-1.5 1.5-1.5h1.7V3.3c-.3 0-1.3-.1-2.5-.1-2.4 0-4.1 1.5-4.1 4.2v2.4H7.3V13h2.8v8h3.4z',
  },
  {
    key: 'x',
    label: 'X',
    url: 'https://x.com',
    path: 'M18.9 3H22l-6.8 7.7L23 21h-6.1l-4.8-6.3L6.6 21H3.5l7.3-8.2L3 3h6.2l4.4 5.8L18.9 3zm-1.1 16h1.7L8.2 4.9H6.4L17.8 19z',
  },
  {
    key: 'youtube',
    label: 'YouTube',
    url: 'https://youtube.com',
    path: 'M21.8 8.1c-.2-1.4-1.3-2.5-2.7-2.7C16.9 5 12 5 12 5s-4.9 0-7.1.4C3.5 5.6 2.4 6.7 2.2 8.1 1.8 10.3 1.8 12 1.8 12s0 1.7.4 3.9c.2 1.4 1.3 2.5 2.7 2.7 2.2.4 7.1.4 7.1.4s4.9 0 7.1-.4c1.4-.2 2.5-1.3 2.7-2.7.4-2.2.4-3.9.4-3.9s0-1.7-.4-3.9zM10.2 15.2V8.8L15.8 12l-5.6 3.2z',
  },
];

const SERVICES = [
  '店内飲食',
  'テイクアウト / お弁当',
  'デリバリー',
  'ケータリング',
  '貸切・イベント',
  'ギフトカード',
  '法人向けランチ',
];

const CONTACT_LINKS = [
  { label: '+81 422-36-2210', href: 'tel:+81422362210' },
  { label: 'info@adarsha.jp', href: 'mailto:info@adarsha.jp' },
  { label: 'adarsha.jp', href: 'https://adarsha.jp' },
  { label: '@adarsha_jap', href: 'https://instagram.com/adarsha_restro' },
];

const OTHER_LINKS = [
  { label: 'ブログ', to: '/blog' },
  { label: 'プライバシーポリシー', to: '/privacy-policy' },
  { label: '利用規約', to: '/refund-policy' },
  { label: '採用情報', to: '/careers' },
];

export default function Footer() {
  const { pathname } = useLocation();
  const [year] = useState(() => String(new Date().getFullYear()));

  const isCurrent = (url: string) => {
    if (url === '/') return pathname === '/';
    return pathname.startsWith(url);
  };

  return (
    <footer className="footer" role="contentinfo">
      <div className="footer-grid">
        <div className="footer-brand">
          <Link to="/" className="footer-brand-link" aria-label="Adarsha ホーム">
            <BrandMark alt="Adarsha (アダルサ) ロゴ" size={42} className="footer-brand-mark" />
            <div>
              <div className="footer-brand-name">
                アダルサ
              </div>
              <span className="footer-brand-sub">インド料理店</span>
            </div>
          </Link>

          <p className="footer-tagline">
            2005年の創業以来、インドの魂を日本へ。本格的なレシピ、温かいおもてなし、
            そして物語を語る一皿を、東京、千葉、神奈川の各店舗でお届けしています。
          </p>

          <ul className="footer-socials" aria-label="SNS公式アカウント">
            {SOCIALS.map(social => (
              <li key={social.key}>
                <a
                  href={social.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Adarsha公式 ${social.label}`}
                  title={`Adarsha公式 ${social.label}`}
                >
                  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                    <path d={social.path} fill="currentColor" />
                  </svg>
                </a>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h3>ページ一覧</h3>
          <ul className="footer-nav-list">
            {DEFAULT_FOOTER_LINKS.map(link => (
              <li key={link.url}>
                <Link
                  to={link.url}
                  className={`footer-nav-item${isCurrent(link.url) ? ' is-current' : ''}`}
                  aria-current={isCurrent(link.url) ? 'page' : undefined}
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h3>サービス</h3>
          <ul className="footer-nav-list">
            {SERVICES.map(item => (
              <li key={item}>
                <span className="footer-nav-item is-static">{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h3>コンタクト</h3>
          <ul className="footer-nav-list">
            {CONTACT_LINKS.map(item => (
              <li key={item.label}>
                <a href={item.href} className="footer-nav-item">
                  {item.label}
                </a>
              </li>
            ))}
          </ul>

          <h3 className="footer-subheading">その他</h3>
          <ul className="footer-nav-list">
            {OTHER_LINKS.map(item => (
              <li key={item.to}>
                <Link to={item.to} className="footer-nav-item">
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="footer-bottom">
        <div>
          © {year} アダルサ インド料理レストラン. 全著作権所有.
        </div>
        <div className="footer-bottom-links">
          <Link to="/privacy-policy" className="footer-link">
            プライバシーポリシー
          </Link>
          <span>·</span>
          <Link to="/blog" className="footer-link">
            ブログ
          </Link>
          <span>·</span>
          <Link to="/about" className="footer-link">
            日本で本場インドの味
          </Link>
          <span>·</span>
          <Link to="/login" className="footer-link">
            管理者ログイン
          </Link>
        </div>
      </div>
    </footer>
  );
}
