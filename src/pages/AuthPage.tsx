import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogOut,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { ModuleShell } from '../components/layout/ModuleShell.tsx';
import { Button } from '../components/ui/Button.tsx';
import { SurfaceCard } from '../components/ui/Card.tsx';
import { ImageWithFallback } from '../components/ui/ImageWithFallback.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { ApiClientError } from '../services/api.ts';
import { HERO_IMAGES, type AppPage } from '../types/navigation.ts';

interface AuthPageProps {
  onNavigate: (page: AppPage) => void;
}

type AuthMode = 'login' | 'signup';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AuthPage({ onNavigate }: AuthPageProps) {
  const { user, isAuthenticated, isAdmin, login, signup, logout } = useAuth();

  const [mode, setMode] = useState<AuthMode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [fieldErrors, setFieldErrors] = useState<string[]>([]);
  const [successMessage, setSuccessMessage] = useState<string>('');

  const resetMessages = () => {
    setErrorMessage('');
    setFieldErrors([]);
    setSuccessMessage('');
  };

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    resetMessages();
  };

  const validateClient = (): boolean => {
    const errors: string[] = [];
    if (mode === 'signup' && name.trim().length < 2) {
      errors.push('Full name must be at least 2 characters.');
    }
    if (!EMAIL_PATTERN.test(email.trim())) {
      errors.push('Please enter a valid email address.');
    }
    if (mode === 'signup') {
      if (password.length < 8) {
        errors.push('Password must be at least 8 characters.');
      } else {
        if (!/[A-Za-z]/.test(password)) {
          errors.push('Password must include at least one letter.');
        }
        if (!/[0-9]/.test(password)) {
          errors.push('Password must include at least one number.');
        }
      }
    } else if (password.length === 0) {
      errors.push('Password is required.');
    }

    if (errors.length > 0) {
      setFieldErrors(errors);
      setErrorMessage(errors[0] ?? 'Please check the form fields.');
      return false;
    }
    return true;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    resetMessages();

    if (!validateClient()) {
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'signup') {
        const created = await signup({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          password,
        });
        setPassword('');
        setSuccessMessage(
          `Account created and signed in as ${created.name} (${created.role}).`,
        );
      } else {
        const signedIn = await login({
          email: email.trim().toLowerCase(),
          password,
        });
        setPassword('');
        setSuccessMessage(`Signed in successfully as ${signedIn.name}.`);
      }
    } catch (error) {
      if (error instanceof ApiClientError) {
        setErrorMessage(error.message);
        if (error.details && error.details.length > 0) {
          setFieldErrors(error.details.map((d) => d.message));
        }
      } else {
        setErrorMessage('Unable to reach the authentication server. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModuleShell
      sectionLabel="Authentication"
      title="Signup and Login"
      description="Create a fan account or sign in with your verified Krikbuzz Live credentials. Passwords are hashed on the server with bcrypt and sessions use signed JWT bearer tokens held only in memory."
      endpoint={mode === 'login' ? 'POST /api/auth/login' : 'POST /api/auth/signup'}
      onNavigate={onNavigate}
    >
      <div className="grid gap-6 lg:grid-cols-12 lg:items-stretch">
        <div className="relative min-h-[260px] overflow-hidden rounded-xl lg:col-span-5">
          <ImageWithFallback
            src={HERO_IMAGES.pitch}
            alt="Cricket pitch and stumps under evening floodlights"
            className="h-full w-full object-cover"
            fallbackTitle="Fan Account Access"
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-t from-[#08101E]/90 via-[#08101E]/35 to-transparent"
          />
          <div className="absolute inset-x-0 bottom-0 p-6">
            <h2 className="font-display text-3xl font-bold text-white">
              Server-Verified Access
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-200">
              Every public signup is strictly assigned the FAN role. Administrative access is
              controlled exclusively through server-side role verification.
            </p>
          </div>
        </div>

        <SurfaceCard tone="white" className="p-6 sm:p-8 lg:col-span-7">
          {isAuthenticated && user ? (
            <div className="space-y-6">
              <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                    <UserCheck className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="font-display text-3xl font-bold text-slate-900">
                      Signed In
                    </h2>
                    <p className="mt-1 text-sm text-slate-600">
                      Active authenticated session for {user.email}.
                    </p>
                  </div>
                </div>
                <span className="text-xs font-semibold text-[#2563EB] shrink-0">
                  Role · {user.role}
                </span>
              </div>

              {successMessage ? (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{successMessage}</span>
                </div>
              ) : null}

              <dl className="grid gap-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-medium text-slate-500">Full Name</dt>
                  <dd className="mt-1 font-semibold text-slate-900">{user.name}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-slate-500">Email Address</dt>
                  <dd className="mt-1 font-medium text-slate-900 break-all">{user.email}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-slate-500">Assigned Role</dt>
                  <dd className="mt-1 font-semibold text-slate-900">{user.role}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-slate-500">Account ID</dt>
                  <dd className="mt-1 font-mono text-xs text-slate-600 break-all">{user.id}</dd>
                </div>
              </dl>

              <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-5">
                <Button variant="primary" size="md" onClick={() => onNavigate('live')}>
                  Go to Live Centre
                </Button>
                {isAdmin ? (
                  <Button variant="accent" size="md" onClick={() => onNavigate('admin')}>
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    Open Admin Console
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  size="md"
                  onClick={() => {
                    logout();
                    resetMessages();
                  }}
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Sign Out
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div
                role="tablist"
                aria-label="Authentication mode"
                className="mb-6 inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  onClick={() => switchMode('login')}
                  className={`min-h-[38px] rounded-md px-4 text-sm font-semibold transition-colors cursor-pointer ${
                    mode === 'login'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signup'}
                  onClick={() => switchMode('signup')}
                  className={`min-h-[38px] rounded-md px-4 text-sm font-semibold transition-colors cursor-pointer ${
                    mode === 'signup'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Create Account
                </button>
              </div>

              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                {mode === 'signup' ? (
                  <div>
                    <label
                      htmlFor="auth-name"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Full Name
                    </label>
                    <input
                      id="auth-name"
                      name="name"
                      type="text"
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                      disabled={submitting}
                      placeholder="Enter your full name"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 disabled:opacity-60"
                    />
                  </div>
                ) : null}

                <div>
                  <label
                    htmlFor="auth-email"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Email Address
                  </label>
                  <input
                    id="auth-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    disabled={submitting}
                    placeholder="you@example.com"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 disabled:opacity-60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Password
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="auth-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      minLength={mode === 'signup' ? 8 : 1}
                      disabled={submitting}
                      placeholder={
                        mode === 'signup'
                          ? '8+ characters with a letter and number'
                          : 'Enter your password'
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-3.5 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 disabled:opacity-60"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {mode === 'signup' ? (
                    <p className="mt-1.5 text-xs text-slate-500">
                      Minimum 8 characters including at least one letter and one number.
                    </p>
                  ) : null}
                </div>

                <div className="pt-2">
                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    disabled={submitting}
                    className="w-full"
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Lock className="h-4 w-4" aria-hidden="true" />
                    )}
                    {submitting
                      ? mode === 'login'
                        ? 'Signing in...'
                        : 'Creating account...'
                      : mode === 'login'
                        ? 'Sign In'
                        : 'Create Fan Account'}
                  </Button>
                </div>
              </form>

              {errorMessage ? (
                <div
                  role="alert"
                  className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                >
                  <p className="font-medium">{errorMessage}</p>
                  {fieldErrors.length > 1 ? (
                    <ul className="mt-1.5 list-disc pl-5 text-xs">
                      {fieldErrors.map((err) => (
                        <li key={err}>{err}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              <div className="mt-5 flex items-center justify-between gap-4 border-t border-slate-200 pt-4 text-xs text-slate-600">
                <span>
                  {mode === 'login'
                    ? 'Need a fan account?'
                    : 'Already have an account?'}
                </span>
                <button
                  type="button"
                  onClick={() => switchMode(mode === 'login' ? 'signup' : 'login')}
                  className="font-semibold text-[#2563EB] hover:underline cursor-pointer"
                >
                  {mode === 'login' ? 'Create Account' : 'Sign In'}
                </button>
              </div>
            </>
          )}
        </SurfaceCard>
      </div>
    </ModuleShell>
  );
}
