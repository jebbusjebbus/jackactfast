export type MediaType = 'movie' | 'tv';
export type SourceApi = 'itunes' | 'tvmaze' | 'tmdb' | 'community';
export type LinkCategory = 'stream' | 'trailer' | 'official' | 'review' | 'archive';
export type MemberRole =
  | 'submitter'
  | 'approved_submitter'
  | 'moderator'
  | 'admin';
export type VerificationStatus = 'pending' | 'verified' | 'rejected';

export interface AuthUser {
  uid: string;
  handle: string;
  role: MemberRole;
}

export interface AuthStatus {
  hasAdmin: boolean;
  envPasscodeConfigured: boolean;
}

export interface LinkSettingsRecord {
  allowedDomains: string[];
  maxLinksPerTitle: number;
  maxLinksPerUser: number;
  updatedBy?: string;
  updatedAt?: unknown;
}

export type AdSlotId = 'hero_top_right' | 'modal_320x100' | 'livetv_728x90';

export interface HeroAdRecord {
  imageUrl: string;
  targetUrl: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  updatedBy?: string;
  updatedAt?: number;
}

export interface SiteBrandingRecord {
  siteTitle: string;
  siteLogoUrl: string;
  heroEyebrow: string;
  heroHeadline: string;
  heroDescription: string;
  footerText: string;
  updatedBy?: string;
  updatedAt?: number;
}

export interface MediaLinkCounterRecord {
  mediaKey: string;
  count: number;
  lastLinkId: string;
  visibility: 'public';
  updatedAt?: unknown;
}

export interface MemberProfileRecord {
  uid: string;
  handle: string;
  displayName: string;
  role: MemberRole;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CatalogItem {
  mediaKey: string;
  externalId: string;
  sourceApi: SourceApi;
  mediaType: MediaType;
  title: string;
  releaseYear: number;
  genre: string;
  genres: string[];
  rating: number | null;
  runtimeMinutes: number | null;
  creatorOrNetwork: string;
  description: string;
  posterUrl: string;
  externalUrl: string;
  previewUrl: string;
  authorId?: string;
  authorName?: string;
  submittedDocId?: string;
}

export interface SubmittedTitleRecord {
  id: string;
  title: string;
  mediaType: MediaType;
  releaseYear: number;
  genre: string;
  description: string;
  posterUrl: string;
  creatorOrNetwork: string;
  sourceApi: SourceApi;
  externalId: string;
  visibility: 'public';
  authorId: string;
  authorName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MediaLinkRecord {
  id: string;
  mediaKey: string;
  mediaTitle: string;
  mediaType: MediaType;
  mediaPosterUrl: string;
  mediaYear: number;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  episodeTitle?: string;
  url: string;
  domain: string;
  linkType: LinkCategory;
  label: string;
  notes: string;
  verificationStatus: VerificationStatus;
  verifiedBy: string;
  verifiedByName: string;
  moderationNote: string;
  visibility: 'public';
  authorId: string;
  authorName: string;
  clickCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TvEpisodeItem {
  id: number;
  season: number;
  number: number;
  name: string;
  airdate: string;
  runtime: number | null;
}

export interface TvSeasonGroup {
  seasonNumber: number;
  episodes: TvEpisodeItem[];
}

export interface LinkVoteRecord {
  id: string;
  linkId: string;
  authorId: string;
  visibility: 'public';
  createdAt?: unknown;
}

export type ReportReason =
  | 'broken'
  | 'wrong_media'
  | 'spam'
  | 'duplicate'
  | 'other';

export interface LinkReportRecord {
  id: string;
  linkId: string;
  reason: string;
  details: string;
  reporterId: string;
  reporterName: string;
  createdAt: number;
}

export type CountdownSourceFilter = 'all' | 'tv' | 'web';
export type CountdownShowFilter = 'all' | 'popular';

export interface TvCountdownItem {
  episodeId: number;
  episodeName: string;
  season: number;
  number: number;
  airdate: string;
  airtime: string;
  airstamp: string;
  runtime: number | null;
  sourceType: 'tv' | 'web';
  channelName: string;
  countryCode: string;
  language: string;
  weight: number;
  episodeUrl: string;
  show: CatalogItem;
}

export interface TvMazeSyncStatus {
  totalSyncedShows: number;
  nextPage: number;
  completed: boolean;
  lastSyncedAt: number;
  syncing: boolean;
  currentPage: number | null;
  pagesProcessedThisRun: number;
  showsAddedThisRun: number;
  lastError: string | null;
}

export interface TmdbSyncStatus {
  tmdbConfigured: boolean;
  totalSyncedMovies: number;
  mode: 'popular' | 'year';
  currentYear: number;
  nextPage: number;
  completed: boolean;
  lastSyncedAt: number;
  syncing: boolean;
  activeYear: number | null;
  activePage: number | null;
  pagesProcessedThisRun: number;
  moviesAddedThisRun: number;
  lastError: string | null;
}

export type LiveStreamFormat = 'auto' | 'hls' | 'mpegts';

export interface LiveTvChannelRecord {
  id: string;
  name: string;
  streamUrl: string;
  streamFormat: LiveStreamFormat;
  category: string;
  logoUrl: string;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export type ForumCategory = 'General' | 'TV' | 'Movies' | 'Live TV';

export const FORUM_CATEGORIES: ForumCategory[] = [
  'General',
  'TV',
  'Movies',
  'Live TV',
];

export interface ForumThreadRecord {
  id: string;
  category: ForumCategory;
  title: string;
  body: string;
  authorId: string;
  authorHandle: string;
  authorRole: MemberRole;
  isPinned: boolean;
  isLocked: boolean;
  replyCount: number;
  lastActivityAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface ForumReplyRecord {
  id: string;
  threadId: string;
  body: string;
  authorId: string;
  authorHandle: string;
  authorRole: MemberRole;
  createdAt: number;
  updatedAt: number;
}

export interface UserProfilePayload {
  profile: {
    uid: string;
    handle: string;
    role: MemberRole;
    createdAt: number;
  };
  links: MediaLinkRecord[];
  voteCounts: Record<string, number>;
  stats: {
    totalLinks: number;
    verifiedLinks: number;
    pendingLinks: number;
    rejectedLinks: number;
    totalClicks: number;
    totalUpvotes: number;
    forumThreadsCount: number;
  };
}

export interface TeamMessageRecord {
  id: string;
  body: string;
  authorId: string;
  authorHandle: string;
  authorRole: MemberRole;
  createdAt: number;
  updatedAt: number;
}

export interface TeamMemberSummary {
  uid: string;
  handle: string;
  role: MemberRole;
  createdAt: number;
}

export interface SiteBackupSummary {
  users: number;
  linkSettings: number;
  siteBranding: number;
  adSlots: number;
  submittedTitles: number;
  mediaLinks: number;
  linkVotes: number;
  linkReports: number;
  liveTvChannels: number;
  forumThreads: number;
  forumReplies: number;
  teamMessages: number;
  tvMazeCatalog: number;
  tmdbMovieCatalog: number;
}

export interface SiteBackupPayload {
  format: 'cinearchive-backup';
  version: 1;
  createdAt: number;
  siteTitle?: string;
  includeCatalog?: boolean;
  counts?: Partial<SiteBackupSummary>;
  tables: Record<string, unknown>;
}

export interface MemberChatMessageRecord {
  id: string;
  body: string;
  authorId: string;
  authorHandle: string;
  authorRole: MemberRole;
  createdAt: number;
}




