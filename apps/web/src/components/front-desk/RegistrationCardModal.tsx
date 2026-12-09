'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Printer, X } from 'lucide-react';
import type { GuestRegistrationCardDto } from '@hms/domain';
import { Button } from '@/components/ui/button';
import { PrintableRegistrationCard } from './PrintableRegistrationCard';

export interface RegistrationCardModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  card: GuestRegistrationCardDto | null;
}

export function RegistrationCardModal({
  open,
  onOpenChange,
  card,
}: RegistrationCardModalProps) {
  const [portalEl, setPortalEl] = React.useState<HTMLElement | null>(null);

  React.useEffect(() => {
    if (!open || !card || typeof document === 'undefined') {
      setPortalEl(null);
      return;
    }

    const existing = document.getElementById('hms-print-portal');
    const el = existing ?? document.createElement('div');
    el.id = 'hms-print-portal';
    el.setAttribute('data-print-receipt-root', 'true');
    el.setAttribute('data-print-format', 'a4');
    el.className = 'hidden print:block';
    if (el.parentElement !== document.body) {
      document.body.appendChild(el);
    }
    setPortalEl(el);

    return () => {
      el.remove();
      setPortalEl(null);
    };
  }, [open, card]);

  const handlePrint = React.useCallback(() => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  }, []);

  const isDialogOpen = open && Boolean(card);

  return (
    <>
      <DialogPrimitive.Root open={isDialogOpen} onOpenChange={onOpenChange}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="no-print fixed inset-0 z-50 bg-black/50" />
          <DialogPrimitive.Content className="no-print fixed left-1/2 top-1/2 z-50 flex max-h-[92vh] w-[95vw] max-w-4xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border-card bg-surface text-ink shadow-2xl focus:outline-none">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-divider bg-surface px-4 py-3.5 sm:px-6">
              <div className="min-w-0">
                <DialogPrimitive.Title className="text-base font-semibold text-ink sm:text-lg">
                  Philippine Guest Registration Card
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className="text-xs text-ink-muted tabular-nums">
                  {card
                    ? `${card.cardNumber} · Confirmation ${card.confirmationCode}`
                    : 'Registration card preview'}
                </DialogPrimitive.Description>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" size="sm" onClick={handlePrint}>
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span>Print Registration Card</span>
                </Button>

                <DialogPrimitive.Close asChild>
                  <Button variant="secondary" size="sm">
                    <X className="h-4 w-4" aria-hidden="true" />
                    <span>Close</span>
                  </Button>
                </DialogPrimitive.Close>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto bg-canvas p-4 sm:p-6">
              {card ? <PrintableRegistrationCard card={card} /> : null}
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      {isDialogOpen && card && portalEl
        ? createPortal(<PrintableRegistrationCard card={card} />, portalEl)
        : null}
    </>
  );
}
