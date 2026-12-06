/**
 * Live VU meter / waveform for microphone capture.
 *
 * Users cannot tell whether the mic is actually capturing until text appears.
 * This renders the real RMS level coming from VoiceCaptureSession (0-100) as a
 * short scrolling waveform, so "silence" is immediately visible as flat bars.
 */

import React, { useEffect, useRef, useState } from 'react';

interface Props {
  level: number;
  active: boolean;
  bars?: number;
  className?: string;
  /** Show a red tint when the input stays silent while active. */
  warnOnSilence?: boolean;
}

export const AudioLevelMeter: React.FC<Props> = ({
  level,
  active,
  bars = 18,
  className = '',
  warnOnSilence = true
}) => {
  const [history, setHistory] = useState<number[]>(() => new Array(bars).fill(0));
  const [silentMs, setSilentMs] = useState(0);
  const lastTickRef = useRef(Date.now());

  useEffect(() => {
    setHistory(prev => {
      const next = prev.length === bars ? prev.slice(1) : new Array(Math.max(0, bars - prev.length)).fill(0);
      next.push(active ? Math.round(Math.max(0, Math.min(100, level))) : 0);
      return next;
    });
  }, [level, active, bars]);

  useEffect(() => {
    if (!active) {
      setSilentMs(0);
      return;
    }
    const timer = setInterval(() => {
      const now = Date.now();
      const delta = now - lastTickRef.current;
      lastTickRef.current = now;
      setSilentMs(prev => (level < 4 ? prev + delta : 0));
    }, 250);
    return () => clearInterval(timer);
  }, [active, level]);

  const isSilent = warnOnSilence && active && silentMs > 1800;

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <div
        className="flex items-end gap-[2px] h-7 w-[104px]"
        role="meter"
        aria-label="Poziom mikrofonu"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(level)}
      >
        {history.map((value, index) => {
          const height = Math.max(6, Math.min(100, value));
          return (
            <span
              key={index}
              className={`flex-1 rounded-sm transition-[height] duration-75 ${
                active
                  ? isSilent
                    ? 'bg-rose-400/70'
                    : value > 55
                    ? 'bg-emerald-500'
                    : 'bg-emerald-400'
                  : 'bg-slate-300 dark:bg-slate-700'
              }`}
              style={{ height: `${height}%` }}
            />
          );
        })}
      </div>
      <span
        className={`text-[10px] font-semibold tabular-nums ${
          isSilent ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'
        }`}
      >
        {!active
          ? 'mikrofon wył.'
          : isSilent
          ? 'brak sygnału'
          : `${Math.round(level)}%`}
      </span>
    </div>
  );
};

export default AudioLevelMeter;
