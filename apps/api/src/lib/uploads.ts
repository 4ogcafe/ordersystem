import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logger } from './logger.js';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

/** Monorepo root (`/…/adarsha`), parent of `apps/`. Works from both `src/` and compiled `dist/src/`. */
export function monorepoRoot(): string {
  let dir = moduleDir;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml')) || fs.existsSync(path.join(dir, 'apps', 'web'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(moduleDir, '../../../..');
}

/**
 * Single canonical folder for ALL site images (food, heroes, logos, carousels).
 * Never write under apps/web/public/ or repo-root loose files.
 */
export function resolveUploadDir(envValue?: string): string {
  if (envValue?.trim()) return path.resolve(envValue.trim());
  return path.join(monorepoRoot(), 'uploads');
}

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|svg|ico)$/i;

/** Brand / site images that used to live in `public/` or the repo root. */
export const BRAND_IMAGE_FILES = [
  'adarsha-log.webp',
  'site-logo-01.webp',
  'logo-white-01.png.webp',
  'new-logo.webp',
  'web-logo-01-01.png.webp',
] as const;

export function isBrandImageFile(name: string): boolean {
  const base = path.basename(name).toLowerCase();
  return BRAND_IMAGE_FILES.some((f) => f.toLowerCase() === base);
}

/** Legacy folders that used to hold food images. */
export function legacyUploadDirs(canonical: string): string[] {
  const root = monorepoRoot();
  const candidates = [
    path.join(root, 'kalpana-uploads'),
    path.join(root, 'public', 'uploads'),
    path.join(root, 'apps', 'web', 'public', 'uploads'),
    path.join(root, 'apps', 'api', 'uploads'),
    path.join(root, 'apps', 'api', 'public', 'uploads'),
    path.join(root, 'api', 'uploads'),
    path.resolve(process.cwd(), 'uploads'),
    path.resolve(process.cwd(), 'public', 'uploads'),
  ];

  const canonicalReal = (() => {
    try {
      fs.mkdirSync(canonical, { recursive: true });
      return fs.realpathSync(canonical);
    } catch {
      return path.resolve(canonical);
    }
  })();

  const seen = new Set<string>();
  const out: string[] = [];
  for (const dir of candidates) {
    let real: string;
    try {
      if (!fs.existsSync(dir)) continue;
      real = fs.realpathSync(dir);
    } catch {
      continue;
    }
    if (real === canonicalReal || seen.has(real)) continue;
    seen.add(real);
    out.push(real);
  }
  return out;
}

function moveImageFile(src: string, dst: string): boolean {
  try {
    const st = fs.statSync(src);
    if (!st.isFile()) return false;
    if (!fs.existsSync(dst)) {
      fs.copyFileSync(src, dst);
    }
    fs.unlinkSync(src);
    return true;
  } catch (err) {
    logger.warn({ err, src }, 'Could not migrate image file');
    return false;
  }
}

/** Copy any missing image files into the canonical folder, then remove the legacy copy. */
export function consolidateLegacyUploads(canonical: string): { moved: number; removedDirs: string[]; brandMoved: number } {
  fs.mkdirSync(canonical, { recursive: true });
  let moved = 0;
  let brandMoved = 0;
  const removedDirs: string[] = [];

  for (const srcDir of legacyUploadDirs(canonical)) {
    let files: string[];
    try {
      files = fs.readdirSync(srcDir);
    } catch {
      continue;
    }

    for (const name of files) {
      if (name.startsWith('.')) continue;
      if (!IMAGE_EXT.test(name)) continue;
      const src = path.join(srcDir, name);
      const dst = path.join(canonical, name);
      if (moveImageFile(src, dst)) moved += 1;
    }

    try {
      const leftover = fs.readdirSync(srcDir).filter((n) => n !== '.DS_Store' && n !== '.htaccess');
      if (leftover.length === 0) {
        for (const n of fs.readdirSync(srcDir)) {
          try {
            fs.unlinkSync(path.join(srcDir, n));
          } catch {
            /* ignore */
          }
        }
        fs.rmdirSync(srcDir);
        removedDirs.push(srcDir);
      }
    } catch {
      /* ignore */
    }
  }

  // Brand logos: repo root + apps/web/public → uploads/
  const root = monorepoRoot();
  const brandSources = [
    root,
    path.join(root, 'apps', 'web', 'public'),
    path.join(root, 'apps', 'web', 'dist'),
    path.join(root, 'public_html'),
  ];
  for (const dir of brandSources) {
    for (const name of BRAND_IMAGE_FILES) {
      const src = path.join(dir, name);
      if (!fs.existsSync(src)) continue;
      const dst = path.join(canonical, name);
      // Never delete from uploads itself
      try {
        if (fs.realpathSync(path.dirname(src)) === fs.realpathSync(canonical)) continue;
      } catch {
        /* compare by path */
        if (path.resolve(dir) === path.resolve(canonical)) continue;
      }
      const existed = fs.existsSync(dst);
      if (moveImageFile(src, dst)) {
        brandMoved += 1;
        if (!existed) moved += 1;
      }
    }
  }

  return { moved, removedDirs, brandMoved };
}

export function ensureUploadDir(canonical: string): void {
  fs.mkdirSync(canonical, { recursive: true });
  const { moved, removedDirs, brandMoved } = consolidateLegacyUploads(canonical);
  if (moved > 0 || removedDirs.length > 0 || brandMoved > 0) {
    logger.info(
      { uploadDir: canonical, moved, brandMoved, removedDirs },
      'Consolidated all images into single uploads/ folder',
    );
  } else {
    logger.info({ uploadDir: canonical }, 'Image store ready');
  }
}

interface UploadIndex {
  uploadDir: string;
  files: Set<string>;
  shaToName: Map<string, string> | null;
}

let cachedUploadIndex: UploadIndex | null = null;

function getUploadIndex(uploadDir: string): UploadIndex {
  if (cachedUploadIndex && cachedUploadIndex.uploadDir === uploadDir) {
    return cachedUploadIndex;
  }
  const files = new Set<string>();
  try {
    for (const entry of fs.readdirSync(uploadDir)) {
      const full = path.join(uploadDir, entry);
      if (fs.statSync(full).isFile()) files.add(entry);
    }
  } catch {
    /* ignore missing upload directory */
  }
  cachedUploadIndex = { uploadDir, files, shaToName: null };
  return cachedUploadIndex;
}

function resolveUploadBySha256(uploadDir: string, filename: string): string | null {
  const match = /^([a-f0-9]{64})\.(webp|png|jpe?g|gif)$/i.exec(filename);
  if (!match) return null;
  const idx = getUploadIndex(uploadDir);
  if (!idx.shaToName) {
    idx.shaToName = new Map();
    for (const entry of idx.files) {
      try {
        const digest = crypto.createHash('sha256').update(fs.readFileSync(path.join(uploadDir, entry))).digest('hex');
        if (!idx.shaToName.has(digest)) idx.shaToName.set(digest, entry);
      } catch {
        /* ignore unreadable file */
      }
    }
  }
  return idx.shaToName.get(match[1].toLowerCase()) ?? null;
}

export function fallbackDishImageName(
  item: { nameEn?: string | null; nameJa?: string | null },
  category?: { nameEn?: string | null; nameJa?: string | null } | null,
): string {
  const name = `${item.nameEn ?? ''} ${item.nameJa ?? ''}`.toLowerCase().trim();
  const cat = `${category?.nameEn ?? ''} ${category?.nameJa ?? ''}`.toLowerCase().trim();
  const text = `${name} ${cat}`.trim();
  const has = (haystack: string, needles: string[]) => needles.some((n) => haystack.includes(n));

  if (has(text, ['salad', 'サラダ', 'veggie bowl', 'プロテインボウル'])) {
    return '1793707977-52b4ff533e02d77d.webp';
  }
  if (has(text, ['biryani', 'ビリヤニ', 'fried rice', 'チャーハン', 'rice', 'ライス']) && !has(name, ['set', 'セット'])) {
    return '1792053035256-2666e0d9cfb39ec0.jpg';
  }
  if (has(name, ['cheese nan set', 'cheese naan set', 'チーズナンセット'])) {
    return '1792268440842-f33c95588ddc7e21.webp';
  }
  if (has(name, ['cheese nan', 'cheese naan', 'チーズナン'])) {
    return '1792268536580-63d0de07a313adc1.jpg';
  }
  if (has(name, ['garlic nan', 'garlic naan', 'ガーリックナン'])) {
    return '1793707859-11e753d772ddb0d5.webp';
  }
  if (has(cat, ['naan', 'nan', 'ナン']) || has(name, ['naan', 'nan', 'roti', 'paratha', 'ナン', 'ロティ'])) {
    return '1793364796541-e24db3a9f2cf9f55.png';
  }
  if (has(text, ['roll', 'wrap', 'kathi', 'ロール'])) {
    return '1792051583557-2dc0ff10abe9ccbd.jpg';
  }
  if (has(text, ['tandoori', 'tikka', 'kabab', 'kebab', 'mix grill', 'タンドリー', 'ティッカ', 'カバブ']) && !has(name, ['set', 'セット', 'bento', 'ベント'])) {
    return '1791533118966-784150207.webp';
  }
  if (has(text, ['lassi', 'chai', 'drink', 'beer', 'ラッシー', 'チャイ', 'ドリンク', 'ビール']) && !has(name, ['set', 'セット'])) {
    return '1791648840827-843268839.png';
  }
  if (has(name, ['special', 'double', '2 curry', '2カレー', 'family', 'popular', 'bento', 'ベント', 'スペシャル', 'ダブル', 'ファミリー', 'thali'])) {
    return '1792268719906-8656cdc63fcd1389.jpg';
  }
  if (has(text, ['lunch set', 'dinner set', 'ランチセット', 'ディナーセット', ' set', 'セット'])) {
    return '1791641732788-717737592.webp';
  }
  if (has(cat, ['snack', 'スナック'])) {
    return '1792053576853-81ede67cbe695f2f.jpg';
  }
  return '1792268800986-e39305dca03d0356.jpg';
}

export function resolveMenuItemImageUrl(
  uploadDir: string,
  item: { imageUrl?: string | null; nameEn?: string | null; nameJa?: string | null },
  category?: { nameEn?: string | null; nameJa?: string | null } | null,
): string {
  const raw = (item.imageUrl ?? '').trim();
  const idx = getUploadIndex(uploadDir);

  if (raw) {
    const uploadMatch = /^(?:https?:\/\/[^/]+)?(?:\/api\/v1|\/api)?\/uploads\/([a-zA-Z0-9_.-]+)$/i.exec(raw);
    if (uploadMatch) {
      const base = path.basename(uploadMatch[1]);
      if (idx.files.has(base)) return `/uploads/${base}`;
      const shaResolved = resolveUploadBySha256(uploadDir, base);
      if (shaResolved) return `/uploads/${shaResolved}`;
    } else if (/^https?:\/\//i.test(raw) || raw.startsWith('data:')) {
      return raw;
    } else {
      const base = path.basename(raw);
      if (base && idx.files.has(base)) return `/uploads/${base}`;
    }
  }

  return `/uploads/${fallbackDishImageName(item, category)}`;
}
