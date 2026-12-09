import { describe, expect, it } from 'vitest';
import {
  EMULATOR_DEMO_PASSWORD,
  SEEDED_DEMO_STAFF_ACCOUNTS,
  STAFF_ROLES,
} from './constants';
import {
  buildFnbOrderReceipt,
  computeFnbOrderTotalCentavos,
  InvalidFnbTransitionError,
  transitionFnbOrder,
} from './fnb';
import {
  AdvanceFnbOrderStatusSchema,
  CreateFnbOrderSchema,
  CreatePublicRoomServiceOrderSchema,
  RedeemBreakfastEntitlementSchema,
  UpsertFnbMenuItemSchema,
} from './schemas';

describe('STAFF_ROLES and SEEDED_DEMO_STAFF_ACCOUNTS', () => {
  it('includes fnb role and provides seeded demo accounts covering every staff role', () => {
    expect(STAFF_ROLES).toContain('fnb');
    expect(EMULATOR_DEMO_PASSWORD.length).toBeGreaterThanOrEqual(8);

    const coveredRoles = new Set(SEEDED_DEMO_STAFF_ACCOUNTS.map((a) => a.role));
    for (const role of STAFF_ROLES) {
      expect(coveredRoles.has(role)).toBe(true);
    }

    const ana = SEEDED_DEMO_STAFF_ACCOUNTS.find((a) => a.uid === 'hk_demo_ana');
    expect(ana?.role).toBe('housekeeping');
    expect(ana?.email).toBe('ana.hk@casamabini.ph');
  });
});

describe('transitionFnbOrder', () => {
  it('advances through queued -> preparing -> ready -> served and allows pre-ready cancel', () => {
    expect(transitionFnbOrder('queued', 'start_prep')).toBe('preparing');
    expect(transitionFnbOrder('preparing', 'mark_ready')).toBe('ready');
    expect(transitionFnbOrder('ready', 'mark_served')).toBe('served');
    expect(transitionFnbOrder('queued', 'cancel')).toBe('cancelled');
    expect(transitionFnbOrder('preparing', 'cancel')).toBe('cancelled');
  });

  it('throws InvalidFnbTransitionError on illegal or terminal transitions', () => {
    expect(() => transitionFnbOrder('queued', 'mark_served')).toThrow(
      InvalidFnbTransitionError,
    );
    expect(() => transitionFnbOrder('served', 'cancel')).toThrow(InvalidFnbTransitionError);
    expect(() => transitionFnbOrder('cancelled', 'start_prep')).toThrow(
      InvalidFnbTransitionError,
    );
  });
});

describe('computeFnbOrderTotalCentavos', () => {
  it('sums integer centavo line items accurately', () => {
    expect(
      computeFnbOrderTotalCentavos([
        { unitPriceCentavos: 38_000, quantity: 2 },
        { unitPriceCentavos: 15_000, quantity: 1 },
      ]),
    ).toBe(91_000);
  });

  it('throws RangeError on non-integer price or invalid quantity', () => {
    expect(() =>
      computeFnbOrderTotalCentavos([{ unitPriceCentavos: 380.5, quantity: 1 }]),
    ).toThrow(RangeError);
    expect(() =>
      computeFnbOrderTotalCentavos([{ unitPriceCentavos: 38_000, quantity: 0 }]),
    ).toThrow(RangeError);
  });
});

describe('buildFnbOrderReceipt', () => {
  it('generates printable receipt and enforces roomLabel firewall on public scope', () => {
    const order = {
      id: 'fnb_order_1',
      propertyId: 'prop_demo_manila',
      orderNumber: 'FNB-1001',
      channel: 'room_service' as const,
      tableId: null,
      bookingId: 'booking_demo_checked_in',
      confirmationCode: 'MAB101',
      roomNumber: '101',
      guestName: 'Mateo Mendoza',
      items: [
        {
          menuItemId: 'menu_tapsilog',
          name: 'Heritage Beef Tapsilog',
          unitPriceCentavos: 38_000,
          quantity: 2,
          lineTotalCentavos: 76_000,
        },
      ],
      totalCentavos: 76_000,
      currency: 'PHP' as const,
      status: 'served' as const,
      settlementMode: 'charge_to_room' as const,
      paymentStatus: 'paid' as const,
      paymentSessionId: null,
      businessDate: '2026-12-08',
      trayPickupRequested: false,
      trayCollectedAt: null,
      createdByUid: 'staff_demo_fnb',
      createdAt: 1_796_700_000_000,
      updatedAt: 1_796_700_000_000,
    };

    const staffReceipt = buildFnbOrderReceipt({ order, scope: 'staff' });
    expect(staffReceipt.roomLabel).toBe('Room 101');
    expect(staffReceipt.totalCentavos).toBe(76_000);
    expect(staffReceipt.stampStatus).toBe('PAID');

    const publicReceipt = buildFnbOrderReceipt({ order, scope: 'public' });
    expect(publicReceipt.roomLabel).toBeUndefined();
    expect(publicReceipt.items).toHaveLength(1);
  });
});

describe('F&B Zod Schemas', () => {
  it('validates CreateFnbOrderSchema charge_to_room requirements', () => {
    const missingBooking = CreateFnbOrderSchema.safeParse({
      propertyId: 'prop_demo_manila',
      channel: 'cafe_dine_in',
      tableId: 'tbl_1',
      settlementMode: 'charge_to_room',
      guestName: 'Mateo Mendoza',
      items: [{ menuItemId: 'menu_tapsilog', quantity: 1 }],
      idempotencyKey: 'idem_1',
    });
    expect(missingBooking.success).toBe(false);

    const validPaymongo = CreateFnbOrderSchema.safeParse({
      propertyId: 'prop_demo_manila',
      channel: 'cafe_dine_in',
      tableId: 'tbl_1',
      settlementMode: 'paymongo',
      methodHint: 'qrph',
      guestName: 'Walk-In Diner',
      items: [{ menuItemId: 'menu_tapsilog', quantity: 2 }],
      idempotencyKey: 'idem_2',
    });
    expect(validPaymongo.success).toBe(true);
  });

  it('rejects foodCostCentavos exceeding priceCentavos in UpsertFnbMenuItemSchema', () => {
    const bad = UpsertFnbMenuItemSchema.safeParse({
      propertyId: 'prop_demo_manila',
      name: 'Invalid Dish',
      category: 'all_day_dining',
      priceCentavos: 10_000,
      foodCostCentavos: 12_000,
      prepMinutes: 10,
      available: true,
      roomServiceEligible: true,
      allergens: [],
    });
    expect(bad.success).toBe(false);
  });

  it('validates public room service, KDS advance, and breakfast redemption schemas', () => {
    expect(
      CreatePublicRoomServiceOrderSchema.safeParse({
        stayToken: 'tok_secret_123',
        settlementMode: 'charge_to_room',
        items: [{ menuItemId: 'menu_tapsilog', quantity: 1 }],
        idempotencyKey: 'rs_1',
      }).success,
    ).toBe(true);

    expect(
      AdvanceFnbOrderStatusSchema.safeParse({
        propertyId: 'prop_demo_manila',
        orderId: 'fnb_order_1',
        event: 'mark_ready',
      }).success,
    ).toBe(true);

    expect(
      RedeemBreakfastEntitlementSchema.safeParse({
        propertyId: 'prop_demo_manila',
        bookingId: 'booking_demo_checked_in',
        paxToRedeem: 2,
        idempotencyKey: 'bf_1',
      }).success,
    ).toBe(true);
  });
});
