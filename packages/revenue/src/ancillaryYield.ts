import { assertNonNegativeSafeInt } from './validation';

/**
 * Deterministic Ancillary Space, Wellness & Workforce Operations Research:
 * - RevPASM: Function-Space Revenue Management (Kimes & McGuire, 2001; Orkin, 2003; Maier & Intrevado, 2018)
 * - RevPATH: Spa Revenue Management (Kimes & Singh, 2008)
 * - Housekeeping Credit Workload Balancing (Jones & Siag, 2009; Alcalde González et al., 2021)
 */

export interface RevPasmInput {
  eventRevenueCentavos: number;
  areaSqm: number;
  daysInPeriod: number;
  bookedSlots: number;
  availableSlots: number;
}

export interface RevPasmOutput {
  availableSqmDays: number;
  revPasmCentavos: number;
  spaceUtilizationBps: number;
}

export function computeRevPasm(input: RevPasmInput): RevPasmOutput {
  assertNonNegativeSafeInt(input.eventRevenueCentavos, 'eventRevenueCentavos');
  assertNonNegativeSafeInt(input.areaSqm, 'areaSqm');
  assertNonNegativeSafeInt(input.daysInPeriod, 'daysInPeriod');
  assertNonNegativeSafeInt(input.bookedSlots, 'bookedSlots');
  assertNonNegativeSafeInt(input.availableSlots, 'availableSlots');

  const availableSqmDays = input.areaSqm * input.daysInPeriod;
  const revPasmCentavos =
    availableSqmDays > 0 ? Math.round(input.eventRevenueCentavos / availableSqmDays) : 0;
  const spaceUtilizationBps =
    input.availableSlots > 0
      ? Math.min(10_000, Math.round((input.bookedSlots * 10_000) / input.availableSlots))
      : 0;

  return {
    availableSqmDays,
    revPasmCentavos,
    spaceUtilizationBps,
  };
}

export interface RevPathInput {
  spaRevenueCentavos: number;
  treatmentRooms: number;
  operatingHours: number;
  bookedTreatmentMinutes: number;
}

export interface RevPathOutput {
  availableTreatmentHours: number;
  revPathCentavos: number;
  treatmentUtilizationBps: number;
}

export function computeRevPath(input: RevPathInput): RevPathOutput {
  assertNonNegativeSafeInt(input.spaRevenueCentavos, 'spaRevenueCentavos');
  assertNonNegativeSafeInt(input.treatmentRooms, 'treatmentRooms');
  assertNonNegativeSafeInt(input.operatingHours, 'operatingHours');
  assertNonNegativeSafeInt(input.bookedTreatmentMinutes, 'bookedTreatmentMinutes');

  const availableTreatmentHours = input.treatmentRooms * input.operatingHours;
  const availableMinutes = availableTreatmentHours * 60;
  const revPathCentavos =
    availableTreatmentHours > 0
      ? Math.round(input.spaRevenueCentavos / availableTreatmentHours)
      : 0;
  const treatmentUtilizationBps =
    availableMinutes > 0
      ? Math.min(10_000, Math.round((input.bookedTreatmentMinutes * 10_000) / availableMinutes))
      : 0;

  return {
    availableTreatmentHours,
    revPathCentavos,
    treatmentUtilizationBps,
  };
}

export interface HousekeepingTaskCredit {
  roomId: string;
  floorNumber: number;
  creditMinutes: number;
}

export interface HousekeepingBalanceInput {
  housekeeperUids: readonly string[];
  tasks: readonly HousekeepingTaskCredit[];
}

export interface HousekeepingAssignment {
  roomId: string;
  housekeeperUid: string;
  creditMinutes: number;
}

export interface HousekeepingBalanceOutput {
  assignments: HousekeepingAssignment[];
  loadByHousekeeper: Record<string, number>;
}

/**
 * Deterministic Longest-Processing-Time-First (LPT) workload balancer with floor affinity tie-breaking.
 */
export function balanceHousekeepingWorkloads(
  input: HousekeepingBalanceInput,
): HousekeepingBalanceOutput {
  const uniqueStaff = [...new Set(input.housekeeperUids)].sort();
  if (uniqueStaff.length === 0 || input.tasks.length === 0) {
    const emptyLoads: Record<string, number> = {};
    for (const uid of uniqueStaff) emptyLoads[uid] = 0;
    return { assignments: [], loadByHousekeeper: emptyLoads };
  }

  const loadByHousekeeper: Record<string, number> = {};
  const floorsByHousekeeper = new Map<string, Set<number>>();
  for (const uid of uniqueStaff) {
    loadByHousekeeper[uid] = 0;
    floorsByHousekeeper.set(uid, new Set<number>());
  }

  const sortedTasks = [...input.tasks]
    .map((task) => {
      assertNonNegativeSafeInt(task.creditMinutes, `creditMinutes(${task.roomId})`);
      return task;
    })
    .sort((a, b) => {
      if (b.creditMinutes !== a.creditMinutes) return b.creditMinutes - a.creditMinutes;
      if (a.floorNumber !== b.floorNumber) return a.floorNumber - b.floorNumber;
      return a.roomId.localeCompare(b.roomId);
    });

  const assignments: HousekeepingAssignment[] = [];

  for (const task of sortedTasks) {
    let bestUid = uniqueStaff[0]!;
    let bestScore = Number.POSITIVE_INFINITY;

    for (const uid of uniqueStaff) {
      const currentLoad = loadByHousekeeper[uid] ?? 0;
      const sameFloorBonus = floorsByHousekeeper.get(uid)?.has(task.floorNumber) ? -5 : 0;
      const score = currentLoad + sameFloorBonus;
      if (score < bestScore || (score === bestScore && uid < bestUid)) {
        bestScore = score;
        bestUid = uid;
      }
    }

    loadByHousekeeper[bestUid] = (loadByHousekeeper[bestUid] ?? 0) + task.creditMinutes;
    floorsByHousekeeper.get(bestUid)!.add(task.floorNumber);
    assignments.push({
      roomId: task.roomId,
      housekeeperUid: bestUid,
      creditMinutes: task.creditMinutes,
    });
  }

  return { assignments, loadByHousekeeper };
}
