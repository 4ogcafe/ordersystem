import fs from 'node:fs/promises';
import path from 'node:path';

type Sharp = typeof import('sharp').default;

let sharpLoader: Promise<Sharp | null> | undefined;

/** Missing or broken native binaries must not stop the API. Originals still serve. */
function loadSharp(): Promise<Sharp | null> {
  sharpLoader ??= import('sharp')
    .then((mod) => mod.default)
    .catch(() => null);
  return sharpLoader;
}

/**
 * Widths the site actually asks for. Anything else snaps up to the next one so a
 * menu thumbnail never stores a one-off size, and never grows past the original.
 */
export const VARIANT_WIDTHS = [160, 320, 480, 640, 960, 1280, 1920] as const;

const SOURCE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const MAX_INPUT_PIXELS = 40_000_000;

const inflight = new Map<string, Promise<string | null>>();

export function snapWidth(requested: number): number {
  for (const width of VARIANT_WIDTHS) {
    if (requested <= width) return width;
  }
  return VARIANT_WIDTHS[VARIANT_WIDTHS.length - 1];
}

/** Accept `?w=480`. Reject missing, junk, and absurd values so the cache stays bounded. */
export function parseVariantWidth(value: unknown): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string' || !/^\d{2,4}$/.test(raw)) return null;
  const n = Number(raw);
  if (n < 16 || n > 4096) return null;
  return snapWidth(n);
}

function safeFilename(name: string): string | null {
  const base = path.basename(name);
  if (!base || base !== name || base.startsWith('.') || !SOURCE_EXT.has(path.extname(base).toLowerCase())) {
    return null;
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(base)) return null;
  return base;
}

/**
 * Resize a stored upload to `width` and cache a WebP next to the originals
 * (under `uploads/.variants`, which static hosting ignores). Returns null when
 * the file should be served as-is.
 */
export function ensureVariant(uploadDir: string, filename: string, width: number): Promise<string | null> {
  const base = safeFilename(filename);
  if (!base) return Promise.resolve(null);
  const snapped = snapWidth(width);
  const key = `${uploadDir}:${base}:${snapped}`;
  const pending = inflight.get(key);
  if (pending) return pending;

  const job = writeVariant(uploadDir, base, snapped);
  inflight.set(key, job);
  return job.finally(() => {
    if (inflight.get(key) === job) inflight.delete(key);
  });
}

async function writeVariant(uploadDir: string, filename: string, width: number): Promise<string | null> {
  const src = path.join(uploadDir, filename);
  const root = path.resolve(uploadDir);
  if (!src.startsWith(root + path.sep) && src !== root) return null;

  let srcStat;
  try {
    srcStat = await fs.stat(src);
  } catch {
    return null;
  }
  if (!srcStat.isFile()) return null;

  const dest = path.join(root, '.variants', `${filename}.w${width}.webp`);
  try {
    const destStat = await fs.stat(dest);
    if (destStat.isFile() && destStat.size > 0 && destStat.mtimeMs >= srcStat.mtimeMs && await hasWebpHeader(dest)) {
      return dest;
    }
  } catch {
    // Not cached yet.
  }

  const sharp = await loadSharp();
  if (!sharp) return null;

  await fs.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.tmp`;
  try {
    await sharp(src, { failOn: 'none', limitInputPixels: MAX_INPUT_PIXELS, sequentialRead: true })
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: width <= 480 ? 72 : 78, effort: 4 })
      .toFile(tmp);
    if (!await hasWebpHeader(tmp)) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      return null;
    }
    await fs.rename(tmp, dest);
    return dest;
  } catch {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    return null;
  }
}

async function hasWebpHeader(file: string): Promise<boolean> {
  const handle = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(12);
    const { bytesRead } = await handle.read(buf, 0, 12, 0);
    return bytesRead >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  } finally {
    await handle.close();
  }
}

/**
 * New uploads are stored once, already capped at 1920px WebP, when that is
 * smaller than the original. Already-small files are kept byte-for-byte.
 */
export async function optimizeUpload(input: Buffer, extension: string): Promise<{ buffer: Buffer; extension: string }> {
  try {
    const sharp = await loadSharp();
    if (!sharp) return { buffer: input, extension };
    const meta = await sharp(input, { failOn: 'none', limitInputPixels: MAX_INPUT_PIXELS }).metadata();
    const oversized = (meta.width ?? 0) > 1920 || (meta.height ?? 0) > 1920;
    const output = await sharp(input, { failOn: 'none', limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80, effort: 4 })
      .toBuffer();
    const webp = output.length >= 12
      && output.toString('ascii', 0, 4) === 'RIFF'
      && output.toString('ascii', 8, 12) === 'WEBP';
    if (webp && (output.length < input.length || oversized)) {
      return { buffer: output, extension: '.webp' };
    }
  } catch {
    // Keep the original bytes when the decoder cannot read the file.
  }
  return { buffer: input, extension };
}
