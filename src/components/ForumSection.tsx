import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Lock,
  MessageSquare,
  Pin,
  Plus,
  Send,
  Trash2,
  Unlock,
  UserCheck,
} from 'lucide-react';
import type {
  AuthUser,
  ForumCategory,
  ForumReplyRecord,
  ForumThreadRecord,
  MemberRole,
} from '../types/media';
import { FORUM_CATEGORIES } from '../types/media';
import {
  createForumReply,
  createForumThread,
  deleteForumReply,
  deleteForumThread,
  fetchForumThreadDetail,
  updateForumThreadModeration,
} from '../lib/communityStore';

interface ForumSectionProps {
  threads: ForumThreadRecord[];
  selectedCategory: string;
  searchQuery: string;
  user: AuthUser | null;
  role: MemberRole;
  authToken: string | null;
  onSelectCategory: (category: string) => void;
  onOpenAuth: (mode: 'login' | 'signup') => void;
  onOpenUserProfile?: (handle: string) => void;
  onThreadsChanged: () => Promise<void>;
  onToast: (message: string) => void;
}

function formatRelativeTime(timestamp: number): string {
  if (!timestamp) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

function RoleTag({ role }: { role: MemberRole }) {
  if (role === 'admin') {
    return (
      <span className="px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/80">
        Admin
      </span>
    );
  }
  if (role === 'moderator') {
    return (
      <span className="px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/80">
        Mod
      </span>
    );
  }
  return null;
}

export function ForumSection({
  threads,
  selectedCategory,
  searchQuery,
  user,
  role,
  authToken,
  onSelectCategory,
  onOpenAuth,
  onOpenUserProfile,
  onThreadsChanged,
  onToast,
}: ForumSectionProps) {
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftCategory, setDraftCategory] = useState<ForumCategory>('General');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [creatingThread, setCreatingThread] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);

  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [activeThread, setActiveThread] = useState<ForumThreadRecord | null>(null);
  const [replies, setReplies] = useState<ForumReplyRecord[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [replyBody, setReplyBody] = useState('');
  const [postingReply, setPostingReply] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  const [confirmDeleteThreadId, setConfirmDeleteThreadId] = useState<string | null>(null);
  const [confirmDeleteReplyId, setConfirmDeleteReplyId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const isModerator = role === 'moderator' || role === 'admin';

  // Keep draft category synced when user filters to a specific forum category
  useEffect(() => {
    if (
      FORUM_CATEGORIES.includes(selectedCategory as ForumCategory) &&
      !composerOpen
    ) {
      setDraftCategory(selectedCategory as ForumCategory);
    }
  }, [selectedCategory, composerOpen]);

  // Load thread detail & replies whenever a thread is opened
  useEffect(() => {
    if (!activeThreadId) {
      setActiveThread(null);
      setReplies([]);
      setDetailError(null);
      return;
    }

    let cancelled = false;
    setLoadingDetail(true);
    setDetailError(null);

    fetchForumThreadDetail(activeThreadId)
      .then((res) => {
        if (!cancelled) {
          setActiveThread(res.thread);
          setReplies(res.replies);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDetailError(
            err instanceof Error ? err.message : 'Unable to load thread.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDetail(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeThreadId]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {
      all: threads.length,
      General: 0,
      TV: 0,
      Movies: 0,
      'Live TV': 0,
    };
    for (const t of threads) {
      counts[t.category] = (counts[t.category] || 0) + 1;
    }
    return counts;
  }, [threads]);

  const filteredThreads = useMemo(() => {
    let list = threads;
    if (selectedCategory !== 'all') {
      list = list.filter((t) => t.category === selectedCategory);
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.body.toLowerCase().includes(q) ||
          t.authorHandle.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q)
      );
    }
    return list;
  }, [threads, selectedCategory, searchQuery]);

  async function handleCreateThread(e: FormEvent) {
    e.preventDefault();
    if (!authToken || !user) {
      onOpenAuth('login');
      return;
    }
    setComposerError(null);
    const title = draftTitle.trim();
    const body = draftBody.trim();
    if (title.length < 3) {
      setComposerError('Thread title must be at least 3 characters.');
      return;
    }
    if (body.length < 3) {
      setComposerError('Thread message must be at least 3 characters.');
      return;
    }

    setCreatingThread(true);
    try {
      const created = await createForumThread(authToken, {
        category: draftCategory,
        title,
        body,
      });
      setDraftTitle('');
      setDraftBody('');
      setComposerOpen(false);
      await onThreadsChanged();
      setActiveThreadId(created.id);
      onToast('Forum thread posted.');
    } catch (err) {
      setComposerError(
        err instanceof Error ? err.message : 'Unable to post thread.'
      );
    } finally {
      setCreatingThread(false);
    }
  }

  async function handlePostReply(e: FormEvent) {
    e.preventDefault();
    if (!activeThreadId) return;
    if (!authToken || !user) {
      onOpenAuth('login');
      return;
    }
    setReplyError(null);
    const body = replyBody.trim();
    if (!body) {
      setReplyError('Please enter a reply.');
      return;
    }

    setPostingReply(true);
    try {
      const res = await createForumReply(authToken, activeThreadId, body);
      setReplies((prev) => [...prev, res.reply]);
      setActiveThread(res.thread);
      setReplyBody('');
      await onThreadsChanged();
      onToast('Reply posted.');
    } catch (err) {
      setReplyError(
        err instanceof Error ? err.message : 'Unable to post reply.'
      );
    } finally {
      setPostingReply(false);
    }
  }

  async function handleTogglePin(thread: ForumThreadRecord) {
    if (!authToken || !isModerator) return;
    setBusyAction(true);
    try {
      const updated = await updateForumThreadModeration(authToken, thread.id, {
        isPinned: !thread.isPinned,
      });
      setActiveThread(updated);
      await onThreadsChanged();
      onToast(updated.isPinned ? 'Thread pinned.' : 'Thread unpinned.');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Unable to update pin state.'
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleToggleLock(thread: ForumThreadRecord) {
    if (!authToken || !isModerator) return;
    setBusyAction(true);
    try {
      const updated = await updateForumThreadModeration(authToken, thread.id, {
        isLocked: !thread.isLocked,
      });
      setActiveThread(updated);
      await onThreadsChanged();
      onToast(updated.isLocked ? 'Thread locked.' : 'Thread unlocked.');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Unable to update lock state.'
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDeleteThread(threadId: string) {
    if (!authToken) return;
    setBusyAction(true);
    try {
      await deleteForumThread(authToken, threadId);
      setConfirmDeleteThreadId(null);
      setActiveThreadId(null);
      setActiveThread(null);
      setReplies([]);
      await onThreadsChanged();
      onToast('Forum thread deleted.');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Unable to delete thread.'
      );
    } finally {
      setBusyAction(false);
    }
  }

  async function handleDeleteReply(replyId: string) {
    if (!authToken) return;
    setBusyAction(true);
    try {
      const res = await deleteForumReply(authToken, replyId);
      setReplies((prev) => prev.filter((r) => r.id !== replyId));
      if (res.thread) {
        setActiveThread(res.thread);
      }
      setConfirmDeleteReplyId(null);
      await onThreadsChanged();
      onToast('Reply deleted.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to delete reply.');
    } finally {
      setBusyAction(false);
    }
  }

  // Thread Detail View
  if (activeThreadId) {
    const canDeleteThread = Boolean(
      user &&
        activeThread &&
        (activeThread.authorId === user.uid || isModerator)
    );
    const canReply = Boolean(
      user && activeThread && (!activeThread.isLocked || isModerator)
    );

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setActiveThreadId(null);
              setConfirmDeleteThreadId(null);
              setConfirmDeleteReplyId(null);
              setReplyError(null);
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to Forum Topics
          </button>

          {activeThread && (isModerator || canDeleteThread) && (
            <div className="flex flex-wrap items-center gap-2">
              {isModerator && (
                <>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => handleTogglePin(activeThread)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 disabled:opacity-50 cursor-pointer"
                  >
                    <Pin className="w-3.5 h-3.5" aria-hidden="true" />
                    {activeThread.isPinned ? 'Unpin' : 'Pin'}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => handleToggleLock(activeThread)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 disabled:opacity-50 cursor-pointer"
                  >
                    {activeThread.isLocked ? (
                      <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {activeThread.isLocked ? 'Unlock' : 'Lock'}
                  </button>
                </>
              )}

              {canDeleteThread &&
                (confirmDeleteThreadId === activeThread.id ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => handleDeleteThread(activeThread.id)}
                      className="px-3 py-1.5 text-xs font-medium bg-red-600 text-white hover:bg-red-500 disabled:opacity-50 cursor-pointer"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => setConfirmDeleteThreadId(null)}
                      className="px-3 py-1.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => setConfirmDeleteThreadId(activeThread.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-red-500 hover:text-red-700 dark:hover:text-red-300 disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Delete Thread
                  </button>
                ))}
            </div>
          )}
        </div>

        {loadingDetail && (
          <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-8 text-sm text-zinc-500 dark:text-zinc-400">
            Loading discussion...
          </div>
        )}

        {detailError && (
          <div className="bg-white dark:bg-zinc-900 border border-red-200 dark:border-red-900/70 p-6 text-sm text-red-700 dark:text-red-300">
            {detailError}
          </div>
        )}

        {!loadingDetail && activeThread && (
          <>
            <article className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 sm:p-6">
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <span className="px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider bg-zinc-100 dark:bg-zinc-950 text-zinc-700 dark:text-zinc-300 border border-zinc-300 dark:border-zinc-700">
                  {activeThread.category}
                </span>
                {activeThread.isPinned && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
                    <Pin className="w-2.5 h-2.5" aria-hidden="true" />
                    Pinned
                  </span>
                )}
                {activeThread.isLocked && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider bg-zinc-100 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-400 border border-zinc-300 dark:border-zinc-700">
                    <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                    Locked
                  </span>
                )}
              </div>

              <h3 className="font-serif text-xl sm:text-2xl font-semibold text-zinc-950 dark:text-zinc-50 leading-snug">
                {activeThread.title}
              </h3>

              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 pb-4 border-b border-zinc-200 dark:border-zinc-800">
                {onOpenUserProfile ? (
                  <button
                    type="button"
                    onClick={() => onOpenUserProfile(activeThread.authorHandle)}
                    className="font-medium text-zinc-800 dark:text-zinc-200 hover:text-blue-600 dark:hover:text-blue-400 hover:underline underline-offset-2 cursor-pointer"
                  >
                    @{activeThread.authorHandle}
                  </button>
                ) : (
                  <span className="font-medium text-zinc-800 dark:text-zinc-200">
                    @{activeThread.authorHandle}
                  </span>
                )}
                <RoleTag role={activeThread.authorRole} />
                <span aria-hidden="true">·</span>
                <span>{formatRelativeTime(activeThread.createdAt)}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {replies.length} {replies.length === 1 ? 'reply' : 'replies'}
                </span>
              </div>

              <div className="mt-4 text-sm text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-wrap break-words">
                {activeThread.body}
              </div>
            </article>

            {/* Replies */}
            <div className="space-y-3">
              <h4 className="text-xs font-mono uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Replies ({replies.length})
              </h4>

              {replies.length === 0 ? (
                <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-6 text-sm text-zinc-600 dark:text-zinc-400">
                  No replies yet. Start the conversation below.
                </div>
              ) : (
                <div className="space-y-3">
                  {replies.map((reply) => {
                    const canDeleteReply = Boolean(
                      user && (reply.authorId === user.uid || isModerator)
                    );
                    return (
                      <div
                        key={reply.id}
                        className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 sm:p-5"
                      >
                        <div className="flex items-center justify-between gap-3 mb-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                            {onOpenUserProfile ? (
                              <button
                                type="button"
                                onClick={() => onOpenUserProfile(reply.authorHandle)}
                                className="font-medium text-zinc-800 dark:text-zinc-200 hover:text-blue-600 dark:hover:text-blue-400 hover:underline underline-offset-2 cursor-pointer"
                              >
                                @{reply.authorHandle}
                              </button>
                            ) : (
                              <span className="font-medium text-zinc-800 dark:text-zinc-200">
                                @{reply.authorHandle}
                              </span>
                            )}
                            <RoleTag role={reply.authorRole} />
                            <span aria-hidden="true">·</span>
                            <span>{formatRelativeTime(reply.createdAt)}</span>
                          </div>

                          {canDeleteReply &&
                            (confirmDeleteReplyId === reply.id ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => handleDeleteReply(reply.id)}
                                  className="px-2 py-1 text-[11px] font-medium bg-red-600 text-white hover:bg-red-500 cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => setConfirmDeleteReplyId(null)}
                                  className="px-2 py-1 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteReplyId(reply.id)}
                                aria-label="Delete reply"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-zinc-500 dark:text-zinc-400 hover:text-red-700 dark:hover:text-red-300 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" aria-hidden="true" />
                                Delete
                              </button>
                            ))}
                        </div>
                        <p className="text-sm text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-wrap break-words">
                          {reply.body}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Reply Composer */}
            {!user ? (
              <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    Log in to reply to this thread
                  </p>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">
                    Guests can read all forum discussions. Only logged-in members can post threads and replies.
                  </p>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenAuth('login')}
                    className="px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer"
                  >
                    Log In
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenAuth('signup')}
                    className="px-4 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer"
                  >
                    Create Account
                  </button>
                </div>
              </div>
            ) : activeThread.isLocked && !isModerator ? (
              <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 flex items-center gap-3 text-sm text-zinc-600 dark:text-zinc-400">
                <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                This thread is locked by a moderator. New replies are disabled.
              </div>
            ) : canReply ? (
              <form
                onSubmit={handlePostReply}
                className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 space-y-3"
              >
                <label
                  htmlFor="forum-reply-body"
                  className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
                >
                  Post a Reply as @{user.handle}
                </label>
                <textarea
                  id="forum-reply-body"
                  rows={4}
                  maxLength={3000}
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder="Write your reply..."
                  className="w-full px-3 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                />
                {replyError && (
                  <p className="text-xs text-red-700 dark:text-red-400">{replyError}</p>
                )}
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={postingReply}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    {postingReply ? 'Posting...' : 'Post Reply'}
                  </button>
                </div>
              </form>
            ) : null}
          </>
        )}
      </div>
    );
  }

  // Thread List View
  return (
    <div className="space-y-6">
      {/* Category Bar + New Thread Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div
          className="flex flex-wrap items-center gap-1 p-1 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 w-fit"
          role="tablist"
          aria-label="Forum categories"
        >
          {(['all', ...FORUM_CATEGORIES] as const).map((cat) => {
            const active = selectedCategory === cat;
            const label = cat === 'all' ? 'All Topics' : cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectCategory(cat)}
                className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-zinc-100 dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                }`}
              >
                {label}{' '}
                <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                  ({categoryCounts[cat] ?? 0})
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {user ? (
            <button
              type="button"
              onClick={() => {
                setComposerError(null);
                setComposerOpen((prev) => !prev);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              {composerOpen ? 'Close Composer' : 'New Thread'}
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs text-zinc-600 dark:text-zinc-400 inline-flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-zinc-500" aria-hidden="true" />
                Guests can read · Log in to post
              </span>
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="px-3.5 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer whitespace-nowrap"
              >
                Log In to Post
              </button>
            </div>
          )}
        </div>
      </div>

      {/* New Thread Composer (Logged-In Users Only) */}
      {user && composerOpen && (
        <form
          onSubmit={handleCreateThread}
          className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-zinc-200 dark:border-zinc-800">
            <h3 className="font-serif text-lg font-semibold text-zinc-900 dark:text-zinc-100">
              Start a New Discussion
            </h3>
            <span className="text-xs text-zinc-600 dark:text-zinc-400">Posting as @{user.handle}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="sm:col-span-1">
              <label
                htmlFor="forum-new-category"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
              >
                Category
              </label>
              <select
                id="forum-new-category"
                value={draftCategory}
                onChange={(e) =>
                  setDraftCategory(e.target.value as ForumCategory)
                }
                className="w-full px-3 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-500"
              >
                {FORUM_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="forum-new-title"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
              >
                Thread Title
              </label>
              <input
                id="forum-new-title"
                type="text"
                maxLength={140}
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="Summarize your topic or question..."
                className="w-full px-3 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="forum-new-body"
              className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
            >
              Message
            </label>
            <textarea
              id="forum-new-body"
              rows={5}
              maxLength={4000}
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              placeholder="Write your post..."
              className="w-full px-3 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
            />
          </div>

          {composerError && (
            <p className="text-xs text-red-700 dark:text-red-400">{composerError}</p>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => {
                setComposerOpen(false);
                setComposerError(null);
              }}
              className="px-4 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creatingThread}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              {creatingThread ? 'Posting...' : 'Post Thread'}
            </button>
          </div>
        </form>
      )}

      {/* Thread List */}
      {filteredThreads.length === 0 ? (
        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-10 text-center">
          <div className="w-11 h-11 mx-auto mb-3 flex items-center justify-center bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
            <MessageSquare className="w-5 h-5" aria-hidden="true" />
          </div>
          <h3 className="font-serif text-lg font-semibold text-zinc-900 dark:text-zinc-100">
            {threads.length === 0
              ? 'No Forum Topics Yet'
              : 'No Matching Forum Topics'}
          </h3>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1.5 max-w-md mx-auto">
            {threads.length === 0
              ? 'Be the first logged-in member to start a thread in General, TV, Movies, or Live TV.'
              : 'Try clearing your search or switching to All Topics.'}
          </p>
          {user && threads.length === 0 && !composerOpen && (
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Start First Thread
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-200 dark:divide-zinc-800">
          {filteredThreads.map((thread) => (
            <div
              key={thread.id}
              role="button"
              tabIndex={0}
              onClick={() => setActiveThreadId(thread.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setActiveThreadId(thread.id);
                }
              }}
              className="w-full text-left p-4 sm:p-5 hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-500"
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider bg-zinc-100 dark:bg-zinc-950 text-zinc-700 dark:text-zinc-300 border border-zinc-300 dark:border-zinc-700">
                    {thread.category}
                  </span>
                  {thread.isPinned && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
                      <Pin className="w-2.5 h-2.5" aria-hidden="true" />
                      Pinned
                    </span>
                  )}
                  {thread.isLocked && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider bg-zinc-100 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-400 border border-zinc-300 dark:border-zinc-700">
                      <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                      Locked
                    </span>
                  )}
                  <h3 className="font-serif text-base font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    {thread.title}
                  </h3>
                </div>

                <p className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-1">
                  {thread.body}
                </p>

                <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                  {onOpenUserProfile ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenUserProfile(thread.authorHandle);
                      }}
                      className="text-zinc-700 dark:text-zinc-300 font-medium hover:text-blue-600 dark:hover:text-blue-400 hover:underline underline-offset-2 cursor-pointer"
                    >
                      @{thread.authorHandle}
                    </button>
                  ) : (
                    <span className="text-zinc-700 dark:text-zinc-300 font-medium">
                      @{thread.authorHandle}
                    </span>
                  )}
                  <RoleTag role={thread.authorRole} />
                  <span aria-hidden="true">·</span>
                  <span>Updated {formatRelativeTime(thread.lastActivityAt)}</span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 text-xs text-zinc-600 dark:text-zinc-300 font-mono tabular-nums">
                <MessageSquare className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500" aria-hidden="true" />
                <span>
                  {thread.replyCount}{' '}
                  {thread.replyCount === 1 ? 'reply' : 'replies'}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
