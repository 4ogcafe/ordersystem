/**
 * Local uploads can be resized by the API (`/uploads/file.jpg?w=480` → WebP).
 * Widths match `VARIANT_WIDTHS` in the API so the browser's slot and the file agree.
 */

const THUMB_WIDTHS = [160, 320, 480];
const CARD_WIDTHS = [480, 640, 960, 1280];
const HERO_WIDTHS = [640, 960, 1280, 1920];

const UPLOAD_IMAGE = /\/uploads\/[^/?#]+\.(jpe?g|png|webp)$/i;

export function isLocalUploadImage(url: string): boolean {
  if (!url || /^(data:|blob:)/i.test(url)) return false;
  return UPLOAD_IMAGE.test(url.split('?')[0]);
}

function numericWidth(width: unknown): number | undefined {
  if (typeof width === 'number' && Number.isFinite(width) && width > 0) return width;
  if (typeof width === 'string' && /^\d+(\.\d+)?$/.test(width)) return Number(width);
  return undefined;
}

export function imageSources(
  url: string,
  opts: { width?: unknown; sizes?: string; className?: string } = {},
): { srcSet?: string; sizes?: string } {
  if (!isLocalUploadImage(url)) return {};
  const base = url.split('?')[0];
  const hero = opts.className?.includes('slide-bg-img') || opts.sizes === '100vw';
  const cssWidth = numericWidth(opts.width);
  // No layout width means a cover or lightbox, which still needs a sharp desktop size.
  const widths = hero || cssWidth === undefined
    ? HERO_WIDTHS
    : cssWidth <= 200
      ? THUMB_WIDTHS
      : CARD_WIDTHS;
  const sizes = opts.sizes
    ?? (hero
      ? '100vw'
      : cssWidth !== undefined
        ? `${Math.round(cssWidth)}px`
        : '(max-width: 768px) 100vw, 720px');
  return {
    srcSet: widths.map((w) => `${base}?w=${w} ${w}w`).join(', '),
    sizes,
  };
}

/** One resized URL for CSS backgrounds, where srcset is not available. */
export function variantUrl(url: string, width: number): string {
  if (!isLocalUploadImage(url)) return url;
  return `${url.split('?')[0]}?w=${width}`;
}
