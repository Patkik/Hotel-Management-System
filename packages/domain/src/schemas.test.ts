import { describe, expect, it } from 'vitest';
import { DEFAULT_PROPERTY_ID } from './constants';
import {
  CancelPublicStaySchema,
  CreateBookingSchema,
  CreateHoldSchema,
  CreatePublicBookingCheckoutSchema,
  ExtendStaySchema,
  SaveFloorPlanSchema,
  SimulateWebhookInputSchema,
} from './schemas';

describe('Zod schemas & DTO contracts', () => {
  it('validates CreateBookingSchema with integer centavos and valid stay window', () => {
    const parsed = CreateBookingSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      categoryId: 'deluxe',
      roomId: null,
      checkIn: '2026-12-10',
      checkOut: '2026-12-12',
      adults: 2,
      children: 0,
      guest: {
        fullName: 'Maria Santos',
        email: 'maria@example.com',
        phone: '+639171234567',
      },
      source: 'front_desk',
      idempotencyKey: 'idem_123456',
    });
    expect(parsed.propertyId).toBe('prop_demo_manila');

    expect(() =>
      CreateBookingSchema.parse({
        propertyId: DEFAULT_PROPERTY_ID,
        categoryId: 'deluxe',
        roomId: null,
        checkIn: '2026-12-12',
        checkOut: '2026-12-10',
        adults: 2,
        children: 0,
        guest: { fullName: 'Maria Santos', email: 'maria@example.com', phone: '09171234567' },
        source: 'front_desk',
        idempotencyKey: 'idem_123456',
      }),
    ).toThrow();
  });

  it('validates CreateHoldSchema and SimulateWebhookInputSchema', () => {
    const hold = CreateHoldSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      categoryId: 'standard',
      roomId: null,
      checkIn: '2026-12-10',
      checkOut: '2026-12-11',
      channel: 'messenger',
      guestName: 'Carlo Reyes',
      guestContact: '@carlo',
      idempotencyKey: 'hold_1',
    });
    expect(hold.channel).toBe('messenger');

    const sim = SimulateWebhookInputSchema.parse({
      sessionId: 'sess_1',
      eventType: 'checkout_session.payment.paid',
    });
    expect(sim.eventType).toBe('checkout_session.payment.paid');
  });

  it('validates SaveFloorPlanSchema with placement tags and structural elements', () => {
    const fp = SaveFloorPlanSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      floorId: 'floor_1',
      floorNumber: 1,
      name: 'Ground Floor',
      gridWidth: 800,
      gridHeight: 600,
      gridSize: 20,
      rooms: [
        {
          roomId: 'room_101',
          roomNumber: '101',
          categoryId: 'standard',
          x: 40,
          y: 40,
          width: 120,
          height: 100,
          placementTags: ['ground_floor', 'quiet'],
        },
      ],
      elements: [
        {
          id: 'elev_1',
          kind: 'elevator',
          label: 'Lift',
          x: 200,
          y: 40,
          width: 60,
          height: 60,
        },
      ],
    });
    expect(fp.rooms).toHaveLength(1);
  });

  it('rejects non-existent calendar dates in ExtendStaySchema', () => {
    const res = ExtendStaySchema.safeParse({
      propertyId: DEFAULT_PROPERTY_ID,
      bookingId: 'bk_1',
      newCheckOut: '2026-02-30',
    });
    expect(res.success).toBe(false);
  });

  it('validates CreatePublicBookingCheckoutSchema and CancelPublicStaySchema', () => {
    const validCheckout = CreatePublicBookingCheckoutSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      categoryId: 'cat_standard',
      checkIn: '2026-12-10',
      checkOut: '2026-12-12',
      adults: 2,
      children: 1,
      guest: {
        fullName: 'Juan Dela Cruz',
        email: 'juan@example.ph',
        phone: '+639171234567',
      },
      placementPreference: ['quiet'],
      methodHint: 'qrph',
      paymentOption: 'deposit_50',
      idempotencyKey: 'pub-idem-1',
    });
    expect(validCheckout.paymentOption).toBe('deposit_50');

    expect(
      CreatePublicBookingCheckoutSchema.safeParse({
        categoryId: 'cat_standard',
        checkIn: '2026-12-12',
        checkOut: '2026-12-10',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Juan',
          email: 'bad-email',
          phone: '+639171234567',
        },
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'pub-idem-2',
      }).success,
    ).toBe(false);

    const validCancel = CancelPublicStaySchema.parse({
      stayToken: 'stay_token_1234567890abcdef',
      idempotencyKey: 'cancel-idem-1',
    });
    expect(validCancel.idempotencyKey).toBe('cancel-idem-1');

    expect(
      CancelPublicStaySchema.safeParse({
        stayToken: 'too-short',
        idempotencyKey: 'cancel-idem-2',
      }).success,
    ).toBe(false);
  });
});
