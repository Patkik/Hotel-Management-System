import * as React from 'react';
import {
  formatPhpFromCentavos,
  type ReceiptFormat,
  type ReceiptStampStatus,
  type TransactionReceiptDto,
} from '@hms/domain';
import { cn } from '@/lib/utils';

export interface PrintableReceiptProps {
  receipt: TransactionReceiptDto;
  format?: ReceiptFormat;
  className?: string;
}

const STAMP_STYLE_MAP: Record<
  ReceiptStampStatus,
  { outer: string; inner: string; label: string }
> = {
  PAID: {
    outer: 'border-[#B91C1C] text-[#B91C1C] bg-[#FEF2F2]/80',
    inner: 'border-[#B91C1C]',
    label: 'PAID',
  },
  PARTIAL: {
    outer: 'border-[#B45309] text-[#B45309] bg-[#FFFBEB]/80',
    inner: 'border-[#B45309]',
    label: 'PARTIAL',
  },
  REFUNDED: {
    outer: 'border-[#0F4C5C] text-[#0F4C5C] bg-[#E6F0F2]/80',
    inner: 'border-[#0F4C5C]',
    label: 'REFUNDED',
  },
  UNPAID: {
    outer: 'border-[#475569] text-[#475569] bg-[#F8FAFC]/90',
    inner: 'border-[#475569]',
    label: 'UNPAID',
  },
};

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

function formatLineAmount(amountCentavos: number, direction: 'debit' | 'credit'): string {
  const formatted = formatPhpFromCentavos(amountCentavos);
  return direction === 'credit' ? `-${formatted}` : formatted;
}

function ReceiptStamp({
  status,
  dateLabel,
  compact = false,
}: {
  status: ReceiptStampStatus;
  dateLabel: string;
  compact?: boolean;
}) {
  const palette = STAMP_STYLE_MAP[status];
  return (
    <div
      data-testid="receipt-stamp"
      data-stamp-status={status}
      className={cn(
        'inline-flex shrink-0 -rotate-5 select-none rounded-md border-2 p-0.5',
        palette.outer,
      )}
      style={{
        printColorAdjust: 'exact',
        WebkitPrintColorAdjust: 'exact',
      }}
    >
      <div
        className={cn(
          'flex flex-col items-center justify-center rounded-[3px] border border-dashed text-center',
          palette.inner,
          compact ? 'px-3 py-1' : 'px-4 py-1.5',
        )}
      >
        <span
          className={cn(
            'font-black uppercase tracking-[0.22em] leading-none',
            compact ? 'text-sm' : 'text-lg',
          )}
        >
          {palette.label}
        </span>
        <span
          className={cn(
            'mt-1 font-bold uppercase tracking-[0.14em] tabular-nums leading-none',
            compact ? 'text-[9px]' : 'text-[10px]',
          )}
        >
          {dateLabel}
        </span>
      </div>
    </div>
  );
}

export function PrintableReceipt({
  receipt,
  format = 'a4',
  className,
}: PrintableReceiptProps) {
  const isStaff = receipt.scope === 'staff';
  const staffRoomLabel =
    isStaff && receipt.roomLabel && receipt.roomLabel.trim().length > 0
      ? receipt.roomLabel.trim()
      : undefined;
  const staffContact =
    isStaff && receipt.guestContact && receipt.guestContact.trim().length > 0
      ? receipt.guestContact.trim()
      : undefined;

  const isOfficialReceipt = receipt.receiptNumber.startsWith('OR');
  const documentTitle = isOfficialReceipt
    ? 'OFFICIAL RECEIPT'
    : 'ACKNOWLEDGMENT RECEIPT';
  const issuedDateTime = formatManilaIssuedDateTime(receipt.issuedAtMs);
  const nightSummary = `${receipt.nights} ${receipt.nights === 1 ? 'Night' : 'Nights'}`;
  const stayDatesSummary =
    receipt.checkIn && receipt.checkOut
      ? `${receipt.checkIn} to ${receipt.checkOut} (${nightSummary})`
      : nightSummary;

  const paperStyle: React.CSSProperties = {
    printColorAdjust: 'exact',
    WebkitPrintColorAdjust: 'exact',
  };

  if (format === 'thermal_80mm') {
    return (
      <article
        data-receipt-format="thermal_80mm"
        aria-label={`${documentTitle} ${receipt.receiptNumber}`}
        style={paperStyle}
        className={cn(
          'mx-auto w-full max-w-[300px] rounded-md border border-dashed border-[#94A3B8] bg-white px-3.5 py-4 text-[12px] leading-snug text-[#111827] shadow-sm print:max-w-none print:w-full print:rounded-none print:border-0 print:p-0 print:shadow-none',
          className,
        )}
      >
        <header className="text-center">
          <p className="text-sm font-bold tracking-tight text-[#111827]">
            {receipt.header.propertyName}
          </p>
          <p className="mt-0.5 text-[11px] font-medium text-[#374151] tabular-nums">
            TIN: {receipt.header.tin} (Non-VAT / Flat Rate)
          </p>
          <p className="mt-0.5 text-[11px] text-[#475569]">{receipt.header.address}</p>
          <p className="text-[11px] text-[#475569] tabular-nums">{receipt.header.phone}</p>
        </header>

        <div className="my-2.5 border-t border-dashed border-[#94A3B8]" />

        <div className="text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#0F4C5C]">
            {documentTitle}
          </p>
          <p className="mt-0.5 text-xs font-bold text-[#111827] tabular-nums">
            {receipt.receiptNumber}
          </p>
        </div>

        <dl className="mt-2.5 space-y-1 text-[11px]">
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#475569]">Confirmation</dt>
            <dd className="font-semibold text-[#111827] tabular-nums">
              {receipt.confirmationCode}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#475569]">Issued</dt>
            <dd className="text-right text-[#111827] tabular-nums">{issuedDateTime}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#475569]">Guest</dt>
            <dd className="text-right font-semibold text-[#111827]">{receipt.guestName}</dd>
          </div>
          {staffContact ? (
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-[#475569]">Contact</dt>
              <dd className="text-right text-[#111827] tabular-nums">{staffContact}</dd>
            </div>
          ) : null}
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#475569]">Category</dt>
            <dd className="text-right text-[#111827]">{receipt.categoryName}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#475569]">Stay</dt>
            <dd className="text-right text-[#111827] tabular-nums">{stayDatesSummary}</dd>
          </div>
          {staffRoomLabel ? (
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-[#475569]">Room</dt>
              <dd className="text-right font-semibold text-[#111827] tabular-nums">
                {staffRoomLabel}
              </dd>
            </div>
          ) : null}
        </dl>

        <div className="my-2.5 border-t border-dashed border-[#94A3B8]" />

        <section aria-label="Itemized flat PHP folio lines" className="space-y-2">
          {receipt.items.map((item, idx) => (
            <div key={`${item.label}-${idx}`} className="space-y-0.5">
              <p className="font-medium text-[#111827] break-words">{item.label}</p>
              <div className="flex items-baseline justify-between gap-2 text-[11px]">
                <span className="min-w-0 break-words text-[#475569]">
                  {item.detail ?? (item.direction === 'credit' ? 'Payment' : 'Charge')}
                </span>
                <span className="shrink-0 font-semibold text-[#111827] tabular-nums">
                  {formatLineAmount(item.amountCentavos, item.direction)}
                </span>
              </div>
            </div>
          ))}
        </section>

        <div className="my-2.5 border-t border-dashed border-[#94A3B8]" />

        <dl className="space-y-1 text-[11px]">
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#475569]">Total Charges ({receipt.currency})</dt>
            <dd className="font-semibold text-[#111827] tabular-nums">
              {formatPhpFromCentavos(receipt.totalCentavos)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#475569]">Total Paid</dt>
            <dd className="font-semibold text-[#111827] tabular-nums">
              {formatPhpFromCentavos(receipt.paidCentavos)}
            </dd>
          </div>
          {receipt.refundedCentavos > 0 ? (
            <div className="flex items-baseline justify-between gap-2">
              <dt className="text-[#475569]">Refunded</dt>
              <dd className="font-semibold text-[#111827] tabular-nums">
                {formatPhpFromCentavos(receipt.refundedCentavos)}
              </dd>
            </div>
          ) : null}
          <div className="flex items-baseline justify-between gap-2 border-t border-dashed border-[#CBD5E1] pt-1 text-xs font-bold">
            <dt className="text-[#111827]">Balance Due</dt>
            <dd className="text-[#111827] tabular-nums">
              {formatPhpFromCentavos(receipt.balanceCentavos)}
            </dd>
          </div>
        </dl>

        <div className="my-2.5 border-t border-dashed border-[#94A3B8]" />

        <div className="space-y-1 text-[11px]">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#475569]">Method</span>
            <span className="text-right font-medium text-[#111827]">
              {receipt.paymentMethodLabel}
            </span>
          </div>
          <div>
            <span className="text-[#475569]">Payment Ref: </span>
            <span className="font-mono text-[10px] font-medium text-[#111827] break-all tabular-nums">
              {receipt.paymentReference}
            </span>
          </div>
        </div>

        <div className="mt-3 flex justify-center py-1">
          <ReceiptStamp
            status={receipt.stampStatus}
            dateLabel={receipt.stampDateLabel}
            compact
          />
        </div>

        {receipt.notes ? (
          <p className="mt-2 text-center text-[10px] text-[#475569]">{receipt.notes}</p>
        ) : null}

        <footer className="mt-2.5 border-t border-dashed border-[#94A3B8] pt-2 text-center text-[10px] text-[#475569]">
          <p>Flat PHP pricing · no added surcharges.</p>
          <p className="mt-0.5">Thank you for staying at {receipt.header.propertyName}.</p>
        </footer>
      </article>
    );
  }

  return (
    <article
      data-receipt-format="a4"
      aria-label={`${documentTitle} ${receipt.receiptNumber}`}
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
            {receipt.header.propertyName}
          </h2>
          <p className="text-xs font-semibold text-[#374151] tabular-nums">
            TIN: {receipt.header.tin} (Non-VAT / Flat Rate)
          </p>
          <p className="text-xs text-[#475569]">{receipt.header.address}</p>
          <p className="text-xs text-[#475569] tabular-nums">
            {receipt.header.phone}
            {receipt.header.email ? ` · ${receipt.header.email}` : ''}
          </p>
        </div>

        <div className="rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-4 py-3 text-left sm:min-w-[230px] sm:text-right">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#0F4C5C]">
            {documentTitle}
          </p>
          <p className="mt-1 text-base font-bold text-[#111827] tabular-nums">
            {receipt.receiptNumber}
          </p>
          <p className="mt-1 text-xs text-[#475569]">
            Confirmation:{' '}
            <span className="font-semibold text-[#111827] tabular-nums">
              {receipt.confirmationCode}
            </span>
          </p>
          <p className="text-xs text-[#475569] tabular-nums">Issued: {issuedDateTime}</p>
        </div>
      </header>

      <section
        aria-label="Guest and stay details"
        className="mt-5 grid grid-cols-1 gap-4 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-4 sm:grid-cols-2"
      >
        <dl className="space-y-1.5 text-xs">
          <div>
            <dt className="font-semibold uppercase tracking-wide text-[#475569]">
              Billed Guest
            </dt>
            <dd className="mt-0.5 text-sm font-semibold text-[#111827]">
              {receipt.guestName}
            </dd>
          </div>
          {staffContact ? (
            <div>
              <dt className="text-[#475569]">Contact</dt>
              <dd className="font-medium text-[#111827] tabular-nums">{staffContact}</dd>
            </div>
          ) : null}
          {staffRoomLabel ? (
            <div>
              <dt className="text-[#475569]">Assigned Room</dt>
              <dd className="font-semibold text-[#111827] tabular-nums">
                {staffRoomLabel}
              </dd>
            </div>
          ) : null}
        </dl>

        <dl className="space-y-1.5 text-xs sm:text-right">
          <div>
            <dt className="font-semibold uppercase tracking-wide text-[#475569]">
              Accommodation
            </dt>
            <dd className="mt-0.5 text-sm font-semibold text-[#111827]">
              {receipt.categoryName}
            </dd>
          </div>
          <div>
            <dt className="text-[#475569]">Stay Dates</dt>
            <dd className="font-medium text-[#111827] tabular-nums">{stayDatesSummary}</dd>
          </div>
          <div>
            <dt className="text-[#475569]">Currency</dt>
            <dd className="font-medium text-[#111827]">{receipt.currency} (Flat Rate)</dd>
          </div>
        </dl>
      </section>

      <section aria-label="Itemized flat PHP folio lines" className="mt-5">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b-2 border-[#CBD5E1] text-xs font-semibold uppercase tracking-wide text-[#475569]">
              <th scope="col" className="py-2 pr-3">
                Description
              </th>
              <th scope="col" className="py-2 px-3">
                Details
              </th>
              <th scope="col" className="py-2 pl-3 text-right">
                Amount ({receipt.currency})
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {receipt.items.map((item, idx) => (
              <tr key={`${item.label}-${idx}`}>
                <td className="py-2.5 pr-3 font-medium text-[#111827]">{item.label}</td>
                <td className="py-2.5 px-3 text-xs text-[#475569]">
                  {item.detail ?? (item.direction === 'credit' ? 'Payment' : 'Charge')}
                </td>
                <td className="py-2.5 pl-3 text-right font-semibold text-[#111827] tabular-nums whitespace-nowrap">
                  {formatLineAmount(item.amountCentavos, item.direction)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="mt-6 flex flex-col justify-between gap-6 border-t-2 border-[#CBD5E1] pt-5 sm:flex-row sm:items-end">
        <div className="space-y-3">
          <div className="space-y-1 text-xs">
            <p className="font-semibold uppercase tracking-wide text-[#475569]">
              PayMongo Settlement Details
            </p>
            <p className="text-[#111827]">
              Method: <span className="font-semibold">{receipt.paymentMethodLabel}</span>
            </p>
            <p className="text-[#111827]">
              Reference:{' '}
              <span className="font-mono font-semibold text-[#111827] break-all tabular-nums">
                {receipt.paymentReference}
              </span>
            </p>
            {receipt.notes ? (
              <p className="text-[#475569]">Notes: {receipt.notes}</p>
            ) : null}
          </div>

          <div className="pt-1">
            <ReceiptStamp
              status={receipt.stampStatus}
              dateLabel={receipt.stampDateLabel}
            />
          </div>
        </div>

        <dl className="w-full space-y-1.5 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-4 text-sm sm:w-72">
          <div className="flex items-center justify-between gap-4">
            <dt className="text-xs text-[#475569]">Total Stay Charges</dt>
            <dd className="font-semibold text-[#111827] tabular-nums">
              {formatPhpFromCentavos(receipt.totalCentavos)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="text-xs text-[#475569]">Amount Paid</dt>
            <dd className="font-semibold text-[#111827] tabular-nums">
              {formatPhpFromCentavos(receipt.paidCentavos)}
            </dd>
          </div>
          {receipt.refundedCentavos > 0 ? (
            <div className="flex items-center justify-between gap-4">
              <dt className="text-xs text-[#475569]">Refunded</dt>
              <dd className="font-semibold text-[#111827] tabular-nums">
                {formatPhpFromCentavos(receipt.refundedCentavos)}
              </dd>
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-4 border-t border-[#CBD5E1] pt-2 text-base font-bold">
            <dt className="text-[#111827]">Balance Due</dt>
            <dd className="text-[#111827] tabular-nums">
              {formatPhpFromCentavos(receipt.balanceCentavos)}
            </dd>
          </div>
        </dl>
      </section>

      <footer className="mt-6 border-t border-[#E2E8F0] pt-3 text-center text-[11px] text-[#475569]">
        Flat PHP pricing in integer centavos · transparent folio with no added surcharges.
      </footer>
    </article>
  );
}
