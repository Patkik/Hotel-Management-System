import {
  CURRENCY,
  DEFAULT_PROPERTY_RECEIPT_HEADER,
  type PaymentMethodHint,
  type PropertyReceiptHeader,
} from './constants';
import type {
  BookingDoc,
  GetDevPaymentSessionResponse,
  GetPublicStayResponse,
  HoldDoc,
  PaymentSessionDoc,
  PropertyDoc,
  PublicStayPaymentEntry,
  TimestampLike,
  TransactionDoc,
} from './contracts';
import { assertCentavos, formatPhpFromCentavos, sumCentavos } from './money';
import { nightsOf } from './stay';

export type ReceiptFormat = 'a4' | 'thermal_80mm';
export type ReceiptStampStatus = 'PAID' | 'PARTIAL' | 'REFUNDED' | 'UNPAID';

export interface ReceiptLineItem {
  label: string;
  detail?: string;
  amountCentavos: number;
  direction: 'debit' | 'credit';
}

export interface TransactionReceiptDto {
  receiptNumber: string;
  issuedAtMs: number;
  header: PropertyReceiptHeader;
  confirmationCode: string;
  guestName: string;
  guestContact?: string;
  categoryName: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  items: ReceiptLineItem[];
  totalCentavos: number;
  paidCentavos: number;
  refundedCentavos: number;
  balanceCentavos: number;
  currency: typeof CURRENCY;
  paymentReference: string;
  paymentMethodLabel: string;
  stampStatus: ReceiptStampStatus;
  stampDateLabel: string;
  scope: 'staff' | 'public';
  // Staff-only optional room label; MUST remain undefined for scope === 'public'
  roomLabel?: string;
  notes?: string;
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

function sanitizeCodeSegment(raw: string, maxLen: number): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return 'REF';
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(-maxLen);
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

function formatManilaDateLabel(epochMs: number): string {
  const safeMs = Number.isFinite(epochMs) ? epochMs : Date.now();
  const manila = new Date(safeMs + MANILA_OFFSET_MS);
  const day = String(manila.getUTCDate()).padStart(2, '0');
  const month = MONTH_LABELS[manila.getUTCMonth()] ?? 'Jan';
  const year = manila.getUTCFullYear();
  return `${day} ${month} ${year}`;
}

function nonBlankOrFallback(value: string | undefined | null, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

export type PropertyHeaderSource =
  | PropertyReceiptHeader
  | Partial<Pick<PropertyDoc, 'name' | 'tin' | 'address' | 'phone' | 'email'>>
  | null
  | undefined;

export function resolvePropertyReceiptHeader(source?: PropertyHeaderSource): PropertyReceiptHeader {
  if (!source) {
    return { ...DEFAULT_PROPERTY_RECEIPT_HEADER };
  }

  const rawName =
    'propertyName' in source
      ? source.propertyName
      : 'name' in source
        ? source.name
        : undefined;

  const email = nonBlankOrFallback(
    source.email,
    DEFAULT_PROPERTY_RECEIPT_HEADER.email ?? 'concierge@casamabini.ph',
  );

  return {
    propertyName: nonBlankOrFallback(rawName, DEFAULT_PROPERTY_RECEIPT_HEADER.propertyName),
    tin: nonBlankOrFallback(source.tin, DEFAULT_PROPERTY_RECEIPT_HEADER.tin),
    address: nonBlankOrFallback(source.address, DEFAULT_PROPERTY_RECEIPT_HEADER.address),
    phone: nonBlankOrFallback(source.phone, DEFAULT_PROPERTY_RECEIPT_HEADER.phone),
    email,
  };
}

export function buildReceiptNumber(
  prefix: 'OR' | 'AR',
  codeOrId: string,
  suffixId?: string,
): string {
  const primary = sanitizeCodeSegment(codeOrId, 10);
  if (suffixId && suffixId.trim().length > 0) {
    const suffix = sanitizeCodeSegment(suffixId, 8);
    return `${prefix}-CM-${primary}-${suffix}`;
  }
  return `${prefix}-CM-${primary}`;
}

export function formatPaymentMethodLabel(hint?: PaymentMethodHint | null): string {
  switch (hint) {
    case 'qrph':
      return 'PayMongo QR Ph';
    case 'gcash':
      return 'PayMongo GCash';
    case 'maya':
      return 'PayMongo Maya';
    case 'card':
      return 'PayMongo Card';
    case 'checkout_session':
    default:
      return 'PayMongo Checkout';
  }
}

export function resolveReceiptStampStatus(params: {
  totalCentavos: number;
  paidCentavos: number;
  refundedCentavos?: number;
}): ReceiptStampStatus {
  const totalCentavos = assertCentavos(params.totalCentavos);
  const paidCentavos = assertCentavos(params.paidCentavos);
  const refundedCentavos = assertCentavos(params.refundedCentavos ?? 0);
  const netPaid = Math.max(0, paidCentavos - refundedCentavos);

  if (paidCentavos > 0 && netPaid === 0) {
    return 'REFUNDED';
  }
  if (netPaid >= totalCentavos && totalCentavos > 0) {
    return 'PAID';
  }
  if (netPaid > 0) {
    return 'PARTIAL';
  }
  return 'UNPAID';
}

function formatChargeLabel(
  tx: TransactionDoc,
  categoryName: string,
  nights: number,
): string {
  const nightLabel = `${nights} ${nights === 1 ? 'Night' : 'Nights'}`;
  switch (tx.type) {
    case 'stay_charge':
      return `${categoryName} (${nightLabel})`;
    case 'stay_modification_delta':
      return 'Stay Modification Adjustment';
    case 'upgrade_delta':
      return 'Room Upgrade Adjustment';
    case 'complimentary_upgrade':
      return 'Complimentary Room Upgrade';
    case 'folio_extra':
      return tx.reason || 'Folio Extra';
    case 'folio_extra_adjustment':
      return 'Folio Extra Adjustment';
    default:
      return `${categoryName} (${nightLabel})`;
  }
}

export interface BuildBookingTransactionReceiptInput {
  booking: Pick<
    BookingDoc,
    | 'id'
    | 'confirmationCode'
    | 'checkIn'
    | 'checkOut'
    | 'nights'
    | 'totalCentavos'
    | 'paidCentavos'
    | 'balanceCentavos'
    | 'refundedCentavos'
    | 'folioExtras'
    | 'extrasTotalCentavos'
    | 'guest'
    | 'createdAt'
  >;
  categoryName: string;
  property?: PropertyHeaderSource;
  transactions?: readonly TransactionDoc[];
  paymentSessions?: readonly PaymentSessionDoc[];
  focusTransaction?: TransactionDoc | null;
  focusSession?: PaymentSessionDoc | null;
  scope?: 'staff' | 'public';
  roomLabel?: string;
  issuedAtMs?: number;
  notes?: string;
}

export function buildBookingTransactionReceipt(
  input: BuildBookingTransactionReceiptInput,
): TransactionReceiptDto {
  const { booking, categoryName } = input;
  const scope = input.scope ?? 'staff';
  const totalCentavos = assertCentavos(booking.totalCentavos);
  const paidCentavos = assertCentavos(booking.paidCentavos);
  const refundedCentavos = assertCentavos(booking.refundedCentavos ?? 0);
  const balanceCentavos = assertCentavos(booking.balanceCentavos);

  const sessions = input.paymentSessions ?? [];
  const transactions = input.transactions ?? [];
  const sessionById = new Map<string, PaymentSessionDoc>();
  for (const s of sessions) {
    assertCentavos(s.amountCentavos);
    sessionById.set(s.id, s);
  }
  for (const tx of transactions) {
    assertCentavos(tx.amountCentavos);
  }
  if (input.focusTransaction) {
    assertCentavos(input.focusTransaction.amountCentavos);
  }
  if (input.focusSession) {
    assertCentavos(input.focusSession.amountCentavos);
  }

  const nightLabel = `${booking.nights} ${booking.nights === 1 ? 'Night' : 'Nights'}`;
  const items: ReceiptLineItem[] = [];

  const roomChargeTxs = transactions.filter(
    (tx) =>
      tx.type === 'stay_charge' ||
      tx.type === 'stay_modification_delta' ||
      tx.type === 'upgrade_delta' ||
      tx.type === 'complimentary_upgrade',
  );
  const extraChargeTxs = transactions.filter(
    (tx) => tx.type === 'folio_extra' || tx.type === 'folio_extra_adjustment',
  );

  const activeExtras = (booking.folioExtras ?? []).filter((e) => e.status === 'active');
  for (const extra of activeExtras) {
    assertCentavos(extra.unitPriceCentavos);
    assertCentavos(extra.totalCentavos);
  }
  const activeExtrasSum = sumCentavos(activeExtras.map((e) => e.totalCentavos));

  const hasStayChargeTx = roomChargeTxs.some((t) => t.type === 'stay_charge');
  if (!hasStayChargeTx) {
    let signedRoomDeltaSum = 0;
    for (const tx of roomChargeTxs) {
      if (tx.type === 'stay_modification_delta' || tx.type === 'upgrade_delta') {
        const amt = assertCentavos(tx.amountCentavos);
        signedRoomDeltaSum += tx.direction === 'debit' ? amt : -amt;
      }
    }
    items.push({
      label: `${categoryName} (${nightLabel})`,
      detail: `${booking.checkIn} to ${booking.checkOut}`,
      amountCentavos: Math.max(0, totalCentavos - activeExtrasSum - signedRoomDeltaSum),
      direction: 'debit',
    });
  }

  for (const tx of roomChargeTxs) {
    items.push({
      label: formatChargeLabel(tx, categoryName, booking.nights),
      detail: tx.reason || `${booking.checkIn} to ${booking.checkOut}`,
      amountCentavos: assertCentavos(tx.amountCentavos),
      direction: tx.direction,
    });
  }

  if (booking.folioExtras !== undefined) {
    for (const extra of activeExtras) {
      items.push({
        label: extra.label,
        detail: `${extra.quantity} × ${formatPhpFromCentavos(extra.unitPriceCentavos)}`,
        amountCentavos: extra.totalCentavos,
        direction: 'debit',
      });
    }
  } else {
    for (const tx of extraChargeTxs) {
      items.push({
        label: formatChargeLabel(tx, categoryName, booking.nights),
        detail: tx.reason || `${booking.checkIn} to ${booking.checkOut}`,
        amountCentavos: assertCentavos(tx.amountCentavos),
        direction: tx.direction,
      });
    }
  }

  const paymentAndRefundTxs = transactions.filter(
    (tx) => tx.type === 'paymongo_payment' || tx.type === 'paymongo_refund',
  );

  if (paymentAndRefundTxs.length > 0) {
    for (const tx of paymentAndRefundTxs) {
      const matchedSession = tx.paymentSessionId
        ? sessionById.get(tx.paymentSessionId)
        : undefined;
      if (tx.type === 'paymongo_payment') {
        items.push({
          label: matchedSession
            ? formatPaymentMethodLabel(matchedSession.methodHint)
            : 'PayMongo Payment',
          detail: tx.providerRef ? `Ref: ${tx.providerRef}` : tx.reason,
          amountCentavos: assertCentavos(tx.amountCentavos),
          direction: 'credit',
        });
      } else {
        items.push({
          label: 'PayMongo Refund',
          detail: tx.providerRef ? `${tx.reason} (Ref: ${tx.providerRef})` : tx.reason,
          amountCentavos: assertCentavos(tx.amountCentavos),
          direction: 'debit',
        });
      }
    }
  } else {
    const paidSessions = sessions.filter((s) => s.status === 'paid');
    if (paidSessions.length > 0) {
      for (const s of paidSessions) {
        const ref = s.paymongoPaymentId ?? (s.paymongoSessionId || s.id);
        items.push({
          label: formatPaymentMethodLabel(s.methodHint),
          detail: `Ref: ${ref}`,
          amountCentavos: assertCentavos(s.amountCentavos),
          direction: 'credit',
        });
      }
    } else if (paidCentavos > 0) {
      items.push({
        label: 'Payment Received',
        detail: `Settled on Folio (${booking.confirmationCode})`,
        amountCentavos: paidCentavos,
        direction: 'credit',
      });
    }

    if (refundedCentavos > 0) {
      items.push({
        label: 'Payment Refunded',
        detail: 'Folio refund adjustment',
        amountCentavos: refundedCentavos,
        direction: 'debit',
      });
    }
  }

  const stampStatus = resolveReceiptStampStatus({
    totalCentavos,
    paidCentavos,
    refundedCentavos,
  });

  const paidSessions = sessions.filter((s) => s.status === 'paid');
  const latestPaidSession = paidSessions[paidSessions.length - 1] ?? sessions[0] ?? null;
  const latestPaymentTx =
    paymentAndRefundTxs.filter((t) => t.type === 'paymongo_payment').at(-1) ?? null;

  const focusTx = input.focusTransaction ?? null;
  const focusSess =
    input.focusSession ??
    (focusTx?.paymentSessionId ? sessionById.get(focusTx.paymentSessionId) ?? null : null) ??
    latestPaidSession;

  let receiptNumber: string;
  let paymentReference: string;
  let paymentMethodLabel: string;

  if (focusTx) {
    const prefix = focusTx.type === 'paymongo_refund' ? 'AR' : 'OR';
    receiptNumber = buildReceiptNumber(prefix, booking.confirmationCode, focusTx.id);
    paymentReference =
      focusTx.providerRef ?? focusTx.paymentSessionId ?? focusTx.id;
    paymentMethodLabel =
      focusTx.type === 'paymongo_refund'
        ? 'PayMongo Refund'
        : formatPaymentMethodLabel(focusSess?.methodHint);
  } else if (input.focusSession) {
    const prefix = input.focusSession.status === 'paid' ? 'OR' : 'AR';
    receiptNumber = buildReceiptNumber(prefix, booking.confirmationCode, input.focusSession.id);
    paymentReference =
      input.focusSession.paymongoPaymentId ??
      (input.focusSession.paymongoSessionId || input.focusSession.id);
    paymentMethodLabel = formatPaymentMethodLabel(input.focusSession.methodHint);
  } else {
    const prefix = stampStatus === 'UNPAID' ? 'AR' : 'OR';
    const suffix = latestPaidSession?.id ?? latestPaymentTx?.id;
    receiptNumber = buildReceiptNumber(prefix, booking.confirmationCode, suffix);
    paymentReference =
      latestPaymentTx?.providerRef ??
      latestPaidSession?.paymongoPaymentId ??
      (latestPaidSession?.paymongoSessionId || undefined) ??
      (paidCentavos > 0 ? `FOLIO-${booking.confirmationCode}` : 'PENDING');
    paymentMethodLabel = latestPaidSession
      ? formatPaymentMethodLabel(latestPaidSession.methodHint)
      : paidCentavos > 0
        ? 'Front Desk / Folio'
        : 'PayMongo Checkout';
  }

  const resolvedTimestamp =
    input.issuedAtMs ??
    toTimestampMs(focusTx?.createdAt) ??
    toTimestampMs(focusSess?.paidAt) ??
    toTimestampMs(latestPaidSession?.paidAt) ??
    toTimestampMs(booking.createdAt) ??
    Date.now();

  const staffContact =
    scope === 'staff'
      ? nonBlankOrFallback(booking.guest.phone, '') ||
        nonBlankOrFallback(booking.guest.email, '') ||
        undefined
      : undefined;

  const staffRoomLabel =
    scope === 'staff' && input.roomLabel && input.roomLabel.trim().length > 0
      ? input.roomLabel.trim()
      : undefined;

  return {
    receiptNumber,
    issuedAtMs: resolvedTimestamp,
    header: resolvePropertyReceiptHeader(input.property),
    confirmationCode: booking.confirmationCode,
    guestName: booking.guest.fullName,
    ...(staffContact ? { guestContact: staffContact } : {}),
    categoryName,
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
    nights: booking.nights,
    items,
    totalCentavos,
    paidCentavos,
    refundedCentavos,
    balanceCentavos,
    currency: CURRENCY,
    paymentReference,
    paymentMethodLabel,
    stampStatus,
    stampDateLabel: formatManilaDateLabel(resolvedTimestamp),
    scope,
    ...(staffRoomLabel ? { roomLabel: staffRoomLabel } : {}),
    ...(input.notes ? { notes: input.notes } : {}),
  };
}

export interface BuildHoldTransactionReceiptInput {
  hold: Pick<
    HoldDoc,
    | 'id'
    | 'categoryId'
    | 'checkIn'
    | 'checkOut'
    | 'channel'
    | 'guestName'
    | 'guestContact'
    | 'amountCentavos'
    | 'status'
    | 'paymentSessionId'
    | 'createdAt'
  >;
  categoryName: string;
  property?: PropertyHeaderSource;
  paymentSession?: PaymentSessionDoc | null;
  scope?: 'staff' | 'public';
  roomLabel?: string;
  issuedAtMs?: number;
  notes?: string;
}

export function buildHoldTransactionReceipt(
  input: BuildHoldTransactionReceiptInput,
): TransactionReceiptDto {
  const { hold, categoryName, paymentSession } = input;
  const scope = input.scope ?? 'staff';
  const totalCentavos = assertCentavos(hold.amountCentavos);
  const nights = nightsOf(hold.checkIn, hold.checkOut).length;

  if (paymentSession) {
    assertCentavos(paymentSession.amountCentavos);
  }

  const isPaid = paymentSession?.status === 'paid' || hold.status === 'converted';
  const paidCentavos = isPaid
    ? assertCentavos(paymentSession?.amountCentavos ?? totalCentavos)
    : 0;
  const refundedCentavos = assertCentavos(paymentSession?.refundedCentavos ?? 0);
  const netPaid = Math.max(0, paidCentavos - refundedCentavos);
  const balanceCentavos = Math.max(0, totalCentavos - netPaid);

  const stampStatus = resolveReceiptStampStatus({
    totalCentavos,
    paidCentavos,
    refundedCentavos,
  });

  const prefix: 'OR' | 'AR' =
    stampStatus === 'PAID' || stampStatus === 'PARTIAL' ? 'OR' : 'AR';
  const receiptNumber = buildReceiptNumber(prefix, hold.id, paymentSession?.id);
  const paymentReference =
    paymentSession?.paymongoPaymentId ??
    (paymentSession?.paymongoSessionId || undefined) ??
    hold.paymentSessionId ??
    hold.id;
  const paymentMethodLabel = formatPaymentMethodLabel(paymentSession?.methodHint);

  const nightLabel = `${nights} ${nights === 1 ? 'Night' : 'Nights'}`;
  const items: ReceiptLineItem[] = [
    {
      label: `${categoryName} Hold (${nightLabel})`,
      detail: `${hold.checkIn} to ${hold.checkOut} · ${hold.channel.toUpperCase()}`,
      amountCentavos: totalCentavos,
      direction: 'debit',
    },
  ];

  if (paidCentavos > 0) {
    items.push({
      label: paymentMethodLabel,
      detail: `Ref: ${paymentReference}`,
      amountCentavos: paidCentavos,
      direction: 'credit',
    });
  }

  if (refundedCentavos > 0) {
    items.push({
      label: 'PayMongo Refund',
      detail: 'Hold refund adjustment',
      amountCentavos: refundedCentavos,
      direction: 'debit',
    });
  }

  const issuedAtMs =
    input.issuedAtMs ??
    toTimestampMs(paymentSession?.paidAt) ??
    toTimestampMs(paymentSession?.createdAt) ??
    toTimestampMs(hold.createdAt) ??
    Date.now();

  const staffContact =
    scope === 'staff' && hold.guestContact.trim().length > 0
      ? hold.guestContact.trim()
      : undefined;
  const staffRoomLabel =
    scope === 'staff' && input.roomLabel && input.roomLabel.trim().length > 0
      ? input.roomLabel.trim()
      : undefined;

  return {
    receiptNumber,
    issuedAtMs,
    header: resolvePropertyReceiptHeader(input.property),
    confirmationCode: sanitizeCodeSegment(hold.id, 12),
    guestName: hold.guestName,
    ...(staffContact ? { guestContact: staffContact } : {}),
    categoryName,
    checkIn: hold.checkIn,
    checkOut: hold.checkOut,
    nights,
    items,
    totalCentavos,
    paidCentavos,
    refundedCentavos,
    balanceCentavos,
    currency: CURRENCY,
    paymentReference,
    paymentMethodLabel,
    stampStatus,
    stampDateLabel: formatManilaDateLabel(issuedAtMs),
    scope,
    ...(staffRoomLabel ? { roomLabel: staffRoomLabel } : {}),
    ...(input.notes ? { notes: input.notes } : {}),
  };
}

export interface BuildPublicStayReceiptOptions {
  paymentEntry?: PublicStayPaymentEntry | null;
  issuedAtMs?: number;
  notes?: string;
}

/**
 * Staff-Only Room Visualization Firewall:
 * Always emits scope: 'public' with roomLabel: undefined and guestContact: undefined.
 */
export function buildPublicStayReceipt(
  stay: GetPublicStayResponse,
  options?: BuildPublicStayReceiptOptions,
): TransactionReceiptDto {
  const totalCentavos = assertCentavos(stay.totalCentavos);
  const paidCentavos = assertCentavos(stay.paidCentavos);
  const refundedCentavos = assertCentavos(stay.refundedCentavos ?? 0);
  const balanceCentavos = assertCentavos(stay.balanceCentavos);

  const entry =
    options?.paymentEntry ??
    stay.payments.find((p) => p.status === 'paid') ??
    stay.payments[0] ??
    null;

  const stampStatus = resolveReceiptStampStatus({
    totalCentavos,
    paidCentavos,
    refundedCentavos,
  });

  const nightLabel = `${stay.nights} ${stay.nights === 1 ? 'Night' : 'Nights'}`;
  const stayExtras = stay.folioExtras ?? [];
  for (const extra of stayExtras) {
    assertCentavos(extra.unitPriceCentavos);
    assertCentavos(extra.totalCentavos);
  }
  const stayExtrasSum = sumCentavos(stayExtras.map((e) => e.totalCentavos));

  const items: ReceiptLineItem[] = [
    {
      label: `${stay.categoryName} (${nightLabel})`,
      detail: `${stay.checkIn} to ${stay.checkOut}`,
      amountCentavos: stayExtras.length > 0 ? Math.max(0, totalCentavos - stayExtrasSum) : totalCentavos,
      direction: 'debit',
    },
    ...stayExtras.map((extra) => ({
      label: extra.label,
      detail: `${extra.quantity} × ${formatPhpFromCentavos(extra.unitPriceCentavos)}`,
      amountCentavos: extra.totalCentavos,
      direction: 'debit' as const,
    })),
  ];

  const paidEntries = stay.payments.filter((p) => p.status === 'paid');
  if (paidEntries.length > 0) {
    for (const p of paidEntries) {
      items.push({
        label: formatPaymentMethodLabel(p.methodHint),
        detail: `Ref: ${p.providerRef ?? p.sessionId}`,
        amountCentavos: assertCentavos(p.amountCentavos),
        direction: 'credit',
      });
    }
  } else if (paidCentavos > 0) {
    items.push({
      label: 'PayMongo Payment',
      detail: `Ref: ${entry?.providerRef ?? entry?.sessionId ?? stay.confirmationCode}`,
      amountCentavos: paidCentavos,
      direction: 'credit',
    });
  }

  if (refundedCentavos > 0) {
    items.push({
      label: 'PayMongo Refund',
      detail: 'Refunded on folio',
      amountCentavos: refundedCentavos,
      direction: 'debit',
    });
  }

  const receiptNumber =
    entry?.receiptNumber ??
    buildReceiptNumber(
      stampStatus === 'UNPAID' ? 'AR' : 'OR',
      stay.confirmationCode,
      entry?.sessionId,
    );
  const paymentReference =
    entry?.providerRef ??
    entry?.sessionId ??
    (paidCentavos > 0 ? stay.confirmationCode : 'PENDING');
  const paymentMethodLabel = formatPaymentMethodLabel(entry?.methodHint);

  const issuedAtMs =
    options?.issuedAtMs ??
    entry?.paidAtMs ??
    entry?.createdAtMs ??
    Date.now();

  return {
    receiptNumber,
    issuedAtMs,
    header: resolvePropertyReceiptHeader(
      stay.propertyHeader ?? { name: stay.propertyName },
    ),
    confirmationCode: stay.confirmationCode,
    guestName: stay.guestName,
    categoryName: stay.categoryName,
    checkIn: stay.checkIn,
    checkOut: stay.checkOut,
    nights: stay.nights,
    items,
    totalCentavos,
    paidCentavos,
    refundedCentavos,
    balanceCentavos,
    currency: CURRENCY,
    paymentReference,
    paymentMethodLabel,
    stampStatus,
    stampDateLabel: formatManilaDateLabel(issuedAtMs),
    scope: 'public',
    ...(options?.notes ? { notes: options.notes } : {}),
  };
}

export interface BuildDevSessionReceiptOptions {
  issuedAtMs?: number;
  notes?: string;
}

/**
 * Staff-Only Room Visualization Firewall:
 * Always emits scope: 'public' with roomLabel: undefined and guestContact: undefined.
 */
export function buildDevSessionReceipt(
  session: GetDevPaymentSessionResponse,
  options?: BuildDevSessionReceiptOptions,
): TransactionReceiptDto {
  const sessionAmount = assertCentavos(session.amountCentavos);
  const totalCentavos = assertCentavos(session.totalCentavos ?? sessionAmount);
  const paidCentavos = assertCentavos(
    session.paidCentavos ?? (session.status === 'paid' ? sessionAmount : 0),
  );
  const balanceCentavos = assertCentavos(
    session.balanceCentavos ?? Math.max(0, totalCentavos - paidCentavos),
  );
  const refundedCentavos = 0;

  const stampStatus = resolveReceiptStampStatus({
    totalCentavos,
    paidCentavos,
    refundedCentavos,
  });

  const confirmationCode = session.confirmationCode ?? sanitizeCodeSegment(session.targetId, 12);
  const receiptNumber =
    session.receiptNumber ??
    buildReceiptNumber(
      stampStatus === 'UNPAID' ? 'AR' : 'OR',
      confirmationCode,
      session.sessionId,
    );
  const paymentReference =
    session.paymongoPaymentId ??
    (session.paymongoSessionId || undefined) ??
    session.sessionId;
  const paymentMethodLabel = formatPaymentMethodLabel(session.methodHint);

  const nights =
    session.nights ??
    (session.checkIn && session.checkOut
      ? nightsOf(session.checkIn, session.checkOut).length
      : 1);
  const nightLabel = `${nights} ${nights === 1 ? 'Night' : 'Nights'}`;
  const categoryName =
    session.categoryName ??
    (session.targetType === 'hold' ? 'Room Hold Deposit' : 'Room Stay Charge');

  const sessionExtras = session.folioExtras ?? [];
  for (const extra of sessionExtras) {
    assertCentavos(extra.unitPriceCentavos);
    assertCentavos(extra.totalCentavos);
  }
  const sessionExtrasSum = sumCentavos(sessionExtras.map((e) => e.totalCentavos));

  const items: ReceiptLineItem[] = [
    {
      label: `${categoryName} (${nightLabel})`,
      detail:
        session.checkIn && session.checkOut
          ? `${session.checkIn} to ${session.checkOut}`
          : `${session.targetType}:${session.targetId}`,
      amountCentavos:
        sessionExtras.length > 0 ? Math.max(0, totalCentavos - sessionExtrasSum) : totalCentavos,
      direction: 'debit',
    },
    ...sessionExtras.map((extra) => ({
      label: extra.label,
      detail: `${extra.quantity} × ${formatPhpFromCentavos(extra.unitPriceCentavos)}`,
      amountCentavos: extra.totalCentavos,
      direction: 'debit' as const,
    })),
  ];

  if (paidCentavos > 0) {
    items.push({
      label: paymentMethodLabel,
      detail: `Ref: ${paymentReference}`,
      amountCentavos: paidCentavos,
      direction: 'credit',
    });
  }

  const issuedAtMs = options?.issuedAtMs ?? session.paidAtMs ?? Date.now();

  return {
    receiptNumber,
    issuedAtMs,
    header: resolvePropertyReceiptHeader(session.propertyHeader),
    confirmationCode,
    guestName: session.guestName ?? 'Valued Guest',
    categoryName,
    checkIn: session.checkIn ?? '',
    checkOut: session.checkOut ?? '',
    nights,
    items,
    totalCentavos,
    paidCentavos,
    refundedCentavos,
    balanceCentavos,
    currency: CURRENCY,
    paymentReference,
    paymentMethodLabel,
    stampStatus,
    stampDateLabel: formatManilaDateLabel(issuedAtMs),
    scope: 'public',
    ...(options?.notes ? { notes: options.notes } : {}),
  };
}
