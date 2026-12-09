'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { addDays, MAX_STAY_NIGHTS } from '@hms/domain';
import { cn } from '@/lib/utils';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@/components/ui/popover';
import {
  addMonths,
  buildMonthCells,
  compareYearMonth,
  diffNightsSafe,
  formatFullAccessibleDate,
  formatMonthTitle,
  formatShortStayDate,
  getYearMonth,
  isCandidateWithinMaxStay,
  WEEKDAY_LABELS,
  type YearMonth,
} from './calendarMath';

export interface StayDateRangePickerProps {
  todayManila: string;
  checkIn: string;
  checkOut: string;
  onConfirm: (nextCheckIn: string, nextCheckOut: string) => void;
}

type PickPhase = 'pick_start' | 'pick_end' | 'ready';

export function StayDateRangePicker({
  todayManila,
  checkIn,
  checkOut,
  onConfirm,
}: StayDateRangePickerProps) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<PickPhase>('pick_start');
  const [draftStart, setDraftStart] = useState<string | null>(checkIn);
  const [draftEnd, setDraftEnd] = useState<string | null>(checkOut);
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  const [monthDir, setMonthDir] = useState<'next' | 'prev'>('next');

  const minMonth = useMemo(() => getYearMonth(todayManila), [todayManila]);
  const [viewMonth, setViewMonth] = useState<YearMonth>(() => {
    try {
      const target = getYearMonth(checkIn);
      return compareYearMonth(target, minMonth) < 0 ? minMonth : target;
    } catch {
      return minMonth;
    }
  });

  const popoverBodyRef = useRef<HTMLDivElement | null>(null);

  const openPicker = (intent: 'start' | 'end') => {
    setDraftStart(checkIn);
    setDraftEnd(checkOut);
    setHoveredDate(null);
    setPhase(intent === 'start' ? 'pick_start' : 'pick_end');
    try {
      const anchorKey = intent === 'end' && checkOut ? checkOut : checkIn;
      const target = getYearMonth(anchorKey);
      setViewMonth(compareYearMonth(target, minMonth) < 0 ? minMonth : target);
    } catch {
      setViewMonth(minMonth);
    }
    setOpen(true);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setHoveredDate(null);
    }
    setOpen(nextOpen);
  };

  const handleDayClick = (dateKey: string) => {
    if (dateKey < todayManila) return;

    if (phase === 'pick_start' || !draftStart || (draftStart && draftEnd && phase === 'ready')) {
      setDraftStart(dateKey);
      setDraftEnd(null);
      setHoveredDate(null);
      setPhase('pick_end');
      return;
    }

    // phase === 'pick_end'
    if (dateKey <= draftStart) {
      // Restart check-in on the earlier or identical clicked date
      setDraftStart(dateKey);
      setDraftEnd(null);
      setHoveredDate(null);
      setPhase('pick_end');
      return;
    }

    if (!isCandidateWithinMaxStay(draftStart, dateKey)) {
      return;
    }

    setDraftEnd(dateKey);
    setHoveredDate(null);
    setPhase('ready');
  };

  const handleConfirm = () => {
    if (!draftStart || !draftEnd || draftEnd <= draftStart) return;
    onConfirm(draftStart, draftEnd);
    setOpen(false);
    setHoveredDate(null);
  };

  const handleCancel = () => {
    setOpen(false);
    setHoveredDate(null);
  };

  const handlePrevMonth = () => {
    if (compareYearMonth(viewMonth, minMonth) <= 0) return;
    setMonthDir('prev');
    setViewMonth((prev) => addMonths(prev, -1));
  };

  const handleNextMonth = () => {
    setMonthDir('next');
    setViewMonth((prev) => addMonths(prev, 1));
  };

  const handleDayKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, dateKey: string) => {
    let delta = 0;
    if (e.key === 'ArrowRight') delta = 1;
    else if (e.key === 'ArrowLeft') delta = -1;
    else if (e.key === 'ArrowDown') delta = 7;
    else if (e.key === 'ArrowUp') delta = -7;
    else return;

    e.preventDefault();
    const targetKey = addDays(dateKey, delta);
    if (targetKey < todayManila) return;

    const targetYm = getYearMonth(targetKey);
    const secondYm = addMonths(viewMonth, 1);
    if (compareYearMonth(targetYm, viewMonth) < 0) {
      setMonthDir('prev');
      setViewMonth(compareYearMonth(targetYm, minMonth) < 0 ? minMonth : targetYm);
    } else if (compareYearMonth(targetYm, secondYm) > 0) {
      setMonthDir('next');
      setViewMonth(addMonths(targetYm, -1));
    }

    window.requestAnimationFrame(() => {
      const nextBtn = popoverBodyRef.current?.querySelector<HTMLButtonElement>(
        `[data-testid="calendar-day-${targetKey}"]`,
      );
      nextBtn?.focus();
    });
  };

  const committedNights = diffNightsSafe(checkIn, checkOut);
  const draftNights = diffNightsSafe(draftStart, draftEnd);
  const previewEnd =
    phase === 'pick_end' &&
    draftStart &&
    !draftEnd &&
    hoveredDate &&
    hoveredDate > draftStart &&
    isCandidateWithinMaxStay(draftStart, hoveredDate)
      ? hoveredDate
      : null;
  const previewNights = diffNightsSafe(draftStart, previewEnd);

  const displayNightsInHeader = draftNights ?? previewNights;
  const canConfirm = Boolean(draftStart && draftEnd && draftNights && draftNights > 0);
  const canGoPrevMonth = compareYearMonth(viewMonth, minMonth) > 0;

  const monthsToRender = useMemo(
    () => [viewMonth, addMonths(viewMonth, 1)],
    [viewMonth],
  );

  const stepInstruction = !draftStart
    ? 'Step 1 of 2: Select check-in date'
    : !draftEnd
      ? 'Step 2 of 2: Select check-out date'
      : `${draftNights} ${draftNights === 1 ? 'night' : 'nights'} selected · Confirm dates to apply`;

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverAnchor asChild>
        <div className="grid grid-cols-1 divide-y divide-border-divider sm:col-span-2 sm:grid-cols-2 sm:divide-x sm:divide-y-0 sm:border-b sm:border-border-divider lg:col-span-1 lg:border-b-0">
          {/* Segment 2: Check In Trigger */}
          <div className="flex flex-col justify-center px-4 py-3.5 transition-colors duration-150 focus-within:bg-surface-subtle/70">
            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-ink-muted">
              <Calendar className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />
              <span>Check In</span>
            </span>
            <button
              id="landing-check-in"
              type="button"
              onClick={() => openPicker('start')}
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-label={`Check In: ${formatShortStayDate(checkIn)}`}
              className={cn(
                'mt-1.5 flex h-10 w-full min-w-0 items-center justify-between gap-2 rounded-md border bg-surface px-3 text-left text-sm font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.10)] transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover active:translate-y-px cursor-pointer',
                open && phase === 'pick_start'
                  ? 'border-brand-ink ring-1 ring-brand-ink/40'
                  : 'border-border-strong',
              )}
            >
              <span className="truncate tabular-nums">{formatShortStayDate(checkIn)}</span>
              <Calendar className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
            </button>
          </div>

          {/* Segment 3: Check Out Trigger + Live Night Pill */}
          <div className="flex flex-col justify-center px-4 py-3.5 transition-colors duration-150 focus-within:bg-surface-subtle/70">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-ink-muted">
                <Calendar className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />
                <span>Check Out</span>
              </span>
              {committedNights ? (
                <span className="rounded border border-border-divider bg-surface-subtle px-1.5 py-0.5 text-[11px] font-semibold text-brand-ink tabular-nums">
                  {committedNights} {committedNights === 1 ? 'night' : 'nights'}
                </span>
              ) : null}
            </div>
            <button
              id="landing-check-out"
              type="button"
              onClick={() => openPicker('end')}
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-label={`Check Out: ${formatShortStayDate(checkOut)}`}
              className={cn(
                'mt-1.5 flex h-10 w-full min-w-0 items-center justify-between gap-2 rounded-md border bg-surface px-3 text-left text-sm font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.10)] transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover active:translate-y-px cursor-pointer',
                open && phase === 'pick_end'
                  ? 'border-brand-ink ring-1 ring-brand-ink/40'
                  : 'border-border-strong',
              )}
            >
              <span className="truncate tabular-nums">{formatShortStayDate(checkOut)}</span>
              <Calendar className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
            </button>
          </div>
        </div>
      </PopoverAnchor>

      <PopoverContent
        role="dialog"
        aria-label="Select stay dates"
        align="center"
        side="bottom"
        sideOffset={8}
        collisionPadding={12}
        sticky="always"
        className="popover-reveal max-h-[min(calc(var(--radix-popover-content-available-height)-8px),540px)] w-[min(calc(100vw-1.5rem),630px)] overflow-y-auto rounded-2xl border border-border-card bg-surface p-0 text-ink shadow-[0_24px_60px_-18px_rgba(15,35,42,0.34)] dark:shadow-[0_28px_64px_-16px_rgba(0,0,0,0.72)]"
      >
        <div ref={popoverBodyRef} className="flex flex-col">
          {/* Compact Interactive Range Header: Inline Check-in / Check-out Pills + Live Step Cue */}
          <div className="border-b border-border-divider bg-surface-subtle/60 px-4 py-2 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPhase('pick_start')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-[background-color,border-color] duration-150 cursor-pointer',
                    phase === 'pick_start'
                      ? 'border-brand-ink bg-surface font-bold text-ink shadow-xs'
                      : 'border-border-divider bg-surface/80 text-ink-muted hover:border-border-strong hover:text-ink',
                  )}
                >
                  <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-muted">
                    In
                  </span>
                  <span className="font-bold text-ink tabular-nums">
                    {draftStart ? formatShortStayDate(draftStart) : 'Select'}
                  </span>
                </button>

                <span className="text-xs text-ink-muted" aria-hidden="true">
                  →
                </span>

                <button
                  type="button"
                  onClick={() => {
                    if (draftStart) setPhase('pick_end');
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-[background-color,border-color] duration-150 cursor-pointer',
                    phase === 'pick_end'
                      ? 'border-brand-ink bg-surface font-bold text-ink shadow-xs'
                      : 'border-border-divider bg-surface/80 text-ink-muted hover:border-border-strong hover:text-ink',
                  )}
                >
                  <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-ink-muted">
                    Out
                  </span>
                  <span
                    className={cn(
                      'font-bold tabular-nums',
                      draftEnd || previewEnd ? 'text-ink' : 'text-ink-muted',
                    )}
                  >
                    {draftEnd
                      ? formatShortStayDate(draftEnd)
                      : previewEnd
                        ? formatShortStayDate(previewEnd)
                        : 'Pick departure'}
                  </span>
                </button>

                {displayNightsInHeader ? (
                  <span className="rounded-md border border-border-card bg-surface px-2 py-1 text-[11px] font-bold text-brand-ink tabular-nums">
                    {displayNightsInHeader}{' '}
                    {displayNightsInHeader === 1 ? 'night' : 'nights'}
                  </span>
                ) : null}
              </div>

              <p className="text-xs font-semibold text-brand-ink" aria-live="polite">
                {stepInstruction}
              </p>
            </div>
          </div>

          {/* Calendar Months Grid with Integrated Prev / Next Navigation */}
          <div className="relative px-4 py-2.5 sm:px-5">
            <button
              type="button"
              onClick={handlePrevMonth}
              disabled={!canGoPrevMonth}
              aria-label="Previous month"
              className="absolute left-4 top-2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border border-border-strong bg-surface text-ink transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 sm:left-5 cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={handleNextMonth}
              aria-label="Next month"
              className="absolute right-4 top-2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border border-border-strong bg-surface text-ink transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover active:scale-95 sm:right-5 cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>

            <div
              key={`${viewMonth.year}-${viewMonth.month}`}
              className={cn(
                'grid grid-cols-1 gap-5 md:grid-cols-2',
                monthDir === 'next' ? 'discover-slide-next' : 'discover-slide-prev',
              )}
            >
              {monthsToRender.map((ym, monthIdx) => {
                const cells = buildMonthCells(ym);
                const monthTitle = formatMonthTitle(ym);
                return (
                  <div
                    key={`${ym.year}-${ym.month}`}
                    className={cn(monthIdx === 1 && 'hidden md:block')}
                  >
                    <h3 className="font-display mb-1.5 flex h-7 items-center justify-center text-sm font-bold text-ink">
                      {monthTitle}
                    </h3>

                    <div className="mb-0.5 grid grid-cols-7 text-center">
                      {WEEKDAY_LABELS.map((wd) => (
                        <span
                          key={wd.short}
                          title={wd.full}
                          className="py-0.5 text-[11px] font-bold uppercase tracking-wider text-ink-muted"
                        >
                          {wd.short}
                        </span>
                      ))}
                    </div>

                    <div
                      role="group"
                      aria-label={monthTitle}
                      className="grid grid-cols-7 gap-y-0.5"
                    >
                      {cells.map((dateKey, cellIdx) => {
                        if (!dateKey) {
                          return <span key={`blank-${cellIdx}`} aria-hidden="true" />;
                        }

                        const dayNum = Number(dateKey.slice(8, 10));
                        const isPast = dateKey < todayManila;
                        const exceedsMaxStay =
                          phase === 'pick_end' &&
                          Boolean(draftStart) &&
                          !draftEnd &&
                          dateKey > draftStart! &&
                          !isCandidateWithinMaxStay(draftStart!, dateKey);
                        const isDisabled = isPast || exceedsMaxStay;

                        const isToday = dateKey === todayManila;
                        const isStart = Boolean(draftStart && dateKey === draftStart);
                        const isEnd = Boolean(draftEnd && dateKey === draftEnd);
                        const isInConfirmedRange = Boolean(
                          draftStart && draftEnd && dateKey > draftStart && dateKey < draftEnd,
                        );
                        const isPreviewEnd = Boolean(previewEnd && dateKey === previewEnd);
                        const isInPreviewRange = Boolean(
                          draftStart && previewEnd && dateKey > draftStart && dateKey < previewEnd,
                        );

                        const rangeState = isStart
                          ? 'start'
                          : isEnd
                            ? 'end'
                            : isInConfirmedRange
                              ? 'in-range'
                              : isPreviewEnd || isInPreviewRange
                                ? 'preview'
                                : 'none';

                        const roleDescription = isStart
                          ? ', Check-in date'
                          : isEnd
                            ? ', Check-out date'
                            : isInConfirmedRange
                              ? ', Selected stay night'
                              : '';

                        return (
                          <button
                            key={dateKey}
                            type="button"
                            disabled={isDisabled}
                            data-testid={`calendar-day-${dateKey}`}
                            data-range-state={rangeState}
                            aria-label={`${formatFullAccessibleDate(dateKey)}${roleDescription}`}
                            aria-pressed={isStart || isEnd}
                            onClick={() => handleDayClick(dateKey)}
                            onMouseEnter={() => {
                              if (!isDisabled) setHoveredDate(dateKey);
                            }}
                            onMouseLeave={() => setHoveredDate(null)}
                            onFocus={() => {
                              if (!isDisabled) setHoveredDate(dateKey);
                            }}
                            onKeyDown={(e) => handleDayKeyDown(e, dateKey)}
                            className={cn(
                              'relative flex h-[34px] w-full flex-col items-center justify-center text-sm tabular-nums transition-[background-color,color,border-color,transform] duration-150 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:outline-offset-1',
                              isDisabled
                                ? 'cursor-not-allowed text-ink-muted/40'
                                : 'cursor-pointer active:scale-95',
                              isStart && (draftEnd || previewEnd)
                                ? 'rounded-l-lg bg-brand font-bold text-white shadow-xs'
                                : isStart
                                  ? 'rounded-lg bg-brand font-bold text-white shadow-xs'
                                  : isEnd
                                    ? 'rounded-r-lg bg-brand font-bold text-white shadow-xs'
                                    : isInConfirmedRange
                                      ? 'rounded-none bg-brand-soft font-semibold text-brand-ink hover:bg-surface-hover'
                                      : isPreviewEnd
                                        ? 'rounded-r-lg border border-brand-ink bg-brand-soft font-bold text-brand-ink'
                                        : isInPreviewRange
                                          ? 'rounded-none bg-brand-soft/75 font-medium text-ink'
                                          : !isDisabled
                                            ? 'rounded-lg font-medium text-ink hover:bg-surface-hover hover:text-brand-ink'
                                            : '',
                            )}
                          >
                            <span>{dayNum}</span>
                            {isToday ? (
                              <span
                                aria-hidden="true"
                                className={cn(
                                  'mt-0.5 h-1 w-1 rounded-full',
                                  isStart || isEnd ? 'bg-white' : 'bg-luxury-gold',
                                )}
                              />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Popover Footer: Range Hint + Cancel / Confirm Dates */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-border-divider bg-surface-subtle/50 px-4 py-2 sm:justify-between sm:px-5">
            <p className="hidden text-xs text-ink-muted sm:block">
              {canConfirm
                ? `Max ${MAX_STAY_NIGHTS} nights online · Flat PHP rates`
                : 'Click a check-out date after check-in to confirm'}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex h-9 items-center justify-center rounded-md border border-border-strong bg-surface px-3.5 text-xs font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.12)] transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover active:translate-y-px cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canConfirm}
                onClick={handleConfirm}
                className="light-sweep inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-brand-hover bg-brand px-4 text-xs font-semibold text-white shadow-[inset_0_-1px_0_rgba(8,30,38,0.28)] transition-[background-color,border-color,transform] duration-150 hover:bg-brand-hover active:translate-y-px disabled:cursor-not-allowed disabled:border-border-card disabled:bg-surface-subtle disabled:text-ink-muted disabled:opacity-70 disabled:shadow-none cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Confirm Dates</span>
              </button>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
