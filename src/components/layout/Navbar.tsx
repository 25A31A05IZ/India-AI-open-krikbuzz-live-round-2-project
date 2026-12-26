import { useAuth } from '../../context/AuthContext.tsx';
import { NotificationBell } from '../match/NotificationBell.tsx';
import { PWAInstallButton } from '../pwa/PWAInstallButton.tsx';
import { Button } from '../ui/Button.tsx';
import type { AppPage } from '../../types/navigation.ts';

interface NavbarProps {
  activePage: AppPage;
  onNavigate: (page: AppPage) => void;
}

const BASE_NAV_ITEMS: readonly { id: AppPage; label: string }[] = [
  { id: 'live', label: 'Live' },
  { id: 'commentary', label: 'Commentary' },
  { id: 'predictions', label: 'Predictions' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'chat', label: 'Fan Chat' },
  { id: 'ask', label: 'Ask AI' },
];

export function Navbar({ activePage, onNavigate }: NavbarProps) {
  const { isAuthenticated, isAdmin, user } = useAuth();

  const navItems = isAdmin
    ? [...BASE_NAV_ITEMS, { id: 'admin' as AppPage, label: 'Admin' }]
    : BASE_NAV_ITEMS;

  return (
    <header className="sticky top-0 z-40 h-14 border-b border-white/10 bg-[#08101E]/95 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="font-display text-2xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15] rounded-sm"
        >
          Krikbuzz Live
        </button>

        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-4 lg:gap-6"
        >
          {navItems.map((item) => {
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`relative h-14 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:text-white ${
                  isActive ? 'text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                {item.label}
                {isActive ? (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-[#FACC15]"
                  />
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />
          <NotificationBell />
          <Button
            variant={activePage === 'auth' ? 'accent' : 'primary'}
            size="sm"
            onClick={() => onNavigate('auth')}
          >
            {isAuthenticated && user ? (
              <span className="max-w-[110px] truncate">{user.name}</span>
            ) : (
              'Sign In'
            )}
          </Button>
        </div>
      </div>
    </header>
  );
}
