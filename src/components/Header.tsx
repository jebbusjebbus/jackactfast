interface HeaderProps {
  siteTitle?: string;
  activeSection: 'movie' | 'tv' | 'countdown';
  onSelectNav: (target: 'movie' | 'tv' | 'countdown') => void;
  onOpenSubmit: () => void;
}

export function Header({
  siteTitle = 'CineArchive',
  activeSection,
  onSelectNav,
  onOpenSubmit,
}: HeaderProps) {
  const navItems: Array<{
    id: 'movie' | 'tv' | 'countdown';
    label: string;
  }> = [
    { id: 'movie', label: 'Movies' },
    { id: 'tv', label: 'TV Shows' },
    { id: 'countdown', label: 'TV Countdown' },
  ];

  return (
    <header className="sticky top-0 z-30 bg-zinc-950/95 backdrop-blur-sm border-b border-zinc-800">
      <div className="max-w-[1440px] mx-auto px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single text element wordmark */}
        <a
          href="#catalog"
          onClick={(e) => {
            e.preventDefault();
            onSelectNav('movie');
          }}
          className="font-serif text-xl font-bold tracking-tight text-zinc-50 whitespace-nowrap shrink-0"
        >
          {siteTitle || 'CineArchive'}
        </a>

        {/* Zone 2: 5 concise single-line navigation links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium"
        >
          {navItems.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <a
                key={item.id}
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
