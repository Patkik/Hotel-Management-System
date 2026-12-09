'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Lock,
  Printer,
  RefreshCw,
  ShieldAlert,
  UserX,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  addDays,
  DEFAULT_NIGHT_AUDIT_CUTOFF_TIME,
  formatPhpFromCentavos,
  PAYMENT_METHOD_HINTS,
  sumCentavos,
  type CreatePaymentSessionResponse,
  type GetNightAuditPreviewResponse,
  type NightAuditDayDoc,
  type PaymentMethodHint,
  type StaffRole,
} from '@hms/domain';
import type { LivePropertyData } from '@/hooks/usePropertyLive';
import { hmsCallables } from '@/lib/callables';
import { isEmulatorMode } from '@/lib/firebase';
import { cn, getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { ZReadingModal } from './ZReadingModal';

export interface NightAuditClientProps {
  propertyId: string;
  role: StaffRole | null;
  liveData: LivePropertyData;
}

const METHOD_LABELS: Record<PaymentMethodHint, string> = {
  qrph: 'QR Ph',
  gcash: 'GCash',
  maya: 'Maya',
  card: 'Card',
  checkout_session: 'PayMongo Checkout (All)',
};

function formatBpsPercent(bps: number): string {
  const whole = Math.floor(bps / 100);
  const frac = Math.abs(bps % 100)
    .toString()
    .padStart(2, '0');
  return `${whole}.${frac}%`;
}

export function NightAuditClient({
  propertyId,
  role,
  liveData,
}: NightAuditClientProps) {
  const activeBusinessDate = liveData.property?.businessDate ?? '2026-12-07';
  const [selectedDate, setSelectedDate] = useState<string>(activeBusinessDate);
  const prevActiveDateRef = useRef<string>(activeBusinessDate);

  useEffect(() => {
    if (prevActiveDateRef.current !== activeBusinessDate) {
      if (selectedDate === prevActiveDateRef.current) {
        setSelectedDate(activeBusinessDate);
      }
      prevActiveDateRef.current = activeBusinessDate;
    }
  }, [activeBusinessDate, selectedDate]);

  const [preview, setPreview] = useState<GetNightAuditPreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState<boolean>(true);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState<number>(0);
  const previewSeqRef = useRef<number>(0);

  const [selectedNoShowIds, setSelectedNoShowIds] = useState<string[]>([]);
  const [methodByBooking, setMethodByBooking] = useState<
    Record<string, PaymentMethodHint>
  >({});
  const [generatedSessions, setGeneratedSessions] = useState<
    Record<string, CreatePaymentSessionResponse>
  >({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState<boolean>(false);
  const [closeIdempotencyKey, setCloseIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );
  const [zReadingOpen, setZReadingOpen] = useState<boolean>(false);

  const showSim = isEmulatorMode();

  const auditDays = useMemo(
    () =>
      [...(liveData.auditDays ?? [])].sort((a, b) =>
        b.businessDate.localeCompare(a.businessDate),
      ),
    [liveData.auditDays],
  );

  const lockedDocFromLive = useMemo<NightAuditDayDoc | null>(
    () =>
      auditDays.find(
        (d) => d.businessDate === selectedDate && d.status === 'locked',
      ) ?? null,
    [auditDays, selectedDate],
  );

  const loadPreview = useCallback(async () => {
    if (!propertyId) return;
    const seq = ++previewSeqRef.current;
    setLoadingPreview(true);
    setPreviewError(null);
    try {
      const res = await hmsCallables.getNightAuditPreview({
        propertyId,
        businessDate: selectedDate,
      });
      if (seq !== previewSeqRef.current) return;
      setPreview(res);
      setSelectedNoShowIds(
        res.noShowCandidates.filter((c) => c.pastCutoff).map((c) => c.bookingId),
      );
    } catch (err) {
      if (seq !== previewSeqRef.current) return;
      setPreviewError(getErrorMessage(err));
    } finally {
      if (seq === previewSeqRef.current) {
        setLoadingPreview(false);
      }
    }
  }, [propertyId, selectedDate]);

  useEffect(() => {
    void loadPreview();
    return () => {
      previewSeqRef.current += 1;
    };
  }, [loadPreview, refreshNonce]);

  const currentPreview =
    preview && preview.businessDate === selectedDate ? preview : null;
  const lockedAuditDay = currentPreview?.lockedAuditDay ?? lockedDocFromLive;
  const isLocked =
    currentPreview?.status === 'locked' || lockedAuditDay?.status === 'locked';
  const activeFlash =
    (isLocked ? lockedAuditDay?.flashReport : undefined) ??
    currentPreview?.flashReport ??
    lockedAuditDay?.flashReport ??
    null;

  const categoryNameMap = useMemo(
    () => new Map(liveData.categories.map((c) => [c.id, c.name])),
    [liveData.categories],
  );
  const roomNumberMap = useMemo(
    () => new Map(liveData.rooms.map((r) => [r.id, r.roomNumber])),
    [liveData.rooms],
  );

  const cutoffTime =
    currentPreview?.cutoffTime ??
    liveData.property?.nightAuditCutoffTime ??
    DEFAULT_NIGHT_AUDIT_CUTOFF_TIME;
  const currentManilaTime = currentPreview?.currentManilaTime ?? '—';
  const isPastCutoff = currentPreview?.isPastCutoff ?? false;

  const noShowCandidates = useMemo(
    () => currentPreview?.noShowCandidates ?? [],
    [currentPreview],
  );
  const unsettledCheckedOuts = useMemo(
    () => currentPreview?.unsettledCheckedOuts ?? [],
    [currentPreview],
  );
  const unsettledTotalCentavos = useMemo(
    () => sumCentavos(unsettledCheckedOuts.map((u) => u.balanceCentavos)),
    [unsettledCheckedOuts],
  );
  const nextBusinessDate = addDays(selectedDate, 1);

  const toggleNoShowCandidate = (bookingId: string) => {
    setSelectedNoShowIds((prev) =>
      prev.includes(bookingId)
        ? prev.filter((id) => id !== bookingId)
        : [...prev, bookingId],
    );
  };

  const handleMarkSingleNoShow = async (bookingId: string, confirmationCode: string) => {
    if (isLocked) return;
    setBusyKey(`noshow:${bookingId}`);
    try {
      await hmsCallables.markNoShowBooking({
        propertyId,
        bookingId,
        idempotencyKey: crypto.randomUUID(),
      });
      toast.success(`Marked ${confirmationCode} as no-show.`);
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleCollectUnsettled = async (
    bookingId: string,
    amountCentavos: number,
  ) => {
    if (isLocked || amountCentavos <= 0) return;
    const methodHint = methodByBooking[bookingId] ?? 'qrph';
    setBusyKey(`pay:${bookingId}`);
    try {
      const session = await hmsCallables.createPaymentSession({
        propertyId,
        targetType: 'booking',
        targetId: bookingId,
        methodHint,
        amountCentavos,
        idempotencyKey: crypto.randomUUID(),
      });
      setGeneratedSessions((prev) => ({ ...prev, [bookingId]: session }));
      toast.success('PayMongo payment link generated.');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleCopyLink = async (url: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        toast.success('Payment link copied.');
      }
    } catch {
      toast.error('Could not copy link.');
    }
  };

  const handleConfirmCloseAudit = async () => {
    if (isLocked) return;
    setBusyKey('closeAudit');
    try {
      const res = await hmsCallables.closeNightAudit({
        propertyId,
        businessDate: selectedDate,
        markNoShowBookingIds: selectedNoShowIds,
        cutoffTime,
        idempotencyKey: closeIdempotencyKey,
      });
      setConfirmCloseOpen(false);
      setCloseIdempotencyKey(crypto.randomUUID());
      setSelectedDate(res.nextBusinessDate);
      toast.success(
        `Closed ${res.closedBusinessDate}. Rolled inventory to ${res.nextBusinessDate}.`,
      );
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const historyDates = useMemo(() => {
    const lockedDates = auditDays
      .filter((d) => d.status === 'locked' && d.businessDate !== activeBusinessDate)
      .slice(0, 7);
    return lockedDates;
  }, [activeBusinessDate, auditDays]);

  return (
    <div className="space-y-6">
      {/* Header & Cutoff / Business Day Selector */}
      <header className="rounded-xl border border-border-card bg-surface p-5 shadow-xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ClipboardCheck className="h-5 w-5 text-brand-ink" aria-hidden="true" />
              <h1 className="text-xl font-bold tracking-tight text-ink">
                Night Audit &amp; Shift Close
              </h1>
              <Badge variant={isLocked ? 'warning' : 'brand'}>
                {isLocked ? 'Locked Day' : 'Open Shift'}
              </Badge>
              {role ? (
                <Badge variant="neutral">Role: {role.replace('_', ' ')}</Badge>
              ) : null}
            </div>
            <p className="text-sm text-ink-muted">
              Guided 4-step Philippine end-of-day audit: no-show cutoff review, unsettled
              checked-out settlement, Daily Flash Z-Reading, and inventory rollover.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-lg border border-border-card bg-surface-subtle px-3 py-2 text-xs font-medium text-ink tabular-nums">
              <Clock className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />
              <span>
                Cutoff {cutoffTime} · Manila {currentManilaTime}
              </span>
              <Badge variant={isPastCutoff ? 'warning' : 'neutral'}>
                {isPastCutoff ? 'Past Cutoff' : 'Before Cutoff'}
              </Badge>
            </div>

            <Button
              variant="secondary"
              size="sm"
              disabled={loadingPreview || busyKey !== null}
              onClick={() => setRefreshNonce((n) => n + 1)}
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', loadingPreview ? 'animate-spin' : '')}
                aria-hidden="true"
              />
              <span>Refresh Audit</span>
            </Button>

            <Button
              variant="primary"
              size="sm"
              disabled={!activeFlash}
              onClick={() => setZReadingOpen(true)}
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Print Daily Flash / Z-Reading</span>
            </Button>
          </div>
        </div>

        {/* Business Day & Locked History Switcher */}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border-divider pt-4">
          <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Business Days:
          </span>
          <button
            type="button"
            onClick={() => {
              setConfirmCloseOpen(false);
              setSelectedDate(activeBusinessDate);
            }}
            className={cn(
              'inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-xs font-semibold tabular-nums transition-[background-color,border-color,box-shadow,transform] duration-150 focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
              selectedDate === activeBusinessDate
                ? 'border-brand-hover bg-brand text-white shadow-xs'
                : 'border-border-strong bg-surface-subtle text-ink hover:border-brand-ink hover:bg-surface-hover',
            )}
          >
            <CalendarCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{activeBusinessDate} · Active</span>
          </button>

          {historyDates.map((day) => {
            const active = selectedDate === day.businessDate;
            return (
              <button
                key={day.businessDate}
                type="button"
                onClick={() => {
                  setConfirmCloseOpen(false);
                  setSelectedDate(day.businessDate);
                }}
                className={cn(
                  'inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-xs font-semibold tabular-nums transition-[background-color,border-color,box-shadow,transform] duration-150 focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
                  active
                    ? 'border-brand-hover bg-brand text-white shadow-xs'
                    : 'border-border-strong bg-surface-subtle text-ink hover:border-brand-ink hover:bg-surface-hover',
                )}
              >
                <Lock className="h-3 w-3" aria-hidden="true" />
                <span>{day.businessDate} · Locked</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Locked Business Day Read-Only Banner */}
      {isLocked ? (
        <div
          role="status"
          className="flex flex-col justify-between gap-3 rounded-xl border border-[#D97706] bg-[#FFFBEB] p-4 text-sm text-[#92400E] dark:border-[#FBBF24] dark:bg-[#78350F] dark:text-[#FDE68A] sm:flex-row sm:items-center"
        >
          <div className="flex items-start gap-2.5">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold tabular-nums">
                Locked Business Day ({selectedDate}): Read-Only Mode
              </p>
              <p className="mt-0.5 text-xs opacity-90">
                Night Audit has closed this day and rolled inventory forward
                {lockedAuditDay?.nextBusinessDate
                  ? ` to ${lockedAuditDay.nextBusinessDate}`
                  : ''}
                . Mutating actions are disabled; you may inspect and re-print the persisted
                Z-Reading sheet.
              </p>
            </div>
          </div>

          {selectedDate !== activeBusinessDate ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setSelectedDate(activeBusinessDate)}
            >
              Return to {activeBusinessDate}
            </Button>
          ) : null}
        </div>
      ) : null}

      {previewError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#DC2626] bg-[#FEF2F2] p-4 text-sm text-[#991B1B] dark:border-[#F87171] dark:bg-[#450A0A] dark:text-[#FCA5A5]"
        >
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{previewError}</span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setRefreshNonce((n) => n + 1)}
          >
            Retry
          </Button>
        </div>
      ) : null}

      {/* Step 1: Arrivals & No-Show Cutoff Check */}
      <section
        aria-labelledby="step-1-heading"
        className="rounded-xl border border-border-card bg-surface p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider pb-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-brand-ink">
              Step 1 of 4
            </p>
            <h2 id="step-1-heading" className="text-base font-semibold text-ink">
              Arrivals &amp; No-Show Cutoff Check
            </h2>
          </div>
          <Badge variant={noShowCandidates.length > 0 ? 'warning' : 'success'}>
            <span className="tabular-nums">
              {noShowCandidates.length} candidate
              {noShowCandidates.length === 1 ? '' : 's'}
            </span>
          </Badge>
        </div>

        {noShowCandidates.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-border-divider bg-surface-subtle p-4 text-sm text-ink-muted">
            <CheckCircle2 className="h-4 w-4 text-[#059669]" aria-hidden="true" />
            <span>No unarrived confirmed bookings pending no-show review.</span>
          </div>
        ) : (
          <ul className="divide-y divide-border-divider rounded-lg border border-border-card bg-surface">
            {noShowCandidates.map((candidate) => {
              const checked = selectedNoShowIds.includes(candidate.bookingId);
              const categoryName =
                categoryNameMap.get(candidate.categoryId) ?? candidate.categoryId;
              const roomNum = candidate.roomId
                ? roomNumberMap.get(candidate.roomId)
                : undefined;

              return (
                <li
                  key={candidate.bookingId}
                  className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      aria-label={`Select ${candidate.guestName} (${candidate.confirmationCode}) for no-show`}
                      checked={checked}
                      disabled={isLocked || busyKey !== null}
                      onChange={() => toggleNoShowCandidate(candidate.bookingId)}
                      className="mt-1 h-4 w-4 rounded border-border-strong accent-brand cursor-pointer disabled:cursor-not-allowed"
                    />
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink">
                          {candidate.guestName}
                        </span>
                        <Badge variant="neutral" className="tabular-nums">
                          {candidate.confirmationCode}
                        </Badge>
                        <Badge variant={candidate.pastCutoff ? 'warning' : 'neutral'}>
                          {candidate.pastCutoff ? 'Past Cutoff' : 'Before Cutoff'}
                        </Badge>
                      </div>
                      <p className="text-xs text-ink-muted tabular-nums">
                        {categoryName} ·{' '}
                        {roomNum ? `Room ${roomNum}` : 'Unassigned'} · Stay{' '}
                        {candidate.checkIn} to {candidate.checkOut}
                      </p>
                      <p className="text-xs text-ink-muted tabular-nums">
                        Total {formatPhpFromCentavos(candidate.totalCentavos)} · Paid{' '}
                        {formatPhpFromCentavos(candidate.paidCentavos)} · Balance{' '}
                        {formatPhpFromCentavos(candidate.balanceCentavos)}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/admin/front-desk?drawer=booking:${candidate.bookingId}`}
                      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border-strong bg-surface-subtle px-3 text-xs font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.06)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px"
                    >
                      <span>Open Folio</span>
                    </Link>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isLocked || busyKey !== null}
                      onClick={() =>
                        void handleMarkSingleNoShow(
                          candidate.bookingId,
                          candidate.confirmationCode,
                        )
                      }
                    >
                      <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {busyKey === `noshow:${candidate.bookingId}`
                          ? 'Marking...'
                          : 'Mark No-Show'}
                      </span>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Step 2: Unsettled Checked-Out Balances */}
      <section
        aria-labelledby="step-2-heading"
        className="rounded-xl border border-border-card bg-surface p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider pb-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-brand-ink">
              Step 2 of 4
            </p>
            <h2 id="step-2-heading" className="text-base font-semibold text-ink">
              Unsettled Checked-Out Balances
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={unsettledCheckedOuts.length > 0 ? 'danger' : 'success'}>
              <span className="tabular-nums">
                {unsettledCheckedOuts.length} unsettled ·{' '}
                {formatPhpFromCentavos(unsettledTotalCentavos)}
              </span>
            </Badge>
          </div>
        </div>

        {unsettledCheckedOuts.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-border-divider bg-surface-subtle p-4 text-sm text-ink-muted">
            <CheckCircle2 className="h-4 w-4 text-[#059669]" aria-hidden="true" />
            <span>All checked-out folios have a ₱0.00 balance.</span>
          </div>
        ) : (
          <ul className="divide-y divide-border-divider rounded-lg border border-border-card bg-surface">
            {unsettledCheckedOuts.map((item) => {
              const method = methodByBooking[item.bookingId] ?? 'qrph';
              const generated = generatedSessions[item.bookingId];
              const roomNum = item.roomId ? roomNumberMap.get(item.roomId) : undefined;

              return (
                <li key={item.bookingId} className="p-4 space-y-3">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-ink">{item.guestName}</span>
                        <Badge variant="neutral" className="tabular-nums">
                          {item.confirmationCode}
                        </Badge>
                        <Badge variant="danger" className="tabular-nums">
                          Balance {formatPhpFromCentavos(item.balanceCentavos)}
                        </Badge>
                      </div>
                      <p className="text-xs text-ink-muted tabular-nums">
                        {roomNum ? `Room ${roomNum} · ` : ''}
                        Stay {item.checkIn} to {item.checkOut} · Total{' '}
                        {formatPhpFromCentavos(item.totalCentavos)} · Paid{' '}
                        {formatPhpFromCentavos(item.paidCentavos)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        aria-label={`PayMongo method for ${item.guestName}`}
                        wrapperClassName="w-44"
                        value={method}
                        disabled={isLocked || busyKey !== null}
                        onChange={(e) =>
                          setMethodByBooking((prev) => ({
                            ...prev,
                            [item.bookingId]: e.target.value as PaymentMethodHint,
                          }))
                        }
                      >
                        {PAYMENT_METHOD_HINTS.map((hint) => (
                          <option key={hint} value={hint}>
                            {METHOD_LABELS[hint]}
                          </option>
                        ))}
                      </Select>

                      <Button
                        variant="primary"
                        size="sm"
                        disabled={isLocked || busyKey !== null}
                        onClick={() =>
                          void handleCollectUnsettled(
                            item.bookingId,
                            item.balanceCentavos,
                          )
                        }
                      >
                        <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {busyKey === `pay:${item.bookingId}`
                            ? 'Generating...'
                            : 'Collect via PayMongo'}
                        </span>
                      </Button>

                      <Link
                        href={`/admin/front-desk?drawer=booking:${item.bookingId}`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border-strong bg-surface-subtle px-3 text-xs font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.06)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px"
                      >
                        <span>Open Folio</span>
                      </Link>
                    </div>
                  </div>

                  {generated ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-card bg-surface-subtle px-3 py-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold text-ink">
                          PayMongo Checkout Link:{' '}
                        </span>
                        <span className="font-mono text-ink-muted break-all tabular-nums">
                          {generated.checkoutUrl}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleCopyLink(generated.checkoutUrl)}
                        >
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copy Link</span>
                        </Button>
                        {showSim ? (
                          <Link
                            href={`/dev/paymongo-simulator/${generated.sessionId}?propertyId=${encodeURIComponent(propertyId)}`}
                            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-brand-hover bg-brand px-3 text-xs font-semibold text-white shadow-[inset_0_-1px_0_rgba(8,30,38,0.28),0_1px_2px_rgba(15,76,92,0.22)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:bg-brand-hover"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Open Payment Simulator</span>
                          </Link>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Step 3: Daily Flash / Shift Z-Reading Preview */}
      <section
        aria-labelledby="step-3-heading"
        className="rounded-xl border border-border-card bg-surface p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider pb-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-brand-ink">
              Step 3 of 4
            </p>
            <h2 id="step-3-heading" className="text-base font-semibold text-ink">
              Daily Flash / Shift Z-Reading Preview
            </h2>
          </div>

          <Button
            variant="secondary"
            size="sm"
            disabled={!activeFlash}
            onClick={() => setZReadingOpen(true)}
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Print Daily Flash / Z-Reading</span>
          </Button>
        </div>

        {!activeFlash ? (
          <p className="text-sm text-ink-muted">
            Loading Daily Flash reconciliation summary...
          </p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-border-card bg-surface-subtle p-3.5">
                <p className="text-xs text-ink-muted">Occupancy</p>
                <p className="mt-1 text-lg font-bold text-ink tabular-nums">
                  {formatBpsPercent(activeFlash.occupancyBps)}
                </p>
                <p className="text-xs text-ink-muted tabular-nums">
                  {activeFlash.occupiedRooms} / {activeFlash.totalPhysicalRooms} rooms
                </p>
              </div>
              <div className="rounded-lg border border-border-card bg-surface-subtle p-3.5">
                <p className="text-xs text-ink-muted">Total Charges</p>
                <p className="mt-1 text-lg font-bold text-ink tabular-nums">
                  {formatPhpFromCentavos(activeFlash.totalChargesCentavos)}
                </p>
                <p className="text-xs text-ink-muted tabular-nums">
                  Room {formatPhpFromCentavos(activeFlash.roomChargesCentavos)}
                </p>
              </div>
              <div className="rounded-lg border border-border-card bg-surface-subtle p-3.5">
                <p className="text-xs text-ink-muted">Net Collections</p>
                <p className="mt-1 text-lg font-bold text-[#065F46] dark:text-[#A7F3D0] tabular-nums">
                  {formatPhpFromCentavos(activeFlash.netCollectionsCentavos)}
                </p>
                <p className="text-xs text-ink-muted tabular-nums">
                  Gross {formatPhpFromCentavos(activeFlash.grossPaymentsCentavos)}
                </p>
              </div>
              <div className="rounded-lg border border-border-card bg-surface-subtle p-3.5">
                <p className="text-xs text-ink-muted">Unsettled Checked-Out</p>
                <p className="mt-1 text-lg font-bold text-ink tabular-nums">
                  {formatPhpFromCentavos(activeFlash.unsettledCheckedOutTotalCentavos)}
                </p>
                <p className="text-xs text-ink-muted tabular-nums">
                  {activeFlash.unsettledCheckedOutCount} folio(s)
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="rounded-lg border border-border-card bg-surface p-4">
                <h3 className="text-xs font-bold uppercase tracking-wide text-ink-muted">
                  Charges &amp; Receivables (PHP)
                </h3>
                <dl className="mt-3 space-y-2 text-sm">
                  <div className="flex justify-between gap-4">
                    <dt className="text-ink-muted">Room Charges</dt>
                    <dd className="font-semibold text-ink tabular-nums">
                      {formatPhpFromCentavos(activeFlash.roomChargesCentavos)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-ink-muted">Folio Extras</dt>
                    <dd className="font-semibold text-ink tabular-nums">
                      {formatPhpFromCentavos(activeFlash.folioExtrasCentavos)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 border-t border-border-divider pt-2 font-bold">
                    <dt className="text-ink">Total Charges</dt>
                    <dd className="text-ink tabular-nums">
                      {formatPhpFromCentavos(activeFlash.totalChargesCentavos)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 pt-1 text-xs">
                    <dt className="text-ink-muted">Open Receivables (All Open)</dt>
                    <dd className="font-semibold text-ink tabular-nums">
                      {formatPhpFromCentavos(activeFlash.openReceivablesCentavos)}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-lg border border-border-card bg-surface p-4">
                <h3 className="text-xs font-bold uppercase tracking-wide text-ink-muted">
                  PayMongo Method Breakdown
                </h3>
                <dl className="mt-3 space-y-1.5 text-sm">
                  <div className="flex justify-between gap-4">
                    <dt className="text-ink-muted">QR Ph</dt>
                    <dd className="font-medium text-ink tabular-nums">
                      {formatPhpFromCentavos(activeFlash.paymentsByMethod.qrph)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-ink-muted">GCash</dt>
                    <dd className="font-medium text-ink tabular-nums">
                      {formatPhpFromCentavos(activeFlash.paymentsByMethod.gcash)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-ink-muted">Maya</dt>
                    <dd className="font-medium text-ink tabular-nums">
                      {formatPhpFromCentavos(activeFlash.paymentsByMethod.maya)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-ink-muted">Card</dt>
                    <dd className="font-medium text-ink tabular-nums">
                      {formatPhpFromCentavos(activeFlash.paymentsByMethod.card)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-ink-muted">Checkout</dt>
                    <dd className="font-medium text-ink tabular-nums">
                      {formatPhpFromCentavos(activeFlash.paymentsByMethod.checkout_session)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 border-t border-border-divider pt-2">
                    <dt className="text-ink-muted">Gross Payments</dt>
                    <dd className="font-semibold text-ink tabular-nums">
                      {formatPhpFromCentavos(activeFlash.grossPaymentsCentavos)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-ink-muted">Refunds</dt>
                    <dd className="font-semibold text-ink tabular-nums">
                      -{formatPhpFromCentavos(activeFlash.refundsCentavos)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4 border-t border-border-divider pt-2 font-bold">
                    <dt className="text-ink">Net Collections</dt>
                    <dd className="text-[#065F46] dark:text-[#A7F3D0] tabular-nums">
                      {formatPhpFromCentavos(activeFlash.netCollectionsCentavos)}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Step 4: Inventory Rollover & Lock Business Day */}
      <section
        aria-labelledby="step-4-heading"
        className="rounded-xl border border-border-card bg-surface p-5 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider pb-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-brand-ink">
              Step 4 of 4
            </p>
            <h2 id="step-4-heading" className="text-base font-semibold text-ink">
              Inventory Rollover &amp; Lock Business Day
            </h2>
          </div>
          <Badge variant={isLocked ? 'warning' : 'neutral'} className="tabular-nums">
            {selectedDate} → {nextBusinessDate}
          </Badge>
        </div>

        {isLocked ? (
          <div className="flex flex-col justify-between gap-3 rounded-lg border border-border-card bg-surface-subtle p-4 sm:flex-row sm:items-center">
            <div className="space-y-1 text-xs text-ink-muted tabular-nums">
              <p className="text-sm font-semibold text-ink">
                Business day {selectedDate} is locked.
              </p>
              <p>
                Rollover materialized {lockedAuditDay?.rolloverMaterializedDocs ?? 0} availability
                docs · Next business day: {lockedAuditDay?.nextBusinessDate ?? nextBusinessDate}
              </p>
            </div>
            <Button variant="secondary" disabled>
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>Business Day Locked</span>
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-col justify-between gap-3 rounded-lg border border-border-card bg-surface-subtle p-4 sm:flex-row sm:items-center">
              <div className="space-y-1 text-xs text-ink-muted tabular-nums">
                <p className="text-sm font-semibold text-ink">
                  Ready to close {selectedDate} and roll inventory to {nextBusinessDate}
                </p>
                <p>
                  No-shows selected for batch marking: {selectedNoShowIds.length} · Unsettled
                  checked-out folios: {unsettledCheckedOuts.length} (
                  {formatPhpFromCentavos(unsettledTotalCentavos)})
                </p>
              </div>
              <Button
                variant="primary"
                disabled={busyKey !== null || loadingPreview}
                onClick={() => setConfirmCloseOpen(true)}
              >
                <Lock className="h-4 w-4" aria-hidden="true" />
                <span>Close Business Day &amp; Roll Inventory</span>
              </Button>
            </div>

            {confirmCloseOpen ? (
              <div
                role="region"
                aria-label="Confirm Night Audit Shift Close"
                className="rounded-lg border-2 border-brand bg-brand-soft p-4 space-y-3"
              >
                <div className="flex items-start gap-2.5 text-sm text-ink">
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-brand-ink"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="font-semibold">
                      Confirm Shift Close &amp; Rollover ({selectedDate} → {nextBusinessDate})
                    </p>
                    <p className="text-xs text-ink-muted tabular-nums">
                      This will mark {selectedNoShowIds.length} selected arrival(s) as no-show,
                      record {unsettledCheckedOuts.length} unsettled checked-out balance(s) (
                      {formatPhpFromCentavos(unsettledTotalCentavos)}), materialize 90-day
                      availability, advance the business date, and permanently lock {selectedDate}.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busyKey === 'closeAudit'}
                    onClick={() => setConfirmCloseOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busyKey === 'closeAudit'}
                    onClick={() => void handleConfirmCloseAudit()}
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {busyKey === 'closeAudit'
                        ? 'Closing & Locking...'
                        : 'Confirm Close & Lock Day'}
                    </span>
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </section>

      <ZReadingModal
        open={zReadingOpen}
        onOpenChange={setZReadingOpen}
        flash={activeFlash}
        status={isLocked ? 'locked' : 'open'}
        closedByUid={lockedAuditDay?.closedByUid}
      />
    </div>
  );
}
