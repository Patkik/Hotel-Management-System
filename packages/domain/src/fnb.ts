import {
  CURRENCY,
  type FnbOrderEvent,
  type FnbOrderStatus,
  type PaymentMethodHint,
} from './constants';
import type { FnbOrderDoc, TimestampLike } from './contracts';
import { assertCentavos, sumCentavos } from './money';
import {
  buildReceiptNumber,
  resolvePropertyReceiptHeader,
  type PropertyHeaderSource,
  type ReceiptLineItem,
  type ReceiptStampStatus,
  type TransactionReceiptDto,
} from './receipt';

export class InvalidFnbTransitionError extends Error {
  public readonly from: FnbOrderStatus;
  public readonly event: FnbOrderEvent;

  constructor(from: FnbOrderStatus, event: FnbOrderEvent) {
    super(`Illegal F&B order transition: cannot apply '${event}' from '${from}'`);
    this.name = 'InvalidFnbTransitionError';
    this.from = from;
    this.event = event;
  }
}

const FNB_TRANSITIONS: Record<FnbOrderStatus, Partial<Record<FnbOrderEvent, FnbOrderStatus>>> = {
  queued: {
    start_prep: 'preparing',
    cancel: 'cancelled',
  },
  preparing: {
    mark_ready: 'ready',
    cancel: 'cancelled',
  },
  ready: {
    mark_served: 'served',
  },
  served: {
    request_tray_pickup: 'served',
    mark_tray_collected: 'served',
  },
  cancelled: {},
};

/**
 * Pure finite-state transition function for Kitchen Display System (KDS) & Room Service orders.
 */
export function transitionFnbOrder(
  from: FnbOrderStatus,
  event: FnbOrderEvent,
): FnbOrderStatus {
  const next = FNB_TRANSITIONS[from]?.[event];
  if (!next) {
    throw new InvalidFnbTransitionError(from, event);
  }
  return next;
}

export interface FnbLineItemPriceInput {
  unitPriceCentavos: number;
  quantity: number;
}

/**
 * Computes exact integer centavo order total across F&B line items.
 */
export function computeFnbOrderTotalCentavos(
  items: readonly FnbLineItemPriceInput[],
): number {
  if (items.length === 0) {
    return 0;
  }

  const lineTotals: number[] = [];
  for (const item of items) {
    assertCentavos(item.unitPriceCentavos);
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1) {
      throw new RangeError(`quantity must be a positive safe integer (got ${item.quantity})`);
    }
    const lineTotal = item.unitPriceCentavos * item.quantity;
    assertCentavos(lineTotal);
    lineTotals.push(lineTotal);
  }

  return sumCentavos(lineTotals);
}

function fnbTimestampToMs(value: TimestampLike | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.getTime();
  }
  if (value && typeof value === 'object') {
    if ('toDate' in value && typeof value.toDate === 'function') {
      return value.toDate().getTime();
    }
    if ('seconds' in value && typeof value.seconds === 'number') {
      return value.seconds * 1000 + Math.floor((value.nanoseconds ?? 0) / 1_000_000);
    }
  }
  return Date.now();
}

const MANILA_OFFSET_MS = 8 * 3_600_000;
const MONTH_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function formatManilaDate(epochMs: number): string {
  const d = new Date(epochMs + MANILA_OFFSET_MS);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = MONTH_LABELS[d.getUTCMonth()] ?? 'Jan';
  return `${day} ${month} ${d.getUTCFullYear()}`;
}

export interface BuildFnbReceiptParams {
  order: FnbOrderDoc;
  propertyHeader?: PropertyHeaderSource | null;
  methodHint?: PaymentMethodHint;
  providerRef?: string | null;
  scope: 'staff' | 'public';
}

const CHANNEL_TITLES: Record<FnbOrderDoc['channel'], string> = {
  cafe_dine_in: 'Casa Mabini Café — Dine-In',
  cafe_takeout: 'Casa Mabini Café — Takeout',
  room_service: 'In-Room Dining (Room Service)',
  breakfast_entitlement: 'Complimentary Heritage Breakfast',
};

/**
 * Builds a Philippine A4 / 80mm thermal POS TransactionReceiptDto for an F&B order.
 * Enforces the Staff-Only Room Visualization Firewall: strips roomLabel when scope === 'public'.
 */
export function buildFnbOrderReceipt(
  params: BuildFnbReceiptParams,
): TransactionReceiptDto {
  const { order, propertyHeader, methodHint, providerRef, scope } = params;
  const issuedAtMs = fnbTimestampToMs(order.updatedAt ?? order.createdAt);
  const header = resolvePropertyReceiptHeader(propertyHeader);

  const items: ReceiptLineItem[] = order.items.map((line) => ({
    label: `${line.quantity} × ${line.name}`,
    detail: line.notes?.trim() ? line.notes.trim() : undefined,
    amountCentavos: line.lineTotalCentavos,
    direction: 'debit',
  }));

  const isPaid =
    order.paymentStatus === 'paid' || order.settlementMode === 'included_breakfast';
  const paidCentavos = isPaid ? order.totalCentavos : 0;
  const balanceCentavos = Math.max(0, order.totalCentavos - paidCentavos);
  const stampStatus: ReceiptStampStatus =
    order.paymentStatus === 'refunded'
      ? 'REFUNDED'
      : isPaid
        ? 'PAID'
        : 'UNPAID';

  const paymentMethodLabel =
    order.settlementMode === 'charge_to_room'
      ? `Charged to Room Folio (${order.confirmationCode ?? 'In-House'})`
      : order.settlementMode === 'included_breakfast'
        ? 'Meal Plan Entitlement (BB)'
        : methodHint
          ? `PayMongo (${methodHint.toUpperCase()})`
          : 'PayMongo Checkout';

  const receipt: TransactionReceiptDto = {
    receiptNumber: buildReceiptNumber(
      isPaid ? 'OR' : 'AR',
      order.orderNumber,
      order.paymentSessionId ?? order.id,
    ),
    issuedAtMs,
    header,
    confirmationCode: order.confirmationCode ?? order.orderNumber,
    guestName: order.guestName,
    categoryName: CHANNEL_TITLES[order.channel],
    checkIn: order.businessDate,
    checkOut: order.businessDate,
    nights: 1,
    items,
    totalCentavos: order.totalCentavos,
    paidCentavos,
    refundedCentavos: 0,
    balanceCentavos,
    currency: CURRENCY,
    paymentReference: providerRef ?? order.paymentSessionId ?? order.orderNumber,
    paymentMethodLabel,
    stampStatus,
    stampDateLabel: formatManilaDate(issuedAtMs),
    scope,
    notes: order.notes,
  };

  // Staff-Only Room Visualization Firewall: roomLabel is ONLY attached for staff scope.
  if (scope === 'staff' && order.roomNumber) {
    receipt.roomLabel = `Room ${order.roomNumber}`;
  }

  return receipt;
}
