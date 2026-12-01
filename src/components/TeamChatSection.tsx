import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  Lock,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AuthUser,
  MemberRole,
  TeamMemberSummary,
  TeamMessageRecord,
} from '../types/media';
import {
  createTeamMessage,
  deleteTeamMessage,
  fetchTeamMessages,
} from '../lib/communityStore';

interface TeamChatSectionProps {
  user: AuthUser;
  role: MemberRole;
  authToken: string;
  searchQuery: string;
  onOpenUserProfile?: (handle: string) => void;
  onCountChange?: (count: number) => void;
  onToast: (message: string) => void;
}

function formatMessageTime(timestamp: number): string {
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

function TeamRoleTag({ role }: { role: MemberRole }) {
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

export function TeamChatSection({
  user,
  role,
  authToken,
  searchQuery,
  onOpenUserProfile,
  onCountChange,
  onToast,
}: TeamChatSectionProps) {
  const [messages, setMessages] = useState<TeamMessageRecord[]>([]);
  const [members, setMembers] = useState<TeamMemberSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [draftBody, setDraftBody] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const prevCountRef = useRef<number>(0);

  const isModerator = role === 'moderator' || role === 'admin';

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
        const res = await fetchTeamMessages(authToken);
        setMessages(res.messages);
        setMembers(res.members);
        onCountChange?.(res.messages.length);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Unable to load team messages.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [authToken, onCountChange]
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
    if (loading) return;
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
      if (distanceFromBottom < 140) {
        scrollToBottom(true);
      }
    }
  }, [messages.length, loading, scrollToBottom]);

  const filteredMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        m.body.toLowerCase().includes(q) ||
        m.authorHandle.toLowerCase().includes(q) ||
        m.authorRole.toLowerCase().includes(q)
    );
  }, [messages, searchQuery]);

  const roleSummary = useMemo(() => {
    let admins = 0;
    let mods = 0;
    let approved = 0;
    for (const m of members) {
      if (m.role === 'admin') admins += 1;
      else if (m.role === 'moderator') mods += 1;
      else if (m.role === 'approved_submitter') approved += 1;
    }
    return { admins, mods, approved };
  }, [members]);

  async function submitMessage() {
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
      const created = await createTeamMessage(authToken, trimmed);
      setMessages((prev) => {
        const next = [...prev, created];
        onCountChange?.(next.length);
        return next;
      });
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

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitMessage();
  }

  function handleComposerKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitMessage();
    }
  }

  async function handleDelete(messageId: string) {
    setDeletingId(messageId);
    try {
      await deleteTeamMessage(authToken, messageId);
      setMessages((prev) => {
        const next = prev.filter((m) => m.id !== messageId);
        onCountChange?.(next.length);
        return next;
      });
      setConfirmDeleteId(null);
      onToast('Message removed.');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Unable to delete message.'
      );
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Main Message Feed & Composer */}
      <div className="lg:col-span-8 xl:col-span-9 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex flex-col">
        {/* Room Header */}
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Lock
                className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0"
                aria-hidden="true"
              />
              <h3 className="font-serif text-lg font-semibold text-zinc-950 dark:text-zinc-50">
                Staff &amp; Approved Contributors Room
              </h3>
            </div>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">
              Private channel visible only to Admins, Moderators, and Approved Submitters.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
              {searchQuery.trim()
                ? `${filteredMessages.length} of ${messages.length} messages`
                : `${messages.length} ${messages.length === 1 ? 'message' : 'messages'}`}
            </span>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => loadMessages(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
          </div>
        </div>

        {/* Message Stream */}
        <div
          ref={feedRef}
          className="h-[440px] sm:h-[500px] overflow-y-auto px-5 py-4 space-y-3 bg-zinc-50/60 dark:bg-zinc-950/50"
        >
          {loading ? (
            <div className="h-full flex items-center justify-center text-sm text-zinc-500 dark:text-zinc-400">
              Loading team messages...
            </div>
          ) : error ? (
            <div className="bg-white dark:bg-zinc-900 border border-red-200 dark:border-red-900/70 p-6 text-center space-y-3">
              <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
              <button
                type="button"
                onClick={() => loadMessages(false)}
                className="px-4 py-2 text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-white cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : filteredMessages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-4">
              <div className="w-11 h-11 mb-3 flex items-center justify-center bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
                <MessageSquare className="w-5 h-5" aria-hidden="true" />
              </div>
              <p className="font-serif text-base font-semibold text-zinc-900 dark:text-zinc-100">
                {messages.length === 0
                  ? 'No Team Messages Yet'
                  : 'No Matching Messages'}
              </p>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1 max-w-sm">
                {messages.length === 0
                  ? 'Use the composer below to coordinate link verification, catalog updates, or site notices with other team members.'
                  : 'Try clearing your search query to see all messages.'}
              </p>
            </div>
          ) : (
            filteredMessages.map((msg) => {
              const isOwn = msg.authorId === user.uid;
              const canDelete = isOwn || isModerator;

              return (
                <div
                  key={msg.id}
                  className={`border p-3.5 sm:p-4 transition-colors ${
                    isOwn
                      ? 'bg-blue-50/50 dark:bg-blue-950/20 border-blue-200/80 dark:border-blue-900/60'
                      : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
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
                      <TeamRoleTag role={msg.authorRole} />
                      {isOwn && (
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          (You)
                        </span>
                      )}
                      <span
                        className="text-zinc-400 dark:text-zinc-600"
                        aria-hidden="true"
                      >
                        ·
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
                        {formatMessageTime(msg.createdAt)}
                      </span>
                    </div>

                    {canDelete &&
                      (confirmDeleteId === msg.id ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={deletingId === msg.id}
                            onClick={() => handleDelete(msg.id)}
                            className="px-2 py-0.5 text-[11px] font-medium bg-red-600 text-white hover:bg-red-500 disabled:opacity-50 cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === msg.id}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-0.5 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:hover:border-zinc-400 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(msg.id)}
                          aria-label={`Delete message from @${msg.authorHandle}`}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] text-zinc-500 dark:text-zinc-400 hover:text-red-700 dark:hover:text-red-300 transition-colors shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                          Delete
                        </button>
                      ))}
                  </div>

                  <p className="mt-2 text-sm text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-wrap break-words">
                    {msg.body}
                  </p>
                </div>
              );
            })
          )}
        </div>

        {/* Composer */}
        <form
          onSubmit={handleFormSubmit}
          className="p-4 sm:p-5 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-3"
        >
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-600 dark:text-zinc-400">
            <span className="inline-flex items-center gap-2">
              <span>Posting as</span>
              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                @{user.handle}
              </span>
              <TeamRoleTag role={role} />
            </span>
            <span className="hidden sm:inline text-[11px] text-zinc-500 dark:text-zinc-400">
              Press Enter to send · Shift+Enter for new line
            </span>
          </div>

          <textarea
            id="team-chat-input"
            rows={3}
            maxLength={2000}
            value={draftBody}
            onChange={(e) => {
              setDraftBody(e.target.value);
              if (sendError) setSendError(null);
            }}
            onKeyDown={handleComposerKeyDown}
            placeholder="Write a message to Admins, Moderators, and Approved Submitters..."
            aria-label="Team chat message"
            className="w-full px-3.5 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
          />

          {sendError && (
            <p className="text-xs text-red-700 dark:text-red-400">
              {sendError}
            </p>
          )}

          <div className="flex items-center justify-between gap-3">
            <span className="font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
              {draftBody.length} / 2000
            </span>
            <button
              type="submit"
              disabled={sending || !draftBody.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              {sending ? 'Sending...' : 'Send Message'}
            </button>
          </div>
        </form>
      </div>

      {/* Team Access Roster Sidebar */}
      <aside className="lg:col-span-4 xl:col-span-3 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
        <div className="px-4 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users
              className="w-4 h-4 text-zinc-500 dark:text-zinc-400"
              aria-hidden="true"
            />
            <h4 className="font-serif text-base font-semibold text-zinc-950 dark:text-zinc-50">
              Team Access
            </h4>
          </div>
          <span className="font-mono text-xs tabular-nums text-zinc-500 dark:text-zinc-400">
            {members.length}
          </span>
        </div>

        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 grid grid-cols-3 gap-2 text-center bg-zinc-50/70 dark:bg-zinc-950/60">
          <div>
            <p className="font-mono text-sm font-medium tabular-nums text-zinc-900 dark:text-zinc-100">
              {roleSummary.admins}
            </p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Admin
            </p>
          </div>
          <div>
            <p className="font-mono text-sm font-medium tabular-nums text-zinc-900 dark:text-zinc-100">
              {roleSummary.mods}
            </p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Mod
            </p>
          </div>
          <div>
            <p className="font-mono text-sm font-medium tabular-nums text-zinc-900 dark:text-zinc-100">
              {roleSummary.approved}
            </p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Approved
            </p>
          </div>
        </div>

        <div className="max-h-[420px] overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800">
          {members.length === 0 ? (
            <div className="p-4 text-xs text-zinc-500 dark:text-zinc-400">
              {loading ? 'Loading members...' : 'No team members found.'}
            </div>
          ) : (
            members.map((member) => (
              <div
                key={member.uid}
                className="px-4 py-2.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0 flex items-center gap-1.5">
                  {onOpenUserProfile ? (
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile(member.handle)}
                      className="text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:text-blue-600 dark:hover:text-blue-400 hover:underline underline-offset-2 truncate cursor-pointer"
                    >
                      @{member.handle}
                    </button>
                  ) : (
                    <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200 truncate">
                      @{member.handle}
                    </span>
                  )}
                  {member.uid === user.uid && (
                    <span className="text-[10px] text-zinc-500 dark:text-zinc-400 shrink-0">
                      (You)
                    </span>
                  )}
                </div>
                <TeamRoleTag role={member.role} />
              </div>
            ))
          )}
        </div>

        <div className="px-4 py-3 border-t border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-600 dark:text-zinc-400 flex items-start gap-2">
          <ShieldCheck
            className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span>
            Guests and regular submitters cannot view or send messages in this room.
          </span>
        </div>
      </aside>
    </div>
  );
}
