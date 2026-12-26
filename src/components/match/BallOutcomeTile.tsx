import type { BallEventDTO } from '../../shared/matchTypes.ts';

interface BallOutcomeTileProps {
  ball: BallEventDTO;
  size?: 'sm' | 'md';
}

function getTileClasses(ball: BallEventDTO): string {
  if (ball.isWicket) {
    return 'bg-red-600 text-white';
  }
  if (ball.runs === 6 && !ball.extraType) {
    return 'bg-[#FACC15] text-[#08101E]';
  }
  if (ball.runs === 4 && !ball.extraType) {
    return 'bg-[#2563EB] text-white';
  }
  if (!ball.isLegal || ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE') {
    return 'bg-amber-100 text-amber-900';
  }
  if (ball.runs === 0) {
    return 'bg-slate-200 text-slate-700';
  }
  return 'bg-slate-900 text-white';
}

export function BallOutcomeTile({ ball, size = 'md' }: BallOutcomeTileProps) {
  const sizeClass =
    size === 'sm' ? 'h-8 min-w-[32px] px-1.5 text-xs' : 'h-10 min-w-[40px] px-2 text-sm';

  return (
    <span
      title={`Over ${ball.overLabel} · ${ball.batsman} — ${ball.commentary}`}
      className={`inline-flex items-center justify-center rounded-md font-mono font-semibold tabular-nums whitespace-nowrap shrink-0 ${sizeClass} ${getTileClasses(ball)}`}
    >
      {ball.badgeLabel}
    </span>
  );
}
