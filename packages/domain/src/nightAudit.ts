import type {
  BookingDoc,
  NightAuditFlashSummary,
  NightAuditNoShowCandidate,
  NightAuditPaymentMethodTotals,
  NightAuditUnsettledBooking,
  PaymentSessionDoc,
  RoomDoc,
  TimestampLike,
  TransactionDoc,
} from './contracts';
import { assertCentavos, sumCentavos } from './money';
import { type PropertyHeaderSource, resolvePropertyReceiptHeader } from './receipt';
import { parseUtcDateKey } from './stay';

const MANILA_OFFSET_MS = 8 * 3_600_000;
const TIME_24_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

function assertFiniteMs(epochMs: number): number {
  if (!Number.isFinite(epochMs)) {
    throw new RangeError(`Expected finite epoch milliseconds (got ${epochMs})`);
  }
  return epochMs;
}

function toTimestampMs(value: TimestampLike | undefined): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'object') {
    if (typeof value.toDate === 'function') {
      const ms = value.toDate().getTime();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof value.seconds === 'number') {
      return value.seconds * 1000 + Math.floor((value.nanoseconds ?? 0) / 1_000_000);
    }
  }
  return null;
}

/**
 * Formats UTC epoch ms to YYYY-MM-DD in Asia/Manila (+08:00, fixed offset, no DST).
 */
export function formatManilaDateKeyFromMs(epochMs: number): string {
  const safeMs = assertFiniteMs(epochMs);
  const manila = new Date(safeMs + MANILA_OFFSET_MS);
  const year = manila.getUTCFullYear().toString().padStart(4, '0');
  const month = (manila.getUTCMonth() + 1).toString().padStart(2, '0');
  const day = manila.getUTCDate().toString().padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats UTC epoch ms to HH:MM (24-hour) in Asia/Manila (+08:00).
 */
export function formatManilaTimeHHMM(epochMs: number): string {
  const safeMs = assertFiniteMs(epochMs);
  const manila = new Date(safeMs + MANILA_OFFSET_MS);
  const hh = manila.getUTCHours().toString().padStart(2, '0');
  const mm = manila.getUTCMinutes().toString().padStart(2, '0');
  return `${hh}:${mm}`;
}

export interface IsPastNightAuditCutoffInput {
  businessDate: string;
  cutoffTime: string;
  nowMs: number;
}

export function isPastNightAuditCutoff(input: IsPastNightAuditCutoffInput): boolean {
  parseUtcDateKey(input.businessDate);
  if (!TIME_24_REGEX.test(input.cutoffTime)) {
    throw new RangeError(`Invalid HH:MM cutoffTime: ${input.cutoffTime}`);
  }
  const todayManila = formatManilaDateKeyFromMs(input.nowMs);
  const timeManila = formatManilaTimeHHMM(input.nowMs);

  return (
    input.businessDate < todayManila ||
    (input.businessDate === todayManila && timeManila >= input.cutoffTime)
  );
}

export interface FindNoShowCandidatesInput {
  bookings: readonly BookingDoc[];
  businessDate: string;
  cutoffTime: string;
  nowMs: number;
}

export function findNoShowCandidates(
  input: FindNoShowCandidatesInput,
): NightAuditNoShowCandidate[] {
  parseUtcDateKey(input.businessDate);
  const pastCutoffForDate = isPastNightAuditCutoff({
    businessDate: input.businessDate,
    cutoffTime: input.cutoffTime,
    nowMs: input.nowMs,
  });

  return input.bookings
    .filter((b) => b.status === 'confirmed' && b.checkIn <= input.businessDate)
    .map((b) => ({
      bookingId: b.id,
      confirmationCode: b.confirmationCode,
      guestName: b.guest.fullName,
      categoryId: b.categoryId,
      roomId: b.roomId,
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      totalCentavos: assertCentavos(b.totalCentavos),
      paidCentavos: assertCentavos(b.paidCentavos),
      balanceCentavos: assertCentavos(b.balanceCentavos),
      pastCutoff: b.checkIn < input.businessDate || pastCutoffForDate,
    }))
    .sort(
      (a, b) =>
        a.checkIn.localeCompare(b.checkIn) ||
        a.confirmationCode.localeCompare(b.confirmationCode),
    );
}

export function findUnsettledCheckedOuts(
  bookings: readonly BookingDoc[],
): NightAuditUnsettledBooking[] {
  return bookings
    .filter((b) => b.status === 'checked_out' && assertCentavos(b.balanceCentavos) > 0)
    .map((b) => ({
      bookingId: b.id,
      confirmationCode: b.confirmationCode,
      guestName: b.guest.fullName,
      categoryId: b.categoryId,
      roomId: b.roomId,
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      totalCentavos: assertCentavos(b.totalCentavos),
      paidCentavos: assertCentavos(b.paidCentavos),
      balanceCentavos: assertCentavos(b.balanceCentavos),
      paymentStatus: b.paymentStatus,
    }))
    .sort(
      (a, b) =>
        a.checkOut.localeCompare(b.checkOut) ||
        a.confirmationCode.localeCompare(b.confirmationCode),
    );
}

export interface ComputeNightAuditFlashSummaryInput {
  propertyId: string;
  businessDate: string;
  property?: PropertyHeaderSource;
  rooms: readonly RoomDoc[];
  bookings: readonly BookingDoc[];
  transactions: readonly TransactionDoc[];
  paymentSessions?:
    | readonly PaymentSessionDoc[]
    | ReadonlyMap<string, PaymentSessionDoc>;
  generatedAtMs?: number;
}

export function computeNightAuditFlashSummary(
  input: ComputeNightAuditFlashSummaryInput,
): NightAuditFlashSummary {
  parseUtcDateKey(input.businessDate);
  const generatedAtMs = assertFiniteMs(input.generatedAtMs ?? Date.now());

  const sessionMap = new Map<string, PaymentSessionDoc>();
  if (input.paymentSessions instanceof Map) {
    for (const [id, sess] of input.paymentSessions.entries()) {
      sessionMap.set(id, sess);
    }
  } else if (Array.isArray(input.paymentSessions)) {
    for (const sess of input.paymentSessions) {
      sessionMap.set(sess.id, sess);
    }
  }

  let roomDebits = 0;
  let roomCredits = 0;
  let extraDebits = 0;
  let extraCredits = 0;
  const paymentsByMethod: NightAuditPaymentMethodTotals = {
    qrph: 0,
    gcash: 0,
    maya: 0,
    card: 0,
    checkout_session: 0,
  };
  let grossPaymentsCentavos = 0;
  let refundsCentavos = 0;

  for (const tx of input.transactions) {
    const amt = assertCentavos(tx.amountCentavos);
    const createdMs = toTimestampMs(tx.createdAt);
    const txDate =
      tx.businessDate ??
      (createdMs !== null ? formatManilaDateKeyFromMs(createdMs) : null);

    if (txDate !== input.businessDate) {
      continue;
    }

    if (
      tx.type === 'stay_charge' ||
      tx.type === 'stay_modification_delta' ||
      tx.type === 'upgrade_delta'
    ) {
      if (tx.direction === 'debit') {
        roomDebits = assertCentavos(roomDebits + amt);
      } else {
        roomCredits = assertCentavos(roomCredits + amt);
      }
    } else if (tx.type === 'folio_extra' || tx.type === 'folio_extra_adjustment') {
      if (tx.direction === 'debit') {
        extraDebits = assertCentavos(extraDebits + amt);
      } else {
        extraCredits = assertCentavos(extraCredits + amt);
      }
    } else if (tx.type === 'paymongo_payment') {
      const methodHint =
        (tx.paymentSessionId ? sessionMap.get(tx.paymentSessionId)?.methodHint : undefined) ??
        'checkout_session';
      paymentsByMethod[methodHint] = assertCentavos(paymentsByMethod[methodHint] + amt);
      grossPaymentsCentavos = assertCentavos(grossPaymentsCentavos + amt);
    } else if (tx.type === 'paymongo_refund') {
      refundsCentavos = assertCentavos(refundsCentavos + amt);
    }
  }

  const roomChargesCentavos = assertCentavos(Math.max(0, roomDebits - roomCredits));
  const folioExtrasCentavos = assertCentavos(Math.max(0, extraDebits - extraCredits));
  const totalChargesCentavos = assertCentavos(roomChargesCentavos + folioExtrasCentavos);
  const netCollectionsCentavos = assertCentavos(
    Math.max(0, grossPaymentsCentavos - refundsCentavos),
  );

  const nonOooRoomIds = new Set<string>();
  let outOfOrderRooms = 0;
  for (const room of input.rooms) {
    if (room.housekeepingStatus === 'out_of_order') {
      outOfOrderRooms++;
    } else {
      nonOooRoomIds.add(room.id);
    }
  }
  const totalPhysicalRooms = Math.max(0, input.rooms.length - outOfOrderRooms);

  const occupiedRoomIds = new Set<string>();
  let arrivalsCount = 0;
  let departuresCount = 0;
  let noShowCount = 0;
  const unsettledBalances: number[] = [];
  const openReceivableBalances: number[] = [];

  for (const b of input.bookings) {
    const balance = assertCentavos(b.balanceCentavos);

    if (b.status === 'checked_in' && b.roomId && nonOooRoomIds.has(b.roomId)) {
      occupiedRoomIds.add(b.roomId);
    }
    if (b.checkIn === input.businessDate && b.status !== 'cancelled') {
      arrivalsCount++;
    }
    if (b.checkOut === input.businessDate && b.status === 'checked_out') {
      departuresCount++;
    }
    if (
      b.status === 'no_show' &&
      b.checkIn <= input.businessDate &&
      b.checkOut >= input.businessDate
    ) {
      noShowCount++;
    }
    if (b.status === 'checked_out' && balance > 0) {
      unsettledBalances.push(balance);
    }
    if (
      (b.status === 'pending_payment' ||
        b.status === 'confirmed' ||
        b.status === 'checked_in' ||
        b.status === 'checked_out') &&
      balance > 0
    ) {
      openReceivableBalances.push(balance);
    }
  }

  const occupiedRooms = occupiedRoomIds.size;
  const occupancyBps =
    totalPhysicalRooms > 0 ? Math.round((occupiedRooms * 10_000) / totalPhysicalRooms) : 0;

  const unsettledCheckedOutCount = unsettledBalances.length;
  const unsettledCheckedOutTotalCentavos = sumCentavos(unsettledBalances);
  const openReceivablesCentavos = sumCentavos(openReceivableBalances);

  const cleanProp =
    input.propertyId
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '') || 'PROP';
  const zReadingNumber = `Z-${cleanProp}-${input.businessDate.replace(/-/g, '')}`;

  return {
    businessDate: input.businessDate,
    zReadingNumber,
    header: resolvePropertyReceiptHeader(input.property),
    totalPhysicalRooms,
    outOfOrderRooms,
    occupiedRooms,
    occupancyBps,
    arrivalsCount,
    departuresCount,
    noShowCount,
    roomChargesCentavos,
    folioExtrasCentavos,
    totalChargesCentavos,
    paymentsByMethod,
    grossPaymentsCentavos,
    refundsCentavos,
    netCollectionsCentavos,
    unsettledCheckedOutCount,
    unsettledCheckedOutTotalCentavos,
    openReceivablesCentavos,
    generatedAtMs,
  };
}
