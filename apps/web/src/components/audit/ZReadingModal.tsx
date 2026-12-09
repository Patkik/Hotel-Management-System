'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { FileText, Printer, ReceiptText, X } from 'lucide-react';
import type {
  AuditDayStatus,
  NightAuditFlashSummary,
  ReceiptFormat,
} from '@hms/domain';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { PrintableZReading } from './PrintableZReading';

export interface ZReadingModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  flash: NightAuditFlashSummary | null;
  status?: AuditDayStatus;
  closedByUid?: string | null;
  defaultFormat?: ReceiptFormat;
}

export function ZReadingModal({
  open,
  onOpenChange,
  flash,
  status = 'open',
  closedByUid,
  defaultFormat = 'a4',
}: ZReadingModalProps) {
  const [format, setFormat] = React.useState<ReceiptFormat>(defaultFormat);
  const [portalEl, setPortalEl] = React.useState<HTMLElement | null>(null);

  React.useEffect(() => {
    if (open) {
      setFormat(defaultFormat);
    }
  }, [open, defaultFormat]);

  React.useEffect(() => {
    if (!open || !flash || typeof document === 'undefined') {
      setPortalEl(null);
      return;
    }

    const existing = document.getElementById('hms-print-portal');
    const el = existing ?? document.createElement('div');
    el.id = 'hms-print-portal';
    el.setAttribute('data-print-receipt-root', 'true');
    el.className = 'hidden print:block';
    if (el.parentElement !== document.body) {
      document.body.appendChild(el);
    }
    setPortalEl(el);

    return () => {
      el.remove();
      setPortalEl(null);
    };
  }, [open, flash]);

  React.useEffect(() => {
    if (portalEl) {
      portalEl.setAttribute('data-print-format', format);
    }
  }, [portalEl, format]);

  const handlePrint = React.useCallback(() => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  }, []);

  const isDialogOpen = open && Boolean(flash);

  return (
    <>
      <DialogPrimitive.Root open={isDialogOpen} onOpenChange={onOpenChange}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="no-print fixed inset-0 z-50 bg-black/50" />
          <DialogPrimitive.Content className="no-print fixed left-1/2 top-1/2 z-50 flex max-h-[92vh] w-[95vw] max-w-4xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border-card bg-surface text-ink shadow-2xl focus:outline-none">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-divider bg-surface px-4 py-3.5 sm:px-6">
              <div className="min-w-0">
                <DialogPrimitive.Title className="text-base font-semibold text-ink sm:text-lg">
                  Daily Flash / Shift Z-Reading
                </DialogPrimitive.Title>
                <DialogPrimitive.Description className="text-xs text-ink-muted tabular-nums">
                  {flash
                    ? `${flash.zReadingNumber} · Business Date ${flash.businessDate}`
                    : 'Z-Reading preview'}
                </DialogPrimitive.Description>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="Z-Reading print format"
                  className="inline-flex items-center gap-1 rounded-lg border border-border-strong bg-surface-subtle p-1"
                >
                  <button
                    type="button"
                    aria-pressed={format === 'a4'}
                    onClick={() => setFormat('a4')}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-[background-color,border-color,box-shadow,transform] duration-150 focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
                      format === 'a4'
                        ? 'border-brand-hover bg-brand text-white shadow-xs'
                        : 'border-transparent text-ink hover:border-border-card hover:bg-surface',
                    )}
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>A4 / Letter Sheet</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={format === 'thermal_80mm'}
                    onClick={() => setFormat('thermal_80mm')}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-[background-color,border-color,box-shadow,transform] duration-150 focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
                      format === 'thermal_80mm'
                        ? 'border-brand-hover bg-brand text-white shadow-xs'
                        : 'border-transparent text-ink hover:border-border-card hover:bg-surface',
                    )}
                  >
                    <ReceiptText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>80mm Thermal POS</span>
                  </button>
                </div>

                <Button variant="primary" size="sm" onClick={handlePrint}>
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span>Print Z-Reading</span>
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
              {flash ? (
                <PrintableZReading
                  flash={flash}
                  format={format}
                  status={status}
                  closedByUid={closedByUid}
                />
              ) : null}
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      {isDialogOpen && flash && portalEl
        ? createPortal(
            <PrintableZReading
              flash={flash}
              format={format}
              status={status}
              closedByUid={closedByUid}
            />,
            portalEl,
          )
        : null}
    </>
  );
}
