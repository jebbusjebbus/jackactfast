import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  ChevronDown,
  ChevronUp,
  MessagesSquare,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import type {
  AuthUser,
  MemberChatMessageRecord,
  MemberRole,
} from '../types/media';
import {
  clearMemberChatMessages,
  createMemberChatMessage,
  deleteMemberChatMessage,
  fetchMemberChatMessages,
} from '../lib/communityStore';

interface MemberChatBoxProps {
  user: AuthUser;
  role: MemberRole;
  authToken: string;
  isAdmin: boolean;
  onOpenUserProfile?: (handle: string) => void;
  onToast: (message: string) => void;
}

function formatChatTime(timestamp: number): string {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const timeStr = date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  if (isSameDay) {
    return timeStr;
  }
  const dateStr = date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  });
  return `${dateStr} · ${timeStr}`;
}

function MemberChatRoleTag({ role }: { role: MemberRole }) {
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
  if (role === 'approved_submitter') {
    return (
      <span className="px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
        Approved
      </span>
    );
  }
  return null;
}

export function MemberChatBox({
  user,
  role,
  authToken,
  isAdmin,
  onOpenUserProfile,
  onToast,
}: MemberChatBoxProps) {
  const [messages, setMessages] = useState<MemberChatMessageRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  const [draftBody, setDraftBody] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const prevCountRef = useRef<number>(0);

  const canModerate = role === 'moderator' || isAdmin;

  const scrollToBottom = useCallback((smooth = false) => {
    const el = feedRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
  }, []);

  const loadMessages = useCallback(
    async (silent = false) => {
      if (!authToken) return;
      if (!silent) {
        setRefreshing(true);
      }
      setError(null);
      try {
        const list = await fetchMemberChatMessages(authToken);
        setMessages(list);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Unable to load chat messages.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [authToken]
  );

  useEffect(() => {
    setLoading(true);
    loadMessages(false);
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadMessages(true);
      }
    }, 8000);
    return () => clearInterval(interval);
  }, [loadMessages]);

  useEffect(() => {
    if (loading || collapsed) return;
    const prev = prevCountRef.current;
    const next = messages.length;
    prevCountRef.current = next;

    const el = feedRef.current;
    if (!el) return;

    if (prev === 0 && next > 0) {
      scrollToBottom(false);
      return;
    }

    if (next > prev) {
      const distanceFromBottom =
        el.scrollHeight - el.scrollTop - el.clientHeight;
      if (distanceFromBottom < 120) {
        scrollToBottom(true);
      }
    }
  }, [messages.length, loading, collapsed, scrollToBottom]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const trimmed = draftBody.trim();
    if (!trimmed || sending) {
      if (!trimmed) {
        setSendError('Please enter a message before sending.');
      }
      return;
    }

    setSendError(null);
    setSending(true);
    try {
      const created = await createMemberChatMessage(authToken, trimmed);
      setMessages((prev) => [...prev, created]);
      setDraftBody('');
      requestAnimationFrame(() => scrollToBottom(true));
    } catch (err) {
      setSendError(
        err instanceof Error ? err.message : 'Unable to send message.'
      );
    } finally {
      setSending(false);
    }
  }

  async function handleDeleteOne(messageId: string) {
    setDeletingId(messageId);
    try {
      await deleteMemberChatMessage(authToken, messageId);
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
      setConfirmDeleteId(null);
      onToast('Chat message removed.');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Unable to delete chat message.'
      );
    } finally {
      setDeletingId(null);
    }
  }

  async function handleClearChat() {
    if (!isAdmin || clearingAll) return;
    setClearingAll(true);
    try {
      await clearMemberChatMessages(authToken);
      setMessages([]);
      setConfirmClearAll(false);
      onToast('Member chat cleared.');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Unable to clear chat.'
      );
    } finally {
      setClearingAll(false);
    }
  }

  return (
    <div
      className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xs"
      aria-label="Member chat"
    >
      {/* Header Bar */}
      <div className="px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <MessagesSquare
            className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0"
            aria-hidden="true"
          />
          <h3 className="font-serif text-base font-semibold text-zinc-950 dark:text-zinc-50">
            Member Chat
          </h3>
          <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
            · {messages.length} {messages.length === 1 ? 'message' : 'messages'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isAdmin &&
            messages.length > 0 &&
            (confirmClearAll ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={clearingAll}
                  onClick={handleClearChat}
                  className="px-2.5 py-1 text-xs font-medium bg-red-600 text-white hover:bg-red-500 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {clearingAll ? 'Clearing...' : 'Confirm Clear'}
                </button>
                <button
                  type="button"
                  disabled={clearingAll}
                  onClick={() => setConfirmClearAll(false)}
                  className="px-2.5 py-1 text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/70 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/70 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Clear Chat
              </button>
            ))}

          <button
            type="button"
            disabled={refreshing}
            onClick={() => loadMessages(false)}
            aria-label="Refresh member chat"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand member chat' : 'Collapse member chat'}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 transition-colors cursor-pointer"
          >
            {collapsed ? (
              <>
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Show</span>
              </>
            ) : (
              <>
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Hide</span>
              </>
            )}
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          {/* Message Feed */}
          <div
            ref={feedRef}
            className="h-44 sm:h-48 overflow-y-auto px-4 py-2.5 space-y-2 bg-zinc-50/70 dark:bg-zinc-950/60"
          >
            {loading ? (
              <div className="h-full flex items-center justify-center text-xs text-zinc-500 dark:text-zinc-400">
                Loading chat...
              </div>
            ) : error ? (
              <div className="h-full flex flex-col items-center justify-center gap-2 text-center">
                <p className="text-xs text-red-700 dark:text-red-300">{error}</p>
                <button
                  type="button"
                  onClick={() => loadMessages(false)}
                  className="px-3 py-1 text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-white cursor-pointer"
                >
                  Retry
                </button>
              </div>
            ) : messages.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-zinc-500 dark:text-zinc-400 text-center px-4">
                No messages yet. Start the conversation with other signed-in members below.
              </div>
            ) : (
              messages.map((msg) => {
                const isOwn = msg.authorId === user.uid;
                const canDelete = isOwn || canModerate;

                return (
                  <div
                    key={msg.id}
                    className={`px-3 py-2 border text-xs sm:text-sm ${
                      isOwn
                        ? 'bg-blue-50/50 dark:bg-blue-950/20 border-blue-200/80 dark:border-blue-900/60'
                        : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          {onOpenUserProfile ? (
                            <button
                              type="button"
                              onClick={() => onOpenUserProfile(msg.authorHandle)}
                              className="font-medium text-zinc-950 dark:text-zinc-50 hover:text-blue-600 dark:hover:text-blue-400 hover:underline underline-offset-2 cursor-pointer"
                            >
                              @{msg.authorHandle}
                            </button>
                          ) : (
                            <span className="font-medium text-zinc-950 dark:text-zinc-50">
                              @{msg.authorHandle}
                            </span>
                          )}
                          <MemberChatRoleTag role={msg.authorRole} />
                          <span className="font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                            {formatChatTime(msg.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1 text-sm text-zinc-800 dark:text-zinc-200 leading-snug whitespace-pre-wrap break-words">
                          {msg.body}
                        </p>
                      </div>

                      {canDelete &&
                        (confirmDeleteId === msg.id ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={deletingId === msg.id}
                              onClick={() => handleDeleteOne(msg.id)}
                              className="px-1.5 py-0.5 text-[11px] font-medium bg-red-600 text-white hover:bg-red-500 disabled:opacity-50 cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === msg.id}
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-1.5 py-0.5 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(msg.id)}
                            aria-label={`Delete message from @${msg.authorHandle}`}
                            className="p-1 text-zinc-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-red-400 transition-colors shrink-0 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Single-Row Composer */}
          <form
            onSubmit={handleSend}
            className="px-4 py-2.5 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-1.5"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                maxLength={500}
                value={draftBody}
                onChange={(e) => {
                  setDraftBody(e.target.value);
                  if (sendError) setSendError(null);
                }}
                placeholder={`Message as @${user.handle}...`}
                aria-label="Member chat message"
                className="flex-1 min-w-0 px-3 py-1.5 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
              />
              <span className="hidden sm:inline font-mono text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500 shrink-0">
                {draftBody.length}/500
              </span>
              <button
                type="submit"
                disabled={sending || !draftBody.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                {sending ? 'Sending...' : 'Send'}
              </button>
            </div>
            {sendError && (
              <p className="text-xs text-red-700 dark:text-red-400">
                {sendError}
              </p>
            )}
          </form>
        </>
      )}
    </div>
  );
}
