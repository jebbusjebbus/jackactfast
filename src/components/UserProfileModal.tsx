import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronUp,
  Clock,
  ExternalLink,
  Film,
  Link2,
  MousePointerClick,
  Plus,
  Shield,
  Trash2,
  Tv,
  User,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AuthUser,
  MediaLinkRecord,
  MemberRole,
  UserProfilePayload,
} from '../types/media';
import { fetchUserProfile, MEMBER_ROLE_LABELS } from '../lib/communityStore';
import { isRenderableHref } from '../lib/validation';
import { DomainFavicon } from './DomainFavicon';

interface UserProfileModalProps {
  targetHandle: string | null;
  authToken: string | null;
  currentUser: AuthUser | null;
  currentRole: MemberRole;
  onClose: () => void;
  onOpenTitle: (mediaKey: string, fallbackLink: MediaLinkRecord) => void;
  onLinkClick: (linkId: string) => void;
  onOpenSubmit: () => void;
  onDeleteLink: (link: MediaLinkRecord) => Promise<void>;
}

type StatusFilter = 'all' | 'verified' | 'pending' | 'rejected';
type MediaFilter = 'all' | 'movie' | 'tv';

export function UserProfileModal({
  targetHandle,
  authToken,
  currentUser,
  currentRole,
  onClose,
  onOpenTitle,
  onLinkClick,
  onOpenSubmit,
  onDeleteLink,
}: UserProfileModalProps) {
  const [profileData, setProfileData] = useState<UserProfilePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const isModerator = currentRole === 'moderator' || currentRole === 'admin';

  const loadProfile = useCallback(async () => {
    if (!targetHandle) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchUserProfile(targetHandle, authToken);
      setProfileData(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load user profile.'
      );
    } finally {
      setLoading(false);
    }
  }, [targetHandle, authToken]);

  useEffect(() => {
    if (!targetHandle) {
      setProfileData(null);
      setError(null);
      setStatusFilter('all');
      setMediaFilter('all');
      setConfirmDeleteId(null);
      return;
    }
    loadProfile();
  }, [targetHandle, loadProfile]);

  useEffect(() => {
    if (!targetHandle) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [targetHandle, onClose]);

  const isOwnProfile = Boolean(
    currentUser &&
      profileData &&
      currentUser.uid === profileData.profile.uid
  );

  const canSeeRejected = isOwnProfile || isModerator;

  const filteredLinks = useMemo(() => {
    if (!profileData) return [];
    return profileData.links.filter((lnk) => {
      if (statusFilter !== 'all' && lnk.verificationStatus !== statusFilter) {
        return false;
      }
      if (mediaFilter !== 'all' && lnk.mediaType !== mediaFilter) {
        return false;
      }
      return true;
    });
  }, [profileData, statusFilter, mediaFilter]);

  if (!targetHandle) return null;

  function handleLocalClick(linkId: string) {
    onLinkClick(linkId);
    setProfileData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        links: prev.links.map((l) =>
          l.id === linkId ? { ...l, clickCount: (l.clickCount || 0) + 1 } : l
        ),
        stats: {
          ...prev.stats,
          totalClicks: prev.stats.totalClicks + 1,
        },
      };
    });
  }

  async function handleConfirmDelete(lnk: MediaLinkRecord) {
    setBusyId(lnk.id);
    try {
      await onDeleteLink(lnk);
      setConfirmDeleteId(null);
      await loadProfile();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80"
      role="dialog"
      aria-modal="true"
      aria-label={`Profile for @${targetHandle}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Top Modal Header */}
        <div className="px-6 py-5 border-b border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-4 bg-zinc-50 dark:bg-zinc-950/60">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 flex items-center justify-center text-zinc-700 dark:text-zinc-200 shrink-0">
              <User className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-serif text-xl sm:text-2xl font-semibold text-zinc-950 dark:text-zinc-50 truncate">
                  @{profileData?.profile.handle ?? targetHandle}
                </h2>
                {profileData && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono uppercase tracking-wider border ${
                      profileData.profile.role === 'admin'
                        ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                        : profileData.profile.role === 'moderator'
                          ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                          : 'bg-zinc-100 dark:bg-zinc-950 text-zinc-700 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700'
                    }`}
                  >
                    {(profileData.profile.role === 'admin' ||
                      profileData.profile.role === 'moderator') && (
                      <Shield className="w-3 h-3" aria-hidden="true" />
                    )}
                    {MEMBER_ROLE_LABELS[profileData.profile.role]}
                  </span>
                )}
                {isOwnProfile && (
                  <span className="px-2 py-0.5 text-[11px] font-mono uppercase tracking-wider bg-zinc-200 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 border border-zinc-300 dark:border-zinc-700">
                    Your Profile
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">
                {profileData
                  ? `Member since ${new Date(
                      profileData.profile.createdAt
                    ).toLocaleDateString()} · ${profileData.stats.forumThreadsCount} forum topic${
                      profileData.stats.forumThreadsCount === 1 ? '' : 's'
                    }`
                  : 'Loading member profile...'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isOwnProfile && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSubmit();
                }}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Submit Link
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close profile modal"
              className="w-9 h-9 flex items-center justify-center border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {loading && !profileData && (
            <div className="py-12 text-center text-sm text-zinc-500 dark:text-zinc-400">
              Loading profile and submitted links...
            </div>
          )}

          {error && (
            <div className="border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/30 p-5 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {profileData && (
            <>
              {/* Summary Metrics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-4">
                  <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-400 mb-1">
                    <span>Submitted Links</span>
                    <Link2 className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500" aria-hidden="true" />
                  </div>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
                    {profileData.stats.totalLinks.toLocaleString()}
                  </p>
                </div>

                <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-4">
                  <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-400 mb-1">
                    <span>Verified Links</span>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-500" aria-hidden="true" />
                  </div>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {profileData.stats.verifiedLinks.toLocaleString()}
                  </p>
                </div>

                <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-4">
                  <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-400 mb-1">
                    <span>Total Link Clicks</span>
                    <MousePointerClick className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  </div>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
                    {profileData.stats.totalClicks.toLocaleString()}
                  </p>
                </div>

                <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-4">
                  <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-400 mb-1">
                    <span>Total Upvotes</span>
                    <ChevronUp className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
                  </div>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-zinc-950 dark:text-zinc-50">
                    {profileData.stats.totalUpvotes.toLocaleString()}
                  </p>
                </div>
              </div>

              {/* Filter Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                  {(
                    [
                      { id: 'all', label: `All (${profileData.links.length})` },
                      {
                        id: 'verified',
                        label: `Verified (${profileData.stats.verifiedLinks})`,
                      },
                      {
                        id: 'pending',
                        label: `Pending (${profileData.stats.pendingLinks})`,
                      },
                      ...(canSeeRejected
                        ? [
                            {
                              id: 'rejected' as const,
                              label: `Rejected (${profileData.stats.rejectedLinks})`,
                            },
                          ]
                        : []),
                    ] as const
                  ).map((tab) => {
                    const active = statusFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setStatusFilter(tab.id)}
                        className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
                  {(
                    [
                      { id: 'all', label: 'All Types' },
                      { id: 'movie', label: 'Movies' },
                      { id: 'tv', label: 'TV Shows' },
                    ] as const
                  ).map((m) => {
                    const active = mediaFilter === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setMediaFilter(m.id)}
                        className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                            : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Submitted Links List */}
              {filteredLinks.length === 0 ? (
                <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-10 text-center">
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    {profileData.links.length === 0
                      ? `@${profileData.profile.handle} has not submitted any links yet.`
                      : 'No submitted links match the selected filters.'}
                  </p>
                  {isOwnProfile && profileData.links.length === 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSubmit();
                      }}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      Submit Your First Link
                    </button>
                  )}
                </div>
              ) : (
                <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200 dark:divide-zinc-800">
                  {filteredLinks.map((lnk) => {
                    const href = isRenderableHref(lnk.url);
                    const upvotes = profileData.voteCounts[lnk.id] ?? 0;
                    const clicks = Number(lnk.clickCount || 0);
                    const canDelete = isOwnProfile || isModerator;
                    const isBusy = busyId === lnk.id;
                    const episodeTag =
                      lnk.mediaType === 'tv' &&
                      lnk.seasonNumber != null &&
                      lnk.episodeNumber != null
                        ? `S${String(lnk.seasonNumber).padStart(2, '0')}E${String(
                            lnk.episodeNumber
                          ).padStart(2, '0')}`
                        : lnk.mediaType === 'tv' && lnk.seasonNumber != null
                          ? `Season ${lnk.seasonNumber}`
                          : null;

                    return (
                      <div
                        key={lnk.id}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300">
                              {lnk.mediaType === 'tv' ? (
                                <Tv className="w-2.5 h-2.5" aria-hidden="true" />
                              ) : (
                                <Film className="w-2.5 h-2.5" aria-hidden="true" />
                              )}
                              {lnk.mediaType === 'tv' ? 'TV' : 'Movie'}
                            </span>
                            {episodeTag && (
                              <span className="px-1.5 py-0.5 text-[10px] font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-blue-700 dark:text-blue-300">
                                {episodeTag}
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenTitle(lnk.mediaKey, lnk)}
                              className="font-serif text-sm sm:text-base font-semibold text-zinc-900 dark:text-zinc-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors text-left truncate cursor-pointer"
                            >
                              {lnk.mediaTitle || lnk.mediaKey}
                              {lnk.mediaYear ? ` (${lnk.mediaYear})` : ''}
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400">
                            <DomainFavicon domain={lnk.domain} size="sm" />
                            {href ? (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => handleLocalClick(lnk.id)}
                                onAuxClick={(e) => {
                                  if (e.button === 1) handleLocalClick(lnk.id);
                                }}
                                className="inline-flex items-center gap-1 font-medium text-zinc-800 dark:text-zinc-200 hover:text-blue-600 dark:hover:text-blue-400 transition-colors min-w-0 max-w-full"
                              >
                                <span className="truncate">{lnk.label}</span>
                                <ExternalLink
                                  className="w-3 h-3 shrink-0 text-zinc-500 dark:text-zinc-400"
                                  aria-hidden="true"
                                />
                              </a>
                            ) : (
                              <span className="font-medium text-zinc-800 dark:text-zinc-200">
                                {lnk.label}
                              </span>
                            )}

                            {lnk.notes && (
                              <>
                                <span className="text-zinc-400 dark:text-zinc-600" aria-hidden="true">
                                  ·
                                </span>
                                <span className="font-mono text-zinc-700 dark:text-zinc-300">
                                  {lnk.notes}
                                </span>
                              </>
                            )}

                            <span className="text-zinc-400 dark:text-zinc-600" aria-hidden="true">
                              ·
                            </span>
                            {lnk.verificationStatus === 'verified' ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                Verified
                              </span>
                            ) : lnk.verificationStatus === 'rejected' ? (
                              <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400 font-medium">
                                <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                                Rejected
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                                <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                                Pending
                              </span>
                            )}

                            {typeof lnk.createdAt === 'number' && lnk.createdAt > 0 && (
                              <>
                                <span className="text-zinc-400 dark:text-zinc-600" aria-hidden="true">
                                  ·
                                </span>
                                <span>
                                  {new Date(lnk.createdAt).toLocaleDateString()}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            title={`${clicks.toLocaleString()} click${clicks === 1 ? '' : 's'}`}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono tabular-nums border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                          >
                            <MousePointerClick
                              className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400"
                              aria-hidden="true"
                            />
                            {clicks.toLocaleString()}
                          </span>

                          <span
                            title={`${upvotes.toLocaleString()} upvote${upvotes === 1 ? '' : 's'}`}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono tabular-nums border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                          >
                            <ChevronUp
                              className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400"
                              aria-hidden="true"
                            />
                            {upvotes.toLocaleString()}
                          </span>

                          {canDelete &&
                            (confirmDeleteId === lnk.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleConfirmDelete(lnk)}
                                  className="px-2 py-1.5 text-[11px] font-medium bg-red-600 text-white hover:bg-red-500 disabled:opacity-50 cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1.5 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteId(lnk.id)}
                                aria-label="Delete submitted link"
                                title="Delete link"
                                className="w-8 h-8 flex items-center justify-center border border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 hover:text-red-700 dark:hover:text-red-300 hover:border-red-300 dark:hover:border-red-700 hover:bg-red-50 dark:hover:bg-red-950/60 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
