import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, ShieldCheck, UserPlus, X } from 'lucide-react';
import type { AuthStatus } from '../types/media';
import {
  type AuthSessionResponse,
  loginWithHandle,
  signupWithHandle,
} from '../lib/communityStore';
import { validateHandle } from '../lib/validation';

interface AuthModalProps {
  isOpen: boolean;
  initialMode: 'login' | 'signup';
  authStatus: AuthStatus;
  onClose: () => void;
  onAuthenticated: (session: AuthSessionResponse, message: string) => void;
}

export function AuthModal({
  isOpen,
  initialMode,
  authStatus,
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [handle, setHandle] = useState('');
  const [password, setPassword] = useState('');
  const [claimAdmin, setClaimAdmin] = useState(false);
  const [adminPasscode, setAdminPasscode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setError(null);
      setPassword('');
      setAdminPasscode('');
      setClaimAdmin(
        initialMode === 'signup' &&
          !authStatus.hasAdmin &&
          !authStatus.envPasscodeConfigured
      );
    }
  }, [
    isOpen,
    initialMode,
    authStatus.hasAdmin,
    authStatus.envPasscodeConfigured,
  ]);

  if (!isOpen) return null;

  const canClaimAdminOnSignup =
    !authStatus.hasAdmin || authStatus.envPasscodeConfigured;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const handleCheck = validateHandle(handle);
      if (!handleCheck.valid) {
        throw new Error(handleCheck.error);
      }

      if (mode === 'signup') {
        if (password.length < 8) {
          throw new Error('Password must be at least 8 characters long.');
        }

        const session = await signupWithHandle({
          handle: handleCheck.normalized,
          password,
          claimAdmin: canClaimAdminOnSignup && claimAdmin,
          adminPasscode:
            authStatus.envPasscodeConfigured && claimAdmin
              ? adminPasscode
              : undefined,
        });

        setHandle('');
        setPassword('');
        setAdminPasscode('');
        onAuthenticated(
          session,
          session.user.role === 'admin'
            ? `Admin account @${session.user.handle} created.`
            : `Account @${session.user.handle} created.`
        );
        onClose();
      } else {
        if (!password) {
          throw new Error('Password is required.');
        }

        const session = await loginWithHandle({
          handle: handleCheck.normalized,
          password,
        });

        setHandle('');
        setPassword('');
        onAuthenticated(session, `Logged in as @${session.user.handle}.`);
        onClose();
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Authentication failed. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-heading"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 w-full max-w-md shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-zinc-200 dark:border-zinc-800 px-6 py-4 flex items-center justify-between gap-4">
          <h2
            id="auth-modal-heading"
            className="font-serif text-xl font-semibold text-zinc-950 dark:text-zinc-50"
          >
            {mode === 'login' ? 'Member Log In' : 'Create Anonymous Account'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="w-10 h-10 flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6">
          <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`py-2 px-3 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
              }`}
            >
              Log In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`py-2 px-3 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'signup'
                  ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
              }`}
            >
              Create Account
            </button>
          </div>

          <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed mb-5 bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-3">
            {mode === 'signup'
              ? 'Stored locally on this server with zero external tracking. Pick any handle and password—no email, phone number, or third-party account is collected.'
              : 'Enter the handle and password stored on this server.'}
          </p>

          {error && (
            <div
              role="alert"
              className="mb-4 p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800/80 leading-relaxed"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="auth-handle"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
              >
                Handle / Username
              </label>
              <input
                id="auth-handle"
                type="text"
                required
                minLength={3}
                maxLength={32}
                autoComplete="username"
                placeholder="e.g., midnight_reel_04"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                className="w-full px-3 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
              />
              {mode === 'signup' && (
                <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                  3–32 characters: letters, numbers, underscores (_), or hyphens (-).
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={mode === 'signup' ? 8 : 1}
                  autoComplete={
                    mode === 'signup' ? 'new-password' : 'current-password'
                  }
                  placeholder={
                    mode === 'signup' ? 'Minimum 8 characters' : 'Enter password'
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-3 pr-10 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {mode === 'signup' && canClaimAdminOnSignup && (
              <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-3.5 space-y-3">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={claimAdmin}
                    onChange={(e) => setClaimAdmin(e.target.checked)}
                    className="mt-0.5 accent-blue-600 dark:accent-blue-500"
                  />
                  <span className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                      {!authStatus.hasAdmin
                        ? 'First-Run Setup: Claim Admin Role'
                        : 'Register as Admin (Passcode Required)'}
                    </span>
                    <br />
                    {!authStatus.hasAdmin && !authStatus.envPasscodeConfigured
                      ? 'No admin exists yet on this server. The first account to claim this becomes the site Admin and locks setup.'
                      : 'Enter the server ADMIN_PASSCODE configured in your .env file.'}
                  </span>
                </label>

                {claimAdmin && authStatus.envPasscodeConfigured && (
                  <div>
                    <label
                      htmlFor="auth-admin-passcode"
                      className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                    >
                      Server Admin Passcode
                    </label>
                    <input
                      id="auth-admin-passcode"
                      type="password"
                      required
                      value={adminPasscode}
                      onChange={(e) => setAdminPasscode(e.target.value)}
                      placeholder="Enter ADMIN_PASSCODE"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="pt-2 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 text-sm font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                {mode === 'signup' ? (
                  <>
                    <UserPlus className="w-4 h-4" aria-hidden="true" />
                    {submitting ? 'Creating...' : 'Create Account'}
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" aria-hidden="true" />
                    {submitting ? 'Logging in...' : 'Log In'}
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
