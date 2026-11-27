import React from 'react';

interface BrandHeaderProps {
  isHome: boolean;
  onNavigateHome: () => void;
}

export function Wordmark({ still = false }: { still?: boolean }) {
  const chars = ['B', 'y', 't', 'e', 'D', 'o', 'w', 'n'];

  return (
    <>
      <span className={still ? 'wm still' : 'wm'} aria-hidden="true">
        {chars.map((ch, i) => (
          <span
            key={i}
            className="ch"
            style={still ? undefined : ({ '--i': i } as React.CSSProperties)}
          >
            {ch}
          </span>
        ))}
      </span>
      <span className="sr">ByteDown</span>
    </>
  );
}

export function BrandLogoMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="bdLogoBg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6A93FF" />
          <stop offset="0.55" stopColor="#3B2FE0" />
          <stop offset="1" stopColor="#2219A8" />
        </linearGradient>
        <linearGradient id="bdLogoGlow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.48" />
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

export function BrandHeader({ isHome, onNavigateHome }: BrandHeaderProps) {
  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    if (!isHome) {
      onNavigateHome();
    }
  };

  return (
    <header className="glass-header">
      <a
        className="brand"
        href="/"
        aria-label="ByteDown home"
        onClick={handleClick}
      >
        <BrandLogoMark />
        <span className="lock">
          <Wordmark />
          <small className="tag">Instagram reel &amp; post downloader</small>
        </span>
      </a>
    </header>
  );
}
