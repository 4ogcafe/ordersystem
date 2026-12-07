import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { errorHandler, notFoundHandler } from './lib/errors.js';
import authRoutes from './routes/auth.js';
import menuRoutes from './routes/menu.js';
import settingsRoutes from './routes/settings.js';
import carouselsRoutes from './routes/carousels.js';
import contactRoutes from './routes/contact.js';
import usersRoutes from './routes/users.js';
import uploadRoutes from './routes/upload.js';
import dashboardRoutes from './routes/dashboard.js';
import orderRoutes from './routes/orders.js';
import customerRoutes from './routes/customers.js';
import offerRoutes from './routes/offers.js';
import stampRoutes from './routes/stamps.js';

import reviewRoutes from './routes/reviews.js';
import pushRoutes from './routes/push.js';
import squareRoutes from './routes/square.js';
import { handleSquareWebhook } from './routes/square.js';
import gameRoutes from './routes/game.js';
import jobsRoutes from './routes/jobs.js';
import blogRoutes from './routes/blogs.js';
import storeRoutes from './routes/stores.js';
import cashRegisterRoutes from './routes/cash-register.js';
import lineRoutes, { handleLineWebhook } from './routes/line.js';
import qrRoutes, { qrAdminRoutes } from './routes/qr.js';
import tablesRoutes from './routes/tables.js';
import { ensureVariant, parseVariantWidth } from './lib/image-variants.js';
import { BRAND_IMAGE_FILES } from './lib/uploads.js';

const JSON_BODY_LIMIT = '100kb';
const UPLOAD_MAX_AGE = '30d';
const BRAND_FILE_SET = new Set(BRAND_IMAGE_FILES.map((f) => f.toLowerCase()));

export function createApp() {
  const app = express();

  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  app.use(cors({ origin: config.corsOrigins, credentials: true }));
  // Images are loaded by the web app, which may run on another origin. The CSP also covers the
  // web app when it is served from here: Google Fonts, the Google Maps embed, the inline font
  // `onload` swap in index.html, and menu/carousel images hosted elsewhere.
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      contentSecurityPolicy: {
        directives: {
          'script-src-attr': ["'unsafe-inline'"],
          'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
          'img-src': ["'self'", 'data:', 'blob:', 'https:'],
          'frame-src': ['https://www.google.com', 'https://maps.google.com', 'https://pci.squarecdn.com', 'https://checkout.square.site'],
          'connect-src': ["'self'", 'https://adarsha.jp', 'https://www.adarsha.jp', 'https://order.adarsha.jp', 'https://pci.squareup.com', 'https://js.squareup.com', ...config.corsOrigins],
          'script-src': ["'self'", "'unsafe-inline'", 'https://sandbox.web.squarecdn.com', 'https://web.squarecdn.com'],
        },
      },
    }),
  );
  // LINE + Square webhooks need raw body bytes for signature verification (before JSON parsing).
  app.post(
    '/api/v1/line/webhook',
    express.raw({ type: '*/*', limit: JSON_BODY_LIMIT }),
    (req, res, next) => {
      Promise.resolve(handleLineWebhook(req, res)).catch(next);
    },
  );
  app.post(
    '/api/v1/square/webhook',
    express.raw({ type: '*/*', limit: JSON_BODY_LIMIT }),
    (req, res, next) => {
      Promise.resolve(handleSquareWebhook(req, res)).catch(next);
    },
  );

  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  // `?w=480` serves a cached WebP thumbnail. The original file is unchanged and is
  // what we send when no width is asked for, or when a resize cannot be made.
  app.use('/uploads', (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const width = parseVariantWidth(req.query.w);
    if (width == null) return next();
    const filename = path.basename(req.path);
    ensureVariant(config.uploadDir, filename, width)
      .then((file) => {
        if (!file || res.headersSent) return next();
        // Headers go with the file send. Setting them first would label the original
        // JPEG as WebP when the send fails and we fall through to the static file.
        res.sendFile(file, {
          dotfiles: 'allow',
          headers: {
            'Cache-Control': 'public, max-age=2592000',
            'Content-Type': 'image/webp',
            'Access-Control-Allow-Origin': '*',
            'Cross-Origin-Resource-Policy': 'cross-origin',
          },
        }, (err) => {
          if (!err || res.headersSent) return;
          res.removeHeader('Content-Type');
          res.removeHeader('Cache-Control');
          next();
        });
      })
      .catch(() => {
        if (!res.headersSent) next();
      });
  });

  // Upload names are unique, so files can be cached for a long time. The sandbox CSP stops any
  // file that slipped through from running scripts on this origin.
  app.use(
    '/uploads',
    express.static(config.uploadDir, {
      maxAge: UPLOAD_MAX_AGE,
      immutable: true,
      setHeaders: (res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      },
    }),
  );

  // Legacy root brand URLs (/adarsha-log.webp) → same file in the single uploads/ store.
  app.get(/^\/([^/]+\.(?:webp|png|jpe?g|gif|svg))$/i, (req, res, next) => {
    const name = path.basename(req.path);
    if (!BRAND_FILE_SET.has(name.toLowerCase())) return next();
    const filePath = path.join(config.uploadDir, name);
    if (!filePath.startsWith(config.uploadDir) || !fs.existsSync(filePath)) return next();
    res.setHeader('Cache-Control', `public, max-age=${60 * 60 * 24 * 30}, immutable`);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.sendFile(filePath, (err) => { if (err) next(); });
  });

  app.get('/api/v1/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/menu', menuRoutes);
  app.use('/api/v1/settings', settingsRoutes);
  app.use('/api/v1/carousels', carouselsRoutes);
  app.use('/api/v1/contact', contactRoutes);
  app.use('/api/v1/users', usersRoutes);
  app.use('/api/v1/upload', uploadRoutes);
  app.use('/api/v1/dashboard', dashboardRoutes);
  app.use('/api/v1/orders', orderRoutes);
  app.use('/api/v1/customers', customerRoutes);
  app.use('/api/v1/offers', offerRoutes);
  app.use('/api/v1/stamps', stampRoutes);

  app.use('/api/v1/reviews', reviewRoutes);
  app.use('/api/v1/push', pushRoutes);
  app.use('/api/v1/square', squareRoutes);
  app.use('/api/v1/game', gameRoutes);
  app.use('/api/v1/jobs', jobsRoutes);
  app.use('/api/v1/blogs', blogRoutes);
  app.use('/api/v1/stores', storeRoutes);
  app.use('/api/v1/cash-register', cashRegisterRoutes);
  app.use('/api/v1/line', lineRoutes);
  app.use('/api/v1/qr', qrRoutes);
  app.use('/api/v1/tables', tablesRoutes);
  app.use('/api/v1/admin/tables/qr', qrAdminRoutes);

  if (fs.existsSync(path.join(config.webDistDir, 'index.html'))) {
    // Serve the built site; any other GET outside /api and /uploads is a client-side route.
    app.use(express.static(config.webDistDir, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/|uploads\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(config.webDistDir, 'index.html'));
    });
  } else {
    // No build here (e.g. development): send visitors to the web app instead of a JSON 404.
    app.get('/', (_req, res) => res.redirect(config.corsOrigins[0] ?? '/api/v1/health'));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
