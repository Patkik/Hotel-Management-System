import crypto from 'node:crypto';
import type {
  DocumentReference,
  DocumentSnapshot,
  Transaction,
} from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import type { z } from 'zod';
import {
  assertCentavos,
  nightsOf,
  type RateCalendarDoc,
  type StaffRole,
} from '@hms/domain';
import { resolveNightlyRateCentavos, type RateRule } from '@hms/revenue';
import { FieldValue, db } from '../firebase';

export function computeNightsOrThrow(checkIn: string, checkOut: string): string[] {
  try {
    return nightsOf(checkIn, checkOut);
  } catch (err) {
    if (err instanceof RangeError) {
      throw new HttpsError('invalid-argument', err.message);
    }
    throw err;
  }
}

export function parseSchema<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const message = firstIssue
      ? `${firstIssue.path.join('.') || 'input'}: ${firstIssue.message}`
      : 'Invalid input';
    throw new HttpsError('invalid-argument', message, result.error.issues);
  }
  return result.data;
}

function compareDocPaths(a: DocumentReference, b: DocumentReference): number {
  if (a.path < b.path) return -1;
  if (a.path > b.path) return 1;
  return 0;
}

/**
 * Deduplicates DocumentReferences and sorts them lexicographically by `.path`
 * before executing `tx.getAll(...)` to guarantee deterministic lock ordering.
 */
export async function txGetAllSorted(
  tx: Transaction,
  refs: readonly DocumentReference[],
): Promise<Map<string, DocumentSnapshot>> {
  const uniqueByPath = new Map<string, DocumentReference>();
  for (const ref of refs) {
    if (!uniqueByPath.has(ref.path)) {
      uniqueByPath.set(ref.path, ref);
    }
  }
  const sortedRefs = [...uniqueByPath.values()].sort(compareDocPaths);
  const result = new Map<string, DocumentSnapshot>();
  if (sortedRefs.length === 0) {
    return result;
  }
  const snapshots = await tx.getAll(...sortedRefs);
  for (const snap of snapshots) {
    result.set(snap.ref.path, snap);
  }
  return result;
}

export function hashStayToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function generateStayToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function writeAuditLog(
  tx: Transaction,
  propertyId: string,
  entry: {
    actorUid: string;
    actorRole: StaffRole | 'system' | 'webhook';
    action: string;
    targetPath: string;
    metadata: Record<string, string | number | boolean | null>;
  },
): void {
  const logRef = db
    .collection('properties')
    .doc(propertyId)
    .collection('auditLogs')
    .doc();
  tx.set(logRef, {
    id: logRef.id,
    actorUid: entry.actorUid,
    actorRole: entry.actorRole,
    action: entry.action,
    targetPath: entry.targetPath,
    metadata: entry.metadata,
    createdAt: FieldValue.serverTimestamp(),
  });
}

export async function loadCategoryRateRules(
  propertyId: string,
  categoryId: string,
): Promise<RateRule[]> {
  const snap = await db
    .collection('properties')
    .doc(propertyId)
    .collection('rateCalendars')
    .where('categoryId', '==', categoryId)
    .get();

  return snap.docs.map((doc) => {
    const data = doc.data() as RateCalendarDoc;
    return {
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
  });
}

export function quoteStayNightsCentavos(
  baseRateCentavos: number,
  nights: readonly string[],
  rules: readonly RateRule[],
): { nightlyRates: number[]; totalCentavos: number } {
  assertCentavos(baseRateCentavos);
  const nightlyRates: number[] = [];
  let totalCentavos = 0;
  for (const dateKey of nights) {
    const rate = assertCentavos(
      resolveNightlyRateCentavos({
        baseRateCentavos,
        dateKey,
        rules,
      }),
    );
    nightlyRates.push(rate);
    totalCentavos = assertCentavos(totalCentavos + rate);
  }
  return { nightlyRates, totalCentavos };
}
