import { Fragment, useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import { isRenderableLogoSrc } from '../lib/validation';

interface HeaderProps {
  siteTitle?: string;
  siteLogoUrl?: string;
  onlineUsersCount?: number | null;
  activeSection: 'movie' | 'tv' | 'countdown' | 'livetv' | 'forum';
  onSelectNav: (
    target: 'movie' | 'tv' | 'countdown' | 'livetv' | 'forum'
  ) => void;
  onOpenSubmit: () => void;
}

export function Header({
  siteTitle = 'CineArchive',
  siteLogoUrl = '/src/assets/images/site_logo.jpg',
  onlineUsersCount = null,
  activeSection,
  onSelectNav,
  onOpenSubmit,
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
    <header className="sticky top-0 z-30 bg-zinc-950 border-b border-zinc-800">
      <div className="max-w-[1440px] mx-auto px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Compact logo mark + single text element wordmark */}
        <a
          href="#catalog"
          onClick={(e) => {
            e.preventDefault();
            onSelectNav('movie');
          }}
          className="inline-flex items-center gap-2.5 font-serif text-xl font-bold tracking-tight text-zinc-50 whitespace-nowrap shrink-0"
        >
          {safeLogoSrc && !logoLoadError && (
            <img
              src={safeLogoSrc}
              alt={`${siteTitle || 'CineArchive'} logo`}
              referrerPolicy="no-referrer"
              onError={() => setLogoLoadError(true)}
              className="w-7 h-7 object-cover border border-zinc-800 shrink-0"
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
                      ? 'border-blue-500 text-zinc-50'
                      : 'border-transparent text-zinc-400 hover:text-zinc-100 hover:border-zinc-700'
                  }`}
                >
                  {item.label}
                </a>
                {item.id === 'countdown' &&
                  typeof onlineUsersCount === 'number' && (
                    <span
                      aria-label={`${onlineUsersCount.toLocaleString()} users online`}
                      className="inline-flex items-center gap-1.5 text-zinc-400 py-1 whitespace-nowrap shrink-0"
                    >
                      <Users
                        className="w-3.5 h-3.5 text-zinc-500"
                        aria-hidden="true"
                      />
                      <span className="font-mono tabular-nums text-zinc-200">
                        {onlineUsersCount.toLocaleString()}
                      </span>
                      <span>online</span>
                    </span>
                  )}
              </Fragment>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onOpenSubmit}
            className="px-4 py-2 text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
          >
            Submit Link
          </button>
        </div>
      </div>
    </header>
  );
}
