import { describe, expect, it } from 'vitest';
import {
  CURRENCY,
  DEFAULT_PROPERTY_ID,
  type BookingDoc,
  type PaymentSessionDoc,
  type RoomDoc,
  type TransactionDoc,
} from './index';
import {
  computeNightAuditFlashSummary,
  findNoShowCandidates,
  findUnsettledCheckedOuts,
  formatManilaDateKeyFromMs,
  formatManilaTimeHHMM,
  isPastNightAuditCutoff,
} from './nightAudit';

function makeRoom(id: string, roomNumber: string, housekeepingStatus: RoomDoc['housekeepingStatus']): RoomDoc {
  return {
    id,
    roomNumber,
    floorId: 'floor_1',
    floorNumber: 1,
    categoryId: 'cat_standard',
    housekeepingStatus,
    placementTags: [],
    assignedHousekeeperUid: null,
    housekeepingUpdatedBy: null,
    housekeepingUpdatedAt: null,
    notes: '',
  };
}

function makeBooking(overrides: Partial<BookingDoc> & Pick<BookingDoc, 'id' | 'confirmationCode' | 'status'>): BookingDoc {
  return {
    propertyId: DEFAULT_PROPERTY_ID,
    categoryId: 'cat_standard',
    roomId: 'room_101',
    checkIn: '2026-12-10',
    checkOut: '2026-12-12',
    nights: 2,
    adults: 2,
    children: 0,
    guest: {
      fullName: 'Juan Dela Cruz',
      surnameLower: 'dela cruz',
      email: 'juan@example.ph',
      phone: '+639171234567',
    },
    paymentStatus: 'unpaid',
    totalCentavos: 560_000,
    paidCentavos: 0,
    balanceCentavos: 560_000,
    currency: CURRENCY,
    source: 'front_desk',
    stayTokenHash: 'hash',
    createdByUid: 'staff_1',
    createdAt: 1_765_324_800_000,
    updatedAt: 1_765_324_800_000,
    ...overrides,
  };
}

describe('Night Audit pure helpers and Z-Reading flash summary', () => {
  it('formats Manila calendar dates and HH:MM times deterministically (+08:00)', () => {
    // 2026-12-10T10:30:00Z === 2026-12-10 18:30 Asia/Manila
    const utcMs = Date.UTC(2026, 11, 10, 10, 30, 0);
    expect(formatManilaDateKeyFromMs(utcMs)).toBe('2026-12-10');
    expect(formatManilaTimeHHMM(utcMs)).toBe('18:30');

    // 2026-12-10T17:15:00Z === 2026-12-11 01:15 Asia/Manila
    const nextDayUtcMs = Date.UTC(2026, 11, 10, 17, 15, 0);
    expect(formatManilaDateKeyFromMs(nextDayUtcMs)).toBe('2026-12-11');
    expect(formatManilaTimeHHMM(nextDayUtcMs)).toBe('01:15');
  });

  it('evaluates night audit cutoff accurately for past, current, and future dates', () => {
    const manila1759 = Date.UTC(2026, 11, 10, 9, 59, 0);
    const manila1800 = Date.UTC(2026, 11, 10, 10, 0, 0);

    expect(
      isPastNightAuditCutoff({ businessDate: '2026-12-10', cutoffTime: '18:00', nowMs: manila1759 }),
    ).toBe(false);
    expect(
      isPastNightAuditCutoff({ businessDate: '2026-12-10', cutoffTime: '18:00', nowMs: manila1800 }),
    ).toBe(true);
    expect(
      isPastNightAuditCutoff({ businessDate: '2026-12-09', cutoffTime: '18:00', nowMs: manila1759 }),
    ).toBe(true);
    expect(
      isPastNightAuditCutoff({ businessDate: '2026-12-11', cutoffTime: '18:00', nowMs: manila1800 }),
    ).toBe(false);
  });

  it('finds no-show candidates and unsettled checked-out balances sorted deterministically', () => {
    const manila1700 = Date.UTC(2026, 11, 10, 9, 0, 0);
    const bookings: BookingDoc[] = [
      makeBooking({ id: 'b_today_b', confirmationCode: 'BBB222', status: 'confirmed', checkIn: '2026-12-10' }),
      makeBooking({ id: 'b_past', confirmationCode: 'AAA111', status: 'confirmed', checkIn: '2026-12-09' }),
      makeBooking({ id: 'b_future', confirmationCode: 'CCC333', status: 'confirmed', checkIn: '2026-12-11' }),
      makeBooking({ id: 'b_checked_in', confirmationCode: 'DDD444', status: 'checked_in', checkIn: '2026-12-10' }),
      makeBooking({
        id: 'b_unsettled_2',
        confirmationCode: 'ZZZ999',
        status: 'checked_out',
        checkOut: '2026-12-10',
        balanceCentavos: 120_000,
        paymentStatus: 'partially_paid',
      }),
      makeBooking({
        id: 'b_unsettled_1',
        confirmationCode: 'AAA999',
        status: 'checked_out',
        checkOut: '2026-12-09',
        balanceCentavos: 80_000,
        paymentStatus: 'partially_paid',
      }),
      makeBooking({
        id: 'b_settled',
        confirmationCode: 'SET000',
        status: 'checked_out',
        checkOut: '2026-12-10',
        balanceCentavos: 0,
        paymentStatus: 'paid',
      }),
    ];

    const noShows = findNoShowCandidates({
      bookings,
      businessDate: '2026-12-10',
      cutoffTime: '18:00',
      nowMs: manila1700,
    });
    expect(noShows.map((n) => n.bookingId)).toEqual(['b_past', 'b_today_b']);
    expect(noShows[0]?.pastCutoff).toBe(true);
    expect(noShows[1]?.pastCutoff).toBe(false);

    const unsettled = findUnsettledCheckedOuts(bookings);
    expect(unsettled.map((u) => u.bookingId)).toEqual(['b_unsettled_1', 'b_unsettled_2']);
  });

  it('computes Daily Flash / Z-Reading reconciliation totals with integer PHP centavos', () => {
    const rooms: RoomDoc[] = [
      makeRoom('room_101', '101', 'ready'),
      makeRoom('room_102', '102', 'dirty'),
      makeRoom('room_103', '103', 'ready'),
      makeRoom('room_104', '104', 'out_of_order'),
    ];

    const bookings: BookingDoc[] = [
      makeBooking({
        id: 'b_occ',
        confirmationCode: 'OCC101',
        status: 'checked_in',
        roomId: 'room_101',
        checkIn: '2026-12-10',
        checkOut: '2026-12-12',
        balanceCentavos: 200_000,
      }),
      makeBooking({
        id: 'b_dep',
        confirmationCode: 'DEP102',
        status: 'checked_out',
        roomId: 'room_102',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        balanceCentavos: 80_000,
        paymentStatus: 'partially_paid',
      }),
      makeBooking({
        id: 'b_ns',
        confirmationCode: 'NOS103',
        status: 'no_show',
        roomId: null,
        checkIn: '2026-12-10',
        checkOut: '2026-12-11',
        balanceCentavos: 0,
        paymentStatus: 'unpaid',
      }),
    ];

    const paymentSessions: PaymentSessionDoc[] = [
      {
        id: 'sess_qrph',
        propertyId: DEFAULT_PROPERTY_ID,
        targetType: 'booking',
        targetId: 'b_occ',
        provider: 'paymongo',
        paymongoSessionId: 'cs_1',
        methodHint: 'qrph',
        amountCentavos: 300_000,
        currency: CURRENCY,
        status: 'paid',
        checkoutUrl: '/dev/1',
        idempotencyKey: 'k1',
        paidAt: Date.UTC(2026, 11, 10, 4, 0, 0),
        createdAt: Date.UTC(2026, 11, 10, 4, 0, 0),
        updatedAt: Date.UTC(2026, 11, 10, 4, 0, 0),
      },
      {
        id: 'sess_gcash',
        propertyId: DEFAULT_PROPERTY_ID,
        targetType: 'booking',
        targetId: 'b_dep',
        provider: 'paymongo',
        paymongoSessionId: 'cs_2',
        methodHint: 'gcash',
        amountCentavos: 150_000,
        currency: CURRENCY,
        status: 'paid',
        checkoutUrl: '/dev/2',
        idempotencyKey: 'k2',
        paidAt: Date.UTC(2026, 11, 10, 5, 0, 0),
        createdAt: Date.UTC(2026, 11, 10, 5, 0, 0),
        updatedAt: Date.UTC(2026, 11, 10, 5, 0, 0),
      },
    ];

    const transactions: TransactionDoc[] = [
      {
        id: 'tx_room',
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'b_occ',
        paymentSessionId: null,
        type: 'stay_charge',
        direction: 'debit',
        amountCentavos: 560_000,
        currency: CURRENCY,
        providerRef: null,
        reason: 'Room charge',
        actorUid: 'staff_1',
        businessDate: '2026-12-10',
        createdAt: Date.UTC(2026, 11, 10, 4, 0, 0),
      },
      {
        id: 'tx_extra',
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'b_occ',
        paymentSessionId: null,
        type: 'folio_extra',
        direction: 'debit',
        amountCentavos: 80_000,
        currency: CURRENCY,
        providerRef: null,
        reason: 'Extra Bed',
        actorUid: 'staff_1',
        businessDate: '2026-12-10',
        createdAt: Date.UTC(2026, 11, 10, 4, 30, 0),
      },
      {
        id: 'tx_extra_adj',
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'b_occ',
        paymentSessionId: null,
        type: 'folio_extra_adjustment',
        direction: 'credit',
        amountCentavos: 20_000,
        currency: CURRENCY,
        providerRef: null,
        reason: 'Voided minibar',
        actorUid: 'staff_1',
        businessDate: '2026-12-10',
        createdAt: Date.UTC(2026, 11, 10, 5, 0, 0),
      },
      {
        id: 'tx_pay_1',
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'b_occ',
        paymentSessionId: 'sess_qrph',
        type: 'paymongo_payment',
        direction: 'credit',
        amountCentavos: 300_000,
        currency: CURRENCY,
        providerRef: 'pay_1',
        reason: 'QR Ph',
        actorUid: 'paymongo',
        businessDate: '2026-12-10',
        createdAt: Date.UTC(2026, 11, 10, 4, 0, 0),
      },
      {
        id: 'tx_pay_2',
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'b_dep',
        paymentSessionId: 'sess_gcash',
        type: 'paymongo_payment',
        direction: 'credit',
        amountCentavos: 150_000,
        currency: CURRENCY,
        providerRef: 'pay_2',
        reason: 'GCash',
        actorUid: 'paymongo',
        // Fallback attribution via Manila date of createdAt (2026-12-10 13:00 Manila)
        createdAt: Date.UTC(2026, 11, 10, 5, 0, 0),
      },
      {
        id: 'tx_refund_1',
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'b_dep',
        paymentSessionId: 'sess_gcash',
        type: 'paymongo_refund',
        direction: 'debit',
        amountCentavos: 50_000,
        currency: CURRENCY,
        providerRef: 'ref_1',
        reason: 'Partial refund',
        actorUid: 'staff_1',
        businessDate: '2026-12-10',
        createdAt: Date.UTC(2026, 11, 10, 6, 0, 0),
      },
      {
        id: 'tx_other_day',
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'b_dep',
        paymentSessionId: null,
        type: 'stay_charge',
        direction: 'debit',
        amountCentavos: 999_999,
        currency: CURRENCY,
        providerRef: null,
        reason: 'Prior day charge',
        actorUid: 'staff_1',
        businessDate: '2026-12-08',
        createdAt: Date.UTC(2026, 11, 8, 6, 0, 0),
      },
    ];

    const summary = computeNightAuditFlashSummary({
      propertyId: DEFAULT_PROPERTY_ID,
      businessDate: '2026-12-10',
      rooms,
      bookings,
      transactions,
      paymentSessions,
      generatedAtMs: 1_765_368_000_000,
    });

    expect(summary.zReadingNumber).toMatch(/^Z-PROPDEMOMANILA-20261210$/);
    expect(summary.outOfOrderRooms).toBe(1);
    expect(summary.totalPhysicalRooms).toBe(3);
    expect(summary.occupiedRooms).toBe(1);
    expect(summary.occupancyBps).toBe(3333);
    expect(summary.arrivalsCount).toBe(2); // b_occ + b_ns (non-cancelled)
    expect(summary.departuresCount).toBe(1);
    expect(summary.noShowCount).toBe(1);
    expect(summary.roomChargesCentavos).toBe(560_000);
    expect(summary.folioExtrasCentavos).toBe(60_000); // 80k - 20k
    expect(summary.totalChargesCentavos).toBe(620_000);
    expect(summary.paymentsByMethod).toEqual({
      qrph: 300_000,
      gcash: 150_000,
      maya: 0,
      card: 0,
      checkout_session: 0,
    });
    expect(summary.grossPaymentsCentavos).toBe(450_000);
    expect(summary.refundsCentavos).toBe(50_000);
    expect(summary.netCollectionsCentavos).toBe(400_000);
    expect(summary.unsettledCheckedOutCount).toBe(1);
    expect(summary.unsettledCheckedOutTotalCentavos).toBe(80_000);
    expect(summary.openReceivablesCentavos).toBe(280_000); // 200k + 80k
    expect(JSON.stringify(summary)).not.toMatch(/vat|senior|pwd/i);
  });
});
