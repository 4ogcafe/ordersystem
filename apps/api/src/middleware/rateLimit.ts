import crypto from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { AppError } from '../lib/errors.js';

interface Window {
  count: number;
  resetAt: number;
}

const PRUNE_THRESHOLD = 10_000;
const MAX_KEY_LENGTH = 128;

function normalizeLimiterKey(raw: string): string {
  if (raw.length <= MAX_KEY_LENGTH) return raw;
  return `h:${crypto.createHash('sha256').update(raw).digest('hex')}`;
}

interface RateLimitOptions {
  windowMs: number;
  max: number | ((req: Request) => number);
  key: (req: Request) => string;
  /** Count only requests that fail (4xx/5xx) and clear the count on success, e.g. for login lockout. */
  failuresOnly?: boolean;
  /** Skip limiting entirely (e.g. honeypot / bot bait). */
  skip?: (req: Request) => boolean;
}

/** Fixed-window, in-memory limiter. Fine for a single API instance; use a shared store if scaled out. */
export function rateLimit(options: RateLimitOptions): RequestHandler {
  const windows = new Map<string, Window>();

  return (req, res, next) => {
    if (options.skip?.(req)) {
      next();
      return;
    }

    const now = Date.now();
    if (windows.size >= PRUNE_THRESHOLD) {
      for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
      // Hard cap: evict oldest active entries if map is still at capacity.
      while (windows.size >= PRUNE_THRESHOLD) {
        const oldest = windows.keys().next().value;
        if (oldest === undefined) break;
        windows.delete(oldest);
      }
    }

    const key = normalizeLimiterKey(options.key(req));
    const max = typeof options.max === 'function' ? options.max(req) : options.max;
    let window = windows.get(key);
    if (!window || window.resetAt <= now) {
      window = { count: 0, resetAt: now + options.windowMs };
      windows.set(key, window);
    }

    if (window.count >= max) {
      res.setHeader('Retry-After', Math.ceil((window.resetAt - now) / 1000));
      throw new AppError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.');
    }

    if (!options.failuresOnly) {
      window.count += 1;
    } else {
      const counted = window;
      counted.count += 1;
      res.on('finish', () => {
        if (res.statusCode < 400) windows.delete(key);
      });
    }
    next();
  };
}
