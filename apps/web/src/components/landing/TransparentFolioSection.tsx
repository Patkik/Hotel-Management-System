'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, RotateCcw } from 'lucide-react';
import { DEFAULT_PROPERTY_RECEIPT_HEADER } from '@hms/domain';
import { useRevealOnce } from './useLandingMotion';

export interface TransparentFolioSectionProps {
  stayQueryString: string;
  reducedMotion: boolean;
}

export function TransparentFolioSection({
  stayQueryString,
  reducedMotion,
}: TransparentFolioSectionProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const receiptVisible = useRevealOnce(sectionRef, reducedMotion, true);
  const [stampReplayKey, setStampReplayKey] = useState(0);

  return (
    <section
      id="transparency"
      ref={sectionRef}
      aria-label="Transparent Flat-PHP Folio"
      className="border-t border-border-divider bg-surface py-16 lg:py-20"
    >
      <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 px-4 sm:px-6 lg:grid-cols-12 lg:px-10">
        <div className="space-y-5 lg:col-span-6">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#7C531E] dark:text-luxury-gold">
            Philippine Official Receipt Standard
          </p>
          <h2 className="font-display text-[clamp(1.6rem,1.2rem+1.2vw,2.2rem)] font-bold tracking-tight text-ink text-balance">
            Transparent Flat-PHP Folio
          </h2>
          <p className="max-w-[58ch] text-sm leading-relaxed text-ink-muted">
            Every PayMongo deposit, balance payment, and counter settlement issues a Philippine
            official receipt formatted for A4 folio or 80mm thermal POS printing.
          </p>

          <ul className="space-y-2.5 text-sm text-ink">
            <li className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />
              <span>Property header &amp; TIN ({DEFAULT_PROPERTY_RECEIPT_HEADER.tin})</span>
            </li>
            <li className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />
              <span>PayMongo QR Ph, GCash, Maya &amp; Card settlement reference</span>
            </li>
            <li className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />
              <span>Flat PHP rates stored in integer centavos with no added surcharges</span>
            </li>
          </ul>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => setStampReplayKey((k) => k + 1)}
              className="group inline-flex h-10 items-center justify-center gap-2 rounded-md border border-border-strong bg-surface-subtle px-4 text-xs font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.06)] transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px cursor-pointer"
            >
              <RotateCcw
                className="h-3.5 w-3.5 transition-transform duration-300 ease-[var(--ease-out-quart)] motion-safe:group-hover:-rotate-45"
                aria-hidden="true"
              />
              <span>Replay Stamp</span>
            </button>
            <Link
              href={`/book?${stayQueryString}`}
              className="light-sweep group inline-flex h-10 items-center justify-center gap-1.5 rounded-md border border-brand-hover bg-brand px-5 text-xs font-semibold text-white shadow-[inset_0_-1px_0_rgba(8,30,38,0.28),0_1px_2px_rgba(15,76,92,0.22)] transition-[background-color,border-color,transform] duration-150 hover:bg-brand-hover active:translate-y-px"
            >
              <span>Reserve &amp; View Folio</span>
              <ArrowRight
                className="h-3.5 w-3.5 transition-transform duration-200 ease-[var(--ease-out-quart)] motion-safe:group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </Link>
          </div>
        </div>

        {/* Warm Ledger Paper Receipt Card with Mechanical Stamped PAID Seal */}
        <div className="lg:col-span-6">
          <div
            data-testid="landing-receipt-card"
            className="relative mx-auto max-w-md rounded-xl border border-border-card bg-[#FCFBF9] p-6 text-[#1A262B] shadow-[0_18px_40px_-18px_rgba(15,35,42,0.22)]"
          >
            <div className="flex items-start justify-between gap-3 border-b border-dashed border-[#7E8D94] pb-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#0F4C5C]">
                  Official Receipt
                </p>
                <p className="mt-0.5 text-base font-bold text-[#1A262B]">
                  {DEFAULT_PROPERTY_RECEIPT_HEADER.propertyName}
                </p>
                <p className="mt-0.5 text-xs font-medium text-[#34434A] tabular-nums">
                  TIN: {DEFAULT_PROPERTY_RECEIPT_HEADER.tin}
                </p>
                <p className="text-[11px] text-[#45565E]">
                  {DEFAULT_PROPERTY_RECEIPT_HEADER.address}
                </p>
              </div>
              <div className="text-right text-xs">
                <span className="block text-[#45565E]">Receipt No.</span>
                <span className="font-bold text-[#1A262B] tabular-nums">OR-CM-MAB101</span>
              </div>
            </div>

            <div className="mt-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-[#1A262B]">Standard Mabini × 2 Nights</span>
                <span className="font-semibold text-[#1A262B] tabular-nums">₱5,600.00</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-[#45565E]">
                <span>PayMongo QR Ph (Settled)</span>
                <span className="font-semibold text-[#065F46] tabular-nums">-₱5,600.00</span>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-dashed border-[#B7C4CA] pt-2.5 text-sm font-bold text-[#1A262B]">
                <span>Balance Due</span>
                <span className="tabular-nums">₱0.00</span>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between gap-4 border-t border-[#D2DCDE] pt-4">
              <div className="text-xs text-[#45565E]">
                <p className="font-semibold text-[#0F4C5C]">Flat PHP Rate · No Hidden Fees</p>
                <p className="mt-0.5 font-mono text-[11px] text-[#34434A] tabular-nums">
                  Ref: pay_pm_qrph_mab101
                </p>
              </div>

              {receiptVisible ? (
                <div
                  key={stampReplayKey}
                  data-testid="landing-paid-stamp"
                  className="stamp-in inline-flex shrink-0 -rotate-5 select-none rounded-md border-2 border-[#B91C1C] bg-[#FEF2F2]/90 p-0.5 text-[#B91C1C]"
                >
                  <div className="flex flex-col items-center justify-center rounded-[3px] border border-dashed border-[#B91C1C] px-4 py-1.5 text-center">
                    <span className="text-lg font-black uppercase leading-none tracking-[0.22em]">
                      PAID
                    </span>
                    <span className="mt-1 text-[10px] font-bold uppercase leading-none tracking-[0.14em] tabular-nums">
                      08 DEC 2026
                    </span>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
