import { describe, expect, it } from 'vitest';
import {
  balanceHousekeepingWorkloads,
  computeRevPasm,
  computeRevPath,
} from './ancillaryYield';

describe('computeRevPasm', () => {
  it('computes Revenue Per Available Square Meter-Day and utilization bps', () => {
    // ₱120,000 banquet revenue across 120 sqm over 2 days (240 sqm-days), 3 of 4 slots booked
    const res = computeRevPasm({
      eventRevenueCentavos: 12_000_000,
      areaSqm: 120,
      daysInPeriod: 2,
      bookedSlots: 3,
      availableSlots: 4,
    });

    expect(res).toEqual({
      availableSqmDays: 240,
      revPasmCentavos: 50_000,
      spaceUtilizationBps: 7500,
    });
  });

  it('returns zeros safely when areaSqm or availableSlots is zero', () => {
    expect(
      computeRevPasm({
        eventRevenueCentavos: 0,
        areaSqm: 0,
        daysInPeriod: 5,
        bookedSlots: 0,
        availableSlots: 0,
      }),
    ).toEqual({
      availableSqmDays: 0,
      revPasmCentavos: 0,
      spaceUtilizationBps: 0,
    });
  });
});

describe('computeRevPath', () => {
  it('computes Revenue Per Available Treatment Hour and utilization bps', () => {
    // ₱24,000 spa revenue across 2 treatment rooms * 8 hours (16 room-hours), 12 hours booked
    const res = computeRevPath({
      spaRevenueCentavos: 2_400_000,
      treatmentRooms: 2,
      operatingHours: 8,
      bookedTreatmentMinutes: 720,
    });

    expect(res).toEqual({
      availableTreatmentHours: 16,
      revPathCentavos: 150_000,
      treatmentUtilizationBps: 7500,
    });
  });
});

describe('balanceHousekeepingWorkloads', () => {
  it('balances departure, suite, and stayover cleaning credits deterministically across housekeepers', () => {
    const plan = balanceHousekeepingWorkloads({
      housekeeperUids: ['hk_demo_ana', 'hk_demo_ben'],
      tasks: [
        { roomId: 'room_205', floorNumber: 2, creditMinutes: 60 },
        { roomId: 'room_102', floorNumber: 1, creditMinutes: 45 },
        { roomId: 'room_103', floorNumber: 1, creditMinutes: 45 },
        { roomId: 'room_202', floorNumber: 2, creditMinutes: 20 },
      ],
    });

    // Optimal balanced loads: 60 + 20 = 80 min and 45 + 45 = 90 min (max imbalance 10 min)
    expect(plan.assignments).toHaveLength(4);
    expect(plan.loadByHousekeeper['hk_demo_ana']).toBeGreaterThanOrEqual(80);
    expect(plan.loadByHousekeeper['hk_demo_ben']).toBeGreaterThanOrEqual(80);
    expect(
      Math.abs(
        (plan.loadByHousekeeper['hk_demo_ana'] ?? 0) -
          (plan.loadByHousekeeper['hk_demo_ben'] ?? 0),
      ),
    ).toBeLessThanOrEqual(15);
  });

  it('handles empty housekeeper list safely', () => {
    expect(
      balanceHousekeepingWorkloads({
        housekeeperUids: [],
        tasks: [{ roomId: 'room_101', floorNumber: 1, creditMinutes: 30 }],
      }),
    ).toEqual({
      assignments: [],
      loadByHousekeeper: {},
    });
  });
});
