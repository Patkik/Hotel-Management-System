'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { CheckCircle2, CreditCard, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import {
  formatPhpFromCentavos,
  type GetDevPaymentSessionResponse,
} from '@hms/domain';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

function SimulatorContent() {
  const params = useParams<{ sessionId: string }>();
  const searchParams = useSearchParams();
  const sessionId = params?.sessionId ?? '';
  const propertyId = searchParams.get('propertyId') ?? undefined;

  const [session, setSession] = useState<GetDevPaymentSessionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [simulating, setSimulating] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await hmsCallables.getDevPaymentSession({
        sessionId,
        propertyId,
      });
      setSession(data);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [propertyId, sessionId]);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  const handleSimulate = async (
    eventType: 'checkout_session.payment.paid' | 'payment.failed',
  ) => {
    if (!session) return;
    setSimulating(eventType);
    try {
      const res = await hmsCallables.simulatePaymongoWebhook({
        sessionId: session.sessionId,
        propertyId: session.propertyId,
        eventType,
      });
      toast.success(`Simulated ${eventType} (${res.status}).`);
      await loadSession();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSimulating(null);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#FAF9F7] p-4">
      <div className="w-full max-w-lg rounded-xl border border-[#E5E7EB] bg-white p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0F4C5C] text-white">
              <CreditCard className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-base font-semibold text-[#111827]">
                PayMongo API v2 Sandbox Simulator
              </h1>
              <p className="text-xs text-[#4B5563]">
                Emulator-only webhook simulator for checkout & QR Ph sessions
              </p>
            </div>
          </div>
          {session ? (
            <Badge
              variant={
                session.status === 'paid'
                  ? 'success'
                  : session.status === 'failed'
                    ? 'danger'
                    : 'warning'
              }
            >
              {session.status}
            </Badge>
          ) : null}
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-[#4B5563]">
            Loading PayMongo session...
          </p>
        ) : error ? (
          <div
            role="alert"
            className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#991B1B]"
          >
            {error}
          </div>
        ) : session ? (
          <>
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-[#E5E7EB] bg-[#FAF9F7] p-4 text-sm">
              <div>
                <span className="text-xs text-[#4B5563]">Amount (PHP)</span>
                <p className="mt-0.5 text-lg font-semibold text-[#111827] tabular-nums">
                  {formatPhpFromCentavos(session.amountCentavos)}
                </p>
              </div>
              <div>
                <span className="text-xs text-[#4B5563]">Method Hint</span>
                <p className="mt-0.5 font-medium text-[#111827]">
                  {session.methodHint}
                </p>
              </div>
              <div>
                <span className="text-xs text-[#4B5563]">Target</span>
                <p className="mt-0.5 font-medium text-[#111827] tabular-nums">
                  {session.targetType}: {session.targetId}
                </p>
              </div>
              <div>
                <span className="text-xs text-[#4B5563]">Session ID</span>
                <p className="mt-0.5 truncate font-mono text-xs text-[#4B5563]">
                  {session.sessionId}
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-2.5 sm:flex-row">
              <Button
                variant="primary"
                size="lg"
                className="flex-1"
                disabled={simulating !== null || session.status === 'paid'}
                onClick={() => void handleSimulate('checkout_session.payment.paid')}
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>
                  {simulating === 'checkout_session.payment.paid'
                    ? 'Simulating Paid...'
                    : 'Simulate Payment Paid'}
                </span>
              </Button>
              <Button
                variant="danger"
                size="lg"
                className="flex-1"
                disabled={simulating !== null || session.status === 'paid'}
                onClick={() => void handleSimulate('payment.failed')}
              >
                <XCircle className="h-4 w-4" aria-hidden="true" />
                <span>
                  {simulating === 'payment.failed'
                    ? 'Simulating Failed...'
                    : 'Simulate Payment Failed'}
                </span>
              </Button>
            </div>
          </>
        ) : null}

        <div className="flex items-center justify-between border-t border-[#E5E7EB] pt-4 text-xs">
          <Link
            href="/admin/holds"
            className="font-medium text-[#0F4C5C] hover:underline"
          >
            Back to Holds Board
          </Link>
          <Link
            href="/admin/front-desk"
            className="font-medium text-[#0F4C5C] hover:underline"
          >
            Back to Front Desk
          </Link>
        </div>
      </div>
    </main>
  );
}

export default function PaymongoSimulatorPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#FAF9F7] text-sm text-[#4B5563]">
          Loading simulator...
        </div>
      }
    >
      <SimulatorContent />
    </Suspense>
  );
}
