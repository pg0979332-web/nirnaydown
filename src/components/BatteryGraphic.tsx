import React from 'react';

interface BatteryGraphicProps {
  /** Charge fill ratio between 0 and 1 */
  progress?: number;
}

export function BatteryGraphic({ progress }: BatteryGraphicProps) {
  const fillStyle =
    typeof progress === 'number'
      ? ({ '--k': Math.max(0.08, Math.min(1, progress)) } as React.CSSProperties)
      : undefined;

  return (
    <div className="batwrap" aria-hidden="true">
      <svg className="bat" viewBox="0 0 120 192" aria-hidden="true">
        <defs>
          <linearGradient id="bbd" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff" />
            <stop offset="1" stopColor="#DCE5FF" />
          </linearGradient>
          <linearGradient id="bys" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FFE87A" />
            <stop offset="1" stopColor="#FFB800" />
          </linearGradient>
          <linearGradient id="brd" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FF8FA0" />
            <stop offset="1" stopColor="#E8445F" />
          </linearGradient>
          <clipPath id="bcl">
            <rect x="18" y="26" width="84" height="152" rx="22" />
          </clipPath>
        </defs>
        <rect x="42" y="3" width="36" height="13" rx="6.5" fill="#E4EBFF" />
        <rect x="6" y="12" width="108" height="176" rx="32" fill="url(#bbd)" />
        <g clipPath="url(#bcl)">
          <rect
            className="bfill"
            x="18"
            y="26"
            width="84"
            height="152"
            fill="url(#bys)"
            style={fillStyle}
          />
          <rect x="24" y="32" width="9" height="140" rx="4.5" fill="#fff" opacity=".35" />
        </g>
        <path className="barrow" d="M60 68v44M42 96l18 19 18-19" />
        <path className="bcheck" d="M41 98l14 15 26-30" />
        <path className="bx" d="M45 82l30 30M75 82L45 112" />
      </svg>
    </div>
  );
}
