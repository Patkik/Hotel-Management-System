'use client';

import React from 'react';
import { Minus, Plus } from 'lucide-react';
import {
  formatPhpFromCentavos,
  PUBLIC_BOOKING_ADDON_CATALOG,
  type PublicBookingAddonCategory,
} from '@hms/domain';
import { cn } from '@/lib/utils';

export function BookingAddOnsStep({
  quantities,
  nights,
  guests,
  onSetQuantity,
}: {
  quantities: Partial<Record<PublicBookingAddonCategory, number>>;
  nights: number;
  guests: number;
  onSetQuantity: (category: PublicBookingAddonCategory, quantity: number) => void;
}) {
  const safeNights = Math.max(1, nights);
  const safeGuests = Math.max(1, guests);

  return (
    <div className="space-y-3">
      <div>
        <h3 className="font-display text-sm font-bold text-ink">
          Optional Stay Add-Ons (Flat PHP)
        </h3>
        <p className="text-xs text-ink-muted">
          Add breakfast, an extra bed, or late check-out directly to your folio and PayMongo checkout.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {PUBLIC_BOOKING_ADDON_CATALOG.map((spec) => {
          const qty = quantities[spec.category] ?? 0;
          const lineTotal = qty * spec.unitPriceCentavos;

          let presetQty: number | null = null;
          let presetLabel = '';
          if (spec.presetKind === 'guests_x_nights') {
            presetQty = Math.min(spec.maxQuantity, safeGuests * safeNights);
            presetLabel = `Match ${presetQty} servings`;
          } else if (spec.presetKind === 'nights' && safeNights > 1) {
            presetQty = Math.min(spec.maxQuantity, safeNights);
            presetLabel = `Match ${presetQty} nights`;
          }

          return (
            <div
              key={spec.category}
              className={cn(
                'flex flex-col justify-between gap-3 rounded-xl border p-4 shadow-xs transition-[border-color,background-color] duration-150',
                qty > 0
                  ? 'border-brand bg-brand-soft/60'
                  : 'border-border-card bg-surface',
              )}
            >
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-semibold text-ink">
                    {spec.label}
                  </span>
                  <span className="shrink-0 text-xs font-bold text-brand-ink tabular-nums">
                    {formatPhpFromCentavos(spec.unitPriceCentavos)}
                    <span className="block text-right text-[11px] font-normal text-ink-muted">
                      {spec.unitLabel}
                    </span>
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-ink-muted">
                  {spec.shortDescription}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-divider pt-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={`Decrease ${spec.label}`}
                    disabled={qty <= 0}
                    onClick={() => onSetQuantity(spec.category, Math.max(0, qty - 1))}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border-strong bg-surface-subtle text-ink shadow-xs transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                  >
                    <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <span
                    className="min-w-[2ch] text-center text-sm font-semibold text-ink tabular-nums"
                    aria-label={`${spec.label} quantity`}
                  >
                    {qty}
                  </span>
                  <button
                    type="button"
                    aria-label={`Increase ${spec.label}`}
                    disabled={qty >= spec.maxQuantity}
                    onClick={() =>
                      onSetQuantity(spec.category, Math.min(spec.maxQuantity, qty + 1))
                    }
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border-strong bg-surface-subtle text-ink shadow-xs transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover active:translate-y-px disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                {qty > 0 ? (
                  <span className="text-xs font-bold text-brand-ink tabular-nums">
                    +{formatPhpFromCentavos(lineTotal)}
                  </span>
                ) : presetQty ? (
                  <button
                    type="button"
                    onClick={() => onSetQuantity(spec.category, presetQty)}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong bg-surface-subtle px-2.5 text-xs font-semibold text-ink transition-[background-color,border-color] duration-150 hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink cursor-pointer"
                  >
                    <Plus className="h-3 w-3 text-brand-ink" aria-hidden="true" />
                    <span>{presetLabel}</span>
                  </button>
                ) : (
                  <span className="text-[11px] text-ink-muted">Optional</span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
