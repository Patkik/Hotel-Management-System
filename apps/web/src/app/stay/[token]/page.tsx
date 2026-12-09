'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Clock, Hotel, Printer, ReceiptText, RefreshCw, UtensilsCrossed } from 'lucide-react';
import { toast } from 'sonner';
import {
  buildPublicStayReceipt,
  formatPhpFromCentavos,
  PAYMENT_METHOD_HINTS,
  type CreatePublicStayPaymentSessionResponse,
  type GetPublicStayResponse,
  type PaymentMethodHint,
  type TransactionReceiptDto,
} from '@hms/domain';
import { hmsCallables } from '@/lib/callables';
import { isEmulatorMode } from '@/lib/firebase';
import { getErrorMessage, PLACEMENT_TAG_LABELS } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { LocaleToggle } from '@/components/i18n/LocaleProvider';
import { ReceiptModal } from '@/components/receipts/ReceiptModal';
import { StayPortalExtrasPanel } from '@/components/stay/StayPortalExtrasPanel';

function formatManilaDateTime(ms: number | null): string {
  if (ms == null) return 'Pending';
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ms));
}

function StayPortalContent() {
  const params = useParams<{ token: string }>();
  const searchParams = useSearchParams();
  const stayToken = params?.token ?? '';
  const propertyId = searchParams.get('propertyId') ?? undefined;

  const [stay, setStay] = useState<GetPublicStayResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [methodHint, setMethodHint] = useState<PaymentMethodHint>('qrph');
  const [paying, setPaying] = useState(false);
  const [paymentResult, setPaymentResult] =
    useState<CreatePublicStayPaymentSessionResponse | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelIdemKey] = useState(() => crypto.randomUUID());
  const [refundNotice, setRefundNotice] = useState(false);
  const [activeReceipt, setActiveReceipt] = useState<TransactionReceiptDto | null>(
    null,
  );
  const [rsCart, setRsCart] = useState<Record<string, number>>({});
  const [rsSettlement, setRsSettlement] = useState<'charge_to_room' | 'paymongo'>(
    'charge_to_room',
  );
  const [rsNotes, setRsNotes] = useState('');
  const [submittingRs, setSubmittingRs] = useState(false);
  const [requestingTrayOrderId, setRequestingTrayOrderId] = useState<string | null>(null);

  const loadStay = useCallback(async () => {
    if (!stayToken) return;
    setLoading(true);
    setError(null);
    try {
      const data = await hmsCallables.getPublicStayByToken({
        stayToken,
        ...(propertyId ? { propertyId } : {}),
      });
      setStay(data);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [propertyId, stayToken]);

  useEffect(() => {
    void loadStay();
  }, [loadStay]);

  const handlePayBalance = async () => {
    if (!stay) return;
    setPaying(true);
    try {
      const res = await hmsCallables.createPublicStayPaymentSession({
        propertyId: stay.propertyId,
        stayToken,
        methodHint,
        idempotencyKey,
      });
      setPaymentResult(res);
      setIdempotencyKey(crypto.randomUUID());
      toast.success('PayMongo payment link ready.');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setPaying(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!stay) return;
    setCancelling(true);
    try {
      const res = await hmsCallables.cancelPublicStayByToken({
        propertyId: stay.propertyId,
        stayToken,
        idempotencyKey: cancelIdemKey,
      });
      try {
        await fetch('/api/public/storefront/revalidate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ propertyId: stay.propertyId }),
        });
      } catch {
        // non-fatal cache purge
      }
      setConfirmingCancel(false);
      setRefundNotice(res.refundRequired);
      toast.success(`Reservation ${res.confirmationCode} cancelled.`);
      await loadStay();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setCancelling(false);
    }
  };

  const canPayBalance =
    stay !== null &&
    stay.balanceCentavos > 0 &&
    stay.status !== 'cancelled' &&
    stay.status !== 'no_show' &&
    stay.status !== 'checked_out';

  const rsCartTotalCentavos = (stay?.roomServiceMenu ?? []).reduce(
    (sum, item) => sum + item.priceCentavos * (rsCart[item.id] ?? 0),
    0,
  );
  const rsItemCount = Object.values(rsCart).reduce((s, q) => s + q, 0);

  const handlePlaceRoomService = async () => {
    if (!stay || rsItemCount === 0) return;
    setSubmittingRs(true);
    try {
      const items = Object.entries(rsCart)
        .filter(([, q]) => q > 0)
        .map(([menuItemId, quantity]) => ({ menuItemId, quantity }));
      const res = await hmsCallables.createPublicRoomServiceOrder({
        propertyId: stay.propertyId,
        stayToken,
        settlementMode: rsSettlement,
        ...(rsSettlement === 'paymongo' ? { methodHint } : {}),
        items,
        ...(rsNotes.trim() ? { notes: rsNotes.trim() } : {}),
        idempotencyKey: crypto.randomUUID(),
      });
      setRsCart({});
      setRsNotes('');
      toast.success(`In-Room Dining order ${res.order.orderNumber} sent to kitchen.`);
      await loadStay();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSubmittingRs(false);
    }
  };

  const handleRequestTrayPickup = async (orderId: string) => {
    if (!stay) return;
    setRequestingTrayOrderId(orderId);
    try {
      await hmsCallables.requestPublicTrayPickup({
        propertyId: stay.propertyId,
        stayToken,
        orderId,
      });
      toast.success('Tray pickup requested. Our attendant will collect it shortly.');
      await loadStay();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setRequestingTrayOrderId(null);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-4 text-ink">
      <div className="w-full max-w-lg rounded-xl border border-border-card bg-surface p-5 sm:p-6 space-y-5 shadow-xs">
        <header className="flex items-center justify-between gap-3 border-b border-border-divider pb-4">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              aria-label="Casa Mabini home"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-brand-hover bg-brand text-white transition-[background-color,transform] duration-150 hover:bg-brand-hover active:translate-y-px"
            >
              <Hotel className="h-5 w-5" aria-hidden="true" />
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold text-ink">
                {stay?.propertyName ?? 'Guest Stay Summary'}
              </h1>
              <p className="text-xs text-ink-muted">
                Reservation details &amp; PayMongo online balance settlement
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {stay ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Refresh stay status"
                onClick={() => void loadStay()}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
              </Button>
            ) : null}
            <LocaleToggle />
            <ThemeToggle compact />
          </div>
        </header>

        {loading ? (
          <p className="py-6 text-center text-sm text-ink-muted">
            Loading reservation details...
          </p>
        ) : error ? (
          <div
            role="alert"
            className="rounded-lg border border-[#DC2626] bg-[#FEF2F2] p-4 text-sm text-[#991B1B] dark:border-[#F87171] dark:bg-[#450A0A] dark:text-[#FCA5A5]"
          >
            {error}
          </div>
        ) : stay ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs text-ink-muted">Confirmation Code</p>
                <p className="text-lg font-bold text-ink tabular-nums">
                  {stay.confirmationCode}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="brand">{stay.status.replace('_', ' ')}</Badge>
                <Badge
                  variant={stay.paymentStatus === 'paid' ? 'success' : 'warning'}
                >
                  {stay.paymentStatus.replace('_', ' ')}
                </Badge>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-border-divider bg-surface-subtle p-4 text-sm">
              <div>
                <span className="text-xs text-ink-muted">Guest</span>
                <p className="mt-0.5 font-medium text-ink">{stay.guestName}</p>
              </div>
              <div>
                <span className="text-xs text-ink-muted">Room Category</span>
                <p className="mt-0.5 font-medium text-ink">{stay.categoryName}</p>
              </div>
              <div>
                <span className="text-xs text-ink-muted">Check-in</span>
                <p className="mt-0.5 font-medium text-ink tabular-nums">
                  {stay.checkIn}
                </p>
              </div>
              <div>
                <span className="text-xs text-ink-muted">Check-out</span>
                <p className="mt-0.5 font-medium text-ink tabular-nums">
                  {stay.checkOut}
                </p>
              </div>
              <div>
                <span className="text-xs text-ink-muted">Party</span>
                <p className="mt-0.5 font-medium text-ink tabular-nums">
                  {stay.adults} {stay.adults === 1 ? 'adult' : 'adults'}
                  {stay.children > 0 ? `, ${stay.children} children` : ''}
                </p>
              </div>
              <div>
                <span className="text-xs text-ink-muted">Check-in / Out Policy</span>
                <p className="mt-0.5 flex items-center gap-1 text-xs font-medium text-ink tabular-nums">
                  <Clock className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />
                  <span>
                    {stay.checkInTime} / {stay.checkOutTime}
                  </span>
                </p>
              </div>
            </div>

            {stay.placementPreference.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-ink-muted">Requested Preferences:</span>
                {stay.placementPreference.map((tag) => (
                  <Badge key={tag} variant="neutral">
                    {PLACEMENT_TAG_LABELS[tag]}
                  </Badge>
                ))}
              </div>
            ) : null}

            <div className="rounded-lg border border-border-card bg-surface p-4 space-y-2 text-sm">
              <div className="flex justify-between gap-2 text-ink">
                <span>Total Stay ({stay.nights} nights)</span>
                <span className="font-semibold tabular-nums">
                  {formatPhpFromCentavos(stay.totalCentavos)}
                </span>
              </div>
              {stay.folioExtras && stay.folioExtras.length > 0 ? (
                <div className="space-y-1.5 border-t border-border-divider pt-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    Extras &amp; Incidentals
                  </p>
                  <ul className="space-y-1 text-xs">
                    {stay.folioExtras.map((extra) => (
                      <li
                        key={extra.id}
                        className="flex items-baseline justify-between gap-2 text-ink"
                      >
                        <span>
                          {extra.label}{' '}
                          <span className="text-ink-muted tabular-nums">
                            ({extra.quantity} × {formatPhpFromCentavos(extra.unitPriceCentavos)})
                          </span>
                        </span>
                        <span className="font-medium tabular-nums">
                          {formatPhpFromCentavos(extra.totalCentavos)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="flex justify-between gap-2 text-[#065F46] dark:text-[#A7F3D0]">
                <span>Paid</span>
                <span className="font-semibold tabular-nums">
                  {formatPhpFromCentavos(stay.paidCentavos)}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-t border-border-divider pt-2 font-semibold text-ink">
                <span>Balance Due</span>
                <span className="tabular-nums">
                  {formatPhpFromCentavos(stay.balanceCentavos)}
                </span>
              </div>
              <div className="border-t border-border-divider pt-3">
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  onClick={() => setActiveReceipt(buildPublicStayReceipt(stay))}
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span>Print Stay Receipt</span>
                </Button>
              </div>
            </div>

            {/* PayMongo Payment Ledger */}
            <section aria-label="PayMongo payment ledger" className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                PayMongo Payment Ledger
              </h2>
              {stay.payments.length === 0 ? (
                <p className="rounded-lg border border-border-card bg-surface-subtle px-3 py-2.5 text-xs text-ink-muted">
                  No PayMongo payments recorded yet.
                </p>
              ) : (
                <ul className="divide-y divide-border-divider rounded-lg border border-border-card bg-surface-subtle">
                  {stay.payments.map((entry) => (
                    <li
                      key={entry.sessionId}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <Badge
                          variant={
                            entry.status === 'paid'
                              ? 'success'
                              : entry.status === 'failed'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {entry.status}
                        </Badge>
                        <span className="font-medium text-ink">
                          {entry.methodHint}
                        </span>
                        <span className="text-ink-muted tabular-nums">
                          {formatManilaDateTime(entry.paidAtMs ?? entry.createdAtMs)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-ink tabular-nums">
                          {formatPhpFromCentavos(entry.amountCentavos)}
                        </span>
                        {entry.status === 'paid' ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            aria-label={`Receipt for ${entry.methodHint} payment`}
                            onClick={() =>
                              setActiveReceipt(
                                buildPublicStayReceipt(stay, { paymentEntry: entry }),
                              )
                            }
                          >
                            <ReceiptText className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Receipt</span>
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {stay.status === 'pending_payment' && stay.paymentExpiresAtMs ? (
              <div
                role="status"
                className="rounded-lg border border-[#D97706] bg-[#FFFBEB] p-3 text-xs text-[#92400E] dark:border-[#FBBF24] dark:bg-[#78350F] dark:text-[#FDE68A]"
              >
                Unpaid reservation hold expires on{' '}
                <span className="font-semibold tabular-nums">
                  {formatManilaDateTime(stay.paymentExpiresAtMs)}
                </span>{' '}
                (Manila time). Complete PayMongo payment before expiry to keep your room category.
              </div>
            ) : null}

            {stay.freeCancelDeadlineMs ? (
              <p className="text-xs text-ink-muted tabular-nums">
                Cancellation Policy:{' '}
                {stay.canCancel
                  ? `Self-service cancellation available (free cancel cutoff ${formatManilaDateTime(stay.freeCancelDeadlineMs)}).`
                  : `Free cancellation cutoff has passed or non-refundable rate plan applies (${formatManilaDateTime(stay.freeCancelDeadlineMs)}).`}
              </p>
            ) : null}

            {refundNotice || (stay.status === 'cancelled' && stay.paidCentavos > 0) ? (
              <div
                role="status"
                className="rounded-lg border border-[#D97706] bg-[#FFFBEB] p-3 text-xs text-[#92400E] dark:border-[#FBBF24] dark:bg-[#78350F] dark:text-[#FDE68A]"
              >
                This booking was cancelled with {formatPhpFromCentavos(stay.paidCentavos)} paid via PayMongo. Front Desk will process your PayMongo refund.
              </div>
            ) : null}

            {stay.inRoomDiningEnabled && (stay.roomServiceMenu?.length ?? 0) > 0 ? (
              <section
                aria-label="In-Room Dining"
                className="space-y-3 rounded-lg border border-border-card bg-surface-subtle p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <UtensilsCrossed className="h-4 w-4 text-brand-ink" aria-hidden="true" />
                    <h2 className="text-sm font-semibold text-ink">
                      In-Room Dining (Room Service)
                    </h2>
                  </div>
                  <Badge variant="brand" className="tabular-nums">
                    {rsItemCount} selected
                  </Badge>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {(stay.roomServiceMenu ?? []).slice(0, 8).map((item) => {
                    const qty = rsCart[item.id] ?? 0;
                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-md border border-border-card bg-surface p-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-ink">{item.name}</p>
                          <p className="text-[11px] text-ink-muted tabular-nums">
                            {formatPhpFromCentavos(item.priceCentavos)} · {item.prepMinutes}m
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {qty > 0 ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                setRsCart((prev) => ({
                                  ...prev,
                                  [item.id]: Math.max(0, (prev[item.id] ?? 0) - 1),
                                }))
                              }
                            >
                              -
                            </Button>
                          ) : null}
                          {qty > 0 ? (
                            <span className="min-w-4 text-center font-semibold tabular-nums">
                              {qty}
                            </span>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              setRsCart((prev) => ({
                                ...prev,
                                [item.id]: Math.min(20, (prev[item.id] ?? 0) + 1),
                              }))
                            }
                          >
                            +
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="rs-settlement">Billing Option</Label>
                    <Select
                      id="rs-settlement"
                      value={rsSettlement}
                      onChange={(e) =>
                        setRsSettlement(e.target.value as 'charge_to_room' | 'paymongo')
                      }
                      wrapperClassName="mt-1"
                    >
                      <option value="charge_to_room">Charge to Stay Folio</option>
                      <option value="paymongo">Pay Online via PayMongo</option>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="rs-notes">Dietary / Delivery Notes</Label>
                    <input
                      id="rs-notes"
                      type="text"
                      value={rsNotes}
                      onChange={(e) => setRsNotes(e.target.value)}
                      placeholder="Extra garlic rice, leave at door"
                      className="mt-1 h-9 w-full rounded-md border border-border-strong bg-surface px-2.5 text-xs text-ink"
                    />
                  </div>
                </div>

                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  className="w-full"
                  disabled={submittingRs || rsItemCount === 0}
                  onClick={() => void handlePlaceRoomService()}
                >
                  {submittingRs
                    ? 'Sending Order...'
                    : `Order Room Service (${formatPhpFromCentavos(rsCartTotalCentavos)})`}
                </Button>

                {(stay.fnbOrders?.length ?? 0) > 0 ? (
                  <div className="space-y-2 border-t border-border-divider pt-3">
                    <p className="text-xs font-semibold text-ink">Your Dining Orders</p>
                    {(stay.fnbOrders ?? []).map((ord) => (
                      <div
                        key={ord.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-card bg-surface px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-ink tabular-nums">
                            {ord.orderNumber}
                          </span>{' '}
                          <Badge variant="neutral">{ord.status}</Badge>
                          <p className="text-[11px] text-ink-muted tabular-nums">
                            {formatPhpFromCentavos(ord.totalCentavos)} ·{' '}
                            {ord.items.map((i) => `${i.quantity}x ${i.name}`).join(', ')}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {ord.checkoutUrl && ord.paymentStatus !== 'paid' ? (
                            <Link
                              href={ord.checkoutUrl}
                              className="font-semibold text-brand-ink underline"
                            >
                              Pay Now
                            </Link>
                          ) : null}
                          {ord.status === 'served' &&
                          !ord.trayPickupRequested &&
                          !ord.trayCollected ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={requestingTrayOrderId === ord.id}
                              onClick={() => void handleRequestTrayPickup(ord.id)}
                            >
                              Request Tray Pickup
                            </Button>
                          ) : ord.trayPickupRequested ? (
                            <Badge variant="warning">Tray Pickup Requested</Badge>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}

            {canPayBalance ? (
              <div className="space-y-3 rounded-lg border border-border-card bg-surface-subtle p-4">
                <div>
                  <Label htmlFor="stay-pay-method">Payment Method (PayMongo)</Label>
                  <Select
                    id="stay-pay-method"
                    value={methodHint}
                    onChange={(e) =>
                      setMethodHint(e.target.value as PaymentMethodHint)
                    }
                    wrapperClassName="mt-1.5"
                  >
                    {PAYMENT_METHOD_HINTS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </Select>
                </div>

                <Button
                  variant="primary"
                  size="lg"
                  className="w-full"
                  disabled={paying}
                  onClick={() => void handlePayBalance()}
                >
                  {paying
                    ? 'Preparing PayMongo Link...'
                    : `Pay Balance (${formatPhpFromCentavos(stay.balanceCentavos)})`}
                </Button>

                {paymentResult ? (
                  <div className="flex flex-wrap items-center gap-3 pt-2 text-xs">
                    {paymentResult.checkoutUrl.startsWith('/') ? (
                      <Link
                        href={paymentResult.checkoutUrl}
                        className="font-semibold text-brand-ink underline"
                      >
                        Proceed to PayMongo Checkout
                      </Link>
                    ) : (
                      <a
                        href={paymentResult.checkoutUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold text-brand-ink underline"
                      >
                        Proceed to PayMongo Checkout
                      </a>
                    )}
                    {isEmulatorMode() ? (
                      <Link
                        href={`/dev/paymongo-simulator/${paymentResult.sessionId}?propertyId=${encodeURIComponent(stay.propertyId)}&returnTo=${encodeURIComponent(`/stay/${stayToken}?propertyId=${encodeURIComponent(stay.propertyId)}`)}`}
                        className="font-semibold text-brand-ink underline"
                      >
                        Open Emulator Simulator
                      </Link>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            <StayPortalExtrasPanel
              stay={stay}
              stayToken={stayToken}
              onRefresh={loadStay}
            />

            {stay.canCancel ? (
              <div className="border-t border-border-divider pt-4">
                {!confirmingCancel ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setConfirmingCancel(true)}
                  >
                    Cancel Reservation
                  </Button>
                ) : (
                  <div className="space-y-2 rounded-lg border border-[#DC2626] bg-[#FEF2F2] p-3 dark:border-[#F87171] dark:bg-[#450A0A]">
                    <p className="text-xs font-medium text-[#991B1B] dark:text-[#FCA5A5]">
                      Are you sure you want to cancel reservation {stay.confirmationCode}?
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={cancelling}
                        onClick={() => void handleConfirmCancel()}
                      >
                        {cancelling ? 'Cancelling...' : 'Confirm Cancellation'}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={cancelling}
                        onClick={() => setConfirmingCancel(false)}
                      >
                        Keep Reservation
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-divider pt-3 text-xs">
          <Link href="/book" className="font-semibold text-brand-ink hover:underline">
            Book Another Stay
          </Link>
          <Link href="/" className="font-semibold text-ink-muted hover:text-brand-ink hover:underline">
            Casa Mabini Home
          </Link>
        </div>
      </div>

      <ReceiptModal
        open={activeReceipt !== null}
        onOpenChange={(open) => {
          if (!open) setActiveReceipt(null);
        }}
        receipt={activeReceipt}
      />
    </main>
  );
}

export default function PublicStayPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-canvas text-sm text-ink-muted">
          Loading reservation...
        </div>
      }
    >
      <StayPortalContent />
    </Suspense>
  );
}
