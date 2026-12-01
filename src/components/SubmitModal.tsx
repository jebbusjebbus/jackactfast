import { useEffect, useState, type FormEvent } from 'react';
import { Check, Pencil, Search, X } from 'lucide-react';
import type {
  AuthUser,
  CatalogItem,
  LinkCategory,
  LinkSettingsRecord,
  MediaLinkRecord,
  MediaType,
  MemberRole,
  TvSeasonGroup,
} from '../types/media';
import {
  derivePlatformLabelFromUrl,
  extractDomainFromUrl,
  FIELD_LIMITS,
  LINK_QUALITY_OPTIONS,
} from '../lib/validation';
import {
  fetchTmdbTitleDetails,
  fetchTvEpisodes,
  searchTitleDatabase,
} from '../lib/communityStore';
import { PosterImage } from './PosterImage';

interface SubmitModalProps {
  isOpen: boolean;
  initialMode?: 'existing' | 'new';
  user: AuthUser | null;
  role: MemberRole;
  catalogItems: CatalogItem[];
  mediaLinks?: MediaLinkRecord[];
  preselectedTarget: CatalogItem | null;
  initialLinkType?: LinkCategory;
  linkSettings: LinkSettingsRecord;
  titleCounters: Map<string, number>;
  linksCountByMediaKey: Map<string, number>;
  userLinkCount: number;
  onClose: () => void;
  onOpenAuth: (mode?: 'login' | 'signup') => void;
  onSubmitLinkToExisting: (input: {
    target: CatalogItem;
    url: string;
    linkType: LinkCategory;
    label: string;
    notes: string;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
    episodeTitle?: string;
  }) => Promise<void>;
  onSubmitNewTitle: (input: {
    title: string;
    mediaType: MediaType;
    releaseYear: number;
    genre: string;
    creatorOrNetwork: string;
    description: string;
    posterUrl: string;
    sourceApi?: 'community' | 'itunes' | 'tvmaze' | 'tmdb';
    externalId?: string;
    url?: string;
    linkType?: LinkCategory;
    label?: string;
    notes?: string;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
    episodeTitle?: string;
  }) => Promise<void>;
}

export function SubmitModal({
  isOpen,
  initialMode = 'existing',
  user,
  role,
  catalogItems,
  mediaLinks = [],
  preselectedTarget,
  initialLinkType = 'stream',
  linkSettings,
  titleCounters,
  linksCountByMediaKey,
  userLinkCount,
  onClose,
  onOpenAuth,
  onSubmitLinkToExisting,
  onSubmitNewTitle,
}: SubmitModalProps) {
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [targetQuery, setTargetQuery] = useState('');
  const [apiResults, setApiResults] = useState<CatalogItem[]>([]);
  const [searchingApi, setSearchingApi] = useState(false);
  const [selectedTarget, setSelectedTarget] = useState<CatalogItem | null>(
    preselectedTarget
  );

  // TV season & episode fields
  const [tvSeasons, setTvSeasons] = useState<TvSeasonGroup[]>([]);
  const [loadingSeasons, setLoadingSeasons] = useState(false);
  const [customTvInput, setCustomTvInput] = useState(false);
  const [seasonInput, setSeasonInput] = useState('');
  const [episodeInput, setEpisodeInput] = useState('');
  const [episodeTitleInput, setEpisodeTitleInput] = useState('');

  // Link fields
  const [url, setUrl] = useState('');
  const [linkType, setLinkType] = useState<LinkCategory>(initialLinkType);
  const [notes, setNotes] = useState('');

  // TMDB / Title Auto-fill search state for "Add New Movie / TV Show"
  const [tmdbQuery, setTmdbQuery] = useState('');
  const [tmdbTypeFilter, setTmdbTypeFilter] = useState<'all' | 'movie' | 'tv'>('all');
  const [tmdbResults, setTmdbResults] = useState<CatalogItem[]>([]);
  const [tmdbSearching, setTmdbSearching] = useState(false);
  const [tmdbConfigured, setTmdbConfigured] = useState<boolean | null>(null);
  const [selectedNewMatch, setSelectedNewMatch] = useState<CatalogItem | null>(null);
  const [loadingMatchDetails, setLoadingMatchDetails] = useState(false);
  const [manualEntryMode, setManualEntryMode] = useState(false);

  // New title fields
  const [newTitle, setNewTitle] = useState('');
  const [newMediaType, setNewMediaType] = useState<MediaType>('movie');
  const [newYear, setNewYear] = useState<string>('2025');
  const [newGenre, setNewGenre] = useState('Drama');
  const [newCreator, setNewCreator] = useState('');
  const [newPosterUrl, setNewPosterUrl] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newSourceApi, setNewSourceApi] = useState<
    'community' | 'itunes' | 'tvmaze' | 'tmdb'
  >('community');
  const [newExternalId, setNewExternalId] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedTarget(preselectedTarget);
      setLinkType(initialLinkType);
      setCustomTvInput(false);
      setSeasonInput('');
      setEpisodeInput('');
      setEpisodeTitleInput('');
      if (preselectedTarget) {
        setMode('existing');
      } else {
        setMode(initialMode);
      }
      setError(null);
    }
  }, [isOpen, preselectedTarget, initialLinkType, initialMode]);

  // Fetch seasons & episodes when a TVMaze or TMDB show is selected
  useEffect(() => {
    const activeShow =
      mode === 'existing'
        ? selectedTarget
        : selectedNewMatch;

    if (
      !isOpen ||
      !activeShow ||
      activeShow.mediaType !== 'tv' ||
      (activeShow.sourceApi !== 'tvmaze' && activeShow.sourceApi !== 'tmdb') ||
      !activeShow.externalId
    ) {
      setTvSeasons([]);
      setLoadingSeasons(false);
      return;
    }

    let cancelled = false;
    setLoadingSeasons(true);
    fetchTvEpisodes(activeShow.externalId, activeShow.sourceApi)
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
  }, [isOpen, mode, selectedTarget, selectedNewMatch]);

  // Live search for "Link Existing Title"
  useEffect(() => {
    const trimmed = targetQuery.trim();
    if (!isOpen || mode !== 'existing' || trimmed.length < 2) {
      setApiResults([]);
      return;
    }

    const timer = setTimeout(async () => {
      setSearchingApi(true);
      try {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(trimmed)}&type=all`
        );
        if (res.ok) {
          const data = (await res.json()) as { items?: CatalogItem[] };
          setApiResults(Array.isArray(data.items) ? data.items.slice(0, 10) : []);
        }
      } catch {
        // Retain local matches if network call fails
      } finally {
        setSearchingApi(false);
      }
    }, 320);

    return () => clearTimeout(timer);
  }, [targetQuery, isOpen, mode]);

  // Live TMDB / fallback search for "Add New Movie / TV Show"
  useEffect(() => {
    const trimmed = tmdbQuery.trim();
    if (!isOpen || mode !== 'new' || trimmed.length < 2) {
      setTmdbResults([]);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setTmdbSearching(true);
      try {
        const res = await searchTitleDatabase(trimmed, tmdbTypeFilter);
        if (!cancelled) {
          setTmdbResults(Array.isArray(res.items) ? res.items : []);
          setTmdbConfigured(res.tmdbConfigured);
        }
      } catch {
        if (!cancelled) {
          setTmdbResults([]);
        }
      } finally {
        if (!cancelled) {
          setTmdbSearching(false);
        }
      }
    }, 320);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tmdbQuery, tmdbTypeFilter, isOpen, mode]);

  if (!isOpen) return null;

  async function handleSelectNewMatch(candidate: CatalogItem) {
    setError(null);
    setSelectedNewMatch(candidate);
    setManualEntryMode(false);
    setSeasonInput('');
    setEpisodeInput('');
    setEpisodeTitleInput('');

    setNewTitle(candidate.title);
    setNewMediaType(candidate.mediaType);
    setNewYear(String(candidate.releaseYear || 2024));
    setNewGenre(candidate.genre || (candidate.mediaType === 'tv' ? 'Drama' : 'Feature Film'));
    setNewCreator(candidate.creatorOrNetwork || '');
    setNewPosterUrl(candidate.posterUrl || '');
    setNewDescription(candidate.description || '');
    setNewSourceApi(candidate.sourceApi);
    setNewExternalId(candidate.externalId);

    if (candidate.sourceApi === 'tmdb' && candidate.externalId) {
      setLoadingMatchDetails(true);
      try {
        const detailed = await fetchTmdbTitleDetails(
          candidate.mediaType,
          candidate.externalId
        );
        if (detailed) {
          setSelectedNewMatch(detailed);
          setNewTitle(detailed.title || candidate.title);
          setNewYear(String(detailed.releaseYear || candidate.releaseYear));
          setNewGenre(detailed.genre || candidate.genre);
          setNewCreator(detailed.creatorOrNetwork || '');
          setNewPosterUrl(detailed.posterUrl || candidate.posterUrl || '');
          setNewDescription(detailed.description || candidate.description || '');
        }
      } catch {
        // Keep initial search metadata if detail fetch fails
      } finally {
        setLoadingMatchDetails(false);
      }
    }
  }

  function clearSelectedNewMatch() {
    setSelectedNewMatch(null);
    setNewTitle('');
    setNewCreator('');
    setNewPosterUrl('');
    setNewDescription('');
    setNewSourceApi('community');
    setNewExternalId('');
    setSeasonInput('');
    setEpisodeInput('');
    setEpisodeTitleInput('');
  }

  const parsedSeason =
    seasonInput.trim() !== '' && Number.isInteger(Number(seasonInput))
      ? Number(seasonInput)
      : null;
  const parsedEpisode =
    parsedSeason !== null &&
    episodeInput.trim() !== '' &&
    Number.isInteger(Number(episodeInput))
      ? Number(episodeInput)
      : null;

  const activeMediaType: MediaType | null =
    mode === 'existing' ? selectedTarget?.mediaType ?? null : newMediaType;

  const getTitleCount = (mediaKey: string) =>
    Math.max(
      titleCounters.get(mediaKey) ?? 0,
      linksCountByMediaKey.get(mediaKey) ?? 0
    );

  const selectedTitleCount = selectedTarget
    ? getTitleCount(selectedTarget.mediaKey)
    : 0;

  const activeDomain = extractDomainFromUrl(url);

  const selectedSlotCount = (() => {
    if (!selectedTarget) return 0;
    if (selectedTarget.mediaType !== 'tv') return selectedTitleCount;
    return mediaLinks.filter(
      (l) =>
        l.mediaKey === selectedTarget.mediaKey &&
        (l.seasonNumber ?? null) === parsedSeason &&
        (l.episodeNumber ?? null) === parsedEpisode
    ).length;
  })();

  const selectedDomainSlotCount = (() => {
    if (!selectedTarget || !activeDomain) return 0;
    return mediaLinks.filter((l) => {
      if (l.mediaKey !== selectedTarget.mediaKey) return false;
      if (l.domain.toLowerCase() !== activeDomain) return false;
      if (selectedTarget.mediaType !== 'tv') return true;
      return (
        (l.seasonNumber ?? null) === parsedSeason &&
        (l.episodeNumber ?? null) === parsedEpisode
      );
    }).length;
  })();

  const selectedDomainFull =
    mode === 'existing' &&
    Boolean(selectedTarget) &&
    Boolean(activeDomain) &&
    selectedDomainSlotCount >= linkSettings.maxLinksPerTitle;

  const userCapReached =
    Boolean(user) && role !== 'admin' && userLinkCount >= linkSettings.maxLinksPerUser;

  const localMatches = targetQuery.trim()
    ? catalogItems
        .filter((c) =>
          c.title.toLowerCase().includes(targetQuery.trim().toLowerCase())
        )
        .slice(0, 8)
    : catalogItems.slice(0, 8);

  const pickerList = apiResults.length > 0 ? apiResults : localMatches;

  const activeSeasonEpisodes =
    parsedSeason !== null
      ? tvSeasons.find((s) => s.seasonNumber === parsedSeason)?.episodes ?? []
      : [];

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const hasLinkUrl = url.trim().length > 0;
    if (mode === 'new' && !newTitle.trim()) {
      setError(
        'Search and select a movie or TV show from the database, or switch to manual entry.'
      );
      return;
    }
    if ((mode === 'existing' || hasLinkUrl) && !notes.trim()) {
      setError('Please select a quality (SD, 720p, or 1080p).');
      return;
    }

    setSubmitting(true);

    const tvPayload =
      activeMediaType === 'tv' && (mode === 'existing' || hasLinkUrl)
        ? {
            seasonNumber: parsedSeason,
            episodeNumber: parsedEpisode,
            episodeTitle: episodeTitleInput.trim(),
          }
        : {
            seasonNumber: null,
            episodeNumber: null,
            episodeTitle: '',
          };

    const resolvedLabel = hasLinkUrl
      ? derivePlatformLabelFromUrl(url) || 'Stream Link'
      : '';

    try {
      if (mode === 'existing') {
        if (!selectedTarget) {
          throw new Error('Please select a movie or TV show from the list.');
        }
        await onSubmitLinkToExisting({
          target: selectedTarget,
          url,
          linkType,
          label: resolvedLabel,
          notes,
          ...tvPayload,
        });
      } else {
        await onSubmitNewTitle({
          title: newTitle.trim(),
          mediaType: newMediaType,
          releaseYear: Number(newYear),
          genre: newGenre.trim() || (newMediaType === 'tv' ? 'Drama' : 'Feature Film'),
          creatorOrNetwork: newCreator.trim(),
          description: newDescription.trim(),
          posterUrl: newPosterUrl.trim(),
          sourceApi: newSourceApi,
          externalId: newExternalId,
          ...(hasLinkUrl
            ? {
                url: url.trim(),
                linkType,
                label: resolvedLabel,
                notes,
                ...tvPayload,
              }
            : {}),
        });
      }

      setUrl('');
      setNotes('');
      setSeasonInput('');
      setEpisodeInput('');
      setEpisodeTitleInput('');
      setTmdbQuery('');
      setTmdbResults([]);
      setSelectedNewMatch(null);
      setManualEntryMode(false);
      setNewTitle('');
      setNewCreator('');
      setNewPosterUrl('');
      setNewDescription('');
      setNewSourceApi('community');
      setNewExternalId('');
      setTargetQuery('');
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save submission.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="submit-modal-heading"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 bg-white dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 px-6 py-4 flex items-center justify-between gap-4">
          <div>
            <h2
              id="submit-modal-heading"
              className="font-serif text-xl font-semibold text-zinc-950 dark:text-zinc-50"
            >
              Submit a Movie or TV Link
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close submission modal"
            className="w-10 h-10 flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6">
          {/* Segmented Mode Switcher */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('existing');
                setError(null);
              }}
              className={`py-2 px-3 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'existing'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
              }`}
            >
              Link Existing Title
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('new');
                setError(null);
              }}
              className={`py-2 px-3 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'new'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
              }`}
            >
              Add New Movie / TV Show
            </button>
          </div>

          {/* Policy Summary Strip */}
          <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-3.5 mb-5 text-xs text-zinc-600 dark:text-zinc-400 space-y-1">
            <p>
              <span className="font-semibold text-zinc-900 dark:text-zinc-200">Max capacity:</span>{' '}
              <span className="font-mono tabular-nums text-zinc-950 dark:text-zinc-100">
                {linkSettings.maxLinksPerTitle}
              </span>{' '}
              links per approved domain
              {user && role !== 'admin' && (
                <>
                  {' · '}Your submissions:{' '}
                  <span className="font-mono tabular-nums text-zinc-950 dark:text-zinc-100">
                    {userLinkCount} / {linkSettings.maxLinksPerUser}
                  </span>
                </>
              )}
            </p>
            <p className="leading-relaxed">
              <span className="font-semibold text-zinc-900 dark:text-zinc-200">Approved domains:</span>{' '}
              {linkSettings.allowedDomains.join(' · ')}
            </p>
          </div>

          {!user ? (
            <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-6 text-center">
              <h3 className="font-serif text-lg font-semibold text-zinc-950 dark:text-zinc-50 mb-2">
                Log in or create an anonymous handle
              </h3>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-md mx-auto mb-5">
                Pick any handle and password to submit and track your links. No email, phone number, or external account is required.
              </p>
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => onOpenAuth('login')}
                  className="px-5 py-2.5 text-sm font-medium border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 hover:border-zinc-500 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Log In
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('signup')}
                  className="px-5 py-2.5 text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Create Account
                </button>
              </div>
            </div>
          ) : userCapReached ? (
            <div className="border border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/60 p-6 text-center text-sm text-amber-800 dark:text-amber-200">
              You have reached your maximum allowance of{' '}
              <span className="font-mono font-semibold">
                {linkSettings.maxLinksPerUser}
              </span>{' '}
              submitted links. No additional links can be submitted under this account.
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {error && (
                <div
                  role="alert"
                  className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-800/80"
                >
                  {error}
                </div>
              )}

              {mode === 'existing' ? (
                <div className="space-y-3">
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Search &amp; Select a Movie or TV Show (Live API + Archive)
                  </label>
                  <div className="relative">
                    <Search
                      className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={targetQuery}
                      onChange={(e) => setTargetQuery(e.target.value)}
                      placeholder="Type a movie or TV show title (e.g., Severance, Dune)..."
                      className="w-full pl-9 pr-4 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  {selectedTarget && (
                    <div
                      className={`flex items-center justify-between gap-3 p-3 border ${
                        selectedDomainFull
                          ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800/80'
                          : 'bg-blue-50 dark:bg-blue-950/40 border-blue-300 dark:border-blue-800/80'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-12 shrink-0 overflow-hidden bg-zinc-200 dark:bg-zinc-800">
                          <PosterImage
                            src={selectedTarget.posterUrl}
                            alt={selectedTarget.title}
                            title={selectedTarget.title}
                            mediaType={selectedTarget.mediaType}
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-100 truncate">
                            {selectedTarget.title}
                          </p>
                          <p className="text-xs text-zinc-600 dark:text-zinc-400">
                            {selectedTarget.mediaType === 'movie' ? 'Movie' : 'TV Show'} ·{' '}
                            <span className="font-mono tabular-nums">
                              {selectedTarget.releaseYear}
                            </span>{' '}
                            ·{' '}
                            <span className="font-mono tabular-nums">
                              {activeDomain
                                ? `${activeDomain}: ${selectedDomainSlotCount}/${linkSettings.maxLinksPerTitle}`
                                : selectedTarget.mediaType === 'tv'
                                  ? `${selectedSlotCount} slot links (${selectedTitleCount} total)`
                                  : `${selectedTitleCount} total links`}
                            </span>
                          </p>
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-medium shrink-0 ${
                          selectedDomainFull
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-blue-600 dark:text-blue-400'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        {selectedDomainFull ? 'Domain Limit' : 'Selected'}
                      </span>
                    </div>
                  )}

                  <div className="border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200 dark:divide-zinc-800 max-h-48 overflow-y-auto bg-zinc-50 dark:bg-zinc-950">
                    {searchingApi && (
                      <p className="p-3 text-xs text-zinc-600 dark:text-zinc-400">
                        Searching movie &amp; television APIs...
                      </p>
                    )}
                    {!searchingApi && pickerList.length === 0 && (
                      <p className="p-3 text-xs text-zinc-600 dark:text-zinc-400">
                        No matches found. Switch to &ldquo;Add New Movie / TV Show&rdquo; above to search TMDB or add it.
                      </p>
                    )}
                    {pickerList.map((candidate) => {
                      const active = selectedTarget?.mediaKey === candidate.mediaKey;
                      const cnt = getTitleCount(candidate.mediaKey);

                      return (
                        <button
                          key={candidate.mediaKey}
                          type="button"
                          onClick={() => {
                            setSelectedTarget(candidate);
                            setSeasonInput('');
                            setEpisodeInput('');
                            setEpisodeTitleInput('');
                          }}
                          className={`w-full text-left px-3 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            active
                              ? 'bg-zinc-200/80 dark:bg-zinc-800'
                              : 'hover:bg-zinc-100 dark:hover:bg-zinc-900'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-zinc-950 dark:text-zinc-100 truncate">
                              {candidate.title}
                            </p>
                            <p className="text-xs text-zinc-600 dark:text-zinc-400">
                              {candidate.mediaType === 'movie' ? 'Movie' : 'TV Show'} ·{' '}
                              <span className="font-mono tabular-nums">
                                {candidate.releaseYear}
                              </span>{' '}
                              ·{' '}
                              <span className="font-mono tabular-nums">
                                {cnt} {cnt === 1 ? 'link' : 'links'}
                              </span>
                            </p>
                          </div>
                          <span className="text-xs font-medium shrink-0 text-blue-600 dark:text-blue-400">
                            {active ? 'Selected' : 'Select'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="space-y-4 pb-2 border-b border-zinc-200 dark:border-zinc-800">
                  {/* TMDB Search-to-Autofill */}
                  {!selectedNewMatch && !manualEntryMode ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="block text-xs font-medium text-zinc-800 dark:text-zinc-200">
                          Search TMDB (themoviedb.org) to Auto-Fill Title Info
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setManualEntryMode(true);
                            setNewSourceApi('community');
                            setNewExternalId('');
                          }}
                          className="text-xs text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline underline-offset-2 cursor-pointer"
                        >
                          Enter manually instead
                        </button>
                      </div>

                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <Search
                            className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2"
                            aria-hidden="true"
                          />
                          <input
                            type="text"
                            value={tmdbQuery}
                            onChange={(e) => setTmdbQuery(e.target.value)}
                            placeholder="Search any movie or TV show (e.g., Interstellar, Breaking Bad)..."
                            className="w-full pl-9 pr-4 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                          />
                        </div>
                        <select
                          value={tmdbTypeFilter}
                          onChange={(e) =>
                            setTmdbTypeFilter(
                              e.target.value as 'all' | 'movie' | 'tv'
                            )
                          }
                          aria-label="Filter title search by type"
                          className="px-3 py-2.5 text-xs bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                        >
                          <option value="all">Movies &amp; TV</option>
                          <option value="movie">Movies Only</option>
                          <option value="tv">TV Shows Only</option>
                        </select>
                      </div>

                      {tmdbConfigured === false && (
                        <p className="text-[11px] text-zinc-500">
                          Tip: Add <span className="font-mono text-zinc-700 dark:text-zinc-300">TMDB_API_KEY</span> to your <span className="font-mono text-zinc-700 dark:text-zinc-300">.env</span> to search themoviedb.org live (currently searching synced local TMDB &amp; TVMaze catalogs).
                        </p>
                      )}

                      {tmdbQuery.trim().length >= 2 && (
                        <div className="border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200 dark:divide-zinc-800 max-h-60 overflow-y-auto bg-zinc-50 dark:bg-zinc-950">
                          {tmdbSearching ? (
                            <p className="p-3 text-xs text-zinc-600 dark:text-zinc-400">
                              Searching movie &amp; television database...
                            </p>
                          ) : tmdbResults.length === 0 ? (
                            <div className="p-4 text-center space-y-2">
                              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                                No matching titles found for &ldquo;{tmdbQuery.trim()}&rdquo;.
                              </p>
                              <button
                                type="button"
                                onClick={() => {
                                  setNewTitle(tmdbQuery.trim());
                                  setManualEntryMode(true);
                                }}
                                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline underline-offset-2 cursor-pointer"
                              >
                                Add &ldquo;{tmdbQuery.trim()}&rdquo; manually
                              </button>
                            </div>
                          ) : (
                            tmdbResults.map((candidate) => (
                              <button
                                key={candidate.mediaKey}
                                type="button"
                                onClick={() => handleSelectNewMatch(candidate)}
                                className="w-full text-left px-3 py-2.5 flex items-center justify-between gap-3 hover:bg-zinc-100 dark:hover:bg-zinc-900 transition-colors cursor-pointer"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className="w-9 h-12 shrink-0 overflow-hidden bg-zinc-200 dark:bg-zinc-800">
                                    <PosterImage
                                      src={candidate.posterUrl}
                                      alt={candidate.title}
                                      title={candidate.title}
                                      mediaType={candidate.mediaType}
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-sm font-medium text-zinc-950 dark:text-zinc-100 truncate">
                                      {candidate.title}
                                    </p>
                                    <p className="text-xs text-zinc-600 dark:text-zinc-400 truncate">
                                      {candidate.mediaType === 'movie'
                                        ? 'Movie'
                                        : 'TV Show'}{' '}
                                      ·{' '}
                                      <span className="font-mono tabular-nums">
                                        {candidate.releaseYear}
                                      </span>{' '}
                                      · {candidate.genre}
                                    </p>
                                  </div>
                                </div>
                                <span className="text-xs font-medium text-blue-600 dark:text-blue-400 shrink-0">
                                  Select
                                </span>
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  ) : selectedNewMatch ? (
                    <div className="border border-blue-300 dark:border-blue-800/80 bg-blue-50 dark:bg-blue-950/30 p-3.5 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-12 h-18 shrink-0 overflow-hidden bg-zinc-200 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700">
                            <PosterImage
                              src={newPosterUrl}
                              alt={newTitle}
                              title={newTitle}
                              mediaType={newMediaType}
                            />
                          </div>
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 truncate">
                                {newTitle}
                              </p>
                              <span className="text-[11px] font-mono text-zinc-600 dark:text-zinc-300">
                                ({newYear})
                              </span>
                            </div>
                            <p className="text-xs text-zinc-600 dark:text-zinc-400">
                              {newMediaType === 'movie' ? 'Movie' : 'TV Show'} ·{' '}
                              {newGenre}
                              {newCreator ? ` · ${newCreator}` : ''}
                            </p>
                            {loadingMatchDetails ? (
                              <p className="text-[11px] text-zinc-600 dark:text-zinc-400 font-mono">
                                Loading full title metadata...
                              </p>
                            ) : (
                              newDescription && (
                                <p className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2 leading-relaxed">
                                  {newDescription}
                                </p>
                              )
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setManualEntryMode((prev) => !prev)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-transparent text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" aria-hidden="true" />
                            {manualEntryMode ? 'Hide Edit' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            onClick={clearSelectedNewMatch}
                            className="px-2 py-1 text-xs border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-transparent text-zinc-700 dark:text-zinc-300 hover:border-red-500 hover:text-red-600 dark:hover:text-red-300 cursor-pointer"
                          >
                            Change
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 pb-1">
                      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Manual Title Details
                      </span>
                      <button
                        type="button"
                        onClick={() => setManualEntryMode(false)}
                        className="text-xs text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline underline-offset-2 cursor-pointer"
                      >
                        Search TMDB instead
                      </button>
                    </div>
                  )}

                  {/* Manual / Editable Title Fields */}
                  {manualEntryMode && (
                    <div className="space-y-4 pt-1">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                            Movie or TV Show Title
                          </label>
                          <input
                            type="text"
                            required
                            maxLength={FIELD_LIMITS.titleMax}
                            placeholder="e.g., Past Lives"
                            value={newTitle}
                            onChange={(e) => setNewTitle(e.target.value)}
                            className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                            Format
                          </label>
                          <select
                            value={newMediaType}
                            onChange={(e) => setNewMediaType(e.target.value as MediaType)}
                            className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                          >
                            <option value="movie">Movie</option>
                            <option value="tv">TV Show</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                            Release Year
                          </label>
                          <input
                            type="number"
                            required
                            min={FIELD_LIMITS.yearMin}
                            max={FIELD_LIMITS.yearMax}
                            value={newYear}
                            onChange={(e) => setNewYear(e.target.value)}
                            className="w-full px-3 py-2.5 text-sm font-mono tabular-nums bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                            Primary Genre
                          </label>
                          <input
                            type="text"
                            required
                            maxLength={FIELD_LIMITS.genreMax}
                            placeholder="Drama, Sci-Fi, Documentary..."
                            value={newGenre}
                            onChange={(e) => setNewGenre(e.target.value)}
                            className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                            Director or Network
                          </label>
                          <input
                            type="text"
                            maxLength={FIELD_LIMITS.creatorMax}
                            placeholder="e.g., Celine Song / HBO"
                            value={newCreator}
                            onChange={(e) => setNewCreator(e.target.value)}
                            className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                          Poster Image URL (Optional, https://)
                        </label>
                        <input
                          type="url"
                          maxLength={FIELD_LIMITS.posterUrlMax}
                          placeholder="https://..."
                          value={newPosterUrl}
                          onChange={(e) => setNewPosterUrl(e.target.value)}
                          className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                          Synopsis (Optional)
                        </label>
                        <textarea
                          rows={2}
                          maxLength={FIELD_LIMITS.descriptionMax}
                          placeholder="Brief description of the film or series..."
                          value={newDescription}
                          onChange={(e) => setNewDescription(e.target.value)}
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TV Show Season & Episode Selector */}
              {activeMediaType === 'tv' && (mode === 'existing' || selectedNewMatch !== null || manualEntryMode) && (
                <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 uppercase tracking-wider font-mono">
                        Season &amp; Episode Target
                      </p>
                      {tvSeasons.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setCustomTvInput((prev) => !prev)}
                          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline underline-offset-2 cursor-pointer"
                        >
                          {customTvInput
                            ? 'Use Episode List'
                            : '+ Custom Season / Episode'}
                        </button>
                      )}
                    </div>
                    <span className="text-xs text-zinc-600 dark:text-zinc-400">
                      {loadingSeasons
                        ? 'Loading episodes...'
                        : tvSeasons.length > 0
                          ? `${tvSeasons.length} seasons loaded`
                          : 'Optional — leave blank for series-wide link'}
                    </span>
                  </div>

                  {tvSeasons.length > 0 && !customTvInput ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                          Season
                        </label>
                        <select
                          value={seasonInput}
                          onChange={(e) => {
                            setSeasonInput(e.target.value);
                            setEpisodeInput('');
                            setEpisodeTitleInput('');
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
                          value={episodeInput}
                          disabled={parsedSeason === null}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEpisodeInput(val);
                            const matched = activeSeasonEpisodes.find(
                              (ep) => String(ep.number) === val
                            );
                            setEpisodeTitleInput(matched ? matched.name : '');
                          }}
                          className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 disabled:opacity-50 focus:outline-none focus:border-blue-500"
                        >
                          <option value="">
                            {parsedSeason !== null
                              ? `Full Season ${parsedSeason} (All Episodes)`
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
                          value={seasonInput}
                          onChange={(e) => {
                            setSeasonInput(e.target.value);
                            if (!e.target.value) {
                              setEpisodeInput('');
                              setEpisodeTitleInput('');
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
                          disabled={parsedSeason === null}
                          placeholder={parsedSeason !== null ? 'Full season' : 'Enter season first'}
                          value={episodeInput}
                          onChange={(e) => {
                            setEpisodeInput(e.target.value);
                            if (!e.target.value) setEpisodeTitleInput('');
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
                          disabled={parsedEpisode === null}
                          placeholder="e.g., Pilot"
                          value={episodeTitleInput}
                          onChange={(e) => setEpisodeTitleInput(e.target.value)}
                          className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 disabled:opacity-50 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Shared Link Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    {mode === 'new'
                      ? 'Initial Link URL (Optional — leave blank to add title only)'
                      : 'Link URL (Approved Domains Only)'}
                  </label>
                  <input
                    type="url"
                    required={mode === 'existing'}
                    maxLength={FIELD_LIMITS.urlMax}
                    placeholder="https://streamcash.to/..."
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    {mode === 'new' && !url.trim()
                      ? 'Quality (If Adding Link)'
                      : 'Quality (Required)'}
                  </label>
                  <select
                    required={mode === 'existing' || url.trim().length > 0}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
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

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-zinc-200 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 text-sm font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || selectedDomainFull}
                  className="px-5 py-2.5 text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:bg-zinc-200 dark:disabled:bg-zinc-800 disabled:text-zinc-500 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  {selectedDomainFull
                    ? `Domain Limit Reached (${activeDomain})`
                    : submitting
                      ? 'Submitting...'
                      : mode === 'existing'
                        ? 'Publish Link'
                        : url.trim()
                          ? 'Publish Title & Link'
                          : 'Add Title to Catalog'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
