import type { ReactNode } from 'react';

interface SurfaceCardProps {
  tone?: 'white' | 'navy';
  className?: string;
  children: ReactNode;
}

export function SurfaceCard({
  tone = 'white',
  className = '',
  children,
}: SurfaceCardProps) {
  const toneClasses =
    tone === 'white'
      ? 'bg-white text-slate-900 border border-slate-200/90 shadow-sm'
      : 'bg-[#0C172B] text-slate-100 border border-white/10 shadow-sm';

  return (
    <div className={`rounded-xl ${toneClasses} ${className}`}>
      {children}
    </div>
  );
}
