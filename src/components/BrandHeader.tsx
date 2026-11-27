import React, { useRef } from 'react';

interface BrandHeaderProps {
  isHome: boolean;
  onNavigateHome: () => void;
}

export function Wordmark({ still = false }: { still?: boolean }) {
  const chars = [
    { ch: 'N', i: 0 },
    { ch: 'i', i: 1 },
    { ch: 'r', i: 2 },
    { ch: 'n', i: 3 },
    { ch: 'a', i: 4 },
    { ch: 'y', i: 5 },
    { ch: 'D', i: 6 },
    { ch: 'o', i: 7 },
    { ch: 'w', i: 8 },
    { ch: 'n', i: 9 },
  ];

  return (
    <>
      <span className={still ? 'wm still' : 'wm'} aria-hidden="true">
        {chars.map(({ ch, i }) =>
          ch === 'i' ? (
            <span
              key={i}
              className="ch ii"
              style={still ? undefined : ({ '--i': i } as React.CSSProperties)}
            >
              <i className="stem" />
              <i className="dot" />
            </span>
          ) : (
            <span
              key={i}
              className="ch"
              style={still ? undefined : ({ '--i': i } as React.CSSProperties)}
            >
              {ch}
            </span>
          )
        )}
      </span>
      <span className="sr">NirnayDown</span>
    </>
  );
}

export function BrandHeader({ isHome, onNavigateHome }: BrandHeaderProps) {
  const brandRef = useRef<HTMLAnchorElement>(null);

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    if (isHome) {
      const dot = brandRef.current?.querySelector('.dot') as HTMLElement | null;
      if (dot) {
        dot.classList.remove('jump');
        void dot.offsetWidth;
        dot.classList.add('jump');
      }
      return;
    }
    onNavigateHome();
  };

  return (
    <header>
      <a
        ref={brandRef}
        className="brand"
        href="/"
        aria-label="NirnayDown home"
        onClick={handleClick}
      >
        <svg viewBox="0 0 32 32" aria-hidden="true">
          <defs>
            <linearGradient id="nbg" x1="0" y1="0" x2="0.15" y2="1">
              <stop offset="0" stopColor="#60B8FF" />
              <stop offset="1" stopColor="#2E3EEA" />
            </linearGradient>
            <linearGradient id="nby" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#FFE87A" />
              <stop offset="1" stopColor="#FFB800" />
            </linearGradient>
            <linearGradient id="nbr" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#FF8FA0" />
              <stop offset="1" stopColor="#E8445F" />
            </linearGradient>
            <clipPath id="nbc">
              <rect x="9.4" y="9.2" width="13.2" height="17" rx="3.4" />
            </clipPath>
          </defs>
          <rect width="32" height="32" rx="7.4" fill="url(#nbg)" />
          <rect x="12.6" y="5.6" width="6.8" height="2.2" rx="1.1" fill="#ECF3FF" />
          <rect x="8.2" y="7.4" width="15.6" height="20.6" rx="4.6" fill="#fff" />
          <g clipPath="url(#nbc)">
            <rect className="nbf" x="9" y="9" width="14" height="17.4" fill="url(#nby)" />
          </g>
          <path
            className="nbar"
            d="M16 13.6v6.6M13.2 17.7L16 20.5l2.8-2.8"
            fill="none"
            stroke="#2C3CE2"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path className="nbck" d="M12.7 17.6l2.5 2.6 4.4-5" />
        </svg>
        <span className="lock">
          <Wordmark />
          <small className="tag">Instagram reel and post downloader</small>
        </span>
      </a>
    </header>
  );
}
