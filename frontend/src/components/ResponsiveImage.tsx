import React, { type CSSProperties } from 'react';
import imageManifest from '../data/imageManifest.json';

interface ManifestEntry {
  w480: string;
  w960: string;
  width: number;
  height: number;
}

const MANIFEST = imageManifest as Record<string, ManifestEntry>;

export interface ResponsiveImageProps {
  src: string;
  alt: string;
  className?: string;
  sizes?: string;
  eager?: boolean;
  width?: number;
  height?: number;
  draggable?: boolean;
  style?: CSSProperties;
  onError?: () => void;
}

export const ResponsiveImage: React.FC<ResponsiveImageProps> = ({
  src,
  alt,
  className = '',
  sizes = '(max-width: 768px) 92vw, 480px',
  eager = false,
  width,
  height,
  draggable,
  style,
  onError,
}) => {
  const entry = MANIFEST[src];

  if (!entry) {
    return (
      <img
        src={src}
        alt={alt}
        className={className}
        style={style}
        width={width ?? 800}
        height={height ?? 1000}
        loading={eager ? 'eager' : 'lazy'}
        decoding={eager ? 'sync' : 'async'}
        fetchPriority={eager ? 'high' : 'auto'}
        referrerPolicy="no-referrer"
        draggable={draggable}
        onError={onError}
      />
    );
  }

  return (
    <picture className="contents">
      <source
        type="image/webp"
        srcSet={`${entry.w480} 480w, ${entry.w960} 960w`}
        sizes={sizes}
      />
      <img
        src={entry.w960}
        alt={alt}
        className={className}
        style={style}
        width={width ?? entry.width}
        height={height ?? entry.height}
        loading={eager ? 'eager' : 'lazy'}
        decoding={eager ? 'sync' : 'async'}
        fetchPriority={eager ? 'high' : 'auto'}
        referrerPolicy="no-referrer"
        draggable={draggable}
        onError={onError}
      />
    </picture>
  );
};
