'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRevealOnce } from './useLandingMotion';

interface CountUpValueProps {
  target: number;
  prefix?: string;
  suffix?: string;
  formatComma?: boolean;
  active: boolean;
  reducedMotion: boolean;
}

function CountUpValue({
  target,
  prefix = '',
  suffix = '',
  formatComma = false,
  active,
  reducedMotion,
}: CountUpValueProps) {
  const [displayValue, setDisplayValue] = useState<number>(target);

  useEffect(() => {
    if (reducedMotion || !active || typeof window === 'undefined') {
      setDisplayValue(target);
      return;
    }

    let rafId = 0;
    const durationMs = 680;
    const start = performance.now();

    const tick = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 4);
      setDisplayValue(Math.round(target * eased));
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setDisplayValue(target);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [active, reducedMotion, target]);

  const formatted = formatComma
    ? displayValue.toLocaleString('en-PH')
    : String(displayValue);

  return (
    <span className="tabular-nums">
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

export interface BoutiqueMetricsStripProps {
  totalAccommodations: number;
  categoryCount: number;
  startingRatePhp: number;
  reducedMotion: boolean;
}

export function BoutiqueMetricsStrip({
  totalAccommodations,
  categoryCount,
  startingRatePhp,
  reducedMotion,
}: BoutiqueMetricsStripProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const visible = useRevealOnce(sectionRef, reducedMotion, false);

  return (
    <section
      ref={sectionRef}
      aria-label="Casa Mabini boutique highlights"
      className="border-b border-border-divider bg-surface"
    >
      <div className="mx-auto grid max-w-7xl grid-cols-2 divide-y divide-border-divider px-4 py-8 sm:grid-cols-4 sm:divide-x sm:divide-y-0 sm:px-6 lg:px-10">
        <div className="py-3 pr-4 sm:py-1 sm:pr-6">
          <p className="font-display text-2xl font-bold text-ink sm:text-3xl">
            <CountUpValue
              target={totalAccommodations}
              active={visible}
              reducedMotion={reducedMotion}
            />
          </p>
          <p className="mt-1 text-xs font-medium text-ink-muted">Rooms in Ermita</p>
        </div>

        <div className="py-3 pl-4 sm:px-6 sm:py-1">
          <p className="font-display text-2xl font-bold text-ink sm:text-3xl">
            <CountUpValue
              target={categoryCount}
              active={visible}
              reducedMotion={reducedMotion}
            />
          </p>
          <p className="mt-1 text-xs font-medium text-ink-muted">Room Categories</p>
        </div>

        <div className="py-3 pr-4 sm:px-6 sm:py-1">
          <p className="font-display text-2xl font-bold text-brand-ink sm:text-3xl">
            <CountUpValue
              target={startingRatePhp}
              prefix="₱"
              formatComma
              active={visible}
              reducedMotion={reducedMotion}
            />
          </p>
          <p className="mt-1 text-xs font-medium text-ink-muted">Starting Nightly Rate</p>
        </div>

        <div className="py-3 pl-4 sm:py-1 sm:pl-6">
          <p className="font-display text-2xl font-bold text-ink sm:text-3xl">
            <CountUpValue
              target={100}
              suffix="%"
              active={visible}
              reducedMotion={reducedMotion}
            />
          </p>
          <p className="mt-1 text-xs font-medium text-ink-muted">Flat PHP Folios</p>
        </div>
      </div>
    </section>
  );
}
