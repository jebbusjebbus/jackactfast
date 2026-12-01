import { useEffect, useState, type FormEvent } from 'react';
import { Flag, X } from 'lucide-react';
import type { MediaLinkRecord } from '../types/media';

interface ReportLinkModalProps {
  link: MediaLinkRecord | null;
  onClose: () => void;
  onSubmitReport: (
    linkId: string,
    reason: string,
    details: string
  ) => Promise<void>;
}

const QUICK_REASONS = [
  'Video deleted',
  'Broken / dead link',
  'Wrong movie or episode',
  'Spam / excessive popups',
];

export function ReportLinkModal({
  link,
  onClose,
  onSubmitReport,
}: ReportLinkModalProps) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (link) {
      setReason('');
      setError(null);
    }
  }, [link]);

  if (!link) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!link) return;
    setError(null);

    const trimmed = reason.trim();
    if (trimmed.length < 2) {
      setError('Please enter a reason for reporting this link (e.g., Video deleted).');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmitReport(link.id, trimmed, '');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to submit report.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-link-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 w-full max-w-md shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Flag className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
            <h2
              id="report-link-modal-title"
              className="font-serif text-lg font-semibold text-zinc-950 dark:text-zinc-50"
            >
              Report Link
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report dialog"
            className="w-9 h-9 flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <div className="bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-3.5 text-xs space-y-1">
            <p className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              {link.mediaTitle}
            </p>
            <p className="text-zinc-600 dark:text-zinc-400 truncate">
              {link.label} · <span className="font-mono">{link.domain}</span>
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800/80"
            >
              {error}
            </div>
          )}

          <div className="space-y-2.5">
            <label
              htmlFor="report-reason"
              className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              Reason for Reporting Link
            </label>

            <div className="flex flex-wrap gap-1.5">
              {QUICK_REASONS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(preset)}
                  className={`px-2.5 py-1 text-xs border transition-colors cursor-pointer ${
                    reason.trim() === preset
                      ? 'bg-amber-50 dark:bg-amber-600/20 border-amber-500 text-amber-800 dark:text-amber-200'
                      : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:border-zinc-500'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            <textarea
              id="report-reason"
              required
              rows={3}
              maxLength={300}
              placeholder="e.g., Video deleted, link gives 404 error, wrong episode..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
            />
            <p className="text-[11px] text-zinc-500">
              No account needed. Reports go directly to moderators and admins.
            </p>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 text-sm font-medium bg-amber-600 text-white hover:bg-amber-500 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Submit Report'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
