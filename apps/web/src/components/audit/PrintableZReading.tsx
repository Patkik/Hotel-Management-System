import * as React from 'react';
import {
  formatPhpFromCentavos,
  type AuditDayStatus,
  type NightAuditFlashSummary,
  type ReceiptFormat,
} from '@hms/domain';
import { cn } from '@/lib/utils';

export interface PrintableZReadingProps {
  flash: NightAuditFlashSummary;
  format?: ReceiptFormat;
  status?: AuditDayStatus;
  closedByUid?: string | null;
  className?: string;
}

function formatManilaGeneratedAt(epochMs: number): string {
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

function formatOccupancyPercent(bps: number): string {
  const whole = Math.floor(bps / 100);
  const frac = Math.abs(bps % 100)
    .toString()
    .padStart(2, '0');
  return `${whole}.${frac}%`;
}

export function PrintableZReading({
  flash,
  format = 'a4',
  status = 'open',
  closedByUid,
  className,
}: PrintableZReadingProps) {
  const generatedLabel = formatManilaGeneratedAt(flash.generatedAtMs);
  const occupancyLabel = formatOccupancyPercent(flash.occupancyBps);
  const statusLabel = status === 'locked' ? 'LOCKED (FINAL)' : 'OPEN (PREVIEW)';

  const paperStyle: React.CSSProperties = {
    printColorAdjust: 'exact',
    WebkitPrintColorAdjust: 'exact',
  };

  if (format === 'thermal_80mm') {
    return (
      <article
        data-zreading-format="thermal_80mm"
        aria-label={`Shift Z-Reading ${flash.zReadingNumber}`}
        style={paperStyle}
        className={cn(
          'mx-auto w-full max-w-[300px] rounded-md border border-dashed border-[#94A3B8] bg-white px-3.5 py-4 text-[12px] leading-snug text-[#111827] shadow-sm print:max-w-none print:w-full print:rounded-none print:border-0 print:p-0 print:shadow-none',
          className,
        )}
      >
        <header className="text-center">
          <p className="text-sm font-bold tracking-tight text-[#111827]">
            {flash.header.propertyName}
          </p>
          <p className="mt-0.5 text-[11px] font-medium text-[#374151] tabular-nums">
            TIN: {flash.header.tin} (Flat PHP Rate)
          </p>
          <p className="mt-0.5 text-[11px] text-[#475569]">{flash.header.address}</p>
          <p className="text-[11px] text-[#475569] tabular-nums">{flash.header.phone}</p>
        </header>

        <div className="my-2.5 border-t border-dashed border-[#94A3B8]" />

        <div className="text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#0F4C5C]">
            DAILY FLASH / SHIFT Z-READING
          </p>
          <p className="mt-0.5 text-xs font-bold text-[#111827] tabular-nums">
            {flash.zReadingNumber}
          </p>
          <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#475569]">
            {statusLabel}
          </p>
        </div>

        <dl className="mt-2.5 space-y-1 text-[11px]">
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#475569]">Business Date</dt>
            <dd className="font-semibold text-[#111827] tabular-nums">
              {flash.businessDate}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#475569]">Generated</dt>
            <dd className="text-right text-[#111827] tabular-nums">{generatedLabel}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#475569]">Occupancy</dt>
            <dd className="font-semibold text-[#111827] tabular-nums">
              {flash.occupiedRooms}/{flash.totalPhysicalRooms} ({occupancyLabel})
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#475569]">Arr / Dep / No-Show</dt>
            <dd className="font-semibold text-[#111827] tabular-nums">
              {flash.arrivalsCount} / {flash.departuresCount} / {flash.noShowCount}
            </dd>
          </div>
        </dl>

        <div className="my-2.5 border-t border-dashed border-[#94A3B8]" />

        <section aria-label="Daily charges summary" className="space-y-1 text-[11px]">
          <p className="text-[10px] font-bold uppercase tracking-wide text-[#475569]">
            Folio Charges (PHP)
          </p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#475569]">Room Charges</span>
            <span className="font-semibold text-[#111827] tabular-nums">
              {formatPhpFromCentavos(flash.roomChargesCentavos)}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#475569]">Folio Extras</span>
            <span className="font-semibold text-[#111827] tabular-nums">
              {formatPhpFromCentavos(flash.folioExtrasCentavos)}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2 border-t border-dashed border-[#CBD5E1] pt-1 font-bold">
            <span className="text-[#111827]">Total Charges</span>
            <span className="text-[#111827] tabular-nums">
              {formatPhpFromCentavos(flash.totalChargesCentavos)}
            </span>
          </div>
        </section>

        <div className="my-2.5 border-t border-dashed border-[#94A3B8]" />

        <section aria-label="PayMongo settlement breakdown" className="space-y-1 text-[11px]">
          <p className="text-[10px] font-bold uppercase tracking-wide text-[#475569]">
            PayMongo Collections
          </p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#475569]">QR Ph</span>
            <span className="font-medium text-[#111827] tabular-nums">
              {formatPhpFromCentavos(flash.paymentsByMethod.qrph)}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#475569]">GCash</span>
            <span className="font-medium text-[#111827] tabular-nums">
              {formatPhpFromCentavos(flash.paymentsByMethod.gcash)}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#475569]">Maya</span>
            <span className="font-medium text-[#111827] tabular-nums">
              {formatPhpFromCentavos(flash.paymentsByMethod.maya)}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#475569]">Card</span>
            <span className="font-medium text-[#111827] tabular-nums">
              {formatPhpFromCentavos(flash.paymentsByMethod.card)}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#475569]">Checkout Session</span>
            <span className="font-medium text-[#111827] tabular-nums">
              {formatPhpFromCentavos(flash.paymentsByMethod.checkout_session)}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2 border-t border-dashed border-[#CBD5E1] pt-1">
            <span className="text-[#475569]">Gross Payments</span>
            <span className="font-semibold text-[#111827] tabular-nums">
              {formatPhpFromCentavos(flash.grossPaymentsCentavos)}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[#475569]">Refunds</span>
            <span className="font-semibold text-[#111827] tabular-nums">
              -{formatPhpFromCentavos(flash.refundsCentavos)}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2 border-t border-dashed border-[#CBD5E1] pt-1 text-xs font-bold">
            <span className="text-[#111827]">Net Collections</span>
            <span className="text-[#111827] tabular-nums">
              {formatPhpFromCentavos(flash.netCollectionsCentavos)}
            </span>
          </div>
        </section>

        <div className="my-2.5 border-t border-dashed border-[#94A3B8]" />

        <dl className="space-y-1 text-[11px]">
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#475569]">
              Unsettled Checked-Out ({flash.unsettledCheckedOutCount})
            </dt>
            <dd className="font-semibold text-[#111827] tabular-nums">
              {formatPhpFromCentavos(flash.unsettledCheckedOutTotalCentavos)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#475569]">Open Receivables</dt>
            <dd className="font-semibold text-[#111827] tabular-nums">
              {formatPhpFromCentavos(flash.openReceivablesCentavos)}
            </dd>
          </div>
        </dl>

        <div className="mt-4 space-y-3 border-t border-dashed border-[#94A3B8] pt-3 text-[10px]">
          <div>
            <div className="h-6 border-b border-[#475569]" />
            <p className="mt-1 font-semibold text-[#111827]">Shift Auditor Signature</p>
          </div>
          <div>
            <div className="h-6 border-b border-[#475569]" />
            <p className="mt-1 font-semibold text-[#111827]">Hotel Manager Sign-off</p>
          </div>
        </div>

        <footer className="mt-3 border-t border-dashed border-[#94A3B8] pt-2 text-center text-[10px] text-[#475569]">
          <p>Flat PHP centavo ledger · PayMongo v2 reconciliation.</p>
        </footer>
      </article>
    );
  }

  return (
    <article
      data-zreading-format="a4"
      aria-label={`Shift Z-Reading ${flash.zReadingNumber}`}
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
            {flash.header.propertyName}
          </h2>
          <p className="text-xs font-semibold text-[#374151] tabular-nums">
            TIN: {flash.header.tin} (Flat PHP Rate)
          </p>
          <p className="text-xs text-[#475569]">{flash.header.address}</p>
          <p className="text-xs text-[#475569] tabular-nums">
            {flash.header.phone}
            {flash.header.email ? ` · ${flash.header.email}` : ''}
          </p>
        </div>

        <div className="rounded-md border border-[#CBD5E1] bg-[#F8FAFC] px-4 py-3 text-left sm:min-w-[240px] sm:text-right">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#0F4C5C]">
            DAILY FLASH / SHIFT Z-READING
          </p>
          <p className="mt-1 text-base font-bold text-[#111827] tabular-nums">
            {flash.zReadingNumber}
          </p>
          <p className="mt-1 text-xs text-[#475569] tabular-nums">
            Business Date:{' '}
            <span className="font-semibold text-[#111827]">{flash.businessDate}</span>
          </p>
          <p className="text-xs font-semibold text-[#0F4C5C]">{statusLabel}</p>
          <p className="text-xs text-[#475569] tabular-nums">Generated: {generatedLabel}</p>
        </div>
      </header>

      <section
        aria-label="Room occupancy and movement metrics"
        className="mt-5 grid grid-cols-2 gap-3 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-4 sm:grid-cols-4"
      >
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
            Occupancy
          </p>
          <p className="mt-0.5 text-base font-bold text-[#111827] tabular-nums">
            {occupancyLabel}
          </p>
          <p className="text-[11px] text-[#475569] tabular-nums">
            {flash.occupiedRooms} / {flash.totalPhysicalRooms} active rooms
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
            Out of Order
          </p>
          <p className="mt-0.5 text-base font-bold text-[#111827] tabular-nums">
            {flash.outOfOrderRooms}
          </p>
          <p className="text-[11px] text-[#475569]">Rooms blocked</p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
            Arrivals / Departures
          </p>
          <p className="mt-0.5 text-base font-bold text-[#111827] tabular-nums">
            {flash.arrivalsCount} / {flash.departuresCount}
          </p>
          <p className="text-[11px] text-[#475569]">Confirmed / Checked-out</p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
            No-Shows
          </p>
          <p className="mt-0.5 text-base font-bold text-[#111827] tabular-nums">
            {flash.noShowCount}
          </p>
          <p className="text-[11px] text-[#475569]">Flagged or marked</p>
        </div>
      </section>

      <section
        aria-label="Charges and PayMongo collections reconciliation"
        className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2"
      >
        <div className="rounded-md border border-[#CBD5E1] p-4">
          <h3 className="border-b border-[#E2E8F0] pb-2 text-xs font-bold uppercase tracking-wide text-[#0F4C5C]">
            Folio Charges Posted (PHP)
          </h3>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#475569]">Room Charges</dt>
              <dd className="font-semibold text-[#111827] tabular-nums">
                {formatPhpFromCentavos(flash.roomChargesCentavos)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#475569]">Folio Extras &amp; Incidentals</dt>
              <dd className="font-semibold text-[#111827] tabular-nums">
                {formatPhpFromCentavos(flash.folioExtrasCentavos)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-[#CBD5E1] pt-2 text-base font-bold">
              <dt className="text-[#111827]">Total Charges</dt>
              <dd className="text-[#111827] tabular-nums">
                {formatPhpFromCentavos(flash.totalChargesCentavos)}
              </dd>
            </div>
          </dl>

          <div className="mt-4 rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#475569]">
                Unsettled Checked-Out ({flash.unsettledCheckedOutCount})
              </span>
              <span className="font-semibold text-[#111827] tabular-nums">
                {formatPhpFromCentavos(flash.unsettledCheckedOutTotalCentavos)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#475569]">Total Open Receivables</span>
              <span className="font-semibold text-[#111827] tabular-nums">
                {formatPhpFromCentavos(flash.openReceivablesCentavos)}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-md border border-[#CBD5E1] p-4">
          <h3 className="border-b border-[#E2E8F0] pb-2 text-xs font-bold uppercase tracking-wide text-[#0F4C5C]">
            PayMongo Settlement Breakdown
          </h3>
          <dl className="mt-3 space-y-1.5 text-sm">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#475569]">QR Ph</dt>
              <dd className="font-medium text-[#111827] tabular-nums">
                {formatPhpFromCentavos(flash.paymentsByMethod.qrph)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#475569]">GCash</dt>
              <dd className="font-medium text-[#111827] tabular-nums">
                {formatPhpFromCentavos(flash.paymentsByMethod.gcash)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#475569]">Maya</dt>
              <dd className="font-medium text-[#111827] tabular-nums">
                {formatPhpFromCentavos(flash.paymentsByMethod.maya)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#475569]">Card</dt>
              <dd className="font-medium text-[#111827] tabular-nums">
                {formatPhpFromCentavos(flash.paymentsByMethod.card)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#475569]">PayMongo Checkout</dt>
              <dd className="font-medium text-[#111827] tabular-nums">
                {formatPhpFromCentavos(flash.paymentsByMethod.checkout_session)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-[#E2E8F0] pt-2">
              <dt className="text-[#475569]">Gross Payments</dt>
              <dd className="font-semibold text-[#111827] tabular-nums">
                {formatPhpFromCentavos(flash.grossPaymentsCentavos)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#475569]">PayMongo Refunds</dt>
              <dd className="font-semibold text-[#111827] tabular-nums">
                -{formatPhpFromCentavos(flash.refundsCentavos)}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-[#CBD5E1] pt-2 text-base font-bold">
              <dt className="text-[#111827]">Net Collections</dt>
              <dd className="text-[#065F46] tabular-nums">
                {formatPhpFromCentavos(flash.netCollectionsCentavos)}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section
        aria-label="Shift sign-off"
        className="mt-8 grid grid-cols-1 gap-8 border-t border-[#CBD5E1] pt-6 sm:grid-cols-2"
      >
        <div>
          <div className="h-10 border-b border-[#475569]" />
          <p className="mt-1.5 text-xs font-semibold text-[#111827]">
            Shift Auditor Signature &amp; Time
          </p>
          <p className="text-[11px] text-[#475569]">
            Verified against PayMongo settlement ledger and room occupancy board.
          </p>
        </div>

        <div>
          <div className="h-10 border-b border-[#475569]" />
          <p className="mt-1.5 text-xs font-semibold text-[#111827]">
            Hotel Manager / Duty Supervisor Verification
          </p>
          <p className="text-[11px] text-[#475569] tabular-nums">
            {closedByUid
              ? `Closed by UID: ${closedByUid}`
              : 'Shift close inventory rollover & business day lock sign-off.'}
          </p>
        </div>
      </section>

      <footer className="mt-6 border-t border-[#E2E8F0] pt-3 text-center text-[11px] text-[#475569]">
        Flat PHP pricing in integer centavos · PayMongo API v2 shift reconciliation report.
      </footer>
    </article>
  );
}
