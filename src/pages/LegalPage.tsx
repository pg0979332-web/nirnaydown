import { ArrowLeft } from 'lucide-react';
import { BrandHeader } from '../components/BrandHeader';

interface LegalPageProps {
  kind: 'privacy' | 'terms';
  onNavigate: (path: string) => void;
}

export function LegalPage({ kind, onNavigate }: LegalPageProps) {
  const isPrivacy = kind === 'privacy';

  return (
    <div className="page-shell">
      <BrandHeader isHome={false} onNavigate={onNavigate} />

      <main className="legal-main">
        <article className="glass-deck legal-card enter-up">
          <div className="legal-head">
            <h1>{isPrivacy ? 'Privacy Policy' : 'Terms of Use'}</h1>
            <p className="legal-meta">Updated 2026</p>
          </div>

          {isPrivacy ? (
            <>
              <p className="legal-intro">
                ByteDown saves public Instagram reels and posts directly to your device without
                requiring an account or login.
              </p>

              <section className="legal-block">
                <h2>What we never collect</h2>
                <ul>
                  <li>
                    <strong>No Instagram passwords or sessions.</strong> You never sign in to
                    Instagram on ByteDown.
                  </li>
                  <li>
                    <strong>No stored media.</strong> Downloaded videos and photos stream directly
                    to your device and are never kept on any server.
                  </li>
                </ul>
              </section>

              <section className="legal-block">
                <h2>On-device &amp; temporary link handling</h2>
                <p>
                  In the Android app, public Instagram links are resolved directly on your phone and
                  saved into Downloads/ByteDown. When using the web version, short-lived download
                  links expire automatically within minutes.
                </p>
              </section>

              <section className="legal-block">
                <h2>Contact</h2>
                <p>
                  Questions about privacy? Reach out on{' '}
                  <a href="https://t.me/ByteDown" target="_blank" rel="noopener noreferrer">
                    Telegram
                  </a>
                  .
                </p>
              </section>
            </>
          ) : (
            <>
              <p className="legal-intro">
                By using ByteDown, you agree to only download public content that belongs to you or
                that you have permission to save.
              </p>

              <section className="legal-block">
                <h2>Permitted use</h2>
                <ul>
                  <li>Only download public Instagram reels, photos, and carousels.</li>
                  <li>Respect creator copyright, trademarks, and local laws.</li>
                  <li>Do not automate bulk scraping or abuse rate limits.</li>
                </ul>
              </section>

              <section className="legal-block">
                <h2>No affiliation</h2>
                <p>
                  ByteDown is an independent utility and is not affiliated with, endorsed by, or
                  sponsored by Instagram or Meta Platforms, Inc.
                </p>
              </section>
            </>
          )}

          <div className="legal-actions">
            <button type="button" className="btn-primary btn-cta" onClick={() => onNavigate('/')}>
              <span className="btn-sheen" aria-hidden="true" />
              <ArrowLeft className="btn-ico" size={18} strokeWidth={2.4} aria-hidden="true" />
              <span>Back to ByteDown</span>
            </button>
          </div>
        </article>
      </main>
    </div>
  );
}
