import { useState } from 'react';
import {
  Activity,
  Home,
  Menu,
  MessageSquareText,
  Sparkles,
  X,
} from 'lucide-react';
import { APP_PAGES, type AppPage } from '../../types/navigation.ts';

interface MobileNavProps {
  activePage: AppPage;
  onNavigate: (page: AppPage) => void;
}

export function MobileNav({ activePage, onNavigate }: MobileNavProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const handleSelect = (page: AppPage) => {
    setDrawerOpen(false);
    onNavigate(page);
  };

  const quickTabs: readonly { id: AppPage; label: string; icon: typeof Home }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'live', label: 'Live', icon: Activity },
    { id: 'commentary', label: 'Feed', icon: MessageSquareText },
    { id: 'ask', label: 'Ask AI', icon: Sparkles },
  ];

  return (
    <>
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 grid h-14 grid-cols-5 border-t border-white/10 bg-[#08101E]/95 backdrop-blur-md md:hidden"
      >
        {quickTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activePage === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSelect(tab.id)}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                isActive ? 'text-[#FACC15]' : 'text-slate-300'
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span className="whitespace-nowrap">{tab.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-expanded={drawerOpen}
          aria-label="Open all pages"
          className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
            drawerOpen ? 'text-[#FACC15]' : 'text-slate-300'
          }`}
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
          <span className="whitespace-nowrap">More</span>
        </button>
      </nav>

      {drawerOpen ? (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="All application pages">
          <button
            type="button"
            aria-label="Close navigation drawer"
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm cursor-pointer"
          />
          <div className="fixed inset-x-0 bottom-0 max-h-[82vh] overflow-y-auto rounded-t-2xl border-t border-white/15 bg-[#0C172B] px-5 pb-8 pt-4 text-slate-100 shadow-2xl">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" aria-hidden="true" />
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-2xl font-bold tracking-tight text-white">
                Match Centre Modules
              </h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close menu"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="divide-y divide-white/10">
              {APP_PAGES.map((page) => {
                const isActive = activePage === page.id;
                return (
                  <button
                    key={page.id}
                    type="button"
                    onClick={() => handleSelect(page.id)}
                    className="flex w-full items-center justify-between gap-4 py-3.5 text-left transition-colors hover:text-[#FACC15] cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p
                        className={`text-sm font-semibold ${
                          isActive ? 'text-[#FACC15]' : 'text-white'
                        }`}
                      >
                        {page.label}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-slate-400">
                        {page.shortDescription}
                      </p>
                    </div>
                    {isActive ? (
                      <span className="text-xs font-medium text-[#FACC15] shrink-0">
                        Active
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
