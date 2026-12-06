import type { ImgHTMLAttributes, ReactNode } from 'react';

type SafeImageProps = ImgHTMLAttributes<HTMLImageElement> & {
  /** Shown when `src` is missing (keeps layout without an empty src request). */
  fallback?: ReactNode;
  /** Disable right-click, drag, and mobile save callout on the image (default: true). */
  protect?: boolean;
};

/**
 * Never passes `src=""` — empty strings make the browser re-fetch the current page.
 * Omit the image (or show `fallback`) when there is no usable URL.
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
  ...rest
}: SafeImageProps) {
  const url = typeof src === 'string' ? src.trim() : '';
  if (!url) return <>{fallback}</>;
  const mergedClassName = protect
    ? `${className ? `${className} ` : ''}adarsha-protected-img`
    : className || undefined;

  return (
    <img
      src={url}
      alt={alt}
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
      {...rest}
    />
  );
}
