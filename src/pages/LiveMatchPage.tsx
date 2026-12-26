import { Activity, ArrowRight, RefreshCw, WifiOff } from 'lucide-react';
import { ModuleShell } from '../components/layout/ModuleShell.tsx';
import { BallOutcomeTile } from '../components/match/BallOutcomeTile.tsx';
import { ConnectionStatus } from '../components/match/ConnectionStatus.tsx';
import { Button } from '../components/ui/Button.tsx';
import { SurfaceCard } from '../components/ui/Card.tsx';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews.tsx';
import { useLiveMatch } from '../hooks/useLiveMatch.ts';
import type { AppPage } from '../types/navigation.ts';

interface LiveMatchPageProps {
  onNavigate: (page: AppPage) => void;
}

export function LiveMatchPage({ onNavigate }: LiveMatchPageProps) {
  const {
    matches,
    activeMatch,
    selectedMatchId,
    setSelectedMatchId,
    balls,
    loading,
    error,
    lastSyncedAt,
    isOnline,
    isOfflineSnapshot,
    connectionState,
    reconnectAttempt,
    refresh,
  } = useLiveMatch({ matchId: 'demo', includeBalls: true });

  const recentFeed = [...balls].reverse().slice(0, 8);

  return (
    <ModuleShell
      sectionLabel="Live Match Centre"
      title="Live Match Dashboard"
      description="Real-time scoreboard and ball-by-ball updates streamed over JWT-authenticated WebSocket with missed-ball replay recovery from PostgreSQL."
      endpoint="GET /api/matches · WS /ws?matchId=:id&since=:seq"
      onNavigate={onNavigate}
    >
      {loading && !activeMatch ? (
        <SurfaceCard tone="white">
          <LoadingState label="Loading live match scoreboard from PostgreSQL..." />
        </SurfaceCard>
      ) : error && !activeMatch ? (
        <SurfaceCard tone="white">
          <ErrorState
            title="Unable to load live matches"
            message={error}
            onRetry={() => void refresh()}
          />
        </SurfaceCard>
      ) : !activeMatch ? (
        <SurfaceCard tone="white">
          <EmptyState
            icon={<Activity className="h-6 w-6" aria-hidden="true" />}
            title="No matches available"
            description="No persisted match records were returned by GET /api/matches. Verify the backend simulator has started."
            endpoint="GET /api/matches"
            actionLabel="Retry"
            onAction={() => void refresh()}
          />
        </SurfaceCard>
      ) : (
        <div className="space-y-6">
          {/* Match switcher + live WebSocket telemetry toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              {matches.map((match) => {
                const selected = match.matchId === selectedMatchId;
                return (
                  <button
                    key={match.matchId}
                    type="button"
                    onClick={() => setSelectedMatchId(match.matchId)}
                    className={`min-h-[38px] rounded-lg px-4 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#FACC15] text-[#08101E]'
                        : 'bg-white/10 text-slate-200 hover:bg-white/15 hover:text-white'
                    }`}
                  >
                    {match.matchId} · {match.battingTeam} vs {match.bowlingTeam}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
              <ConnectionStatus
                state={connectionState}
                reconnectAttempt={reconnectAttempt}
                onSignInClick={() => onNavigate('auth')}
              />
              {lastSyncedAt ? (
                <span className="font-mono tabular-nums text-slate-400">
                  seq {activeMatch.lastSeq}
                </span>
              ) : null}
              <Button variant="ghost" size="sm" onClick={() => void refresh()}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Refresh
              </Button>
            </div>
          </div>

          {!isOnline || isOfflineSnapshot ? (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-400/50 bg-amber-950/70 px-4 py-3 text-sm text-amber-100"
            >
              <span className="inline-flex items-center gap-2">
                <WifiOff className="h-4 w-4 shrink-0 text-[#FACC15]" aria-hidden="true" />
                <span>
                  <strong className="font-semibold text-white">Cached Offline Scorecard</strong>
                  {lastSyncedAt
                    ? ` · Last synced at ${lastSyncedAt.toLocaleTimeString()}. Will auto-sync when online.`
                    : ' · Waiting for connection to resume.'}
                </span>
              </span>
              <Button variant="outline" size="sm" onClick={() => void refresh()}>
                Sync Now
              </Button>
            </div>
          ) : null}

          {error ? (
            <div
              role="alert"
              className="rounded-lg border border-red-400/40 bg-red-950/60 px-4 py-3 text-sm text-red-100"
            >
              Sync warning: {error}
            </div>
          ) : null}

          {/* Broadcast Scoreboard Banner */}
          <SurfaceCard tone="navy" className="overflow-hidden border-white/15 p-6 sm:p-8">
            <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-slate-300">
                  <span
                    className={
                      !isOnline || isOfflineSnapshot
                        ? 'text-amber-300 font-semibold'
                        : 'text-[#FACC15] font-semibold'
                    }
                  >
                    {!isOnline || isOfflineSnapshot
                      ? 'CACHED (OFFLINE)'
                      : activeMatch.simulatorPaused
                        ? 'Paused'
                        : activeMatch.status}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Innings {activeMatch.currentInnings}</span>
                  <span aria-hidden="true">·</span>
                  <span>Cycle {activeMatch.cycleNumber}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeMatch.inningsStatus.replace('_', ' ')}</span>
                </div>

                <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
                  {activeMatch.battingTeam}
                </h2>
                <p className="mt-1 text-sm text-slate-300">
                  vs {activeMatch.bowlingTeam} · {activeMatch.name}
                </p>
              </div>

              <div className="flex flex-wrap items-baseline gap-6 sm:gap-10">
                <div>
                  <p className="text-xs text-slate-400">Score</p>
                  <p className="font-display text-5xl font-bold leading-none text-white tabular-nums sm:text-6xl">
                    {activeMatch.scoreLabel}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-400">Overs</p>
                  <p className="font-mono text-2xl font-semibold text-[#FACC15] tabular-nums sm:text-3xl">
                    {activeMatch.overs}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-400">Run Rate</p>
                  <p className="font-mono text-2xl font-semibold text-[#93C5FD] tabular-nums sm:text-3xl">
                    {activeMatch.runRate.toFixed(2)}
                  </p>
                </div>
              </div>
            </div>

            {/* Secondary scoreboard strip: crease batters, bowler, target, and recent 6 balls */}
            <div className="mt-8 grid gap-6 border-t border-white/10 pt-6 md:grid-cols-2 lg:grid-cols-4">
              <div>
                <p className="text-xs text-slate-400">On Strike</p>
                <p className="mt-1 text-sm font-semibold text-white">
                  {activeMatch.currentBatsman?.playerName ?? '—'}*
                </p>
                <p className="mt-0.5 font-mono text-xs text-slate-300 tabular-nums">
                  {activeMatch.currentBatsman?.runs ?? 0} ({activeMatch.currentBatsman?.ballsFaced ?? 0})
                  {' · '}SR {(activeMatch.currentBatsman?.strikeRate ?? 0).toFixed(1)}
                </p>
              </div>

              <div>
                <p className="text-xs text-slate-400">Non-Striker</p>
                <p className="mt-1 text-sm font-semibold text-white">
                  {activeMatch.nonStriker?.playerName ?? '—'}
                </p>
                <p className="mt-0.5 font-mono text-xs text-slate-300 tabular-nums">
                  {activeMatch.nonStriker?.runs ?? 0} ({activeMatch.nonStriker?.ballsFaced ?? 0})
                  {' · '}SR {(activeMatch.nonStriker?.strikeRate ?? 0).toFixed(1)}
                </p>
              </div>

              <div>
                <p className="text-xs text-slate-400">Current Bowler</p>
                <p className="mt-1 text-sm font-semibold text-white">
                  {activeMatch.currentBowler?.playerName ?? '—'}
                </p>
                <p className="mt-0.5 font-mono text-xs text-slate-300 tabular-nums">
                  {activeMatch.currentBowler?.wickets ?? 0}/{activeMatch.currentBowler?.runsConceded ?? 0}
                  {' · '}{activeMatch.currentBowler?.overs ?? '0.0'} ov
                  {' · '}Econ {(activeMatch.currentBowler?.economy ?? 0).toFixed(2)}
                </p>
              </div>

              <div>
                <p className="text-xs text-slate-400">
                  {activeMatch.targetRuns !== null ? 'Chase Target' : 'Innings Extras'}
                </p>
                {activeMatch.targetRuns !== null ? (
                  <>
                    <p className="mt-1 font-mono text-sm font-semibold text-[#FACC15] tabular-nums">
                      Target {activeMatch.targetRuns}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-300 tabular-nums">
                      Need {activeMatch.requiredRuns ?? 0} runs · Extras {activeMatch.extras}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="mt-1 font-mono text-sm font-semibold text-white tabular-nums">
                      {activeMatch.extras} runs
                    </p>
                    <p className="mt-0.5 text-xs text-slate-300 tabular-nums">
                      Limit {activeMatch.totalOversLimit}.0 overs
                    </p>
                  </>
                )}
              </div>
            </div>

            <div className="mt-6 flex flex-col gap-3 border-t border-white/10 pt-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-2 text-xs font-medium text-slate-400">
                  Last six deliveries
                </span>
                {activeMatch.lastSixBalls.length === 0 ? (
                  <span className="text-xs text-slate-400">Waiting for first delivery...</span>
                ) : (
                  activeMatch.lastSixBalls.map((ball) => (
                    <BallOutcomeTile key={ball.id} ball={ball} size="sm" />
                  ))
                )}
              </div>

              <button
                type="button"
                onClick={() => onNavigate('commentary')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FACC15] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Full Commentary
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </SurfaceCard>

          {/* Batting & Bowling scorecards */}
          <div className="grid gap-6 lg:grid-cols-12">
            <SurfaceCard tone="white" className="overflow-hidden lg:col-span-7">
              <div className="border-b border-slate-200 px-6 py-4">
                <h3 className="font-display text-2xl font-bold text-slate-900">
                  Batting Scorecard
                </h3>
                <p className="text-xs text-slate-500">
                  {activeMatch.battingTeam} · Innings {activeMatch.currentInnings}
                </p>
              </div>
              {activeMatch.battingCard.length === 0 ? (
                <p className="px-6 py-8 text-sm text-slate-500">
                  No batting figures recorded for this innings yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[460px] border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="px-6 py-3">Batter</th>
                        <th className="px-3 py-3 text-right">R</th>
                        <th className="px-3 py-3 text-right">B</th>
                        <th className="px-3 py-3 text-right">4s</th>
                        <th className="px-3 py-3 text-right">6s</th>
                        <th className="px-6 py-3 text-right">SR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeMatch.battingCard.map((row) => (
                        <tr key={row.playerId} className="hover:bg-slate-50/70">
                          <td className="px-6 py-3">
                            <p className="font-semibold text-slate-900">
                              {row.playerName}
                              {row.isOnStrike ? '*' : ''}
                            </p>
                            <p className="text-xs text-slate-500">
                              {row.isOut
                                ? row.dismissalText ?? 'out'
                                : row.isAtCrease
                                  ? 'not out'
                                  : 'yet to bat'}
                            </p>
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                            {row.runs}
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-slate-600 tabular-nums">
                            {row.ballsFaced}
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-slate-600 tabular-nums">
                            {row.fours}
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-slate-600 tabular-nums">
                            {row.sixes}
                          </td>
                          <td className="px-6 py-3 text-right font-mono text-slate-700 tabular-nums">
                            {row.strikeRate.toFixed(1)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SurfaceCard>

            <SurfaceCard tone="white" className="overflow-hidden lg:col-span-5">
              <div className="border-b border-slate-200 px-6 py-4">
                <h3 className="font-display text-2xl font-bold text-slate-900">
                  Bowling Figures
                </h3>
                <p className="text-xs text-slate-500">
                  {activeMatch.bowlingTeam} · Legal overs only
                </p>
              </div>
              {activeMatch.bowlingCard.length === 0 ? (
                <p className="px-6 py-8 text-sm text-slate-500">
                  No bowling figures recorded for this innings yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[360px] border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="px-6 py-3">Bowler</th>
                        <th className="px-3 py-3 text-right">O</th>
                        <th className="px-3 py-3 text-right">R</th>
                        <th className="px-3 py-3 text-right">W</th>
                        <th className="px-6 py-3 text-right">Econ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeMatch.bowlingCard.map((row) => (
                        <tr key={row.playerId} className="hover:bg-slate-50/70">
                          <td className="px-6 py-3 font-semibold text-slate-900">
                            {row.playerName}
                            {row.isCurrentBowler ? '*' : ''}
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-slate-600 tabular-nums">
                            {row.overs}
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-slate-600 tabular-nums">
                            {row.runsConceded}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                            {row.wickets}
                          </td>
                          <td className="px-6 py-3 text-right font-mono text-slate-700 tabular-nums">
                            {row.economy.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SurfaceCard>
          </div>

          {/* Live commentary snippet */}
          <SurfaceCard tone="white" className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="font-display text-2xl font-bold text-slate-900">
                  Recent Commentary
                </h3>
                <p className="text-xs text-slate-500">
                  Latest persisted deliveries ordered newest first
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => onNavigate('commentary')}>
                View All Deliveries
              </Button>
            </div>
            {recentFeed.length === 0 ? (
              <p className="px-6 py-8 text-sm text-slate-500">
                Waiting for deliveries from the live simulator.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {recentFeed.map((ball) => (
                  <li key={ball.id} className="flex items-start gap-4 px-6 py-4">
                    <div className="flex flex-col items-center gap-1 pt-0.5 shrink-0">
                      <span className="font-mono text-xs font-semibold text-slate-600 tabular-nums">
                        {ball.overLabel}
                      </span>
                      <BallOutcomeTile ball={ball} size="sm" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm leading-relaxed text-slate-800">{ball.commentary}</p>
                      <p className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums">
                        Innings {ball.inningsNumber} · seq {ball.seq} · total {ball.totalRunsOnBall}{' '}
                        run{ball.totalRunsOnBall === 1 ? '' : 's'}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </SurfaceCard>
        </div>
      )}
    </ModuleShell>
  );
}
