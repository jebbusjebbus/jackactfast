import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import {
  AlertCircle,
  ExternalLink,
  Maximize2,
  Play,
  Radio,
  RotateCw,
  Settings2,
  Square,
  Tv,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { LiveTvChannelRecord } from '../types/media';
import {
  detectLiveStreamKind,
  isRenderableLiveStreamUrl,
  isRenderableLogoSrc,
} from '../lib/validation';

interface LiveTvTileProps {
  channel: LiveTvChannelRecord;
  globalPlayNonce: number;
  globalStopNonce: number;
}

function LiveTvTile({
  channel,
  globalPlayNonce,
  globalStopNonce,
}: LiveTvTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const mpegtsRef = useRef<mpegts.Player | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [logoError, setLogoError] = useState(false);

  const safeStreamUrl = isRenderableLiveStreamUrl(channel.streamUrl);
  const safeLogoUrl = isRenderableLogoSrc(channel.logoUrl);
  const detectedKind = safeStreamUrl
    ? detectLiveStreamKind(safeStreamUrl, channel.streamFormat)
    : 'hls';

  // Respond to "Watch All (Muted)" button
  useEffect(() => {
    if (globalPlayNonce > 0 && safeStreamUrl) {
      setIsMuted(true);
      setIsPlaying(true);
      setErrorMessage(null);
    }
  }, [globalPlayNonce, safeStreamUrl]);

  // Respond to "Stop All" button
  useEffect(() => {
    if (globalStopNonce > 0) {
      setIsPlaying(false);
      setIsLoading(false);
      setErrorMessage(null);
    }
  }, [globalStopNonce]);

  useEffect(() => {
    setLogoError(false);
  }, [channel.logoUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const cleanupPlayer = () => {
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {
          // Ignore teardown errors
        }
        hlsRef.current = null;
      }
      if (mpegtsRef.current) {
        try {
          mpegtsRef.current.pause();
          mpegtsRef.current.unload();
          mpegtsRef.current.detachMediaElement();
          mpegtsRef.current.destroy();
        } catch {
          // Ignore teardown errors
        }
        mpegtsRef.current = null;
      }
      video.pause();
      video.removeAttribute('src');
      video.load();
    };

    if (!isPlaying || !safeStreamUrl) {
      cleanupPlayer();
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setErrorMessage(null);
    video.muted = isMuted;

    const handlePlaying = () => {
      if (!cancelled) {
        setIsLoading(false);
        setErrorMessage(null);
      }
    };

    const handleVideoError = () => {
      if (!cancelled) {
        setIsLoading(false);
        setErrorMessage(
          'Stream could not be decoded in this browser (offline, CORS blocked, or unsupported codec).'
        );
      }
    };

    video.addEventListener('playing', handlePlaying);
    video.addEventListener('error', handleVideoError);

    if (detectedKind === 'mpegts') {
      if (mpegts.isSupported()) {
        try {
          const player = mpegts.createPlayer(
            {
              type: 'mpegts',
              isLive: true,
              url: safeStreamUrl,
              cors: true,
            },
            {
              enableWorker: false,
              liveBufferLatencyChasing: true,
            }
          );
          mpegtsRef.current = player;
          player.on(mpegts.Events.ERROR, () => {
            if (!cancelled) {
              setIsLoading(false);
              setErrorMessage(
                'Unable to load MPEG-TS (.ts) stream. Host may block browser CORS or be offline.'
              );
            }
          });
          player.attachMediaElement(video);
          player.load();
          Promise.resolve(player.play()).catch(() => {
            if (!cancelled) setIsLoading(false);
          });
        } catch {
          setIsLoading(false);
          setErrorMessage('Failed to initialize MPEG-TS (.ts) player.');
        }
      } else {
        setIsLoading(false);
        setErrorMessage('MPEG-TS playback is not supported in this browser.');
      }
    } else if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
      });
      hlsRef.current = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {
          if (!cancelled) setIsLoading(false);
        });
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal && !cancelled) {
          setIsLoading(false);
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            setErrorMessage(
              'Network or CORS error loading .m3u8 playlist.'
            );
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            setErrorMessage('Unable to play this HLS (.m3u8) stream.');
          }
        }
      });
      hls.loadSource(safeStreamUrl);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = safeStreamUrl;
      video.play().catch(() => {
        if (!cancelled) setIsLoading(false);
      });
    } else {
      setIsLoading(false);
      setErrorMessage('HLS playback is not supported in this browser.');
    }

    return () => {
      cancelled = true;
      video.removeEventListener('playing', handlePlaying);
      video.removeEventListener('error', handleVideoError);
      cleanupPlayer();
    };
  }, [isPlaying, safeStreamUrl, detectedKind, reloadNonce]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = isMuted;
    }
  }, [isMuted]);

  function handleFullscreen() {
    const video = videoRef.current;
    if (!video) return;
    if (typeof video.requestFullscreen === 'function') {
      video.requestFullscreen().catch(() => {
        // Ignore fullscreen rejection
      });
    }
  }

  return (
    <article className="bg-zinc-900 border border-zinc-800 flex flex-col overflow-hidden">
      {/* Embedded 16:9 Player Stage */}
      <div className="relative aspect-video bg-zinc-950 border-b border-zinc-800 overflow-hidden">
        <video
          ref={videoRef}
          controls={isPlaying && !errorMessage}
          playsInline
          muted={isMuted}
          className="w-full h-full object-contain bg-black"
        />

        {!isPlaying && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center bg-zinc-950/90">
            {safeLogoUrl && !logoError ? (
              <img
                src={safeLogoUrl}
                alt={`${channel.name} logo`}
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-12 h-12 object-contain mb-3 border border-zinc-800 bg-zinc-900 p-1"
              />
            ) : (
              <div className="w-11 h-11 flex items-center justify-center bg-zinc-900 border border-zinc-800 text-zinc-400 mb-3">
                <Tv className="w-5 h-5" aria-hidden="true" />
              </div>
            )}
            <button
              type="button"
              disabled={!safeStreamUrl}
              onClick={() => {
                setErrorMessage(null);
                setIsPlaying(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              Watch Live
            </button>
          </div>
        )}

        {isPlaying && isLoading && !errorMessage && (
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center bg-black/50">
            <span className="px-3 py-1.5 text-xs font-mono bg-zinc-950/90 border border-zinc-700 text-zinc-200">
              Connecting {detectedKind === 'mpegts' ? '.ts' : '.m3u8'} stream...
            </span>
          </div>
        )}

        {isPlaying && errorMessage && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center bg-zinc-950/95">
            <AlertCircle className="w-5 h-5 text-amber-400 mb-2" aria-hidden="true" />
            <p className="text-xs text-zinc-300 max-w-xs leading-relaxed">
              {errorMessage}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setErrorMessage(null);
                  setReloadNonce((n) => n + 1);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-zinc-800 text-zinc-100 hover:bg-zinc-700 cursor-pointer"
              >
                <RotateCw className="w-3 h-3" aria-hidden="true" />
                Retry
              </button>
              {safeStreamUrl && (
                <a
                  href={safeStreamUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-zinc-700 text-zinc-300 hover:border-zinc-400"
                >
                  Open Stream
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Channel Metadata & Player Controls */}
      <div className="p-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-serif text-base font-semibold text-zinc-100 truncate">
            {channel.name}
          </h3>
          <div className="flex items-center gap-2 text-xs text-zinc-400 mt-0.5">
            <span className="truncate">{channel.category || 'General'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono uppercase text-[11px] text-zinc-300">
              {detectedKind === 'mpegts' ? 'MPEG-TS' : 'HLS'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isPlaying ? (
            <>
              <button
                type="button"
                onClick={() => setIsMuted((m) => !m)}
                aria-label={isMuted ? `Unmute ${channel.name}` : `Mute ${channel.name}`}
                className="w-8 h-8 flex items-center justify-center border border-zinc-700 text-zinc-300 hover:border-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                {isMuted ? (
                  <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={handleFullscreen}
                aria-label={`Fullscreen ${channel.name}`}
                className="w-8 h-8 flex items-center justify-center border border-zinc-700 text-zinc-300 hover:border-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setErrorMessage(null);
                }}
                aria-label={`Stop ${channel.name}`}
                className="w-8 h-8 flex items-center justify-center border border-zinc-700 text-zinc-300 hover:border-red-500 hover:text-red-300 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={!safeStreamUrl}
              onClick={() => {
                setErrorMessage(null);
                setIsPlaying(true);
              }}
              aria-label={`Play ${channel.name}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-zinc-700 text-zinc-200 hover:border-zinc-400 cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3 h-3" aria-hidden="true" />
              Play
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

interface LiveTvSectionProps {
  channels: LiveTvChannelRecord[];
  visibleCount: number;
  isAdmin: boolean;
  onLoadMore: () => void;
  onOpenAdminLiveTv: () => void;
}

export function LiveTvSection({
  channels,
  visibleCount,
  isAdmin,
  onLoadMore,
  onOpenAdminLiveTv,
}: LiveTvSectionProps) {
  const [globalPlayNonce, setGlobalPlayNonce] = useState(0);
  const [globalStopNonce, setGlobalStopNonce] = useState(0);

  const visibleChannels = channels.slice(0, visibleCount);
  const remainingCount = Math.max(0, channels.length - visibleChannels.length);

  if (channels.length === 0) {
    return (
      <div className="bg-zinc-900 border border-zinc-800 p-10 text-center">
        <div className="w-11 h-11 mx-auto mb-3 flex items-center justify-center bg-zinc-950 border border-zinc-800 text-zinc-400">
          <Radio className="w-5 h-5" aria-hidden="true" />
        </div>
        <h3 className="font-serif text-lg font-semibold text-zinc-100">
          No Live TV Channels Configured
        </h3>
        <p className="text-sm text-zinc-400 mt-1.5 max-w-md mx-auto">
          Admins can add `.m3u8` (HLS) and `.ts` (MPEG-TS) broadcast stream URLs to populate this 3×3 live channel grid.
        </p>
        {isAdmin && (
          <button
            type="button"
            onClick={onOpenAdminLiveTv}
            className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
            Add Live TV Streams in Admin Console
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-zinc-400">
          Showing{' '}
          <span className="font-mono tabular-nums text-zinc-200">
            {visibleChannels.length}
          </span>{' '}
          of{' '}
          <span className="font-mono tabular-nums text-zinc-200">
            {channels.length}
          </span>{' '}
          live channels · Supports HLS (.m3u8) &amp; MPEG-TS (.ts)
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setGlobalPlayNonce((n) => n + 1)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-zinc-900 border border-zinc-700 text-zinc-200 hover:border-zinc-400 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3 h-3" aria-hidden="true" />
            Play Visible (Muted)
          </button>
          <button
            type="button"
            onClick={() => setGlobalStopNonce((n) => n + 1)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-zinc-900 border border-zinc-700 text-zinc-300 hover:border-zinc-400 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Square className="w-3 h-3" aria-hidden="true" />
            Stop All
          </button>
        </div>
      </div>

      {/* 3 × 3 Grid of Embedded Stream Containers */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {visibleChannels.map((channel) => (
          <LiveTvTile
            key={channel.id}
            channel={channel}
            globalPlayNonce={globalPlayNonce}
            globalStopNonce={globalStopNonce}
          />
        ))}
      </div>

      {remainingCount > 0 && (
        <div className="pt-4 flex items-center justify-center">
          <button
            type="button"
            onClick={onLoadMore}
            className="px-6 py-3 text-sm font-medium bg-zinc-900 border border-zinc-700 text-zinc-100 hover:border-zinc-400 transition-colors cursor-pointer"
          >
            Load More Channels ({remainingCount.toLocaleString()} remaining)
          </button>
        </div>
      )}
    </div>
  );
}
