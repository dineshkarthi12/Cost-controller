/**
 * TOPROCK GLOBAL login page: marketing copy on the left, the sign-in card on the right, and the animated
 * city artwork behind both (see CityBackground). The form never waits for the background.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { CityBackground } from './CityBackground';
import './login.css';

function useMedia(query: string) {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(query).matches);
  useEffect(() => {
    const m = window.matchMedia?.(query);
    if (!m) return;
    const on = () => setMatch(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [query]);
  return !!match;
}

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
  const reducedMotion = useMedia('(prefers-reduced-motion: reduce)');
  const desktop = useMedia('(min-width: 1024px)');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    p.onSubmit();
  };
  return (
    <div className="login-root">
      <div className="login-scene">
        <CityBackground reducedMotion={reducedMotion} />
      </div>
      <div className="login-shade" />
      <div className={desktop ? undefined : 'login-wrap-mobile'}>
        <section className="login-hero" aria-label="TOPROCK GLOBAL Cost Control">
          <p className="login-kicker">
            TOPROCK GLOBAL · <span>Cost Control &amp; Estimation</span>
          </p>
          <h2 className="login-title">
            Every project. Every quantity.
            <br />
            Every rupee.
            <span className="login-title-accent">Measured. Estimated. Controlled.</span>
          </h2>
          <p className="login-desc">From BOQ and quantity takeoff to budgets, procurement and actual costs — complete construction cost visibility in one place.</p>
          <div className="login-features">
            <div className="login-feature">
              <b>BOQ → Budget</b>
              <small>Quantity &amp; cost planning</small>
            </div>
            <div className="login-feature">
              <b>Live Cost</b>
              <small>Budget vs actual</small>
            </div>
            <div className="login-feature">
              <b>Site Control</b>
              <small>Project-wise tracking</small>
            </div>
          </div>
        </section>

        <form className="login-card" onSubmit={submit} noValidate>
          <img src="/brand/toprock-logo.png" alt="TOPROCK GLOBAL" className="login-logo" />
          <h1>Sign in</h1>
          <p className="login-sub">Use your TOPROCK GLOBAL work account.</p>
          <div className="login-field">
            <label htmlFor="email">Email</label>
            <input id="email" type="email" autoComplete="username" value={p.email} onChange={(e) => p.onEmail(e.target.value)} required autoFocus />
          </div>
          <div className="login-field">
            <label htmlFor="password">Password</label>
            <input id="password" type="password" autoComplete="current-password" value={p.password} onChange={(e) => p.onPassword(e.target.value)} required />
          </div>
          <div className="login-row">
            <label>
              <input type="checkbox" checked={p.remember} onChange={(e) => p.onRemember(e.target.checked)} />
              Keep me signed in
            </label>
            <Link to="/forgot-password">Forgot password?</Link>
          </div>
          {!!p.error && (
            <p className="login-error" role="alert">
              {p.error instanceof Error ? p.error.message : 'Something went wrong'}
            </p>
          )}
          <button type="submit" className="login-submit" disabled={p.pending}>
            {p.pending ? 'Signing in…' : 'Sign in'}
          </button>
          <p className="login-foot">Authorised users only</p>
        </form>
      </div>
    </div>
  );
}
