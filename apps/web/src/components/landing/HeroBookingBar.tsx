'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  ChevronDown,
  Minus,
  Plus,
  Users,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { StayDateRangePicker } from './StayDateRangePicker';

export interface HeroBookingBarProps {
  todayManila: string;
  stayCheckIn: string;
  stayCheckOut: string;
  stayAdults: number;
  stayChildren: number;
  stayQueryString: string;
  onDatesConfirm: (nextCheckIn: string, nextCheckOut: string) => void;
  onAdultsChange: (nextAdults: number) => void;
  onChildrenChange: (nextChildren: number) => void;
}

function formatGuestSummary(adults: number, children: number): string {
  const adultLabel = `${adults} ${adults === 1 ? 'Adult' : 'Adults'}`;
  if (children <= 0) return adultLabel;
  return `${adultLabel}, ${children} ${children === 1 ? 'Child' : 'Children'}`;
}

export function HeroBookingBar({
  todayManila,
  stayCheckIn,
  stayCheckOut,
  stayAdults,
  stayChildren,
  stayQueryString,
  onDatesConfirm,
  onAdultsChange,
  onChildrenChange,
}: HeroBookingBarProps) {
  const [guestsOpen, setGuestsOpen] = useState(false);
  const guestSummary = formatGuestSummary(stayAdults, stayChildren);

  return (
    <div
      role="search"
      aria-label="Stay availability search"
      className="landing-fade-up relative z-30 w-full lg:w-[min(760px,calc(100%+185px))] xl:w-[min(810px,calc(100%+215px))]"
      style={{ animationDelay: '220ms' }}
    >
      <div className="overflow-hidden rounded-xl border border-border-card bg-surface shadow-[0_22px_48px_-18px_rgba(15,35,42,0.24),0_4px_14px_-4px_rgba(15,35,42,0.08)] dark:shadow-[0_22px_48px_-16px_rgba(0,0,0,0.62)]">
        <div className="grid grid-cols-1 divide-y divide-border-divider sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-[1.06fr_2fr_auto] lg:divide-x">
          {/* Segment 1: Guests Popover */}
          <div className="flex flex-col justify-center px-4 py-3.5 transition-colors duration-150 focus-within:bg-surface-subtle/70 sm:col-span-2 sm:border-b sm:border-border-divider lg:col-span-1 lg:border-b-0">
            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-ink-muted">
              <Users className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />
              <span>Guests</span>
            </span>

            <Popover open={guestsOpen} onOpenChange={setGuestsOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={`Guests: ${guestSummary}`}
                  className="mt-1.5 flex min-h-[40px] w-full items-center justify-between gap-2 rounded-md border border-border-strong bg-surface px-3 py-1.5 text-left text-sm font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.10)] transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover active:translate-y-px cursor-pointer"
                >
                  <span className="min-w-0 truncate tabular-nums">{guestSummary}</span>
                  <ChevronDown
                    className={cn(
                      'h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 ease-[var(--ease-out-quart)]',
                      guestsOpen && 'rotate-180 text-brand-ink',
                    )}
                    aria-hidden="true"
                  />
                </button>
              </PopoverTrigger>

              <PopoverContent
                align="start"
                sideOffset={10}
                className="popover-reveal w-72 border-border-card bg-surface p-4 shadow-xl"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-ink">Adults</p>
                      <p className="text-xs text-ink-muted">Ages 13 and above</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Decrease adults"
                        disabled={stayAdults <= 1}
                        onClick={() => onAdultsChange(Math.max(1, stayAdults - 1))}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border-strong bg-surface-subtle text-ink transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                      >
                        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <span className="w-6 text-center text-sm font-bold text-ink tabular-nums">
                        {stayAdults}
                      </span>
                      <button
                        type="button"
                        aria-label="Increase adults"
                        disabled={stayAdults >= 10}
                        onClick={() => onAdultsChange(Math.min(10, stayAdults + 1))}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border-strong bg-surface-subtle text-ink transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="border-t border-border-divider pt-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-ink">Children</p>
                        <p className="text-xs text-ink-muted">Ages 0 to 12</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          aria-label="Decrease children"
                          disabled={stayChildren <= 0}
                          onClick={() => onChildrenChange(Math.max(0, stayChildren - 1))}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border-strong bg-surface-subtle text-ink transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                        >
                          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <span className="w-6 text-center text-sm font-bold text-ink tabular-nums">
                          {stayChildren}
                        </span>
                        <button
                          type="button"
                          aria-label="Increase children"
                          disabled={stayChildren >= 10}
                          onClick={() => onChildrenChange(Math.min(10, stayChildren + 1))}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border-strong bg-surface-subtle text-ink transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex justify-end border-t border-border-divider pt-3">
                    <button
                      type="button"
                      onClick={() => setGuestsOpen(false)}
                      className="inline-flex h-9 items-center justify-center rounded-md border border-brand-hover bg-brand px-4 text-xs font-semibold text-white transition-colors duration-150 hover:bg-brand-hover active:translate-y-px cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          </div>

          {/* Segments 2 & 3: Interactive Two-Click + Confirm Date Range Picker */}
          <StayDateRangePicker
            todayManila={todayManila}
            checkIn={stayCheckIn}
            checkOut={stayCheckOut}
            onConfirm={onDatesConfirm}
          />

          {/* Segment 4: Bold Accent Search CTA */}
          <div className="flex items-stretch p-3 sm:col-span-2 sm:p-3.5 lg:col-span-1 lg:p-0">
            <Link
              href={`/book?${stayQueryString}`}
              aria-label="Search Available Suites"
              className="light-sweep group inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg border border-brand-hover bg-brand px-7 text-sm font-semibold tracking-wide text-white shadow-[inset_0_-1px_0_rgba(8,30,38,0.28)] transition-[background-color,border-color,transform] duration-150 hover:bg-brand-hover active:translate-y-px lg:min-w-[148px] lg:rounded-none lg:border-0 lg:border-l lg:border-brand-hover"
            >
              <span>Search</span>
              <ArrowRight
                className="h-4 w-4 transition-transform duration-200 ease-[var(--ease-out-quart)] motion-safe:group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
