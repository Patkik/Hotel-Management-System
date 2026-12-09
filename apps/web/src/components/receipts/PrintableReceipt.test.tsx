import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CURRENCY, DEFAULT_PROPERTY_RECEIPT_HEADER, type TransactionReceiptDto } from '@hms/domain';
import { PrintableReceipt } from './PrintableReceipt';
import { ReceiptModal } from './ReceiptModal';

afterEach(() => {
  cleanup();
  document.getElementById('hms-print-portal')?.remove();
  vi.restoreAllMocks();
});

function makeReceipt(
  overrides: Partial<TransactionReceiptDto> = {},
): TransactionReceiptDto {
  return {
    receiptNumber: 'OR-CM-MAB101-SESS1234',
    issuedAtMs: 1_765_152_000_000,
    header: { ...DEFAULT_PROPERTY_RECEIPT_HEADER },
    confirmationCode: 'MAB101',
    guestName: 'Mateo Mendoza',
    guestContact: '+639171010101',
    categoryName: 'Standard Mabini',
    checkIn: '2026-12-07',
    checkOut: '2026-12-10',
    nights: 3,
    items: [
      {
        label: 'Standard Mabini (3 Nights)',
        detail: '2026-12-07 to 2026-12-10',
        amountCentavos: 840_000,
        direction: 'debit',
      },
      {
        label: 'PayMongo QR Ph',
        detail: 'Ref: pay_dev_session_demo_mab101',
        amountCentavos: 840_000,
        direction: 'credit',
      },
    ],
    totalCentavos: 840_000,
    paidCentavos: 840_000,
    refundedCentavos: 0,
    balanceCentavos: 0,
    currency: CURRENCY,
    paymentReference: 'pay_dev_session_demo_mab101',
    paymentMethodLabel: 'PayMongo QR Ph',
    stampStatus: 'PAID',
    stampDateLabel: '08 Dec 2026',
    scope: 'staff',
    roomLabel: 'Room 101',
    ...overrides,
  };
}

describe('PrintableReceipt', () => {
  it('renders Philippine A4/Letter folio receipt with hotel header, TIN, itemized flat PHP lines, PayMongo reference, and PAID stamp', () => {
    const receipt = makeReceipt();
    const { container } = render(<PrintableReceipt receipt={receipt} format="a4" />);

    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveAttribute('data-receipt-format', 'a4');
    expect(root.className).toContain('bg-white');
    expect(root.className).toContain('text-[#111827]');
    expect(root.style.printColorAdjust).toBe('exact');

    expect(screen.getByText('Casa Mabini Boutique Hotel')).toBeInTheDocument();
    expect(screen.getByText(/009-482-715-000/)).toBeInTheDocument();
    expect(screen.getByText(/1420 A\. Mabini St\., Ermita, Manila 1000/)).toBeInTheDocument();
    expect(screen.getByText(/\+63 2 8555 0142/)).toBeInTheDocument();

    expect(screen.getByText('OR-CM-MAB101-SESS1234')).toBeInTheDocument();
    expect(screen.getByText('MAB101')).toBeInTheDocument();
    expect(screen.getByText('Mateo Mendoza')).toBeInTheDocument();
    expect(screen.getByText('Room 101')).toBeInTheDocument();
    expect(screen.getByText('Standard Mabini (3 Nights)')).toBeInTheDocument();
    expect(screen.getAllByText(/₱8,400\.00/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('pay_dev_session_demo_mab101')).toBeInTheDocument();
    expect(screen.getAllByText('PayMongo QR Ph').length).toBeGreaterThanOrEqual(1);

    const stamp = screen.getByTestId('receipt-stamp');
    expect(stamp).toHaveAttribute('data-stamp-status', 'PAID');
    expect(within(stamp).getByText('PAID')).toBeInTheDocument();
    expect(within(stamp).getByText('08 Dec 2026')).toBeInTheDocument();
    expect(stamp.className).toContain('border-[#B91C1C]');
    expect(stamp.className).toContain('text-[#B91C1C]');

    expect(container.textContent).not.toMatch(/senior citizen|pwd discount|12% vat|vatable/i);
  });

  it('renders 80mm thermal POS format with stacked item lines and compact dashed layout', () => {
    const receipt = makeReceipt();
    const { container } = render(
      <PrintableReceipt receipt={receipt} format="thermal_80mm" />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveAttribute('data-receipt-format', 'thermal_80mm');
    expect(root.className).toContain('max-w-[300px]');
    expect(root.className).toContain('border-dashed');

    expect(screen.getByText('Standard Mabini (3 Nights)')).toBeInTheDocument();
    expect(screen.getByText('2026-12-07 to 2026-12-10')).toBeInTheDocument();
    expect(screen.getByText('pay_dev_session_demo_mab101')).toBeInTheDocument();

    const stamp = screen.getByTestId('receipt-stamp');
    expect(within(stamp).getByText('PAID')).toBeInTheDocument();
  });

  it('enforces Staff-Only Room Visualization Firewall by omitting roomLabel and guestContact when scope is public', () => {
    const publicReceipt = makeReceipt({
      scope: 'public',
      roomLabel: 'Room 101',
      guestContact: '+639171010101',
    });
    render(<PrintableReceipt receipt={publicReceipt} format="a4" />);

    expect(screen.queryByText('Room 101')).not.toBeInTheDocument();
    expect(screen.queryByText('+639171010101')).not.toBeInTheDocument();
    expect(screen.getByText('Mateo Mendoza')).toBeInTheDocument();
  });

  it('renders PARTIAL, REFUNDED, and UNPAID rubber stamp states accurately', () => {
    const partial = makeReceipt({
      stampStatus: 'PARTIAL',
      paidCentavos: 420_000,
      balanceCentavos: 420_000,
    });
    const { rerender } = render(<PrintableReceipt receipt={partial} />);
    expect(screen.getByTestId('receipt-stamp')).toHaveAttribute('data-stamp-status', 'PARTIAL');
    expect(within(screen.getByTestId('receipt-stamp')).getByText('PARTIAL')).toBeInTheDocument();

    const refunded = makeReceipt({
      receiptNumber: 'AR-CM-MAB101-REF1',
      stampStatus: 'REFUNDED',
      paidCentavos: 840_000,
      refundedCentavos: 840_000,
      balanceCentavos: 840_000,
    });
    rerender(<PrintableReceipt receipt={refunded} />);
    expect(screen.getByTestId('receipt-stamp')).toHaveAttribute('data-stamp-status', 'REFUNDED');
    expect(within(screen.getByTestId('receipt-stamp')).getByText('REFUNDED')).toBeInTheDocument();

    const unpaid = makeReceipt({
      receiptNumber: 'AR-CM-HOLD99',
      stampStatus: 'UNPAID',
      paidCentavos: 0,
      balanceCentavos: 840_000,
      paymentReference: 'PENDING',
    });
    rerender(<PrintableReceipt receipt={unpaid} />);
    expect(screen.getByTestId('receipt-stamp')).toHaveAttribute('data-stamp-status', 'UNPAID');
    expect(within(screen.getByTestId('receipt-stamp')).getByText('UNPAID')).toBeInTheDocument();
  });

  it('renders itemized folio extras on both A4 and 80mm thermal receipt layouts without VAT or discount lines', () => {
    const extrasReceipt = makeReceipt({
      items: [
        {
          label: 'Standard Mabini (3 Nights)',
          detail: '2026-12-07 to 2026-12-10',
          amountCentavos: 840_000,
          direction: 'debit',
        },
        {
          label: 'Extra Bed (Per Night)',
          detail: '2 × ₱800.00',
          amountCentavos: 160_000,
          direction: 'debit',
        },
        {
          label: 'NAIA Airport Transfer',
          detail: '1 × ₱1,200.00',
          amountCentavos: 120_000,
          direction: 'debit',
        },
        {
          label: 'PayMongo QR Ph',
          detail: 'Ref: pay_dev_session_demo_mab101',
          amountCentavos: 840_000,
          direction: 'credit',
        },
      ],
      totalCentavos: 1_120_000,
      paidCentavos: 840_000,
      balanceCentavos: 280_000,
      stampStatus: 'PARTIAL',
    });

    const { container, rerender } = render(
      <PrintableReceipt receipt={extrasReceipt} format="a4" />,
    );
    expect(screen.getByText('Extra Bed (Per Night)')).toBeInTheDocument();
    expect(screen.getByText('2 × ₱800.00')).toBeInTheDocument();
    expect(screen.getByText('₱1,600.00')).toBeInTheDocument();
    expect(screen.getByText('NAIA Airport Transfer')).toBeInTheDocument();
    expect(screen.getByText('₱1,200.00')).toBeInTheDocument();
    expect(screen.getByText('₱2,800.00')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/senior citizen|pwd discount|12% vat|vatable/i);

    rerender(<PrintableReceipt receipt={extrasReceipt} format="thermal_80mm" />);
    expect(screen.getByText('Extra Bed (Per Night)')).toBeInTheDocument();
    expect(screen.getByText('2 × ₱800.00')).toBeInTheDocument();
    expect(screen.getByText('₱1,600.00')).toBeInTheDocument();
    expect(screen.getByText('NAIA Airport Transfer')).toBeInTheDocument();
    expect(screen.getByText('₱1,200.00')).toBeInTheDocument();
    expect(screen.getByText('₱2,800.00')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/senior citizen|pwd discount|12% vat|vatable/i);
  });
});

describe('ReceiptModal', () => {
  it('mounts dual-render #hms-print-portal when open, switches A4/80mm formats, calls window.print, and cleans up on close', () => {
    const receipt = makeReceipt();
    const onOpenChange = vi.fn();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    const { rerender } = render(
      <ReceiptModal
        open={true}
        onOpenChange={onOpenChange}
        receipt={receipt}
        defaultFormat="a4"
      />,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();

    const portal = document.getElementById('hms-print-portal');
    expect(portal).not.toBeNull();
    expect(portal?.parentElement).toBe(document.body);
    expect(portal).toHaveAttribute('data-print-receipt-root', 'true');
    expect(portal).toHaveAttribute('data-print-format', 'a4');
    expect(portal?.className).toContain('hidden');
    expect(portal?.className).toContain('print:block');
    expect(within(portal!).getByText('OR-CM-MAB101-SESS1234')).toBeInTheDocument();

    const thermalButton = screen.getByRole('button', { name: /80mm thermal pos/i });
    fireEvent.click(thermalButton);

    expect(portal).toHaveAttribute('data-print-format', 'thermal_80mm');
    expect(
      within(portal!).getByText('OR-CM-MAB101-SESS1234').closest('[data-receipt-format]'),
    ).toHaveAttribute('data-receipt-format', 'thermal_80mm');

    const a4Button = screen.getByRole('button', { name: /a4 \/ letter folio/i });
    fireEvent.click(a4Button);
    expect(portal).toHaveAttribute('data-print-format', 'a4');

    const printBtn = screen.getByRole('button', { name: /print receipt/i });
    fireEvent.click(printBtn);
    expect(printSpy).toHaveBeenCalledTimes(1);

    const closeBtn = screen.getByRole('button', { name: /^close$/i });
    fireEvent.click(closeBtn);
    expect(onOpenChange).toHaveBeenCalledWith(false);

    fireEvent.keyDown(dialog, { key: 'Escape', code: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledTimes(2);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    rerender(
      <ReceiptModal
        open={false}
        onOpenChange={onOpenChange}
        receipt={receipt}
      />,
    );
    expect(document.getElementById('hms-print-portal')).toBeNull();
  });

  it('does not mount portal or dialog when receipt is null', () => {
    render(
      <ReceiptModal open={true} onOpenChange={() => {}} receipt={null} />,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.getElementById('hms-print-portal')).toBeNull();
  });
});
