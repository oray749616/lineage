import { TICK_MS } from '@lineage/engine';
import { forwardRef, useCallback, useImperativeHandle, useLayoutEffect, useRef } from 'react';

const fills = {
  hp: 'bg-danger',
  mp: 'bg-accent',
  xp: 'bg-success',
  neutral: 'bg-muted',
  primary: 'bg-accent',
  amber: 'bg-warning',
} as const;

const heights = { sm: 'h-1', md: 'h-1.5', lg: 'h-2.5' } as const;
export interface SmoothProgressBarHandle {
  setProgress(fraction: number): void;
}
export interface SmoothProgressBarProps {
  label: string;
  value: number;
  variant?: keyof typeof fills;
  size?: keyof typeof heights;
  animated?: boolean;
  cycleTick?: number | null;
  className?: string;
}

/** Only transform changes on the fill. The imperative path never schedules a React render. */
export const SmoothProgressBar = forwardRef<SmoothProgressBarHandle, SmoothProgressBarProps>(
  function SmoothProgressBar(
    { label, value, variant = 'primary', size = 'md', animated = true, cycleTick, className = '' },
    ref,
  ) {
    const rail = useRef<HTMLDivElement>(null);
    const fill = useRef<HTMLDivElement>(null);
    const previous = useRef<{ fraction: number; cycleTick?: number | null } | null>(null);
    const beatAnimation = useRef<Animation | null>(null);
    const setProgress = useCallback(
      (value: number) => {
        if (!fill.current || !rail.current) return;
        const next = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
        const last = previous.current;
        if (next === last?.fraction && cycleTick === last.cycleTick) return;
        const newCycle = cycleTick !== last?.cycleTick;
        const snap = !last || cycleTick !== undefined || newCycle ||
          (last.fraction - next > 0.15 && variant !== 'hp' && variant !== 'mp');
        beatAnimation.current?.cancel();
        fill.current.style.transitionProperty = snap ? 'none' : '';
        fill.current.style.transform = `scaleX(${next})`;
        if (last?.cycleTick != null && cycleTick != null && animated &&
            !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          const frames: Keyframe[] = [{ transform: `scaleX(${last.fraction})`, offset: 0 }];
          if (newCycle) {
            // Finish the confirmed action, then show the time carried into the next one.
            const distance = 1 - last.fraction + next;
            const boundary = distance > 0 ? (1 - last.fraction) / distance : 0;
            frames.push({ transform: 'scaleX(1)', offset: boundary }, { transform: 'scaleX(0)', offset: boundary });
          }
          frames.push({ transform: `scaleX(${next})`, offset: 1 });
          beatAnimation.current = fill.current.animate(frames, TICK_MS);
        }
        rail.current.setAttribute('aria-valuenow', String(Math.round(next * 100)));
        previous.current = { fraction: next, cycleTick };
      },
      [animated, cycleTick, variant],
    );

    useImperativeHandle(ref, () => ({ setProgress }), [setProgress]);
    useLayoutEffect(() => {
      setProgress(value);
    }, [value, setProgress]);

    return (
      <div
        ref={rail}
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        className={`${heights[size]} overflow-hidden rounded-full bg-default ${className}`}
      >
        <div
          ref={fill}
          className={`h-full origin-left ${animated ? 'transition-transform duration-100 ease-linear motion-reduce:transition-none' : 'transition-none'} ${fills[variant]}`}
        />
      </div>
    );
  },
);
