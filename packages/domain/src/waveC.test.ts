import { describe, expect, it } from 'vitest';
import {
  computeBeoTotalCentavos,
  functionSpaceSlotDocId,
  spaSlotLockDocId,
  transitionSpaAppointment,
  transitionWorkOrder,
  CreateEventBookingSchema,
  CreateSpaAppointmentSchema,
  RecordStockMovementSchema,
} from './waveC';

describe('Wave C domain helpers & schemas', () => {
  it('computes BEO totals in integer centavos accurately', () => {
    const total = computeBeoTotalCentavos(1_500_000, [
      { quantity: 40, unitPriceCentavos: 65_000 },
      { quantity: 1, unitPriceCentavos: 250_000 },
    ]);
    expect(total).toBe(1_500_000 + 2_600_000 + 250_000);
  });

  it('builds deterministic atomic lock doc IDs for function spaces and spa slots', () => {
    expect(functionSpaceSlotDocId('space_courtyard', '2026-12-20', 'evening')).toBe(
      'space_courtyard_2026-12-20_evening',
    );
    expect(spaSlotLockDocId('therapist', 'ther_elena', '2026-12-20', '14:00')).toBe(
      'therapist_ther_elena_2026-12-20_1400',
    );
  });

  it('enforces Spa appointment and Work Order FSM transitions', () => {
    expect(transitionSpaAppointment('requested', 'confirmed')).toBe('confirmed');
    expect(transitionSpaAppointment('confirmed', 'in_session')).toBe('in_session');
    expect(transitionSpaAppointment('in_session', 'completed')).toBe('completed');
    expect(() => transitionSpaAppointment('completed', 'requested')).toThrow();

    expect(transitionWorkOrder('open', 'in_progress')).toBe('in_progress');
    expect(transitionWorkOrder('in_progress', 'resolved')).toBe('resolved');
    expect(transitionWorkOrder('resolved', 'closed')).toBe('closed');
    expect(() => transitionWorkOrder('closed', 'open')).toThrow();
  });

  it('validates Wave C Zod schemas', () => {
    expect(
      CreateEventBookingSchema.safeParse({
        propertyId: 'prop_demo_manila',
        spaceId: 'space_courtyard',
        eventName: 'Mabini Heritage Wedding Reception',
        organizerName: 'Clara Mendoza',
        organizerEmail: 'clara@events.ph',
        organizerPhone: '+63 917 444 1234',
        dateKey: '2026-12-22',
        slot: 'evening',
        guestCount: 60,
        beoItems: [
          {
            label: 'Filipino Buffet Package',
            quantity: 60,
            unitPriceCentavos: 120_000,
          },
        ],
        settlementMode: 'paymongo',
        idempotencyKey: 'evt_001',
      }).success,
    ).toBe(true);

    expect(
      CreateSpaAppointmentSchema.safeParse({
        propertyId: 'prop_demo_manila',
        treatmentId: 'spa_hilot',
        therapistId: 'ther_elena',
        dateKey: '2026-12-20',
        startTime: '15:00',
        guestName: 'Maria Santos',
        bookingId: 'bk_001',
        settlementMode: 'charge_to_room',
        idempotencyKey: 'spa_001',
      }).success,
    ).toBe(true);

    expect(
      RecordStockMovementSchema.safeParse({
        propertyId: 'prop_demo_manila',
        stockItemId: 'stk_bath_towels',
        kind: 'restock',
        quantityDelta: 25,
        reason: 'Laundry vendor delivery',
        idempotencyKey: 'stk_mov_1',
      }).success,
    ).toBe(true);
  });
});
