import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { logger } from './lib/logger.js';
import { monorepoRoot, resolveUploadDir } from './lib/uploads.js';

const isProduction = process.env.NODE_ENV === 'production';
const MIN_SECRET_LENGTH = 32;

function resolveDatabaseUrl(): string {
  const explicit = process.env.DATABASE_URL?.trim();
  if (explicit) return explicit;
  const dbName = process.env.ADARSHA_DB_NAME?.trim() || process.env.DB_DATABASE?.trim();
  const dbUser = process.env.ADARSHA_DB_USER?.trim() || process.env.DB_USERNAME?.trim();
  if (dbName && dbUser) {
    const dbHost = process.env.ADARSHA_DB_HOST?.trim() || process.env.DB_HOST?.trim() || 'localhost';
    const dbPort = process.env.ADARSHA_DB_PORT?.trim() || process.env.DB_PORT?.trim() || '3306';
    const dbPass = process.env.ADARSHA_DB_PASS ?? process.env.DB_PASSWORD ?? '';
    const auth = dbPass !== ''
      ? `${encodeURIComponent(dbUser)}:${encodeURIComponent(dbPass)}`
      : encodeURIComponent(dbUser);
    return `mysql://${auth}@${dbHost}:${dbPort}/${encodeURIComponent(dbName)}`;
  }
  return 'mysql://root:password@localhost:3306/adarsharestrodb';
}

function resolveJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.length >= MIN_SECRET_LENGTH) return secret;
  if (isProduction) {
    throw new Error(`JWT_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters in production`);
  }
  logger.warn('JWT_SECRET is missing or too short; using a random secret for this process (sessions reset on restart)');
  return crypto.randomBytes(48).toString('hex');
}

function parseTrustProxy(value: string | undefined): boolean | number | string {
  if (value === undefined || value === '' || value === 'false') return false;
  if (value === 'true') return true;
  const hops = Number(value);
  return Number.isInteger(hops) ? hops : value;
}

export const config = {
  isProduction,
  port: Number(process.env.PORT) || 4000,
  databaseUrl: resolveDatabaseUrl(),
  jwtSecret: resolveJwtSecret(),
  corsOrigins: (process.env.CORS_ORIGINS || 'https://adarsha.jp,https://www.adarsha.jp,https://order.adarsha.jp,http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  // New member accounts allowed per IP per hour (spam protection).
  registerMaxPerHour: Number(process.env.REGISTER_MAX_PER_HOUR) || 10,
  // Orders allowed per IP per hour (spam protection). Higher default: restaurant Wi‑Fi NATs many phones onto one IP.
  orderMaxPerHour: Number(process.env.ORDER_MAX_PER_HOUR) || 120,
  // Extra headroom for verified table QR / dine-in orders (per store+table bucket).
  dineInOrderMaxPerHour: Number(process.env.DINE_IN_ORDER_MAX_PER_HOUR) || 240,
  // Google Places API key (server only) for showing the restaurant's Google rating and reviews.
  googlePlacesApiKey: process.env.GOOGLE_PLACES_API_KEY?.trim() || '',
  // Single store for all food/menu images: monorepo-root `uploads/` (override with UPLOAD_DIR).
  uploadDir: resolveUploadDir(process.env.UPLOAD_DIR),
  // Built web app (`pnpm --filter web build`). When present, the API serves the site too.
  webDistDir: path.resolve(
    process.env.WEB_DIST_DIR ||
      [
        path.join(monorepoRoot(), 'apps', 'web', 'dist'),
        path.join(process.cwd(), '..', 'web', 'dist'),
        path.join(process.cwd(), 'apps', 'web', 'dist'),
      ].find((d) => fs.existsSync(path.join(d, 'index.html'))) ||
      path.join(monorepoRoot(), 'apps', 'web', 'dist'),
  ),
  square: {
    accessToken: process.env.SQUARE_ACCESS_TOKEN?.trim() || '',
    applicationId: process.env.SQUARE_APPLICATION_ID?.trim() || '',
    locationId: process.env.SQUARE_LOCATION_ID?.trim() || '',
    environment: (process.env.SQUARE_ENVIRONMENT?.trim() || 'sandbox') as 'sandbox' | 'production',
    webhookSignatureKey: process.env.SQUARE_WEBHOOK_SIGNATURE_KEY?.trim() || '',
    webhookUrl: process.env.SQUARE_WEBHOOK_URL?.trim() || '',
  },
  line: {
    channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim() || '',
    channelSecret: process.env.LINE_CHANNEL_SECRET?.trim() || '',
  },
  mail: {
    mailer: process.env.MAIL_MAILER?.trim() || 'smtp',
    host: process.env.MAIL_HOST?.trim() || process.env.SMTP_HOST?.trim() || 'smtp.hostinger.com',
    port: Number(process.env.MAIL_PORT || process.env.SMTP_PORT || 465) || 465,
    username: process.env.MAIL_USERNAME?.trim() || process.env.SMTP_USERNAME?.trim() || 'info@adarsha.jp',
    password: process.env.MAIL_PASSWORD?.trim() || process.env.SMTP_PASSWORD?.trim() || process.env.GMAIL_APP_PASSWORD?.trim() || '',
    // smtps (465) or starttls (587) or none
    encryption: (process.env.MAIL_ENCRYPTION?.trim() || 'smtps').toLowerCase(),
    fromAddress: (process.env.MAIL_FROM_ADDRESS || 'info@adarsha.jp').replace(/^["']|["']$/g, '').trim() || 'info@adarsha.jp',
    fromName: (process.env.MAIL_FROM_NAME || 'アダルサ (Adarsha)').replace(/^["']|["']$/g, '').trim() || 'アダルサ (Adarsha)',
    notifyAddress: (process.env.MAIL_NOTIFY_ADDRESS || '').replace(/^["']|["']$/g, '').trim() || '',
  },
};
