'use client';

import React from 'react';
import { Calendar, Hotel, Users } from 'lucide-react';
import {
  formatPhpFromCentavos,
  type PlacementTag,
  type PublicPaymentOption,
  type RatePlanDoc,
  type ResolvedPublicBookingAddon,
} from '@hms/domain';
import { formatShortDate, PLACEMENT_TAG_LABELS } from '@/lib/utils';

export function ItinerarySummaryCard({
  categoryName,
  ratePlan,
  checkIn,
  checkOut,
  nights,
  adults,
  childrenCount,
  placementPreference,
  resolvedAddons,
  roomSubtotalCentavos,
  extrasTotalCentavos,
  totalCentavos,
  dueNowCentavos,
  paymentOption,
}: {
  categoryName: string | null;
  ratePlan: RatePlanDoc | null;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  childrenCount: number;
  placementPreference: readonly PlacementTag[];
  resolvedAddons: readonly ResolvedPublicBookingAddon[];
  roomSubtotalCentavos: number;
  extrasTotalCentavos: number;
  totalCentavos: number;
  dueNowCentavos: number;
  paymentOption: PublicPaymentOption;
}) {
  const balanceAtCheckIn = Math.max(0, totalCentavos - dueNowCentavos);
  const guestCount = adults + childrenCount;

  return (
    <aside
      aria-label="Booking itinerary summary"
      className="rounded-xl border border-border-card bg-surface p-5 shadow-xs space-y-4 lg:sticky lg:top-6"
    >
      <div className="flex items-start justify-between gap-2 border-b border-border-divider pb-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#7C531E] dark:text-luxury-gold">
            Ermita Stay Summary
          </p>
          <h2 className="font-display text-base font-bold text-ink">
            Stay Summary
          </h2>
        </div>
        <span
          aria-hidden="true"
          className="flex h-8 w-8 items-center justify-center rounded-md border border-border-divider bg-surface-subtle text-brand-ink"
        >
          <Hotel className="h-4 w-4" />
        </span>
      </div>

      <div className="space-y-2 rounded-lg border border-border-divider bg-surface-subtle p-3 text-xs">
        <div className="flex items-center justify-between gap-2 text-ink">
          <span className="inline-flex items-center gap-1.5 text-ink-muted">
            <Calendar className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />
            Dates
          </span>
          <span className="font-semibold tabular-nums">
            {formatShortDate(checkIn)} to {formatShortDate(checkOut)} ({nights}n)
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 text-ink">
          <span className="inline-flex items-center gap-1.5 text-ink-muted">
            <Users className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />
            Guests
          </span>
          <span className="font-semibold tabular-nums">
            {guestCount} {guestCount === 1 ? 'guest' : 'guests'} ({adults}A
            {childrenCount > 0 ? `, ${childrenCount}C` : ''})
          </span>
        </div>
      </div>

      {categoryName ? (
        <div className="space-y-3 text-xs">
          <div className="space-y-1">
            <p className="font-semibold text-ink">{categoryName}</p>
            {ratePlan ? (
              <p className="text-ink-muted">
                {ratePlan.name} ({ratePlan.code})
              </p>
            ) : null}
          </div>

          {placementPreference.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {placementPreference.map((tag) => (
                <span
                  key={tag}
                  className="rounded border border-border-divider bg-surface-subtle px-2 py-0.5 text-[11px] font-medium text-ink"
                >
                  {PLACEMENT_TAG_LABELS[tag]}
                </span>
              ))}
            </div>
          ) : null}

          <div className="space-y-1.5 border-t border-border-divider pt-3">
            <div className="flex items-center justify-between gap-2 text-ink">
              <span>Room ({nights} {nights === 1 ? 'night' : 'nights'})</span>
              <span className="font-semibold tabular-nums">
                {formatPhpFromCentavos(roomSubtotalCentavos)}
              </span>
            </div>

            {resolvedAddons.map((addon) => (
              <div
                key={addon.category}
                className="flex items-center justify-between gap-2 text-ink-muted"
              >
                <span className="truncate">
                  {addon.label} (x{addon.quantity})
                </span>
                <span className="shrink-0 font-medium text-ink tabular-nums">
                  {formatPhpFromCentavos(addon.totalCentavos)}
                </span>
              </div>
            ))}

            {extrasTotalCentavos > 0 ? (
              <div className="flex items-center justify-between gap-2 text-ink">
                <span>Add-Ons Subtotal</span>
                <span className="font-semibold tabular-nums">
                  {formatPhpFromCentavos(extrasTotalCentavos)}
                </span>
              </div>
            ) : null}
          </div>

          <div className="space-y-1.5 border-t border-border-divider pt-3">
            <div className="flex items-center justify-between gap-2 text-sm font-bold text-ink">
              <span>Total Stay (Flat PHP)</span>
              <span className="tabular-nums">{formatPhpFromCentavos(totalCentavos)}</span>
            </div>
            <div className="flex items-center justify-between gap-2 text-brand-ink">
              <span>
                {paymentOption === 'deposit_50' ? 'Due Now (50% Deposit)' : 'Due Now (Full Stay)'}
              </span>
              <span className="font-bold tabular-nums">
                {formatPhpFromCentavos(dueNowCentavos)}
              </span>
            </div>
            {balanceAtCheckIn > 0 ? (
              <div className="flex items-center justify-between gap-2 text-ink-muted">
                <span>Due at Check-In</span>
                <span className="font-medium tabular-nums">
                  {formatPhpFromCentavos(balanceAtCheckIn)}
                </span>
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-border-strong bg-surface-subtle p-3.5 text-xs text-ink-muted">
          Select a suite and fare tier on Step 1 to preview your flat-PHP itinerary total and PayMongo deposit.
        </p>
      )}
    </aside>
  );
}
