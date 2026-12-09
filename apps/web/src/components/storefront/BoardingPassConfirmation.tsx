'use client';

import React from 'react';
import Link from 'next/link';
import { CheckCircle2, Copy } from 'lucide-react';
import {
  formatPhpFromCentavos,
  type CreatePublicBookingCheckoutResponse,
} from '@hms/domain';
import { formatShortDate } from '@/lib/utils';
import { Button } from '@/components/ui/button';

export function BoardingPassConfirmation({
  confirmation,
  stayPortalPath,
  onCopyStayLink,
  onBookAnother,
}: {
  confirmation: CreatePublicBookingCheckoutResponse;
  stayPortalPath: string;
  onCopyStayLink: () => void;
  onBookAnother: () => void;
}) {
  const extras = confirmation.folioExtras ?? [];

  return (
    <section
      aria-label="Booking confirmation"
      className="overflow-hidden rounded-xl border border-border-card bg-surface shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border-divider bg-surface-subtle px-6 py-5">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#059669] bg-[#ECFDF5] text-[#065F46] dark:border-[#34D399] dark:bg-[#064E3B] dark:text-[#A7F3D0]">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#7C531E] dark:text-luxury-gold">
              Ermita Boarding Pass · Flat PHP Folio
            </p>
            <h2 className="font-display text-lg font-bold text-ink">
              Reservation Created: Complete PayMongo Payment
            </h2>
            <p className="text-xs text-ink-muted">
              Your room category is held. Front Desk assigns your specific room upon check-in.
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-border-card bg-surface px-4 py-2 text-right">
          <span className="block text-[11px] uppercase tracking-wide text-ink-muted">
            Confirmation Code
          </span>
          <p className="text-xl font-bold text-brand-ink tabular-nums">
            {confirmation.confirmationCode}
          </p>
        </div>
      </div>

      <div className="space-y-5 p-6">
        <div className="grid grid-cols-2 gap-3 rounded-lg border border-border-divider bg-surface-subtle p-4 text-sm sm:grid-cols-4">
          <div>
            <span className="text-xs text-ink-muted">Suite Category</span>
            <p className="mt-0.5 font-semibold text-ink">{confirmation.categoryName}</p>
          </div>
          <div>
            <span className="text-xs text-ink-muted">Stay Dates</span>
            <p className="mt-0.5 font-semibold text-ink tabular-nums">
              {formatShortDate(confirmation.checkIn)} – {formatShortDate(confirmation.checkOut)} ({confirmation.nights}n)
            </p>
          </div>
          <div>
            <span className="text-xs text-ink-muted">Total Stay</span>
            <p className="mt-0.5 font-semibold text-ink tabular-nums">
              {formatPhpFromCentavos(confirmation.totalCentavos)}
            </p>
          </div>
          <div>
            <span className="text-xs text-ink-muted">Due Now (PayMongo)</span>
            <p className="mt-0.5 font-bold text-brand-ink tabular-nums">
              {formatPhpFromCentavos(confirmation.checkoutAmountCentavos)}
            </p>
          </div>
        </div>

        {extras.length > 0 ? (
          <div className="rounded-lg border border-border-divider bg-surface-subtle p-4 text-xs space-y-2">
            <p className="font-semibold uppercase tracking-wide text-ink-muted">
              Included Stay Add-Ons
            </p>
            <ul className="space-y-1">
              {extras.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 text-ink"
                >
                  <span>
                    {item.label} ({item.quantity} × {formatPhpFromCentavos(item.unitPriceCentavos)})
                  </span>
                  <span className="font-semibold tabular-nums">
                    {formatPhpFromCentavos(item.totalCentavos)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          {confirmation.checkoutUrl.startsWith('/') ? (
            <Link
              href={confirmation.checkoutUrl}
              className="inline-flex h-11 items-center justify-center rounded-md border border-brand-hover bg-brand px-5 text-sm font-semibold text-white shadow-[inset_0_-1px_0_rgba(8,30,38,0.28),0_1px_2px_rgba(15,76,92,0.28)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:bg-brand-hover active:translate-y-px"
            >
              Proceed to PayMongo Checkout
            </Link>
          ) : (
            <a
              href={confirmation.checkoutUrl}
              className="inline-flex h-11 items-center justify-center rounded-md border border-brand-hover bg-brand px-5 text-sm font-semibold text-white shadow-[inset_0_-1px_0_rgba(8,30,38,0.28),0_1px_2px_rgba(15,76,92,0.28)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:bg-brand-hover active:translate-y-px"
            >
              Proceed to PayMongo Checkout
            </a>
          )}

          <Link
            href={stayPortalPath}
            className="inline-flex h-11 items-center justify-center rounded-md border border-border-strong bg-surface-subtle px-4 text-sm font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.08)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px"
          >
            Open Guest Stay Portal
          </Link>

          <Button variant="ghost" size="md" onClick={onCopyStayLink}>
            <Copy className="h-4 w-4" aria-hidden="true" />
            <span>Copy Stay Link</span>
          </Button>
        </div>

        <div className="border-t border-border-divider pt-3">
          <Button variant="secondary" size="sm" onClick={onBookAnother}>
            Book Another Category
          </Button>
        </div>
      </div>
    </section>
  );
}
