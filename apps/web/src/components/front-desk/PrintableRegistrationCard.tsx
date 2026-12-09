import * as React from 'react';
import {
  formatPhpFromCentavos,
  type GuestRegistrationCardDto,
} from '@hms/domain';
import { cn, PLACEMENT_TAG_LABELS } from '@/lib/utils';

export interface PrintableRegistrationCardProps {
  card: GuestRegistrationCardDto;
  className?: string;
}

function formatManilaIssuedDateTime(epochMs: number): string {
  const safeMs = Number.isFinite(epochMs) ? epochMs : Date.now();
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(safeMs));
}

export function PrintableRegistrationCard({
  card,
  className,
}: PrintableRegistrationCardProps) {
  const issuedDateTime = formatManilaIssuedDateTime(card.issuedAtMs);
  const nightSummary = `${card.nights} ${card.nights === 1 ? 'Night' : 'Nights'}`;

  const paperStyle: React.CSSProperties = {
    printColorAdjust: 'exact',
    WebkitPrintColorAdjust: 'exact',
  };

  return (
    <article
      data-registration-card="a4"
      aria-label={`Guest Registration Card ${card.cardNumber}`}
      style={paperStyle}
      className={cn(
        'mx-auto w-full max-w-[720px] rounded-lg border border-[#CBD5E1] bg-white p-6 sm:p-8 text-[#111827] shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none',
        className,
      )}
    >
      <header className="flex flex-col justify-between gap-4 border-b-2 border-[#0F4C5C] pb-5 sm:flex-row sm:items-start">
        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#0F4C5C]">
            Philippine Boutique Hospitality
          </p>
          <h2 className="text-xl font-bold tracking-tight text-[#111827]">
            {card.header.propertyName}
          </h2>
          <p className="text-xs font-semibold text-[#374151] tabular-nums">
            TIN: {card.header.tin} (Flat PHP Rate)
          </p>
          <p className="text-xs text-[#475569]">{card.header.address}</p>
          <p className="text-xs text-[#475569] tabular-nums">
            {card.header.phone}
            {card.header.email ? ` · ${card.header.email}` : ''}
          </p>
        </div>

        <div className="rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-4 py-3 text-left sm:min-w-[230px] sm:text-right">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#0F4C5C]">
            GUEST REGISTRATION CARD
          </p>
          <p className="mt-1 text-base font-bold text-[#111827] tabular-nums">
            {card.cardNumber}
          </p>
          <p className="mt-1 text-xs text-[#475569]">
            Confirmation:{' '}
            <span className="font-semibold text-[#111827] tabular-nums">
              {card.confirmationCode}
            </span>
          </p>
          <p className="text-xs text-[#475569] tabular-nums">Issued: {issuedDateTime}</p>
        </div>
      </header>

      <section
        aria-label="Registered guest and room assignment"
        className="mt-5 grid grid-cols-1 gap-4 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-4 sm:grid-cols-2"
      >
        <dl className="space-y-1.5 text-xs">
          <div>
            <dt className="font-semibold uppercase tracking-wide text-[#475569]">
              Registered Guest
            </dt>
            <dd className="mt-0.5 text-sm font-semibold text-[#111827]">
              {card.guestName}
            </dd>
          </div>
          <div>
            <dt className="text-[#475569]">Email</dt>
            <dd className="font-medium text-[#111827]">{card.guestEmail}</dd>
          </div>
          <div>
            <dt className="text-[#475569]">Mobile Phone</dt>
            <dd className="font-medium text-[#111827] tabular-nums">{card.guestPhone}</dd>
          </div>
          <div>
            <dt className="text-[#475569]">Party Size</dt>
            <dd className="font-medium text-[#111827] tabular-nums">
              {card.adults} {card.adults === 1 ? 'Adult' : 'Adults'}
              {card.children > 0
                ? `, ${card.children} ${card.children === 1 ? 'Child' : 'Children'}`
                : ''}
            </dd>
          </div>
        </dl>

        <dl className="space-y-1.5 text-xs sm:text-right">
          <div>
            <dt className="font-semibold uppercase tracking-wide text-[#475569]">
              Room Assignment &amp; Category
            </dt>
            <dd className="mt-0.5 text-sm font-semibold text-[#111827] tabular-nums">
              {card.roomNumberLabel}
            </dd>
            <dd className="font-medium text-[#374151]">{card.categoryName}</dd>
          </div>
          <div>
            <dt className="text-[#475569]">Check-In</dt>
            <dd className="font-medium text-[#111827] tabular-nums">
              {card.checkIn} ({card.checkInTime})
            </dd>
          </div>
          <div>
            <dt className="text-[#475569]">Check-Out</dt>
            <dd className="font-medium text-[#111827] tabular-nums">
              {card.checkOut} ({card.checkOutTime}) · {nightSummary}
            </dd>
          </div>
          <div>
            <dt className="text-[#475569]">Physical Keys Issued</dt>
            <dd className="font-semibold text-[#111827] tabular-nums">
              {card.activeKeyCount}
            </dd>
          </div>
        </dl>
      </section>

      {card.placementPreference.length > 0 ? (
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-[#475569]">Guest Preferences:</span>
          {card.placementPreference.map((tag) => (
            <span
              key={tag}
              className="rounded border border-[#CBD5E1] bg-[#F8FAFC] px-2 py-0.5 font-medium text-[#111827]"
            >
              {PLACEMENT_TAG_LABELS[tag]}
            </span>
          ))}
        </div>
      ) : null}

      <section
        aria-label="Flat PHP Folio Summary"
        className="mt-5 grid grid-cols-3 gap-3 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-4 text-xs"
      >
        <div>
          <p className="text-[#475569]">Total Folio ({card.currency})</p>
          <p className="mt-0.5 text-sm font-bold text-[#111827] tabular-nums">
            {formatPhpFromCentavos(card.totalCentavos)}
          </p>
        </div>
        <div>
          <p className="text-[#475569]">Paid via PayMongo</p>
          <p className="mt-0.5 text-sm font-bold text-[#065F46] tabular-nums">
            {formatPhpFromCentavos(card.paidCentavos)}
          </p>
        </div>
        <div className="text-right">
          <p className="text-[#475569]">Balance Due</p>
          <p className="mt-0.5 text-sm font-bold text-[#111827] tabular-nums">
            {formatPhpFromCentavos(card.balanceCentavos)}
          </p>
        </div>
      </section>

      <section aria-label="Stay Terms and Conditions" className="mt-5 space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wide text-[#0F4C5C]">
          Stay Terms, Key Custody &amp; Data Privacy Notice
        </h3>
        <ol className="list-decimal space-y-1.5 pl-4 text-[11px] leading-relaxed text-[#374151]">
          {card.stayTerms.map((term, idx) => (
            <li key={idx}>{term}</li>
          ))}
        </ol>
      </section>

      <section
        aria-label="Signatures"
        className="mt-8 grid grid-cols-1 gap-8 border-t border-[#CBD5E1] pt-6 sm:grid-cols-2"
      >
        <div>
          <div className="h-10 border-b border-[#475569]" />
          <p className="mt-1.5 text-xs font-semibold text-[#111827]">
            Guest Signature &amp; Date
          </p>
          <p className="text-[11px] text-[#475569]">
            I acknowledge the stay terms, flat PHP charges, and key custody policy.
          </p>
        </div>

        <div>
          <div className="h-10 border-b border-[#475569]" />
          <p className="mt-1.5 text-xs font-semibold text-[#111827]">
            Front Desk Clerk Verification
          </p>
          <p className="text-[11px] text-[#475569]">
            ID Verified / Physical Keys Logged at Check-In
          </p>
        </div>
      </section>

      <footer className="mt-6 border-t border-[#E2E8F0] pt-3 text-center text-[11px] text-[#475569]">
        Flat PHP pricing in integer centavos. Return room keys to the Front Desk upon check-out.
      </footer>
    </article>
  );
}
