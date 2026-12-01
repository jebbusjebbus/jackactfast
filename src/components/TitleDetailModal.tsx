import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronUp,
  Clock,
  ExternalLink,
  Flag,
  Megaphone,
  MousePointerClick,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AuthUser,
  CatalogItem,
  HeroAdRecord,
  LinkCategory,
  LinkSettingsRecord,
  MediaLinkRecord,
  MemberRole,
  TvSeasonGroup,
  VerificationStatus,
} from '../types/media';
import {
  derivePlatformLabelFromUrl,
  extractDomainFromUrl,
  FIELD_LIMITS,
  isRenderableHref,
  LINK_QUALITY_OPTIONS,
} from '../lib/validation';
import { fetchTvEpisodes } from '../lib/communityStore';
import { DomainFavicon } from './DomainFavicon';
import { PosterImage } from './PosterImage';

const EMPTY_AD: HeroAdRecord = {
  imageUrl: '',
  targetUrl: '',
  title: '',
  subtitle: '',
  ctaLabel: '',
};

type HostOrderMode = 'policy' | 'votes' | 'newest' | 'az';

interface HostLinkGroup {
  domain: string;
  displayName: string;
  links: MediaLinkRecord[];
}

function groupLinksByHost(
  linksList: MediaLinkRecord[],
  allowedDomains: string[],
  orderMode: HostOrderMode,
  voteCounts: Map<string, number>
): HostLinkGroup[] {
  const groupsMap = new Map<string, HostLinkGroup>();

  for (const lnk of linksList) {
    const dom = (lnk.domain || 'other').toLowerCase();
    const existing = groupsMap.get(dom);
    if (existing) {
      existing.links.push(lnk);
    } else {
      groupsMap.set(dom, {
        domain: dom,
        displayName: lnk.label || dom,
        links: [lnk],
      });
    }
  }

  const domainRank = new Map<string, number>();
  allowedDomains.forEach((d, idx) => {
    domainRank.set(d.toLowerCase(), idx);
  });

  const groups = Array.from(groupsMap.values());
  groups.sort((a, b) => {
    if (orderMode === 'votes') {
      const topVotesA = Math.max(
        ...a.links.map((l) => voteCounts.get(l.id) ?? 0),
        0
      );
      const topVotesB = Math.max(
        ...b.links.map((l) => voteCounts.get(l.id) ?? 0),
        0
      );
      if (topVotesB !== topVotesA) return topVotesB - topVotesA;

      const sumA = a.links.reduce((s, l) => s + (voteCounts.get(l.id) ?? 0), 0);
      const sumB = b.links.reduce((s, l) => s + (voteCounts.get(l.id) ?? 0), 0);
      if (sumB !== sumA) return sumB - sumA;
    } else if (orderMode === 'newest') {
      const latestA = Math.max(...a.links.map((l) => Number(l.createdAt || 0)), 0);
      const latestB = Math.max(...b.links.map((l) => Number(l.createdAt || 0)), 0);
      if (latestB !== latestA) return latestB - latestA;
    } else if (orderMode === 'az') {
      const cmp = a.displayName.localeCompare(b.displayName);
      if (cmp !== 0) return cmp;
    }

    const rankA = domainRank.get(a.domain) ?? Number.MAX_SAFE_INTEGER;
    const rankB = domainRank.get(b.domain) ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;

    return a.displayName.localeCompare(b.displayName);
  });

  return groups;
}

interface TitleDetailModalProps {
  item: CatalogItem | null;
  links: MediaLinkRecord[];
  titleLinkCount: number;
  userLinkCount: number;
  linkSettings: LinkSettingsRecord;
  modalAd?: HeroAdRecord;
  voteCounts: Map<string, number>;
  userVotes: Set<string>;
  user: AuthUser | null;
  role: MemberRole;
  onClose: () => void;
  onOpenAuth: (mode?: 'login' | 'signup') => void;
  onConfigureAd?: () => void;
  onConfigureHostOrder?: () => void;
  onAddLink: (input: {
    target: CatalogItem;
    url: string;
    linkType: LinkCategory;
    label: string;
    notes: string;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
    episodeTitle?: string;
  }) => Promise<void>;
  onToggleVote: (linkId: string) => Promise<void>;
  onLinkClick?: (linkId: string) => void;
  onSelectUserProfile?: (handle: string) => void;
  onModerateLink: (
    linkId: string,
    status: VerificationStatus
  ) => Promise<void>;
  onDeleteLink: (link: MediaLinkRecord) => Promise<void>;
  onReportLink: (link: MediaLinkRecord) => void;
  onDeleteSubmittedTitle?: (docId: string) => Promise<void>;
}

export function TitleDetailModal({
  item,
  links,
  titleLinkCount,
  userLinkCount,
  linkSettings,
  modalAd = EMPTY_AD,
  voteCounts,
  userVotes,
  user,
  role,
  onClose,
  onOpenAuth,
  onConfigureAd,
  onConfigureHostOrder,
  onAddLink,
  onToggleVote,
  onLinkClick,
  onSelectUserProfile,
  onModerateLink,
  onDeleteLink,
  onReportLink,
  onDeleteSubmittedTitle,
}: TitleDetailModalProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [url, setUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [hostOrderMode, setHostOrderMode] = useState<HostOrderMode>('policy');

  // TV Season & Episode state
  const [tvSeasons, setTvSeasons] = useState<TvSeasonGroup[]>([]);
  const [loadingSeasons, setLoadingSeasons] = useState(false);
  const [refreshingEpisodes, setRefreshingEpisodes] = useState(false);
  const [episodeRefreshNote, setEpisodeRefreshNote] = useState<string | null>(null);
  const [selectedSeasonNumber, setSelectedSeasonNumber] = useState<number | null>(null);
  const [selectedEpisodeKey, setSelectedEpisodeKey] = useState<number | 'full' | null>(null);
  const [customEpisodeInput, setCustomEpisodeInput] = useState(false);
  const [formSeason, setFormSeason] = useState('');
  const [formEpisode, setFormEpisode] = useState('');
  const [formEpisodeTitle, setFormEpisodeTitle] = useState('');
  const addFormRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setShowAddForm(false);
    setSelectedSeasonNumber(null);
    setSelectedEpisodeKey(null);
    setCustomEpisodeInput(false);
    setRefreshingEpisodes(false);
    setEpisodeRefreshNote(null);
    setFormSeason('');
    setFormEpisode('');
    setFormEpisodeTitle('');
    setUrl('');
    setNotes('');
    setFormError(null);

    if (
      !item ||
      item.mediaType !== 'tv' ||
      (item.sourceApi !== 'tvmaze' && item.sourceApi !== 'tmdb') ||
      !item.externalId
    ) {
      setTvSeasons([]);
      setLoadingSeasons(false);
      return;
    }

    let cancelled = false;
    setLoadingSeasons(true);
    fetchTvEpisodes(item.externalId, item.sourceApi)
      .then((seasons) => {
        if (!cancelled) {
          setTvSeasons(seasons);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTvSeasons([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingSeasons(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [item]);

  const isAdmin = role === 'admin';
  const isModerator = role === 'moderator' || isAdmin;

  const visibleLinks = useMemo(
    () =>
      links.filter(
        (l) => l.verificationStatus !== 'rejected' || isModerator
      ),
    [links, isModerator]
  );

  const sortedLinks = useMemo(
    () =>
      [...visibleLinks].sort((a, b) => {
        const rank = (s: VerificationStatus) =>
          s === 'verified' ? 0 : s === 'pending' ? 1 : 2;
        const rankDiff = rank(a.verificationStatus) - rank(b.verificationStatus);
        if (rankDiff !== 0) return rankDiff;

        const votesDiff = (voteCounts.get(b.id) ?? 0) - (voteCounts.get(a.id) ?? 0);
        if (votesDiff !== 0) return votesDiff;
        return Number(b.createdAt || 0) - Number(a.createdAt || 0);
      }),
    [visibleLinks, voteCounts]
  );

  const availableSeasonNumbers = useMemo(() => {
    const nums = new Set<number>();
    for (const s of tvSeasons) nums.add(s.seasonNumber);
    for (const lnk of sortedLinks) {
      if (lnk.seasonNumber && lnk.seasonNumber > 0) nums.add(lnk.seasonNumber);
    }
    return Array.from(nums).sort((a, b) => a - b);
  }, [tvSeasons, sortedLinks]);

  useEffect(() => {
    if (availableSeasonNumbers.length === 0) {
      setSelectedSeasonNumber(null);
      return;
    }
    setSelectedSeasonNumber((prev) =>
      prev !== null && availableSeasonNumbers.includes(prev)
        ? prev
        : availableSeasonNumbers[0]
    );
  }, [availableSeasonNumbers]);

  const seasonEpisodes = useMemo(() => {
    if (selectedSeasonNumber === null) return [];

    const epMap = new Map<
      number,
      { number: number; name: string; airdate: string; links: MediaLinkRecord[] }
    >();

    const apiSeason = tvSeasons.find(
      (s) => s.seasonNumber === selectedSeasonNumber
    );
    if (apiSeason) {
      for (const ep of apiSeason.episodes) {
        epMap.set(ep.number, {
          number: ep.number,
          name: ep.name,
          airdate: ep.airdate,
          links: [],
        });
      }
    }

    for (const lnk of sortedLinks) {
      if (lnk.seasonNumber !== selectedSeasonNumber) continue;
      if (!lnk.episodeNumber || lnk.episodeNumber < 1) continue;
      const existing = epMap.get(lnk.episodeNumber);
      if (existing) {
        existing.links.push(lnk);
        if (!existing.name && lnk.episodeTitle) {
          existing.name = lnk.episodeTitle;
        }
      } else {
        epMap.set(lnk.episodeNumber, {
          number: lnk.episodeNumber,
          name: lnk.episodeTitle || `Episode ${lnk.episodeNumber}`,
          airdate: '',
          links: [lnk],
        });
      }
    }

    return Array.from(epMap.values()).sort((a, b) => a.number - b.number);
  }, [tvSeasons, sortedLinks, selectedSeasonNumber]);

  const fullSeasonLinks = useMemo(() => {
    if (selectedSeasonNumber === null) return [];
    return sortedLinks.filter(
      (l) => l.seasonNumber === selectedSeasonNumber && !l.episodeNumber
    );
  }, [sortedLinks, selectedSeasonNumber]);

  useEffect(() => {
    if (selectedSeasonNumber === null) {
      setSelectedEpisodeKey(null);
      return;
    }

    setSelectedEpisodeKey((prev) => {
      if (
        typeof prev === 'number' &&
        seasonEpisodes.some((ep) => ep.number === prev)
      ) {
        return prev;
      }
      if (prev === 'full' && fullSeasonLinks.length > 0) {
        return 'full';
      }
      if (seasonEpisodes.length > 0) {
        return seasonEpisodes[0].number;
      }
      if (fullSeasonLinks.length > 0) {
        return 'full';
      }
      return null;
    });
  }, [selectedSeasonNumber, seasonEpisodes, fullSeasonLinks]);

  const activeEpisodeInfo =
    typeof selectedEpisodeKey === 'number'
      ? seasonEpisodes.find((ep) => ep.number === selectedEpisodeKey) ?? null
      : null;

  const activeEpisodeLinks =
    selectedEpisodeKey === 'full'
      ? fullSeasonLinks
      : activeEpisodeInfo?.links ?? [];

  if (!item) return null;

  const isTv = item.mediaType === 'tv';

  const parsedFormSeason =
    formSeason.trim() !== '' && Number.isInteger(Number(formSeason))
      ? Number(formSeason)
      : null;
  const parsedFormEpisode =
    parsedFormSeason !== null &&
    formEpisode.trim() !== '' &&
    Number.isInteger(Number(formEpisode))
      ? Number(formEpisode)
      : null;

  const effectiveTitleCount = Math.max(titleLinkCount, links.length);
  const activeDomain = extractDomainFromUrl(url);

  const slotLinkCount = isTv
    ? links.filter(
        (l) =>
          (l.seasonNumber ?? null) === parsedFormSeason &&
          (l.episodeNumber ?? null) === parsedFormEpisode
      ).length
    : effectiveTitleCount;

  const domainSlotLinkCount = activeDomain
    ? links.filter((l) => {
        if (l.domain.toLowerCase() !== activeDomain) return false;
        if (!isTv) return true;
        return (
          (l.seasonNumber ?? null) === parsedFormSeason &&
          (l.episodeNumber ?? null) === parsedFormEpisode
        );
      }).length
    : 0;

  const domainSlotCapReached =
    Boolean(activeDomain) && domainSlotLinkCount >= linkSettings.maxLinksPerTitle;
  const userCapReached =
    Boolean(user) && !isAdmin && userLinkCount >= linkSettings.maxLinksPerUser;

  const activeSeasonEpisodes =
    parsedFormSeason !== null
      ? tvSeasons.find((s) => s.seasonNumber === parsedFormSeason)?.episodes ?? []
      : [];

  function openAddForEpisode(
    seasonNumber: number | null,
    episodeNumber: number | null,
    episodeTitle = '',
    useCustom = false
  ) {
    setCustomEpisodeInput(useCustom);
    setFormSeason(seasonNumber ? String(seasonNumber) : '');
    setFormEpisode(episodeNumber ? String(episodeNumber) : '');
    setFormEpisodeTitle(episodeTitle);
    setFormError(null);
    setShowAddForm(true);
    setTimeout(() => {
      addFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 50);
  }

  async function handleRefreshEpisodes() {
    if (
      !item ||
      item.mediaType !== 'tv' ||
      (item.sourceApi !== 'tvmaze' && item.sourceApi !== 'tmdb') ||
      !item.externalId
    ) {
      return;
    }
    setRefreshingEpisodes(true);
    setEpisodeRefreshNote(null);
    try {
      const fresh = await fetchTvEpisodes(item.externalId, item.sourceApi, true);
      setTvSeasons(fresh);
      const totalEps = fresh.reduce((sum, s) => sum + s.episodes.length, 0);
      const sourceLabel = item.sourceApi === 'tmdb' ? 'TMDB' : 'TVMaze';
      setEpisodeRefreshNote(
        `Updated from ${sourceLabel} (${fresh.length} seasons, ${totalEps} episodes)`
      );
    } catch {
      setEpisodeRefreshNote('Could not refresh episodes right now.');
    } finally {
      setRefreshingEpisodes(false);
    }
  }

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    if (!item) return;
    setFormError(null);

    if (!notes.trim()) {
      setFormError('Please select a quality (SD, 720p, or 1080p).');
      return;
    }

    setSubmitting(true);
    const resolvedLabel = derivePlatformLabelFromUrl(url) || 'Stream Link';
    try {
      await onAddLink({
        target: item,
        url,
        linkType: 'stream',
        label: resolvedLabel,
        notes,
        seasonNumber: isTv ? parsedFormSeason : null,
        episodeNumber: isTv ? parsedFormEpisode : null,
        episodeTitle: isTv ? formEpisodeTitle.trim() : '',
      });
      if (isTv && parsedFormSeason) {
        setSelectedSeasonNumber(parsedFormSeason);
        setSelectedEpisodeKey(parsedFormEpisode ?? 'full');
      }
      setUrl('');
      setNotes('');
      setShowAddForm(false);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Unable to submit link. Please verify the URL domain and limit.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function runBusy(id: string, fn: () => Promise<void>) {
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  }

  const canDeleteTitle =
    isAdmin && item.sourceApi === 'community' && item.submittedDocId && onDeleteSubmittedTitle;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 w-full max-w-4xl max-h-[90vh] overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="sticky top-0 z-10 bg-white dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 truncate">
            <span>{isTv ? 'Television Series' : 'Feature Film'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{item.releaseYear}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {effectiveTitleCount} {effectiveTitleCount === 1 ? 'link' : 'links'} · max{' '}
              {linkSettings.maxLinksPerTitle}/domain
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close detail view"
            className="w-10 h-10 flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 lg:p-8">
          {/* Editorial 2-column split */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8 pb-8 border-b border-zinc-200 dark:border-zinc-800">
            <div className="md:col-span-4">
              <div className="aspect-[2/3] w-full bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
                <PosterImage
                  src={item.posterUrl}
                  alt={`${item.title} poster`}
                  title={item.title}
                  mediaType={item.mediaType}
                />
              </div>
            </div>

            <div className="md:col-span-8 flex flex-col justify-between gap-6">
              <div>
                <h2
                  id="detail-modal-title"
                  className="font-serif text-3xl lg:text-4xl font-semibold text-zinc-950 dark:text-zinc-50 tracking-tight leading-tight text-balance"
                >
                  {item.title}
                </h2>

                <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-600 dark:text-zinc-400">
                  <span>{item.genres.join(' · ')}</span>
                  {item.creatorOrNetwork && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{item.creatorOrNetwork}</span>
                    </>
                  )}
                  {item.runtimeMinutes && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {item.runtimeMinutes} min
                      </span>
                    </>
                  )}
                  {item.rating !== null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100 font-medium">
                        {item.rating.toFixed(1)}/10 rating
                      </span>
                    </>
                  )}
                </div>

                <p className="mt-5 text-[15px] text-zinc-700 dark:text-zinc-300 leading-relaxed max-w-prose">
                  {item.description}
                </p>

                {/* 500x100 Ad Space (Configurable via Admin Console -> Ad Slot, or mount custom 500x100 tag below) */}
                {(() => {
                  const safeAdImageUrl = isRenderableHref(modalAd.imageUrl);
                  const safeAdTargetUrl = isRenderableHref(modalAd.targetUrl);
                  const hasAdCopy = Boolean(
                    modalAd.title.trim() ||
                      modalAd.subtitle.trim() ||
                      modalAd.ctaLabel.trim()
                  );

                  if (safeAdImageUrl) {
                    const bannerInner = (
                      <div className="relative w-[500px] h-[100px] max-w-full overflow-hidden bg-zinc-950 border border-zinc-300 dark:border-zinc-800 group">
                        <img
                          src={safeAdImageUrl}
                          alt={modalAd.title || 'Sponsored advertisement'}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[9px] font-mono uppercase tracking-wider bg-zinc-950/85 text-zinc-300 border border-zinc-700/80">
                          Ad
                        </span>
                        {(modalAd.title || modalAd.ctaLabel) && (
                          <div className="absolute inset-x-0 bottom-0 px-2.5 py-1.5 flex items-center justify-between gap-2 bg-gradient-to-t from-black/70 to-transparent">
                            {modalAd.title && (
                              <span className="text-xs font-medium text-white truncate">
                                {modalAd.title}
                              </span>
                            )}
                            {modalAd.ctaLabel && (
                              <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-blue-600 text-white whitespace-nowrap">
                                {modalAd.ctaLabel}
                                {safeAdTargetUrl && (
                                  <ArrowUpRight className="w-2.5 h-2.5" aria-hidden="true" />
                                )}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );

                    return (
                      <div className="mt-5 relative w-[500px] h-[100px] max-w-full">
                        {safeAdTargetUrl ? (
                          <a
                            href={safeAdTargetUrl}
                            target="_blank"
                            rel="noopener noreferrer sponsored"
                            aria-label={
                              modalAd.title
                                ? `Sponsored: ${modalAd.title}`
                                : 'Sponsored advertisement'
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
                            aria-label="Edit 500x100 ad slot"
                            className="absolute top-1.5 right-1.5 z-10 inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-white/95 dark:bg-zinc-950/90 text-zinc-800 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700 hover:border-zinc-500 dark:hover:border-zinc-400 cursor-pointer"
                          >
                            <Settings2 className="w-2.5 h-2.5" aria-hidden="true" />
                            Edit
                          </button>
                        )}
                      </div>
                    );
                  }

                  if (hasAdCopy) {
                    const cardInner = (
                      <div className="w-[500px] h-[100px] max-w-full bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700 px-3.5 py-2.5 flex flex-col justify-between transition-colors group">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[9px] font-mono uppercase tracking-widest text-zinc-500 dark:text-zinc-400">
                            Sponsored · 500×100
                          </span>
                          {safeAdTargetUrl && (
                            <ArrowUpRight
                              className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                        <div className="flex items-end justify-between gap-3 min-w-0">
                          <div className="min-w-0">
                            {modalAd.title && (
                              <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-100 truncate">
                                {modalAd.title}
                              </p>
                            )}
                            {modalAd.subtitle && (
                              <p className="text-[11px] text-zinc-600 dark:text-zinc-400 truncate mt-0.5">
                                {modalAd.subtitle}
                              </p>
                            )}
                          </div>
                          {modalAd.ctaLabel && (
                            <span className="shrink-0 px-2.5 py-1 text-[11px] font-medium bg-blue-600 text-white group-hover:bg-blue-500 whitespace-nowrap">
                              {modalAd.ctaLabel}
                            </span>
                          )}
                        </div>
                      </div>
                    );

                    return (
                      <div className="mt-5 relative w-[500px] h-[100px] max-w-full">
                        {safeAdTargetUrl ? (
                          <a
                            href={safeAdTargetUrl}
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
                            aria-label="Edit 500x100 ad slot"
                            className="absolute top-1.5 right-1.5 z-10 inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700 hover:border-zinc-500 dark:hover:border-zinc-400 cursor-pointer"
                          >
                            <Settings2 className="w-2.5 h-2.5" aria-hidden="true" />
                            Edit
                          </button>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div className="mt-5 w-[500px] h-[100px] max-w-full border border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950/70 px-4 py-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 shrink-0 flex items-center justify-center bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
                          <Megaphone className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] font-mono uppercase tracking-widest text-zinc-500 dark:text-zinc-400">
                            Ad Space · 500×100
                          </p>
                          <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200 truncate">
                            Sponsor Banner Placement
                          </p>
                        </div>
                      </div>
                      {isAdmin && onConfigureAd && (
                        <button
                          type="button"
                          onClick={onConfigureAd}
                          className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-white transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Settings2 className="w-3 h-3" aria-hidden="true" />
                          Configure
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    if (!showAddForm && isTv && selectedSeasonNumber !== null && !formSeason) {
                      setFormSeason(String(selectedSeasonNumber));
                      if (typeof selectedEpisodeKey === 'number') {
                        setFormEpisode(String(selectedEpisodeKey));
                        setFormEpisodeTitle(activeEpisodeInfo?.name ?? '');
                      }
                    }
                    setShowAddForm((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  {showAddForm ? 'Hide Link Form' : 'Submit a Link for This Title'}
                </button>

                {canDeleteTitle && item.submittedDocId && (
                  <button
                    type="button"
                    onClick={() => onDeleteSubmittedTitle?.(item.submittedDocId!)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/60 border border-red-300 dark:border-red-800/80 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Remove Entry
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Inline Add Link Form */}
          {showAddForm && (
            <div
              ref={addFormRef}
              className="py-6 bg-zinc-50 dark:bg-zinc-950 px-5 mt-6 border border-zinc-200 dark:border-zinc-800"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
                <h3 className="font-serif text-xl font-semibold text-zinc-950 dark:text-zinc-50">
                  Submit Link for {item.title}
                </h3>
                <span className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                  {activeDomain
                    ? `${activeDomain}: ${domainSlotLinkCount} / ${linkSettings.maxLinksPerTitle}`
                    : `Max ${linkSettings.maxLinksPerTitle} per approved domain`}
                  {user && !isAdmin
                    ? ` · Your quota: ${userLinkCount} / ${linkSettings.maxLinksPerUser}`
                    : ''}
                </span>
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 mb-4">
                Approved domains: {linkSettings.allowedDomains.join(' · ')}
              </p>

              {!user ? (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-3">
                  <p className="text-sm text-zinc-700 dark:text-zinc-300">
                    Log in or create an anonymous handle to submit links to this title.
                  </p>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenAuth('login')}
                      className="px-4 py-2.5 text-sm font-medium border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 hover:border-zinc-500 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Log In
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenAuth('signup')}
                      className="px-4 py-2.5 text-sm font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-white transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Create Account
                    </button>
                  </div>
                </div>
              ) : userCapReached ? (
                <div className="p-3 text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800/80">
                  You have reached your personal submission cap ({linkSettings.maxLinksPerUser} links).
                </div>
              ) : (
                <form onSubmit={handleFormSubmit} className="space-y-4">
                  {formError && (
                    <div
                      role="alert"
                      className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-800/80"
                    >
                      {formError}
                    </div>
                  )}

                  {isTv && (
                    <div className="border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-3">
                          <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 uppercase tracking-wider font-mono">
                            Season &amp; Episode
                          </p>
                          {tvSeasons.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setCustomEpisodeInput((prev) => !prev)}
                              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline underline-offset-2 cursor-pointer"
                            >
                              {customEpisodeInput
                                ? 'Use Episode List'
                                : '+ Enter Custom Season / Episode'}
                            </button>
                          )}
                        </div>
                        <span className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                          {activeDomain
                            ? domainSlotCapReached
                              ? `${activeDomain} full (${domainSlotLinkCount}/${linkSettings.maxLinksPerTitle})`
                              : `${activeDomain}: ${domainSlotLinkCount}/${linkSettings.maxLinksPerTitle} in this slot`
                            : `${slotLinkCount} total links in this slot`}
                        </span>
                      </div>

                      {tvSeasons.length > 0 && !customEpisodeInput ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                              Season
                            </label>
                            <select
                              value={formSeason}
                              onChange={(e) => {
                                setFormSeason(e.target.value);
                                setFormEpisode('');
                                setFormEpisodeTitle('');
                              }}
                              className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                            >
                              <option value="">Series-Wide (All Seasons)</option>
                              {tvSeasons.map((s) => (
                                <option key={s.seasonNumber} value={String(s.seasonNumber)}>
                                  Season {s.seasonNumber} ({s.episodes.length} episodes)
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                              Episode
                            </label>
                            <select
                              value={formEpisode}
                              disabled={parsedFormSeason === null}
                              onChange={(e) => {
                                const val = e.target.value;
                                setFormEpisode(val);
                                const matched = activeSeasonEpisodes.find(
                                  (ep) => String(ep.number) === val
                                );
                                setFormEpisodeTitle(matched ? matched.name : '');
                              }}
                              className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 disabled:opacity-50 focus:outline-none focus:border-blue-500"
                            >
                              <option value="">
                                {parsedFormSeason !== null
                                  ? `Full Season ${parsedFormSeason}`
                                  : 'Select a season first'}
                              </option>
                              {activeSeasonEpisodes.map((ep) => (
                                <option key={ep.id} value={String(ep.number)}>
                                  E{ep.number} · {ep.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                              Season # (Optional)
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={100}
                              placeholder="Series-wide"
                              value={formSeason}
                              onChange={(e) => {
                                setFormSeason(e.target.value);
                                if (!e.target.value) {
                                  setFormEpisode('');
                                  setFormEpisodeTitle('');
                                }
                              }}
                              className="w-full px-3 py-2.5 text-sm font-mono tabular-nums bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                              Episode # (Optional)
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={2000}
                              disabled={parsedFormSeason === null}
                              placeholder={
                                parsedFormSeason !== null ? 'Full season' : 'Enter season first'
                              }
                              value={formEpisode}
                              onChange={(e) => {
                                setFormEpisode(e.target.value);
                                if (!e.target.value) setFormEpisodeTitle('');
                              }}
                              className="w-full px-3 py-2.5 text-sm font-mono tabular-nums bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 disabled:opacity-50 focus:outline-none focus:border-blue-500"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                              Episode Title (Optional)
                            </label>
                            <input
                              type="text"
                              maxLength={120}
                              disabled={parsedFormEpisode === null}
                              placeholder="e.g., Pilot"
                              value={formEpisodeTitle}
                              onChange={(e) => setFormEpisodeTitle(e.target.value)}
                              className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 disabled:opacity-50 focus:outline-none focus:border-blue-500"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                        Destination URL (Approved Domains Only)
                      </label>
                      <input
                        type="url"
                        required
                        maxLength={FIELD_LIMITS.urlMax}
                        placeholder="https://streamcash.to/..."
                        value={url}
                        onChange={(e) => setUrl(e.target.value)}
                        className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                        Quality (Required)
                      </label>
                      <select
                        required
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                      >
                        <option value="">Select quality...</option>
                        {LINK_QUALITY_OPTIONS.map((q) => (
                          <option key={q} value={q}>
                            {q}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowAddForm(false)}
                      className="px-4 py-2 text-sm text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submitting || domainSlotCapReached}
                      className="px-5 py-2.5 text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:bg-zinc-200 dark:disabled:bg-zinc-800 disabled:text-zinc-500 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                      {domainSlotCapReached
                        ? `Domain Limit Reached (${activeDomain})`
                        : submitting
                          ? 'Publishing...'
                          : 'Submit Link'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {/* Community Links Ledger (Separated by Seasons & Episodes for TV Shows) */}
          <div className="pt-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-serif text-xl font-semibold text-zinc-950 dark:text-zinc-50">
                  {isTv ? 'Seasons, Episodes & Submitted Links' : 'Community Submitted Links'}
                </h3>
                {isTv && episodeRefreshNote && (
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">{episodeRefreshNote}</p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {isTv &&
                  (item.sourceApi === 'tvmaze' || item.sourceApi === 'tmdb') &&
                  item.externalId && (
                  <button
                    type="button"
                    disabled={refreshingEpisodes}
                    onClick={handleRefreshEpisodes}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${refreshingEpisodes ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    {refreshingEpisodes ? 'Refreshing...' : 'Refresh Episodes'}
                  </button>
                )}
                {isTv && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetSeason = selectedSeasonNumber ?? 1;
                      const maxEp = seasonEpisodes.reduce(
                        (max, ep) => (ep.number > max ? ep.number : max),
                        0
                      );
                      openAddForEpisode(targetSeason, maxEp + 1, '', true);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-blue-600 dark:text-blue-400 hover:border-blue-500 hover:text-blue-500 dark:hover:text-blue-300 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    New Episode
                  </button>
                )}
                <select
                  value={hostOrderMode}
                  onChange={(e) => setHostOrderMode(e.target.value as HostOrderMode)}
                  aria-label="Host display order"
                  className="px-2.5 py-1.5 text-xs bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="policy">Order: Host Priority</option>
                  <option value="votes">Order: Most Upvoted</option>
                  <option value="newest">Order: Newest First</option>
                  <option value="az">Order: Host A–Z</option>
                </select>
                {isAdmin && onConfigureHostOrder && (
                  <button
                    type="button"
                    onClick={onConfigureHostOrder}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Reorder Hosts
                  </button>
                )}
                <span className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                  {isTv
                    ? `${sortedLinks.length} links · max ${linkSettings.maxLinksPerTitle} per domain/episode`
                    : `${effectiveTitleCount} ${effectiveTitleCount === 1 ? 'link' : 'links'} · max ${linkSettings.maxLinksPerTitle} per domain`}
                </span>
              </div>
            </div>

            {isTv ? (
              <div className="space-y-4">
                {loadingSeasons && availableSeasonNumbers.length === 0 && (
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 font-mono">
                    Loading seasons and episodes from TVMaze...
                  </p>
                )}

                {availableSeasonNumbers.length === 0 && !loadingSeasons ? (
                  <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-8 text-center">
                    <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-3">
                      No season or episode links have been submitted for this series yet.
                    </p>
                    <button
                      type="button"
                      onClick={() => openAddForEpisode(1, 1, '')}
                      className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline underline-offset-4 cursor-pointer"
                    >
                      Submit first Season 1 · Episode 1 link
                    </button>
                  </div>
                ) : (
                  <>
                    {/* Season Tabs */}
                    <div
                      className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 overflow-x-auto"
                      role="tablist"
                      aria-label="Select TV season"
                    >
                      {availableSeasonNumbers.map((sNum) => {
                        const count = sortedLinks.filter(
                          (l) => l.seasonNumber === sNum
                        ).length;
                        const active = selectedSeasonNumber === sNum;
                        return (
                          <button
                            key={sNum}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => setSelectedSeasonNumber(sNum)}
                            className={`px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              active
                                ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                            }`}
                          >
                            Season {sNum}
                            {count > 0 ? ` (${count})` : ''}
                          </button>
                        );
                      })}
                    </div>

                    {/* Episode Tabs under Selected Season */}
                    {selectedSeasonNumber !== null && (
                      <div className="border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950">
                        <div
                          className="flex items-center gap-1 p-1.5 border-b border-zinc-200 dark:border-zinc-800 overflow-x-auto bg-zinc-50 dark:bg-zinc-950"
                          role="tablist"
                          aria-label={`Select episode for Season ${selectedSeasonNumber}`}
                        >
                          {seasonEpisodes.map((ep) => {
                            const active = selectedEpisodeKey === ep.number;
                            const count = ep.links.length;
                            return (
                              <button
                                key={ep.number}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                title={ep.name}
                                onClick={() => setSelectedEpisodeKey(ep.number)}
                                className={`px-3 py-1.5 text-xs font-mono transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                  active
                                    ? 'bg-blue-600 text-white font-semibold'
                                    : count > 0
                                      ? 'bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-transparent text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-900'
                                }`}
                              >
                                E{ep.number}
                                {count > 0 ? ` (${count})` : ''}
                              </button>
                            );
                          })}

                          {fullSeasonLinks.length > 0 && (
                            <button
                              type="button"
                              role="tab"
                              aria-selected={selectedEpisodeKey === 'full'}
                              onClick={() => setSelectedEpisodeKey('full')}
                              className={`px-3 py-1.5 text-xs font-mono transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                selectedEpisodeKey === 'full'
                                  ? 'bg-blue-600 text-white font-semibold'
                                  : 'bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                              }`}
                            >
                              Full Season ({fullSeasonLinks.length})
                            </button>
                          )}

                          {seasonEpisodes.length === 0 && fullSeasonLinks.length === 0 && (
                            <span className="px-3 py-1.5 text-xs text-zinc-500">
                              No episodes listed for Season {selectedSeasonNumber} yet
                            </span>
                          )}
                        </div>

                        {/* Selected Episode Header */}
                        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 bg-zinc-50/70 dark:bg-zinc-900/40">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                              {selectedEpisodeKey === 'full' ? (
                                `Season ${selectedSeasonNumber} · Full Season Links`
                              ) : activeEpisodeInfo ? (
                                <>
                                  <span className="font-mono text-zinc-500 dark:text-zinc-400 mr-2">
                                    S{selectedSeasonNumber} · E{activeEpisodeInfo.number}
                                  </span>
                                  <span>{activeEpisodeInfo.name}</span>
                                  {activeEpisodeInfo.airdate && (
                                    <span className="text-xs font-mono text-zinc-500 ml-2">
                                      · {activeEpisodeInfo.airdate}
                                    </span>
                                  )}
                                </>
                              ) : (
                                `Season ${selectedSeasonNumber}`
                              )}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              openAddForEpisode(
                                selectedSeasonNumber,
                                typeof selectedEpisodeKey === 'number'
                                  ? selectedEpisodeKey
                                  : 1,
                                activeEpisodeInfo?.name ?? ''
                              )
                            }
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 cursor-pointer whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                            {typeof selectedEpisodeKey === 'number'
                              ? `Add Link to E${selectedEpisodeKey}`
                              : `Add Season ${selectedSeasonNumber} Link`}
                          </button>
                        </div>

                        {/* Links for Selected Episode */}
                        {activeEpisodeLinks.length === 0 ? (
                          <div className="p-8 text-center">
                            <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-3">
                              {activeEpisodeInfo
                                ? `No links submitted for S${selectedSeasonNumber} · E${activeEpisodeInfo.number} yet.`
                                : `No links submitted for Season ${selectedSeasonNumber} yet.`}
                            </p>
                            <button
                              type="button"
                              onClick={() =>
                                openAddForEpisode(
                                  selectedSeasonNumber,
                                  typeof selectedEpisodeKey === 'number'
                                    ? selectedEpisodeKey
                                    : 1,
                                  activeEpisodeInfo?.name ?? ''
                                )
                              }
                              className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline underline-offset-4 cursor-pointer"
                            >
                              Submit a link
                              {typeof selectedEpisodeKey === 'number'
                                ? ` for E${selectedEpisodeKey}`
                                : ''}
                            </button>
                          </div>
                        ) : (
                          <div className="divide-y divide-zinc-200 dark:divide-zinc-800 px-4">
                            {groupLinksByHost(
                              activeEpisodeLinks,
                              linkSettings.allowedDomains,
                              hostOrderMode,
                              voteCounts
                            )
                              .flatMap((group) => group.links)
                              .map((lnk) => {
                                const href = isRenderableHref(lnk.url);
                                const votes = voteCounts.get(lnk.id) ?? 0;
                                const voted = userVotes.has(lnk.id);
                                const isBusy = busyId === lnk.id;

                                return (
                                  <div
                                    key={lnk.id}
                                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                                  >
                                    <div className="min-w-0 flex-1 flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-600 dark:text-zinc-400">
                                      <DomainFavicon domain={lnk.domain} size="sm" />
                                      {href ? (
                                        <a
                                          href={href}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          onClick={() => onLinkClick?.(lnk.id)}
                                          onAuxClick={(e) => {
                                            if (e.button === 1) {
                                              onLinkClick?.(lnk.id);
                                            }
                                          }}
                                          className="inline-flex items-center gap-1 text-sm font-medium text-zinc-950 dark:text-zinc-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors min-w-0 shrink"
                                        >
                                          <span className="truncate">{lnk.label}</span>
                                          <ExternalLink
                                            className="w-3.5 h-3.5 shrink-0 text-zinc-400"
                                            aria-hidden="true"
                                          />
                                        </a>
                                      ) : (
                                        <span className="text-sm font-medium text-zinc-950 dark:text-zinc-100 truncate shrink">
                                          {lnk.label}
                                        </span>
                                      )}

                                          {lnk.notes && (
                                            <>
                                              <span className="text-zinc-400 dark:text-zinc-600 shrink-0" aria-hidden="true">
                                                ·
                                              </span>
                                              <span className="font-mono text-zinc-700 dark:text-zinc-300 shrink-0">
                                                {lnk.notes}
                                              </span>
                                            </>
                                          )}

                                          <span className="text-zinc-400 dark:text-zinc-600 shrink-0" aria-hidden="true">
                                            ·
                                          </span>
                                          {onSelectUserProfile ? (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                onSelectUserProfile(lnk.authorName)
                                              }
                                              title={`View @${lnk.authorName}'s profile`}
                                              className="truncate min-w-0 hover:text-blue-600 dark:hover:text-blue-400 hover:underline underline-offset-2 transition-colors cursor-pointer text-left"
                                            >
                                              Submitted by @{lnk.authorName}
                                            </button>
                                          ) : (
                                            <span className="truncate min-w-0">
                                              Submitted by @{lnk.authorName}
                                            </span>
                                          )}

                                          <span className="text-zinc-400 dark:text-zinc-600 shrink-0" aria-hidden="true">
                                            ·
                                          </span>
                                          {lnk.verificationStatus === 'verified' ? (
                                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium shrink-0 whitespace-nowrap">
                                              <CheckCircle2
                                                className="w-3.5 h-3.5"
                                                aria-hidden="true"
                                              />
                                              Verified
                                              {lnk.verifiedByName
                                                ? ` by @${lnk.verifiedByName}`
                                                : ''}
                                            </span>
                                          ) : lnk.verificationStatus === 'rejected' ? (
                                            <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 font-medium shrink-0 whitespace-nowrap">
                                              <XCircle
                                                className="w-3.5 h-3.5"
                                                aria-hidden="true"
                                              />
                                              Rejected
                                            </span>
                                          ) : (
                                            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 shrink-0 whitespace-nowrap">
                                              <Clock
                                                className="w-3.5 h-3.5"
                                                aria-hidden="true"
                                              />
                                              Pending
                                            </span>
                                          )}
                                        </div>

                                        <div className="flex items-center gap-2 shrink-0">
                                          {isModerator &&
                                            lnk.verificationStatus !== 'verified' && (
                                              <button
                                                type="button"
                                                disabled={isBusy}
                                                onClick={() =>
                                                  runBusy(lnk.id, () =>
                                                    onModerateLink(lnk.id, 'verified')
                                                  )
                                                }
                                                className="px-2.5 py-2 text-xs font-medium bg-emerald-700 text-white hover:bg-emerald-600 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                                              >
                                                Verify
                                              </button>
                                            )}

                                          {isModerator &&
                                            lnk.verificationStatus === 'pending' && (
                                              <button
                                                type="button"
                                                disabled={isBusy}
                                                onClick={() =>
                                                  runBusy(lnk.id, () =>
                                                    onModerateLink(lnk.id, 'rejected')
                                                  )
                                                }
                                                className="px-2.5 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-red-500 hover:text-red-600 dark:hover:text-red-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                                              >
                                                Reject
                                              </button>
                                            )}

                                          <span
                                            title={`${Number(lnk.clickCount || 0).toLocaleString()} link click${
                                              Number(lnk.clickCount || 0) === 1 ? '' : 's'
                                            }`}
                                            aria-label={`${Number(
                                              lnk.clickCount || 0
                                            ).toLocaleString()} clicks`}
                                            className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-mono tabular-nums border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-400"
                                          >
                                            <MousePointerClick
                                              className="w-3.5 h-3.5"
                                              aria-hidden="true"
                                            />
                                            {Number(lnk.clickCount || 0).toLocaleString()}
                                          </span>

                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() =>
                                              runBusy(lnk.id, () => onToggleVote(lnk.id))
                                            }
                                            aria-label={
                                              voted
                                                ? `Remove upvote (${votes})`
                                                : `Upvote link (${votes})`
                                            }
                                            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-mono tabular-nums border transition-colors cursor-pointer ${
                                              voted
                                                ? 'bg-blue-600 text-white border-blue-600'
                                                : 'bg-zinc-50 dark:bg-zinc-950 text-zinc-700 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700 hover:border-zinc-500 dark:hover:border-zinc-400'
                                            }`}
                                          >
                                            <ChevronUp
                                              className="w-3.5 h-3.5"
                                              aria-hidden="true"
                                            />
                                            {votes}
                                          </button>

                                          <button
                                            type="button"
                                            onClick={() => onReportLink(lnk)}
                                            aria-label={`Report ${lnk.label}`}
                                            title="Report link"
                                            className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:text-amber-700 dark:hover:text-amber-300 hover:border-amber-500 dark:hover:border-amber-600/80 transition-colors cursor-pointer whitespace-nowrap"
                                          >
                                            <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                                            Report
                                          </button>

                                          {isAdmin && (
                                            <button
                                              type="button"
                                              disabled={isBusy}
                                              onClick={() =>
                                                runBusy(lnk.id, () => onDeleteLink(lnk))
                                              }
                                              aria-label="Delete link (Admin)"
                                              className="w-9 h-9 flex items-center justify-center border border-zinc-300 dark:border-zinc-700 text-zinc-500 dark:text-zinc-400 hover:text-red-700 dark:hover:text-red-300 hover:border-red-500 dark:hover:border-red-700 hover:bg-red-50 dark:hover:bg-red-950/60 transition-colors cursor-pointer"
                                            >
                                              <Trash2 className="w-4 h-4" />
                                            </button>
                                          )}
                                        </div>
                                  </div>
                                );
                              })}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            ) : sortedLinks.length === 0 ? (
              <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-8 text-center">
                <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-3">
                  No community links have been submitted for this title yet.
                </p>
                <button
                  type="button"
                  onClick={() => setShowAddForm(true)}
                  className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline underline-offset-4 cursor-pointer"
                >
                  Be the first to submit a link
                </button>
              </div>
            ) : (
              <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50 divide-y divide-zinc-200 dark:divide-zinc-800 px-4">
                {groupLinksByHost(
                  sortedLinks,
                  linkSettings.allowedDomains,
                  hostOrderMode,
                  voteCounts
                )
                  .flatMap((group) => group.links)
                  .map((lnk) => {
                    const href = isRenderableHref(lnk.url);
                    const votes = voteCounts.get(lnk.id) ?? 0;
                    const voted = userVotes.has(lnk.id);
                    const isBusy = busyId === lnk.id;

                    return (
                      <div
                        key={lnk.id}
                        className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1 flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-600 dark:text-zinc-400">
                          <DomainFavicon domain={lnk.domain} size="sm" />
                          {href ? (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => onLinkClick?.(lnk.id)}
                              onAuxClick={(e) => {
                                if (e.button === 1) {
                                  onLinkClick?.(lnk.id);
                                }
                              }}
                              className="inline-flex items-center gap-1 text-sm font-medium text-zinc-950 dark:text-zinc-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors min-w-0 shrink"
                            >
                              <span className="truncate">{lnk.label}</span>
                              <ExternalLink
                                className="w-3.5 h-3.5 shrink-0 text-zinc-400"
                                aria-hidden="true"
                              />
                            </a>
                          ) : (
                            <span className="text-sm font-medium text-zinc-950 dark:text-zinc-100 truncate shrink">
                              {lnk.label}
                            </span>
                          )}

                              {lnk.notes && (
                                <>
                                  <span className="text-zinc-400 dark:text-zinc-600 shrink-0" aria-hidden="true">
                                    ·
                                  </span>
                                  <span className="font-mono text-zinc-700 dark:text-zinc-300 shrink-0">
                                    {lnk.notes}
                                  </span>
                                </>
                              )}

                              <span className="text-zinc-400 dark:text-zinc-600 shrink-0" aria-hidden="true">
                                ·
                              </span>
                              {onSelectUserProfile ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSelectUserProfile(lnk.authorName)
                                  }
                                  title={`View @${lnk.authorName}'s profile`}
                                  className="truncate min-w-0 hover:text-blue-600 dark:hover:text-blue-400 hover:underline underline-offset-2 transition-colors cursor-pointer text-left"
                                >
                                  Submitted by @{lnk.authorName}
                                </button>
                              ) : (
                                <span className="truncate min-w-0">
                                  Submitted by @{lnk.authorName}
                                </span>
                              )}

                              <span className="text-zinc-400 dark:text-zinc-600 shrink-0" aria-hidden="true">
                                ·
                              </span>
                              {lnk.verificationStatus === 'verified' ? (
                                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium shrink-0 whitespace-nowrap">
                                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  Verified{lnk.verifiedByName ? ` by @${lnk.verifiedByName}` : ''}
                                </span>
                              ) : lnk.verificationStatus === 'rejected' ? (
                                <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 font-medium shrink-0 whitespace-nowrap">
                                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                  Rejected
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 shrink-0 whitespace-nowrap">
                                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                                  Pending
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {isModerator && lnk.verificationStatus !== 'verified' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    runBusy(lnk.id, () => onModerateLink(lnk.id, 'verified'))
                                  }
                                  className="px-2.5 py-2 text-xs font-medium bg-emerald-700 text-white hover:bg-emerald-600 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  Verify
                                </button>
                              )}

                              {isModerator && lnk.verificationStatus === 'pending' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    runBusy(lnk.id, () => onModerateLink(lnk.id, 'rejected'))
                                  }
                                  className="px-2.5 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-red-500 hover:text-red-600 dark:hover:text-red-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  Reject
                                </button>
                              )}

                              <span
                                title={`${Number(lnk.clickCount || 0).toLocaleString()} link click${
                                  Number(lnk.clickCount || 0) === 1 ? '' : 's'
                                }`}
                                aria-label={`${Number(
                                  lnk.clickCount || 0
                                ).toLocaleString()} clicks`}
                                className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-mono tabular-nums border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-zinc-600 dark:text-zinc-400"
                              >
                                <MousePointerClick
                                  className="w-3.5 h-3.5"
                                  aria-hidden="true"
                                />
                                {Number(lnk.clickCount || 0).toLocaleString()}
                              </span>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => runBusy(lnk.id, () => onToggleVote(lnk.id))}
                                aria-label={
                                  voted
                                    ? `Remove upvote (${votes})`
                                    : `Upvote link (${votes})`
                                }
                                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-mono tabular-nums border transition-colors cursor-pointer ${
                                  voted
                                    ? 'bg-blue-600 text-white border-blue-600'
                                    : 'bg-white dark:bg-zinc-950 text-zinc-700 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700 hover:border-zinc-500 dark:hover:border-zinc-400'
                                }`}
                              >
                                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                                {votes}
                              </button>

                              <button
                                type="button"
                                onClick={() => onReportLink(lnk)}
                                aria-label={`Report ${lnk.label}`}
                                title="Report link"
                                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:text-amber-700 dark:hover:text-amber-300 hover:border-amber-500 dark:hover:border-amber-600/80 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                                Report
                              </button>

                              {isAdmin && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => runBusy(lnk.id, () => onDeleteLink(lnk))}
                                  aria-label="Delete link (Admin)"
                                  className="w-9 h-9 flex items-center justify-center border border-zinc-300 dark:border-zinc-700 text-zinc-500 dark:text-zinc-400 hover:text-red-700 dark:hover:text-red-300 hover:border-red-500 dark:hover:border-red-700 hover:bg-red-50 dark:hover:bg-red-950/60 transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
