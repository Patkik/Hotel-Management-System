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
import { FieldValue, Timestamp, db } from '../firebase';

const THIRTY_DAYS_MS = 30 * 86_400_000;
const FOURTEEN_DAYS_MS = 14 * 86_400_000;

export function thirtyDaysFromNowTimestamp(nowMs = Date.now()): Timestamp {
  return Timestamp.fromMillis(nowMs + THIRTY_DAYS_MS);
}

export function fourteenDaysFromNowTimestamp(nowMs = Date.now()): Timestamp {
  return Timestamp.fromMillis(nowMs + FOURTEEN_DAYS_MS);
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    if (obj[key] !== undefined) {
      sorted[key] = canonicalizeValue(obj[key]);
    }
  }
  return sorted;
}

export function computeRequestHash(payload: unknown): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(canonicalizeValue(payload)), 'utf8')
    .digest('hex');
}

/**
 * Validates an existing idempotency document snapshot inside a transaction.
 * Returns the cached result on hit, throws 'aborted' if in-progress, or throws 'failed-precondition' on payload mismatch.
 */
export function checkIdempotencySnap<T>(
  snap: DocumentSnapshot,
  requestHash?: string,
): T | null {
  if (!snap.exists) {
    return null;
  }
  const data = snap.data() as {
    status?: 'in_progress' | 'completed';
    requestHash?: string;
    result?: T;
    response?: T;
  };
  if (requestHash && data.requestHash && data.requestHash !== requestHash) {
    throw new HttpsError(
      'failed-precondition',
      'Idempotency key reused with different request parameters',
    );
  }
  if (data.status === 'in_progress') {
    throw new HttpsError(
      'aborted',
      'Concurrent duplicate request in progress; please retry',
    );
  }
  return (data.result ?? data.response ?? null) as T | null;
}

export function writeIdempotencyInProgress(
  tx: Transaction,
  idemRef: DocumentReference,
  params: {
    key: string;
    uid: string;
    operation: string;
    requestHash: string;
  },
): void {
  tx.set(idemRef, {
    key: params.key,
    uid: params.uid,
    operation: params.operation,
    status: 'in_progress',
    requestHash: params.requestHash,
    expireAt: thirtyDaysFromNowTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
  });
}

export function writeIdempotencyCompleted(
  tx: Transaction,
  idemRef: DocumentReference,
  params: {
    key: string;
    uid: string;
    operation: string;
    requestHash?: string;
    result: unknown;
  },
): void {
  tx.set(idemRef, {
    key: params.key,
    uid: params.uid,
    operation: params.operation,
    status: 'completed',
    ...(params.requestHash ? { requestHash: params.requestHash } : {}),
    result: params.result,
    expireAt: thirtyDaysFromNowTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
  });
}

export function writeWebhookEvent(
  tx: Transaction,
  webhookEventRef: DocumentReference,
  params: {
    eventId: string;
    type: string;
    sessionId: string | null;
    status: 'processed' | 'ignored';
  },
): void {
  tx.set(webhookEventRef, {
    eventId: params.eventId,
    type: params.type,
    sessionId: params.sessionId,
    status: params.status,
    processedAt: FieldValue.serverTimestamp(),
    expireAt: thirtyDaysFromNowTimestamp(),
  });
}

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

export function auditDayRef(
  propRef: DocumentReference,
  businessDate: string,
): DocumentReference {
  return propRef.collection('auditDays').doc(businessDate);
}

/**
 * Verifies that `auditDays/{businessDate}` is not locked by Night Audit.
 * Callers should include `auditDayRef(propRef, businessDate)` in `txGetAllSorted`
 * and pass `snaps` to keep all transaction reads before writes.
 */
export async function assertBusinessDayNotLocked(
  tx: Transaction,
  propRef: DocumentReference,
  businessDate: string,
  snaps?: Map<string, DocumentSnapshot>,
): Promise<void> {
  const ref = auditDayRef(propRef, businessDate);
  const auditSnap = snaps?.get(ref.path) ?? (await tx.get(ref));
  if (auditSnap.exists && auditSnap.data()?.status === 'locked') {
    throw new HttpsError(
      'failed-precondition',
      `Business day '${businessDate}' is locked by Night Audit`,
    );
  }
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
