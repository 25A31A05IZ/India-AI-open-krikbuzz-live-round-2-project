import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Info,
  Lock,
  RefreshCw,
  ShieldAlert,
  Target,
  Trophy,
  XCircle,
} from 'lucide-react';
import { ModuleShell } from '../components/layout/ModuleShell.tsx';
import { ConnectionStatus } from '../components/match/ConnectionStatus.tsx';
import { Button } from '../components/ui/Button.tsx';
import { SurfaceCard } from '../components/ui/Card.tsx';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useLiveMatch } from '../hooks/useLiveMatch.ts';
import {
  ApiClientError,
  fetchMyPredictionsApi,
  submitPredictionApi,
} from '../services/api.ts';
import {
  PREDICTION_OPTIONS,
  formatBucketLabel,
  type MyPredictionsResponseDTO,
  type PredictionBucket,
  type PredictionDTO,
} from '../shared/predictionTypes.ts';
import type { AppPage } from '../types/navigation.ts';

interface PredictionsPageProps {
  onNavigate: (page: AppPage) => void;
}

function formatOverWindow(over: number): string {
  return `Over ${over} (${over - 1}.1 – ${over - 1}.6)`;
}

function formatStatusLabel(prediction: PredictionDTO): string {
  if (!prediction.settled) return 'Pending';
  return prediction.isCorrect ? 'Hit' : 'Miss';
}

export function PredictionsPage({ onNavigate }: PredictionsPageProps) {
  const { user, isAuthenticated, token, logout } = useAuth();
  const {
    matches,
    activeMatch,
    selectedMatchId,
    setSelectedMatchId,
    loading: matchesLoading,
    error: matchError,
    connectionState,
    reconnectAttempt,
    refresh: refreshMatches,
  } = useLiveMatch({ includeBalls: false });

  const activeMatchId = activeMatch?.matchId ?? selectedMatchId ?? 'demo';

  const [data, setData] = useState<MyPredictionsResponseDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [targetOver, setTargetOver] = useState<number | null>(null);
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');

  const lastRefreshedSeqRef = useRef<number>(-1);
  const lastRefreshedOversRef = useRef<string>('');

  const loadMyPredictions = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!isAuthenticated || !token || !activeMatchId) {
        setData(null);
        setLoadError('');
        setLoading(false);
        return;
      }

      if (!opts?.silent) {
        setLoading(true);
      }

      try {
        const res = await fetchMyPredictionsApi(activeMatchId, token);
        setData(res);
        setLoadError('');
        setTargetOver((prev) => {
          if (prev === null || prev < res.nextOpenOver || prev > res.totalOversLimit) {
            return res.nextOpenOver;
          }
          return prev;
        });
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) {
          logout();
        }
        setLoadError(
          err instanceof Error ? err.message : 'Unable to load your predictions.',
        );
      } finally {
        if (!opts?.silent) {
          setLoading(false);
        }
      }
    },
    [activeMatchId, isAuthenticated, logout, token],
  );

  // Fetch on mount, match switch, or authentication state change.
  useEffect(() => {
    setSubmitError('');
    setSubmitSuccess('');
    setSelectedBucket(null);
    setTargetOver(null);
    lastRefreshedSeqRef.current = -1;
    lastRefreshedOversRef.current = '';
    void loadMyPredictions();
  }, [activeMatchId, isAuthenticated, token, loadMyPredictions]);

  // Silently refresh lock status and settled results whenever live stream advances an over or seq.
  useEffect(() => {
    if (!isAuthenticated || !token || !activeMatch) return;
    const seq = activeMatch.lastSeq;
    const overKey = `${activeMatch.currentInnings}:${activeMatch.overs}`;
    if (lastRefreshedSeqRef.current === -1) {
      lastRefreshedSeqRef.current = seq;
      lastRefreshedOversRef.current = overKey;
      return;
    }

    if (seq > lastRefreshedSeqRef.current && overKey !== lastRefreshedOversRef.current) {
      lastRefreshedSeqRef.current = seq;
      lastRefreshedOversRef.current = overKey;
      void loadMyPredictions({ silent: true });
    }
  }, [activeMatch, isAuthenticated, loadMyPredictions, token]);

  const selectableOvers = useMemo(() => {
    if (!data) return [];
    const options: number[] = [];
    const maxOver = Math.min(data.totalOversLimit, data.nextOpenOver + 4);
    for (let o = data.nextOpenOver; o <= maxOver; o += 1) {
      options.push(o);
    }
    return options;
  }, [data]);

  const effectiveTargetOver = targetOver ?? data?.nextOpenOver ?? 1;

  const existingPredictionForTarget = useMemo(() => {
    if (!data) return null;
    return (
      data.predictions.find(
        (p) => p.innings === data.currentInnings && p.over === effectiveTargetOver,
      ) ?? null
    );
  }, [data, effectiveTargetOver]);

  const isSelectedOverLocked = useMemo(() => {
    if (!data) return false;
    if (data.targetOverLocked && effectiveTargetOver >= data.totalOversLimit) {
      return true;
    }
    return effectiveTargetOver < data.nextOpenOver;
  }, [data, effectiveTargetOver]);

  const isFan = user?.role === 'FAN';
  const canSubmit =
    isAuthenticated &&
    isFan &&
    Boolean(selectedBucket) &&
    !existingPredictionForTarget &&
    !isSelectedOverLocked &&
    !submitting &&
    Boolean(data);

  const summary = useMemo(() => {
    const preds = data?.predictions ?? [];
    const settled = preds.filter((p) => p.settled);
    const correct = settled.filter((p) => p.isCorrect);
    const pending = preds.filter((p) => !p.settled);
    const totalPoints = settled.reduce((sum, p) => sum + (p.pointsAwarded ?? 0), 0);
    return {
      total: preds.length,
      settled: settled.length,
      correct: correct.length,
      pending: pending.length,
      totalPoints,
    };
  }, [data]);

  const handleSubmit = async () => {
    if (!token || !data || !selectedBucket || !canSubmit) return;

    setSubmitting(true);
    setSubmitError('');
    setSubmitSuccess('');

    try {
      const res = await submitPredictionApi(activeMatchId, token, {
        innings: data.currentInnings,
        over: effectiveTargetOver,
        bucket: selectedBucket,
      });

      setSubmitSuccess(
        `Locked in ${res.prediction.bucketLabel} for Innings ${res.prediction.innings}, Over ${res.prediction.over}.`,
      );
      setSelectedBucket(null);
      await loadMyPredictions({ silent: true });
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        logout();
      }
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to submit your prediction.',
      );
      // Sync lock/existing state immediately on conflict responses (409).
      if (err instanceof ApiClientError && err.status === 409) {
        await loadMyPredictions({ silent: true });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleManualRefresh = async () => {
    await Promise.all([refreshMatches(), loadMyPredictions()]);
  };

  return (
    <ModuleShell
      sectionLabel="Fan Engagement"
      title="Predictions"
      description="Predict total runs scored in an upcoming over before the first delivery is bowled. Results settle automatically from persisted ball-by-ball records, including extras."
      endpoint="POST /api/matches/:id/predictions"
      onNavigate={onNavigate}
    >
      {/* Match Selector & Live Score Context Strip */}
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
                  Inn {activeMatch.currentInnings} · {activeMatch.overs} ov · RR{' '}
                  {activeMatch.runRate.toFixed(2)}
                </p>
                <p className="font-mono text-xs tabular-nums text-slate-400">
                  Seq #{activeMatch.lastSeq}
                </p>
              </div>
            ) : matchError ? (
              <p className="mt-2 text-sm text-red-300">{matchError}</p>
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
            <Button variant="accent" size="sm" onClick={() => onNavigate('leaderboard')}>
              <Trophy className="h-4 w-4" aria-hidden="true" />
              Leaderboard
            </Button>
          </div>
        </div>
      </SurfaceCard>

      {/* Main Layout */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Submission Panel */}
        <SurfaceCard tone="white" className="p-6 lg:col-span-7">
          {!isAuthenticated ? (
            <EmptyState
              icon={<Lock className="h-6 w-6" aria-hidden="true" />}
              title="Sign in to submit predictions"
              description="Over predictions are reserved for authenticated FAN accounts and lock automatically before the first ball of the target over."
              actionLabel="Sign In"
              onAction={() => onNavigate('auth')}
            />
          ) : loading && !data ? (
            <LoadingState label="Checking prediction windows..." />
          ) : loadError && !data ? (
            <ErrorState
              title="Could not load predictions"
              message={loadError}
              onRetry={() => void loadMyPredictions()}
            />
          ) : data ? (
            <div>
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
                    Innings {data.currentInnings} · Next Open Window
                  </p>
                  <h2 className="mt-1 font-display text-2xl font-bold text-slate-900">
                    Predict Over Runs
                  </h2>
                  <p className="mt-1 text-sm text-slate-600">
                    One prediction per user, innings, and over. Totals include bat runs and
                    all extras.
                  </p>
                </div>

                {/* Lock Status Indicator */}
                {isSelectedOverLocked ? (
                  <div className="flex items-center gap-2 border-l-2 border-red-500 pl-3 text-sm font-semibold text-red-700">
                    <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Locked — deliveries started</span>
                  </div>
                ) : existingPredictionForTarget ? (
                  <div className="flex items-center gap-2 border-l-2 border-emerald-600 pl-3 text-sm font-semibold text-emerald-700">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Submitted</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 border-l-2 border-[#2563EB] pl-3 text-sm font-semibold text-[#1D4ED8]">
                    <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Open for predictions</span>
                  </div>
                )}
              </div>

              {/* Admin Role Guard Notice */}
              {!isFan ? (
                <div
                  role="note"
                  className="mt-5 flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
                >
                  <ShieldAlert
                    className="mt-0.5 h-5 w-5 shrink-0 text-amber-700"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-semibold">FAN role required to submit</p>
                    <p className="mt-0.5 text-amber-900">
                      You are signed in as <span className="font-mono">{user?.role}</span>.
                      Only authenticated FAN accounts can enter predictions. The server
                      enforces this rule with HTTP 403.
                    </p>
                  </div>
                </div>
              ) : null}

              {/* Target Over Selection */}
              <div className="mt-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="target-over-select"
                    className="text-xs font-semibold uppercase tracking-wider text-slate-600"
                  >
                    Target Over
                  </label>
                  <span className="font-mono text-xs tabular-nums text-slate-500">
                    Current over: {data.currentOver} of {data.totalOversLimit}
                  </span>
                </div>

                {selectableOvers.length > 0 ? (
                  <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center">
                    <select
                      id="target-over-select"
                      value={effectiveTargetOver}
                      onChange={(e) => {
                        setTargetOver(Number(e.target.value));
                        setSubmitError('');
                        setSubmitSuccess('');
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm font-semibold tabular-nums text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/25 sm:w-auto sm:min-w-[240px]"
                    >
                      {selectableOvers.map((overNum) => {
                        const alreadyPicked = data.predictions.some(
                          (p) => p.innings === data.currentInnings && p.over === overNum,
                        );
                        return (
                          <option key={overNum} value={overNum}>
                            {formatOverWindow(overNum)}
                            {alreadyPicked ? ' — Picked' : ''}
                          </option>
                        );
                      })}
                    </select>
                    <p className="text-xs text-slate-500">
                      Locks the instant the first delivery (even a wide or no-ball) is
                      bowled in Over {effectiveTargetOver}.
                    </p>
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-slate-600">
                    All overs in this innings have started or finished. Predictions reopen
                    when the next innings begins.
                  </p>
                )}
              </div>

              {/* Exact 3 Prediction Options */}
              <div className="mt-6">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                  Select Run Bucket
                </p>
                <div
                  className="mt-3 grid gap-3 sm:grid-cols-3"
                  role="radiogroup"
                  aria-label="Run bucket prediction options"
                >
                  {PREDICTION_OPTIONS.map((option) => {
                    const isPickedExisting =
                      existingPredictionForTarget?.bucket === option.value;
                    const isSelected = selectedBucket === option.value || isPickedExisting;
                    const isDisabled =
                      !isFan || Boolean(existingPredictionForTarget) || isSelectedOverLocked;

                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        disabled={isDisabled}
                        onClick={() => {
                          setSelectedBucket(option.value);
                          setSubmitError('');
                          setSubmitSuccess('');
                        }}
                        className={`flex flex-col items-start rounded-xl border-2 p-4 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2 disabled:cursor-not-allowed ${
                          isSelected
                            ? 'border-[#2563EB] bg-blue-50/70 text-slate-900'
                            : 'border-slate-200 bg-white text-slate-900 hover:border-slate-400 disabled:hover:border-slate-200'
                        } ${isDisabled && !isPickedExisting ? 'opacity-60' : ''}`}
                      >
                        <span className="font-mono text-xl font-bold tabular-nums text-slate-900">
                          {option.label}
                        </span>
                        <span className="mt-1 text-xs text-slate-600">
                          {option.description}
                        </span>
                        {isPickedExisting ? (
                          <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Your locked pick
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Feedback Messages */}
              {submitError ? (
                <div
                  role="alert"
                  className="mt-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{submitError}</span>
                </div>
              ) : null}

              {submitSuccess ? (
                <div
                  role="status"
                  className="mt-5 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{submitSuccess}</span>
                </div>
              ) : null}

              {loadError ? (
                <p className="mt-4 text-xs text-red-600">
                  Sync warning: {loadError}
                </p>
              ) : null}

              {/* Submit Action */}
              <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5">
                <Button
                  variant="primary"
                  size="lg"
                  disabled={!canSubmit}
                  onClick={() => void handleSubmit()}
                >
                  <Target className="h-4 w-4" aria-hidden="true" />
                  {submitting
                    ? 'Submitting...'
                    : existingPredictionForTarget
                      ? 'Prediction Submitted'
                      : isSelectedOverLocked
                        ? 'Over Locked'
                        : `Lock In Over ${effectiveTargetOver}`}
                </Button>
                {existingPredictionForTarget ? (
                  <p className="text-sm text-slate-600">
                    Waiting for Over {effectiveTargetOver} to complete for settlement.
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
        </SurfaceCard>

        {/* User Summary & Scoring Configuration Card */}
        <SurfaceCard tone="navy" className="flex flex-col justify-between p-6 lg:col-span-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#FACC15]">
              Your Match Tally
            </p>
            <h2 className="mt-1 font-display text-2xl font-bold text-white">
              Score & Rules
            </h2>

            <div className="mt-5 grid grid-cols-2 gap-4 border-y border-white/10 py-5">
              <div>
                <p className="text-xs text-slate-400">Points Earned</p>
                <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-[#FACC15]">
                  {isAuthenticated ? summary.totalPoints : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Settled Hits</p>
                <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-white">
                  {isAuthenticated ? `${summary.correct}/${summary.settled}` : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Pending Picks</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-200">
                  {isAuthenticated ? summary.pending : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Total Entered</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-200">
                  {isAuthenticated ? summary.total : '—'}
                </p>
              </div>
            </div>

            <div className="mt-5 space-y-3 text-sm text-slate-300">
              <div className="flex items-start gap-2.5">
                <Info
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#3B82F6]"
                  aria-hidden="true"
                />
                <p>
                  Actual runs come straight from persisted{' '}
                  <span className="font-mono text-xs text-white">live_balls</span> records
                  (bat runs plus wides, no-balls, byes, and leg-byes).
                </p>
              </div>

              {data ? (
                <div className="rounded-lg border border-white/10 bg-black/25 p-4 text-xs leading-relaxed">
                  <p className="font-semibold text-white">
                    Scoring rule:{' '}
                    <span className="font-mono text-[#FACC15]">
                      +{data.scoringConfig.correctPoints} pts correct /{' '}
                      {data.scoringConfig.incorrectPoints} pts incorrect
                    </span>
                  </p>
                  <p className="mt-1.5 text-slate-300">{data.scoringConfig.note}</p>
                </div>
              ) : null}
            </div>
          </div>

          <div className="mt-6 border-t border-white/10 pt-4 text-xs text-slate-400">
            Exact buckets: 0–5 runs · 6–10 runs · 11+ runs
          </div>
        </SurfaceCard>
      </div>

      {/* User Prediction History */}
      {isAuthenticated ? (
        <SurfaceCard tone="white" className="mt-6 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                Your Predictions
              </h2>
              <p className="text-xs text-slate-500">
                Live history for {activeMatch?.name ?? activeMatchId}
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-500">
              {data?.predictions.length ?? 0} total
            </span>
          </div>

          {loading && !data ? (
            <LoadingState label="Loading prediction history..." />
          ) : !data || data.predictions.length === 0 ? (
            <EmptyState
              icon={<Target className="h-6 w-6" aria-hidden="true" />}
              title="No predictions entered yet"
              description="Pick a run bucket for the next open over above to appear on this match's live leaderboard once settled."
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden overflow-x-auto sm:block">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-600">
                    <tr>
                      <th className="px-6 py-3">Innings / Over</th>
                      <th className="px-4 py-3">Your Pick</th>
                      <th className="px-4 py-3">Actual</th>
                      <th className="px-4 py-3">Result</th>
                      <th className="px-6 py-3 text-right">Points</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.predictions.map((pred) => (
                      <tr key={pred.id} className="hover:bg-slate-50/70">
                        <td className="px-6 py-3.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                          Inn {pred.innings} · Over {pred.over}
                        </td>
                        <td className="px-4 py-3.5 font-mono tabular-nums text-slate-800">
                          {pred.bucketLabel}
                        </td>
                        <td className="px-4 py-3.5 font-mono tabular-nums text-slate-600">
                          {pred.settled && pred.actualRuns !== null && pred.actualBucket
                            ? `${pred.actualRuns} runs (${formatBucketLabel(pred.actualBucket)})`
                            : 'Awaiting over end'}
                        </td>
                        <td className="px-4 py-3.5">
                          {!pred.settled ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                              Pending
                            </span>
                          ) : pred.isCorrect ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Hit
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600">
                              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                              Miss
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-3.5 text-right font-mono font-bold tabular-nums text-slate-900">
                          {pred.settled && pred.pointsAwarded !== null
                            ? pred.pointsAwarded
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked Cards */}
              <div className="divide-y divide-slate-200 sm:hidden">
                {data.predictions.map((pred) => (
                  <div key={pred.id} className="space-y-2 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-bold tabular-nums text-slate-900">
                        Inn {pred.innings} · Over {pred.over}
                      </span>
                      <span
                        className={`text-xs font-semibold ${
                          !pred.settled
                            ? 'text-slate-500'
                            : pred.isCorrect
                              ? 'text-emerald-700'
                              : 'text-red-600'
                        }`}
                      >
                        {formatStatusLabel(pred)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <span>Pick: {pred.bucketLabel}</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900">
                        {pred.settled && pred.pointsAwarded !== null
                          ? `${pred.pointsAwarded} pts`
                          : 'Pending'}
                      </span>
                    </div>
                    {pred.settled && pred.actualRuns !== null && pred.actualBucket ? (
                      <p className="font-mono text-xs tabular-nums text-slate-500">
                        Actual: {pred.actualRuns} runs ({formatBucketLabel(pred.actualBucket)})
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </>
          )}
        </SurfaceCard>
      ) : null}
    </ModuleShell>
  );
}
