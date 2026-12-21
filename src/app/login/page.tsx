'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Activity,
  Shield,
  ShieldCheck,
  ShieldAlert,
  ArrowRight,
  ArrowLeft,
  UserRound,
  LockKeyhole,
  Eye,
  EyeOff,
  Fingerprint,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LoginRobot, LoginScene } from './LoginScene';
import styles from './login.module.css';
import { startAuthentication } from '@simplewebauthn/browser';
import { createLogger } from '@/lib/logger';
import { useBrand } from '@/lib/BrandContext';
import { resilientFetch } from '@/lib/fetch-utils';

const logger = createLogger('auth:login');

function getPostLoginDestination() {
  if (typeof window === 'undefined') return '/dashboard';
  const next = new URLSearchParams(window.location.search).get('next');
  if (next && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\')) {
    return next;
  }
  return '/dashboard';
}

export default function LoginPage() {
  const { settings } = useBrand();
  const [step, setStep] = useState(1);
  const [pending, setPending] = useState<'credentials' | 'passkey' | 'totp' | null>(null);
  const loading = pending !== null;
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [totpToken, setTotpToken] = useState('');
  const router = useRouter();

  const finishLogin = () => {
    const destination = getPostLoginDestination();
    if (destination.startsWith('/apps/deployed/')) window.location.assign(destination);
    else router.push(destination);
  };

  // Update document title for login page
  useEffect(() => {
    document.title = `Login | ${settings.pageTitle}`;
  }, [settings.pageTitle]);

  const handleVerifyCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending('credentials');
    setError('');

    try {
      const res = await resilientFetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setRevealed(false);
      setStep(2);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setPending(null);
    }
  };

  const handleVerifyTOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending('totp');
    setError('');

    try {
      const res = await resilientFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, totpToken }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error);
      }
      finishLogin();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setPending(null);
    }
  };

  const handlePasskeyLogin = async () => {
    setPending('passkey');
    setError('');

    try {
      // 1. Get options from server
      const optionsRes = await resilientFetch('/api/auth/passkey/login/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username }),
      });
      if (!optionsRes.ok) throw new Error('Failed to get login options');
      const options = await optionsRes.json();

      // 2. Start authentication in browser
      const asseResp = await startAuthentication({ optionsJSON: options });

      // 3. Verify with server
      const verifyRes = await resilientFetch('/api/auth/passkey/login/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(asseResp),
      });

      if (!verifyRes.ok) {
        const data = await verifyRes.json();
        throw new Error(data.error || 'Passkey verification failed');
      }

      finishLogin();
    } catch (err: unknown) {
      logger.error('Passkey authentication failed', err);
      if (err instanceof Error && err.name !== 'NotAllowedError') {
        // Ignore user cancellation
        setError(err.message || 'Passkey login failed');
      } else if (!(err instanceof Error)) {
        setError('Passkey login failed');
      }
    } finally {
      setPending(null);
    }
  };

  return (
    <LoginScene>
      <header className={styles.brand}>
        <div className={styles.logo}>
          {settings.logoBase64 ? (
            /* eslint-disable-next-line @next/next/no-img-element -- Inline branding is already a data URL. */
            <img src={settings.logoBase64} alt="Logo" className="w-full h-full object-cover" />
          ) : (
            <>
              <Shield />
              <Activity />
            </>
          )}
        </div>
        <span>{settings.pageTitle}</span>
      </header>
      <main className={styles.stage}>
        <section className={styles.card} data-revealed={revealed}>
          <LoginRobot />
          <h1>{step === 1 ? 'Welcome back' : 'Two-factor authentication'}</h1>
          <p>
            {step === 1
              ? 'Sign in to your server'
              : 'Enter the 6-digit code from your authenticator app'}
          </p>
          {error && (
            <div role="alert" className={styles.error}>
              <ShieldAlert size={18} />
              {error}
            </div>
          )}
          {step === 1 ? (
            <form key="credentials" onSubmit={handleVerifyCredentials}>
              <label htmlFor="username">Username</label>
              <div className={styles.field}>
                <UserRound size={20} />
                <input
                  id="username"
                  name="username"
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="admin"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </div>
              <label htmlFor="password">Password</label>
              <div className={styles.field}>
                <LockKeyhole size={20} />
                <input
                  id="password"
                  name="password"
                  type={revealed ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  className={styles.reveal}
                  aria-label={revealed ? 'Hide password' : 'Show password'}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setRevealed(!revealed)}
                >
                  {revealed ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
              <Button
                type="submit"
                className={styles.primary}
                disabled={loading}
                loading={pending === 'credentials'}
              >
                Continue {!loading && <ArrowRight size={20} />}
              </Button>
              <div className={styles.divider}>or</div>
              <Button
                type="button"
                variant="secondary"
                className={styles.secondary}
                onClick={handlePasskeyLogin}
                disabled={loading}
                loading={pending === 'passkey'}
              >
                {pending !== 'passkey' && <Fingerprint size={22} />} Sign in with Passkey
              </Button>
            </form>
          ) : (
            <form key="totp" onSubmit={handleVerifyTOTP} className="animate-fade-in">
              <div className={styles.field}>
                <input
                  type="text"
                  required
                  autoFocus
                  aria-label="Six-digit two-factor authentication code"
                  value={totpToken}
                  onChange={(e) => setTotpToken(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className={styles.code}
                  placeholder="000000"
                  pattern="[0-9]{6}"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                />
              </div>
              <Button type="submit" className={styles.primary} loading={loading}>
                Verify {!loading && <ArrowRight size={20} />}
              </Button>
              <button
                type="button"
                disabled={loading}
                className={styles.back}
                onClick={() => {
                  setStep(1);
                  setError('');
                  setTotpToken('');
                }}
              >
                <ArrowLeft size={16} />
                Back to login
              </button>
            </form>
          )}
          <footer>
            <ShieldCheck size={16} /> Secured with Argon2 &amp; TOTP
          </footer>
        </section>
      </main>
    </LoginScene>
  );
}
