import { describe, expect, it } from 'vitest';
import {
  CURRENCY,
  DEFAULT_PROPERTY_RECEIPT_HEADER,
  type BookingDoc,
  type GetDevPaymentSessionResponse,
  type GetPublicStayResponse,
  type HoldDoc,
  type PaymentSessionDoc,
  type TransactionDoc,
} from './index';
import {
  buildBookingTransactionReceipt,
  buildDevSessionReceipt,
  buildHoldTransactionReceipt,
  buildPublicStayReceipt,
  buildReceiptNumber,
  formatPaymentMethodLabel,
  resolvePropertyReceiptHeader,
  resolveReceiptStampStatus,
} from './receipt';

describe('Philippine receipt contracts and pure builders', () => {
  it('exposes Casa Mabini default receipt header with TIN and address', () => {
    expect(DEFAULT_PROPERTY_RECEIPT_HEADER).toEqual({
      propertyName: 'Casa Mabini Boutique Hotel',
      tin: '009-482-715-000',
      address: '1420 A. Mabini St., Ermita, Manila 1000',
      phone: '+63 2 8555 0142',
      email: 'concierge@casamabini.ph',
    });

    const resolved = resolvePropertyReceiptHeader({
      name: 'Custom Mabini',
      tin: '',
      address: undefined,
      phone: '+63 2 8111 2222',
    });
    expect(resolved.propertyName).toBe('Custom Mabini');
    expect(resolved.tin).toBe(DEFAULT_PROPERTY_RECEIPT_HEADER.tin);
    expect(resolved.address).toBe(DEFAULT_PROPERTY_RECEIPT_HEADER.address);
    expect(resolved.phone).toBe('+63 2 8111 2222');
  });

  it('builds deterministic uppercase Philippine receipt numbers', () => {
    expect(buildReceiptNumber('OR', 'mab101', 'sess_1234')).toBe('OR-CM-MAB101-SESS1234');
    expect(buildReceiptNumber('AR', 'hold_1234')).toBe('AR-CM-HOLD1234');
    expect(buildReceiptNumber('OR', 'abc-999', 'session_demo_mab101')).toMatch(
      /^OR-CM-ABC999-[A-Z0-9]{1,8}$/,
    );
  });

  it('formats PayMongo payment method hints cleanly', () => {
    expect(formatPaymentMethodLabel('qrph')).toBe('PayMongo QR Ph');
    expect(formatPaymentMethodLabel('gcash')).toBe('PayMongo GCash');
    expect(formatPaymentMethodLabel('maya')).toBe('PayMongo Maya');
    expect(formatPaymentMethodLabel('card')).toBe('PayMongo Card');
    expect(formatPaymentMethodLabel('checkout_session')).toBe('PayMongo Checkout');
    expect(formatPaymentMethodLabel(null)).toBe('PayMongo Checkout');
  });

  it('resolves stamp statuses accurately and validates integer centavos', () => {
    expect(
      resolveReceiptStampStatus({ totalCentavos: 560_000, paidCentavos: 560_000 }),
    ).toBe('PAID');
    expect(
      resolveReceiptStampStatus({ totalCentavos: 560_000, paidCentavos: 280_000 }),
    ).toBe('PARTIAL');
    expect(
      resolveReceiptStampStatus({ totalCentavos: 560_000, paidCentavos: 0 }),
    ).toBe('UNPAID');
    expect(
      resolveReceiptStampStatus({
        totalCentavos: 560_000,
        paidCentavos: 280_000,
        refundedCentavos: 280_000,
      }),
    ).toBe('REFUNDED');
    expect(() =>
      resolveReceiptStampStatus({ totalCentavos: 100.5, paidCentavos: 100 }),
    ).toThrow(RangeError);
  });

  it('builds a staff booking receipt with itemized flat PHP lines and no VAT/SC/PWD lines', () => {
    const booking: BookingDoc = {
      id: 'booking_demo_checked_in',
      confirmationCode: 'MAB101',
      propertyId: 'prop_demo_manila',
      categoryId: 'cat_standard',
      roomId: 'room_101',
      checkIn: '2026-12-07',
      checkOut: '2026-12-10',
      nights: 3,
      adults: 2,
      children: 0,
      guest: {
        fullName: 'Mateo Mendoza',
        surnameLower: 'mendoza',
        email: 'mateo@example.ph',
        phone: '+639171010101',
      },
      status: 'checked_in',
      paymentStatus: 'paid',
      totalCentavos: 840_000,
      paidCentavos: 840_000,
      balanceCentavos: 0,
      currency: CURRENCY,
      source: 'front_desk',
      stayTokenHash: 'hash',
      createdByUid: 'seed',
      createdAt: 1_765_152_000_000,
      updatedAt: 1_765_152_000_000,
    };

    const sessions: PaymentSessionDoc[] = [
      {
        id: 'session_demo_mab101',
        propertyId: 'prop_demo_manila',
        targetType: 'booking',
        targetId: 'booking_demo_checked_in',
        provider: 'paymongo',
        paymongoSessionId: 'cs_dev_session_demo_mab101',
        paymongoPaymentId: 'pay_dev_session_demo_mab101',
        methodHint: 'qrph',
        amountCentavos: 840_000,
        currency: CURRENCY,
        status: 'paid',
        checkoutUrl: '/dev/paymongo-simulator/session_demo_mab101',
        idempotencyKey: 'seed_session_demo_mab101',
        paidAt: 1_765_152_000_000,
        createdAt: 1_765_152_000_000,
        updatedAt: 1_765_152_000_000,
      },
    ];

    const transactions: TransactionDoc[] = [
      {
        id: 'tx_demo_mab101_charge',
        propertyId: 'prop_demo_manila',
        bookingId: 'booking_demo_checked_in',
        paymentSessionId: null,
        type: 'stay_charge',
        direction: 'debit',
        amountCentavos: 840_000,
        currency: CURRENCY,
        providerRef: null,
        reason: 'Standard Mabini stay charge',
        actorUid: 'seed',
        createdAt: 1_765_152_000_000,
      },
      {
        id: 'tx_demo_mab101_payment',
        propertyId: 'prop_demo_manila',
        bookingId: 'booking_demo_checked_in',
        paymentSessionId: 'session_demo_mab101',
        type: 'paymongo_payment',
        direction: 'credit',
        amountCentavos: 840_000,
        currency: CURRENCY,
        providerRef: 'pay_dev_session_demo_mab101',
        reason: 'PayMongo QR Ph settlement',
        actorUid: 'paymongo',
        createdAt: 1_765_152_000_000,
      },
    ];

    const receipt = buildBookingTransactionReceipt({
      booking,
      categoryName: 'Standard Mabini',
      transactions,
      paymentSessions: sessions,
      roomLabel: 'Room 101',
      scope: 'staff',
    });

    expect(receipt.header.tin).toBe('009-482-715-000');
    expect(receipt.receiptNumber).toMatch(/^OR-CM-MAB101-/);
    expect(receipt.stampStatus).toBe('PAID');
    expect(receipt.paymentReference).toBe('pay_dev_session_demo_mab101');
    expect(receipt.paymentMethodLabel).toBe('PayMongo QR Ph');
    expect(receipt.roomLabel).toBe('Room 101');
    expect(receipt.guestContact).toBe('+639171010101');
    expect(receipt.items).toHaveLength(2);
    expect(receipt.items[0]?.direction).toBe('debit');
    expect(receipt.items[1]?.direction).toBe('credit');
    expect(JSON.stringify(receipt)).not.toMatch(/vat|senior|pwd/i);
  });

  it('falls back cleanly when paidCentavos > 0 without paymentSessions or transactions, and strips roomLabel in public scope', () => {
    const booking: BookingDoc = {
      id: 'b_no_tx',
      confirmationCode: 'ABC123',
      propertyId: 'prop_demo_manila',
      categoryId: 'cat_deluxe',
      roomId: 'room_203',
      checkIn: '2026-12-08',
      checkOut: '2026-12-10',
      nights: 2,
      adults: 2,
      children: 0,
      guest: {
        fullName: 'Clara Villanueva',
        surnameLower: 'villanueva',
        email: 'clara@example.ph',
        phone: '+639182010201',
      },
      status: 'confirmed',
      paymentStatus: 'partially_paid',
      totalCentavos: 840_000,
      paidCentavos: 420_000,
      balanceCentavos: 420_000,
      currency: CURRENCY,
      source: 'front_desk',
      stayTokenHash: 'hash',
      createdByUid: 'staff',
      createdAt: 1_765_152_000_000,
      updatedAt: 1_765_152_000_000,
    };

    const receipt = buildBookingTransactionReceipt({
      booking,
      categoryName: 'Deluxe Courtyard',
      roomLabel: 'Room 203',
      scope: 'public',
    });

    expect(receipt.stampStatus).toBe('PARTIAL');
    expect(receipt.roomLabel).toBeUndefined();
    expect(receipt.guestContact).toBeUndefined();
    expect(receipt.items).toHaveLength(2);
    expect(receipt.items[1]?.amountCentavos).toBe(420_000);
  });

  it('builds a hold receipt supporting both active UNPAID and converted PAID states', () => {
    const hold: HoldDoc = {
      id: 'hold_demo_messenger',
      propertyId: 'prop_demo_manila',
      categoryId: 'cat_suite',
      roomId: 'room_205',
      checkIn: '2026-12-09',
      checkOut: '2026-12-11',
      channel: 'messenger',
      guestName: 'Sofia Enriquez',
      guestContact: 'fb:sofia.enriquez',
      amountCentavos: 1_300_000,
      currency: CURRENCY,
      status: 'active',
      paymentSessionId: 'session_demo_messenger',
      checkoutUrl: '/dev/paymongo-simulator/session_demo_messenger',
      bookingId: null,
      expiresAt: 1_765_200_000_000,
      createdByUid: 'seed',
      createdAt: 1_765_152_000_000,
      updatedAt: 1_765_152_000_000,
    };

    const unpaidHoldReceipt = buildHoldTransactionReceipt({
      hold,
      categoryName: 'Mabini Heritage Suite',
      roomLabel: 'Room 205',
    });
    expect(unpaidHoldReceipt.stampStatus).toBe('UNPAID');
    expect(unpaidHoldReceipt.receiptNumber).toMatch(/^AR-CM-/);
    expect(unpaidHoldReceipt.roomLabel).toBe('Room 205');

    const paidSession: PaymentSessionDoc = {
      id: 'session_demo_messenger',
      propertyId: 'prop_demo_manila',
      targetType: 'hold',
      targetId: 'hold_demo_messenger',
      provider: 'paymongo',
      paymongoSessionId: 'cs_dev_session_demo_messenger',
      paymongoPaymentId: 'pay_dev_session_demo_messenger',
      methodHint: 'qrph',
      amountCentavos: 1_300_000,
      currency: CURRENCY,
      status: 'paid',
      checkoutUrl: '/dev/paymongo-simulator/session_demo_messenger',
      idempotencyKey: 'seed_session_demo_messenger',
      paidAt: 1_765_152_000_000,
      createdAt: 1_765_152_000_000,
      updatedAt: 1_765_152_000_000,
    };

    const paidHoldReceipt = buildHoldTransactionReceipt({
      hold: { ...hold, status: 'converted', bookingId: 'b_conv' },
      categoryName: 'Mabini Heritage Suite',
      paymentSession: paidSession,
    });
    expect(paidHoldReceipt.stampStatus).toBe('PAID');
    expect(paidHoldReceipt.receiptNumber).toMatch(/^OR-CM-/);
    expect(paidHoldReceipt.paymentReference).toBe('pay_dev_session_demo_messenger');
  });

  it('builds strictly firewalled public stay and dev simulator receipts with zero room/PII fields', () => {
    const stay: GetPublicStayResponse = {
      bookingId: 'b_pub',
      confirmationCode: 'XYZ789',
      propertyId: 'prop_demo_manila',
      propertyName: 'Casa Mabini Boutique Hotel',
      propertyHeader: DEFAULT_PROPERTY_RECEIPT_HEADER,
      categoryId: 'cat_standard',
      categoryName: 'Standard Mabini',
      checkIn: '2026-12-08',
      checkOut: '2026-12-10',
      nights: 2,
      adults: 2,
      children: 0,
      checkInTime: '14:00',
      checkOutTime: '12:00',
      placementPreference: ['quiet'],
      guestName: 'Teresa Magbanua',
      status: 'confirmed',
      paymentStatus: 'paid',
      totalCentavos: 560_000,
      paidCentavos: 560_000,
      balanceCentavos: 0,
      currency: CURRENCY,
      canCancel: true,
      payments: [
        {
          sessionId: 'sess_pub_1',
          methodHint: 'gcash',
          amountCentavos: 560_000,
          currency: CURRENCY,
          status: 'paid',
          providerRef: 'pay_dev_sess_pub_1',
          receiptNumber: 'OR-CM-XYZ789-SESSPUB1',
          paidAtMs: 1_765_152_000_000,
          createdAtMs: 1_765_152_000_000,
        },
      ],
    };

    const stayReceipt = buildPublicStayReceipt(stay);
    expect(stayReceipt.scope).toBe('public');
    expect(stayReceipt.roomLabel).toBeUndefined();
    expect(stayReceipt.guestContact).toBeUndefined();
    expect(stayReceipt.receiptNumber).toBe('OR-CM-XYZ789-SESSPUB1');
    expect(stayReceipt.paymentReference).toBe('pay_dev_sess_pub_1');
    expect(stayReceipt.stampStatus).toBe('PAID');

    const devSession: GetDevPaymentSessionResponse = {
      sessionId: 'sess_dev_1',
      propertyId: 'prop_demo_manila',
      targetType: 'booking',
      targetId: 'b_pub',
      amountCentavos: 560_000,
      currency: CURRENCY,
      status: 'paid',
      methodHint: 'qrph',
      paymongoSessionId: 'cs_dev_sess_dev_1',
      paymongoPaymentId: 'pay_dev_sess_dev_1',
      propertyHeader: DEFAULT_PROPERTY_RECEIPT_HEADER,
      receiptNumber: 'OR-CM-XYZ789-SESSDEV1',
      confirmationCode: 'XYZ789',
      guestName: 'Teresa Magbanua',
      categoryName: 'Standard Mabini',
      checkIn: '2026-12-08',
      checkOut: '2026-12-10',
      nights: 2,
      totalCentavos: 560_000,
      paidCentavos: 560_000,
      balanceCentavos: 0,
      paidAtMs: 1_765_152_000_000,
    };

    const devReceipt = buildDevSessionReceipt(devSession);
    expect(devReceipt.scope).toBe('public');
    expect(devReceipt.roomLabel).toBeUndefined();
    expect(devReceipt.guestContact).toBeUndefined();
    expect(devReceipt.receiptNumber).toBe('OR-CM-XYZ789-SESSDEV1');
    expect(devReceipt.paymentReference).toBe('pay_dev_sess_dev_1');
    expect(devReceipt.stampStatus).toBe('PAID');
  });

  it('itemizes active folioExtras on staff, public stay, and dev simulator receipts safely', () => {
    const bookingWithExtras: BookingDoc = {
      id: 'bk_extras_1',
      confirmationCode: 'EXT101',
      propertyId: 'prop_demo_manila',
      categoryId: 'cat_deluxe',
      roomId: 'room_201',
      checkIn: '2026-12-08',
      checkOut: '2026-12-10',
      nights: 2,
      adults: 2,
      children: 0,
      guest: {
        fullName: 'Elena Ramos',
        surnameLower: 'ramos',
        email: 'elena@example.ph',
        phone: '+639178889999',
      },
      status: 'checked_in',
      paymentStatus: 'partially_paid',
      totalCentavos: 985_000, // 840,000 room + 145,000 active extras
      paidCentavos: 500_000,
      balanceCentavos: 485_000,
      currency: CURRENCY,
      source: 'front_desk',
      stayTokenHash: 'hash_ext',
      extrasTotalCentavos: 145_000,
      folioExtras: [
        {
          id: 'ext_1',
          category: 'extra_bed',
          label: 'Extra Bed (Per Night)',
          unitPriceCentavos: 80_000,
          quantity: 1,
          totalCentavos: 80_000,
          businessDate: '2026-12-08',
          status: 'active',
          addedByUid: 'staff_1',
          createdAtMs: 1_765_152_000_000,
          updatedAtMs: 1_765_152_000_000,
        },
        {
          id: 'ext_2',
          category: 'breakfast',
          label: 'Filipino Breakfast',
          unitPriceCentavos: 32_500,
          quantity: 2,
          totalCentavos: 65_000,
          businessDate: '2026-12-08',
          status: 'active',
          addedByUid: 'staff_1',
          createdAtMs: 1_765_152_100_000,
          updatedAtMs: 1_765_152_100_000,
        },
        {
          id: 'ext_void',
          category: 'minibar',
          label: 'Minibar Consumption',
          unitPriceCentavos: 20_000,
          quantity: 1,
          totalCentavos: 20_000,
          businessDate: '2026-12-08',
          status: 'voided',
          addedByUid: 'staff_1',
          createdAtMs: 1_765_152_200_000,
          updatedAtMs: 1_765_152_300_000,
          voidedByUid: 'staff_1',
          voidReason: 'Entered in error',
        },
      ],
      createdByUid: 'staff_1',
      createdAt: 1_765_152_000_000,
      updatedAt: 1_765_152_300_000,
    };

    // Partial transaction window missing stay_charge but containing a modification delta
    const partialTxs: TransactionDoc[] = [
      {
        id: 'tx_mod',
        propertyId: 'prop_demo_manila',
        bookingId: 'bk_extras_1',
        paymentSessionId: null,
        type: 'stay_modification_delta',
        direction: 'debit',
        amountCentavos: 40_000,
        currency: CURRENCY,
        providerRef: null,
        reason: 'Extended weekend rate delta',
        actorUid: 'staff_1',
        createdAt: 1_765_152_050_000,
      },
      {
        id: 'tx_extra_stale',
        propertyId: 'prop_demo_manila',
        bookingId: 'bk_extras_1',
        paymentSessionId: null,
        type: 'folio_extra',
        direction: 'debit',
        amountCentavos: 20_000,
        currency: CURRENCY,
        providerRef: null,
        reason: 'Stale extra tx ignored when folioExtras is authoritative',
        actorUid: 'staff_1',
        createdAt: 1_765_152_200_000,
      },
    ];

    const staffReceipt = buildBookingTransactionReceipt({
      booking: bookingWithExtras,
      categoryName: 'Deluxe Courtyard',
      transactions: partialTxs,
      roomLabel: 'Room 201',
      scope: 'staff',
    });

    const debitItems = staffReceipt.items.filter((i) => i.direction === 'debit');
    expect(debitItems.map((i) => i.label)).toEqual([
      'Deluxe Courtyard (2 Nights)',
      'Stay Modification Adjustment',
      'Extra Bed (Per Night)',
      'Filipino Breakfast',
    ]);
    expect(debitItems[0]?.amountCentavos).toBe(800_000);
    expect(debitItems[1]?.amountCentavos).toBe(40_000);
    expect(debitItems[2]?.detail).toBe('1 × ₱800.00');
    expect(debitItems[2]?.amountCentavos).toBe(80_000);
    expect(debitItems[3]?.detail).toBe('2 × ₱325.00');
    expect(debitItems[3]?.amountCentavos).toBe(65_000);
    expect(JSON.stringify(staffReceipt)).not.toMatch(/vat|senior|pwd/i);

    // Public stay receipt with folioExtras
    const publicStay: GetPublicStayResponse = {
      bookingId: 'bk_extras_1',
      confirmationCode: 'EXT101',
      propertyId: 'prop_demo_manila',
      propertyName: 'Casa Mabini Boutique Hotel',
      categoryId: 'cat_deluxe',
      categoryName: 'Deluxe Courtyard',
      checkIn: '2026-12-08',
      checkOut: '2026-12-10',
      nights: 2,
      adults: 2,
      children: 0,
      checkInTime: '14:00',
      checkOutTime: '12:00',
      placementPreference: [],
      guestName: 'Elena Ramos',
      status: 'checked_in',
      paymentStatus: 'partially_paid',
      totalCentavos: 985_000,
      paidCentavos: 500_000,
      balanceCentavos: 485_000,
      extrasTotalCentavos: 145_000,
      folioExtras: [
        {
          id: 'ext_1',
          category: 'extra_bed',
          label: 'Extra Bed (Per Night)',
          unitPriceCentavos: 80_000,
          quantity: 1,
          totalCentavos: 80_000,
        },
        {
          id: 'ext_2',
          category: 'breakfast',
          label: 'Filipino Breakfast',
          unitPriceCentavos: 32_500,
          quantity: 2,
          totalCentavos: 65_000,
        },
      ],
      currency: CURRENCY,
      canCancel: false,
      payments: [],
    };
    const publicReceipt = buildPublicStayReceipt(publicStay);
    expect(publicReceipt.scope).toBe('public');
    expect(publicReceipt.roomLabel).toBeUndefined();
    expect(publicReceipt.guestContact).toBeUndefined();
    expect(publicReceipt.items[0]?.amountCentavos).toBe(840_000);
    expect(publicReceipt.items[1]?.label).toBe('Extra Bed (Per Night)');
    expect(publicReceipt.items[2]?.label).toBe('Filipino Breakfast');

    // Dev payment session receipt with folioExtras
    const devWithExtras: GetDevPaymentSessionResponse = {
      sessionId: 'sess_ext_1',
      propertyId: 'prop_demo_manila',
      targetType: 'booking',
      targetId: 'bk_extras_1',
      amountCentavos: 485_000,
      currency: CURRENCY,
      status: 'pending',
      methodHint: 'qrph',
      confirmationCode: 'EXT101',
      guestName: 'Elena Ramos',
      categoryName: 'Deluxe Courtyard',
      checkIn: '2026-12-08',
      checkOut: '2026-12-10',
      nights: 2,
      totalCentavos: 985_000,
      paidCentavos: 500_000,
      balanceCentavos: 485_000,
      extrasTotalCentavos: 145_000,
      folioExtras: publicStay.folioExtras,
    };
    const devExtrasReceipt = buildDevSessionReceipt(devWithExtras);
    expect(devExtrasReceipt.scope).toBe('public');
    expect(devExtrasReceipt.roomLabel).toBeUndefined();
    expect(devExtrasReceipt.items[0]?.amountCentavos).toBe(840_000);
    expect(devExtrasReceipt.items[1]?.label).toBe('Extra Bed (Per Night)');
    expect(devExtrasReceipt.items[2]?.label).toBe('Filipino Breakfast');
  });

  it('does not emit orphan folio_extra_adjustment credits when folioExtras is defined with only voided items', () => {
    const bookingWithOnlyVoidedExtra: BookingDoc = {
      id: 'bk_voided_only',
      confirmationCode: 'VOID01',
      propertyId: 'prop_demo_manila',
      categoryId: 'cat_standard',
      roomId: 'room_101',
      checkIn: '2026-12-08',
      checkOut: '2026-12-10',
      nights: 2,
      adults: 2,
      children: 0,
      guest: {
        fullName: 'Ramon Magsaysay',
        surnameLower: 'magsaysay',
        email: 'ramon@example.ph',
        phone: '+639171112233',
      },
      status: 'checked_in',
      paymentStatus: 'paid',
      totalCentavos: 560_000,
      paidCentavos: 560_000,
      balanceCentavos: 0,
      currency: CURRENCY,
      source: 'front_desk',
      stayTokenHash: 'hash_void',
      extrasTotalCentavos: 0,
      folioExtras: [
        {
          id: 'ext_void_only',
          category: 'extra_bed',
          label: 'Extra Bed (Per Night)',
          unitPriceCentavos: 80_000,
          quantity: 1,
          totalCentavos: 80_000,
          businessDate: '2026-12-08',
          status: 'voided',
          addedByUid: 'staff_1',
          createdAtMs: 1_765_152_000_000,
          updatedAtMs: 1_765_152_100_000,
          voidedByUid: 'staff_1',
          voidReason: 'Cancelled extra bed',
        },
      ],
      createdByUid: 'staff_1',
      createdAt: 1_765_152_000_000,
      updatedAt: 1_765_152_100_000,
    };

    // Simulate limit(100) window missing stay_charge & folio_extra, leaving only void adjustment + payment
    const partialWindowTxs: TransactionDoc[] = [
      {
        id: 'tx_void_adj',
        propertyId: 'prop_demo_manila',
        bookingId: 'bk_voided_only',
        paymentSessionId: null,
        type: 'folio_extra_adjustment',
        direction: 'credit',
        amountCentavos: 80_000,
        currency: CURRENCY,
        providerRef: null,
        reason: 'Voided Extra Bed (Per Night)',
        actorUid: 'staff_1',
        createdAt: 1_765_152_100_000,
      },
      {
        id: 'tx_pay_full',
        propertyId: 'prop_demo_manila',
        bookingId: 'bk_voided_only',
        paymentSessionId: 'sess_void_1',
        type: 'paymongo_payment',
        direction: 'credit',
        amountCentavos: 560_000,
        currency: CURRENCY,
        providerRef: 'pay_void_1',
        reason: 'PayMongo QR Ph',
        actorUid: 'paymongo',
        createdAt: 1_765_152_200_000,
      },
    ];

    const receipt = buildBookingTransactionReceipt({
      booking: bookingWithOnlyVoidedExtra,
      categoryName: 'Standard Mabini',
      transactions: partialWindowTxs,
      scope: 'staff',
    });

    expect(receipt.items.some((i) => i.label === 'Folio Extra Adjustment')).toBe(false);
    const chargeItems = receipt.items.filter((i) => i.label !== 'PayMongo Payment');
    const netCharges = chargeItems.reduce(
      (acc, i) => acc + (i.direction === 'debit' ? i.amountCentavos : -i.amountCentavos),
      0,
    );
    expect(netCharges).toBe(receipt.totalCentavos);
    expect(receipt.items).toEqual([
      {
        label: 'Standard Mabini (2 Nights)',
        detail: '2026-12-08 to 2026-12-10',
        amountCentavos: 560_000,
        direction: 'debit',
      },
      {
        label: 'PayMongo Payment',
        detail: 'Ref: pay_void_1',
        amountCentavos: 560_000,
        direction: 'credit',
      },
    ]);
  });
});
