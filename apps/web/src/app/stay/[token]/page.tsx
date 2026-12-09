'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Hotel } from 'lucide-react';
import { toast } from 'sonner';
import {
  formatPhpFromCentavos,
  PAYMENT_METHOD_HINTS,
  type CreatePublicStayPaymentSessionResponse,
  type GetPublicStayResponse,
  type PaymentMethodHint,
} from '@hms/domain';
import { hmsCallables } from '@/lib/callables';
import { isEmulatorMode } from '@/lib/firebase';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';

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

  const loadStay = useCallback(async () => {
    if (!stayToken) return;
    setLoading(true);
    setError(null);
    try {
      const data = await hmsCallables.getPublicStayByToken({
        stayToken,
        propertyId,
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

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#FAF9F7] p-4">
      <div className="w-full max-w-lg rounded-xl border border-[#E5E7EB] bg-white p-6 space-y-5">
        <div className="flex items-center gap-3 border-b border-[#E5E7EB] pb-4">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0F4C5C] text-white">
            <Hotel className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-lg font-semibold text-[#111827]">
              {stay?.propertyName ?? 'Guest Stay Summary'}
            </h1>
            <p className="text-xs text-[#4B5563]">
              Reservation details & PayMongo online balance settlement
            </p>
          </div>
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-[#4B5563]">
            Loading reservation details...
          </p>
        ) : error ? (
          <div
            role="alert"
            className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#991B1B]"
          >
            {error}
          </div>
        ) : stay ? (
          <>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-[#4B5563]">Confirmation Code</p>
                <p className="text-lg font-bold text-[#111827] tabular-nums">
                  {stay.confirmationCode}
                </p>
              </div>
              <div className="flex gap-2">
                <Badge variant="brand">{stay.status.replace('_', ' ')}</Badge>
                <Badge
                  variant={stay.paymentStatus === 'paid' ? 'success' : 'warning'}
                >
                  {stay.paymentStatus.replace('_', ' ')}
                </Badge>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-[#E5E7EB] bg-[#FAF9F7] p-4 text-sm">
              <div>
                <span className="text-xs text-[#4B5563]">Guest</span>
                <p className="mt-0.5 font-medium">{stay.guestName}</p>
              </div>
              <div>
                <span className="text-xs text-[#4B5563]">Room Category</span>
                <p className="mt-0.5 font-medium">{stay.categoryName}</p>
              </div>
              <div>
                <span className="text-xs text-[#4B5563]">Check-in</span>
                <p className="mt-0.5 font-medium tabular-nums">{stay.checkIn}</p>
              </div>
              <div>
                <span className="text-xs text-[#4B5563]">Check-out</span>
                <p className="mt-0.5 font-medium tabular-nums">{stay.checkOut}</p>
              </div>
            </div>

            <div className="rounded-lg border border-[#E5E7EB] bg-white p-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <span>Total Stay ({stay.nights} nights)</span>
                <span className="font-semibold tabular-nums">
                  {formatPhpFromCentavos(stay.totalCentavos)}
                </span>
              </div>
              <div className="flex justify-between text-[#065F46]">
                <span>Paid</span>
                <span className="font-semibold tabular-nums">
                  {formatPhpFromCentavos(stay.paidCentavos)}
                </span>
              </div>
              <div className="flex justify-between border-t border-[#E5E7EB] pt-2 font-semibold">
                <span>Balance Due</span>
                <span className="tabular-nums">
                  {formatPhpFromCentavos(stay.balanceCentavos)}
                </span>
              </div>
            </div>

            {stay.balanceCentavos > 0 ? (
              <div className="space-y-3 rounded-lg border border-[#E5E7EB] bg-[#FAF9F7] p-4">
                <div>
                  <Label htmlFor="stay-pay-method">Payment Method (PayMongo)</Label>
                  <select
                    id="stay-pay-method"
                    value={methodHint}
                    onChange={(e) =>
                      setMethodHint(e.target.value as PaymentMethodHint)
                    }
                    className="mt-1.5 h-9 w-full rounded-md border border-[#E5E7EB] bg-white px-2.5 text-sm"
                  >
                    {PAYMENT_METHOD_HINTS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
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
                  <div className="flex flex-wrap items-center gap-2 pt-2 text-xs">
                    <a
                      href={paymentResult.checkoutUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-[#0F4C5C] underline"
                    >
                      Proceed to PayMongo Checkout
                    </a>
                    {isEmulatorMode() ? (
                      <Link
                        href={`/dev/paymongo-simulator/${paymentResult.sessionId}?propertyId=${encodeURIComponent(stay.propertyId)}`}
                        className="font-semibold text-[#0F4C5C] underline"
                      >
                        Open Emulator Simulator
                      </Link>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </main>
  );
}

export default function PublicStayPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#FAF9F7] text-sm text-[#4B5563]">
          Loading reservation...
        </div>
      }
    >
      <StayPortalContent />
    </Suspense>
  );
}
