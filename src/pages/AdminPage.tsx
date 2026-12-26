import { useEffect, useState } from 'react';
import {
  Loader2,
  Lock,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { ModuleShell } from '../components/layout/ModuleShell.tsx';
import { Button } from '../components/ui/Button.tsx';
import { SurfaceCard } from '../components/ui/Card.tsx';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import {
  ApiClientError,
  checkHealth,
  simulateMatchApi,
  type AdminStatusResponse,
  type HealthResponse,
} from '../services/api.ts';
import type { BallOutcomeKey, ScoreboardDTO } from '../shared/matchTypes.ts';
import type { AppPage } from '../types/navigation.ts';

interface AdminPageProps {
  onNavigate: (page: AppPage) => void;
}

const OUTCOME_OPTIONS: readonly { value: '' | BallOutcomeKey; label: string }[] = [
  { value: '', label: 'Random (weighted distribution)' },
  { value: 'DOT', label: 'Dot ball (0)' },
  { value: 'SINGLE', label: 'Single (1)' },
  { value: 'DOUBLE', label: 'Double (2)' },
  { value: 'FOUR', label: 'Four (4)' },
  { value: 'SIX', label: 'Six (6)' },
  { value: 'WICKET', label: 'Wicket (W)' },
  { value: 'WIDE', label: 'Wide (1 extra, illegal)' },
  { value: 'NO_BALL', label: 'No-ball (1+1, illegal)' },
  { value: 'BYE', label: 'Bye (1 extra)' },
  { value: 'LEG_BYE', label: 'Leg-bye (1 extra)' },
];

export function AdminPage({ onNavigate }: AdminPageProps) {
  const { isAuthenticated, isAdmin, user, token, authedRequest } = useAuth();

  const [authCheckState, setAuthCheckState] = useState<
    'idle' | 'loading' | 'authorized' | 'denied' | 'error'
  >('idle');
  const [authCheckData, setAuthCheckData] = useState<AdminStatusResponse | null>(null);
  const [authCheckError, setAuthCheckError] = useState<string>('');
  const [authCheckRetry, setAuthCheckRetry] = useState<number>(0);

  const [simBusy, setSimBusy] = useState(false);
  const [selectedOutcome, setSelectedOutcome] = useState<'' | BallOutcomeKey>('');
  const [simScoreboard, setSimScoreboard] = useState<ScoreboardDTO | null>(null);
  const [simMessage, setSimMessage] = useState<string>('');
  const [simError, setSimError] = useState<string>('');

  const [healthState, setHealthState] = useState<'idle' | 'loading' | 'success' | 'error'>(
    'idle',
  );
  const [healthPayload, setHealthPayload] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string>('');

  useEffect(() => {
    if (!isAuthenticated || !token) {
      setAuthCheckState('idle');
      setAuthCheckData(null);
      setAuthCheckError('');
      return;
    }

    let cancelled = false;
    setAuthCheckState('loading');
    setAuthCheckError('');

    authedRequest<AdminStatusResponse>('/api/admin/status', { method: 'GET' })
      .then((res) => {
        if (!cancelled) {
          setAuthCheckData(res);
          setAuthCheckState('authorized');
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiClientError && (error.status === 401 || error.status === 403)) {
          setAuthCheckData(null);
          setAuthCheckError(error.message);
          setAuthCheckState('denied');
          return;
        }
        setAuthCheckError(
          error instanceof Error ? error.message : 'Unable to verify admin authorization.',
        );
        setAuthCheckState('error');
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, token, authedRequest, authCheckRetry]);

  const handleSimulate = async (payload: {
    action: 'ball' | 'burst' | 'pause' | 'resume';
    count?: number;
  }) => {
    if (!token) return;
    setSimBusy(true);
    setSimMessage('');
    setSimError('');
    try {
      const res = await simulateMatchApi('demo', token, {
        ...payload,
        outcome:
          payload.action === 'ball' && selectedOutcome ? selectedOutcome : undefined,
      });
      setSimScoreboard(res.scoreboard);
      if (res.status === 'paused') {
        setSimMessage('Demo match auto-simulator paused.');
      } else if (res.status === 'resumed') {
        setSimMessage('Demo match auto-simulator resumed.');
      } else if (res.balls && res.balls.length > 1) {
        setSimMessage(
          `Simulated ${res.balls.length} deliveries. Score: ${res.scoreboard.scoreLabel} (${res.scoreboard.overs} ov, seq ${res.scoreboard.lastSeq}).`,
        );
      } else if (res.ball) {
        setSimMessage(
          `Delivery #${res.ball.seq} (${res.ball.badgeLabel}): ${res.ball.commentary}`,
        );
      }
    } catch (error) {
      setSimError(error instanceof Error ? error.message : 'Simulation request failed.');
    } finally {
      setSimBusy(false);
    }
  };

  const runHealthProbe = async () => {
    setHealthState('loading');
    setHealthError('');
    try {
      const response = await checkHealth();
      setHealthPayload(response);
      setHealthState('success');
    } catch (error) {
      setHealthError(error instanceof Error ? error.message : 'Unable to reach /api/health.');
      setHealthState('error');
    }
  };

  return (
    <ModuleShell
      sectionLabel="Protected Console"
      title="Admin Dashboard"
      description="Server-side role checks guard match simulation and auto-simulator controls. Only verified ADMIN accounts can control POST /api/matches/:id/simulate."
      endpoint="GET /api/admin/status · POST /api/matches/:id/simulate"
      onNavigate={onNavigate}
    >
      <div className="grid gap-6 lg:grid-cols-12">
        <SurfaceCard tone="white" className="lg:col-span-7">
          {!isAuthenticated ? (
            <EmptyState
              icon={<Lock className="h-6 w-6" aria-hidden="true" />}
              title="Authentication required"
              description="Sign in with an administrator account to control the demo match simulator. Unauthenticated requests are rejected with HTTP 401."
              endpoint="POST /api/matches/demo/simulate"
              actionLabel="Sign In"
              onAction={() => onNavigate('auth')}
            />
          ) : authCheckState === 'loading' ? (
            <LoadingState label="Verifying server-side role permissions..." />
          ) : !isAdmin || authCheckState === 'denied' ? (
            <div className="p-6 sm:p-8 space-y-5">
              <div className="flex items-start gap-3 border-b border-slate-200 pb-4">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600">
                  <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="font-display text-2xl font-bold text-slate-900">
                    Access denied (403 Forbidden)
                  </h2>
                  <p className="mt-1 text-sm text-slate-600">
                    {authCheckError || 'Forbidden: Admin access required.'}
                  </p>
                </div>
              </div>

              <dl className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs font-medium text-slate-500">Account</dt>
                  <dd className="mt-0.5 truncate font-mono text-xs font-semibold text-slate-900">
                    {user?.email ?? 'Unknown'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-slate-500">Current Role</dt>
                  <dd className="mt-0.5 font-mono text-xs font-semibold text-slate-900">
                    {user?.role ?? 'FAN'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-slate-500">Authorized</dt>
                  <dd className="mt-0.5 font-mono text-xs font-semibold text-red-700">
                    false (HTTP 403)
                  </dd>
                </div>
              </dl>

              <p className="text-sm text-slate-600">
                Admin privileges cannot be assigned through public signup. Provision an{' '}
                <code className="font-mono text-xs">ADMIN</code> account on the server using{' '}
                <code className="font-mono text-xs">ADMIN_EMAIL</code> and{' '}
                <code className="font-mono text-xs">ADMIN_PASSWORD</code>, or run the server-side
                seed script, then sign out and sign back in.
              </p>

              <div className="flex flex-wrap gap-3">
                <Button variant="primary" size="md" onClick={() => onNavigate('live')}>
                  Return to Live Centre
                </Button>
                <Button
                  variant="outline"
                  size="md"
                  onClick={() => setAuthCheckRetry((n) => n + 1)}
                >
                  Re-check Status
                </Button>
              </div>
            </div>
          ) : authCheckState === 'error' ? (
            <ErrorState
              title="Authorization check failed"
              message={authCheckError}
              onRetry={() => setAuthCheckRetry((n) => n + 1)}
            />
          ) : (
            <div className="p-6 sm:p-8 space-y-6">
              <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                    <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="font-display text-2xl font-bold text-slate-900">
                      Demo Match Simulator Controls
                    </h2>
                    <p className="text-xs text-slate-600">
                      Authorized: <strong className="text-emerald-700">true</strong> · Role:{' '}
                      <code className="font-mono">{authCheckData?.role ?? 'ADMIN'}</code> · Account:{' '}
                      <code className="font-mono">{authCheckData?.email ?? user?.email}</code> ·
                      Match: <code className="font-mono">demo</code>
                    </p>
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="sim-outcome"
                  className="block text-sm font-medium text-slate-700"
                >
                  Next delivery outcome
                </label>
                <select
                  id="sim-outcome"
                  value={selectedOutcome}
                  onChange={(e) => setSelectedOutcome(e.target.value as '' | BallOutcomeKey)}
                  disabled={simBusy}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                >
                  {OUTCOME_OPTIONS.map((opt) => (
                    <option key={opt.label} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  variant="primary"
                  size="md"
                  disabled={simBusy}
                  onClick={() => void handleSimulate({ action: 'ball' })}
                >
                  {simBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Zap className="h-4 w-4" aria-hidden="true" />
                  )}
                  Simulate Next Ball
                </Button>
                <Button
                  variant="outline"
                  size="md"
                  disabled={simBusy}
                  onClick={() => void handleSimulate({ action: 'burst', count: 6 })}
                >
                  Simulate 6 Balls
                </Button>
                <Button
                  variant="outline"
                  size="md"
                  disabled={simBusy}
                  onClick={() => void handleSimulate({ action: 'pause' })}
                >
                  <Pause className="h-4 w-4" aria-hidden="true" />
                  Pause Auto
                </Button>
                <Button
                  variant="accent"
                  size="md"
                  disabled={simBusy}
                  onClick={() => void handleSimulate({ action: 'resume' })}
                >
                  <Play className="h-4 w-4" aria-hidden="true" />
                  Resume Auto
                </Button>
              </div>

              {simMessage ? (
                <div
                  role="status"
                  className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
                >
                  {simMessage}
                </div>
              ) : null}

              {simError ? (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                >
                  {simError}
                </div>
              ) : null}

              {simScoreboard ? (
                <div className="grid grid-cols-3 gap-4 border-t border-slate-200 pt-4 text-sm">
                  <div>
                    <p className="text-xs text-slate-500">Score</p>
                    <p className="font-mono font-semibold text-slate-900 tabular-nums">
                      {simScoreboard.scoreLabel}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Overs</p>
                    <p className="font-mono font-semibold text-slate-900 tabular-nums">
                      {simScoreboard.overs}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Last Seq</p>
                    <p className="font-mono font-semibold text-slate-900 tabular-nums">
                      #{simScoreboard.lastSeq}
                    </p>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </SurfaceCard>

        <SurfaceCard tone="white" className="p-6 lg:col-span-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-bold text-slate-900">
                Service Health Probe
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Verify the live JSON payload from{' '}
                <code className="font-mono text-xs">/api/health</code>.
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={runHealthProbe}
              disabled={healthState === 'loading'}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${healthState === 'loading' ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Run Check
            </Button>
          </div>

          <div className="mt-6 border-t border-slate-200 pt-4">
            {healthState === 'idle' ? (
              <p className="text-sm text-slate-500">
                No check executed yet in this session.
              </p>
            ) : null}
            {healthState === 'loading' ? <LoadingState label="Checking /api/health..." /> : null}
            {healthState === 'error' ? (
              <ErrorState message={healthError} onRetry={runHealthProbe} />
            ) : null}
            {healthState === 'success' && healthPayload ? (
              <div className="rounded-lg bg-slate-950 p-4 font-mono text-sm text-[#FACC15]">
                {JSON.stringify(healthPayload)}
              </div>
            ) : null}
          </div>
        </SurfaceCard>
      </div>
    </ModuleShell>
  );
}
