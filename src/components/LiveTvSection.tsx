import { useEffect, useRef, useState } from 'react';
import Plyr from 'plyr';
import 'plyr/dist/plyr.css';
import Hls from 'hls.js';
import mpegts from 'mpegts.js';
import {
  AlertCircle,
  ArrowUpRight,
  ExternalLink,
  Maximize2,
  Megaphone,
  Play,
  Radio,
  RotateCw,
  Settings2,
  Square,
  Tv,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { HeroAdRecord, LiveTvChannelRecord } from '../types/media';
import {
  detectLiveStreamKind,
  isRenderableHref,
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
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const plyrRef = useRef<Plyr | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const mpegtsRef = useRef<mpegts.Player | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;

  const [isLoading, setIsLoading] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [logoError, setLogoError] = useState(false);

  const safeStreamUrl = isRenderableLiveStreamUrl(channel.streamUrl);
  const safeLogoUrl = isRenderableLogoSrc(channel.logoUrl);
  const detectedKind = safeStreamUrl
    ? detectLiveStreamKind(safeStreamUrl, channel.streamFormat)
    : 'hls';

  // Respond to "Play Visible (Muted)" button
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

  // Initialize Plyr + hls.js (.m3u8) or Plyr + mpegts.js (.ts) playback
  useEffect(() => {
    const cleanupPlayers = () => {
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {
          // Ignore HLS teardown errors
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
          // Ignore MPEG-TS teardown errors
        }
        mpegtsRef.current = null;
      }
      if (plyrRef.current) {
        try {
          plyrRef.current.destroy();
        } catch {
          // Ignore Plyr teardown errors
        }
        plyrRef.current = null;
      }
      if (videoElRef.current) {
        try {
          videoElRef.current.pause();
          videoElRef.current.removeAttribute('src');
          videoElRef.current.load();
        } catch {
          // Ignore video reset errors
        }
        videoElRef.current = null;
      }
      if (playerContainerRef.current) {
        playerContainerRef.current.innerHTML = '';
      }
    };

    if (!isPlaying || !safeStreamUrl) {
      cleanupPlayers();
      return;
    }

    const container = playerContainerRef.current;
    if (!container) return;

    let cancelled = false;
    setIsLoading(true);
    setErrorMessage(null);

    container.innerHTML = '';
    const video = document.createElement('video');
    video.playsInline = true;
    video.controls = true;
    video.muted = isMutedRef.current;
    video.className = 'w-full h-full object-contain bg-black';
    container.appendChild(video);
    videoElRef.current = video;

    const tryPlayMedia = (targetPlayer?: Plyr | null) => {
      const attempt = targetPlayer ? targetPlayer.play() : video.play();
      if (attempt && typeof attempt.catch === 'function') {
        attempt.catch(() => {
          if (cancelled) return;
          // Retry muted if unmuted autoplay was blocked by browser policy
          video.muted = true;
          if (targetPlayer) {
            targetPlayer.muted = true;
          }
          setIsMuted(true);
          const mutedAttempt = targetPlayer ? targetPlayer.play() : video.play();
          if (mutedAttempt && typeof mutedAttempt.catch === 'function') {
            mutedAttempt.catch(() => {
              if (!cancelled) setIsLoading(false);
            });
          }
        });
      }
    };

    const bindPlyrInstance = (options: Plyr.Options) => {
      const player = new Plyr(video, options);
      plyrRef.current = player;

      player.on('playing', () => {
        if (!cancelled) {
          setIsLoading(false);
          setErrorMessage(null);
        }
      });

      player.on('canplay', () => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

      player.on('volumechange', () => {
        if (!cancelled) {
          setIsMuted(Boolean(player.muted));
        }
      });

      return player;
    };

    if (detectedKind === 'mpegts') {
      if (mpegts.isSupported()) {
        try {
          const mpegtsPlayer = mpegts.createPlayer(
            {
              type: 'mpegts',
              isLive: true,
              url: safeStreamUrl,
              cors: true,
            },
            {
              enableWorker: false,
              enableStashBuffer: true,
              stashInitialSize: 1024,
              autoCleanupSourceBuffer: true,
              autoCleanupMaxBackwardDuration: 20,
              autoCleanupMinBackwardDuration: 10,
              fixAudioTimestampGap: true,
              liveBufferLatencyChasing: false,
            }
          );
          mpegtsRef.current = mpegtsPlayer;

          mpegtsPlayer.on(mpegts.Events.ERROR, () => {
            if (!cancelled) {
              setIsLoading(false);
              setErrorMessage(
                'Unable to load MPEG-TS (.ts) stream. Host may block browser CORS or be offline.'
              );
            }
          });

          const plyr = bindPlyrInstance({
            controls: [
              'play-large',
              'play',
              'mute',
              'volume',
              'pip',
              'fullscreen',
            ],
            muted: isMutedRef.current,
            autoplay: true,
            clickToPlay: true,
          });

          mpegtsPlayer.attachMediaElement(video);
          mpegtsPlayer.load();
          Promise.resolve(mpegtsPlayer.play()).catch(() => {
            if (cancelled) return;
            video.muted = true;
            plyr.muted = true;
            setIsMuted(true);
            Promise.resolve(mpegtsPlayer.play()).catch(() => {
              if (!cancelled) setIsLoading(false);
            });
          });
        } catch {
          setIsLoading(false);
          setErrorMessage('Failed to initialize MPEG-TS (.ts) player.');
        }
      } else {
        setIsLoading(false);
        setErrorMessage('MPEG-TS playback is not supported in this browser.');
      }

      return () => {
        cancelled = true;
        cleanupPlayers();
      };
    }

    // HLS (.m3u8) playback via Plyr + hls.js (with smooth IPTV live buffering)
    if (Hls.isSupported()) {
      let networkRecoveryAttempted = false;

      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        startPosition: -1,
        liveSyncDurationCount: 3,
        liveMaxLatencyDurationCount: 10,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        backBufferLength: 30,
        maxBufferHole: 0.5,
        highBufferWatchdogPeriod: 2,
        nudgeOffset: 0.1,
        nudgeMaxRetry: 5,
        fragLoadingMaxRetry: 6,
        manifestLoadingMaxRetry: 4,
        levelLoadingMaxRetry: 4,
      });
      hlsRef.current = hls;

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled) return;
        const uniqueHeights = Array.from(
          new Set(
            hls.levels
              .map((l) => l.height)
              .filter((h): h is number => typeof h === 'number' && h > 0)
          )
        ).sort((a, b) => b - a);

        const availableQualities =
          uniqueHeights.length > 0 ? [0, ...uniqueHeights] : undefined;

        const plyrOptions: Plyr.Options = {
          controls: [
            'play-large',
            'play',
            'progress',
            'current-time',
            'mute',
            'volume',
            'settings',
            'pip',
            'airplay',
            'fullscreen',
          ],
          settings: availableQualities ? ['quality', 'speed'] : ['speed'],
          muted: isMutedRef.current,
          autoplay: true,
          clickToPlay: true,
          ...(availableQualities
            ? {
                quality: {
                  default: 0,
                  options: availableQualities,
                  forced: true,
                  onChange: (newQuality: number) => {
                    if (newQuality === 0) {
                      hls.currentLevel = -1;
                    } else {
                      const matchedIndex = hls.levels.findIndex(
                        (lvl) => lvl.height === newQuality
                      );
                      if (matchedIndex !== -1) {
                        hls.currentLevel = matchedIndex;
                      }
                    }
                  },
                },
                i18n: {
                  qualityLabel: {
                    0: 'Auto',
                  },
                },
              }
            : {}),
        };

        const plyr = bindPlyrInstance(plyrOptions);
        tryPlayMedia(plyr);
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal || cancelled) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !networkRecoveryAttempted) {
          networkRecoveryAttempted = true;
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        setIsLoading(false);
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          setErrorMessage('Network or CORS error loading .m3u8 playlist.');
        } else {
          setErrorMessage('Unable to play this HLS (.m3u8) stream.');
        }
      });

      hls.loadSource(safeStreamUrl);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = safeStreamUrl;
      const plyr = bindPlyrInstance({
        controls: [
          'play-large',
          'play',
          'progress',
          'current-time',
          'mute',
          'volume',
          'pip',
          'airplay',
          'fullscreen',
        ],
        muted: isMutedRef.current,
        autoplay: true,
        clickToPlay: true,
      });
      video.addEventListener(
        'error',
        () => {
          if (!cancelled) {
            setIsLoading(false);
            setErrorMessage('Unable to play this HLS (.m3u8) stream.');
          }
        },
        { once: true }
      );
      tryPlayMedia(plyr);
    } else {
      setIsLoading(false);
      setErrorMessage('HLS playback is not supported in this browser.');
    }

    return () => {
      cancelled = true;
      cleanupPlayers();
    };
  }, [isPlaying, safeStreamUrl, detectedKind, reloadNonce]);

  useEffect(() => {
    if (plyrRef.current) {
      plyrRef.current.muted = isMuted;
    }
    if (videoElRef.current) {
      videoElRef.current.muted = isMuted;
    }
  }, [isMuted]);

  function handleFullscreen() {
    if (plyrRef.current?.fullscreen) {
      plyrRef.current.fullscreen.toggle();
      return;
    }
    const video = videoElRef.current;
    if (!video) return;
    if (typeof video.requestFullscreen === 'function') {
      video.requestFullscreen().catch(() => {
        // Ignore fullscreen rejection
      });
    }
  }

  return (
    <article className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col overflow-hidden">
      {/* Embedded 16:9 Player Stage */}
      <div className="relative aspect-video bg-zinc-950 border-b border-zinc-200 dark:border-zinc-800 overflow-hidden">
        <div
          ref={playerContainerRef}
          className="w-full h-full bg-black"
        />

        {!isPlaying && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center p-4 text-center bg-zinc-950/90">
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
          <div className="absolute inset-0 z-10 pointer-events-none flex items-center justify-center bg-black/50">
            <span className="px-3 py-1.5 text-xs font-mono bg-zinc-950/90 border border-zinc-700 text-zinc-200">
              Connecting {detectedKind === 'mpegts' ? '.ts' : '.m3u8'} stream...
            </span>
          </div>
        )}

        {isPlaying && errorMessage && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center p-4 text-center bg-zinc-950/95">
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
          <h3 className="font-serif text-base font-semibold text-zinc-900 dark:text-zinc-100 truncate">
            {channel.name}
          </h3>
          <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            <span className="truncate">{channel.category || 'General'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono uppercase text-[11px] text-zinc-700 dark:text-zinc-300">
              {detectedKind === 'mpegts' ? 'MPEG-TS' : 'HLS · Plyr'}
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
                className="w-8 h-8 flex items-center justify-center border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer"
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
                className="w-8 h-8 flex items-center justify-center border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer"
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
                className="w-8 h-8 flex items-center justify-center border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:border-red-500 hover:text-red-600 dark:hover:text-red-300 cursor-pointer"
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 cursor-pointer whitespace-nowrap"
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

const EMPTY_LIVE_TV_AD: HeroAdRecord = {
  imageUrl: '',
  targetUrl: '',
  title: '',
  subtitle: '',
  ctaLabel: '',
};

function LiveTvLeaderboardAd({
  ad,
  isAdmin,
  onConfigureAd,
}: {
  ad: HeroAdRecord;
  isAdmin: boolean;
  onConfigureAd?: () => void;
}) {
  const safeImageUrl = isRenderableHref(ad.imageUrl);
  const safeTargetUrl = isRenderableHref(ad.targetUrl);
  const hasCopy = Boolean(
    ad.title.trim() || ad.subtitle.trim() || ad.ctaLabel.trim()
  );
  const isConfigured = Boolean(safeImageUrl || hasCopy);

  if (safeImageUrl) {
    const bannerInner = (
      <div className="relative w-[728px] max-w-full h-[90px] overflow-hidden bg-zinc-950 border border-zinc-800 flex items-center justify-center group">
        <img
          src={safeImageUrl}
          alt={ad.title || 'Sponsored advertisement'}
          referrerPolicy="no-referrer"
          className="max-w-full max-h-full w-full h-full object-contain"
        />
        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[9px] font-mono uppercase tracking-wider bg-zinc-950/85 text-zinc-300 border border-zinc-700/80">
          Sponsored
        </span>
        {(ad.title || ad.ctaLabel) && (
          <div className="absolute inset-x-0 bottom-0 px-3 py-1 flex items-center justify-between gap-2 bg-gradient-to-t from-black/75 to-transparent">
            {ad.title && (
              <span className="text-xs font-medium text-white truncate">
                {ad.title}
              </span>
            )}
            {ad.ctaLabel && (
              <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-blue-600 text-white whitespace-nowrap">
                {ad.ctaLabel}
                {safeTargetUrl && (
                  <ArrowUpRight className="w-2.5 h-2.5" aria-hidden="true" />
                )}
              </span>
            )}
          </div>
        )}
      </div>
    );

    return (
      <div className="w-full flex justify-center py-1">
        <div className="relative w-[728px] max-w-full h-[90px]">
          {safeTargetUrl ? (
            <a
              href={safeTargetUrl}
              target="_blank"
              rel="noopener noreferrer sponsored"
              aria-label={
                ad.title ? `Sponsored: ${ad.title}` : 'Sponsored advertisement'
              }
              className="block w-full h-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
            >
              {bannerInner}
            </a>
          ) : (
            bannerInner
          )}
          {isAdmin && onConfigureAd && (
            <button
              type="button"
              onClick={onConfigureAd}
              aria-label="Edit 728x90 Live TV ad slot"
              className="absolute top-1.5 right-1.5 z-10 inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-zinc-950/90 text-zinc-200 border border-zinc-700 hover:border-zinc-400 cursor-pointer"
            >
              <Settings2 className="w-2.5 h-2.5" aria-hidden="true" />
              Edit Ad
            </button>
          )}
        </div>
      </div>
    );
  }

  if (isConfigured) {
    const cardInner = (
      <div className="w-full h-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-4 py-2.5 flex items-center justify-between gap-4 group hover:border-zinc-400 dark:hover:border-zinc-700 transition-colors">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 mb-0.5">
            <span className="px-1.5 py-0.5 text-[9px] font-mono uppercase tracking-wider bg-zinc-100 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-400 border border-zinc-200 dark:border-zinc-800">
              Sponsored
            </span>
            {ad.title && (
              <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                {ad.title}
              </p>
            )}
          </div>
          {ad.subtitle && (
            <p className="text-xs text-zinc-600 dark:text-zinc-400 truncate">{ad.subtitle}</p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {ad.ctaLabel && (
            <span className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-blue-600 text-white group-hover:bg-blue-500 transition-colors whitespace-nowrap">
              {ad.ctaLabel}
              {safeTargetUrl && (
                <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
              )}
            </span>
          )}
        </div>
      </div>
    );

    return (
      <div className="w-full flex justify-center py-1">
        <div className="relative w-[728px] max-w-full h-[90px]">
          {safeTargetUrl ? (
            <a
              href={safeTargetUrl}
              target="_blank"
              rel="noopener noreferrer sponsored"
              className="block w-full h-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
            >
              {cardInner}
            </a>
          ) : (
            cardInner
          )}
          {isAdmin && onConfigureAd && (
            <button
              type="button"
              onClick={onConfigureAd}
              aria-label="Edit 728x90 Live TV ad slot"
              className="absolute top-1.5 right-1.5 z-10 inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-white dark:bg-zinc-950/90 text-zinc-800 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700 hover:border-zinc-500 dark:hover:border-zinc-400 cursor-pointer"
            >
              <Settings2 className="w-2.5 h-2.5" aria-hidden="true" />
              Edit Ad
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full flex justify-center py-1">
      <div className="w-[728px] max-w-full h-[90px] border border-dashed border-zinc-300 dark:border-zinc-700 bg-white/80 dark:bg-zinc-900/50 px-4 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 shrink-0 flex items-center justify-center bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
            <Megaphone className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-mono uppercase tracking-widest text-zinc-500 dark:text-zinc-400">
              Ad Space · 728×90
            </p>
            <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200 truncate">
              Live TV Leaderboard Placement
            </p>
          </div>
        </div>
        {isAdmin && onConfigureAd && (
          <button
            type="button"
            onClick={onConfigureAd}
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <Settings2 className="w-3 h-3" aria-hidden="true" />
            Configure Ad
          </button>
        )}
      </div>
    </div>
  );
}

interface LiveTvSectionProps {
  channels: LiveTvChannelRecord[];
  visibleCount: number;
  isAdmin: boolean;
  liveTvAd?: HeroAdRecord;
  onLoadMore: () => void;
  onOpenAdminLiveTv: () => void;
  onConfigureAd?: () => void;
}

export function LiveTvSection({
  channels,
  visibleCount,
  isAdmin,
  liveTvAd = EMPTY_LIVE_TV_AD,
  onLoadMore,
  onOpenAdminLiveTv,
  onConfigureAd,
}: LiveTvSectionProps) {
  const [globalPlayNonce, setGlobalPlayNonce] = useState(0);
  const [globalStopNonce, setGlobalStopNonce] = useState(0);

  const visibleChannels = channels.slice(0, visibleCount);
  const firstRowChannels = visibleChannels.slice(0, 3);
  const remainingRowChannels = visibleChannels.slice(3);
  const remainingCount = Math.max(0, channels.length - visibleChannels.length);

  if (channels.length === 0) {
    return (
      <div className="space-y-6">
        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-10 text-center">
          <div className="w-11 h-11 mx-auto mb-3 flex items-center justify-center bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
            <Radio className="w-5 h-5" aria-hidden="true" />
          </div>
          <h3 className="font-serif text-lg font-semibold text-zinc-900 dark:text-zinc-100">
            No Live TV Channels Configured
          </h3>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1.5 max-w-md mx-auto">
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

        <LiveTvLeaderboardAd
          ad={liveTvAd}
          isAdmin={isAdmin}
          onConfigureAd={onConfigureAd}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-zinc-600 dark:text-zinc-400">
          Showing{' '}
          <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
            {visibleChannels.length}
          </span>{' '}
          of{' '}
          <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-200">
            {channels.length}
          </span>{' '}
          live channels · Powered by Plyr + HLS.js (.m3u8) &amp; MPEG-TS (.ts)
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setGlobalPlayNonce((n) => n + 1)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3 h-3" aria-hidden="true" />
            Play Visible (Muted)
          </button>
          <button
            type="button"
            onClick={() => setGlobalStopNonce((n) => n + 1)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Square className="w-3 h-3" aria-hidden="true" />
            Stop All
          </button>
        </div>
      </div>

      {/* Row 1 of 3 × 3 Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {firstRowChannels.map((channel) => (
          <LiveTvTile
            key={channel.id}
            channel={channel}
            globalPlayNonce={globalPlayNonce}
            globalStopNonce={globalStopNonce}
          />
        ))}
      </div>

      {/* 728×90 Ad Space Between Row 1 and Row 2 */}
      <LiveTvLeaderboardAd
        ad={liveTvAd}
        isAdmin={isAdmin}
        onConfigureAd={onConfigureAd}
      />

      {/* Row 2+ of 3 × 3 Grid */}
      {remainingRowChannels.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {remainingRowChannels.map((channel) => (
            <LiveTvTile
              key={channel.id}
              channel={channel}
              globalPlayNonce={globalPlayNonce}
              globalStopNonce={globalStopNonce}
            />
          ))}
        </div>
      )}

      {remainingCount > 0 && (
        <div className="pt-4 flex items-center justify-center">
          <button
            type="button"
            onClick={onLoadMore}
            className="px-6 py-3 text-sm font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer"
          >
            Load More Channels ({remainingCount.toLocaleString()} remaining)
          </button>
        </div>
      )}
    </div>
  );
}
