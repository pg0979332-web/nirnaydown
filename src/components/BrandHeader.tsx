import { ArrowLeft } from 'lucide-react';
import React from 'react';

interface BrandHeaderProps {
  isHome: boolean;
  onNavigate: (path: string) => void;
}

export function BrandLogoMark({ size = 38 }: { size?: number }) {
  return (
    <svg
      className="brand-mark"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="bdLogoBg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6A93FF" />
          <stop offset="0.55" stopColor="#3B2FE0" />
          <stop offset="1" stopColor="#2219A8" />
        </linearGradient>
        <linearGradient id="bdLogoGlow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.5" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0.06" />
        </linearGradient>
        <linearGradient id="bdLogoGold" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#FFE27A" />
          <stop offset="1" stopColor="#FFB800" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#bdLogoBg)" />
      <rect
        x="3"
        y="3"
        width="58"
        height="58"
        rx="15"
        fill="none"
        stroke="url(#bdLogoGlow)"
        strokeWidth="2"
      />
      <path
        d="M32 15v21M22 28l10 10 10-10"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="19" y="44" width="26" height="6" rx="3" fill="url(#bdLogoGold)" />
    </svg>
  );
}

export function BrandHeader({ isHome, onNavigate }: BrandHeaderProps) {
  const handleHomeClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    if (!isHome) {
      onNavigate('/');
    }
  };

  const handleRouteClick = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <header className="top-glass">
      <a
        className="brand"
        href="/"
        aria-label="ByteDown home"
        onClick={handleHomeClick}
      >
        <BrandLogoMark />
        <span className="brand-name">ByteDown</span>
      </a>

      <nav className="top-nav" aria-label="Primary">
        {isHome ? (
          <>
            <a className="nav-link" href="/privacy" onClick={handleRouteClick('/privacy')}>
              Privacy
            </a>
            <a className="nav-link" href="/terms" onClick={handleRouteClick('/terms')}>
              Terms
            </a>
          </>
        ) : (
          <button
            type="button"
            className="nav-back"
            onClick={() => onNavigate('/')}
          >
            <ArrowLeft size={16} strokeWidth={2.4} aria-hidden="true" />
            <span>Home</span>
          </button>
        )}
      </nav>
    </header>
  );
}
