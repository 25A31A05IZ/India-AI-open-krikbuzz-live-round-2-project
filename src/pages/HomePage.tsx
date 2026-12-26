import { useState } from 'react';
import { ArrowRight, CheckCircle2, RefreshCw } from 'lucide-react';
import { Button } from '../components/ui/Button.tsx';
import { SurfaceCard } from '../components/ui/Card.tsx';
import { ImageWithFallback } from '../components/ui/ImageWithFallback.tsx';
import {
  API_CONTRACT_ENDPOINTS,
  type ApiContractMethod,
} from '../shared/apiContract.ts';
import { checkHealth } from '../services/api.ts';
import { APP_PAGES, HERO_IMAGES, type AppPage } from '../types/navigation.ts';

interface HomePageProps {
  onNavigate: (page: AppPage) => void;
}

type MethodFilter = 'ALL' | ApiContractMethod;

const MODULE_PAGES = APP_PAGES.filter((page) => page.id !== 'home');

export function HomePage({ onNavigate }: HomePageProps) {
  const [methodFilter, setMethodFilter] = useState<MethodFilter>('ALL');
  const [healthState, setHealthState] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle');
  const [healthMessage, setHealthMessage] = useState<string>('');

  const filteredEndpoints =
    methodFilter === 'ALL'
      ? API_CONTRACT_ENDPOINTS
      : API_CONTRACT_ENDPOINTS.filter((ep) => ep.method === methodFilter);

  const handleHealthCheck = async () => {
    setHealthState('loading');
    setHealthMessage('');
    try {
      const data = await checkHealth();
      if (data.status === 'ok') {
        setHealthState('ok');
        setHealthMessage(JSON.stringify(data));
      } else {
        setHealthState('error');
        setHealthMessage('Unexpected response payload.');
      }
    } catch (error) {
      setHealthState('error');
      setHealthMessage(
        error instanceof Error ? error.message : 'Unable to reach health endpoint.',
      );
    }
  };

  return (
    <div>
      {/* Hero section: dark navy broadcast backdrop with single focal anchor */}
      <section className="relative overflow-hidden border-b border-white/10 bg-[#08101E]">
        <div className="absolute inset-0">
          <ImageWithFallback
            src={HERO_IMAGES.stadium}
            alt="Floodlit international cricket stadium at night"
            className="h-full w-full object-cover object-center opacity-50"
            fallbackTitle="Krikbuzz Live Stadium"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-r from-[#08101E] via-[#08101E]/85 to-[#08101E]/45"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-[#08101E] via-transparent to-[#08101E]/30"
          />
        </div>

        <div className="relative mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8 lg:py-28">
          <div className="max-w-2xl">
            <p className="text-sm font-medium tracking-wide text-[#FACC15]">
              India AI Open Round 2 · Full-Stack Foundation
            </p>
            <h1
              className="mt-4 font-display text-5xl font-bold leading-[1.02] tracking-tight text-white sm:text-6xl lg:text-7xl"
              style={{ textWrap: 'balance' }}
            >
              Real-Time Cricket Match Centre
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-200 sm:text-lg">
              A structured broadcast-grade shell for live scoring, sequential ball-by-ball
              commentary, over predictions, fan chat, and grounded match analytics — built on
              React, Express, TypeScript, and PostgreSQL.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Button variant="accent" size="lg" onClick={() => onNavigate('live')}>
                Open Live Centre
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button variant="ghost" size="lg" onClick={() => onNavigate('admin')}>
                Admin Operations
              </Button>
            </div>

            <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-white/15 pt-6 text-sm text-slate-300">
              <span>9 Application Modules</span>
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span>11 Contract Endpoints</span>
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span>PostgreSQL Schema Ready</span>
            </div>
          </div>
        </div>
      </section>

      {/* Main light content surface for module directory and API verification */}
      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
        <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-medium tracking-wide text-[#FACC15]">
              Application Directory
            </p>
            <h2 className="mt-1 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
              Planned Match Centre Modules
            </h2>
          </div>
          <p className="max-w-md text-sm text-slate-300">
            Milestone 1 establishes the reusable frontend shell and navigation architecture without
            mock scores or simulated responses.
          </p>
        </div>

        <SurfaceCard tone="white" className="overflow-hidden">
          <div className="grid divide-y divide-slate-200 sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4">
            {MODULE_PAGES.map((page, index) => (
              <button
                key={page.id}
                type="button"
                onClick={() => onNavigate(page.id)}
                className={`group flex flex-col justify-between p-6 text-left transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#2563EB] cursor-pointer ${
                  index % 4 !== 3 ? 'lg:border-r lg:border-slate-200' : ''
                } ${index < 4 ? 'lg:border-b lg:border-slate-200' : ''} ${
                  index % 2 === 0 ? 'sm:border-r sm:border-slate-200' : ''
                } ${index < 6 ? 'sm:border-b sm:border-slate-200' : ''}`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-mono tabular-nums">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <ArrowRight
                      className="h-4 w-4 text-slate-400 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[#2563EB]"
                      aria-hidden="true"
                    />
                  </div>
                  <h3 className="mt-3 text-base font-semibold text-slate-900 group-hover:text-[#2563EB]">
                    {page.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                    {page.shortDescription}
                  </p>
                </div>
                {page.endpoint ? (
                  <p className="mt-4 font-mono text-[11px] text-slate-500 truncate">
                    {page.endpoint}
                  </p>
                ) : null}
              </button>
            ))}
          </div>
        </SurfaceCard>
      </section>

      {/* Visual editorial split + live API health check */}
      <section className="mx-auto max-w-7xl px-4 pb-12 sm:px-6 lg:px-8 lg:pb-16">
        <div className="grid gap-6 lg:grid-cols-12 lg:items-stretch">
          <div className="relative min-h-[260px] overflow-hidden rounded-xl lg:col-span-5">
            <ImageWithFallback
              src={HERO_IMAGES.pitch}
              alt="Wooden cricket stumps and red leather ball on a floodlit pitch"
              className="h-full w-full object-cover"
              fallbackTitle="Match Pitch"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-[#08101E]/85 via-[#08101E]/25 to-transparent"
            />
            <div className="absolute inset-x-0 bottom-0 p-6">
              <p className="text-xs font-medium tracking-wide text-[#FACC15]">
                Milestone 1 Verification
              </p>
              <p className="mt-1 font-display text-2xl font-bold text-white">
                Honest Server Readiness
              </p>
              <p className="mt-1 text-sm text-slate-200">
                Test the live Express health route directly from the client shell.
              </p>
            </div>
          </div>

          <SurfaceCard tone="white" className="flex flex-col justify-between p-6 sm:p-8 lg:col-span-7">
            <div>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h2 className="font-display text-3xl font-bold tracking-tight text-slate-900">
                    Backend Readiness Check
                  </h2>
                  <p className="mt-2 max-w-lg text-sm leading-relaxed text-slate-600">
                    Calls <code className="font-mono text-xs text-slate-900">GET /api/health</code>{' '}
                    on the Express server and displays the exact JSON response returned.
                  </p>
                </div>
                <Button
                  variant="primary"
                  size="md"
                  onClick={handleHealthCheck}
                  disabled={healthState === 'loading'}
                >
                  <RefreshCw
                    className={`h-4 w-4 ${healthState === 'loading' ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  Check Health
                </Button>
              </div>

              <div className="mt-6 rounded-lg bg-slate-950 p-5 text-slate-100">
                <div className="flex items-center justify-between gap-4 text-xs text-slate-400">
                  <span className="font-mono">GET /api/health</span>
                  <span>
                    {healthState === 'idle'
                      ? 'Not requested'
                      : healthState === 'loading'
                        ? 'Requesting...'
                        : healthState === 'ok'
                          ? 'HTTP 200 OK'
                          : 'Request failed'}
                  </span>
                </div>
                <pre className="mt-3 overflow-x-auto font-mono text-sm text-[#FACC15]">
                  {healthState === 'idle'
                    ? 'Click "Check Health" to query the live server.'
                    : healthState === 'loading'
                      ? 'Waiting for response...'
                      : healthMessage}
                </pre>
              </div>
            </div>

            {healthState === 'ok' ? (
              <div className="mt-5 flex items-center gap-2 text-sm font-medium text-emerald-700">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Service responded with the exact required health payload.</span>
              </div>
            ) : healthState === 'error' ? (
              <p className="mt-5 text-sm font-medium text-red-600">
                Health check did not return the expected response. Verify the server is running.
              </p>
            ) : (
              <p className="mt-5 text-xs text-slate-500">
                Protected contract routes return explicit 501 or 401/403 JSON responses until
                their respective milestones are implemented.
              </p>
            )}
          </SurfaceCard>
        </div>
      </section>

      {/* API Contract Directory */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-medium tracking-wide text-[#FACC15]">
              Preserved Interface
            </p>
            <h2 className="mt-1 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
              API Contract Specification
            </h2>
          </div>

          <div
            role="tablist"
            aria-label="Filter endpoints by method"
            className="inline-flex items-center gap-1 rounded-lg bg-white/10 p-1 self-start sm:self-auto"
          >
            {(['ALL', 'GET', 'POST', 'WS'] as const).map((method) => {
              const active = methodFilter === method;
              return (
                <button
                  key={method}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMethodFilter(method)}
                  className={`min-h-[36px] rounded-md px-3 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#FACC15] text-[#08101E]'
                      : 'text-slate-200 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {method}
                </button>
              );
            })}
          </div>
        </div>

        <SurfaceCard tone="white" className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="px-6 py-3.5">Method</th>
                  <th className="px-6 py-3.5">Endpoint Path</th>
                  <th className="px-6 py-3.5">Access</th>
                  <th className="px-6 py-3.5">Contract Notes</th>
                  <th className="px-6 py-3.5 text-right">Milestone Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredEndpoints.map((ep) => (
                  <tr key={`${ep.method}-${ep.path}`} className="hover:bg-slate-50/70">
                    <td className="px-6 py-3.5 font-mono text-xs font-semibold text-[#2563EB]">
                      {ep.method}
                    </td>
                    <td className="px-6 py-3.5 font-mono text-xs text-slate-900">
                      {ep.path}
                    </td>
                    <td className="px-6 py-3.5 text-xs text-slate-600">{ep.auth}</td>
                    <td className="px-6 py-3.5 text-xs text-slate-600">
                      {ep.summary}
                      {ep.payload ? (
                        <span className="ml-2 font-mono text-[11px] text-slate-500">
                          {ep.payload}
                        </span>
                      ) : null}
                    </td>
                    <td
                      className={`px-6 py-3.5 text-right text-xs font-semibold whitespace-nowrap ${
                        ep.status === 'Active' ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {ep.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SurfaceCard>
      </section>
    </div>
  );
}
