import type {
  AdSlotId,
  AuthStatus,
  AuthUser,
  CatalogItem,
  ForumCategory,
  ForumReplyRecord,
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
  MemberChatMessageRecord,
  MemberProfileRecord,
  MemberRole,
  SiteBrandingRecord,
  SubmittedTitleRecord,
  CountdownShowFilter,
  CountdownSourceFilter,
  SiteBackupPayload,
  SiteBackupSummary,
  TeamMemberSummary,
  TeamMessageRecord,
  TmdbSyncStatus,
  TvCountdownItem,
  TvMazeSyncStatus,
  TvSeasonGroup,
  UserProfilePayload,
  VerificationStatus,
} from '../types/media';

export function formatSeasonEpisodeTag(
  link: Pick<MediaLinkRecord, 'seasonNumber' | 'episodeNumber' | 'episodeTitle'>
): string | null {
  if (link.seasonNumber && link.episodeNumber) {
    const titlePart = link.episodeTitle ? ` — ${link.episodeTitle}` : '';
    return `S${link.seasonNumber} · E${link.episodeNumber}${titlePart}`;
  }
  if (link.seasonNumber) {
    return `Season ${link.seasonNumber}`;
  }
  return null;
}

export const MEMBER_ROLE_LABELS: Record<MemberRole, string> = {
  submitter: 'Submitter',
  approved_submitter: 'Approved Submitter',
  moderator: 'Moderator',
  admin: 'Admin',
};

export interface CommunitySnapshot {
  settings: LinkSettingsRecord;
  branding?: SiteBrandingRecord;
  heroAd?: HeroAdRecord;
  modalAd?: HeroAdRecord;
  liveTvAd?: HeroAdRecord;
  titles: SubmittedTitleRecord[];
  links: MediaLinkRecord[];
  votes: LinkVoteRecord[];
  reports?: LinkReportRecord[];
  titleCounts: Record<string, number>;
  userLinkCount: number;
  onlineCount?: number;
  liveTvChannels?: LiveTvChannelRecord[];
  forumThreads?: ForumThreadRecord[];
  teamMessageCount?: number;
}

export interface AuthSessionResponse {
  token: string;
  user: AuthUser;
  userLinkCount: number;
}

async function apiRequest<T>(
  url: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  const res = await fetch(url, {
    method: options.method || 'GET',
    credentials: 'same-origin',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg =
      typeof data['error'] === 'string'
        ? data['error']
        : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  return apiRequest<AuthStatus>('/api/auth/status');
}

export async function restoreAuthSession(): Promise<{
  authenticated: boolean;
  token: string | null;
  user: AuthUser | null;
  userLinkCount: number;
}> {
  return apiRequest<{
    authenticated: boolean;
    token: string | null;
    user: AuthUser | null;
    userLinkCount: number;
  }>('/api/auth/session');
}

export async function logoutSession(): Promise<void> {
  await apiRequest<{ ok: boolean }>('/api/auth/logout', {
    method: 'POST',
  });
}

export async function signupWithHandle(input: {
  handle: string;
  password: string;
  claimAdmin?: boolean;
  adminPasscode?: string;
}): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>('/api/auth/signup', {
    method: 'POST',
    body: input,
  });
}

export async function loginWithHandle(input: {
  handle: string;
  password: string;
}): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>('/api/auth/login', {
    method: 'POST',
    body: input,
  });
}

export async function fetchCurrentUser(token: string): Promise<{
  user: AuthUser;
  userLinkCount: number;
}> {
  return apiRequest<{ user: AuthUser; userLinkCount: number }>('/api/auth/me', {
    token,
  });
}

export async function claimAdminRole(
  token: string,
  adminPasscode = ''
): Promise<{ user: AuthUser }> {
  return apiRequest<{ user: AuthUser }>('/api/auth/claim-admin', {
    method: 'POST',
    token,
    body: { adminPasscode },
  });
}

export async function fetchCommunitySnapshot(
  token?: string | null
): Promise<CommunitySnapshot> {
  return apiRequest<CommunitySnapshot>('/api/community', { token });
}

const VISITOR_STORAGE_KEY = 'cinearchive_visitor_id';

function randomPresenceToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return `${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
}

export function createPresenceTabId(): string {
  return `tab_${randomPresenceToken()}`.slice(0, 48);
}

export function getOrCreateVisitorId(): string {
  try {
    const existing = window.localStorage.getItem(VISITOR_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const created = `vis_${randomPresenceToken()}`.slice(0, 48);
    window.localStorage.setItem(VISITOR_STORAGE_KEY, created);
    return created;
  } catch {
    return `vis_${randomPresenceToken()}`.slice(0, 48);
  }
}

export async function pingPresence(
  tabId: string,
  visitorId: string,
  token?: string | null
): Promise<number> {
  const res = await apiRequest<{ onlineCount: number }>('/api/presence/ping', {
    method: 'POST',
    token,
    body: { tabId, visitorId },
  });
  return typeof res.onlineCount === 'number' ? res.onlineCount : 1;
}

export function leavePresence(tabId: string): void {
  const payload = JSON.stringify({ tabId });
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const sent = navigator.sendBeacon(
        '/api/presence/leave',
        new Blob([payload], { type: 'application/json' })
      );
      if (sent) return;
    }
  } catch {
    // Fallback to keepalive fetch
  }
  fetch('/api/presence/leave', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    keepalive: true,
  }).catch(() => {
    // Ignore unload errors
  });
}

export async function fetchTvEpisodes(
  externalId: string,
  sourceApi?: 'itunes' | 'tvmaze' | 'tmdb' | 'community',
  forceRefresh = false
): Promise<TvSeasonGroup[]> {
  let cleanId = externalId;
  if (sourceApi === 'tmdb' || externalId.startsWith('tmdb_')) {
    const numMatch = externalId.match(/(\d{1,10})$/);
    if (!numMatch) return [];
    cleanId = `tmdb_tv_${numMatch[1]}`;
  } else {
    cleanId = externalId.replace(/^tvmaze_/, '');
  }
  const res = await apiRequest<{ seasons?: TvSeasonGroup[] }>(
    `/api/tv/${encodeURIComponent(cleanId)}/episodes${forceRefresh ? '?refresh=1' : ''}`
  );
  return Array.isArray(res.seasons) ? res.seasons : [];
}

export async function fetchTvCountdown(options?: {
  source?: CountdownSourceFilter;
  filter?: CountdownShowFilter;
  refresh?: boolean;
}): Promise<{
  items: TvCountdownItem[];
  totalCount: number;
  fetchedAt: number;
  cached: boolean;
}> {
  const params = new URLSearchParams();
  params.set('source', options?.source ?? 'all');
  params.set('filter', options?.filter ?? 'all');
  if (options?.refresh) {
    params.set('refresh', '1');
  }
  return apiRequest<{
    items: TvCountdownItem[];
    totalCount: number;
    fetchedAt: number;
    cached: boolean;
  }>(`/api/tv/countdown?${params.toString()}`);
}

export async function fetchTvCatalogPage(options: {
  offset?: number;
  limit?: number;
  genre?: string;
  sort?: 'featured' | 'year' | 'rating' | 'links';
}): Promise<{
  items: CatalogItem[];
  totalCount: number;
  genres: string[];
  hasMore: boolean;
}> {
  const params = new URLSearchParams();
  params.set('offset', String(options.offset ?? 0));
  params.set('limit', String(options.limit ?? 48));
  if (options.genre && options.genre !== 'all') {
    params.set('genre', options.genre);
  }
  if (options.sort) {
    params.set('sort', options.sort);
  }
  return apiRequest<{
    items: CatalogItem[];
    totalCount: number;
    genres: string[];
    hasMore: boolean;
  }>(`/api/tv/catalog?${params.toString()}`);
}

export async function fetchMovieCatalogPage(options: {
  offset?: number;
  limit?: number;
  genre?: string;
  sort?: 'featured' | 'year' | 'rating' | 'links';
}): Promise<{
  items: CatalogItem[];
  totalCount: number;
  genres: string[];
  hasMore: boolean;
}> {
  const params = new URLSearchParams();
  params.set('offset', String(options.offset ?? 0));
  params.set('limit', String(options.limit ?? 48));
  if (options.genre && options.genre !== 'all') {
    params.set('genre', options.genre);
  }
  if (options.sort) {
    params.set('sort', options.sort);
  }
  return apiRequest<{
    items: CatalogItem[];
    totalCount: number;
    genres: string[];
    hasMore: boolean;
  }>(`/api/movie/catalog?${params.toString()}`);
}

export async function searchTitleDatabase(
  query: string,
  mediaType: 'all' | 'movie' | 'tv' = 'all'
): Promise<{
  items: CatalogItem[];
  source: 'tmdb' | 'fallback';
  tmdbConfigured: boolean;
}> {
  return apiRequest<{
    items: CatalogItem[];
    source: 'tmdb' | 'fallback';
    tmdbConfigured: boolean;
  }>(
    `/api/tmdb/search?q=${encodeURIComponent(query)}&type=${encodeURIComponent(mediaType)}`
  );
}

export async function fetchTmdbTitleDetails(
  mediaType: MediaType,
  externalId: string
): Promise<CatalogItem | null> {
  const match = externalId.match(/(\d{1,10})$/);
  if (!match) return null;
  const res = await apiRequest<{ item?: CatalogItem }>(
    `/api/tmdb/details/${encodeURIComponent(mediaType)}/${encodeURIComponent(match[1])}`
  );
  return res.item ?? null;
}

export interface CreateLinkInput {
  target: Pick<
    CatalogItem,
    'mediaKey' | 'title' | 'mediaType' | 'posterUrl' | 'releaseYear'
  >;
  url: string;
  linkType: LinkCategory;
  label: string;
  notes: string;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  episodeTitle?: string;
}

export async function submitMediaLink(
  token: string,
  input: CreateLinkInput
): Promise<MediaLinkRecord> {
  const res = await apiRequest<{ link: MediaLinkRecord }>('/api/links', {
    method: 'POST',
    token,
    body: input,
  });
  return res.link;
}

export interface CreateTitleWithLinkInput {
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
}

export async function submitNewTitleWithLink(
  token: string,
  input: CreateTitleWithLinkInput
): Promise<{ title: SubmittedTitleRecord; link: MediaLinkRecord | null }> {
  return apiRequest<{ title: SubmittedTitleRecord; link: MediaLinkRecord | null }>(
    '/api/titles',
    {
      method: 'POST',
      token,
      body: input,
    }
  );
}

export async function moderateMediaLink(
  token: string,
  linkId: string,
  verificationStatus: VerificationStatus,
  moderationNote = ''
): Promise<void> {
  await apiRequest<{ ok: boolean }>(
    `/api/links/${encodeURIComponent(linkId)}/moderate`,
    {
      method: 'PATCH',
      token,
      body: { verificationStatus, moderationNote },
    }
  );
}

export async function deleteMediaLink(
  token: string,
  linkId: string
): Promise<void> {
  await apiRequest<{ ok: boolean }>(`/api/links/${encodeURIComponent(linkId)}`, {
    method: 'DELETE',
    token,
  });
}

export async function deleteSubmittedTitle(
  token: string,
  titleId: string
): Promise<void> {
  await apiRequest<{ ok: boolean }>(
    `/api/titles/${encodeURIComponent(titleId)}`,
    {
      method: 'DELETE',
      token,
    }
  );
}

export async function toggleLinkVote(
  token: string,
  linkId: string
): Promise<{ voted: boolean }> {
  return apiRequest<{ voted: boolean }>(
    `/api/links/${encodeURIComponent(linkId)}/vote`,
    {
      method: 'POST',
      token,
    }
  );
}

export async function recordLinkClick(linkId: string): Promise<number> {
  const res = await apiRequest<{ clickCount: number }>(
    `/api/links/${encodeURIComponent(linkId)}/click`,
    {
      method: 'POST',
    }
  );
  return Number(res.clickCount || 0);
}

export async function fetchUserProfile(
  handle: string,
  token?: string | null
): Promise<UserProfilePayload> {
  return apiRequest<UserProfilePayload>(
    `/api/users/${encodeURIComponent(handle)}/profile`,
    {
      token,
    }
  );
}

export async function reportMediaLink(
  token: string | null | undefined,
  linkId: string,
  reason: string,
  details = ''
): Promise<void> {
  await apiRequest<{ ok: boolean }>(
    `/api/links/${encodeURIComponent(linkId)}/report`,
    {
      method: 'POST',
      token: token || undefined,
      body: { reason, details },
    }
  );
}

export async function dismissLinkReports(
  token: string,
  linkId: string
): Promise<void> {
  await apiRequest<{ ok: boolean }>(
    `/api/links/${encodeURIComponent(linkId)}/reports`,
    {
      method: 'DELETE',
      token,
    }
  );
}

export async function fetchAdminMembers(
  token: string
): Promise<MemberProfileRecord[]> {
  const res = await apiRequest<{ members: MemberProfileRecord[] }>(
    '/api/admin/members',
    { token }
  );
  return res.members;
}

export async function updateMemberRole(
  token: string,
  uid: string,
  role: MemberRole
): Promise<void> {
  await apiRequest<{ ok: boolean }>(
    `/api/admin/members/${encodeURIComponent(uid)}/role`,
    {
      method: 'PATCH',
      token,
      body: { role },
    }
  );
}

export async function saveLinkSettings(
  token: string,
  settings: {
    allowedDomains: string[];
    maxLinksPerTitle: number;
    maxLinksPerUser: number;
  }
): Promise<LinkSettingsRecord> {
  const res = await apiRequest<{ settings: LinkSettingsRecord }>(
    '/api/admin/settings',
    {
      method: 'PUT',
      token,
      body: settings,
    }
  );
  return res.settings;
}

export async function saveAdSlot(
  token: string,
  slotId: AdSlotId,
  ad: {
    imageUrl: string;
    targetUrl: string;
    title: string;
    subtitle: string;
    ctaLabel: string;
  }
): Promise<HeroAdRecord> {
  const res = await apiRequest<{ ad: HeroAdRecord }>('/api/admin/ad', {
    method: 'PUT',
    token,
    body: { slotId, ...ad },
  });
  return res.ad;
}

export async function saveSiteBranding(
  token: string,
  branding: {
    siteTitle: string;
    siteLogoUrl: string;
    heroEyebrow: string;
    heroHeadline: string;
    heroDescription: string;
    footerText: string;
  }
): Promise<SiteBrandingRecord> {
  const res = await apiRequest<{ branding: SiteBrandingRecord }>(
    '/api/admin/branding',
    {
      method: 'PUT',
      token,
      body: branding,
    }
  );
  return res.branding;
}

export async function fetchTvMazeSyncStatus(
  token: string
): Promise<TvMazeSyncStatus> {
  const res = await apiRequest<{ status: TvMazeSyncStatus }>(
    '/api/admin/tvmaze/status',
    { token }
  );
  return res.status;
}

export async function startTvMazeSync(
  token: string,
  options?: { maxPages?: number; reset?: boolean }
): Promise<TvMazeSyncStatus> {
  const res = await apiRequest<{ status: TvMazeSyncStatus }>(
    '/api/admin/tvmaze/sync',
    {
      method: 'POST',
      token,
      body: options ?? {},
    }
  );
  return res.status;
}

export async function stopTvMazeSync(
  token: string
): Promise<TvMazeSyncStatus> {
  const res = await apiRequest<{ status: TvMazeSyncStatus }>(
    '/api/admin/tvmaze/stop',
    {
      method: 'POST',
      token,
    }
  );
  return res.status;
}

export async function importTvMazeUrls(
  token: string,
  input: string
): Promise<{
  imported: number;
  failed: number;
  status: TvMazeSyncStatus;
}> {
  return apiRequest<{
    imported: number;
    failed: number;
    status: TvMazeSyncStatus;
  }>('/api/admin/tvmaze/import-urls', {
    method: 'POST',
    token,
    body: { input },
  });
}

export async function fetchTmdbSyncStatus(
  token: string
): Promise<TmdbSyncStatus> {
  const res = await apiRequest<{ status: TmdbSyncStatus }>(
    '/api/admin/tmdb/status',
    { token }
  );
  return res.status;
}

export async function startTmdbSync(
  token: string,
  options?: { mode?: 'popular' | 'year'; maxPages?: number; reset?: boolean }
): Promise<TmdbSyncStatus> {
  const res = await apiRequest<{ status: TmdbSyncStatus }>(
    '/api/admin/tmdb/sync',
    {
      method: 'POST',
      token,
      body: options ?? {},
    }
  );
  return res.status;
}

export async function stopTmdbSync(
  token: string
): Promise<TmdbSyncStatus> {
  const res = await apiRequest<{ status: TmdbSyncStatus }>(
    '/api/admin/tmdb/stop',
    {
      method: 'POST',
      token,
    }
  );
  return res.status;
}

export async function importTmdbUrls(
  token: string,
  input: string
): Promise<{
  imported: number;
  failed: number;
  status: TmdbSyncStatus;
}> {
  return apiRequest<{
    imported: number;
    failed: number;
    status: TmdbSyncStatus;
  }>('/api/admin/tmdb/import-urls', {
    method: 'POST',
    token,
    body: { input },
  });
}

export async function createLiveTvChannel(
  token: string,
  channel: {
    name: string;
    streamUrl: string;
    streamFormat: LiveStreamFormat;
    category: string;
    logoUrl: string;
    sortOrder?: number;
  }
): Promise<LiveTvChannelRecord> {
  const res = await apiRequest<{ channel: LiveTvChannelRecord }>(
    '/api/admin/live-tv',
    {
      method: 'POST',
      token,
      body: channel,
    }
  );
  return res.channel;
}

export async function bulkImportLiveTvChannels(
  token: string,
  text: string,
  category = 'General'
): Promise<{
  imported: number;
  failed: number;
  channels: LiveTvChannelRecord[];
}> {
  return apiRequest<{
    imported: number;
    failed: number;
    channels: LiveTvChannelRecord[];
  }>('/api/admin/live-tv/bulk', {
    method: 'POST',
    token,
    body: { text, category },
  });
}

export async function updateLiveTvChannel(
  token: string,
  id: string,
  channel: {
    name: string;
    streamUrl: string;
    streamFormat: LiveStreamFormat;
    category: string;
    logoUrl: string;
    sortOrder?: number;
  }
): Promise<LiveTvChannelRecord> {
  const res = await apiRequest<{ channel: LiveTvChannelRecord }>(
    `/api/admin/live-tv/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      token,
      body: channel,
    }
  );
  return res.channel;
}

export async function deleteLiveTvChannel(
  token: string,
  id: string
): Promise<void> {
  await apiRequest<{ ok: boolean }>(
    `/api/admin/live-tv/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      token,
    }
  );
}

export async function fetchForumThreads(
  category?: ForumCategory
): Promise<ForumThreadRecord[]> {
  const qs = category ? `?category=${encodeURIComponent(category)}` : '';
  const res = await apiRequest<{ threads: ForumThreadRecord[] }>(
    `/api/forum/threads${qs}`
  );
  return res.threads;
}

export async function fetchForumThreadDetail(threadId: string): Promise<{
  thread: ForumThreadRecord;
  replies: ForumReplyRecord[];
}> {
  return apiRequest<{
    thread: ForumThreadRecord;
    replies: ForumReplyRecord[];
  }>(`/api/forum/threads/${encodeURIComponent(threadId)}`);
}

export async function createForumThread(
  token: string,
  input: {
    category: ForumCategory;
    title: string;
    body: string;
  }
): Promise<ForumThreadRecord> {
  const res = await apiRequest<{ thread: ForumThreadRecord }>(
    '/api/forum/threads',
    {
      method: 'POST',
      token,
      body: input,
    }
  );
  return res.thread;
}

export async function createForumReply(
  token: string,
  threadId: string,
  body: string
): Promise<{ reply: ForumReplyRecord; thread: ForumThreadRecord }> {
  return apiRequest<{ reply: ForumReplyRecord; thread: ForumThreadRecord }>(
    `/api/forum/threads/${encodeURIComponent(threadId)}/replies`,
    {
      method: 'POST',
      token,
      body: { body },
    }
  );
}

export async function updateForumThreadModeration(
  token: string,
  threadId: string,
  patch: { isPinned?: boolean; isLocked?: boolean }
): Promise<ForumThreadRecord> {
  const res = await apiRequest<{ thread: ForumThreadRecord }>(
    `/api/forum/threads/${encodeURIComponent(threadId)}`,
    {
      method: 'PATCH',
      token,
      body: patch,
    }
  );
  return res.thread;
}

export async function deleteForumThread(
  token: string,
  threadId: string
): Promise<void> {
  await apiRequest<{ ok: boolean }>(
    `/api/forum/threads/${encodeURIComponent(threadId)}`,
    {
      method: 'DELETE',
      token,
    }
  );
}

export async function deleteForumReply(
  token: string,
  replyId: string
): Promise<{ ok: boolean; thread: ForumThreadRecord | null }> {
  return apiRequest<{ ok: boolean; thread: ForumThreadRecord | null }>(
    `/api/forum/replies/${encodeURIComponent(replyId)}`,
    {
      method: 'DELETE',
      token,
    }
  );
}

export async function fetchTeamMessages(token: string): Promise<{
  messages: TeamMessageRecord[];
  members: TeamMemberSummary[];
}> {
  return apiRequest<{
    messages: TeamMessageRecord[];
    members: TeamMemberSummary[];
  }>('/api/team-messages', {
    token,
  });
}

export async function createTeamMessage(
  token: string,
  body: string
): Promise<TeamMessageRecord> {
  const res = await apiRequest<{ message: TeamMessageRecord }>(
    '/api/team-messages',
    {
      method: 'POST',
      token,
      body: { body },
    }
  );
  return res.message;
}

export async function deleteTeamMessage(
  token: string,
  messageId: string
): Promise<void> {
  await apiRequest<{ ok: boolean }>(
    `/api/team-messages/${encodeURIComponent(messageId)}`,
    {
      method: 'DELETE',
      token,
    }
  );
}

export async function fetchBackupSummary(
  token: string
): Promise<SiteBackupSummary> {
  const res = await apiRequest<{ counts: SiteBackupSummary }>(
    '/api/admin/backup/summary',
    { token }
  );
  return res.counts;
}

export async function downloadSiteBackup(
  token: string,
  includeCatalog: boolean
): Promise<{
  blob: Blob;
  filename: string;
  sizeBytes: number;
}> {
  const res = await fetch(
    `/api/admin/backup?includeCatalog=${includeCatalog ? '1' : '0'}`,
    {
      method: 'GET',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Requested-With': 'XMLHttpRequest',
      },
    }
  );

  if (!res.ok) {
    const errData = (await res.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const msg =
      typeof errData['error'] === 'string'
        ? errData['error']
        : `Backup download failed (${res.status})`;
    throw new Error(msg);
  }

  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([a-zA-Z0-9._-]+)"?/);
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
  ].join('');
  const filename = match?.[1] || `cinearchive-backup-${stamp}.json`;

  return {
    blob,
    filename,
    sizeBytes: blob.size,
  };
}

export async function restoreSiteBackup(
  token: string,
  backup: SiteBackupPayload
): Promise<{
  ok: boolean;
  counts: SiteBackupSummary;
  catalogRestored: boolean;
  sessionValid: boolean;
}> {
  return apiRequest<{
    ok: boolean;
    counts: SiteBackupSummary;
    catalogRestored: boolean;
    sessionValid: boolean;
  }>('/api/admin/backup/restore', {
    method: 'POST',
    token,
    body: backup,
  });
}

export async function fetchMemberChatMessages(
  token: string
): Promise<MemberChatMessageRecord[]> {
  const res = await apiRequest<{ messages: MemberChatMessageRecord[] }>(
    '/api/member-chat',
    { token }
  );
  return res.messages;
}

export async function createMemberChatMessage(
  token: string,
  body: string
): Promise<MemberChatMessageRecord> {
  const res = await apiRequest<{ message: MemberChatMessageRecord }>(
    '/api/member-chat',
    {
      method: 'POST',
      token,
      body: { body },
    }
  );
  return res.message;
}

export async function deleteMemberChatMessage(
  token: string,
  messageId: string
): Promise<void> {
  await apiRequest<{ ok: boolean }>(
    `/api/member-chat/${encodeURIComponent(messageId)}`,
    {
      method: 'DELETE',
      token,
    }
  );
}

export async function clearMemberChatMessages(token: string): Promise<void> {
  await apiRequest<{ ok: boolean }>('/api/member-chat', {
    method: 'DELETE',
    token,
  });
}




