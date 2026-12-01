import { ArrowUpRight } from 'lucide-react';
import type { CatalogItem } from '../types/media';
import { PosterImage } from './PosterImage';

interface MediaCardProps {
  item: CatalogItem;
  linkCount: number;
  onSelect: (item: CatalogItem) => void;
}

export function MediaCard({ item, linkCount, onSelect }: MediaCardProps) {
  const typeLabel = item.mediaType === 'movie' ? 'Movie' : 'TV Series';

  return (
    <article className="group flex flex-col bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 transition-colors">
      <button
        type="button"
        onClick={() => onSelect(item)}
        className="text-left flex flex-col flex-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-500"
      >
        <div className="relative aspect-[2/3] w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950 border-b border-zinc-200 dark:border-zinc-800">
          <PosterImage
            src={item.posterUrl}
            alt={`${item.title} (${item.releaseYear}) poster`}
            title={item.title}
            mediaType={item.mediaType}
            className="transition-transform duration-300 ease-out group-hover:scale-[1.02]"
          />
        </div>

        <div className="p-3 flex flex-col flex-1 justify-between gap-2.5">
          <div>
            {/* Zero-pill unboxed metadata with typographic separators */}
            <div className="flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400 mb-1 truncate">
              <span>{typeLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{item.releaseYear}</span>
              {item.rating !== null && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
                    {item.rating.toFixed(1)}
                  </span>
                </>
              )}
            </div>

            <h3 className="font-sans text-sm font-semibold text-zinc-900 dark:text-zinc-100 leading-snug line-clamp-2 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
              {item.title}
            </h3>

            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 truncate">
              {item.genre}
              {item.creatorOrNetwork ? ` · ${item.creatorOrNetwork}` : ''}
            </p>
          </div>

          <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between text-[11px]">
            <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
              {linkCount > 0
                ? `${linkCount} ${linkCount === 1 ? 'link' : 'links'}`
                : 'No links'}
            </span>
            <span className="inline-flex items-center gap-0.5 font-medium text-zinc-700 dark:text-zinc-200 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors whitespace-nowrap">
              Watch
              <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
            </span>
          </div>
        </div>
      </button>
    </article>
  );
}
