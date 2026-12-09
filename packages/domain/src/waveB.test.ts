import { describe, expect, it } from 'vitest';
import {
  buildCategoryIcalFeed,
  normalizeGuestEmailId,
  transitionConciergeTicket,
  UpsertGuestProfileSchema,
  CreateGroupBlockSchema,
  CreateConciergeTicketSchema,
  UpsertPromoCodeSchema,
} from './waveB';

describe('Wave B domain helpers & schemas', () => {
  it('normalizes guest emails into deterministic collision-resistant Firestore doc IDs', () => {
    const idA = normalizeGuestEmailId('  Maria.Santos@Example.COM ');
    const idB = normalizeGuestEmailId('maria.santos@example.com');
    const idC = normalizeGuestEmailId('maria_santos@example.com');

    expect(idA).toBe(idB);
    expect(idA).not.toBe(idC);
    expect(idA).not.toContain('/');
    expect(idA).not.toContain('@');
    expect(idA.startsWith('gst_')).toBe(true);
  });

  it('enforces valid concierge ticket FSM transitions and rejects invalid jumps', () => {
    expect(transitionConciergeTicket('open', 'assigned')).toBe('assigned');
    expect(transitionConciergeTicket('assigned', 'in_progress')).toBe('in_progress');
    expect(transitionConciergeTicket('in_progress', 'completed')).toBe('completed');
    expect(transitionConciergeTicket('open', 'cancelled')).toBe('cancelled');
    expect(() => transitionConciergeTicket('completed', 'open')).toThrow();
    expect(() => transitionConciergeTicket('cancelled', 'in_progress')).toThrow();
  });

  it('generates RFC 5545 category iCal feeds with zero room numbers or guest PII', () => {
    const ics = buildCategoryIcalFeed({
      propertyName: 'Casa Mabini Boutique Hotel',
      categoryId: 'cat_deluxe',
      categoryName: 'Deluxe Heritage King',
      generatedAtIso: '2026-12-08T08:00:00Z',
      blockedDateRanges: [
        {
          id: 'bk_001',
          checkIn: '2026-12-10',
          checkOut: '2026-12-12',
        },
      ],
    });

    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('END:VCALENDAR\r\n');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261210\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20261212\r\n');
    expect(ics).toContain('SUMMARY:Reserved - Deluxe Heritage King\r\n');
    expect(ics).toContain('UID:cat_deluxe-bk_001@casamabini.hms\r\n');
    expect(ics).not.toContain('Room ');
    expect(ics).not.toContain('ATTENDEE');
    expect(ics).not.toContain('example.com');
  });

  it('validates Wave B Zod schemas for CRM, group blocks, concierge, and promo codes', () => {
    expect(
      UpsertGuestProfileSchema.safeParse({
        propertyId: 'prop_demo_manila',
        fullName: 'Maria Santos',
        email: 'maria@example.com',
        phone: '+63 917 555 0101',
        vipTier: 'gold',
        blacklisted: false,
      }).success,
    ).toBe(true);

    expect(
      CreateGroupBlockSchema.safeParse({
        propertyId: 'prop_demo_manila',
        groupName: 'BPI Executive Retreat',
        contactName: 'Jose Rizal',
        contactEmail: 'jose@corp.ph',
        categoryId: 'cat_deluxe',
        checkIn: '2026-12-15',
        checkOut: '2026-12-18',
        cutoffDate: '2026-12-12',
        allottedRooms: 4,
        negotiatedRateCentavos: 380_000,
        folioRouting: 'master_room_only',
        idempotencyKey: 'grp_001',
      }).success,
    ).toBe(true);

    expect(
      CreateConciergeTicketSchema.safeParse({
        propertyId: 'prop_demo_manila',
        kind: 'airport_transfer',
        guestName: 'Maria Santos',
        bookingId: 'bk_1',
        title: 'NAIA T3 Pickup - PR 103',
        flightNumber: 'PR 103',
        scheduledTimeIso: '2026-12-15T14:30:00+08:00',
        chargeCentavos: 120_000,
        idempotencyKey: 'conc_001',
      }).success,
    ).toBe(true);

    expect(
      UpsertPromoCodeSchema.safeParse({
        propertyId: 'prop_demo_manila',
        code: 'MABINIDIRECT',
        description: 'Direct web booking 10% savings',
        discountKind: 'percent_bps',
        discountValue: 1000,
        startDate: '2026-12-01',
        endDate: '2027-01-31',
        maxUses: 100,
        minNights: 1,
        active: true,
      }).success,
    ).toBe(true);

    expect(
      UpsertPromoCodeSchema.safeParse({
        propertyId: 'prop_demo_manila',
        code: 'BAD',
        description: 'Invalid percentage over 100%',
        discountKind: 'percent_bps',
        discountValue: 12000,
        startDate: '2026-12-01',
        endDate: '2027-01-31',
        maxUses: 10,
        minNights: 1,
        active: true,
      }).success,
    ).toBe(false);
  });
});
