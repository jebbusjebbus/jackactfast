import { ArrowUpRight, Megaphone, Settings2 } from 'lucide-react';
import type { HeroAdRecord } from '../types/media';
import { isRenderableHref } from '../lib/validation';

interface HeroAdSlotProps {
  ad: HeroAdRecord;
  isAdmin: boolean;
  onConfigureAd: () => void;
}

export function HeroAdSlot({ ad, isAdmin, onConfigureAd }: HeroAdSlotProps) {
  const safeImageUrl = isRenderableHref(ad.imageUrl);
  const safeTargetUrl = isRenderableHref(ad.targetUrl);
  const hasCopy = Boolean(ad.title.trim() || ad.subtitle.trim() || ad.ctaLabel.trim());
  const isConfigured = Boolean(safeImageUrl || hasCopy);

  /*
   * Self-hosted ad placement:
   * Admins can configure a banner image + click-through URL + copy from Admin Console -> Ad Slot.
   * To mount a third-party ad network script or custom widget instead, replace the inner slot markup below.
   */

  // State 1: Configured Banner Image Ad
  if (safeImageUrl) {
    const bannerContent = (
      <div className="relative h-48 sm:h-52 lg:h-[210px] w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 flex items-center justify-center group">
        <img
          src={safeImageUrl}
          alt={ad.title || 'Sponsored advertisement'}
          referrerPolicy="no-referrer"
          className="max-w-full max-h-full w-full h-full object-contain"
        />

        <div className="absolute top-2.5 left-2.5 px-2 py-0.5 text-[10px] font-mono uppercase tracking-widest bg-zinc-950/85 text-zinc-200 border border-zinc-700/80">
          Sponsored
        </div>

        {(ad.title || ad.subtitle || ad.ctaLabel) && (
          <div className="absolute bottom-0 left-0 right-0 p-4 flex items-end justify-between gap-3 bg-gradient-to-t from-black/80 via-black/40 to-transparent">
            <div className="min-w-0">
              {ad.title && (
                <p className="font-serif text-base sm:text-lg font-semibold text-white leading-snug truncate">
                  {ad.title}
                </p>
              )}
              {ad.subtitle && (
                <p className="text-xs text-zinc-200 mt-0.5 line-clamp-1">
                  {ad.subtitle}
                </p>
              )}
            </div>
            {ad.ctaLabel && (
              <span className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-blue-600 text-white group-hover:bg-blue-500 transition-colors whitespace-nowrap">
                {ad.ctaLabel}
                {safeTargetUrl && (
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </span>
            )}
          </div>
        )}
      </div>
    );

    return (
      <div className="relative h-full">
        {safeTargetUrl ? (
          <a
            href={safeTargetUrl}
            target="_blank"
            rel="noopener noreferrer sponsored"
            aria-label={ad.title ? `Sponsored: ${ad.title}` : 'Sponsored advertisement'}
            className="block h-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
          >
            {bannerContent}
          </a>
        ) : (
          bannerContent
        )}

        {isAdmin && (
          <button
            type="button"
            onClick={onConfigureAd}
            className="absolute top-3 right-3 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-zinc-950/90 text-zinc-200 border border-zinc-700 hover:border-zinc-400 transition-colors cursor-pointer"
          >
            <Settings2 className="w-3 h-3" aria-hidden="true" />
            Edit Ad
          </button>
        )}
      </div>
    );
  }

  // State 2: Configured Text / Sponsor Card Ad (no image URL)
  if (isConfigured) {
    const cardInner = (
      <div className="relative h-48 sm:h-52 lg:h-[210px] w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5 flex flex-col justify-between group hover:border-zinc-400 dark:hover:border-zinc-700 transition-colors">
        <div className="flex items-center justify-between gap-3">
          <span className="px-2 py-0.5 text-[10px] font-mono uppercase tracking-widest bg-zinc-100 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-400 border border-zinc-200 dark:border-zinc-800">
            Sponsored
          </span>
          {safeTargetUrl && (
            <ArrowUpRight
              className="w-4 h-4 text-zinc-500 dark:text-zinc-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors"
              aria-hidden="true"
            />
          )}
        </div>

        <div className="my-auto py-2 min-w-0">
          {ad.title && (
            <h2 className="font-serif text-lg sm:text-xl font-semibold text-zinc-950 dark:text-zinc-50 leading-snug truncate">
              {ad.title}
            </h2>
          )}
          {ad.subtitle && (
            <p className="mt-1.5 text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed line-clamp-2 max-w-md">
              {ad.subtitle}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-4 pt-3 border-t border-zinc-200 dark:border-zinc-800/80">
          <span className="text-[11px] font-mono text-zinc-500">
            Partner Placement
          </span>
          {ad.ctaLabel && (
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-blue-600 text-white group-hover:bg-blue-500 transition-colors whitespace-nowrap">
              {ad.ctaLabel}
              {safeTargetUrl && (
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </span>
          )}
        </div>
      </div>
    );

    return (
      <div className="relative h-full">
        {safeTargetUrl ? (
          <a
            href={safeTargetUrl}
            target="_blank"
            rel="noopener noreferrer sponsored"
            className="block h-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
          >
            {cardInner}
          </a>
        ) : (
          cardInner
        )}

        {isAdmin && (
          <button
            type="button"
            onClick={onConfigureAd}
            className="absolute top-4 right-4 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-white dark:bg-zinc-950 text-zinc-800 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer"
          >
            <Settings2 className="w-3 h-3" aria-hidden="true" />
            Edit Ad
          </button>
        )}
      </div>
    );
  }

  // State 3: Empty Ad Placement Placeholder
  return (
    <div className="relative h-48 sm:h-52 lg:h-[210px] w-full bg-white/80 dark:bg-zinc-900/50 border border-dashed border-zinc-300 dark:border-zinc-700 p-5 flex flex-col items-center justify-center text-center">
      <div className="w-9 h-9 flex items-center justify-center bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 mb-2.5">
        <Megaphone className="w-4 h-4" aria-hidden="true" />
      </div>
      <p className="text-[10px] font-mono uppercase tracking-widest text-zinc-500 dark:text-zinc-400 mb-1">
        Advertisement / Sponsor Slot
      </p>
      <h2 className="font-serif text-base sm:text-lg font-semibold text-zinc-900 dark:text-zinc-100">
        Ad Space Available
      </h2>
      <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400 max-w-xs leading-relaxed line-clamp-2">
        Reserved top-right hero placement for sponsor banners or partner promotions.
      </p>
      {isAdmin && (
        <button
          type="button"
          onClick={onConfigureAd}
          className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-white transition-colors cursor-pointer whitespace-nowrap"
        >
          <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
          Configure Ad
        </button>
      )}
    </div>
  );
}
