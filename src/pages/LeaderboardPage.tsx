import { useCallback, useEffect, useRef, useState } from 'react';
import { Info, RefreshCw, Target, Trophy } from 'lucide-react';
import { ModuleShell } from '../components/layout/ModuleShell.tsx';
import { ConnectionStatus } from '../components/match/ConnectionStatus.tsx';
import { Button } from '../components/ui/Button.tsx';
import { SurfaceCard } from '../components/ui/Card.tsx';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useLiveMatch } from '../hooks/useLiveMatch.ts';
import { fetchLeaderboardApi } from '../services/api.ts';
import type { LeaderboardResponseDTO } from '../shared/predictionTypes.ts';
import type { AppPage } from '../types/navigation.ts';

interface LeaderboardPageProps {
  onNavigate: (page: AppPage) => void;
}

export function LeaderboardPage({ onNavigate }: LeaderboardPageProps) {
  const { user } = useAuth();
  const {
    matches,
    activeMatch,
    selectedMatchId,
    setSelectedMatchId,
    loading: matchesLoading,
    connectionState,
    reconnectAttempt,
    refresh: refreshMatches,
  } = useLiveMatch({ includeBalls: false });

  const activeMatchId = activeMatch?.matchId ?? selectedMatchId ?? 'demo';

  const [data, setData] = useState<LeaderboardResponseDTO | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const lastOverKeyRef = useRef<string>('');

  const loadLeaderboard = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!activeMatchId) return;
      if (!opts?.silent) {
        setLoading(true);
      }

      try {
        const res = await fetchLeaderboardApi(activeMatchId);
        setData(res);
        setError('');
        setLastUpdated(new Date());
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Unable to fetch leaderboard standings.',
        );
      } finally {
        if (!opts?.silent) {
          setLoading(false);
        }
      }
    },
    [activeMatchId],
  );

  useEffect(() => {
    lastOverKeyRef.current = '';
    void loadLeaderboard();
  }, [activeMatchId, loadLeaderboard]);

  // Refresh standings automatically when an over changes on the live match stream.
  useEffect(() => {
    if (!activeMatch) return;
    const overNumberCompleted = Math.floor(activeMatch.totalLegalBalls / 6);
    const key = `${activeMatch.currentInnings}:${overNumberCompleted}`;
    if (!lastOverKeyRef.current) {
      lastOverKeyRef.current = key;
      return;
    }
    if (key !== lastOverKeyRef.current) {
      lastOverKeyRef.current = key;
      void loadLeaderboard({ silent: true });
    }
  }, [activeMatch, loadLeaderboard]);

  const handleManualRefresh = async () => {
    await Promise.all([refreshMatches(), loadLeaderboard()]);
  };

  const entries = data?.leaderboard ?? [];

  return (
    <ModuleShell
      sectionLabel="Standings"
      title="Leaderboard"
      description="Live prediction standings aggregated directly from settled PostgreSQL prediction records for the selected match."
      endpoint="GET /api/matches/:id/leaderboard"
      onNavigate={onNavigate}
    >
      {/* Match Selector & Score Header */}
      <SurfaceCard tone="navy" className="mb-6 p-5 sm:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {matches.length > 1 ? (
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <span className="font-medium uppercase tracking-wider text-slate-400">
                    Match
                  </span>
                  <select
                    value={activeMatchId}
                    onChange={(e) => setSelectedMatchId(e.target.value)}
                    className="rounded-lg border border-white/15 bg-[#0C172B] px-3 py-1.5 text-sm font-medium text-white focus:border-[#3B82F6] focus:outline-none focus:ring-2 focus:ring-[#3B82F6]/40"
                  >
                    {matches.map((match) => (
                      <option key={match.matchId} value={match.matchId}>
                        {match.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="font-display text-lg font-bold text-white truncate">
                  {activeMatch?.name ?? 'Loading live match...'}
                </p>
              )}
              <ConnectionStatus
                state={connectionState}
                reconnectAttempt={reconnectAttempt}
                onSignInClick={() => onNavigate('auth')}
              />
            </div>

            {activeMatch ? (
              <div className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-1">
                <p className="font-mono text-2xl font-bold tabular-nums text-white sm:text-3xl">
                  {activeMatch.battingTeam}{' '}
                  <span className="text-[#FACC15]">{activeMatch.scoreLabel}</span>
                </p>
                <p className="font-mono text-sm tabular-nums text-slate-300">
                  Inn {activeMatch.currentInnings} · {activeMatch.overs} ov
                </p>
                {lastUpdated ? (
                  <p className="text-xs text-slate-400">
                    Updated {lastUpdated.toLocaleTimeString()}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void handleManualRefresh()}
              disabled={loading || matchesLoading}
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </Button>
            <Button variant="accent" size="sm" onClick={() => onNavigate('predictions')}>
              <Target className="h-4 w-4" aria-hidden="true" />
              Make Prediction
            </Button>
          </div>
        </div>
      </SurfaceCard>

      {/* Honest Scoring Config Notice */}
      {data ? (
        <div
          role="note"
          className="mb-6 flex items-start gap-3 rounded-xl border border-white/10 bg-[#0C172B] px-5 py-4 text-xs text-slate-300"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#FACC15]" aria-hidden="true" />
          <p className="leading-relaxed">
            <span className="font-semibold text-white">Scoring rule:</span>{' '}
            <span className="font-mono text-[#FACC15]">
              +{data.scoringConfig.correctPoints} pts correct /{' '}
              {data.scoringConfig.incorrectPoints} pts incorrect
            </span>
            . {data.scoringConfig.note}
          </p>
        </div>
      ) : null}

      {/* Standings Card */}
      <SurfaceCard tone="white" className="overflow-hidden">
        {loading && !data ? (
          <LoadingState label="Loading standings from PostgreSQL..." />
        ) : error && !data ? (
          <ErrorState
            title="Could not load leaderboard"
            message={error}
            onRetry={() => void loadLeaderboard()}
          />
        ) : entries.length === 0 ? (
          <EmptyState
            icon={<Trophy className="h-6 w-6" aria-hidden="true" />}
            title="No predictions settled yet"
            description="Leaderboard standings appear automatically as fans submit over predictions and completed overs are scored from ball-by-ball records."
            actionLabel="Go to Predictions"
            onAction={() => onNavigate('predictions')}
          />
        ) : (
          <>
            {error ? (
              <div className="border-b border-red-200 bg-red-50 px-6 py-2.5 text-xs text-red-700">
                Refresh warning: {error}
              </div>
            ) : null}

            {/* Desktop Table */}
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-600">
                  <tr>
                    <th className="px-6 py-3.5">Rank</th>
                    <th className="px-4 py-3.5">Participant</th>
                    <th className="px-4 py-3.5 text-right">Correct</th>
                    <th className="px-4 py-3.5 text-right">Settled</th>
                    <th className="px-4 py-3.5 text-right">Pending</th>
                    <th className="px-4 py-3.5 text-right">Accuracy</th>
                    <th className="px-6 py-3.5 text-right">Points</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {entries.map((entry) => {
                    const isCurrentUser = user?.id === entry.userId;
                    return (
                      <tr
                        key={entry.userId}
                        className={
                          isCurrentUser
                            ? 'bg-blue-50/70'
                            : 'hover:bg-slate-50/70 transition-colors'
                        }
                      >
                        <td className="px-6 py-4 font-mono text-base font-bold tabular-nums text-slate-900">
                          <span
                            className={
                              entry.rank === 1 ? 'text-[#2563EB]' : 'text-slate-700'
                            }
                          >
                            #{entry.rank}
                          </span>
                        </td>
                        <td className="px-4 py-4 font-semibold text-slate-900">
                          {entry.name}
                          {isCurrentUser ? (
                            <span className="ml-2 text-xs font-medium text-[#2563EB]">
                              (You)
                            </span>
                          ) : null}
                        </td>
                        <td className="px-4 py-4 text-right font-mono tabular-nums text-slate-700">
                          {entry.correctPredictions}
                        </td>
                        <td className="px-4 py-4 text-right font-mono tabular-nums text-slate-700">
                          {entry.settledPredictions}
                        </td>
                        <td className="px-4 py-4 text-right font-mono tabular-nums text-slate-500">
                          {entry.pendingPredictions}
                        </td>
                        <td className="px-4 py-4 text-right font-mono tabular-nums text-slate-700">
                          {entry.settledPredictions > 0
                            ? `${entry.accuracyPct.toFixed(1)}%`
                            : '—'}
                        </td>
                        <td className="px-6 py-4 text-right font-mono text-lg font-bold tabular-nums text-slate-900">
                          {entry.totalPoints}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <div className="divide-y divide-slate-200 sm:hidden">
              {entries.map((entry) => {
                const isCurrentUser = user?.id === entry.userId;
                return (
                  <div
                    key={entry.userId}
                    className={`p-4 ${isCurrentUser ? 'bg-blue-50/70' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-baseline gap-3 min-w-0">
                        <span
                          className={`font-mono text-lg font-bold tabular-nums ${
                            entry.rank === 1 ? 'text-[#2563EB]' : 'text-slate-700'
                          }`}
                        >
                          #{entry.rank}
                        </span>
                        <p className="truncate font-semibold text-slate-900">
                          {entry.name}
                          {isCurrentUser ? (
                            <span className="ml-1.5 text-xs font-medium text-[#2563EB]">
                              (You)
                            </span>
                          ) : null}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-xl font-bold tabular-nums text-slate-900">
                        {entry.totalPoints}{' '}
                        <span className="text-xs font-medium text-slate-500">pts</span>
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs tabular-nums text-slate-600">
                      <span>
                        Correct: {entry.correctPredictions}/{entry.settledPredictions}
                      </span>
                      <span>Pending: {entry.pendingPredictions}</span>
                      <span>
                        Acc:{' '}
                        {entry.settledPredictions > 0
                          ? `${entry.accuracyPct.toFixed(1)}%`
                          : '—'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </SurfaceCard>
    </ModuleShell>
  );
}
