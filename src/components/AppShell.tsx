import type { ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Clapperboard, Home, Search, Settings, Tv } from 'lucide-react';
import { cn } from '../lib/utils';
import { FreeflixLogo } from './FreeflixLogo';

interface AppShellProps {
  children: ReactNode;
  showNav?: boolean;
  transparentHeaderOnDesktop?: boolean;
}

export function AppShell({ children, showNav = true, transparentHeaderOnDesktop = false }: AppShellProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const tab = params.get('tab');

  const isHome = location.pathname === '/';
  const isMovies = location.pathname === '/browse' && tab !== 'series';
  const isSeries = location.pathname === '/browse' && tab === 'series';
  const isSearch = location.pathname === '/search';

  const navItems = [
    { label: 'Home', to: '/', active: isHome, Icon: Home },
    { label: 'Movies', to: '/browse?tab=movies', active: isMovies, Icon: Clapperboard },
    { label: 'Series', to: '/browse?tab=series', active: isSeries, Icon: Tv },
    { label: 'Search', to: '/search', active: isSearch, Icon: Search },
  ];

  return (
    <div className="min-h-screen bg-[#0A0D10] text-[#F5F7FA] flex flex-col">
      {/* Desktop Top Navigation (≥768px) */}
      {showNav && (
        <header
          className={cn(
            'hidden md:flex items-center justify-between gap-8 px-6 lg:px-10 h-16 z-40 transition-colors',
            transparentHeaderOnDesktop
              ? 'fixed top-0 left-0 right-0 bg-gradient-to-b from-[#0A0D10]/90 via-[#0A0D10]/55 to-transparent backdrop-blur-[2px]'
              : 'sticky top-0 bg-[#0A0D10]/92 backdrop-blur-md border-b border-white/[0.06]'
          )}
        >
          <Link to="/" className="shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E084] rounded-xl">
            <FreeflixLogo size="sm" showWordmark />
          </Link>

          <nav className="flex items-center gap-7" aria-label="Primary navigation">
            {navItems.map(({ label, to, active }) => (
              <Link
                key={label}
                to={to}
                className={cn(
                  'relative py-1 text-sm font-medium whitespace-nowrap shrink-0 transition-colors',
                  active ? 'text-[#00E084]' : 'text-[#9AA3B2] hover:text-[#F5F7FA]'
                )}
              >
                {label}
                {active && (
                  <span className="absolute -bottom-1 left-0 right-0 h-0.5 rounded-full bg-[#00E084]" />
                )}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/search')}
              className="hidden lg:flex items-center gap-2.5 h-9 px-3.5 rounded-full bg-[#1A2029]/85 border border-white/10 text-xs text-[#9AA3B2] hover:text-[#F5F7FA] hover:border-[#00E084]/40 transition-colors whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5 text-[#00E084]" />
              <span>Search movies &amp; series</span>
            </button>
            <Link
              to="/settings"
              aria-label="Settings"
              className="w-10 h-10 rounded-full flex items-center justify-center bg-[#1A2029]/80 border border-white/10 text-[#9AA3B2] hover:text-[#F5F7FA] hover:border-[#00E084]/40 transition-colors"
            >
              <Settings className="w-[18px] h-[18px]" />
            </Link>
          </div>
        </header>
      )}

      {/* Main Content */}
      <main className={cn('flex-1 w-full', showNav && 'pb-20 md:pb-10')}>{children}</main>

      {/* Mobile Sticky Bottom Navigation (<768px) */}
      {showNav && (
        <nav
          aria-label="Bottom navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#13171D]/95 backdrop-blur-md border-t border-white/[0.06] pb-safe"
        >
          <div className="grid grid-cols-4 h-16">
            {navItems.map(({ label, to, active, Icon }) => (
              <Link
                key={label}
                to={to}
                className={cn(
                  'min-h-[48px] flex flex-col items-center justify-center gap-1 transition-colors',
                  active ? 'text-[#00E084]' : 'text-[#9AA3B2]'
                )}
              >
                <Icon className="w-[21px] h-[21px]" strokeWidth={active ? 2.4 : 1.8} />
                <span className={cn('text-[10px] leading-none', active ? 'font-bold' : 'font-medium')}>
                  {label}
                </span>
              </Link>
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}
