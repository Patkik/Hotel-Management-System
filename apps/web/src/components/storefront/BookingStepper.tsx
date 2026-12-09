'use client';

import React from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export type BookingStepNumber = 1 | 2 | 3;

const STEPS: ReadonlyArray<{
  step: BookingStepNumber;
  label: string;
  caption: string;
}> = [
  { step: 1, label: '1. Suite & Fare', caption: 'Pick category & rate plan' },
  { step: 2, label: '2. Wing & Add-Ons', caption: 'Zone preference & extras' },
  { step: 3, label: '3. Guest Details & Pay', caption: 'Contact & PayMongo' },
];

export function BookingStepper({
  currentStep,
  hasSelectedCategory,
  onSelectStep,
}: {
  currentStep: BookingStepNumber;
  hasSelectedCategory: boolean;
  onSelectStep: (step: BookingStepNumber) => void;
}) {
  return (
    <nav
      aria-label="Booking progress"
      className="rounded-xl border border-border-card bg-surface p-3 shadow-xs"
    >
      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {STEPS.map((item) => {
          const isCurrent = currentStep === item.step;
          const isCompleted = currentStep > item.step;
          const canNavigate = item.step === 1 || hasSelectedCategory;

          return (
            <li key={item.step}>
              <button
                type="button"
                disabled={!canNavigate}
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => {
                  if (canNavigate) onSelectStep(item.step);
                }}
                className={cn(
                  'flex w-full items-center gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-[background-color,border-color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:outline-offset-2 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-55',
                  isCurrent
                    ? 'border-brand bg-brand-soft text-ink shadow-[inset_0_-1px_0_rgba(15,76,92,0.18)]'
                    : isCompleted
                      ? 'border-border-strong bg-surface-subtle text-ink hover:border-brand-ink hover:bg-surface-hover cursor-pointer'
                      : 'border-border-card bg-surface text-ink-muted hover:border-border-strong cursor-pointer',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold tabular-nums',
                    isCurrent
                      ? 'border-brand-hover bg-brand text-white'
                      : isCompleted
                        ? 'border-[#059669] bg-[#ECFDF5] text-[#065F46] dark:border-[#34D399] dark:bg-[#064E3B] dark:text-[#A7F3D0]'
                        : 'border-border-strong bg-surface-subtle text-ink-muted',
                  )}
                >
                  {isCompleted ? <Check className="h-3.5 w-3.5" /> : item.step}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-xs font-semibold text-ink">
                    {item.label}
                  </span>
                  <span className="block truncate text-[11px] text-ink-muted">
                    {item.caption}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
