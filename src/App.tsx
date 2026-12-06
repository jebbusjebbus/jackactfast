import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Flag,
  LogOut,
  MessagesSquare,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import {
  type AuthSessionResponse,
  bulkImportLiveTvChannels,
  claimAdminRole,
  createLiveTvChannel,
  createPresenceTabId,
  deleteLiveTvChannel,
  deleteMediaLink,
  deleteSubmittedTitle,
  dismissLinkReports,
  fetchAdminMembers,
  fetchAuthStatus,
  fetchCommunitySnapshot,
  fetchMovieCatalogPage,
  fetchTvCatalogPage,
  fetchTvCountdown,
  getOrCreateVisitorId,
  leavePresence,
  logoutSession,
  MEMBER_ROLE_LABELS,
  moderateMediaLink,
  pingPresence,
  recordLinkClick,
  reportMediaLink,
  restoreAuthSession,
  saveAdSlot,
  saveLinkSettings,
  saveSiteBranding,
  submitMediaLink,
  submitNewTitleWithLink,
  toggleLinkVote,
  updateLiveTvChannel,
  updateMemberRole,
} from './lib/communityStore';
import {
  DEFAULT_LINK_SETTINGS,
  DEFAULT_SITE_BRANDING,
} from './lib/validation';
import { FORUM_CATEGORIES } from './types/media';
import type {
  AdSlotId,
  AuthStatus,
  AuthUser,
  CatalogItem,
  CountdownShowFilter,
  CountdownSourceFilter,
  ForumThreadRecord,
  HeroAdRecord,
  LinkCategory,
  LinkReportRecord,
  LinkSettingsRecord,
  LinkVoteRecord,
  LiveStreamFormat,
  LiveTvChannelRecord,
  MediaLinkRecord,
  MediaType,
  MemberProfileRecord,
  MemberRole,
  SiteBrandingRecord,
  SubmittedTitleRecord,
  TvCountdownItem,
  VerificationStatus,
} from './types/media';
import { Header } from './components/Header';
import { HeroAdSlot } from './components/HeroAdSlot';
import { MediaCard } from './components/MediaCard';
import { TvCountdownSection } from './components/TvCountdownSection';
import { LiveTvSection } from './components/LiveTvSection';
import { ForumSection } from './components/ForumSection';
import { TeamChatSection } from './components/TeamChatSection';
import { MemberChatBox } from './components/MemberChatBox';
import { TitleDetailModal } from './components/TitleDetailModal';
import { SubmitModal } from './components/SubmitModal';
import { ModerationConsoleModal } from './components/ModerationConsoleModal';
import { ReportLinkModal } from './components/ReportLinkModal';
import { AuthModal } from './components/AuthModal';
import { UserProfileModal } from './components/UserProfileModal';

const EMPTY_HERO_AD: HeroAdRecord = {
  imageUrl: '',
  targetUrl: '',
  title: '',
  subtitle: '',
  ctaLabel: '',
};

type TypeFilter =
  | 'movie'
  | 'tv'
  | 'countdown'
  | 'livetv'
  | 'forum'
  | 'teamchat'
  | 'community';
type SortMode = 'featured' | 'year' | 'rating' | 'links';

export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('cinearchive_theme') === 'light'
        ? 'light'
        : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('cinearchive_theme', theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  // Self-hosted in-memory session auth & RBAC tier state
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>({
    hasAdmin: true,
    envPasscodeConfigured: false,
  });
  const [allMembers, setAllMembers] = useState<MemberProfileRecord[]>([]);

  // Link policy, branding, ad slot & counters state
  const [linkSettings, setLinkSettings] = useState<LinkSettingsRecord>(
    DEFAULT_LINK_SETTINGS
  );
  const [siteBranding, setSiteBranding] = useState<SiteBrandingRecord>(
    DEFAULT_SITE_BRANDING
  );
  const [heroAd, setHeroAd] = useState<HeroAdRecord>(EMPTY_HERO_AD);
  const [modalAd, setModalAd] = useState<HeroAdRecord>(EMPTY_HERO_AD);
  const [liveTvAd, setLiveTvAd] = useState<HeroAdRecord>(EMPTY_HERO_AD);
  const [titleCounters, setTitleCounters] = useState<Map<string, number>>(
    () => new Map()
  );
  const [userLinkCount, setUserLinkCount] = useState(0);
  const [onlineUsersCount, setOnlineUsersCount] = useState<number | null>(null);
  const presenceTabIdRef = useRef<string | null>(null);
  const presenceVisitorIdRef = useRef<string | null>(null);

  // Catalog API state
  const [apiItems, setApiItems] = useState<CatalogItem[]>([]);
  const [apiSources, setApiSources] = useState<string[]>([]);
  const [totalMovieCount, setTotalMovieCount] = useState(0);
  const [totalTvCount, setTotalTvCount] = useState(0);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  // Server-paginated SQLite TMDB movie catalog state (for browsing all synced movies)
  const [movieCatalogItems, setMovieCatalogItems] = useState<CatalogItem[]>([]);
  const [movieCatalogTotal, setMovieCatalogTotal] = useState(0);
  const [movieCatalogGenres, setMovieCatalogGenres] = useState<string[]>([]);
  const [movieCatalogHasMore, setMovieCatalogHasMore] = useState(false);
  const [movieCatalogLoading, setMovieCatalogLoading] = useState(false);
  const [movieCatalogLoadingMore, setMovieCatalogLoadingMore] = useState(false);

  // Server-paginated SQLite TVMaze catalog state (for browsing all synced TV shows)
  const [tvCatalogItems, setTvCatalogItems] = useState<CatalogItem[]>([]);
  const [tvCatalogTotal, setTvCatalogTotal] = useState(0);
  const [tvCatalogGenres, setTvCatalogGenres] = useState<string[]>([]);
  const [tvCatalogHasMore, setTvCatalogHasMore] = useState(false);
  const [tvCatalogLoading, setTvCatalogLoading] = useState(false);
  const [tvCatalogLoadingMore, setTvCatalogLoadingMore] = useState(false);

  // Live API Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchItems, setSearchItems] = useState<CatalogItem[] | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);

  // Community state
  const [submittedTitles, setSubmittedTitles] = useState<SubmittedTitleRecord[]>([]);
  const [mediaLinks, setMediaLinks] = useState<MediaLinkRecord[]>([]);
  const [linkVotes, setLinkVotes] = useState<LinkVoteRecord[]>([]);
  const [linkReports, setLinkReports] = useState<LinkReportRecord[]>([]);

  // Filters & navigation
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('movie');
  const [genreFilter, setGenreFilter] = useState<string>('all');
  const [sortMode, setSortMode] = useState<SortMode>('featured');
  const [visibleCount, setVisibleCount] = useState(24);

  // TVMaze Live Countdown state
  const [countdownItems, setCountdownItems] = useState<TvCountdownItem[]>([]);
  const [countdownLoading, setCountdownLoading] = useState(false);
  const [countdownError, setCountdownError] = useState<string | null>(null);
  const [countdownSource, setCountdownSource] =
    useState<CountdownSourceFilter>('all');
  const [countdownFilter, setCountdownFilter] =
    useState<CountdownShowFilter>('all');
  const [countdownVisibleCount, setCountdownVisibleCount] = useState(40);

  // Live TV channels state
  const [liveTvChannels, setLiveTvChannels] = useState<LiveTvChannelRecord[]>([]);
  const [liveTvVisibleCount, setLiveTvVisibleCount] = useState(9);

  // Community Forum & Private Team Chat state
  const [forumThreads, setForumThreads] = useState<ForumThreadRecord[]>([]);
  const [teamMessageCount, setTeamMessageCount] = useState(0);

  // Modals & notifications
  const [selectedTitle, setSelectedTitle] = useState<CatalogItem | null>(null);
  const [reportTargetLink, setReportTargetLink] = useState<MediaLinkRecord | null>(null);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitInitialMode, setSubmitInitialMode] = useState<'existing' | 'new'>('existing');
  const [submitPreselected, setSubmitPreselected] = useState<CatalogItem | null>(null);
  const [submitInitialLinkType, setSubmitInitialLinkType] =
    useState<LinkCategory>('stream');
  const [moderationOpen, setModerationOpen] = useState(false);
  const [moderationTab, setModerationTab] = useState<
    | 'queue'
    | 'reports'
    | 'members'
    | 'policy'
    | 'branding'
    | 'ad'
    | 'livetv'
    | 'tvmaze'
    | 'tmdb'
    | 'backup'
  >('queue');
  const [moderationAdSlot, setModerationAdSlot] =
    useState<AdSlotId>('hero_top_right');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'signup'>('login');
  const [profileModalHandle, setProfileModalHandle] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const catalogSectionRef = useRef<HTMLElement | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const status = await fetchAuthStatus();
      setAuthStatus(status);
    } catch {
      // Ignore transient status fetch failure
    }
  }, []);

  const refreshCommunity = useCallback(
    async (tokenOverride?: string | null) => {
      const activeToken =
        tokenOverride !== undefined ? tokenOverride : authToken;
      try {
        const snap = await fetchCommunitySnapshot(activeToken);
        setLinkSettings(snap.settings);
        setSiteBranding(snap.branding ?? DEFAULT_SITE_BRANDING);
        setHeroAd(snap.heroAd ?? EMPTY_HERO_AD);
        setModalAd(snap.modalAd ?? EMPTY_HERO_AD);
        setLiveTvAd(snap.liveTvAd ?? EMPTY_HERO_AD);
        setSubmittedTitles(snap.titles);
        setMediaLinks(snap.links);
        setLinkVotes(snap.votes);
        setLinkReports(Array.isArray(snap.reports) ? snap.reports : []);
        setTitleCounters(
          new Map(
            Object.entries(snap.titleCounts).map(([k, v]) => [k, Number(v)])
          )
        );
        setUserLinkCount(snap.userLinkCount);
        if (typeof snap.onlineCount === 'number') {
          setOnlineUsersCount(snap.onlineCount);
        }
        if (Array.isArray(snap.liveTvChannels)) {
          setLiveTvChannels(snap.liveTvChannels);
        }
        if (Array.isArray(snap.forumThreads)) {
          setForumThreads(snap.forumThreads);
        }
        setTeamMessageCount(
          typeof snap.teamMessageCount === 'number' ? snap.teamMessageCount : 0
        );
      } catch (err) {
        console.error('Community sync error:', err);
      }
    },
    [authToken]
  );

  const currentRole: MemberRole = user?.role ?? 'submitter';
  const isAdmin = currentRole === 'admin';
  const isModerator = currentRole === 'moderator' || isAdmin;
  const isTrustedSubmitter =
    currentRole === 'approved_submitter' || isModerator;

  useEffect(() => {
    if (typeFilter === 'teamchat' && !isTrustedSubmitter) {
      setTypeFilter('movie');
    }
  }, [typeFilter, isTrustedSubmitter]);

  const refreshMembers = useCallback(
    async (tokenOverride?: string | null) => {
      const activeToken =
        tokenOverride !== undefined ? tokenOverride : authToken;
      if (!activeToken) {
        setAllMembers([]);
        return;
      }
      try {
        const members = await fetchAdminMembers(activeToken);
        setAllMembers(members);
      } catch (err) {
        console.error('Failed to load members directory:', err);
      }
    },
    [authToken]
  );

  // Restore session from HttpOnly cookie on initial mount so refresh stays logged in
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const session = await restoreAuthSession();
        if (cancelled || !session.authenticated || !session.token || !session.user) {
          return;
        }
        setAuthToken(session.token);
        setUser(session.user);
        setUserLinkCount(session.userLinkCount);
      } catch {
        // Ignore transient session restore errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Initial load & periodic sync from local SQLite server
  useEffect(() => {
    refreshAuthStatus();
    refreshCommunity();
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshCommunity();
      }
    }, 30000);
    return () => clearInterval(interval);
  }, [refreshAuthStatus, refreshCommunity]);

  // Live online user presence heartbeat
  useEffect(() => {
    if (!presenceTabIdRef.current) {
      presenceTabIdRef.current = createPresenceTabId();
    }
    if (!presenceVisitorIdRef.current) {
      presenceVisitorIdRef.current = getOrCreateVisitorId();
    }
    const tabId = presenceTabIdRef.current;
    const visitorId = presenceVisitorIdRef.current;
    let cancelled = false;

    const sendPing = async () => {
      try {
        const count = await pingPresence(tabId, visitorId, authToken);
        if (!cancelled) {
          setOnlineUsersCount(count);
        }
      } catch {
        // Ignore transient heartbeat errors
      }
    };

    sendPing();
    const heartbeatInterval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        sendPing();
      }
    }, 25000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        sendPing();
      }
    };
    const handlePageHide = () => {
      leavePresence(tabId);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      cancelled = true;
      clearInterval(heartbeatInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [authToken]);

  useEffect(() => {
    const cleanTitle = siteBranding.siteTitle.trim() || 'CineArchive';
    document.title = `${cleanTitle} — Movies, TV Shows & Community Links`;
  }, [siteBranding.siteTitle]);

  useEffect(() => {
    if (isAdmin && authToken) {
      refreshMembers();
    } else {
      setAllMembers([]);
    }
  }, [isAdmin, authToken, refreshMembers]);

  const loadMovieCatalogPage = useCallback(
    async (offset = 0, append = false) => {
      if (append) {
        setMovieCatalogLoadingMore(true);
      } else {
        setMovieCatalogLoading(true);
      }
      try {
        const res = await fetchMovieCatalogPage({
          offset,
          limit: 48,
          genre: genreFilter,
          sort: sortMode,
        });
        setMovieCatalogItems((prev) => {
          if (!append) return res.items;
          const seen = new Set(prev.map((i) => i.mediaKey));
          const merged = [...prev];
          for (const item of res.items) {
            if (!seen.has(item.mediaKey)) {
              seen.add(item.mediaKey);
              merged.push(item);
            }
          }
          return merged;
        });
        setMovieCatalogTotal(res.totalCount);
        setMovieCatalogGenres(res.genres);
        setMovieCatalogHasMore(res.hasMore);
        if (genreFilter === 'all') {
          setTotalMovieCount(res.totalCount);
        }
      } catch (err) {
        console.error('Failed to load movie catalog page:', err);
      } finally {
        setMovieCatalogLoading(false);
        setMovieCatalogLoadingMore(false);
      }
    },
    [genreFilter, sortMode]
  );

  const loadTvCatalogPage = useCallback(
    async (offset = 0, append = false) => {
      if (append) {
        setTvCatalogLoadingMore(true);
      } else {
        setTvCatalogLoading(true);
      }
      try {
        const res = await fetchTvCatalogPage({
          offset,
          limit: 48,
          genre: genreFilter,
          sort: sortMode,
        });
        setTvCatalogItems((prev) => {
          if (!append) return res.items;
          const seen = new Set(prev.map((i) => i.mediaKey));
          const merged = [...prev];
          for (const item of res.items) {
            if (!seen.has(item.mediaKey)) {
              seen.add(item.mediaKey);
              merged.push(item);
            }
          }
          return merged;
        });
        setTvCatalogTotal(res.totalCount);
        setTvCatalogGenres(res.genres);
        setTvCatalogHasMore(res.hasMore);
        if (genreFilter === 'all') {
          setTotalTvCount(res.totalCount);
        }
      } catch (err) {
        console.error('Failed to load TV catalog page:', err);
      } finally {
        setTvCatalogLoading(false);
        setTvCatalogLoadingMore(false);
      }
    },
    [genreFilter, sortMode]
  );

  // Load initial API catalog
  const loadCatalog = useCallback(
    async (forceRefresh = false) => {
      setCatalogLoading(true);
      setCatalogError(null);
      try {
        const res = await fetch(
          forceRefresh ? '/api/catalog?refresh=1' : '/api/catalog'
        );
        if (!res.ok) {
          throw new Error('Failed to load movie and TV catalog from API.');
        }
        const data = (await res.json()) as {
          items?: CatalogItem[];
          sources?: string[];
          totalMovieCount?: number;
          totalTvCount?: number;
        };
        setApiItems(Array.isArray(data.items) ? data.items : []);
        setApiSources(Array.isArray(data.sources) ? data.sources : []);
        if (typeof data.totalMovieCount === 'number') {
          setTotalMovieCount(data.totalMovieCount);
        }
        if (typeof data.totalTvCount === 'number') {
          setTotalTvCount(data.totalTvCount);
        }
        if (forceRefresh) {
          loadMovieCatalogPage(0, false);
          loadTvCatalogPage(0, false);
        }
      } catch (err) {
        setCatalogError(
          err instanceof Error
            ? err.message
            : 'Could not reach the movie and television API.'
        );
      } finally {
        setCatalogLoading(false);
      }
    },
    [loadMovieCatalogPage, loadTvCatalogPage]
  );

  useEffect(() => {
    loadCatalog(false);
  }, [loadCatalog]);

  useEffect(() => {
    if (typeFilter === 'movie' && searchQuery.trim().length < 2) {
      loadMovieCatalogPage(0, false);
    }
  }, [typeFilter, searchQuery, loadMovieCatalogPage]);

  useEffect(() => {
    if (typeFilter === 'tv' && searchQuery.trim().length < 2) {
      loadTvCatalogPage(0, false);
    }
  }, [typeFilter, searchQuery, loadTvCatalogPage]);

  const loadCountdown = useCallback(
    async (forceRefresh = false) => {
      setCountdownLoading(true);
      setCountdownError(null);
      try {
        const res = await fetchTvCountdown({
          source: countdownSource,
          filter: countdownFilter,
          refresh: forceRefresh,
        });
        setCountdownItems(res.items);
      } catch (err) {
        setCountdownError(
          err instanceof Error
            ? err.message
            : 'Unable to fetch TVMaze countdown schedule.'
        );
      } finally {
        setCountdownLoading(false);
      }
    },
    [countdownSource, countdownFilter]
  );

  useEffect(() => {
    if (typeFilter === 'countdown') {
      loadCountdown(false);
    }
  }, [typeFilter, loadCountdown]);

  // Live API search when query has >= 2 chars (skipped on TV Countdown, Live TV, Forum & Team Chat tabs)
  useEffect(() => {
    const q = searchQuery.trim();
    if (
      typeFilter === 'countdown' ||
      typeFilter === 'livetv' ||
      typeFilter === 'forum' ||
      typeFilter === 'teamchat' ||
      q.length < 2
    ) {
      setSearchItems(null);
      setSearchLoading(false);
      return;
    }

    const apiType =
      typeFilter === 'movie' || typeFilter === 'tv' ? typeFilter : 'all';

    const timer = setTimeout(async () => {
      setSearchLoading(true);
      try {
        const res = await fetch(
          `/api/search?q=${encodeURIComponent(q)}&type=${apiType}`
        );
        if (res.ok) {
          const data = (await res.json()) as { items?: CatalogItem[] };
          setSearchItems(Array.isArray(data.items) ? data.items : []);
        }
      } catch {
        setSearchItems([]);
      } finally {
        setSearchLoading(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [searchQuery, typeFilter]);

  const communityCatalogItems: CatalogItem[] = useMemo(() => {
    return submittedTitles.map((t) => {
      const apiSource: 'community' | 'itunes' | 'tvmaze' | 'tmdb' =
        t.sourceApi === 'tvmaze'
          ? 'tvmaze'
          : t.sourceApi === 'itunes'
            ? 'itunes'
            : t.sourceApi === 'tmdb'
              ? 'tmdb'
              : 'community';
      const resolvedMediaKey =
        apiSource !== 'community' && t.externalId
          ? `${apiSource}_${t.externalId}`
          : `community_${t.id}`;
      return {
        mediaKey: resolvedMediaKey,
        externalId: t.externalId || t.id,
        sourceApi: apiSource,
        mediaType: t.mediaType,
        title: t.title,
        releaseYear: t.releaseYear,
        genre: t.genre,
        genres: [t.genre],
        rating: null,
        runtimeMinutes: null,
        creatorOrNetwork: t.creatorOrNetwork || `Submitted by ${t.authorName}`,
        description:
          t.description ||
          `${t.title} (${t.releaseYear}) contributed by ${t.authorName}.`,
        posterUrl: t.posterUrl,
        externalUrl: '',
        previewUrl: '',
        authorId: t.authorId,
        authorName: t.authorName,
        submittedDocId: t.id,
      };
    });
  }, [submittedTitles]);

  // Map all links per mediaKey, visible link counts, and latest link timestamp
  const {
    linksByMediaKey,
    totalLinksCountByMediaKey,
    latestLinkTimestampByMediaKey,
  } = useMemo(() => {
    const visibleMap = new Map<string, MediaLinkRecord[]>();
    const totalCountMap = new Map<string, number>();
    const latestMap = new Map<string, number>();

    for (const lnk of mediaLinks) {
      totalCountMap.set(lnk.mediaKey, (totalCountMap.get(lnk.mediaKey) ?? 0) + 1);
      if (lnk.verificationStatus === 'rejected' && !isModerator) continue;
      const arr = visibleMap.get(lnk.mediaKey) ?? [];
      arr.push(lnk);
      visibleMap.set(lnk.mediaKey, arr);

      const ts = Number(lnk.createdAt || 0);
      if (ts > (latestMap.get(lnk.mediaKey) ?? 0)) {
        latestMap.set(lnk.mediaKey, ts);
      }
    }
    return {
      linksByMediaKey: visibleMap,
      totalLinksCountByMediaKey: totalCountMap,
      latestLinkTimestampByMediaKey: latestMap,
    };
  }, [mediaLinks, isModerator]);

  const { voteCounts, userVotes } = useMemo(() => {
    const counts = new Map<string, number>();
    const mine = new Set<string>();
    for (const v of linkVotes) {
      counts.set(v.linkId, (counts.get(v.linkId) ?? 0) + 1);
      if (user && v.authorId === user.uid) {
        mine.add(v.linkId);
      }
    }
    return { voteCounts: counts, userVotes: mine };
  }, [linkVotes, user]);

  const allCombinedItems = useMemo(() => {
    const base = searchItems !== null ? searchItems : apiItems;
    const q = searchQuery.trim().toLowerCase();
    const matchingCommunity = q
      ? communityCatalogItems.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            c.genre.toLowerCase().includes(q) ||
            c.creatorOrNetwork.toLowerCase().includes(q)
        )
      : communityCatalogItems;

    const seen = new Set<string>();
    const merged: CatalogItem[] = [];
    for (const item of [...matchingCommunity, ...base]) {
      if (!seen.has(item.mediaKey)) {
        seen.add(item.mediaKey);
        merged.push(item);
      }
    }

    // Ensure titles linked from live search also appear in catalog/category lists
    for (const [mediaKey, links] of linksByMediaKey.entries()) {
      if (seen.has(mediaKey) || links.length === 0) continue;
      const primary = links[0];
      if (q && !primary.mediaTitle.toLowerCase().includes(q)) continue;
      seen.add(mediaKey);
      merged.push({
        mediaKey: primary.mediaKey,
        externalId: primary.mediaKey,
        sourceApi: primary.mediaKey.startsWith('itunes_')
          ? 'itunes'
          : primary.mediaKey.startsWith('tvmaze_')
            ? 'tvmaze'
            : primary.mediaKey.startsWith('tmdb_')
              ? 'tmdb'
              : 'community',
        mediaType: primary.mediaType,
        title: primary.mediaTitle,
        releaseYear: primary.mediaYear || 2024,
        genre: primary.mediaType === 'movie' ? 'Movie' : 'TV Series',
        genres: [primary.mediaType === 'movie' ? 'Movie' : 'TV Series'],
        rating: null,
        runtimeMinutes: null,
        creatorOrNetwork: '',
        description: `Community-linked ${primary.mediaType === 'movie' ? 'film' : 'television series'}.`,
        posterUrl: primary.mediaPosterUrl,
        externalUrl: '',
        previewUrl: '',
      });
    }

    return merged;
  }, [apiItems, searchItems, searchQuery, communityCatalogItems, linksByMediaKey]);

  const filteredCountdownItems = useMemo(() => {
    let list = countdownItems;
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (c) =>
          c.show.title.toLowerCase().includes(q) ||
          c.episodeName.toLowerCase().includes(q) ||
          c.channelName.toLowerCase().includes(q) ||
          c.show.genres.some((g) => g.toLowerCase().includes(q))
      );
    }
    if (genreFilter !== 'all') {
      list = list.filter((c) => c.show.genres.includes(genreFilter));
    }
    return list;
  }, [countdownItems, searchQuery, genreFilter]);

  const visibleCountdownItems = filteredCountdownItems.slice(
    0,
    countdownVisibleCount
  );

  const filteredLiveTvChannels = useMemo(() => {
    let list = liveTvChannels;
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (ch) =>
          ch.name.toLowerCase().includes(q) ||
          ch.category.toLowerCase().includes(q)
      );
    }
    if (genreFilter !== 'all') {
      list = list.filter((ch) => (ch.category || 'General') === genreFilter);
    }
    return list;
  }, [liveTvChannels, searchQuery, genreFilter]);

  const availableGenres = useMemo(() => {
    const set = new Set<string>();
    if (typeFilter === 'forum') {
      return [...FORUM_CATEGORIES];
    }
    if (typeFilter === 'livetv') {
      for (const ch of liveTvChannels) {
        if (ch.category) set.add(ch.category);
      }
      return Array.from(set).sort((a, b) => a.localeCompare(b));
    }
    if (
      typeFilter === 'movie' &&
      searchItems === null &&
      movieCatalogGenres.length > 0
    ) {
      for (const g of movieCatalogGenres) {
        if (g) set.add(g);
      }
      for (const c of communityCatalogItems) {
        if (c.mediaType === 'movie') {
          for (const g of c.genres) {
            if (g) set.add(g);
          }
        }
      }
      return Array.from(set).sort((a, b) => a.localeCompare(b));
    }
    if (typeFilter === 'tv' && searchItems === null && tvCatalogGenres.length > 0) {
      for (const g of tvCatalogGenres) {
        if (g) set.add(g);
      }
      for (const c of communityCatalogItems) {
        if (c.mediaType === 'tv') {
          for (const g of c.genres) {
            if (g) set.add(g);
          }
        }
      }
      return Array.from(set).sort((a, b) => a.localeCompare(b));
    }
    const sourceList =
      typeFilter === 'countdown'
        ? countdownItems.map((c) => c.show)
        : allCombinedItems;
    for (const item of sourceList) {
      for (const g of item.genres) {
        if (g) set.add(g);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [
    allCombinedItems,
    communityCatalogItems,
    countdownItems,
    liveTvChannels,
    movieCatalogGenres,
    searchItems,
    tvCatalogGenres,
    typeFilter,
  ]);

  const isUsingServerMovieCatalog =
    typeFilter === 'movie' && searchItems === null && movieCatalogItems.length > 0;

  const isUsingServerTvCatalog =
    typeFilter === 'tv' && searchItems === null && tvCatalogItems.length > 0;

  const filteredItems = useMemo(() => {
    if (isUsingServerMovieCatalog) {
      const seen = new Set<string>();
      const merged: CatalogItem[] = [];
      for (const c of communityCatalogItems) {
        if (c.mediaType !== 'movie') continue;
        if (genreFilter !== 'all' && !c.genres.includes(genreFilter)) continue;
        if (!seen.has(c.mediaKey)) {
          seen.add(c.mediaKey);
          merged.push(c);
        }
      }
      for (const item of movieCatalogItems) {
        if (!seen.has(item.mediaKey)) {
          seen.add(item.mediaKey);
          merged.push(item);
        }
      }
      return merged;
    }

    if (isUsingServerTvCatalog) {
      const seen = new Set<string>();
      const merged: CatalogItem[] = [];
      for (const c of communityCatalogItems) {
        if (c.mediaType !== 'tv') continue;
        if (genreFilter !== 'all' && !c.genres.includes(genreFilter)) continue;
        if (!seen.has(c.mediaKey)) {
          seen.add(c.mediaKey);
          merged.push(c);
        }
      }
      for (const item of tvCatalogItems) {
        if (!seen.has(item.mediaKey)) {
          seen.add(item.mediaKey);
          merged.push(item);
        }
      }
      return merged;
    }

    let list = allCombinedItems;

    if (typeFilter === 'movie') {
      list = list.filter((i) => i.mediaType === 'movie');
    } else if (typeFilter === 'tv') {
      list = list.filter((i) => i.mediaType === 'tv');
    } else if (typeFilter === 'community') {
      list = list.filter(
        (i) =>
          i.sourceApi === 'community' ||
          (linksByMediaKey.get(i.mediaKey)?.length ?? 0) > 0
      );
    }

    if (genreFilter !== 'all') {
      list = list.filter((i) => i.genres.includes(genreFilter));
    }

    if (sortMode === 'featured') {
      list = [...list].sort(
        (a, b) =>
          (latestLinkTimestampByMediaKey.get(b.mediaKey) ?? 0) -
          (latestLinkTimestampByMediaKey.get(a.mediaKey) ?? 0)
      );
    } else if (sortMode === 'year') {
      list = [...list].sort((a, b) => b.releaseYear - a.releaseYear);
    } else if (sortMode === 'rating') {
      list = [...list].sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
    } else if (sortMode === 'links') {
      list = [...list].sort((a, b) => {
        const countDiff =
          (linksByMediaKey.get(b.mediaKey)?.length ?? 0) -
          (linksByMediaKey.get(a.mediaKey)?.length ?? 0);
        if (countDiff !== 0) return countDiff;
        return (
          (latestLinkTimestampByMediaKey.get(b.mediaKey) ?? 0) -
          (latestLinkTimestampByMediaKey.get(a.mediaKey) ?? 0)
        );
      });
    }

    return list;
  }, [
    allCombinedItems,
    communityCatalogItems,
    genreFilter,
    isUsingServerMovieCatalog,
    isUsingServerTvCatalog,
    latestLinkTimestampByMediaKey,
    linksByMediaKey,
    movieCatalogItems,
    sortMode,
    tvCatalogItems,
    typeFilter,
  ]);

  const visibleItems =
    isUsingServerTvCatalog || isUsingServerMovieCatalog
      ? filteredItems
      : filteredItems.slice(0, visibleCount);

  const pendingLinkCount = useMemo(
    () => mediaLinks.filter((l) => l.verificationStatus === 'pending').length,
    [mediaLinks]
  );

  const reportedLinkCount = useMemo(
    () => new Set(linkReports.map((r) => r.linkId)).size,
    [linkReports]
  );

  // Handlers
  function openAuthModal(mode: 'login' | 'signup' = 'login') {
    setAuthInitialMode(mode);
    setAuthModalOpen(true);
  }

  async function handleAuthenticated(
    session: AuthSessionResponse,
    message: string
  ) {
    setAuthToken(session.token);
    setUser(session.user);
    setUserLinkCount(session.userLinkCount);
    showToast(message);
    await Promise.all([
      refreshAuthStatus(),
      refreshCommunity(session.token),
      session.user.role === 'admin'
        ? refreshMembers(session.token)
        : Promise.resolve(),
    ]);
  }

  async function handleClaimAdmin() {
    if (!authToken) {
      openAuthModal('signup');
      return;
    }
    try {
      const res = await claimAdminRole(authToken);
      setUser(res.user);
      await Promise.all([
        refreshAuthStatus(),
        refreshCommunity(authToken),
        refreshMembers(authToken),
      ]);
      showToast(`@${res.user.handle} is now the site Admin.`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Unable to claim Admin role.'
      );
    }
  }

  function handleSignOut() {
    logoutSession().catch(() => {
      // Ignore network errors while clearing local session state
    });
    setAuthToken(null);
    setUser(null);
    setUserLinkCount(0);
    setAllMembers([]);
    setLinkReports([]);
    setReportTargetLink(null);
    setModerationOpen(false);
    refreshCommunity(null);
    showToast('Logged out.');
  }

  function handleNavSelect(
    target: 'movie' | 'tv' | 'countdown' | 'livetv' | 'forum'
  ) {
    setTypeFilter(target);
    setGenreFilter('all');
    setVisibleCount(24);
    setCountdownVisibleCount(40);
    setLiveTvVisibleCount(9);
    catalogSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
  }

  async function handleAddLink(input: {
    target: CatalogItem;
    url: string;
    linkType: LinkCategory;
    label: string;
    notes: string;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
    episodeTitle?: string;
  }) {
    if (!authToken || !user) {
      openAuthModal('login');
      return;
    }
    await submitMediaLink(authToken, input);
    await refreshCommunity();
    showToast(
      isTrustedSubmitter
        ? `Verified link published to "${input.target.title}".`
        : `Link submitted for "${input.target.title}" (pending moderator verification).`
    );
  }

  async function handleAddNewTitle(input: {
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
  }) {
    if (!authToken || !user) {
      openAuthModal('login');
      return;
    }
    await submitNewTitleWithLink(authToken, input);
    await refreshCommunity();
    if (!input.url?.trim()) {
      showToast(`"${input.title}" added to the catalog.`);
    } else {
      showToast(
        isTrustedSubmitter
          ? `"${input.title}" and its verified link have been published.`
          : `"${input.title}" published; link is pending moderator verification.`
      );
    }
  }

  async function handleToggleVote(linkId: string) {
    if (!authToken || !user) {
      openAuthModal('login');
      return;
    }
    await toggleLinkVote(authToken, linkId);
    await refreshCommunity();
  }

  async function handleModerateLink(
    linkId: string,
    status: VerificationStatus,
    note = ''
  ) {
    if (!authToken || !user || !isModerator) return;
    await moderateMediaLink(authToken, linkId, status, note);
    await refreshCommunity();
    showToast(
      status === 'verified'
        ? 'Link marked as verified.'
        : status === 'rejected'
          ? 'Link rejected.'
          : 'Link reset to pending review.'
    );
  }

  async function handleDeleteLink(link: MediaLinkRecord) {
    if (!authToken || !user || (!isModerator && link.authorId !== user.uid)) {
      return;
    }
    await deleteMediaLink(authToken, link.id);
    await refreshCommunity();
    showToast('Link deleted.');
  }

  function handleRecordLinkClick(linkId: string) {
    setMediaLinks((prev) =>
      prev.map((l) =>
        l.id === linkId ? { ...l, clickCount: (l.clickCount || 0) + 1 } : l
      )
    );
    void recordLinkClick(linkId)
      .then((serverCount) => {
        setMediaLinks((prev) =>
          prev.map((l) =>
            l.id === linkId ? { ...l, clickCount: serverCount } : l
          )
        );
      })
      .catch(() => {
        // Ignore transient tracking error so external navigation is never blocked
      });
  }

  function handleOpenTitleFromProfile(
    mediaKey: string,
    fallbackLink: MediaLinkRecord
  ) {
    const existing =
      allCombinedItems.find((i) => i.mediaKey === mediaKey) ??
      movieCatalogItems.find((i) => i.mediaKey === mediaKey) ??
      tvCatalogItems.find((i) => i.mediaKey === mediaKey) ??
      countdownItems.find((c) => c.show.mediaKey === mediaKey)?.show;

    const target: CatalogItem = existing ?? {
      mediaKey,
      title: fallbackLink.mediaTitle || mediaKey,
      mediaType: fallbackLink.mediaType,
      releaseYear: fallbackLink.mediaYear || new Date().getFullYear(),
      genre: 'Community',
      genres: [],
      rating: null,
      runtimeMinutes: null,
      creatorOrNetwork: '',
      description: 'Community-submitted catalog entry.',
      posterUrl: fallbackLink.mediaPosterUrl || '',
      externalUrl: '',
      previewUrl: '',
      sourceApi: 'community',
      externalId: mediaKey,
    };

    setProfileModalHandle(null);
    setSelectedTitle(target);
  }

  function handleOpenReportModal(link: MediaLinkRecord) {
    setReportTargetLink(link);
  }

  async function handleSubmitReport(
    linkId: string,
    reason: string,
    details: string
  ) {
    await reportMediaLink(authToken, linkId, reason, details);
    setReportTargetLink(null);
    await refreshCommunity();
    showToast('Link reported to moderators.');
  }

  async function handleDismissReports(linkId: string) {
    if (!authToken || !isModerator) return;
    await dismissLinkReports(authToken, linkId);
    await refreshCommunity();
    showToast('Reports dismissed.');
  }

  async function handleDeleteSubmittedTitle(docId: string) {
    if (!authToken || !isAdmin) return;
    await deleteSubmittedTitle(authToken, docId);
    setSelectedTitle(null);
    await refreshCommunity();
    showToast('Community title entry removed.');
  }

  async function handleUpdateMemberRole(uid: string, role: MemberRole) {
    if (!authToken || !isAdmin) return;
    await updateMemberRole(authToken, uid, role);
    await refreshMembers();
    showToast(`Member tier updated to ${MEMBER_ROLE_LABELS[role]}.`);
  }

  async function handleSaveLinkSettings(settings: {
    allowedDomains: string[];
    maxLinksPerTitle: number;
    maxLinksPerUser: number;
  }) {
    if (!authToken || !user || !isAdmin) return;
    const updated = await saveLinkSettings(authToken, settings);
    setLinkSettings(updated);
    await refreshCommunity();
    showToast('Approved domains and link caps updated.');
  }

  async function handleSaveSiteBranding(branding: {
    siteTitle: string;
    siteLogoUrl: string;
    heroEyebrow: string;
    heroHeadline: string;
    heroDescription: string;
    footerText: string;
  }) {
    if (!authToken || !user || !isAdmin) return;
    const updated = await saveSiteBranding(authToken, branding);
    setSiteBranding(updated);
    await refreshCommunity();
    showToast('Site title, index copy, and footer updated.');
  }

  async function handleSaveAdSlot(
    slotId: AdSlotId,
    ad: {
      imageUrl: string;
      targetUrl: string;
      title: string;
      subtitle: string;
      ctaLabel: string;
    }
  ) {
    if (!authToken || !user || !isAdmin) return;
    const updated = await saveAdSlot(authToken, slotId, ad);
    if (slotId === 'modal_320x100') {
      setModalAd(updated);
    } else if (slotId === 'livetv_728x90') {
      setLiveTvAd(updated);
    } else {
      setHeroAd(updated);
    }
    await refreshCommunity();
    const isEmpty =
      !updated.imageUrl && !updated.title && !updated.subtitle && !updated.ctaLabel;
    const slotLabel =
      slotId === 'modal_320x100'
        ? '500×100 ad slot'
        : slotId === 'livetv_728x90'
          ? 'Live TV 728×90 ad slot'
          : 'Hero ad slot';
    showToast(isEmpty ? `${slotLabel} cleared.` : `${slotLabel} updated.`);
  }

  async function handleCreateLiveTvChannel(channel: {
    name: string;
    streamUrl: string;
    streamFormat: LiveStreamFormat;
    category: string;
    logoUrl: string;
    sortOrder?: number;
  }) {
    if (!authToken || !user || !isAdmin) return;
    await createLiveTvChannel(authToken, channel);
    await refreshCommunity();
    showToast(`Added Live TV channel "${channel.name}".`);
  }

  async function handleBulkImportLiveTvChannels(text: string, category?: string) {
    if (!authToken || !user || !isAdmin) return { imported: 0, failed: 0 };
    const res = await bulkImportLiveTvChannels(authToken, text, category);
    setLiveTvChannels(res.channels);
    await refreshCommunity();
    showToast(`Imported ${res.imported} Live TV channel${res.imported === 1 ? '' : 's'}.`);
    return { imported: res.imported, failed: res.failed };
  }

  async function handleUpdateLiveTvChannel(
    id: string,
    channel: {
      name: string;
      streamUrl: string;
      streamFormat: LiveStreamFormat;
      category: string;
      logoUrl: string;
      sortOrder?: number;
    }
  ) {
    if (!authToken || !user || !isAdmin) return;
    await updateLiveTvChannel(authToken, id, channel);
    await refreshCommunity();
    showToast(`Updated Live TV channel "${channel.name}".`);
  }

  async function handleDeleteLiveTvChannel(id: string) {
    if (!authToken || !user || !isAdmin) return;
    await deleteLiveTvChannel(authToken, id);
    await refreshCommunity();
    showToast('Removed Live TV channel.');
  }

  return (
    <div className="min-h-screen relative text-zinc-900 dark:text-zinc-100 flex flex-col">
      <div
        aria-hidden="true"
        className="fixed inset-0 z-0 pointer-events-none site-tiled-backdrop"
      />
      <Header
        siteTitle={siteBranding.siteTitle}
        siteLogoUrl={siteBranding.siteLogoUrl}
        onlineUsersCount={onlineUsersCount}
        currentUser={user}
        theme={theme}
        activeSection={typeFilter}
        onSelectNav={handleNavSelect}
        onOpenSubmit={() => {
          setSubmitPreselected(null);
          setSubmitInitialMode('existing');
          setSubmitInitialLinkType('stream');
          setSubmitModalOpen(true);
        }}
        onOpenProfile={(handle) => setProfileModalHandle(handle)}
        onToggleTheme={() =>
          setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
        }
      />

      <main className="flex-1 relative z-10">
        {/* Hero Split-Screen Editorial Section */}
        <section className="border-b border-zinc-200 dark:border-zinc-800/90 bg-transparent">
          <div className="max-w-[1440px] mx-auto px-6 lg:px-10 py-6 lg:py-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-center">
              <div className="lg:col-span-7 flex flex-col justify-center">
                {siteBranding.heroEyebrow && (
                  <p className="text-[11px] font-mono uppercase tracking-widest text-zinc-600 dark:text-zinc-400 mb-2.5">
                    {siteBranding.heroEyebrow}
                  </p>
                )}
                <h1 className="font-serif font-semibold text-2xl sm:text-3xl lg:text-4xl text-zinc-950 dark:text-zinc-50 tracking-tight leading-[1.14] text-balance max-w-xl">
                  {siteBranding.heroHeadline ||
                    DEFAULT_SITE_BRANDING.heroHeadline}
                </h1>
                {siteBranding.heroDescription && (
                  <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-lg">
                    {siteBranding.heroDescription}
                  </p>
                )}
              </div>

              <div className="lg:col-span-5">
                <HeroAdSlot
                  ad={heroAd}
                  isAdmin={isAdmin}
                  onConfigureAd={() => {
                    setModerationTab('ad');
                    setModerationAdSlot('hero_top_right');
                    setModerationOpen(true);
                  }}
                />
              </div>
            </div>

            {/* 4-Column Operational Utility Strip */}
            <div className="mt-6 pt-5 border-t border-zinc-200 dark:border-zinc-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              <div>
                <p className="text-xs text-zinc-600 dark:text-zinc-400 mb-1">Imported API Titles</p>
                <p className="font-mono text-xl font-medium tabular-nums text-zinc-950 dark:text-zinc-50">
                  {catalogLoading
                    ? '—'
                    : (
                        Math.max(
                          apiItems.filter((i) => i.mediaType === 'movie').length,
                          totalMovieCount
                        ) +
                        Math.max(
                          apiItems.filter((i) => i.mediaType === 'tv').length,
                          totalTvCount
                        ) +
                        submittedTitles.length
                      ).toLocaleString()}
                </p>
              </div>

              <div>
                <p className="text-xs text-zinc-600 dark:text-zinc-400 mb-1">Submission Policy</p>
                <p className="font-mono text-sm font-medium tabular-nums text-zinc-900 dark:text-zinc-100 pt-1.5">
                  Max {linkSettings.maxLinksPerTitle}/domain · {linkSettings.allowedDomains.length} domains
                </p>
              </div>

              <div>
                <p className="text-xs text-zinc-600 dark:text-zinc-400 mb-1">Live Catalog APIs</p>
                <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200 pt-1.5">
                  {apiSources.length > 0
                    ? apiSources.join(' · ')
                    : 'TMDB Movies · TVMaze'}
                </p>
              </div>

              <div className="flex flex-col justify-between">
                <p className="text-xs text-zinc-600 dark:text-zinc-400 mb-1">
                  Member Tier{user ? ` · ${MEMBER_ROLE_LABELS[currentRole]}` : ''}
                </p>
                {user ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setProfileModalHandle(user.handle)}
                      title={`View @${user.handle}'s profile`}
                      className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-900 dark:text-zinc-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors truncate max-w-[160px] cursor-pointer"
                    >
                      <User className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0" aria-hidden="true" />
                      <span className="truncate">@{user.handle}</span>
                    </button>
                    <div className="flex flex-wrap items-center gap-3 shrink-0">
                      {!authStatus.hasAdmin &&
                        !authStatus.envPasscodeConfigured &&
                        !isAdmin && (
                          <button
                            type="button"
                            onClick={handleClaimAdmin}
                            className="text-xs font-medium text-amber-600 dark:text-amber-400 hover:text-amber-500 dark:hover:text-amber-300 underline underline-offset-2 cursor-pointer whitespace-nowrap"
                          >
                            Claim Admin
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() => setProfileModalHandle(user.handle)}
                        className="text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:text-blue-600 dark:hover:text-blue-300 cursor-pointer whitespace-nowrap"
                      >
                        Profile
                      </button>
                      {isTrustedSubmitter && (
                        <button
                          type="button"
                          onClick={() => {
                            setTypeFilter('teamchat');
                            setGenreFilter('all');
                            catalogSectionRef.current?.scrollIntoView({
                              behavior: 'smooth',
                            });
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 dark:hover:text-emerald-300 cursor-pointer whitespace-nowrap"
                        >
                          <MessagesSquare className="w-3.5 h-3.5" aria-hidden="true" />
                          Team Chat
                          {teamMessageCount > 0 ? ` (${teamMessageCount})` : ''}
                        </button>
                      )}
                      {isModerator && (
                        <button
                          type="button"
                          onClick={() => {
                            setModerationTab('queue');
                            setModerationOpen(true);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 cursor-pointer whitespace-nowrap"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          {isAdmin ? 'Admin Console' : `Verify (${pendingLinkCount})`}
                        </button>
                      )}
                      {isModerator && reportedLinkCount > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setModerationTab('reports');
                            setModerationOpen(true);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400 hover:text-amber-500 dark:hover:text-amber-300 cursor-pointer whitespace-nowrap"
                        >
                          <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                          Reports ({reportedLinkCount})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleSignOut}
                        className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer whitespace-nowrap"
                      >
                        <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                        Log out
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="pt-0.5 flex flex-wrap items-center gap-4">
                    <button
                      type="button"
                      onClick={() => openAuthModal('login')}
                      className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline underline-offset-4 cursor-pointer whitespace-nowrap"
                    >
                      Log In
                    </button>
                    <button
                      type="button"
                      onClick={() => openAuthModal('signup')}
                      className="text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50 underline underline-offset-4 cursor-pointer whitespace-nowrap"
                    >
                      {!authStatus.hasAdmin ? 'Create Account / Setup Admin' : 'Create Account'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Catalog Exploration Section */}
        <section
          id="catalog"
          ref={catalogSectionRef}
          className="bg-white/45 dark:bg-zinc-900/20 border-b border-zinc-200 dark:border-zinc-800/90 py-12 lg:py-16"
        >
          <div className="max-w-[1440px] mx-auto px-6 lg:px-10">
            {user && authToken && (
              <div className="mb-8">
                <MemberChatBox
                  user={user}
                  role={currentRole}
                  authToken={authToken}
                  isAdmin={isAdmin}
                  onOpenUserProfile={(handle) => setProfileModalHandle(handle)}
                  onToast={showToast}
                />
              </div>
            )}
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
              <div>
                <h2 className="font-serif text-2xl lg:text-3xl font-semibold text-zinc-950 dark:text-zinc-50 tracking-tight">
                  {typeFilter === 'countdown'
                    ? 'TV Episode Countdown'
                    : typeFilter === 'livetv'
                      ? 'Live TV Streams'
                      : typeFilter === 'forum'
                        ? 'Community Forum'
                        : typeFilter === 'teamchat'
                          ? 'Team Chat'
                          : 'Movies & Television Catalog'}
                </h2>
                {typeFilter !== 'livetv' && (
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
                    {typeFilter === 'countdown'
                      ? 'Upcoming broadcast and streaming episodes from TVMaze with live countdowns — click any show for details or submit a link.'
                      : typeFilter === 'forum'
                        ? 'Discuss General, TV, Movies, and Live TV topics. Guests can read all threads; logged-in members can post and reply.'
                        : typeFilter === 'teamchat'
                          ? 'Private messaging space for Admins, Moderators, and Approved Submitters.'
                          : isUsingServerMovieCatalog
                            ? `Showing ${visibleItems.length.toLocaleString()} of ${movieCatalogTotal.toLocaleString()} movies — click any title to view details or submit a link.`
                            : isUsingServerTvCatalog
                              ? `Showing ${visibleItems.length.toLocaleString()} of ${tvCatalogTotal.toLocaleString()} TV shows — click any title to view details or submit a link.`
                              : 'Click any title to view full details or submit community links.'}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 self-start md:self-auto">
                {typeFilter === 'livetv' && isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setModerationTab('livetv');
                      setModerationOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    Manage Live TV
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSubmitPreselected(null);
                    setSubmitInitialMode('new');
                    setSubmitInitialLinkType('stream');
                    setSubmitModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Add Movie / TV Show
                </button>
                <button
                  type="button"
                  onClick={() =>
                    typeFilter === 'countdown'
                      ? loadCountdown(true)
                      : loadCatalog(true)
                  }
                  disabled={
                    typeFilter === 'countdown'
                      ? countdownLoading
                      : catalogLoading
                  }
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      (
                        typeFilter === 'countdown'
                          ? countdownLoading
                          : catalogLoading
                      )
                        ? 'animate-spin'
                        : ''
                    }`}
                    aria-hidden="true"
                  />
                  {typeFilter === 'countdown'
                    ? 'Refresh Countdown'
                    : 'Refresh API Catalog'}
                </button>
              </div>
            </div>

            {/* Filter & Search Toolbar */}
            <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 mb-8 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div
                className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 overflow-x-auto shrink-0"
                role="tablist"
                aria-label="Filter catalog by media type"
              >
                {(
                  [
                    {
                      id: 'movie',
                      label:
                        totalMovieCount > 0
                          ? `Movies (${totalMovieCount.toLocaleString()})`
                          : 'Movies',
                    },
                    {
                      id: 'tv',
                      label:
                        totalTvCount > 0
                          ? `TV Shows (${totalTvCount.toLocaleString()})`
                          : 'TV Shows',
                    },
                    ...(isTrustedSubmitter
                      ? [
                          {
                            id: 'teamchat' as const,
                            label:
                              teamMessageCount > 0
                                ? `Team Chat (${teamMessageCount})`
                                : 'Team Chat',
                          },
                        ]
                      : []),
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={typeFilter === tab.id}
                    onClick={() => {
                      setTypeFilter(tab.id);
                      setGenreFilter('all');
                      setVisibleCount(24);
                      setCountdownVisibleCount(40);
                      setLiveTvVisibleCount(9);
                    }}
                    className={`px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      typeFilter === tab.id
                        ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1 lg:max-w-2xl justify-end">
                <div className="relative flex-1 min-w-[220px]">
                  <Search
                    className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      typeFilter === 'countdown'
                        ? 'Search countdown shows, episodes, or networks...'
                        : typeFilter === 'livetv'
                          ? 'Search Live TV channels or categories...'
                          : typeFilter === 'forum'
                            ? 'Search forum topics or posts...'
                            : typeFilter === 'teamchat'
                              ? 'Search team messages or senders...'
                              : 'Search live movie & TV APIs...'
                    }
                    aria-label="Search movies and TV shows"
                    className="w-full pl-9 pr-8 py-2 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {typeFilter !== 'teamchat' && (
                  <select
                    value={genreFilter}
                    onChange={(e) => setGenreFilter(e.target.value)}
                    aria-label={
                      typeFilter === 'livetv' || typeFilter === 'forum'
                        ? 'Filter by category'
                        : 'Filter by genre'
                    }
                    className="px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="all">
                      {typeFilter === 'livetv' || typeFilter === 'forum'
                        ? 'All Categories'
                        : 'All Genres'}
                    </option>
                    {availableGenres.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                )}

                {typeFilter === 'forum' || typeFilter === 'teamchat' ? null : typeFilter === 'countdown' ? (
                  <>
                    <select
                      value={countdownSource}
                      onChange={(e) => {
                        setCountdownSource(
                          e.target.value as CountdownSourceFilter
                        );
                        setCountdownVisibleCount(40);
                      }}
                      aria-label="Filter countdown by source"
                      className="px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                    >
                      <option value="all">All Sources</option>
                      <option value="tv">TV Networks</option>
                      <option value="web">Web / Streaming</option>
                    </select>

                    <select
                      value={countdownFilter}
                      onChange={(e) => {
                        setCountdownFilter(
                          e.target.value as CountdownShowFilter
                        );
                        setCountdownVisibleCount(40);
                      }}
                      aria-label="Filter countdown by show popularity"
                      className="px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                    >
                      <option value="all">All Shows</option>
                      <option value="popular">Popular Shows</option>
                    </select>
                  </>
                ) : (
                  <select
                    value={sortMode}
                    onChange={(e) => setSortMode(e.target.value as SortMode)}
                    aria-label="Sort catalog"
                    className="px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="featured">Recently Linked &amp; Featured</option>
                    <option value="year">Newest Year</option>
                    <option value="rating">Highest Rated</option>
                    <option value="links">Most Community Links</option>
                  </select>
                )}
              </div>
            </div>

            {typeFilter === 'teamchat' && isTrustedSubmitter && user && authToken ? (
              <TeamChatSection
                user={user}
                role={currentRole}
                authToken={authToken}
                searchQuery={searchQuery}
                onOpenUserProfile={(handle) => setProfileModalHandle(handle)}
                onCountChange={setTeamMessageCount}
                onToast={showToast}
              />
            ) : typeFilter === 'forum' ? (
              <ForumSection
                threads={forumThreads}
                selectedCategory={genreFilter}
                searchQuery={searchQuery}
                user={user}
                role={currentRole}
                authToken={authToken}
                onSelectCategory={(cat) => setGenreFilter(cat)}
                onOpenAuth={openAuthModal}
                onOpenUserProfile={(handle) => setProfileModalHandle(handle)}
                onThreadsChanged={() => refreshCommunity()}
                onToast={showToast}
              />
            ) : typeFilter === 'livetv' ? (
              <LiveTvSection
                channels={filteredLiveTvChannels}
                visibleCount={liveTvVisibleCount}
                isAdmin={isAdmin}
                liveTvAd={liveTvAd}
                onLoadMore={() => setLiveTvVisibleCount((prev) => prev + 9)}
                onOpenAdminLiveTv={() => {
                  setModerationTab('livetv');
                  setModerationOpen(true);
                }}
                onConfigureAd={() => {
                  setModerationTab('ad');
                  setModerationAdSlot('livetv_728x90');
                  setModerationOpen(true);
                }}
              />
            ) : typeFilter === 'countdown' ? (
              <>
                <TvCountdownSection
                  items={visibleCountdownItems}
                  loading={countdownLoading}
                  error={countdownError}
                  linksByMediaKey={linksByMediaKey}
                  onRetry={() => loadCountdown(true)}
                  onResetFilters={() => {
                    setSearchQuery('');
                    setGenreFilter('all');
                    setCountdownSource('all');
                    setCountdownFilter('all');
                  }}
                  onSelectShow={(show) => setSelectedTitle(show)}
                  onSubmitLinkForEpisode={(item) => {
                    setSubmitPreselected(item.show);
                    setSubmitInitialMode('existing');
                    setSubmitInitialLinkType('stream');
                    setSubmitModalOpen(true);
                  }}
                />

                {!countdownLoading &&
                  filteredCountdownItems.length > visibleCountdownItems.length && (
                    <div className="mt-8 flex items-center justify-center">
                      <button
                        type="button"
                        onClick={() =>
                          setCountdownVisibleCount((prev) => prev + 40)
                        }
                        className="px-6 py-3 text-sm font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer"
                      >
                        Load More Upcoming Episodes (
                        {filteredCountdownItems.length -
                          visibleCountdownItems.length}{' '}
                        remaining)
                      </button>
                    </div>
                  )}
              </>
            ) : (
              <>
                {catalogError && (
                  <div className="bg-white dark:bg-zinc-900 border border-red-300 dark:border-red-900/70 p-8 text-center mb-8">
                    <p className="text-sm text-red-600 dark:text-red-300 mb-4">{catalogError}</p>
                    <button
                      type="button"
                      onClick={() => loadCatalog(true)}
                      className="px-4 py-2 text-sm font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-white cursor-pointer"
                    >
                      Retry API Import
                    </button>
                  </div>
                )}

                {(catalogLoading ||
                  searchLoading ||
                  (typeFilter === 'movie' &&
                    searchItems === null &&
                    movieCatalogLoading &&
                    movieCatalogItems.length === 0) ||
                  (typeFilter === 'tv' &&
                    searchItems === null &&
                    tvCatalogLoading &&
                    tvCatalogItems.length === 0)) && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 lg:gap-4">
                    {Array.from({ length: 12 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden"
                      >
                        <div className="aspect-[2/3] bg-zinc-200 dark:bg-zinc-800" />
                        <div className="p-3 space-y-2">
                          <div className="h-3 w-16 bg-zinc-200 dark:bg-zinc-800" />
                          <div className="h-4 w-3/4 bg-zinc-300 dark:bg-zinc-700" />
                          <div className="h-3 w-1/2 bg-zinc-200 dark:bg-zinc-800" />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {!catalogLoading &&
                  !searchLoading &&
                  !(
                    typeFilter === 'movie' &&
                    searchItems === null &&
                    movieCatalogLoading
                  ) &&
                  !(
                    typeFilter === 'tv' &&
                    searchItems === null &&
                    tvCatalogLoading
                  ) &&
                  visibleItems.length === 0 && (
                  <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-12 text-center">
                    <h3 className="font-serif text-xl font-semibold text-zinc-950 dark:text-zinc-50 mb-2">
                      {typeFilter === 'movie' &&
                      totalMovieCount === 0 &&
                      searchItems === null &&
                      genreFilter === 'all'
                        ? 'No TMDB movies synced yet'
                        : 'No matching titles found'}
                    </h3>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-md mx-auto mb-6">
                      {typeFilter === 'movie' &&
                      totalMovieCount === 0 &&
                      searchItems === null &&
                      genreFilter === 'all'
                        ? 'Add TMDB_API_KEY to your server .env file and run a TMDB sync in Admin Console → TMDB Movies, or add a movie manually.'
                        : 'Try another search query, clear your genre filter, or add this movie or TV show directly to the community index.'}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-3">
                      {typeFilter === 'movie' &&
                      totalMovieCount === 0 &&
                      searchItems === null &&
                      genreFilter === 'all' ? (
                        isAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setModerationTab('tmdb');
                              setModerationOpen(true);
                            }}
                            className="px-4 py-2 text-sm font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-white cursor-pointer"
                          >
                            Open TMDB Movie Sync
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setGenreFilter('all');
                          }}
                          className="px-4 py-2 text-sm font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 cursor-pointer"
                        >
                          Reset Filters
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSubmitPreselected(null);
                          setSubmitInitialLinkType('stream');
                          setSubmitModalOpen(true);
                        }}
                        className="px-4 py-2 text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 cursor-pointer"
                      >
                        Submit New Title &amp; Link
                      </button>
                    </div>
                  </div>
                )}

                {!catalogLoading && !searchLoading && visibleItems.length > 0 && (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 lg:gap-4">
                      {visibleItems.map((item) => (
                        <MediaCard
                          key={item.mediaKey}
                          item={item}
                          linkCount={linksByMediaKey.get(item.mediaKey)?.length ?? 0}
                          onSelect={(it) => setSelectedTitle(it)}
                        />
                      ))}
                    </div>

                    {isUsingServerMovieCatalog ? (
                      movieCatalogHasMore && (
                        <div className="mt-10 flex items-center justify-center">
                          <button
                            type="button"
                            disabled={movieCatalogLoadingMore}
                            onClick={() =>
                              loadMovieCatalogPage(movieCatalogItems.length, true)
                            }
                            className="px-6 py-3 text-sm font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {movieCatalogLoadingMore
                              ? 'Loading More Movies...'
                              : `Load More Movies (${Math.max(0, movieCatalogTotal - movieCatalogItems.length).toLocaleString()} remaining)`}
                          </button>
                        </div>
                      )
                    ) : isUsingServerTvCatalog ? (
                      tvCatalogHasMore && (
                        <div className="mt-10 flex items-center justify-center">
                          <button
                            type="button"
                            disabled={tvCatalogLoadingMore}
                            onClick={() =>
                              loadTvCatalogPage(tvCatalogItems.length, true)
                            }
                            className="px-6 py-3 text-sm font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {tvCatalogLoadingMore
                              ? 'Loading More TV Shows...'
                              : `Load More TV Shows (${Math.max(0, tvCatalogTotal - tvCatalogItems.length).toLocaleString()} remaining)`}
                          </button>
                        </div>
                      )
                    ) : (
                      filteredItems.length > visibleItems.length && (
                        <div className="mt-10 flex items-center justify-center">
                          <button
                            type="button"
                            onClick={() => setVisibleCount((prev) => prev + 24)}
                            className="px-6 py-3 text-sm font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer"
                          >
                            Load More Titles ({filteredItems.length - visibleItems.length} remaining)
                          </button>
                        </div>
                      )
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </section>
      </main>

      {/* Clean Minimal Footer */}
      <footer className="relative z-10 border-t border-zinc-200 dark:border-zinc-800/90 bg-white/85 dark:bg-zinc-950/75 py-8">
        <div className="max-w-[1440px] mx-auto px-6 lg:px-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-zinc-600 dark:text-zinc-400">
          <div className="flex items-center gap-3">
            <span className="font-serif text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {siteBranding.siteTitle || 'CineArchive'}
            </span>
            {siteBranding.footerText && (
              <>
                <span aria-hidden="true">·</span>
                <span>{siteBranding.footerText}</span>
              </>
            )}
          </div>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => {
                setSubmitPreselected(null);
                setSubmitInitialLinkType('stream');
                setSubmitModalOpen(true);
              }}
              className="text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50 font-medium cursor-pointer"
            >
              Submit a Link
            </button>
            {isModerator && (
              <button
                type="button"
                onClick={() => {
                  setModerationTab('queue');
                  setModerationOpen(true);
                }}
                className="text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50 font-medium cursor-pointer"
              >
                {isAdmin ? 'Admin Console' : 'Verification Queue'}
              </button>
            )}
            {user ? (
              <>
                <button
                  type="button"
                  onClick={() => setProfileModalHandle(user.handle)}
                  className="text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50 font-medium cursor-pointer"
                >
                  My Profile
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50 cursor-pointer"
                >
                  Log Out
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => openAuthModal('login')}
                  className="text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50 cursor-pointer"
                >
                  Log In
                </button>
                <button
                  type="button"
                  onClick={() => openAuthModal('signup')}
                  className="text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-zinc-50 font-medium cursor-pointer"
                >
                  Create Account
                </button>
              </>
            )}
          </div>
        </div>
      </footer>

      {/* Modals */}
      <TitleDetailModal
        item={selectedTitle}
        links={
          selectedTitle
            ? linksByMediaKey.get(selectedTitle.mediaKey) ?? []
            : []
        }
        titleLinkCount={
          selectedTitle
            ? Math.max(
                titleCounters.get(selectedTitle.mediaKey) ?? 0,
                totalLinksCountByMediaKey.get(selectedTitle.mediaKey) ?? 0
              )
            : 0
        }
        userLinkCount={userLinkCount}
        linkSettings={linkSettings}
        modalAd={modalAd}
        voteCounts={voteCounts}
        userVotes={userVotes}
        user={user}
        role={currentRole}
        onClose={() => setSelectedTitle(null)}
        onOpenAuth={openAuthModal}
        onConfigureAd={() => {
          setModerationTab('ad');
          setModerationAdSlot('modal_320x100');
          setModerationOpen(true);
        }}
        onConfigureHostOrder={() => {
          setModerationTab('policy');
          setModerationOpen(true);
        }}
        onAddLink={handleAddLink}
        onToggleVote={handleToggleVote}
        onLinkClick={handleRecordLinkClick}
        onSelectUserProfile={(handle) => setProfileModalHandle(handle)}
        onModerateLink={handleModerateLink}
        onDeleteLink={handleDeleteLink}
        onReportLink={handleOpenReportModal}
        onDeleteSubmittedTitle={handleDeleteSubmittedTitle}
      />

      <SubmitModal
        isOpen={submitModalOpen}
        initialMode={submitInitialMode}
        user={user}
        role={currentRole}
        catalogItems={allCombinedItems}
        mediaLinks={mediaLinks}
        preselectedTarget={submitPreselected}
        initialLinkType={submitInitialLinkType}
        linkSettings={linkSettings}
        titleCounters={titleCounters}
        linksCountByMediaKey={totalLinksCountByMediaKey}
        userLinkCount={userLinkCount}
        onClose={() => setSubmitModalOpen(false)}
        onOpenAuth={openAuthModal}
        onSubmitLinkToExisting={handleAddLink}
        onSubmitNewTitle={handleAddNewTitle}
      />

      <ModerationConsoleModal
        isOpen={moderationOpen}
        initialTab={moderationTab}
        initialAdSlot={moderationAdSlot}
        authToken={authToken}
        currentUserId={user?.uid ?? ''}
        currentRole={currentRole}
        links={mediaLinks}
        reports={linkReports}
        members={allMembers}
        linkSettings={linkSettings}
        siteBranding={siteBranding}
        heroAd={heroAd}
        modalAd={modalAd}
        liveTvAd={liveTvAd}
        liveTvChannels={liveTvChannels}
        onCatalogRefresh={() => loadCatalog(true)}
        onBackupRestored={async ({ sessionValid }) => {
          if (!sessionValid) {
            setAuthToken(null);
            setUser(null);
            setUserLinkCount(0);
            setAllMembers([]);
            setLinkReports([]);
            setModerationOpen(false);
            await Promise.all([
              refreshAuthStatus(),
              refreshCommunity(null),
              loadCatalog(true),
            ]);
            showToast(
              'Site backup restored. Please log in with an admin account from the restored backup.'
            );
            openAuthModal('login');
            return;
          }
          await Promise.all([
            refreshAuthStatus(),
            refreshCommunity(authToken),
            refreshMembers(authToken),
            loadCatalog(true),
          ]);
          showToast('Site backup restored successfully.');
        }}
        onClose={() => setModerationOpen(false)}
        onModerateLink={handleModerateLink}
        onDeleteLink={handleDeleteLink}
        onDismissReports={handleDismissReports}
        onUpdateMemberRole={handleUpdateMemberRole}
        onSaveLinkSettings={handleSaveLinkSettings}
        onSaveSiteBranding={handleSaveSiteBranding}
        onSaveAdSlot={handleSaveAdSlot}
        onCreateLiveTvChannel={handleCreateLiveTvChannel}
        onBulkImportLiveTvChannels={handleBulkImportLiveTvChannels}
        onUpdateLiveTvChannel={handleUpdateLiveTvChannel}
        onDeleteLiveTvChannel={handleDeleteLiveTvChannel}
      />

      <ReportLinkModal
        link={reportTargetLink}
        onClose={() => setReportTargetLink(null)}
        onSubmitReport={handleSubmitReport}
      />

      <AuthModal
        isOpen={authModalOpen}
        initialMode={authInitialMode}
        authStatus={authStatus}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
      />

      <UserProfileModal
        targetHandle={profileModalHandle}
        authToken={authToken}
        currentUser={user}
        currentRole={currentRole}
        onClose={() => setProfileModalHandle(null)}
        onOpenTitle={handleOpenTitleFromProfile}
        onLinkClick={handleRecordLinkClick}
        onOpenSubmit={() => {
          setSubmitPreselected(null);
          setSubmitInitialMode('existing');
          setSubmitInitialLinkType('stream');
          setSubmitModalOpen(true);
        }}
        onDeleteLink={handleDeleteLink}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 right-6 z-50 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 px-4 py-3 text-sm shadow-2xl flex items-center gap-3 border border-zinc-300 dark:border-zinc-700"
        >
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss message"
            className="text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
