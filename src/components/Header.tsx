import { Fragment, useEffect, useState } from 'react';
import { Moon, Sun, User, Users } from 'lucide-react';
import { isRenderableLogoSrc } from '../lib/validation';
import type { AuthUser } from '../types/media';

interface HeaderProps {
  siteTitle?: string;
  siteLogoUrl?: string;
  onlineUsersCount?: number | null;
  currentUser?: AuthUser | null;
  theme: 'dark' | 'light';
  activeSection:
    | 'movie'
    | 'tv'
    | 'countdown'
    | 'livetv'
    | 'forum'
    | 'teamchat'
    | 'community';
  onSelectNav: (
    target: 'movie' | 'tv' | 'countdown' | 'livetv' | 'forum'
  ) => void;
  onOpenSubmit: () => void;
  onOpenProfile?: (handle: string) => void;
  onToggleTheme: () => void;
}

export function Header({
  siteTitle = 'CineArchive',
  siteLogoUrl = '/src/assets/images/site_logo.jpg',
  onlineUsersCount = null,
  currentUser = null,
  theme,
  activeSection,
  onSelectNav,
  onOpenSubmit,
  onOpenProfile,
  onToggleTheme,
}: HeaderProps) {
  const [logoLoadError, setLogoLoadError] = useState(false);
  const safeLogoSrc = isRenderableLogoSrc(siteLogoUrl);

  useEffect(() => {
    setLogoLoadError(false);
  }, [siteLogoUrl]);

  const navItems: Array<{
    id: 'movie' | 'tv' | 'countdown' | 'livetv' | 'forum';
    label: string;
  }> = [
    { id: 'movie', label: 'Movies' },
    { id: 'tv', label: 'TV Shows' },
    { id: 'countdown', label: 'TV Countdown' },
    { id: 'livetv', label: 'Live TV' },
    { id: 'forum', label: 'Forum' },
  ];

  return (
    <header className="sticky top-0 z-30 bg-white/95 dark:bg-zinc-950 border-b border-zinc-200 dark:border-zinc-800 backdrop-blur-xs transition-colors">
      <div className="max-w-[1440px] mx-auto px-6 lg:px-10 h-16 flex items-center justify-between gap-6 lg:gap-8">
        {/* Zone 1: Compact logo mark + single text element wordmark */}
        <a
          href="#catalog"
          onClick={(e) => {
            e.preventDefault();
            onSelectNav('movie');
          }}
          className="inline-flex items-center gap-2.5 font-serif text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50 whitespace-nowrap shrink-0"
        >
          {safeLogoSrc && !logoLoadError && (
            <img
              src={safeLogoSrc}
              alt={`${siteTitle || 'CineArchive'} logo`}
              referrerPolicy="no-referrer"
              onError={() => setLogoLoadError(true)}
              className="w-7 h-7 object-cover border border-zinc-200 dark:border-zinc-800 shrink-0"
            />
          )}
          <span>{siteTitle || 'CineArchive'}</span>
        </a>

        {/* Zone 2: Concise single-line navigation links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium"
        >
          {navItems.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <Fragment key={item.id}>
                <a
                  href={`#${item.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    onSelectNav(item.id);
                  }}
                  className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                    isActive
                      ? 'border-blue-600 dark:border-blue-500 text-zinc-950 dark:text-zinc-50'
                      : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:border-zinc-300 dark:hover:border-zinc-700'
                  }`}
                >
                  {item.label}
                </a>
                {item.id === 'countdown' &&
                  typeof onlineUsersCount === 'number' && (
                    <span
                      aria-label={`${onlineUsersCount.toLocaleString()} users online`}
                      className="inline-flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400 py-1 whitespace-nowrap shrink-0"
                    >
                      <Users
                        className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500"
                        aria-hidden="true"
                      />
                      <span className="font-mono tabular-nums text-zinc-800 dark:text-zinc-200">
                        {onlineUsersCount.toLocaleString()}
                      </span>
                      <span>online</span>
                    </span>
                  )}
              </Fragment>
            );
          })}
        </nav>

        {/* Zone 3: User profile, primary Submit Link CTA, and Dark/Light switch */}
        <div className="flex items-center gap-2.5 shrink-0">
          {currentUser && onOpenProfile && (
            <button
              type="button"
              onClick={() => onOpenProfile(currentUser.handle)}
              title={`View @${currentUser.handle}'s profile`}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-zinc-100 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-400 hover:text-zinc-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <User className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
              <span className="max-w-[120px] truncate">
                @{currentUser.handle}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSubmit}
            className="px-4 py-2 text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
          >
            Submit Link
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={theme === 'dark'}
            aria-label={
              theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
            }
            title={
              theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
            }
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 px-2.5 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:border-zinc-500 dark:hover:border-zinc-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
          >
            {theme === 'dark' ? (
              <Moon className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
            ) : (
              <Sun className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {theme === 'dark' ? 'Dark' : 'Light'}
            </span>
            <span
              aria-hidden="true"
              className={`relative inline-flex h-4 w-7 items-center border transition-colors ${
                theme === 'dark'
                  ? 'bg-blue-600/30 border-blue-500/70'
                  : 'bg-zinc-300 border-zinc-400'
              }`}
            >
              <span
                className={`inline-block h-2.5 w-2.5 transition-transform ${
                  theme === 'dark'
                    ? 'translate-x-3.5 bg-blue-400'
                    : 'translate-x-0.5 bg-zinc-800'
                }`}
              />
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
