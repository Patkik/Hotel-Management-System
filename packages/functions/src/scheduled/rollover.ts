import {
  addDays,
  availabilityDocId,
  RollInventoryNowSchema,
  type AvailabilityDoc,
  type PropertyDoc,
  type RateCalendarDoc,
  type RollInventoryNowResponse,
  type RoomCategoryDoc,
  type RoomScheduleDoc,
} from '@hms/domain';
import { resolveNightlyRateCentavos, type RateRule } from '@hms/revenue';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { logStructured } from '../observability/logger';
import { parseSchema } from '../transactions/slotLock';

const READ_CHUNK_SIZE = 200;
const WRITE_BATCH_SIZE = 200;

export function manilaTodayDateKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export interface MaterializePropertyAvailabilityParams {
  propertyId: string;
  startDate: string;
  horizonDays: number;
  categoryIds?: readonly string[];
}

interface AvailabilityTarget {
  ref: DocumentReference;
  categoryId: string;
  dateKey: string;
  physicalRooms: number;
  rateCentavos: number;
}

type PendingWrite =
  | {
      kind: 'set';
      ref: DocumentReference;
      data: AvailabilityDoc;
    }
  | {
      kind: 'update';
      ref: DocumentReference;
      data: { physicalRooms: number; rateCentavos: number };
    };

/**
 * Materializes or updates `availability/{categoryId}_{dateKey}` docs over `[startDate, startDate + horizonDays)`
 * while preserving existing `sold`, `activeHolds`, and `overbookingBuffer` counters.
 */
export async function materializePropertyAvailability(
  params: MaterializePropertyAvailabilityParams,
): Promise<number> {
  if (params.horizonDays <= 0) {
    return 0;
  }
  if (params.categoryIds !== undefined && params.categoryIds.length === 0) {
    return 0;
  }

  const propRef = db.collection('properties').doc(params.propertyId);
  const endDate = addDays(params.startDate, params.horizonDays);

  const [propSnap, categoriesSnap, rateSnap, oooSnap] = await Promise.all([
    propRef.get(),
    propRef.collection('roomCategories').get(),
    propRef.collection('rateCalendars').get(),
    propRef
      .collection('roomSchedules')
      .where('dateKey', '>=', params.startDate)
      .where('dateKey', '<', endDate)
      .get(),
  ]);

  if (!propSnap.exists) {
    return 0;
  }
  const propData = propSnap.data() as Partial<PropertyDoc>;
  const defaultOverbookingBuffer = Number(propData.overbookingBuffer ?? 0);

  const categoryFilter = params.categoryIds ? new Set(params.categoryIds) : null;
  const categories: RoomCategoryDoc[] = [];
  for (const doc of categoriesSnap.docs) {
    const data = doc.data() as RoomCategoryDoc;
    const catId = data.id ?? doc.id;
    if (categoryFilter && !categoryFilter.has(catId)) {
      continue;
    }
    categories.push({ ...data, id: catId });
  }

  if (categories.length === 0) {
    return 0;
  }

  const rulesByCat = new Map<string, RateRule[]>();
  for (const doc of rateSnap.docs) {
    const data = doc.data() as RateCalendarDoc;
    const rule: RateRule = {
      id: data.id ?? doc.id,
      categoryId: data.categoryId,
      name: data.name,
      startDate: data.startDate,
      endDate: data.endDate,
      daysOfWeek: data.daysOfWeek,
      rateCentavos: data.rateCentavos,
      multiplierBps: data.multiplierBps,
      priority: data.priority,
    };
    const list = rulesByCat.get(data.categoryId) ?? [];
    list.push(rule);
    rulesByCat.set(data.categoryId, list);
  }

  const oooCounts = new Map<string, number>();
  for (const doc of oooSnap.docs) {
    const data = doc.data() as RoomScheduleDoc;
    if (data.lockType !== 'out_of_order') continue;
    const key = availabilityDocId(data.categoryId, data.dateKey);
    oooCounts.set(key, (oooCounts.get(key) ?? 0) + 1);
  }

  const targets: AvailabilityTarget[] = [];
  for (const cat of categories) {
    const catRules = rulesByCat.get(cat.id) ?? [];
    for (let offset = 0; offset < params.horizonDays; offset++) {
      const dateKey = addDays(params.startDate, offset);
      const docId = availabilityDocId(cat.id, dateKey);
      const oooCount = oooCounts.get(docId) ?? 0;
      const physicalRooms = Math.max(0, cat.physicalRoomCount - oooCount);
      const rateCentavos = resolveNightlyRateCentavos({
        baseRateCentavos: cat.baseRateCentavos,
        dateKey,
        rules: catRules,
      });
      targets.push({
        ref: propRef.collection('availability').doc(docId),
        categoryId: cat.id,
        dateKey,
        physicalRooms,
        rateCentavos,
      });
    }
  }

  const existingByPath = new Map<string, AvailabilityDoc | null>();
  for (let i = 0; i < targets.length; i += READ_CHUNK_SIZE) {
    const chunk = targets.slice(i, i + READ_CHUNK_SIZE);
    const snaps = await db.getAll(...chunk.map((t) => t.ref));
    for (const snap of snaps) {
      existingByPath.set(snap.ref.path, snap.exists ? (snap.data() as AvailabilityDoc) : null);
    }
  }

  const writes: PendingWrite[] = [];
  for (const target of targets) {
    const existing = existingByPath.get(target.ref.path);
    if (existing) {
      if (
        existing.physicalRooms !== target.physicalRooms ||
        existing.rateCentavos !== target.rateCentavos
      ) {
        writes.push({
          kind: 'update',
          ref: target.ref,
          data: {
            physicalRooms: target.physicalRooms,
            rateCentavos: target.rateCentavos,
          },
        });
      }
    } else {
      writes.push({
        kind: 'set',
        ref: target.ref,
        data: {
          categoryId: target.categoryId,
          dateKey: target.dateKey,
          physicalRooms: target.physicalRooms,
          overbookingBuffer: defaultOverbookingBuffer,
          sold: 0,
          activeHolds: 0,
          rateCentavos: target.rateCentavos,
        },
      });
    }
  }

  for (let i = 0; i < writes.length; i += WRITE_BATCH_SIZE) {
    const chunk = writes.slice(i, i + WRITE_BATCH_SIZE);
    const batch = db.batch();
    for (const op of chunk) {
      if (op.kind === 'set') {
        batch.set(op.ref, op.data);
      } else {
        batch.update(op.ref, op.data);
      }
    }
    await batch.commit();
  }

  return writes.length;
}

export const rollPropertyDayAndInventory = onSchedule(
  {
    schedule: '5 0 * * *',
    timeZone: 'Asia/Manila',
    retryCount: 3,
    minBackoffSeconds: 30,
    maxBackoffSeconds: 300,
  },
  async () => {
    const todayKey = manilaTodayDateKey();
    const propsSnap = await db.collection('properties').get();

    for (const propDoc of propsSnap.docs) {
      const propData = propDoc.data() as Partial<PropertyDoc>;
      const currentBusinessDate = propData.businessDate ?? todayKey;
      const targetDate = currentBusinessDate < todayKey ? todayKey : currentBusinessDate;

      if (currentBusinessDate < todayKey) {
        await propDoc.ref.update({
          businessDate: targetDate,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      const materializedDocs = await materializePropertyAvailability({
        propertyId: propDoc.id,
        startDate: targetDate,
        horizonDays: 365,
      });

      logStructured('info', 'Scheduled property day and inventory rollover completed', {
        propertyId: propDoc.id,
        operation: 'rollPropertyDayAndInventory',
        count: materializedDocs,
        outcome: 'ok',
      });
    }
  },
);

export const rollInventoryNow = onCall(async (request): Promise<RollInventoryNowResponse> => {
  const input = parseSchema(RollInventoryNowSchema, request.data);
  const staff = requireStaff(request, ['admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const propSnap = await propRef.get();
  if (!propSnap.exists) {
    throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
  }

  const propData = propSnap.data() as PropertyDoc;
  let businessDate = propData.businessDate;
  if (input.advanceBusinessDate === true) {
    const todayKey = manilaTodayDateKey();
    if (businessDate < todayKey) {
      businessDate = todayKey;
      await propRef.update({
        businessDate,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  }

  const horizonDays = input.horizonDays ?? 90;
  const materializedDocs = await materializePropertyAvailability({
    propertyId: input.propertyId,
    startDate: businessDate,
    horizonDays,
  });

  logStructured('info', 'Manual inventory rollover completed', {
    propertyId: input.propertyId,
    operation: 'rollInventoryNow',
    actorUid: staff.uid,
    actorRole: staff.role,
    count: materializedDocs,
    outcome: 'ok',
  });

  return {
    propertyId: input.propertyId,
    businessDate,
    materializedDocs,
  };
});
