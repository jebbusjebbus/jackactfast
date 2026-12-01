import { useEffect, useState } from 'react';
import { Globe } from 'lucide-react';

interface DomainFaviconProps {
  domain: string;
  size?: 'sm' | 'md';
  className?: string;
}

function sanitizeDomain(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .replace(/^www\./, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export function DomainFavicon({
  domain,
  size = 'md',
  className = '',
}: DomainFaviconProps) {
  const cleanDomain = sanitizeDomain(domain);
  const [stage, setStage] = useState<'google' | 'direct' | 'fallback'>(
    cleanDomain ? 'google' : 'fallback'
  );

  useEffect(() => {
    setStage(cleanDomain ? 'google' : 'fallback');
  }, [cleanDomain]);

  const containerSize =
    size === 'sm' ? 'w-5 h-5' : 'w-8 h-8';
  const imageSize =
    size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';

  const src =
    stage === 'google' && cleanDomain
      ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(cleanDomain)}&sz=64`
      : stage === 'direct' && cleanDomain
        ? `https://${cleanDomain}/favicon.ico`
        : '';

  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center bg-zinc-100 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-800 shrink-0 overflow-hidden ${containerSize} ${className}`}
    >
      {stage !== 'fallback' && src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => {
            setStage((prev) => (prev === 'google' ? 'direct' : 'fallback'));
          }}
          className={`${imageSize} object-contain`}
        />
      ) : (
        <Globe className={`${imageSize} text-zinc-500`} />
      )}
    </span>
  );
}
