import {
  Check,
  ChevronDown,
  ClipboardPaste,
  Download,
  FolderDown,
  Send,
  Share2,
  Smartphone,
  X,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { BrandHeader } from '../components/BrandHeader';
import { isNativeApp } from '../utils/nativeInstagram';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface HomePageProps {
  onNavigate: (path: string) => void;
}

const FAQ_ITEMS = [
  {
    q: 'Is ByteDown free to use?',
    a: 'Yes. Share or paste any public Instagram reel, photo, or carousel and save it right away — no sign-up and no fees.',
  },
  {
    q: 'Do I need to log in to Instagram?',
    a: 'Never. ByteDown only uses public post links. You never enter your Instagram username or password.',
  },
  {
    q: 'Where do my downloads save?',
    a: 'In the ByteDown Android app, every reel and photo saves straight into Downloads/ByteDown so it appears immediately in your gallery.',
  },
  {
    q: 'Does it keep original video quality?',
    a: 'Yes. Files save directly as Instagram serves them with zero re-encoding or extra compression.',
  },
  {
    q: 'Is my data private?',
    a: 'Your downloads are never stored on any server. Media goes straight to your phone.',
    hasPrivacyLink: true,
  },
];

export function HomePage({ onNavigate }: HomePageProps) {
  const [link, setLink] = useState('');
  const [pasted, setPasted] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (isNativeApp()) return true;
    if (typeof window === 'undefined') return false;
    try {
      return (
        window.matchMedia('(display-mode: standalone)').matches ||
        localStorage.getItem('bd_inst') === '1'
      );
    } catch {
      return false;
    }
  });

  const inputRef = useRef<HTMLInputElement>(null);
  const pasteTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const markInstalled = (on: boolean) => {
      setIsInstalled(on);
      document.documentElement.classList.toggle('inst', on);
      try {
        if (on) localStorage.setItem('bd_inst', '1');
        else localStorage.removeItem('bd_inst');
      } catch {
        // Ignore storage errors
      }
    };

    const standalone = isNativeApp() || window.matchMedia('(display-mode: standalone)').matches;
    if (standalone) {
      markInstalled(true);
    }

    const nav = navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<unknown[]>;
    };
    if (nav.getInstalledRelatedApps && !isNativeApp()) {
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
      if (pasteTimerRef.current) window.clearTimeout(pasteTimerRef.current);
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
        setPasted(true);
        if (pasteTimerRef.current) window.clearTimeout(pasteTimerRef.current);
        pasteTimerRef.current = window.setTimeout(() => setPasted(false), 1600);
        return;
      }
    } catch {
      // Clipboard may be restricted; focus field so user can paste manually
    }
    inputRef.current?.focus();
  };

  const handleClear = () => {
    setLink('');
    setPasted(false);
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
    <div className="page-shell">
      <BrandHeader isHome onNavigate={onNavigate} />

      <main className="home-main">
        <div className="home-hero-grid">
          <section className="glass-deck enter-up" aria-label="Download Instagram media">
            <div className="deck-head">
              <h1>Save Instagram reels &amp; posts in one tap.</h1>
              <p className="deck-sub">
                Paste a link below, or tap Share inside Instagram and pick ByteDown to save
                straight to your phone.
              </p>
            </div>

            <form className="dl-form" autoComplete="off" noValidate onSubmit={handleSubmit}>
              <div className="input-glass">
                <input
                  ref={inputRef}
                  id="link"
                  type="url"
                  inputMode="url"
                  placeholder="Paste Instagram reel or post link…"
                  aria-label="Instagram link"
                  required
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                />

                {link ? (
                  <button
                    type="button"
                    className="icon-clear"
                    aria-label="Clear link"
                    onClick={handleClear}
                  >
                    <X size={16} strokeWidth={2.5} />
                  </button>
                ) : null}

                <button
                  type="button"
                  className={pasted ? 'btn-paste is-pasted' : 'btn-paste'}
                  id="paste"
                  onClick={handlePaste}
                >
                  {pasted ? (
                    <>
                      <Check size={15} strokeWidth={2.7} aria-hidden="true" />
                      <span>Pasted</span>
                    </>
                  ) : (
                    <>
                      <ClipboardPaste size={15} strokeWidth={2.3} aria-hidden="true" />
                      <span>Paste</span>
                    </>
                  )}
                </button>
              </div>

              <button className="btn-primary btn-cta" type="submit">
                <span className="btn-sheen" aria-hidden="true" />
                <Download className="btn-ico" size={19} strokeWidth={2.5} aria-hidden="true" />
                <span>Download now</span>
              </button>
            </form>

            <div className="deck-meta">
              <span>Original HD quality</span>
              <span className="meta-sep" aria-hidden="true" />
              <span>No login needed</span>
              <span className="meta-sep" aria-hidden="true" />
              <span>Reels &amp; carousels</span>
            </div>
          </section>

          <section className="frost-panel steps-panel enter-up delay-1" aria-label="Share menu guide">
            <div className="panel-head">
              <h2>Instant Share Menu</h2>
              <p>
                {isInstalled
                  ? 'Ready on your phone — share any reel straight to ByteDown.'
                  : 'Install once and skip copying links forever.'}
              </p>
            </div>

            {isInstalled ? (
              <div className="installed-note" role="status">
                <span className="installed-check" aria-hidden="true">
                  <Check size={18} strokeWidth={2.8} />
                </span>
                <div>
                  <strong>ByteDown is ready</strong>
                  <span>Tap Share on any Instagram reel and choose ByteDown.</span>
                </div>
              </div>
            ) : deferredPrompt ? (
              <button
                className="btn-secondary btn-install"
                id="install"
                type="button"
                onClick={handleInstall}
              >
                <Smartphone size={18} strokeWidth={2.2} aria-hidden="true" />
                <span>Install ByteDown App</span>
              </button>
            ) : null}

            <ol className="step-list">
              <li className="step-row">
                <span className="step-ico" aria-hidden="true">
                  <Share2 size={17} strokeWidth={2.2} />
                </span>
                <div className="step-body">
                  <strong>Open a reel or post in Instagram</strong>
                  <span>Tap the Share icon and choose Share to…</span>
                </div>
              </li>
              <li className="step-row">
                <span className="step-ico" aria-hidden="true">
                  <Download size={17} strokeWidth={2.2} />
                </span>
                <div className="step-body">
                  <strong>Pick ByteDown</strong>
                  <span>Your reel starts saving automatically with no extra taps.</span>
                </div>
              </li>
              <li className="step-row">
                <span className="step-ico" aria-hidden="true">
                  <FolderDown size={17} strokeWidth={2.2} />
                </span>
                <div className="step-body">
                  <strong>Saved to Downloads/ByteDown</strong>
                  <span>Available immediately in your phone gallery and Files app.</span>
                </div>
              </li>
            </ol>
          </section>
        </div>

        <section className="faq-section enter-up delay-2" aria-label="Quick answers">
          <div className="section-head">
            <h2>Quick answers</h2>
          </div>

          <div className="faq-list">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q} className={isOpen ? 'faq-item is-open' : 'faq-item'}>
                  <button
                    type="button"
                    className="faq-trigger"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                  >
                    <span>{item.q}</span>
                    <ChevronDown className="faq-chev" size={18} strokeWidth={2.4} aria-hidden="true" />
                  </button>
                  <div className="faq-collapse">
                    <div className="faq-inner">
                      <p>
                        {item.a}
                        {item.hasPrivacyLink ? (
                          <>
                            {' '}
                            <a href="/privacy" onClick={handleLinkClick('/privacy')}>
                              Read Privacy Policy
                            </a>
                          </>
                        ) : null}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="frost-panel app-footer">
        <div className="footer-top">
          <div className="footer-brand">
            <strong>ByteDown</strong>
            <span>Fast Instagram reel &amp; post saver</span>
          </div>

          <a
            className="btn-support"
            href="https://t.me/ByteDown"
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="support-ico" aria-hidden="true">
              <Send size={15} strokeWidth={2.3} />
            </span>
            <span>Telegram Support</span>
          </a>
        </div>

        <div className="footer-bottom">
          <nav className="footer-links" aria-label="Footer">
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
          <p className="footer-note">
            Only save content that belongs to you or that you have permission to download. ByteDown
            is not affiliated with Instagram or Meta.
          </p>
        </div>
      </footer>
    </div>
  );
}
