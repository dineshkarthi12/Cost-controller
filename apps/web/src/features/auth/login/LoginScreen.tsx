/**
 * Sign-in page: a light panel with the sign-in card on the left, and the city artwork on the
 * right with the headline. The artwork's left edge dissolves into the light panel through a soft mist, so
 * the two halves merge without a visible line. On phones the artwork becomes a banner above the card.
 */
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { PRODUCT_NAME } from '@toprock/shared';
import { api } from '../../../lib/api';
import { ProductLogo } from '../../../components/layout/Brand';
import { LANGS, setLang, tr, useLang } from '../../../lib/i18n';
import './login.css';

export interface LoginScreenProps {
  email: string;
  password: string;
  remember: boolean;
  onEmail: (v: string) => void;
  onPassword: (v: string) => void;
  onRemember: (v: boolean) => void;
  onSubmit: () => void;
  pending: boolean;
  error: unknown;
}

export function LoginScreen(p: LoginScreenProps) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    p.onSubmit();
  };
  const lang = useLang();
  const signup = useQuery({ queryKey: ['signup-status'], queryFn: () => api.get<{ enabled: boolean; trialDays: number }>('/auth/signup'), retry: false, staleTime: 3_600_000 });
  return (
    <div className="login-root">
      <div className="login-photo" aria-hidden="true" />
      <div className="login-arc" aria-hidden="true" />

      <main className="login-panel">
        <form className="login-card" onSubmit={submit} noValidate>
          <div className="login-logo">
            <ProductLogo size="lg" />
          </div>
          <h1>{tr('Sign in')}</h1>
          <p className="login-sub">{tr('Use your work account.')}</p>
          <div className="login-field">
            <label htmlFor="email">{tr('Work email')}</label>
            <input id="email" type="email" autoComplete="username" value={p.email} onChange={(e) => p.onEmail(e.target.value)} required autoFocus />
          </div>
          <div className="login-field">
            <div className="login-label-row">
              <label htmlFor="password">{tr('Password')}</label>
              <Link to="/forgot-password">{tr('Forgot password?')}</Link>
            </div>
            <input id="password" type="password" autoComplete="current-password" value={p.password} onChange={(e) => p.onPassword(e.target.value)} required />
          </div>
          <label className="login-remember">
            <input type="checkbox" checked={p.remember} onChange={(e) => p.onRemember(e.target.checked)} />
            {tr('Keep me signed in on this device')}
          </label>
          {!!p.error && (
            <p className="login-error" role="alert">
              {p.error instanceof Error ? p.error.message : 'Something went wrong'}
            </p>
          )}
          <button type="submit" className="login-submit" disabled={p.pending}>
            {tr(p.pending ? 'Signing in…' : 'Sign in')}
          </button>
          {signup.data?.enabled && (
            <p className="login-signup">
              {tr('New company?')} <Link to="/signup">{tr('Create a company account')}</Link>
            </p>
          )}
          <p className="login-secure">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <rect x="4" y="11" width="16" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
            {tr('Authorised users only · Activity is logged')}
          </p>
          <p className="login-langs" translate="no">
            {LANGS.filter((l) => l.value !== lang).map((l) => (
              <button key={l.value} type="button" className="login-lang" onClick={() => void setLang(l.value)} lang={l.value}>
                {l.native}
              </button>
            ))}
          </p>
        </form>
        <p className="login-legal">© {new Date().getFullYear()} {PRODUCT_NAME}</p>
      </main>

      <section className="login-hero" aria-label={`About ${PRODUCT_NAME}`}>
        <p className="login-tag">Cost Control &amp; Estimation</p>
        <h2>Plan it. Build it. Control it.</h2>
        <p className="login-desc">From quantity takeoff and BOQ to budgets, purchase orders and RA bills — one picture of every project&apos;s cost.</p>
        <ul className="login-chips">
          <li>BOQ → Budget</li>
          <li>Budget vs actual</li>
          <li>Site → Office in real time</li>
        </ul>
      </section>
    </div>
  );
}
