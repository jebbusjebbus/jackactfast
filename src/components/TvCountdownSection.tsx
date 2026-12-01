import { useEffect, useState } from 'react';
import { Clock, Globe, Plus, Tv } from 'lucide-react';
import type { CatalogItem, MediaLinkRecord, TvCountdownItem } from '../types/media';
import { PosterImage } from './PosterImage';

interface TvCountdownSectionProps {
  items: TvCountdownItem[];
  loading: boolean;
  error: string | null;
  linksByMediaKey: Map<string, MediaLinkRecord[]>;
  onRetry: () => void;
  onResetFilters: () => void;
  onSelectShow: (show: CatalogItem) => void;
  onSubmitLinkForEpisode: (item: TvCountdownItem) => void;
}

function formatEpisodeCode(season: number, number: number): string {
  const s = String(Math.max(1, season)).padStart(2, '0');
  const e = String(Math.max(1, number)).padStart(2, '0');
  return `S${s}E${e}`;
}

function formatCountdownLabel(
  airstamp: string,
  runtimeMinutes: number | null,
  nowMs: number
): {
  label: string;
  state: 'imminent' | 'today' | 'upcoming' | 'airing' | 'aired';
} {
  const targetMs = Date.parse(airstamp);
  if (!Number.isFinite(targetMs)) {
    return { label: 'Scheduled', state: 'upcoming' };
  }

  const diffMs = targetMs - nowMs;
  const runtimeMs = (runtimeMinutes && runtimeMinutes > 0 ? runtimeMinutes : 30) * 60 * 1000;

  if (diffMs <= 0 && diffMs >= -runtimeMs) {
    return { label: 'Airing Now', state: 'airing' };
  }
  if (diffMs < -runtimeMs) {
    return { label: 'Aired', state: 'aired' };
  }

  const totalSeconds = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (days >= 1) {
    return {
      label: `${days}d ${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m`,
      state: 'upcoming',
    };
  }
  if (hours >= 1) {
    return {
      label: `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`,
      state: hours < 3 ? 'imminent' : 'today',
    };
  }
  return {
    label: `${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`,
    state: 'imminent',
  };
}

function formatLocalAirTime(airstamp: string, fallbackDate: string, fallbackTime: string): {
  dateLabel: string;
  timeLabel: string;
} {
  const targetMs = Date.parse(airstamp);
  if (!Number.isFinite(targetMs)) {
    return {
      dateLabel: fallbackDate || 'TBD',
      timeLabel: fallbackTime || '',
    };
  }
  const dt = new Date(targetMs);
  return {
    dateLabel: dt.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }),
    timeLabel: dt.toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    }),
  };
}

export function TvCountdownSection({
  items,
  loading,
  error,
  linksByMediaKey,
  onRetry,
  onResetFilters,
  onSelectShow,
  onSubmitLinkForEpisode,
}: TvCountdownSectionProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  if (error) {
    return (
      <div className="bg-white dark:bg-zinc-900 border border-red-200 dark:border-red-900/70 p-8 text-center">
        <p className="text-sm text-red-700 dark:text-red-300 mb-4">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="px-4 py-2 text-sm font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-white cursor-pointer"
        >
          Retry TVMaze Schedule
        </button>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 divide-y divide-zinc-200 dark:divide-zinc-800">
        {Array.from({ length: 10 }).map((_, idx) => (
          <div key={idx} className="p-4 flex items-center gap-4">
            <div className="w-12 h-16 bg-zinc-200 dark:bg-zinc-800 shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-48 bg-zinc-200 dark:bg-zinc-800" />
              <div className="h-3 w-72 bg-zinc-200 dark:bg-zinc-800" />
            </div>
            <div className="h-7 w-28 bg-zinc-200 dark:bg-zinc-800 shrink-0" />
          </div>
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-12 text-center">
        <h3 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100 mb-2">
          No upcoming episodes match this filter
        </h3>
        <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-md mx-auto mb-6">
          Try clearing your search, switching source between TV Networks and Web / Streaming, or viewing all shows.
        </p>
        <button
          type="button"
          onClick={onResetFilters}
          className="px-4 py-2 text-sm font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 cursor-pointer"
        >
          Reset Countdown Filters
        </button>
      </div>
    );
  }

  return (
    <div className="border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 divide-y divide-zinc-200 dark:divide-zinc-800">
      {items.map((item) => {
        const countdown = formatCountdownLabel(item.airstamp, item.runtime, nowMs);
        const air = formatLocalAirTime(item.airstamp, item.airdate, item.airtime);
        const linkCount = linksByMediaKey.get(item.show.mediaKey)?.length ?? 0;

        const badgeClass =
          countdown.state === 'airing'
            ? 'border-emerald-300 dark:border-emerald-700/80 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
            : countdown.state === 'imminent'
              ? 'border-amber-300 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
              : countdown.state === 'today'
                ? 'border-blue-300 dark:border-blue-700/80 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                : countdown.state === 'aired'
                  ? 'border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-950 text-zinc-500'
                  : 'border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-950 text-zinc-800 dark:text-zinc-200';

        return (
          <div
            key={`${item.sourceType}-${item.episodeId}`}
            className="p-3.5 sm:px-5 sm:py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3.5 hover:bg-zinc-50 dark:hover:bg-zinc-950/50 transition-colors"
          >
            {/* Left: Poster + Show & Episode info */}
            <button
              type="button"
              onClick={() => onSelectShow(item.show)}
              className="flex items-center gap-3.5 text-left min-w-0 flex-1 group cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-500"
            >
              <div className="w-11 h-16 shrink-0 bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
                <PosterImage
                  src={item.show.posterUrl}
                  alt={item.show.title}
                  title={item.show.title}
                  mediaType={item.show.mediaType}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
                    {item.show.title}
                  </span>
                  <span className="font-mono text-[11px] font-medium px-1.5 py-0.5 bg-zinc-100 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 shrink-0">
                    {formatEpisodeCode(item.season, item.number)}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-mono px-1.5 py-0.5 border shrink-0 ${
                      item.sourceType === 'web'
                        ? 'border-indigo-300 dark:border-indigo-800/70 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                        : 'border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-950 text-zinc-700 dark:text-zinc-300'
                    }`}
                  >
                    {item.sourceType === 'web' ? (
                      <Globe className="w-3 h-3" aria-hidden="true" />
                    ) : (
                      <Tv className="w-3 h-3" aria-hidden="true" />
                    )}
                    {item.channelName}
                    {item.countryCode ? ` (${item.countryCode})` : ''}
                  </span>
                  {linkCount > 0 && (
                    <span className="text-[11px] font-mono px-1.5 py-0.5 border border-emerald-300 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 shrink-0">
                      {linkCount} {linkCount === 1 ? 'link' : 'links'}
                    </span>
                  )}
                </div>

                <p className="text-xs text-zinc-700 dark:text-zinc-300 truncate">
                  {item.episodeName}
                </p>

                <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                  <span>{item.show.genre}</span>
                  {item.runtime ? <span>· {item.runtime}m</span> : null}
                  {item.language ? <span>· {item.language}</span> : null}
                  {item.show.rating !== null ? (
                    <span className="font-mono text-zinc-600 dark:text-zinc-400">
                      · ★ {item.show.rating.toFixed(1)}
                    </span>
                  ) : null}
                </div>
              </div>
            </button>

            {/* Right: Air timestamp + Live countdown + Submit action */}
            <div className="flex items-center justify-between md:justify-end gap-3 shrink-0 pl-14 md:pl-0">
              <div className="text-left md:text-right">
                <p className="text-xs font-mono text-zinc-800 dark:text-zinc-200 whitespace-nowrap">
                  {air.dateLabel}
                  {air.timeLabel ? ` · ${air.timeLabel}` : ''}
                </p>
                <p className="text-[11px] text-zinc-500">Local time</p>
              </div>

              <div
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 border font-mono text-xs font-semibold tabular-nums whitespace-nowrap min-w-[112px] justify-center ${badgeClass}`}
              >
                <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {countdown.label}
              </div>

              <button
                type="button"
                onClick={() => onSubmitLinkForEpisode(item)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-300 transition-colors cursor-pointer whitespace-nowrap"
                title={`Submit a link for ${item.show.title} ${formatEpisodeCode(item.season, item.number)}`}
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add Link
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
