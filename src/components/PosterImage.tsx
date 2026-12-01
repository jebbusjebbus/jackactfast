import { useState } from 'react';
import { Film, Tv } from 'lucide-react';
import type { MediaType } from '../types/media';
import { isRenderableHref } from '../lib/validation';

interface PosterImageProps {
  src?: string;
  alt: string;
  title: string;
  mediaType: MediaType;
  className?: string;
}

export function PosterImage({
  src,
  alt,
  title,
  mediaType,
  className = '',
}: PosterImageProps) {
  const [failed, setFailed] = useState(false);
  const safeSrc = isRenderableHref(src) || (src?.startsWith('/') ? src : null);

  if (!safeSrc || failed) {
    return (
      <div
        className={`w-full h-full bg-gradient-to-br from-zinc-100 via-zinc-200 to-zinc-100 dark:from-zinc-900 dark:via-zinc-800 dark:to-zinc-900 flex flex-col items-center justify-center p-5 text-center border-b border-zinc-200 dark:border-zinc-800 ${className}`}
        aria-label={alt}
      >
        <div className="w-10 h-10 flex items-center justify-center border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 text-zinc-600 dark:text-zinc-300 mb-3">
          {mediaType === 'tv' ? (
            <Tv className="w-5 h-5" aria-hidden="true" />
          ) : (
            <Film className="w-5 h-5" aria-hidden="true" />
          )}
        </div>
        <p className="font-sans text-sm font-medium text-zinc-800 dark:text-zinc-200 line-clamp-3 leading-snug">
          {title}
        </p>
      </div>
    );
  }

  return (
    <img
      src={safeSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      className={`w-full h-full object-cover ${className}`}
    />
  );
}
