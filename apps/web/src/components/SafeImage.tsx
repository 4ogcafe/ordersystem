import { useState, type ImgHTMLAttributes, type ReactNode, type SyntheticEvent } from 'react';
import { imageSources } from '../lib/images';

type SafeImageProps = ImgHTMLAttributes<HTMLImageElement> & {
  /** Shown when `src` is missing (keeps layout without an empty src request). */
  fallback?: ReactNode;
  /** Disable right-click, drag, and mobile save callout on the image (default: true). */
  protect?: boolean;
};

/**
 * Never passes `src=""` — empty strings make the browser re-fetch the current page.
 * Omit the image (or show `fallback`) when there is no usable URL.
 *
 * Local `/uploads` photos get a srcset of resized WebP files. The original URL stays
 * in `src`, and is used only if a resized file cannot be loaded.
 */
export default function SafeImage({
  src,
  fallback = null,
  alt = '',
  protect = true,
  className = '',
  draggable,
  onContextMenu,
  onDragStart,
  onError,
  onLoad,
  srcSet,
  sizes,
  width,
  loading,
  decoding = 'async',
  fetchPriority,
  ...rest
}: SafeImageProps) {
  const url = typeof src === 'string' ? src.trim() : '';
  const [originalOnly, setOriginalOnly] = useState<string | null>(null);
  const [paintedUrl, setPaintedUrl] = useState('');
  if (!url) return <>{fallback}</>;

  const forceOriginal = originalOnly === url;
  const auto = forceOriginal ? {} : imageSources(url, { width, sizes, className });
  const hero = className.includes('slide-bg-img');
  const hold = !hero && paintedUrl !== url;
  const mergedClassName = [
    className,
    protect ? 'adarsha-protected-img' : '',
    hold ? 'img-hold' : '',
  ].filter(Boolean).join(' ') || undefined;
  const resolvedLoading = loading ?? (fetchPriority === 'high' ? 'eager' : undefined);

  const handleError = (e: SyntheticEvent<HTMLImageElement>) => {
    if (!forceOriginal && auto.srcSet) {
      setOriginalOnly(url);
      return;
    }
    onError?.(e);
  };

  const handleLoad = (e: SyntheticEvent<HTMLImageElement>) => {
    if (paintedUrl !== url) setPaintedUrl(url);
    onLoad?.(e);
  };

  return (
    <img
      key={forceOriginal ? `${url}:original` : url}
      src={url}
      alt={alt}
      width={width}
      srcSet={forceOriginal ? undefined : (srcSet ?? auto.srcSet)}
      sizes={sizes ?? auto.sizes}
      loading={resolvedLoading}
      decoding={decoding}
      fetchPriority={fetchPriority}
      className={mergedClassName}
      draggable={protect ? false : draggable}
      onContextMenu={(e) => {
        if (protect) e.preventDefault();
        onContextMenu?.(e);
      }}
      onDragStart={(e) => {
        if (protect) e.preventDefault();
        onDragStart?.(e);
      }}
      onError={handleError}
      onLoad={handleLoad}
      {...rest}
    />
  );
}
