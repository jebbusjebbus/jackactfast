import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  ExternalLink,
  Flag,
  HardDrive,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { DomainFavicon } from './DomainFavicon';
import type {
  AdSlotId,
  HeroAdRecord,
  LinkReportRecord,
  LinkSettingsRecord,
  LiveStreamFormat,
  LiveTvChannelRecord,
  MediaLinkRecord,
  MemberProfileRecord,
  MemberRole,
  ReportReason,
  SiteBackupPayload,
  SiteBackupSummary,
  SiteBrandingRecord,
  TmdbSyncStatus,
  TvMazeSyncStatus,
  VerificationStatus,
} from '../types/media';
import {
  DEFAULT_SITE_BRANDING,
  detectLiveStreamKind,
  FIELD_LIMITS,
  isRenderableHref,
  isRenderableLiveStreamUrl,
  isRenderableLogoSrc,
  LINK_CATEGORY_LABELS,
  normalizeDomainEntry,
  REPORT_REASON_LABELS,
} from '../lib/validation';
import {
  downloadSiteBackup,
  fetchBackupSummary,
  fetchTmdbSyncStatus,
  fetchTvMazeSyncStatus,
  formatSeasonEpisodeTag,
  importTmdbUrls,
  importTvMazeUrls,
  MEMBER_ROLE_LABELS,
  restoreSiteBackup,
  startTmdbSync,
  startTvMazeSync,
  stopTmdbSync,
  stopTvMazeSync,
} from '../lib/communityStore';

interface ModerationConsoleModalProps {
  isOpen: boolean;
  initialTab?:
    | 'queue'
    | 'reports'
    | 'members'
    | 'policy'
    | 'branding'
    | 'ad'
    | 'livetv'
    | 'tvmaze'
    | 'tmdb'
    | 'backup';
  initialAdSlot?: AdSlotId;
  authToken?: string | null;
  currentUserId: string;
  currentRole: MemberRole;
  links: MediaLinkRecord[];
  reports: LinkReportRecord[];
  members: MemberProfileRecord[];
  linkSettings: LinkSettingsRecord;
  siteBranding: SiteBrandingRecord;
  heroAd: HeroAdRecord;
  modalAd: HeroAdRecord;
  liveTvAd: HeroAdRecord;
  liveTvChannels: LiveTvChannelRecord[];
  onCatalogRefresh?: () => void;
  onBackupRestored?: (result: {
    sessionValid: boolean;
    catalogRestored: boolean;
  }) => Promise<void> | void;
  onClose: () => void;
  onModerateLink: (
    linkId: string,
    status: VerificationStatus,
    note?: string
  ) => Promise<void>;
  onDeleteLink: (link: MediaLinkRecord) => Promise<void>;
  onDismissReports: (linkId: string) => Promise<void>;
  onUpdateMemberRole: (uid: string, role: MemberRole) => Promise<void>;
  onSaveLinkSettings: (settings: {
    allowedDomains: string[];
    maxLinksPerTitle: number;
    maxLinksPerUser: number;
  }) => Promise<void>;
  onSaveSiteBranding: (branding: {
    siteTitle: string;
    siteLogoUrl: string;
    heroEyebrow: string;
    heroHeadline: string;
    heroDescription: string;
    footerText: string;
  }) => Promise<void>;
  onSaveAdSlot: (
    slotId: AdSlotId,
    ad: {
      imageUrl: string;
      targetUrl: string;
      title: string;
      subtitle: string;
      ctaLabel: string;
    }
  ) => Promise<void>;
  onCreateLiveTvChannel: (channel: {
    name: string;
    streamUrl: string;
    streamFormat: LiveStreamFormat;
    category: string;
    logoUrl: string;
    sortOrder?: number;
  }) => Promise<void>;
  onBulkImportLiveTvChannels: (
    text: string,
    category?: string
  ) => Promise<{ imported: number; failed: number }>;
  onUpdateLiveTvChannel: (
    id: string,
    channel: {
      name: string;
      streamUrl: string;
      streamFormat: LiveStreamFormat;
      category: string;
      logoUrl: string;
      sortOrder?: number;
    }
  ) => Promise<void>;
  onDeleteLiveTvChannel: (id: string) => Promise<void>;
}

export function ModerationConsoleModal({
  isOpen,
  initialTab = 'queue',
  initialAdSlot = 'hero_top_right',
  authToken,
  currentUserId,
  currentRole,
  links,
  reports,
  members,
  linkSettings,
  siteBranding,
  heroAd,
  modalAd,
  liveTvAd,
  liveTvChannels,
  onCatalogRefresh,
  onBackupRestored,
  onClose,
  onModerateLink,
  onDeleteLink,
  onDismissReports,
  onUpdateMemberRole,
  onSaveLinkSettings,
  onSaveSiteBranding,
  onSaveAdSlot,
  onCreateLiveTvChannel,
  onBulkImportLiveTvChannels,
  onUpdateLiveTvChannel,
  onDeleteLiveTvChannel,
}: ModerationConsoleModalProps) {
  const [activeTab, setActiveTab] = useState<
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
  >(initialTab);
  const [statusFilter, setStatusFilter] = useState<VerificationStatus | 'all'>(
    'pending'
  );
  const [queueSearch, setQueueSearch] = useState('');
  const [queueSort, setQueueSort] = useState<
    | 'newest'
    | 'oldest'
    | 'title_asc'
    | 'title_desc'
    | 'domain_asc'
    | 'author_asc'
    | 'clicks_desc'
  >('newest');
  const [queueDomainFilter, setQueueDomainFilter] = useState('all');
  const [queueMediaTypeFilter, setQueueMediaTypeFilter] = useState<
    'all' | 'movie' | 'tv'
  >('all');
  const [queueVisibleLimit, setQueueVisibleLimit] = useState(50);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Policy form state
  const [draftDomains, setDraftDomains] = useState<string[]>(
    linkSettings.allowedDomains
  );
  const [newDomainInput, setNewDomainInput] = useState('');
  const [draftMaxTitle, setDraftMaxTitle] = useState(
    String(linkSettings.maxLinksPerTitle)
  );
  const [draftMaxUser, setDraftMaxUser] = useState(
    String(linkSettings.maxLinksPerUser)
  );
  const [savingPolicy, setSavingPolicy] = useState(false);

  // Site Branding form state
  const [draftSiteTitle, setDraftSiteTitle] = useState(siteBranding.siteTitle);
  const [draftSiteLogoUrl, setDraftSiteLogoUrl] = useState(
    siteBranding.siteLogoUrl
  );
  const [draftHeroEyebrow, setDraftHeroEyebrow] = useState(
    siteBranding.heroEyebrow
  );
  const [draftHeroHeadline, setDraftHeroHeadline] = useState(
    siteBranding.heroHeadline
  );
  const [draftHeroDescription, setDraftHeroDescription] = useState(
    siteBranding.heroDescription
  );
  const [draftFooterText, setDraftFooterText] = useState(siteBranding.footerText);
  const [savingBranding, setSavingBranding] = useState(false);

  // Ad Slot form state
  const [selectedAdSlot, setSelectedAdSlot] = useState<AdSlotId>(initialAdSlot);
  const [draftAdImageUrl, setDraftAdImageUrl] = useState(heroAd.imageUrl);
  const [draftAdTargetUrl, setDraftAdTargetUrl] = useState(heroAd.targetUrl);
  const [draftAdTitle, setDraftAdTitle] = useState(heroAd.title);
  const [draftAdSubtitle, setDraftAdSubtitle] = useState(heroAd.subtitle);
  const [draftAdCtaLabel, setDraftAdCtaLabel] = useState(heroAd.ctaLabel);
  const [savingAd, setSavingAd] = useState(false);

  // TVMaze Sync & URL Import state
  const [tvMazeStatus, setTvMazeStatus] = useState<TvMazeSyncStatus | null>(null);
  const [tvMazeUrlsInput, setTvMazeUrlsInput] = useState('');
  const [tvMazeBusy, setTvMazeBusy] = useState(false);
  const [tvMazeNote, setTvMazeNote] = useState<string | null>(null);

  // TMDB Movie Sync & URL Import state
  const [tmdbStatus, setTmdbStatus] = useState<TmdbSyncStatus | null>(null);
  const [tmdbUrlsInput, setTmdbUrlsInput] = useState('');
  const [tmdbBusy, setTmdbBusy] = useState(false);
  const [tmdbNote, setTmdbNote] = useState<string | null>(null);

  // Live TV stream management state
  const [editingLiveTvId, setEditingLiveTvId] = useState<string | null>(null);
  const [draftLiveName, setDraftLiveName] = useState('');
  const [draftLiveUrl, setDraftLiveUrl] = useState('');
  const [draftLiveFormat, setDraftLiveFormat] = useState<LiveStreamFormat>('auto');
  const [draftLiveCategory, setDraftLiveCategory] = useState('General');
  const [draftLiveLogoUrl, setDraftLiveLogoUrl] = useState('');
  const [draftLiveOrder, setDraftLiveOrder] = useState('0');
  const [bulkLiveInput, setBulkLiveInput] = useState('');
  const [bulkLiveCategory, setBulkLiveCategory] = useState('General');
  const [liveTvBusy, setLiveTvBusy] = useState(false);
  const [liveTvNote, setLiveTvNote] = useState<string | null>(null);

  // Site Backup & Restore state
  const [backupSummary, setBackupSummary] = useState<SiteBackupSummary | null>(
    null
  );
  const [backupIncludeCatalog, setBackupIncludeCatalog] = useState(true);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupNote, setBackupNote] = useState<string | null>(null);
  const [restoreFileName, setRestoreFileName] = useState('');
  const [restorePreview, setRestorePreview] = useState<SiteBackupPayload | null>(
    null
  );
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setSelectedAdSlot(initialAdSlot);
      setQueueVisibleLimit(50);
      setError(null);
      setTvMazeNote(null);
      setTmdbNote(null);
      setLiveTvNote(null);
      setBackupNote(null);
      setRestoreConfirmOpen(false);
    }
  }, [isOpen, initialTab, initialAdSlot]);

  useEffect(() => {
    setQueueVisibleLimit(50);
  }, [
    statusFilter,
    queueSearch,
    queueSort,
    queueDomainFilter,
    queueMediaTypeFilter,
  ]);

  useEffect(() => {
    setDraftDomains(linkSettings.allowedDomains);
    setDraftMaxTitle(String(linkSettings.maxLinksPerTitle));
    setDraftMaxUser(String(linkSettings.maxLinksPerUser));
  }, [linkSettings, isOpen]);

  useEffect(() => {
    setDraftSiteTitle(siteBranding.siteTitle);
    setDraftSiteLogoUrl(siteBranding.siteLogoUrl);
    setDraftHeroEyebrow(siteBranding.heroEyebrow);
    setDraftHeroHeadline(siteBranding.heroHeadline);
    setDraftHeroDescription(siteBranding.heroDescription);
    setDraftFooterText(siteBranding.footerText);
  }, [siteBranding, isOpen]);

  useEffect(() => {
    const activeAd =
      selectedAdSlot === 'modal_320x100'
        ? modalAd
        : selectedAdSlot === 'livetv_728x90'
          ? liveTvAd
          : heroAd;
    setDraftAdImageUrl(activeAd.imageUrl);
    setDraftAdTargetUrl(activeAd.targetUrl);
    setDraftAdTitle(activeAd.title);
    setDraftAdSubtitle(activeAd.subtitle);
    setDraftAdCtaLabel(activeAd.ctaLabel);
  }, [selectedAdSlot, heroAd, modalAd, liveTvAd, isOpen]);

  useEffect(() => {
    if (!isOpen || !authToken || currentRole !== 'admin' || activeTab !== 'tvmaze') {
      return;
    }
    let cancelled = false;
    const loadStatus = async () => {
      try {
        const st = await fetchTvMazeSyncStatus(authToken);
        if (!cancelled) setTvMazeStatus(st);
      } catch {
        // Ignore transient status poll failures
      }
    };
    loadStatus();
    const timer = setInterval(loadStatus, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isOpen, authToken, currentRole, activeTab]);

  useEffect(() => {
    if (!isOpen || !authToken || currentRole !== 'admin' || activeTab !== 'tmdb') {
      return;
    }
    let cancelled = false;
    const loadStatus = async () => {
      try {
        const st = await fetchTmdbSyncStatus(authToken);
        if (!cancelled) setTmdbStatus(st);
      } catch {
        // Ignore transient status poll failures
      }
    };
    loadStatus();
    const timer = setInterval(loadStatus, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isOpen, authToken, currentRole, activeTab]);

  useEffect(() => {
    if (!isOpen || !authToken || currentRole !== 'admin' || activeTab !== 'backup') {
      return;
    }
    let cancelled = false;
    fetchBackupSummary(authToken)
      .then((counts) => {
        if (!cancelled) setBackupSummary(counts);
      })
      .catch(() => {
        // Ignore transient summary errors
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, authToken, currentRole, activeTab]);

  const reportedLinkGroups = useMemo(() => {
    const linksById = new Map(links.map((l) => [l.id, l]));
    const grouped = new Map<
      string,
      { link: MediaLinkRecord | null; linkId: string; reports: LinkReportRecord[] }
    >();
    for (const r of reports) {
      const existing = grouped.get(r.linkId);
      if (existing) {
        existing.reports.push(r);
      } else {
        grouped.set(r.linkId, {
          link: linksById.get(r.linkId) ?? null,
          linkId: r.linkId,
          reports: [r],
        });
      }
    }
    return Array.from(grouped.values());
  }, [links, reports]);

  const statusScopedLinks = useMemo(
    () =>
      links.filter((l) =>
        statusFilter === 'all' ? true : l.verificationStatus === statusFilter
      ),
    [links, statusFilter]
  );

  const queueDomainOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of statusScopedLinks) {
      if (!l.domain) continue;
      counts.set(l.domain, (counts.get(l.domain) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    );
  }, [statusScopedLinks]);

  const filteredLinks = useMemo(() => {
    let list = statusScopedLinks;

    if (queueMediaTypeFilter !== 'all') {
      list = list.filter((l) => l.mediaType === queueMediaTypeFilter);
    }

    if (queueDomainFilter !== 'all') {
      list = list.filter((l) => l.domain === queueDomainFilter);
    }

    const q = queueSearch.trim().toLowerCase();
    if (q) {
      list = list.filter((l) => {
        const seTag = formatSeasonEpisodeTag(l)?.toLowerCase() ?? '';
        const seCompact =
          l.seasonNumber && l.episodeNumber
            ? `s${l.seasonNumber}e${l.episodeNumber}`
            : '';
        return (
          l.mediaTitle.toLowerCase().includes(q) ||
          l.label.toLowerCase().includes(q) ||
          l.url.toLowerCase().includes(q) ||
          l.domain.toLowerCase().includes(q) ||
          l.authorName.toLowerCase().includes(q) ||
          (l.verifiedByName && l.verifiedByName.toLowerCase().includes(q)) ||
          (l.episodeTitle && l.episodeTitle.toLowerCase().includes(q)) ||
          seTag.includes(q) ||
          seCompact.includes(q)
        );
      });
    }

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (queueSort === 'oldest') {
        return Number(a.createdAt || 0) - Number(b.createdAt || 0);
      }
      if (queueSort === 'title_asc' || queueSort === 'title_desc') {
        const titleCmp = a.mediaTitle.localeCompare(b.mediaTitle, undefined, {
          sensitivity: 'base',
        });
        if (titleCmp !== 0) {
          return queueSort === 'title_asc' ? titleCmp : -titleCmp;
        }
        const seasonDiff = (a.seasonNumber ?? 0) - (b.seasonNumber ?? 0);
        if (seasonDiff !== 0) return seasonDiff;
        const epDiff = (a.episodeNumber ?? 0) - (b.episodeNumber ?? 0);
        if (epDiff !== 0) return epDiff;
        return Number(b.createdAt || 0) - Number(a.createdAt || 0);
      }
      if (queueSort === 'domain_asc') {
        const domCmp = a.domain.localeCompare(b.domain, undefined, {
          sensitivity: 'base',
        });
        if (domCmp !== 0) return domCmp;
        return a.mediaTitle.localeCompare(b.mediaTitle, undefined, {
          sensitivity: 'base',
        });
      }
      if (queueSort === 'author_asc') {
        const authCmp = a.authorName.localeCompare(b.authorName, undefined, {
          sensitivity: 'base',
        });
        if (authCmp !== 0) return authCmp;
        return Number(b.createdAt || 0) - Number(a.createdAt || 0);
      }
      if (queueSort === 'clicks_desc') {
        const clickDiff = Number(b.clickCount || 0) - Number(a.clickCount || 0);
        if (clickDiff !== 0) return clickDiff;
      }
      return Number(b.createdAt || 0) - Number(a.createdAt || 0);
    });

    return sorted;
  }, [
    statusScopedLinks,
    queueMediaTypeFilter,
    queueDomainFilter,
    queueSearch,
    queueSort,
  ]);

  if (!isOpen) return null;

  const isAdmin = currentRole === 'admin';
  const isModerator = currentRole === 'moderator' || isAdmin;
  const visibleQueueLinks = filteredLinks.slice(0, queueVisibleLimit);
  const hasQueueFilters =
    queueSearch.trim().length > 0 ||
    queueDomainFilter !== 'all' ||
    queueMediaTypeFilter !== 'all' ||
    queueSort !== 'newest';

  const pendingCount = links.filter(
    (l) => l.verificationStatus === 'pending'
  ).length;
  const verifiedCount = links.filter(
    (l) => l.verificationStatus === 'verified'
  ).length;
  const rejectedCount = links.filter(
    (l) => l.verificationStatus === 'rejected'
  ).length;

  async function handleAction(fn: () => Promise<void>, id: string) {
    setError(null);
    setBusyId(id);
    try {
      await fn();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to complete moderation action.'
      );
    } finally {
      setBusyId(null);
    }
  }

  function handleAddDomain() {
    setError(null);
    const normalized = normalizeDomainEntry(newDomainInput);
    if (!normalized) {
      setError('Enter a valid hostname such as bfi.org.uk or tmdb.org.');
      return;
    }
    if (draftDomains.includes(normalized)) {
      setError(`${normalized} is already in the approved list.`);
      return;
    }
    if (draftDomains.length >= FIELD_LIMITS.maxDomainsCount) {
      setError(`Maximum of ${FIELD_LIMITS.maxDomainsCount} domains allowed.`);
      return;
    }
    setDraftDomains((prev) => [...prev, normalized]);
    setNewDomainInput('');
  }

  function handleRemoveDomain(domain: string) {
    if (draftDomains.length <= 1) {
      setError('At least one approved domain must remain.');
      return;
    }
    setDraftDomains((prev) => prev.filter((d) => d !== domain));
  }

  function handleMoveDomain(index: number, direction: -1 | 1) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= draftDomains.length) return;
    setDraftDomains((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  }

  async function handlePolicySubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSavingPolicy(true);
    try {
      await onSaveLinkSettings({
        allowedDomains: draftDomains,
        maxLinksPerTitle: Number(draftMaxTitle),
        maxLinksPerUser: Number(draftMaxUser),
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save link policy.'
      );
    } finally {
      setSavingPolicy(false);
    }
  }

  async function handleBrandingSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmedTitle = draftSiteTitle.trim();
    const trimmedLogoUrl = draftSiteLogoUrl.trim();
    const trimmedHeadline = draftHeroHeadline.trim();
    if (!trimmedTitle) {
      setError('Site Title is required.');
      return;
    }
    if (trimmedLogoUrl && !isRenderableLogoSrc(trimmedLogoUrl)) {
      setError(
        'Header Icon URL must be an https:// or http:// image link, a local /src/assets/... path, or left blank.'
      );
      return;
    }
    if (!trimmedHeadline) {
      setError('Main Index Headline is required.');
      return;
    }
    setSavingBranding(true);
    try {
      await onSaveSiteBranding({
        siteTitle: trimmedTitle,
        siteLogoUrl: trimmedLogoUrl,
        heroEyebrow: draftHeroEyebrow.trim(),
        heroHeadline: trimmedHeadline,
        heroDescription: draftHeroDescription.trim(),
        footerText: draftFooterText.trim(),
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save site branding.'
      );
    } finally {
      setSavingBranding(false);
    }
  }

  function handleResetBrandingDraft() {
    setError(null);
    setDraftSiteTitle(DEFAULT_SITE_BRANDING.siteTitle);
    setDraftSiteLogoUrl(DEFAULT_SITE_BRANDING.siteLogoUrl);
    setDraftHeroEyebrow(DEFAULT_SITE_BRANDING.heroEyebrow);
    setDraftHeroHeadline(DEFAULT_SITE_BRANDING.heroHeadline);
    setDraftHeroDescription(DEFAULT_SITE_BRANDING.heroDescription);
    setDraftFooterText(DEFAULT_SITE_BRANDING.footerText);
  }

  async function handleAdSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSavingAd(true);
    try {
      await onSaveAdSlot(selectedAdSlot, {
        imageUrl: draftAdImageUrl.trim(),
        targetUrl: draftAdTargetUrl.trim(),
        title: draftAdTitle.trim(),
        subtitle: draftAdSubtitle.trim(),
        ctaLabel: draftAdCtaLabel.trim(),
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save ad slot.'
      );
    } finally {
      setSavingAd(false);
    }
  }

  async function handleClearAd() {
    setError(null);
    setSavingAd(true);
    try {
      await onSaveAdSlot(selectedAdSlot, {
        imageUrl: '',
        targetUrl: '',
        title: '',
        subtitle: '',
        ctaLabel: '',
      });
      setDraftAdImageUrl('');
      setDraftAdTargetUrl('');
      setDraftAdTitle('');
      setDraftAdSubtitle('');
      setDraftAdCtaLabel('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to clear ad slot.'
      );
    } finally {
      setSavingAd(false);
    }
  }

  function resetLiveTvForm() {
    setEditingLiveTvId(null);
    setDraftLiveName('');
    setDraftLiveUrl('');
    setDraftLiveFormat('auto');
    setDraftLiveCategory('General');
    setDraftLiveLogoUrl('');
    setDraftLiveOrder('0');
  }

  function startEditLiveTvChannel(ch: LiveTvChannelRecord) {
    setError(null);
    setLiveTvNote(null);
    setEditingLiveTvId(ch.id);
    setDraftLiveName(ch.name);
    setDraftLiveUrl(ch.streamUrl);
    setDraftLiveFormat(ch.streamFormat);
    setDraftLiveCategory(ch.category || 'General');
    setDraftLiveLogoUrl(ch.logoUrl || '');
    setDraftLiveOrder(String(ch.sortOrder ?? 0));
  }

  async function handleLiveTvSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLiveTvNote(null);

    const trimmedName = draftLiveName.trim();
    const trimmedUrl = draftLiveUrl.trim();
    if (!trimmedName) {
      setError('Channel Name is required.');
      return;
    }
    if (!isRenderableLiveStreamUrl(trimmedUrl)) {
      setError(
        'Stream URL must be a valid https:// or http:// .m3u8 or .ts address.'
      );
      return;
    }

    setLiveTvBusy(true);
    try {
      const payload = {
        name: trimmedName,
        streamUrl: trimmedUrl,
        streamFormat: draftLiveFormat,
        category: draftLiveCategory.trim() || 'General',
        logoUrl: draftLiveLogoUrl.trim(),
        sortOrder: Number(draftLiveOrder) || 0,
      };
      if (editingLiveTvId) {
        await onUpdateLiveTvChannel(editingLiveTvId, payload);
        setLiveTvNote(`Updated channel "${trimmedName}".`);
      } else {
        await onCreateLiveTvChannel(payload);
        setLiveTvNote(`Added channel "${trimmedName}" to Live TV.`);
      }
      resetLiveTvForm();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save Live TV channel.'
      );
    } finally {
      setLiveTvBusy(false);
    }
  }

  async function handleLiveTvBulkImport() {
    if (!bulkLiveInput.trim()) return;
    setError(null);
    setLiveTvNote(null);
    setLiveTvBusy(true);
    try {
      const res = await onBulkImportLiveTvChannels(
        bulkLiveInput,
        bulkLiveCategory.trim() || 'General'
      );
      setBulkLiveInput('');
      setLiveTvNote(
        `Imported ${res.imported} stream${res.imported === 1 ? '' : 's'}${res.failed > 0 ? ` (${res.failed} skipped/invalid)` : ''}.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to import Live TV streams.'
      );
    } finally {
      setLiveTvBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="moderation-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 w-full max-w-4xl max-h-[90vh] overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <ShieldCheck className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
            <div>
              <h2
                id="moderation-modal-title"
                className="font-serif text-xl font-semibold text-zinc-950 dark:text-zinc-50"
              >
                {isAdmin ? 'Admin & Moderation Console' : 'Moderator Verification Queue'}
              </h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                Your tier: {MEMBER_ROLE_LABELS[currentRole]}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close moderation console"
            className="w-10 h-10 flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Role Capabilities Overview */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4 text-xs">
            <div>
              <p className="font-semibold text-zinc-950 dark:text-zinc-100 mb-1">Submitter</p>
              <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Submits links from approved domains up to per-domain and personal caps (queued as pending).
              </p>
            </div>
            <div>
              <p className="font-semibold text-zinc-950 dark:text-zinc-100 mb-1">Approved Submitter</p>
              <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Trusted contributor whose submitted links are automatically accepted and marked verified.
              </p>
            </div>
            <div>
              <p className="font-semibold text-zinc-950 dark:text-zinc-100 mb-1">Moderator</p>
              <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Submits verified links and verifies or rejects submitted links in the review queue.
              </p>
            </div>
            <div>
              <p className="font-semibold text-zinc-950 dark:text-zinc-100 mb-1">Admin</p>
              <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Full rights: verify/delete links, manage member tiers, and configure allowed domains &amp; caps.
              </p>
            </div>
          </div>

          {/* Section Switcher */}
          {isModerator && (
            <div className="flex flex-wrap items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 w-fit">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('queue');
                  setError(null);
                }}
                className={`px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'queue'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                }`}
              >
                Verification Queue ({pendingCount} pending)
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('reports');
                  setError(null);
                }}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'reports'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                    : reportedLinkGroups.length > 0
                      ? 'text-amber-700 dark:text-amber-300 hover:text-amber-800 dark:hover:text-amber-200'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                }`}
              >
                <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                Reports ({reportedLinkGroups.length})
              </button>
              {isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('members');
                      setError(null);
                    }}
                    className={`px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'members'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                    }`}
                  >
                    Member Tiers ({members.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('policy');
                      setError(null);
                    }}
                    className={`px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'policy'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                    }`}
                  >
                    Link Policy ({linkSettings.allowedDomains.length} domains)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('branding');
                      setError(null);
                    }}
                    className={`px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'branding'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                    }`}
                  >
                    Site Branding
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('ad');
                      setError(null);
                    }}
                    className={`px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'ad'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                    }`}
                  >
                    Ad Slot
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('livetv');
                      setError(null);
                    }}
                    className={`px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'livetv'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                    }`}
                  >
                    Live TV ({liveTvChannels.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('tvmaze');
                      setError(null);
                    }}
                    className={`px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'tvmaze'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                    }`}
                  >
                    TVMaze Sync
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('tmdb');
                      setError(null);
                    }}
                    className={`px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'tmdb'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                    }`}
                  >
                    TMDB Movies
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('backup');
                      setError(null);
                    }}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'backup'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                    }`}
                  >
                    <HardDrive className="w-3.5 h-3.5" aria-hidden="true" />
                    Backup &amp; Restore
                  </button>
                </>
              )}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-800/80"
            >
              {error}
            </div>
          )}

          {/* Tab 1: Link Verification Queue */}
          {(activeTab === 'queue' ||
            (!isAdmin && activeTab !== 'reports')) && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                  {(
                    [
                      { id: 'pending', label: `Pending (${pendingCount})` },
                      { id: 'verified', label: `Verified (${verifiedCount})` },
                      { id: 'rejected', label: `Rejected (${rejectedCount})` },
                      { id: 'all', label: `All (${links.length})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setStatusFilter(f.id);
                        setQueueDomainFilter('all');
                      }}
                      className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        statusFilter === f.id
                          ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs dark:shadow-none'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3 text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                  <span>
                    Showing {visibleQueueLinks.length.toLocaleString()} of{' '}
                    {filteredLinks.length.toLocaleString()}
                  </span>
                  {hasQueueFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setQueueSearch('');
                        setQueueSort('newest');
                        setQueueDomainFilter('all');
                        setQueueMediaTypeFilter('all');
                      }}
                      className="font-sans font-medium text-blue-600 dark:text-blue-400 hover:underline underline-offset-2 cursor-pointer"
                    >
                      Reset filters
                    </button>
                  )}
                </div>
              </div>

              {/* Search, Sort & Domain Filters */}
              <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
                <div className="relative lg:col-span-5">
                  <Search
                    className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={queueSearch}
                    onChange={(e) => setQueueSearch(e.target.value)}
                    placeholder="Search title, URL, domain, @user, or S1 E1..."
                    aria-label="Search links in verification queue"
                    className="w-full pl-8 pr-8 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                  {queueSearch && (
                    <button
                      type="button"
                      onClick={() => setQueueSearch('')}
                      aria-label="Clear link search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <select
                  value={queueSort}
                  onChange={(e) =>
                    setQueueSort(
                      e.target.value as
                        | 'newest'
                        | 'oldest'
                        | 'title_asc'
                        | 'title_desc'
                        | 'domain_asc'
                        | 'author_asc'
                        | 'clicks_desc'
                    )
                  }
                  aria-label="Sort links"
                  className="lg:col-span-3 px-2.5 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="newest">Sort: Newest First</option>
                  <option value="oldest">Sort: Oldest First</option>
                  <option value="title_asc">Sort: Title (A–Z)</option>
                  <option value="title_desc">Sort: Title (Z–A)</option>
                  <option value="domain_asc">Sort: Domain (A–Z)</option>
                  <option value="author_asc">Sort: Submitter (@A–Z)</option>
                  <option value="clicks_desc">Sort: Most Clicked</option>
                </select>

                <select
                  value={queueDomainFilter}
                  onChange={(e) => setQueueDomainFilter(e.target.value)}
                  aria-label="Filter links by domain"
                  className="lg:col-span-2 px-2.5 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="all">All Domains</option>
                  {queueDomainOptions.map(([domain, count]) => (
                    <option key={domain} value={domain}>
                      {domain} ({count})
                    </option>
                  ))}
                </select>

                <select
                  value={queueMediaTypeFilter}
                  onChange={(e) =>
                    setQueueMediaTypeFilter(
                      e.target.value as 'all' | 'movie' | 'tv'
                    )
                  }
                  aria-label="Filter links by media type"
                  className="lg:col-span-2 px-2.5 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="all">Movies &amp; TV</option>
                  <option value="movie">Movies Only</option>
                  <option value="tv">TV Shows Only</option>
                </select>
              </div>

              {filteredLinks.length === 0 ? (
                <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-10 text-center text-sm text-zinc-600 dark:text-zinc-400">
                  {statusScopedLinks.length === 0
                    ? 'No links in this verification view.'
                    : 'No links match your search or filter selection.'}
                </div>
              ) : (
                <>
                  <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border-t border-b border-zinc-200 dark:border-zinc-800">
                    {visibleQueueLinks.map((lnk) => {
                      const href = isRenderableHref(lnk.url);
                      const isBusy = busyId === lnk.id;

                      return (
                        <div
                          key={lnk.id}
                          className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 mb-1">
                              <span className="font-semibold text-zinc-950 dark:text-zinc-100">
                                {lnk.mediaTitle}
                              </span>
                              {(() => {
                                const seTag = formatSeasonEpisodeTag(lnk);
                                if (!seTag) return null;
                                return (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono text-zinc-700 dark:text-zinc-300">
                                      {seTag}
                                    </span>
                                  </>
                                );
                              })()}
                              <span aria-hidden="true">·</span>
                              <span>{LINK_CATEGORY_LABELS[lnk.linkType]}</span>
                              <span aria-hidden="true">·</span>
                              <span>Submitted by @{lnk.authorName}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                                {Number(lnk.clickCount || 0).toLocaleString()} clicks
                              </span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  lnk.verificationStatus === 'verified'
                                    ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                    : lnk.verificationStatus === 'rejected'
                                      ? 'text-red-700 dark:text-red-400 font-medium'
                                      : 'text-amber-700 dark:text-amber-400 font-medium'
                                }
                              >
                                {lnk.verificationStatus === 'verified'
                                  ? `Verified${lnk.verifiedByName ? ` by @${lnk.verifiedByName}` : ''}`
                                  : lnk.verificationStatus === 'rejected'
                                    ? 'Rejected'
                                    : 'Pending verification'}
                              </span>
                            </div>

                          {href ? (
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-950 dark:text-zinc-100 hover:text-blue-600 dark:hover:text-blue-400"
                            >
                              <span>{lnk.label}</span>
                              <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                                ({lnk.domain})
                              </span>
                              <ExternalLink className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500" />
                            </a>
                          ) : (
                            <span className="text-sm font-medium text-zinc-950 dark:text-zinc-100">
                              {lnk.label}
                            </span>
                          )}

                          {lnk.notes && (
                            <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">{lnk.notes}</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {lnk.verificationStatus !== 'verified' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleAction(
                                  () => onModerateLink(lnk.id, 'verified'),
                                  lnk.id
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-emerald-700 text-white hover:bg-emerald-600 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              Verify
                            </button>
                          )}

                          {lnk.verificationStatus !== 'rejected' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleAction(
                                  () =>
                                    onModerateLink(
                                      lnk.id,
                                      'rejected',
                                      'Link failed verification check'
                                    ),
                                  lnk.id
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-red-500 hover:text-red-600 dark:hover:text-red-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              Reject
                            </button>
                          )}

                          {lnk.verificationStatus !== 'pending' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleAction(
                                  () => onModerateLink(lnk.id, 'pending'),
                                  lnk.id
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                              Reset
                            </button>
                          )}

                          {isAdmin && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleAction(() => onDeleteLink(lnk), lnk.id)
                              }
                              aria-label="Delete link permanently"
                              className="w-9 h-9 flex items-center justify-center border border-red-300 dark:border-red-800/80 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 disabled:opacity-50 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  </div>

                  {filteredLinks.length > visibleQueueLinks.length && (
                    <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setQueueVisibleLimit((prev) => prev + 50)}
                        className="px-4 py-2 text-xs font-medium bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer"
                      >
                        Load 50 More (
                        {(filteredLinks.length - visibleQueueLinks.length).toLocaleString()}{' '}
                        remaining)
                      </button>
                      <button
                        type="button"
                        onClick={() => setQueueVisibleLimit(filteredLinks.length)}
                        className="px-4 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer"
                      >
                        Show All ({filteredLinks.length.toLocaleString()})
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Tab 2: Reported Links (Moderator & Admin) */}
          {isModerator && activeTab === 'reports' && (
            <div className="space-y-4">
              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                Community-flagged links awaiting review. Moderators and Admins can inspect reported URLs, dismiss resolved reports, or permanently delete offending links.
              </p>

              {reportedLinkGroups.length === 0 ? (
                <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-10 text-center text-sm text-zinc-600 dark:text-zinc-400">
                  No reported links right now.
                </div>
              ) : (
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border-t border-b border-zinc-200 dark:border-zinc-800">
                  {reportedLinkGroups.map((group) => {
                    const lnk = group.link;
                    const href = lnk ? isRenderableHref(lnk.url) : null;
                    const isBusy = busyId === group.linkId;

                    return (
                      <div key={group.linkId} className="py-5 space-y-3">
                        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                          <div className="min-w-0 flex-1">
                            {lnk ? (
                              <>
                                <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 mb-1">
                                  <span className="px-2 py-0.5 font-mono text-[11px] bg-amber-50 dark:bg-amber-950/70 border border-amber-300 dark:border-amber-800/80 text-amber-800 dark:text-amber-300">
                                    {group.reports.length}{' '}
                                    {group.reports.length === 1 ? 'report' : 'reports'}
                                  </span>
                                  <span className="font-semibold text-zinc-950 dark:text-zinc-100">
                                    {lnk.mediaTitle}
                                  </span>
                                  {(() => {
                                    const seTag = formatSeasonEpisodeTag(lnk);
                                    if (!seTag) return null;
                                    return (
                                      <>
                                        <span aria-hidden="true">·</span>
                                        <span className="font-mono text-zinc-700 dark:text-zinc-300">
                                          {seTag}
                                        </span>
                                      </>
                                    );
                                  })()}
                                  <span aria-hidden="true">·</span>
                                  <span>{LINK_CATEGORY_LABELS[lnk.linkType]}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>Submitted by @{lnk.authorName}</span>
                                </div>

                                {href ? (
                                  <a
                                    href={href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 text-sm font-medium text-zinc-950 dark:text-zinc-100 hover:text-blue-600 dark:hover:text-blue-400"
                                  >
                                    <span>{lnk.label}</span>
                                    <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                                      ({lnk.domain})
                                    </span>
                                    <ExternalLink className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500" />
                                  </a>
                                ) : (
                                  <span className="text-sm font-medium text-zinc-950 dark:text-zinc-100">
                                    {lnk.label}
                                  </span>
                                )}
                              </>
                            ) : (
                              <p className="text-xs font-mono text-zinc-600 dark:text-zinc-400">
                                Reported link ID: {group.linkId} (link no longer in catalog)
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleAction(
                                  () => onDismissReports(group.linkId),
                                  group.linkId
                                )
                              }
                              className="px-3 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              Dismiss Reports
                            </button>

                            {lnk && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  handleAction(
                                    () => onDeleteLink(lnk),
                                    group.linkId
                                  )
                                }
                                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-red-700 text-white hover:bg-red-600 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                Delete Link
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200 dark:divide-zinc-800/80">
                          {group.reports.map((rpt) => (
                            <div
                              key={rpt.id}
                              className="px-3.5 py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                            >
                              <div className="space-y-0.5 min-w-0">
                                <p className="text-zinc-800 dark:text-zinc-200 font-medium">
                                  {REPORT_REASON_LABELS[rpt.reason as ReportReason] ??
                                    rpt.reason}
                                  <span className="text-zinc-500 font-normal ml-2">
                                    reported by{' '}
                                    {rpt.reporterId
                                      ? `@${rpt.reporterName}`
                                      : rpt.reporterName || 'Guest'}
                                  </span>
                                </p>
                                {rpt.details && (
                                  <p className="text-zinc-600 dark:text-zinc-400 break-words">
                                    &ldquo;{rpt.details}&rdquo;
                                  </p>
                                )}
                              </div>
                              <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                                {rpt.createdAt
                                  ? new Date(rpt.createdAt).toLocaleDateString()
                                  : ''}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Member Tiers (Admin Only) */}
          {isAdmin && activeTab === 'members' && (
            <div className="space-y-4">
              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                Assign tiers to registered handles. Submitters queue links as pending; Approved Submitters have links automatically accepted; Moderators can verify or reject links; Admins have full rights.
              </p>

              {members.length === 0 ? (
                <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-8 text-center text-sm text-zinc-600 dark:text-zinc-400">
                  No registered members found yet. Members appear here as soon as they create a handle.
                </div>
              ) : (
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border-t border-b border-zinc-200 dark:border-zinc-800">
                  {members.map((member) => {
                    const isSelf = member.uid === currentUserId;
                    const isBusy = busyId === member.uid;
                    return (
                      <div
                        key={member.uid}
                        className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-100 truncate">
                            @{member.handle}
                            {isSelf ? ' (You)' : ''}
                          </p>
                          <p className="text-xs font-mono text-zinc-500 truncate">
                            ID: {member.uid}
                          </p>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <label
                            htmlFor={`role-${member.uid}`}
                            className="sr-only"
                          >
                            Role for {member.displayName}
                          </label>
                          <select
                            id={`role-${member.uid}`}
                            value={member.role}
                            disabled={isBusy || isSelf}
                            onChange={(e) =>
                              handleAction(
                                () =>
                                  onUpdateMemberRole(
                                    member.uid,
                                    e.target.value as MemberRole
                                  ),
                                member.uid
                              )
                            }
                            className="px-3 py-2 text-xs font-medium bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500 disabled:opacity-60"
                          >
                            <option value="submitter">Submitter (Pending review)</option>
                            <option value="approved_submitter">Approved Submitter (Auto-verified)</option>
                            <option value="moderator">Moderator (Verify links)</option>
                            <option value="admin">Admin (Full rights)</option>
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Link Policy (Allowed Domains & Maximum Link Caps) */}
          {isAdmin && activeTab === 'policy' && (
            <form onSubmit={handlePolicySubmit} className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    Max Links Per Approved Domain (1–{FIELD_LIMITS.maxTitleCap})
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={FIELD_LIMITS.maxTitleCap}
                    required
                    value={draftMaxTitle}
                    onChange={(e) => setDraftMaxTitle(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm font-mono tabular-nums bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                  />
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">
                    Maximum links allowed from each approved domain per movie or TV episode slot.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    Max Links Per Non-Admin Member (1–{FIELD_LIMITS.maxUserCap})
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={FIELD_LIMITS.maxUserCap}
                    required
                    value={draftMaxUser}
                    onChange={(e) => setDraftMaxUser(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm font-mono tabular-nums bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                  />
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">
                    Total active links each non-admin member may contribute.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Approved Submission Domains &amp; Host Display Order ({draftDomains.length} / {FIELD_LIMITS.maxDomainsCount})
                  </label>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">
                    Submitted links are grouped by host in this priority order (#1 appears first). Use the arrows to reorder hosts, then click Save Link Policy.
                  </p>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Add domain (e.g., bfi.org.uk or kanopy.com)"
                    value={newDomainInput}
                    onChange={(e) => setNewDomainInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddDomain();
                      }
                    }}
                    className="flex-1 px-3 py-2 text-sm font-mono bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={handleAddDomain}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-white cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Add Domain
                  </button>
                </div>

                <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 divide-y divide-zinc-200 dark:divide-zinc-800 max-h-64 overflow-y-auto">
                  {draftDomains.map((dom, idx) => (
                    <div
                      key={dom}
                      className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono text-[11px] text-zinc-500 w-6 shrink-0 tabular-nums">
                          #{idx + 1}
                        </span>
                        <DomainFavicon domain={dom} size="sm" />
                        <span className="font-mono text-zinc-800 dark:text-zinc-200 truncate">{dom}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveDomain(idx, -1)}
                          aria-label={`Move ${dom} up`}
                          title="Move up"
                          className="w-7 h-7 flex items-center justify-center border border-zinc-300 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:border-zinc-500 dark:hover:border-zinc-600 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === draftDomains.length - 1}
                          onClick={() => handleMoveDomain(idx, 1)}
                          aria-label={`Move ${dom} down`}
                          title="Move down"
                          className="w-7 h-7 flex items-center justify-center border border-zinc-300 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:border-zinc-500 dark:hover:border-zinc-600 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveDomain(dom)}
                          aria-label={`Remove ${dom}`}
                          className="text-zinc-600 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer px-2 py-1 ml-1"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-zinc-200 dark:border-zinc-800">
                <button
                  type="submit"
                  disabled={savingPolicy}
                  className="px-5 py-2.5 text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {savingPolicy ? 'Saving Policy...' : 'Save Link Policy'}
                </button>
              </div>
            </form>
          )}

          {/* Tab: Site Branding & Index Copy (Admin Only) */}
          {isAdmin && activeTab === 'branding' && (
            <form onSubmit={handleBrandingSubmit} className="space-y-5">
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Customize your site name, main index headline and intro text, and footer copy without editing source files. Changes appear immediately across the header, hero banner, browser tab, and footer.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    Site Title (Header, Footer &amp; Browser Tab) *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    placeholder="CineArchive"
                    value={draftSiteTitle}
                    onChange={(e) => setDraftSiteTitle(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    Index Eyebrow Label (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    placeholder="Film & Television Screening Index"
                    value={draftHeroEyebrow}
                    onChange={(e) => setDraftHeroEyebrow(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Site Logo / Header Icon URL (Optional)
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setDraftSiteLogoUrl(DEFAULT_SITE_BRANDING.siteLogoUrl)
                      }
                      className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 cursor-pointer"
                    >
                      Use Default
                    </button>
                    {draftSiteLogoUrl && (
                      <button
                        type="button"
                        onClick={() => setDraftSiteLogoUrl('')}
                        className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 border border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-950 flex items-center justify-center shrink-0 overflow-hidden">
                    {isRenderableLogoSrc(draftSiteLogoUrl) ? (
                      <img
                        src={isRenderableLogoSrc(draftSiteLogoUrl) as string}
                        alt="Site logo preview"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-[10px] font-mono text-zinc-500">
                        None
                      </span>
                    )}
                  </div>
                  <input
                    type="text"
                    maxLength={600}
                    placeholder="https://example.com/logo.png or /src/assets/images/site_logo.jpg"
                    value={draftSiteLogoUrl}
                    onChange={(e) => setDraftSiteLogoUrl(e.target.value)}
                    className="flex-1 min-w-0 px-3 py-2.5 bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 font-mono text-xs"
                  />
                </div>
                <p className="text-[11px] text-zinc-500 mt-1">
                  Square image displayed next to your Site Title in the top bar (28×28px). Leave blank to hide the icon.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Main Index Headline *
                </label>
                <input
                  type="text"
                  required
                  maxLength={160}
                  placeholder="Cinema and television, linked by viewers."
                  value={draftHeroHeadline}
                  onChange={(e) => setDraftHeroHeadline(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Main Index Description Text
                </label>
                <textarea
                  rows={3}
                  maxLength={500}
                  placeholder="Describe your site and community links..."
                  value={draftHeroDescription}
                  onChange={(e) => setDraftHeroDescription(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                />
                <p className="text-[11px] text-zinc-500 mt-1">
                  {draftHeroDescription.length} / 500 characters
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Footer Text
                </label>
                <input
                  type="text"
                  maxLength={200}
                  placeholder="Catalog powered by TMDB & TVMaze APIs"
                  value={draftFooterText}
                  onChange={(e) => setDraftFooterText(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                />
                <p className="text-[11px] text-zinc-500 mt-1">
                  Displayed next to your Site Title at the bottom of every page.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-zinc-200 dark:border-zinc-800">
                <button
                  type="button"
                  disabled={savingBranding}
                  onClick={handleResetBrandingDraft}
                  className="px-4 py-2.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  Reset to Defaults
                </button>
                <button
                  type="submit"
                  disabled={savingBranding}
                  className="px-5 py-2.5 text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {savingBranding ? 'Saving Branding...' : 'Save Site Branding'}
                </button>
              </div>
            </form>
          )}

          {/* Tab 4: Ad Slots (Admin Only) */}
          {isAdmin && activeTab === 'ad' && (
            <form onSubmit={handleAdSubmit} className="space-y-5">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 w-fit">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAdSlot('hero_top_right');
                    setError(null);
                  }}
                  className={`px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    selectedAdSlot === 'hero_top_right'
                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-xs dark:shadow-none'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  Hero Banner (Top-Right)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAdSlot('livetv_728x90');
                    setError(null);
                  }}
                  className={`px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    selectedAdSlot === 'livetv_728x90'
                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-xs dark:shadow-none'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  Live TV Ad (728×90)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAdSlot('modal_320x100');
                    setError(null);
                  }}
                  className={`px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    selectedAdSlot === 'modal_320x100'
                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-xs dark:shadow-none'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  Title Detail Ad (500×100)
                </button>
              </div>

              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                {selectedAdSlot === 'modal_320x100'
                  ? 'Configure the 500×100 advertisement space inside each movie/series detail modal. Add a 500×100 banner image URL, optional click-through destination URL, or compact sponsor copy.'
                  : selectedAdSlot === 'livetv_728x90'
                    ? 'Configure the 728×90 leaderboard advertisement space displayed between the 1st and 2nd rows on the Live TV page. Add a 728×90 banner image URL, optional click-through destination URL, or compact sponsor copy.'
                    : 'Configure the top-right hero advertisement slot. Add a banner image URL, optional click-through destination URL, or text sponsor copy. Leave all fields blank to display the default open ad space placeholder.'}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    Banner Image URL (Optional)
                  </label>
                  <input
                    type="url"
                    placeholder={
                      selectedAdSlot === 'modal_320x100'
                        ? 'https://example.com/banner-500x100.jpg'
                        : selectedAdSlot === 'livetv_728x90'
                          ? 'https://example.com/banner-728x90.jpg'
                          : 'https://example.com/banner-1200x680.jpg'
                    }
                    maxLength={600}
                    value={draftAdImageUrl}
                    onChange={(e) => setDraftAdImageUrl(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                  <p className="text-[11px] text-zinc-500 mt-1">
                    {selectedAdSlot === 'modal_320x100'
                      ? 'Recommended 500×100 https:// image.'
                      : selectedAdSlot === 'livetv_728x90'
                        ? 'Recommended 728×90 https:// image — automatically resizes to fit the container.'
                        : 'Any https:// image — automatically resizes to fit the top-right ad container.'}
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    Click-Through Destination URL (Optional)
                  </label>
                  <input
                    type="url"
                    placeholder="https://sponsor-site.com"
                    maxLength={800}
                    value={draftAdTargetUrl}
                    onChange={(e) => setDraftAdTargetUrl(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                  <p className="text-[11px] text-zinc-500 mt-1">
                    Opens in a new tab with rel=&quot;noopener noreferrer sponsored&quot;.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    Headline / Sponsor Name (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g., Featured Partner or Campaign Title"
                    maxLength={120}
                    value={draftAdTitle}
                    onChange={(e) => setDraftAdTitle(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    Button / CTA Label (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g., Learn More or Visit Sponsor"
                    maxLength={40}
                    value={draftAdCtaLabel}
                    onChange={(e) => setDraftAdCtaLabel(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Sponsor Description / Tagline (Optional)
                </label>
                <textarea
                  rows={2}
                  placeholder="Short promotional copy shown on the ad card or banner overlay."
                  maxLength={240}
                  value={draftAdSubtitle}
                  onChange={(e) => setDraftAdSubtitle(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-zinc-200 dark:border-zinc-800">
                <button
                  type="button"
                  disabled={savingAd}
                  onClick={handleClearAd}
                  className="px-4 py-2.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-red-500 hover:text-red-600 dark:hover:text-red-300 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  Clear Ad Slot
                </button>
                <button
                  type="submit"
                  disabled={savingAd}
                  className="px-5 py-2.5 text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {savingAd ? 'Saving Ad...' : 'Save Ad Slot'}
                </button>
              </div>
            </form>
          )}

          {/* Tab 5: TVMaze Sync & URL Import (Admin Only) */}
          {isAdmin && activeTab === 'tvmaze' && (
            <div className="space-y-6">
              <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Local TVMaze Show Database (SQLite)
                    </h3>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1 leading-relaxed max-w-xl">
                      Sync TVMaze&apos;s paginated show index directly into your Pi&apos;s SQLite database so every show is instantly browsable and searchable without rate limits or waiting.
                    </p>
                  </div>
                  <div className="text-right font-mono">
                    <p className="text-lg font-semibold text-zinc-900 dark:text-zinc-50 tabular-nums">
                      {tvMazeStatus
                        ? tvMazeStatus.totalSyncedShows.toLocaleString()
                        : '—'}
                    </p>
                    <p className="text-[11px] text-zinc-600 dark:text-zinc-400">shows stored</p>
                  </div>
                </div>

                {tvMazeStatus && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-zinc-200 dark:border-zinc-800 text-xs">
                    <div>
                      <p className="text-zinc-500">Status</p>
                      <p className="font-mono text-zinc-800 dark:text-zinc-200 mt-0.5">
                        {tvMazeStatus.syncing
                          ? `Syncing page ${tvMazeStatus.currentPage ?? tvMazeStatus.nextPage}...`
                          : tvMazeStatus.completed
                            ? 'Full index synced'
                            : 'Idle'}
                      </p>
                    </div>
                    <div>
                      <p className="text-zinc-500">Next Page</p>
                      <p className="font-mono text-zinc-800 dark:text-zinc-200 mt-0.5 tabular-nums">
                        Page {tvMazeStatus.nextPage}
                      </p>
                    </div>
                    <div>
                      <p className="text-zinc-500">This Run</p>
                      <p className="font-mono text-zinc-800 dark:text-zinc-200 mt-0.5 tabular-nums">
                        +{tvMazeStatus.showsAddedThisRun.toLocaleString()} ({tvMazeStatus.pagesProcessedThisRun} pages)
                      </p>
                    </div>
                    <div>
                      <p className="text-zinc-500">Last Sync</p>
                      <p className="font-mono text-zinc-800 dark:text-zinc-200 mt-0.5">
                        {tvMazeStatus.lastSyncedAt > 0
                          ? new Date(tvMazeStatus.lastSyncedAt).toLocaleTimeString()
                          : 'Never'}
                      </p>
                    </div>
                  </div>
                )}

                {tvMazeStatus?.lastError && (
                  <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 p-2.5">
                    {tvMazeStatus.lastError}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  {tvMazeStatus?.syncing ? (
                    <button
                      type="button"
                      disabled={tvMazeBusy || !authToken}
                      onClick={async () => {
                        if (!authToken) return;
                        setTvMazeBusy(true);
                        setError(null);
                        try {
                          const st = await stopTvMazeSync(authToken);
                          setTvMazeStatus(st);
                          onCatalogRefresh?.();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Unable to stop sync.');
                        } finally {
                          setTvMazeBusy(false);
                        }
                      }}
                      className="px-4 py-2 text-xs font-medium bg-red-700 text-white hover:bg-red-600 disabled:opacity-50 cursor-pointer"
                    >
                      Stop Background Sync
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={tvMazeBusy || !authToken}
                        onClick={async () => {
                          if (!authToken) return;
                          setTvMazeBusy(true);
                          setError(null);
                          setTvMazeNote(null);
                          try {
                            const st = await startTvMazeSync(authToken);
                            setTvMazeStatus(st);
                            setTvMazeNote('Background full TVMaze sync started (~250 shows/page).');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Unable to start sync.');
                          } finally {
                            setTvMazeBusy(false);
                          }
                        }}
                        className="px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
                      >
                        Sync All TVMaze Shows
                      </button>

                      <button
                        type="button"
                        disabled={tvMazeBusy || !authToken}
                        onClick={async () => {
                          if (!authToken) return;
                          setTvMazeBusy(true);
                          setError(null);
                          setTvMazeNote(null);
                          try {
                            const st = await startTvMazeSync(authToken, { maxPages: 20 });
                            setTvMazeStatus(st);
                            setTvMazeNote('Syncing next 20 TVMaze pages (~5,000 shows)...');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Unable to start batch sync.');
                          } finally {
                            setTvMazeBusy(false);
                          }
                        }}
                        className="px-4 py-2 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 disabled:opacity-50 cursor-pointer"
                      >
                        Sync Next 20 Pages (~5,000 shows)
                      </button>

                      <button
                        type="button"
                        disabled={tvMazeBusy || !authToken}
                        onClick={async () => {
                          if (!authToken) return;
                          setTvMazeBusy(true);
                          setError(null);
                          try {
                            const st = await startTvMazeSync(authToken, {
                              maxPages: 20,
                              reset: true,
                            });
                            setTvMazeStatus(st);
                            setTvMazeNote('Restarted TVMaze sync from page 0.');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Unable to restart sync.');
                          } finally {
                            setTvMazeBusy(false);
                          }
                        }}
                        className="px-3 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-600 disabled:opacity-50 cursor-pointer"
                      >
                        Restart from Page 0
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-3">
                <div>
                  <label className="block text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Batch Import TVMaze Show or Page URLs
                  </label>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">
                    Paste one or more TVMaze show URLs (e.g.{' '}
                    <span className="font-mono text-zinc-800 dark:text-zinc-300">
                      https://www.tvmaze.com/shows/82/game-of-thrones
                    </span>
                    ), API page URLs (
                    <span className="font-mono text-zinc-800 dark:text-zinc-300">
                      https://api.tvmaze.com/shows?page=5
                    </span>
                    ), or numeric show IDs separated by new lines.
                  </p>
                </div>

                <textarea
                  rows={5}
                  value={tvMazeUrlsInput}
                  onChange={(e) => setTvMazeUrlsInput(e.target.value)}
                  placeholder={`https://www.tvmaze.com/shows/82/game-of-thrones\nhttps://www.tvmaze.com/shows/169/breaking-bad\nhttps://api.tvmaze.com/shows?page=2`}
                  className="w-full px-3 py-2.5 text-xs font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                />

                {tvMazeNote && (
                  <p className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 p-2.5">
                    {tvMazeNote}
                  </p>
                )}

                <div className="flex items-center justify-end gap-3">
                  <button
                    type="button"
                    disabled={tvMazeBusy || !authToken || !tvMazeUrlsInput.trim()}
                    onClick={async () => {
                      if (!authToken || !tvMazeUrlsInput.trim()) return;
                      setTvMazeBusy(true);
                      setError(null);
                      setTvMazeNote(null);
                      try {
                        const res = await importTvMazeUrls(authToken, tvMazeUrlsInput);
                        setTvMazeStatus(res.status);
                        setTvMazeUrlsInput('');
                        setTvMazeNote(
                          `Imported ${res.imported.toLocaleString()} TVMaze show${res.imported === 1 ? '' : 's'}${res.failed > 0 ? ` (${res.failed} failed/invalid)` : ''}.`
                        );
                        onCatalogRefresh?.();
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Unable to import TVMaze URLs.');
                      } finally {
                        setTvMazeBusy(false);
                      }
                    }}
                    className="px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
                  >
                    {tvMazeBusy ? 'Importing...' : 'Import TVMaze URLs'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Tab 7: TMDB Movie Database Sync & Batch URL Import */}
          {isAdmin && activeTab === 'tmdb' && (
            <div className="space-y-6">
              <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      TMDB Full Movie Database Sync
                    </h3>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1 max-w-xl leading-relaxed">
                      Sync movies from The Movie Database (TMDB) directly into your local SQLite database so every film is browsable and searchable even without links yet. Use Popular Sync (top 10,000 films) or Year-by-Year Sync (2026 down to 1900) for the full archive.
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-2xl font-semibold text-zinc-900 dark:text-zinc-50 tabular-nums">
                      {tmdbStatus
                        ? tmdbStatus.totalSyncedMovies.toLocaleString()
                        : '—'}
                    </p>
                    <p className="text-[11px] text-zinc-600 dark:text-zinc-400">movies stored</p>
                  </div>
                </div>

                {tmdbStatus && !tmdbStatus.tmdbConfigured && (
                  <div className="p-3.5 text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 space-y-1.5">
                    <p className="font-semibold text-amber-900 dark:text-amber-100">
                      TMDB API Key Required in Server Environment
                    </p>
                    <p className="leading-relaxed text-amber-800/90 dark:text-amber-200/90">
                      Add <span className="font-mono text-amber-900 dark:text-amber-100">TMDB_API_KEY=your_key_here</span> to your <span className="font-mono text-amber-900 dark:text-amber-100">.env</span> file on the Raspberry Pi (or AI Studio Secrets) and restart the server (<span className="font-mono text-amber-900 dark:text-amber-100">sudo systemctl restart cinearchive</span>) to enable TMDB movie syncing.
                    </p>
                  </div>
                )}

                {tmdbStatus && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-zinc-200 dark:border-zinc-800 text-xs">
                    <div>
                      <p className="text-zinc-500">Status</p>
                      <p className="font-mono text-zinc-800 dark:text-zinc-200 mt-0.5">
                        {tmdbStatus.syncing
                          ? tmdbStatus.activeYear
                            ? `Syncing ${tmdbStatus.activeYear} (p.${tmdbStatus.activePage ?? 1})`
                            : `Syncing page ${tmdbStatus.activePage ?? tmdbStatus.nextPage}...`
                          : tmdbStatus.completed
                            ? 'Sync completed'
                            : 'Idle'}
                      </p>
                    </div>
                    <div>
                      <p className="text-zinc-500">Mode / Position</p>
                      <p className="font-mono text-zinc-800 dark:text-zinc-200 mt-0.5 tabular-nums">
                        {tmdbStatus.mode === 'year'
                          ? `${tmdbStatus.currentYear} · p.${tmdbStatus.nextPage}`
                          : `Popular · p.${tmdbStatus.nextPage}`}
                      </p>
                    </div>
                    <div>
                      <p className="text-zinc-500">This Run</p>
                      <p className="font-mono text-zinc-800 dark:text-zinc-200 mt-0.5 tabular-nums">
                        +{tmdbStatus.moviesAddedThisRun.toLocaleString()} ({tmdbStatus.pagesProcessedThisRun} pages)
                      </p>
                    </div>
                    <div>
                      <p className="text-zinc-500">Last Sync</p>
                      <p className="font-mono text-zinc-800 dark:text-zinc-200 mt-0.5">
                        {tmdbStatus.lastSyncedAt > 0
                          ? new Date(tmdbStatus.lastSyncedAt).toLocaleTimeString()
                          : 'Never'}
                      </p>
                    </div>
                  </div>
                )}

                {tmdbStatus?.lastError && (
                  <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 p-2.5">
                    {tmdbStatus.lastError}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  {tmdbStatus?.syncing ? (
                    <button
                      type="button"
                      disabled={tmdbBusy || !authToken}
                      onClick={async () => {
                        if (!authToken) return;
                        setTmdbBusy(true);
                        setError(null);
                        try {
                          const st = await stopTmdbSync(authToken);
                          setTmdbStatus(st);
                          onCatalogRefresh?.();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Unable to stop TMDB sync.');
                        } finally {
                          setTmdbBusy(false);
                        }
                      }}
                      className="px-4 py-2 text-xs font-medium bg-red-700 text-white hover:bg-red-600 disabled:opacity-50 cursor-pointer"
                    >
                      Stop Background Sync
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={tmdbBusy || !authToken || !tmdbStatus?.tmdbConfigured}
                        onClick={async () => {
                          if (!authToken) return;
                          setTmdbBusy(true);
                          setError(null);
                          setTmdbNote(null);
                          try {
                            const st = await startTmdbSync(authToken, {
                              mode: 'popular',
                              reset: tmdbStatus?.mode !== 'popular',
                            });
                            setTmdbStatus(st);
                            setTmdbNote('Syncing top 10,000 popular TMDB movies (~20/page)...');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Unable to start TMDB sync.');
                          } finally {
                            setTmdbBusy(false);
                          }
                        }}
                        className="px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
                      >
                        Sync Popular Movies (Up to 10,000)
                      </button>

                      <button
                        type="button"
                        disabled={tmdbBusy || !authToken || !tmdbStatus?.tmdbConfigured}
                        onClick={async () => {
                          if (!authToken) return;
                          setTmdbBusy(true);
                          setError(null);
                          setTmdbNote(null);
                          try {
                            const st = await startTmdbSync(authToken, {
                              mode: 'year',
                            });
                            setTmdbStatus(st);
                            setTmdbNote('Syncing full TMDB movie archive year-by-year (2026 down to 1900)...');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Unable to start full year-by-year sync.');
                          } finally {
                            setTmdbBusy(false);
                          }
                        }}
                        className="px-4 py-2 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 hover:border-zinc-500 dark:hover:border-zinc-400 disabled:opacity-50 cursor-pointer"
                      >
                        Sync All Movies by Year (2026 → 1900)
                      </button>

                      <button
                        type="button"
                        disabled={tmdbBusy || !authToken || !tmdbStatus?.tmdbConfigured}
                        onClick={async () => {
                          if (!authToken) return;
                          setTmdbBusy(true);
                          setError(null);
                          setTmdbNote(null);
                          try {
                            const st = await startTmdbSync(authToken, {
                              mode: tmdbStatus?.mode ?? 'popular',
                              maxPages: 50,
                            });
                            setTmdbStatus(st);
                            setTmdbNote('Syncing next 50 TMDB pages (~1,000 movies)...');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Unable to start batch sync.');
                          } finally {
                            setTmdbBusy(false);
                          }
                        }}
                        className="px-4 py-2 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 disabled:opacity-50 cursor-pointer"
                      >
                        Sync Next 50 Pages (~1,000)
                      </button>

                      <button
                        type="button"
                        disabled={tmdbBusy || !authToken || !tmdbStatus?.tmdbConfigured}
                        onClick={async () => {
                          if (!authToken) return;
                          setTmdbBusy(true);
                          setError(null);
                          try {
                            const st = await startTmdbSync(authToken, {
                              mode: tmdbStatus?.mode ?? 'popular',
                              maxPages: 50,
                              reset: true,
                            });
                            setTmdbStatus(st);
                            setTmdbNote('Restarted TMDB movie sync from page 1.');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'Unable to restart TMDB sync.');
                          } finally {
                            setTmdbBusy(false);
                          }
                        }}
                        className="px-3 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-600 disabled:opacity-50 cursor-pointer"
                      >
                        Restart
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-3">
                <div>
                  <label className="block text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Batch Import TMDB Movie URLs or IDs
                  </label>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">
                    Paste one or more TMDB movie URLs (e.g.{' '}
                    <span className="font-mono text-zinc-800 dark:text-zinc-300">
                      https://www.themoviedb.org/movie/550-fight-club
                    </span>
                    ) or numeric TMDB movie IDs separated by new lines.
                  </p>
                </div>

                <textarea
                  rows={5}
                  value={tmdbUrlsInput}
                  onChange={(e) => setTmdbUrlsInput(e.target.value)}
                  placeholder={`https://www.themoviedb.org/movie/550-fight-club\nhttps://www.themoviedb.org/movie/27205-inception\n157336`}
                  className="w-full px-3 py-2.5 text-xs font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                />

                {tmdbNote && (
                  <p className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 p-2.5">
                    {tmdbNote}
                  </p>
                )}

                <div className="flex items-center justify-end gap-3">
                  <button
                    type="button"
                    disabled={
                      tmdbBusy ||
                      !authToken ||
                      !tmdbUrlsInput.trim() ||
                      !tmdbStatus?.tmdbConfigured
                    }
                    onClick={async () => {
                      if (!authToken || !tmdbUrlsInput.trim()) return;
                      setTmdbBusy(true);
                      setError(null);
                      setTmdbNote(null);
                      try {
                        const res = await importTmdbUrls(authToken, tmdbUrlsInput);
                        setTmdbStatus(res.status);
                        setTmdbUrlsInput('');
                        setTmdbNote(
                          `Imported ${res.imported.toLocaleString()} TMDB movie${res.imported === 1 ? '' : 's'}${res.failed > 0 ? ` (${res.failed} failed/invalid)` : ''}.`
                        );
                        onCatalogRefresh?.();
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Unable to import TMDB URLs.');
                      } finally {
                        setTmdbBusy(false);
                      }
                    }}
                    className="px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
                  >
                    {tmdbBusy ? 'Importing...' : 'Import TMDB Movies'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Tab: Live TV Streams (Admin Only) */}
          {isAdmin && activeTab === 'livetv' && (
            <div className="space-y-6">
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Add <span className="font-mono text-zinc-800 dark:text-zinc-200">.m3u8</span> (HLS) or{' '}
                <span className="font-mono text-zinc-800 dark:text-zinc-200">.ts</span> (MPEG-TS) live stream URLs to display in the public 3×3 <strong>Live TV</strong> grid. Note that streams must allow browser playback (HTTPS/CORS) from your domain.
              </p>

              {liveTvNote && (
                <p className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 p-2.5">
                  {liveTvNote}
                </p>
              )}

              {/* Add / Edit Single Channel Form */}
              <form
                onSubmit={handleLiveTvSubmit}
                className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {editingLiveTvId ? 'Edit Live TV Channel' : 'Add Live TV Stream'}
                  </h3>
                  {editingLiveTvId && (
                    <button
                      type="button"
                      onClick={resetLiveTvForm}
                      className="text-xs text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer"
                    >
                      Cancel Edit
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                      Channel Name *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      placeholder="e.g., NASA TV Public"
                      value={draftLiveName}
                      onChange={(e) => setDraftLiveName(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                      Category
                    </label>
                    <input
                      type="text"
                      maxLength={40}
                      placeholder="General, News, Sports, Cinema..."
                      value={draftLiveCategory}
                      onChange={(e) => setDraftLiveCategory(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    Stream URL (.m3u8 or .ts) *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={1200}
                    placeholder="https://example.com/live/stream.m3u8 or https://example.com:8080/live/channel.ts"
                    value={draftLiveUrl}
                    onChange={(e) => setDraftLiveUrl(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                      Stream Format
                    </label>
                    <select
                      value={draftLiveFormat}
                      onChange={(e) =>
                        setDraftLiveFormat(e.target.value as LiveStreamFormat)
                      }
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                    >
                      <option value="auto">Auto-detect (.m3u8 / .ts)</option>
                      <option value="hls">HLS (.m3u8)</option>
                      <option value="mpegts">MPEG-TS (.ts)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                      Channel Logo URL (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={600}
                      placeholder="https://example.com/logo.png"
                      value={draftLiveLogoUrl}
                      onChange={(e) => setDraftLiveLogoUrl(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                      Sort Order
                    </label>
                    <input
                      type="number"
                      min={-9999}
                      max={99999}
                      value={draftLiveOrder}
                      onChange={(e) => setDraftLiveOrder(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={liveTvBusy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    {liveTvBusy
                      ? 'Saving...'
                      : editingLiveTvId
                        ? 'Update Channel'
                        : 'Add Channel'}
                  </button>
                </div>
              </form>

              {/* Batch Import (.m3u8 / .ts / M3U snippets) */}
              <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Batch Import Stream URLs or M3U Snippets
                    </h3>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">
                      Paste one URL per line, <span className="font-mono text-zinc-800 dark:text-zinc-300">Channel Name | https://.../stream.m3u8</span>, or <span className="font-mono text-zinc-800 dark:text-zinc-300">#EXTINF</span> M3U entries.
                    </p>
                  </div>
                  <input
                    type="text"
                    maxLength={40}
                    placeholder="Default category"
                    value={bulkLiveCategory}
                    onChange={(e) => setBulkLiveCategory(e.target.value)}
                    aria-label="Default category for batch import"
                    className="px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 w-36 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <textarea
                  rows={4}
                  value={bulkLiveInput}
                  onChange={(e) => setBulkLiveInput(e.target.value)}
                  placeholder={`News 24 | https://example.com/live/news.m3u8\nSports Feed | https://example.com/live/sports.ts`}
                  className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                />

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={liveTvBusy || !bulkLiveInput.trim()}
                    onClick={handleLiveTvBulkImport}
                    className="px-4 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 disabled:opacity-50 cursor-pointer"
                  >
                    {liveTvBusy ? 'Importing...' : 'Batch Import Streams'}
                  </button>
                </div>
              </div>

              {/* Configured Live TV Channels List */}
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Saved Channels ({liveTvChannels.length})
                </h3>
                {liveTvChannels.length === 0 ? (
                  <p className="text-xs text-zinc-500 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4">
                    No Live TV channels added yet. Add a stream URL above to populate the Live TV tab.
                  </p>
                ) : (
                  <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950">
                    {liveTvChannels.map((ch) => {
                      const kind = detectLiveStreamKind(ch.streamUrl, ch.streamFormat);
                      return (
                        <div
                          key={ch.id}
                          className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                                {ch.name}
                              </span>
                              <span className="text-zinc-500">·</span>
                              <span className="text-zinc-600 dark:text-zinc-400">{ch.category}</span>
                              <span className="text-zinc-500">·</span>
                              <span className="font-mono uppercase text-[11px] text-zinc-700 dark:text-zinc-300">
                                {kind === 'mpegts' ? 'MPEG-TS (.ts)' : 'HLS (.m3u8)'}
                              </span>
                              <span className="text-zinc-500">·</span>
                              <span className="font-mono text-[11px] text-zinc-500">
                                #{ch.sortOrder}
                              </span>
                            </div>
                            <p className="text-[11px] font-mono text-zinc-500 truncate mt-1">
                              {ch.streamUrl}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={liveTvBusy}
                              onClick={() => startEditLiveTvChannel(ch)}
                              className="px-2.5 py-1.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={liveTvBusy}
                              onClick={async () => {
                                setError(null);
                                setLiveTvNote(null);
                                setLiveTvBusy(true);
                                try {
                                  await onDeleteLiveTvChannel(ch.id);
                                  if (editingLiveTvId === ch.id) resetLiveTvForm();
                                  setLiveTvNote(`Removed "${ch.name}".`);
                                } catch (err) {
                                  setError(
                                    err instanceof Error
                                      ? err.message
                                      : 'Unable to delete channel.'
                                  );
                                } finally {
                                  setLiveTvBusy(false);
                                }
                              }}
                              aria-label={`Delete ${ch.name}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-red-300 dark:border-red-900/80 text-red-600 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/60 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              Remove
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab: Site Backup & Restore (Admin Only) */}
          {isAdmin && activeTab === 'backup' && (
            <div className="space-y-6">
              <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                      Current Site Snapshot
                    </h3>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">
                      Exports accounts, roles, submitted titles, verified/pending links, click counts, votes, reports, Live TV streams, forum discussions, team chat messages, branding, ad slots, and link rules into a single portable JSON file.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3">
                    <p className="text-zinc-500 dark:text-zinc-400">Accounts</p>
                    <p className="font-mono text-base font-semibold tabular-nums text-zinc-950 dark:text-zinc-100 mt-0.5">
                      {(backupSummary?.users ?? members.length).toLocaleString()}
                    </p>
                  </div>
                  <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3">
                    <p className="text-zinc-500 dark:text-zinc-400">Media Links</p>
                    <p className="font-mono text-base font-semibold tabular-nums text-zinc-950 dark:text-zinc-100 mt-0.5">
                      {(backupSummary?.mediaLinks ?? links.length).toLocaleString()}
                    </p>
                  </div>
                  <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3">
                    <p className="text-zinc-500 dark:text-zinc-400">
                      Live TV &amp; Forum
                    </p>
                    <p className="font-mono text-base font-semibold tabular-nums text-zinc-950 dark:text-zinc-100 mt-0.5">
                      {(
                        (backupSummary?.liveTvChannels ?? liveTvChannels.length) +
                        (backupSummary?.forumThreads ?? 0) +
                        (backupSummary?.forumReplies ?? 0)
                      ).toLocaleString()}
                    </p>
                  </div>
                  <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3">
                    <p className="text-zinc-500 dark:text-zinc-400">
                      Synced Catalog
                    </p>
                    <p className="font-mono text-base font-semibold tabular-nums text-zinc-950 dark:text-zinc-100 mt-0.5">
                      {(
                        (backupSummary?.tmdbMovieCatalog ?? 0) +
                        (backupSummary?.tvMazeCatalog ?? 0)
                      ).toLocaleString()}
                    </p>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={backupIncludeCatalog}
                    onChange={(e) => setBackupIncludeCatalog(e.target.checked)}
                    className="mt-0.5 accent-blue-600 cursor-pointer"
                  />
                  <span>
                    Include synced TMDB &amp; TVMaze movie/TV catalog cache (
                    {(backupSummary?.tmdbMovieCatalog ?? 0).toLocaleString()} movies ·{' '}
                    {(backupSummary?.tvMazeCatalog ?? 0).toLocaleString()} shows). Keep checked for a complete restore, or uncheck for a small essentials-only backup.
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    disabled={backupBusy || restoreBusy || !authToken}
                    onClick={async () => {
                      if (!authToken) return;
                      setBackupBusy(true);
                      setError(null);
                      setBackupNote(null);
                      try {
                        const { blob, filename, sizeBytes } =
                          await downloadSiteBackup(authToken, backupIncludeCatalog);
                        const objectUrl = URL.createObjectURL(blob);
                        const linkEl = document.createElement('a');
                        linkEl.href = objectUrl;
                        linkEl.download = filename;
                        document.body.appendChild(linkEl);
                        linkEl.click();
                        linkEl.remove();
                        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
                        const kb = Math.max(1, Math.round(sizeBytes / 1024));
                        const sizeLabel =
                          kb >= 1024
                            ? `${(kb / 1024).toFixed(1)} MB`
                            : `${kb.toLocaleString()} KB`;
                        setBackupNote(
                          `Backup created and downloaded as ${filename} (${sizeLabel}).`
                        );
                      } catch (err) {
                        setError(
                          err instanceof Error
                            ? err.message
                            : 'Unable to create site backup.'
                        );
                      } finally {
                        setBackupBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" aria-hidden="true" />
                    {backupBusy ? 'Creating Backup...' : 'Download Site Backup'}
                  </button>
                </div>
              </div>

              {backupNote && (
                <div className="flex items-start gap-2.5 text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 p-3">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{backupNote}</span>
                </div>
              )}

              {/* Restore Section */}
              <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-4 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-100">
                    Restore from Backup File
                  </h3>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">
                    Select a previously downloaded <span className="font-mono">.json</span> backup file to preview its contents and restore the site in a single atomic transaction.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer">
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    Choose Backup File (.json)
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="sr-only"
                      disabled={restoreBusy}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setError(null);
                        setBackupNote(null);
                        setRestoreConfirmOpen(false);
                        try {
                          const raw = await file.text();
                          const parsed = JSON.parse(raw) as SiteBackupPayload;
                          if (
                            !parsed ||
                            parsed.format !== 'cinearchive-backup' ||
                            parsed.version !== 1 ||
                            !parsed.tables ||
                            typeof parsed.tables !== 'object'
                          ) {
                            setRestorePreview(null);
                            setRestoreFileName('');
                            setError(
                              'Selected file is not a valid CineArchive backup.'
                            );
                            return;
                          }
                          setRestorePreview(parsed);
                          setRestoreFileName(file.name);
                        } catch {
                          setRestorePreview(null);
                          setRestoreFileName('');
                          setError(
                            'Could not read JSON from the selected backup file.'
                          );
                        }
                      }}
                    />
                  </label>
                  {restoreFileName && (
                    <span className="text-xs font-mono text-zinc-600 dark:text-zinc-400 truncate max-w-md">
                      {restoreFileName}
                    </span>
                  )}
                </div>

                {restorePreview && (
                  <div className="border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-2.5">
                      <div>
                        <p className="text-xs font-semibold text-zinc-950 dark:text-zinc-100">
                          Backup Preview · {restorePreview.siteTitle || 'CineArchive'}
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono">
                          Created{' '}
                          {restorePreview.createdAt
                            ? new Date(restorePreview.createdAt).toLocaleString()
                            : 'Unknown date'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setRestorePreview(null);
                          setRestoreFileName('');
                          setRestoreConfirmOpen(false);
                        }}
                        className="text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>

                    {(() => {
                      const t = restorePreview.tables;
                      const arrLen = (key: string) =>
                        Array.isArray(t[key]) ? t[key].length : 0;
                      const hasCat =
                        Array.isArray(t.tmdb_movie_catalog) ||
                        Array.isArray(t.tvmaze_catalog);
                      return (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div>
                            <span className="text-zinc-500 dark:text-zinc-400">
                              Users:
                            </span>{' '}
                            <span className="font-mono font-medium">
                              {arrLen('users').toLocaleString()}
                            </span>
                          </div>
                          <div>
                            <span className="text-zinc-500 dark:text-zinc-400">
                              Links:
                            </span>{' '}
                            <span className="font-mono font-medium">
                              {arrLen('media_links').toLocaleString()}
                            </span>
                          </div>
                          <div>
                            <span className="text-zinc-500 dark:text-zinc-400">
                              Titles:
                            </span>{' '}
                            <span className="font-mono font-medium">
                              {arrLen('submitted_titles').toLocaleString()}
                            </span>
                          </div>
                          <div>
                            <span className="text-zinc-500 dark:text-zinc-400">
                              Live TV:
                            </span>{' '}
                            <span className="font-mono font-medium">
                              {arrLen('live_tv_channels').toLocaleString()}
                            </span>
                          </div>
                          <div>
                            <span className="text-zinc-500 dark:text-zinc-400">
                              Forum Threads:
                            </span>{' '}
                            <span className="font-mono font-medium">
                              {arrLen('forum_threads').toLocaleString()}
                            </span>
                          </div>
                          <div>
                            <span className="text-zinc-500 dark:text-zinc-400">
                              Team Messages:
                            </span>{' '}
                            <span className="font-mono font-medium">
                              {arrLen('team_messages').toLocaleString()}
                            </span>
                          </div>
                          <div className="col-span-2">
                            <span className="text-zinc-500 dark:text-zinc-400">
                              Synced Catalog:
                            </span>{' '}
                            <span className="font-mono font-medium">
                              {hasCat
                                ? `${arrLen('tmdb_movie_catalog').toLocaleString()} movies · ${arrLen('tvmaze_catalog').toLocaleString()} shows`
                                : 'Not included (current catalog kept)'}
                            </span>
                          </div>
                        </div>
                      );
                    })()}

                    {!restoreConfirmOpen ? (
                      <div className="pt-1 flex justify-end">
                        <button
                          type="button"
                          disabled={restoreBusy || !authToken}
                          onClick={() => setRestoreConfirmOpen(true)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-amber-600 text-white hover:bg-amber-500 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          Restore This Backup
                        </button>
                      </div>
                    ) : (
                      <div className="border border-amber-300 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-3">
                        <div className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-200">
                          <AlertTriangle
                            className="w-4 h-4 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span>
                            This replaces current accounts, links, votes, reports, Live TV channels, forum posts, team chat messages, branding, ads, and policy settings with this backup.
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={restoreBusy}
                            onClick={() => setRestoreConfirmOpen(false)}
                            className="px-3 py-1.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={restoreBusy || !authToken}
                            onClick={async () => {
                              if (!authToken || !restorePreview) return;
                              setRestoreBusy(true);
                              setError(null);
                              setBackupNote(null);
                              try {
                                const res = await restoreSiteBackup(
                                  authToken,
                                  restorePreview
                                );
                                setBackupSummary(res.counts);
                                setRestoreConfirmOpen(false);
                                setRestorePreview(null);
                                setRestoreFileName('');
                                setBackupNote(
                                  `Site restored (${res.counts.mediaLinks.toLocaleString()} links, ${res.counts.users.toLocaleString()} users, ${res.counts.liveTvChannels.toLocaleString()} Live TV channels).`
                                );
                                await onBackupRestored?.({
                                  sessionValid: res.sessionValid,
                                  catalogRestored: res.catalogRestored,
                                });
                              } catch (err) {
                                setError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Unable to restore backup file.'
                                );
                              } finally {
                                setRestoreBusy(false);
                              }
                            }}
                            className="px-4 py-1.5 text-xs font-medium bg-red-600 text-white hover:bg-red-500 disabled:opacity-50 cursor-pointer"
                          >
                            {restoreBusy
                              ? 'Restoring Site...'
                              : 'Confirm Full Restore'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
