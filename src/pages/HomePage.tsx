import React, { useEffect, useRef, useState } from 'react';
import { BatteryGraphic } from '../components/BatteryGraphic';
import { BrandHeader, Wordmark } from '../components/BrandHeader';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface HomePageProps {
  onNavigate: (path: string) => void;
}

export function HomePage({ onNavigate }: HomePageProps) {
  const [link, setLink] = useState('');
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const markInstalled = (on: boolean) => {
      document.documentElement.classList.toggle('inst', on);
      try {
        if (on) localStorage.setItem('bd_inst', '1');
        else localStorage.removeItem('bd_inst');
      } catch {
        // Ignore storage errors
      }
    };

    const standalone = window.matchMedia('(display-mode: standalone)').matches;
    if (standalone) {
      markInstalled(true);
    }

    const nav = navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<unknown[]>;
    };
    if (nav.getInstalledRelatedApps) {
      nav
        .getInstalledRelatedApps()
        .then((apps) => {
          if (apps && apps.length) markInstalled(true);
          else if (!standalone) markInstalled(false);
        })
        .catch(() => {});
    }

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      markInstalled(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = link.trim();
    if (!trimmed) {
      inputRef.current?.focus();
      return;
    }
    onNavigate('/share?src=paste&url=' + encodeURIComponent(trimmed));
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setLink(text);
      }
    } catch {
      // Clipboard permission may be unavailable in some contexts; focus input so user can paste manually
    }
    inputRef.current?.focus();
  };

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
  };

  const handleLinkClick = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <div className="wrap">
      <BrandHeader isHome onNavigateHome={() => onNavigate('/')} />

      <section className="hero glass-card">
        <div>
          <h1>Share a reel or post, it downloads automatically.</h1>
          <p>
            Tap Share on a reel or post in Instagram and choose ByteDown. It saves straight to
            your phone.
          </p>
        </div>
        <BatteryGraphic />
      </section>

      <form id="go" autoComplete="off" noValidate onSubmit={handleSubmit}>
        <div className="field">
          <input
            ref={inputRef}
            id="link"
            type="url"
            inputMode="url"
            placeholder="Paste the link"
            aria-label="Instagram link"
            required
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
          <button type="button" className="btn" id="paste" onClick={handlePaste}>
            Paste
          </button>
        </div>
        <button className="btn primary block go" type="submit">
          Download
        </button>
      </form>

      <section className="install glass-card">
        <div className="how">
          <h2>Add to the share menu</h2>
          <p className="lead">Install it once, then share straight from any reel.</p>
          <button
            className="btn primary"
            id="install"
            hidden={!deferredPrompt}
            type="button"
            onClick={handleInstall}
          >
            Install ByteDown
          </button>
          <ol className="track">
            <li>
              <b>Install it</b>
              <span>Choose &quot;Install app&quot; from the Chrome menu.</span>
            </li>
            <li>
              <b>Open a reel or post in Instagram</b>
              <span>Tap the Share button.</span>
            </li>
            <li>
              <b>Choose ByteDown</b>
              <span>The download starts, then you go back to Instagram.</span>
            </li>
          </ol>
        </div>

        <div className="badge" id="installed" role="status">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <circle cx="16" cy="16" r="14" fill="#14123B" />
            <path
              d="M9.5 16.5l4.5 4.5 8.5-9.5"
              fill="none"
              stroke="#8EF0B0"
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <div>
            <strong>Already installed</strong>
            <span>Share any reel from Instagram to ByteDown.</span>
          </div>
        </div>
      </section>

      <section className="faq">
        <h2>Quick answers</h2>
        <details>
          <summary>Is ByteDown really free?</summary>
          <p>Yes. Share a reel and it downloads. No sign-up and no payment.</p>
        </details>
        <details>
          <summary>Do I need to log in to Instagram?</summary>
          <p>
            No. You just share or paste the link. You never enter your Instagram password here.
          </p>
        </details>
        <details>
          <summary>How good is the video quality?</summary>
          <p>
            You get the video file exactly as Instagram serves it. We add no extra compression.
          </p>
        </details>
        <details>
          <summary>How fast is it?</summary>
          <p>Usually a few seconds from tap to download start, depending on your connection.</p>
        </details>
        <details>
          <summary>Is my data safe?</summary>
          <p>
            Your videos are never stored. They stream straight to your phone. We only keep
            anonymous usage numbers to keep the app running smoothly. Read the{' '}
            <a href="/privacy" onClick={handleLinkClick('/privacy')}>
              Privacy Policy
            </a>
            .
          </p>
        </details>
      </section>

      <footer className="foot glass-card">
        <Wordmark still />
        <a
          className="support"
          href="https://t.me/ByteDown"
          target="_blank"
          rel="noopener noreferrer"
        >
          <span className="si">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="#fff"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 3L10.5 13.5M21 3l-6.5 18-4-7.5L3 9.5z" />
            </svg>
          </span>
          <span>
            <b>Need help? Support</b>
            <small>Click here to chat on Telegram</small>
          </span>
        </a>
        <nav>
          <a href="/privacy" onClick={handleLinkClick('/privacy')}>
            Privacy
          </a>
          <a href="/terms" onClick={handleLinkClick('/terms')}>
            Terms
          </a>
          <a href="https://t.me/ByteDown" target="_blank" rel="noopener noreferrer">
            Contact
          </a>
        </nav>
        <p>
          Only download content that is yours or that you have permission to save. ByteDown is
          not affiliated with Instagram or Meta.
        </p>
      </footer>
    </div>
  );
}
