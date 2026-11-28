import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { useCallback, useEffect, useState } from 'react';
import { HomePage } from './pages/HomePage';
import { LegalPage } from './pages/LegalPage';
import { SharePage } from './pages/SharePage';
import {
  activateAppKey,
  ByteDownNative,
  exitAppNative,
  getAppTrialStatus,
  isNativeApp,
  TrialStatus,
} from './utils/nativeInstagram';

interface RouteLocation {
  pathname: string;
  search: string;
}

function readLocation(): RouteLocation {
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
  };
}

function formatRemaining(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export default function App() {
  const [route, setRoute] = useState<RouteLocation>(() => readLocation());
  const [trial, setTrial] = useState<TrialStatus | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [keyError, setKeyError] = useState('');
  const [activating, setActivating] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  const navigate = useCallback((to: string) => {
    const parsed = new URL(to, window.location.origin);
    const nextUrl = parsed.pathname + parsed.search;
    if (parsed.pathname !== window.location.pathname || parsed.search !== window.location.search) {
      window.history.pushState({}, '', nextUrl);
    }
    setRoute({ pathname: parsed.pathname, search: parsed.search });
    window.scrollTo(0, 0);
  }, []);

  // 1. Initial trial verification
  useEffect(() => {
    void (async () => {
      const status = await getAppTrialStatus();
      setTrial(status);
      setSecondsLeft(status.remainingSeconds);

      if (status.isExpired) {
        // Immediate exit if already expired
        setTimeout(() => {
          void exitAppNative();
        }, 1200);
      }
    })();
  }, []);

  // 2. Active countdown timer when activated
  useEffect(() => {
    if (!trial?.isActivated || trial.isExpired) return;

    if (secondsLeft <= 0) {
      void exitAppNative();
      return;
    }

    const interval = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          void exitAppNative();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [trial?.isActivated, trial?.isExpired, secondsLeft]);

  // Handle key activation submit
  const handleActivate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const key = keyInput.trim();
    if (!key) {
      setKeyError('Please enter the activation key');
      return;
    }

    setActivating(true);
    setKeyError('');
    try {
      const res = await activateAppKey(key);
      if (res.success) {
        setTrial({
          isActivated: true,
          isExpired: false,
          remainingSeconds: res.remainingSeconds ?? 900,
        });
        setSecondsLeft(res.remainingSeconds ?? 900);
      } else {
        setKeyError(res.message || 'Invalid key! Expected @TgKnownTaizen');
      }
    } catch {
      setKeyError('Failed to activate key');
    } finally {
      setActivating(false);
    }
  };

  useEffect(() => {
    const onPopState = () => {
      setRoute(readLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!isNativeApp() && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);

  // Native Android/iOS Share Menu listener: auto-opens /share and starts download
  useEffect(() => {
    if (!isNativeApp()) return;

    document.documentElement.classList.add('inst');

    const openSharedText = (sharedText: string | undefined) => {
      const trimmed = (sharedText || '').trim();
      if (!trimmed) return;
      navigate('/share?src=share&url=' + encodeURIComponent(trimmed));
    };

    let shareListener: { remove: () => Promise<void> } | null = null;
    let urlOpenListener: { remove: () => Promise<void> } | null = null;

    if (Capacitor.isPluginAvailable('ByteDownNative')) {
      ByteDownNative.getPendingShare()
        .then((res) => {
          if (res?.text) openSharedText(res.text);
        })
        .catch(() => {});

      ByteDownNative.addListener('shareReceived', (ev) => {
        if (ev?.text) openSharedText(ev.text);
      })
        .then((handle) => {
          shareListener = handle;
        })
        .catch(() => {});
    }

    CapApp.addListener('appUrlOpen', (ev) => {
      if (ev?.url && /instagram\.com|instagr\.am/i.test(ev.url)) {
        openSharedText(ev.url);
      }
    })
      .then((handle) => {
        urlOpenListener = handle;
      })
      .catch(() => {});

    return () => {
      void shareListener?.remove();
      void urlOpenListener?.remove();
    };
  }, [navigate]);

  // Loading trial status check
  if (!trial) {
    return (
      <div className="gate-screen">
        <div className="gate-card">
          <div className="gate-spinner" />
          <p>Checking license status...</p>
        </div>
      </div>
    );
  }

  // If expired: block completely and auto-exit
  if (trial.isExpired || secondsLeft <= 0 && trial.isActivated) {
    return (
      <div className="gate-screen">
        <div className="gate-card expired-card">
          <div className="gate-badge expired">Access Expired</div>
          <h2>Session Terminated</h2>
          <p>Your 15-minute access timer has ended. The app is automatically closing and cannot be reopened on this device.</p>
          <button type="button" className="btn primary block" onClick={() => void exitAppNative()}>
            Close App
          </button>
        </div>
      </div>
    );
  }

  // If not activated yet: show activation key screen
  if (!trial.isActivated) {
    return (
      <div className="gate-screen">
        <div className="gate-card">
          <div className="gate-badge">libtaizen.so security</div>
          <h2>Activation Required</h2>
          <p className="gate-desc">
            Enter the activation key to start your <strong>15-minute background session</strong>. Verified via native <code>libtaizen.so</code>.
          </p>

          <form onSubmit={handleActivate} className="gate-form">
            <div className="field">
              <input
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck="false"
                placeholder="Enter Key (@TgKnownTaizen)"
                value={keyInput}
                onChange={(e) => {
                  setKeyInput(e.target.value);
                  setKeyError('');
                }}
                disabled={activating}
              />
            </div>

            {keyError ? <div className="gate-error">{keyError}</div> : null}

            <button type="submit" className="btn primary block" disabled={activating}>
              {activating ? 'Verifying...' : 'Activate 15m Timer'}
            </button>
          </form>

          <div className="gate-hint">
            <span>Key: </span>
            <code>@TgKnownTaizen</code>
          </div>
        </div>
      </div>
    );
  }

  // Activated: Render the application with sticky timer pill
  return (
    <>
      <div className="app-bg" aria-hidden="true" />

      {/* Floating 15-minute Session Timer Pill */}
      <aside className="trial-pill" aria-label="Access timer countdown">
        <span className="pill-dot" />
        <span className="pill-text">15m Access:</span>
        <strong className="pill-time">{formatRemaining(secondsLeft)}</strong>
      </aside>

      {route.pathname === '/share' ? (
        <SharePage search={route.search} onNavigate={navigate} />
      ) : route.pathname === '/privacy' ? (
        <LegalPage kind="privacy" onNavigate={navigate} />
      ) : route.pathname === '/terms' ? (
        <LegalPage kind="terms" onNavigate={navigate} />
      ) : (
        <HomePage onNavigate={navigate} />
      )}
    </>
  );
}
