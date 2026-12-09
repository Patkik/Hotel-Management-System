'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { CheckCircle2, CreditCard, Printer, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import {
  buildDevSessionReceipt,
  formatPhpFromCentavos,
  type GetDevPaymentSessionResponse,
  type TransactionReceiptDto,
} from '@hms/domain';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { ReceiptModal } from '@/components/receipts/ReceiptModal';

function SimulatorContent() {
  const params = useParams<{ sessionId: string }>();
  const searchParams = useSearchParams();
  const sessionId = params?.sessionId ?? '';
  const propertyId = searchParams.get('propertyId') ?? undefined;
  const rawReturnTo = searchParams.get('returnTo');
  const safeReturnTo =
    rawReturnTo && rawReturnTo.startsWith('/') && !rawReturnTo.startsWith('//')
      ? rawReturnTo
      : null;

  const [session, setSession] = useState<GetDevPaymentSessionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [simulating, setSimulating] = useState<string | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<TransactionReceiptDto | null>(
    null,
  );

  const loadSession = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await hmsCallables.getDevPaymentSession({
        sessionId,
        ...(propertyId ? { propertyId } : {}),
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
    <main className="flex min-h-screen items-center justify-center bg-canvas p-4 text-ink">
      <div className="w-full max-w-lg rounded-xl border border-border-card bg-surface p-5 sm:p-6 space-y-5 shadow-xs">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-divider pb-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-brand-hover bg-brand text-white">
              <CreditCard className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-ink">
                PayMongo API v2 Sandbox Simulator
              </h1>
              <p className="text-xs text-ink-muted">
                Emulator-only webhook simulator for checkout &amp; QR Ph sessions
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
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
            <ThemeToggle compact />
          </div>
        </header>

        {loading ? (
          <p className="py-6 text-center text-sm text-ink-muted">
            Loading PayMongo session...
          </p>
        ) : error ? (
          <div
            role="alert"
            className="rounded-lg border border-[#DC2626] bg-[#FEF2F2] p-4 text-sm text-[#991B1B] dark:border-[#F87171] dark:bg-[#450A0A] dark:text-[#FCA5A5]"
          >
            {error}
          </div>
        ) : session ? (
          <>
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-border-divider bg-surface-subtle p-4 text-sm">
              <div>
                <span className="text-xs text-ink-muted">Amount (PHP)</span>
                <p className="mt-0.5 text-lg font-semibold text-ink tabular-nums">
                  {formatPhpFromCentavos(session.amountCentavos)}
                </p>
              </div>
              <div>
                <span className="text-xs text-ink-muted">Method Hint</span>
                <p className="mt-0.5 font-medium text-ink">
                  {session.methodHint}
                </p>
              </div>
              <div>
                <span className="text-xs text-ink-muted">Target</span>
                <p className="mt-0.5 font-medium text-ink tabular-nums">
                  {session.targetType}: {session.targetId}
                </p>
              </div>
              <div>
                <span className="text-xs text-ink-muted">Session ID</span>
                <p className="mt-0.5 truncate font-mono text-xs text-ink-muted">
                  {session.sessionId}
                </p>
              </div>
              {session.paymongoPaymentId ? (
                <div className="col-span-2 border-t border-border-divider pt-2">
                  <span className="text-xs text-ink-muted">Simulated PayMongo Ref</span>
                  <p className="mt-0.5 font-mono text-xs font-medium text-ink tabular-nums">
                    {session.paymongoPaymentId}
                  </p>
                </div>
              ) : null}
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

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-divider bg-surface-subtle p-3">
              <div className="text-xs text-ink-muted">
                {session.status === 'paid'
                  ? 'Payment settled in simulator. View or print official Philippine receipt.'
                  : 'Preview acknowledgment receipt or settle payment to stamp PAID.'}
              </div>
              <Button
                variant={session.status === 'paid' ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setActiveReceipt(buildDevSessionReceipt(session))}
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span>View &amp; Print Receipt</span>
              </Button>
            </div>
          </>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-divider pt-4 text-xs">
          {safeReturnTo ? (
            <Link
              href={safeReturnTo}
              className={
                session?.status === 'paid'
                  ? 'inline-flex h-9 items-center rounded-md border border-brand-hover bg-brand px-3 font-semibold text-white shadow-[inset_0_-1px_0_rgba(8,30,38,0.28)] hover:bg-brand-hover'
                  : 'font-semibold text-brand-ink hover:underline'
              }
            >
              Return to Your Stay
            </Link>
          ) : null}
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/admin/holds"
              className="font-semibold text-brand-ink hover:underline"
            >
              Back to Holds Board
            </Link>
            <Link
              href="/admin/front-desk"
              className="font-semibold text-brand-ink hover:underline"
            >
              Back to Front Desk
            </Link>
          </div>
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

export default function PaymongoSimulatorPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-canvas text-sm text-ink-muted">
          Loading simulator...
        </div>
      }
    >
      <SimulatorContent />
    </Suspense>
  );
}
