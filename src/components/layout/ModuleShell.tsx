import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { AppPage } from '../../types/navigation.ts';

interface ModuleShellProps {
  sectionLabel: string;
  title: string;
  description: string;
  endpoint?: string;
  onNavigate: (page: AppPage) => void;
  children: ReactNode;
}

export function ModuleShell({
  sectionLabel,
  title,
  description,
  endpoint,
  onNavigate,
  children,
}: ModuleShellProps) {
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
      <button
        type="button"
        onClick={() => onNavigate('home')}
        className="mb-6 inline-flex items-center gap-2 text-xs font-medium text-slate-300 transition-colors hover:text-[#FACC15] cursor-pointer"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Back to Match Centre
      </button>

      <div className="mb-8 flex flex-col gap-4 border-b border-white/10 pb-8 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-medium tracking-wide text-[#FACC15]">
            {sectionLabel}
          </p>
          <h1
            className="mt-2 font-display text-4xl font-bold tracking-tight text-white sm:text-5xl"
            style={{ textWrap: 'balance' }}
          >
            {title}
          </h1>
          <p className="mt-3 text-base leading-relaxed text-slate-300">
            {description}
          </p>
        </div>

        {endpoint ? (
          <div className="shrink-0 text-left md:text-right">
            <p className="text-xs text-slate-400">API contract route</p>
            <p className="mt-1 font-mono text-xs font-medium text-[#93C5FD]">
              {endpoint}
            </p>
          </div>
        ) : null}
      </div>

      {children}
    </div>
  );
}
