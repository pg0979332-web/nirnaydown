import React from 'react';
import { BrandHeader } from '../components/BrandHeader';

interface LegalPageProps {
  kind: 'privacy' | 'terms';
  onNavigate: (path: string) => void;
}

export function LegalPage({ kind, onNavigate }: LegalPageProps) {
  const isPrivacy = kind === 'privacy';

  return (
    <div className="wrap">
      <BrandHeader isHome={false} onNavigateHome={() => onNavigate('/')} />

      <article className="legal glass-card">
        <h1>{isPrivacy ? 'Privacy Policy' : 'Terms of Use'}</h1>
        <span className="stamp">Updated 2026</span>

        {isPrivacy ? (
          <>
            <p className="intro">
              ByteDown streams public Instagram reels and posts directly to your device without
              requiring an account or login.
            </p>

            <section>
              <h2>What we never collect</h2>
              <ul>
                <li>
                  <strong>No Instagram passwords or sessions.</strong> You never sign in to
                  Instagram on ByteDown.
                </li>
                <li>
                  <strong>No stored media.</strong> Downloaded videos and photos pass through
                  straight to your device and are never saved on our servers.
                </li>
              </ul>
            </section>

            <section>
              <h2>Temporary link handling</h2>
              <p>
                When you paste or share a public Instagram link, our server resolves the public
                media URLs and issues short-lived temporary download tokens that expire
                automatically within minutes.
              </p>
            </section>

            <section>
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
            <p className="intro">
              By using ByteDown, you agree to only download public content that belongs to you or
              that you have permission to save.
            </p>

            <section>
              <h2>Permitted use</h2>
              <ul>
                <li>Only download public Instagram reels, photos, and carousels.</li>
                <li>Respect creator copyright, trademarks, and local laws.</li>
                <li>Do not automate bulk scraping or abuse service rate limits.</li>
              </ul>
            </section>

            <section>
              <h2>No affiliation</h2>
              <p>
                ByteDown is an independent utility and is not affiliated with, endorsed by, or
                sponsored by Instagram or Meta Platforms, Inc.
              </p>
            </section>
          </>
        )}

        <div className="legal-back">
          <button type="button" className="btn primary" onClick={() => onNavigate('/')}>
            Back to ByteDown
          </button>
        </div>
      </article>
    </div>
  );
}
