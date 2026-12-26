import { MessageSquareText, RefreshCw } from 'lucide-react';
import { ModuleShell } from '../components/layout/ModuleShell.tsx';
import { BallOutcomeTile } from '../components/match/BallOutcomeTile.tsx';
import { ConnectionStatus } from '../components/match/ConnectionStatus.tsx';
import { Button } from '../components/ui/Button.tsx';
import { SurfaceCard } from '../components/ui/Card.tsx';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews.tsx';
import { useLiveMatch } from '../hooks/useLiveMatch.ts';
import type { AppPage } from '../types/navigation.ts';

interface CommentaryPageProps {
  onNavigate: (page: AppPage) => void;
}

export function CommentaryPage({ onNavigate }: CommentaryPageProps) {
  const {
    activeMatch,
    balls,
    loading,
    error,
    connectionState,
    reconnectAttempt,
    refresh,
  } = useLiveMatch({
    matchId: 'demo',
    includeBalls: true,
  });

  const displayBalls = [...balls].reverse();

  return (
    <ModuleShell
      sectionLabel="Sequential Feed"
      title="Ball-by-Ball Commentary"
      description="Live delivery stream over WebSocket with sequence-tracked missed-ball replay so reconnections never skip or duplicate deliveries."
      endpoint="WS /ws?matchId=:id&since=:seq · GET /api/matches/:id/balls"
      onNavigate={onNavigate}
    >
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="text-sm text-slate-200">
          {activeMatch ? (
            <span className="font-mono tabular-nums">
              {activeMatch.matchId} · {activeMatch.scoreLabel} ({activeMatch.overs} ov) ·{' '}
              {balls.length} deliveries loaded
            </span>
          ) : (
            <span>Loading active match context...</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <ConnectionStatus
            state={connectionState}
            reconnectAttempt={reconnectAttempt}
            onSignInClick={() => onNavigate('auth')}
          />
          <Button variant="ghost" size="sm" onClick={() => void refresh()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Sync Now
          </Button>
        </div>
      </div>

      <SurfaceCard tone="white" className="overflow-hidden">
        <div className="border-b border-slate-200 bg-slate-50 px-6 py-4">
          <div className="grid grid-cols-12 gap-4 text-xs font-semibold text-slate-600">
            <span className="col-span-2">Over</span>
            <span className="col-span-2">Outcome</span>
            <span className="col-span-6">Commentary</span>
            <span className="col-span-2 text-right">Seq</span>
          </div>
        </div>

        {loading && balls.length === 0 ? (
          <LoadingState label="Loading sequential ball history..." />
        ) : error && balls.length === 0 ? (
          <ErrorState
            title="Unable to load commentary"
            message={error}
            onRetry={() => void refresh()}
          />
        ) : displayBalls.length === 0 ? (
          <EmptyState
            icon={<MessageSquareText className="h-6 w-6" aria-hidden="true" />}
            title="No deliveries recorded yet"
            description="The always-live demo simulator persists a new ball into PostgreSQL every 3 seconds. Sign in to stream live deliveries over WebSocket."
            endpoint="WS /ws?matchId=demo&since=0"
            actionLabel="Refresh Feed"
            onAction={() => void refresh()}
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {displayBalls.map((ball) => (
              <li
                key={ball.id}
                className="grid grid-cols-12 items-start gap-4 px-6 py-4 text-sm hover:bg-slate-50/70"
              >
                <div className="col-span-2 pt-1 font-mono text-xs font-semibold text-slate-700 tabular-nums">
                  <p>{ball.overLabel}</p>
                  <p className="mt-0.5 text-[11px] font-normal text-slate-500">
                    Inn {ball.inningsNumber}
                  </p>
                </div>
                <div className="col-span-2">
                  <BallOutcomeTile ball={ball} size="sm" />
                </div>
                <div className="col-span-6 min-w-0">
                  <p className="leading-relaxed text-slate-800">{ball.commentary}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {ball.bowler} to {ball.batsman}
                    {ball.extraType ? ` · ${ball.extraType.replace('_', ' ')}` : ''}
                    {!ball.isLegal ? ' · illegal delivery' : ''}
                  </p>
                </div>
                <div className="col-span-2 pt-1 text-right font-mono text-xs text-slate-500 tabular-nums">
                  #{ball.seq}
                </div>
              </li>
            ))}
          </ul>
        )}
      </SurfaceCard>
    </ModuleShell>
  );
}
