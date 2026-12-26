import type { AppPage } from '../../types/navigation.ts';

interface FooterProps {
  onNavigate: (page: AppPage) => void;
}

const FOOTER_LINKS: readonly { id: AppPage; label: string }[] = [
  { id: 'live', label: 'Live' },
  { id: 'commentary', label: 'Commentary' },
  { id: 'predictions', label: 'Predictions' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'chat', label: 'Fan Chat' },
  { id: 'ask', label: 'Ask AI' },
  { id: 'admin', label: 'Admin' },
];

export function Footer({ onNavigate }: FooterProps) {
  return (
    <footer className="mt-20 border-t border-white/10 bg-[#08101E] pb-20 md:pb-0">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-center md:justify-between lg:px-8">
        <div>
          <p className="font-display text-xl font-bold tracking-tight text-white">
            Krikbuzz Live
          </p>
          <p className="mt-1 text-xs text-slate-400">
            AI-Powered Real-Time Cricket Match Centre · India AI Open Round 2
          </p>
        </div>

        <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-6 gap-y-2">
          {FOOTER_LINKS.map((link) => (
            <button
              key={link.id}
              type="button"
              onClick={() => onNavigate(link.id)}
              className="text-xs font-medium text-slate-400 hover:text-white whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              {link.label}
            </button>
          ))}
        </nav>
      </div>
    </footer>
  );
}
