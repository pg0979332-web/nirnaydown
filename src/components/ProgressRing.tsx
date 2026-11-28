import { AlertCircle, Check, Download, Link2 } from 'lucide-react';

interface ProgressRingProps {
  state: 'idle' | 'loading' | 'pick' | 'done' | 'error';
  progress: number;
}

const RADIUS = 44;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function ProgressRing({ state, progress }: ProgressRingProps) {
  const clamped = Math.max(0.05, Math.min(1, progress));
  const offset =
    state === 'done'
      ? 0
      : state === 'error'
        ? CIRCUMFERENCE * 0.72
        : state === 'idle'
          ? CIRCUMFERENCE * 0.65
          : CIRCUMFERENCE * (1 - clamped);

  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);

  return (
    <div className={`ring-shell ring-${state}`} aria-hidden="true">
      <svg className="ring-svg" viewBox="0 0 108 108">
        <defs>
          <linearGradient id="bdRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#6A93FF" />
            <stop offset="55%" stopColor="#3B2FE0" />
            <stop offset="100%" stopColor="#281EB8" />
          </linearGradient>
          <linearGradient id="bdRingDone" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#2DD48C" />
            <stop offset="100%" stopColor="#0F9D68" />
          </linearGradient>
          <linearGradient id="bdRingErr" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FF6B81" />
            <stop offset="100%" stopColor="#E03150" />
          </linearGradient>
        </defs>

        <circle className="ring-track" cx="54" cy="54" r={RADIUS} />
        <circle
          className="ring-fill"
          cx="54"
          cy="54"
          r={RADIUS}
          stroke={
            state === 'done'
              ? 'url(#bdRingDone)'
              : state === 'error'
                ? 'url(#bdRingErr)'
                : 'url(#bdRingGrad)'
          }
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={offset}
        />
      </svg>

      <div className="ring-center">
        {state === 'loading' ? (
          <span className="ring-pct">{pct}%</span>
        ) : state === 'done' ? (
          <span className="ring-icon pop-in">
            <Check size={30} strokeWidth={2.75} />
          </span>
        ) : state === 'error' ? (
          <span className="ring-icon pop-in">
            <AlertCircle size={30} strokeWidth={2.4} />
          </span>
        ) : (
          <span className="ring-icon">
            {state === 'idle' ? (
              <Link2 size={26} strokeWidth={2.3} />
            ) : (
              <Download size={26} strokeWidth={2.3} />
            )}
          </span>
        )}
      </div>
    </div>
  );
}
