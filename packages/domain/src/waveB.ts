import { z } from 'zod';
import { CURRENCY, PAYMENT_METHOD_HINTS, type PaymentMethodHint } from './constants';
import type { TimestampLike } from './contracts';
import { nightsOf, parseUtcDateKey } from './stay';

// --- Wave B Constants & Types ---

export const VIP_TIERS = ['standard', 'silver', 'gold', 'platinum'] as const;
export type VipTier = (typeof VIP_TIERS)[number];

export const GROUP_BLOCK_STATUSES = ['active', 'picked_up', 'released', 'cancelled'] as const;
export type GroupBlockStatus = (typeof GROUP_BLOCK_STATUSES)[number];

export const FOLIO_ROUTING_MODES = ['guest_all', 'master_room_only', 'master_all'] as const;
export type FolioRoutingMode = (typeof FOLIO_ROUTING_MODES)[number];

export const CONCIERGE_TICKET_KINDS = [
  'airport_transfer',
  'luggage_storage',
  'bell_assist',
  'laundry',
  'wakeup_call',
  'extra_amenity',
  'general',
] as const;
export type ConciergeTicketKind = (typeof CONCIERGE_TICKET_KINDS)[number];

export const CONCIERGE_TICKET_STATUSES = [
  'open',
  'assigned',
  'in_progress',
  'completed',
  'cancelled',
] as const;
export type ConciergeTicketStatus = (typeof CONCIERGE_TICKET_STATUSES)[number];

export const OTA_CHANNELS = ['booking_com', 'agoda', 'airbnb', 'expedia'] as const;
export type OtaChannel = (typeof OTA_CHANNELS)[number];

export const PROMO_DISCOUNT_KINDS = ['percent_bps', 'fixed_centavos'] as const;
export type PromoDiscountKind = (typeof PROMO_DISCOUNT_KINDS)[number];

// --- Pure Domain Helpers ---

/**
 * Deterministic collision-resistant Firestore document ID derived from a guest email.
 * Uses normalized local/domain prefix + FNV-1a 64-bit-like dual 32-bit hex digest.
 */
export function normalizeGuestEmailId(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !normalized.includes('@')) {
    throw new RangeError('Guest email must be a valid email address');
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  const slug = normalized
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  return `gst_${slug}_${hex1}${hex2}`;
}

const VALID_CONCIERGE_TRANSITIONS: Record<ConciergeTicketStatus, readonly ConciergeTicketStatus[]> = {
  open: ['assigned', 'in_progress', 'completed', 'cancelled'],
  assigned: ['in_progress', 'completed', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

export function transitionConciergeTicket(
  from: ConciergeTicketStatus,
  to: ConciergeTicketStatus,
): ConciergeTicketStatus {
  if (!VALID_CONCIERGE_TRANSITIONS[from].includes(to)) {
    throw new RangeError(`Invalid concierge ticket transition: '${from}' -> '${to}'`);
  }
  return to;
}

function escapeIcalText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function formatIcalDate(dateKey: string): string {
  parseUtcDateKey(dateKey);
  return dateKey.replace(/-/g, '');
}

function formatIcalUtcStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    throw new RangeError(`Invalid ISO timestamp for iCal DTSTAMP: ${iso}`);
  }
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

export interface CategoryIcalBlockedRange {
  id: string;
  checkIn: string;
  checkOut: string;
}

/**
 * Generates an RFC 5545 VCALENDAR category availability feed for OTA iCal sync.
 * Strictly respects the Staff-Only Room Visualization Firewall: emits ZERO room numbers
 * and ZERO guest PII (names, emails, phones).
 */
export function buildCategoryIcalFeed(input: {
  propertyName: string;
  categoryId: string;
  categoryName: string;
  blockedDateRanges: readonly CategoryIcalBlockedRange[];
  generatedAtIso: string;
}): string {
  const dtStamp = formatIcalUtcStamp(input.generatedAtIso);
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${escapeIcalText(input.propertyName)}//Casa Mabini HMS//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcalText(input.categoryName)} Availability`,
  ];

  for (const range of input.blockedDateRanges) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${escapeIcalText(input.categoryId)}-${escapeIcalText(range.id)}@casamabini.hms`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;VALUE=DATE:${formatIcalDate(range.checkIn)}`,
      `DTEND;VALUE=DATE:${formatIcalDate(range.checkOut)}`,
      `SUMMARY:Reserved - ${escapeIcalText(input.categoryName)}`,
      'STATUS:CONFIRMED',
      'TRANSP:OPAQUE',
      'END:VEVENT',
    );
  }

  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}

// --- Firestore Document Interfaces ---

export interface GuestProfileDoc {
  id: string;
  propertyId: string;
  fullName: string;
  email: string;
  phone: string;
  nationality?: string | null;
  vipTier: VipTier;
  blacklisted: boolean;
  blacklistReason?: string | null;
  preferences: string[];
  notes: string;
  stayCount: number;
  lifetimeSpendCentavos: number;
  lastStayDate?: string | null;
  anonymized?: boolean;
  anonymizedAt?: TimestampLike;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface GroupBlockDoc {
  id: string;
  propertyId: string;
  groupName: string;
  companyName?: string | null;
  contactName: string;
  contactEmail: string;
  contactPhone?: string | null;
  categoryId: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  cutoffDate: string;
  allottedRooms: number;
  pickedUpRooms: number;
  negotiatedRateCentavos: number;
  folioRouting: FolioRoutingMode;
  status: GroupBlockStatus;
  masterFolioTotalCentavos: number;
  notes?: string;
  createdByUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface ConciergeTicketDoc {
  id: string;
  propertyId: string;
  ticketNumber: string;
  kind: ConciergeTicketKind;
  status: ConciergeTicketStatus;
  bookingId: string | null;
  confirmationCode: string | null;
  /** Staff-only room label for bell/concierge dispatch; stripped from public DTOs. */
  roomNumber: string | null;
  guestName: string;
  title: string;
  details: string;
  flightNumber?: string | null;
  luggageTagNumber?: string | null;
  scheduledTimeIso?: string | null;
  assignedStaffUid?: string | null;
  chargeCentavos: number;
  chargedToFolio: boolean;
  slaMinutes: number;
  createdByUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

/**
 * Staff-Only Room Visualization Firewall:
 * Public concierge summary returned on /stay/[token] strictly omits roomNumber and roomId.
 */
export interface PublicConciergeTicketSummary {
  id: string;
  ticketNumber: string;
  kind: ConciergeTicketKind;
  status: ConciergeTicketStatus;
  title: string;
  details: string;
  flightNumber?: string | null;
  scheduledTimeIso?: string | null;
  chargeCentavos: number;
  createdAtMs: number | null;
}

export interface ChannelConnectionDoc {
  id: string;
  propertyId: string;
  channel: OtaChannel;
  displayName: string;
  commissionBps: number;
  enabled: boolean;
  externalPropertyCode?: string | null;
  icalImportUrl?: string | null;
  lastSyncedAt?: TimestampLike;
  updatedByUid: string;
  updatedAt: TimestampLike;
}

export interface PromoCodeDoc {
  id: string;
  propertyId: string;
  code: string;
  description: string;
  discountKind: PromoDiscountKind;
  discountValue: number;
  startDate: string;
  endDate: string;
  minNights: number;
  maxUses: number;
  usedCount: number;
  applicableCategoryIds: string[];
  active: boolean;
  updatedByUid: string;
  updatedAt: TimestampLike;
}

// --- Wave B Callable Request / Response DTOs ---

export interface UpsertGuestProfileRequest {
  propertyId: string;
  guestId?: string;
  fullName: string;
  email: string;
  phone: string;
  nationality?: string;
  vipTier: VipTier;
  blacklisted?: boolean;
  blacklistReason?: string;
  preferences?: string[];
  notes?: string;
  idempotencyKey?: string;
}

export interface UpsertGuestProfileResponse {
  profile: GuestProfileDoc;
  created: boolean;
}

export interface ExportGuestDataRequest {
  propertyId: string;
  guestId: string;
}

export interface ExportGuestDataResponse {
  exportedAtIso: string;
  dpaNotice: string;
  profile: GuestProfileDoc;
  bookings: Array<{
    bookingId: string;
    confirmationCode: string;
    checkIn: string;
    checkOut: string;
    status: string;
    totalCentavos: number;
  }>;
  conciergeTickets: Array<{
    ticketNumber: string;
    kind: ConciergeTicketKind;
    title: string;
    status: ConciergeTicketStatus;
  }>;
}

export interface AnonymizeGuestPiiRequest {
  propertyId: string;
  guestId: string;
  reason: string;
  idempotencyKey: string;
}

export interface AnonymizeGuestPiiResponse {
  guestId: string;
  anonymizedBookingsCount: number;
  anonymizedAtIso: string;
}

export interface CreateGroupBlockRequest {
  propertyId: string;
  groupName: string;
  companyName?: string;
  contactName: string;
  contactEmail: string;
  contactPhone?: string;
  categoryId: string;
  checkIn: string;
  checkOut: string;
  cutoffDate: string;
  allottedRooms: number;
  negotiatedRateCentavos: number;
  folioRouting: FolioRoutingMode;
  notes?: string;
  idempotencyKey: string;
}

export interface CreateGroupBlockResponse {
  block: GroupBlockDoc;
}

export interface PickUpGroupRoomRequest {
  propertyId: string;
  groupBlockId: string;
  roomId?: string | null;
  adults: number;
  children: number;
  guest: {
    fullName: string;
    email: string;
    phone: string;
  };
  idempotencyKey: string;
}

export interface PickUpGroupRoomResponse {
  bookingId: string;
  confirmationCode: string;
  groupBlockId: string;
  pickedUpRooms: number;
  remainingRooms: number;
  stayToken: string;
}

export interface ReleaseGroupBlockRequest {
  propertyId: string;
  groupBlockId: string;
  reason?: string;
  idempotencyKey?: string;
}

export interface ReleaseGroupBlockResponse {
  groupBlockId: string;
  releasedRooms: number;
  status: GroupBlockStatus;
}

export interface CreateConciergeTicketRequest {
  propertyId: string;
  kind: ConciergeTicketKind;
  bookingId?: string | null;
  guestName: string;
  title: string;
  details?: string;
  flightNumber?: string;
  luggageTagNumber?: string;
  scheduledTimeIso?: string;
  assignedStaffUid?: string | null;
  chargeCentavos?: number;
  slaMinutes?: number;
  idempotencyKey: string;
}

export interface CreateConciergeTicketResponse {
  ticket: ConciergeTicketDoc;
}

export interface CreatePublicConciergeRequestInput {
  propertyId?: string;
  stayToken: string;
  kind: ConciergeTicketKind;
  title: string;
  details?: string;
  flightNumber?: string;
  scheduledTimeIso?: string;
  idempotencyKey: string;
}

export interface CreatePublicConciergeRequestResponse {
  ticket: PublicConciergeTicketSummary;
}

export interface AdvanceConciergeTicketRequest {
  propertyId: string;
  ticketId: string;
  status: ConciergeTicketStatus;
  assignedStaffUid?: string | null;
  chargeToRoomOnComplete?: boolean;
  notes?: string;
  idempotencyKey?: string;
}

export interface AdvanceConciergeTicketResponse {
  ticket: ConciergeTicketDoc;
  chargedToFolio: boolean;
}

export interface UpsertChannelConnectionRequest {
  propertyId: string;
  channel: OtaChannel;
  displayName: string;
  commissionBps: number;
  enabled: boolean;
  externalPropertyCode?: string;
  icalImportUrl?: string;
}

export interface UpsertChannelConnectionResponse {
  connection: ChannelConnectionDoc;
}

export interface IngestOtaReservationRequest {
  propertyId: string;
  channel: OtaChannel;
  externalRef: string;
  categoryId: string;
  roomId?: string | null;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  guest: {
    fullName: string;
    email: string;
    phone: string;
    nationality?: string;
  };
  grossTotalCentavos?: number;
  prepaid?: boolean;
  idempotencyKey: string;
}

export interface IngestOtaReservationResponse {
  bookingId: string;
  confirmationCode: string;
  otaChannel: OtaChannel;
  otaCommissionBps: number;
  grossTotalCentavos: number;
  commissionCentavos: number;
  netRevenueCentavos: number;
  currency: typeof CURRENCY;
}

export interface UpsertPromoCodeRequest {
  propertyId: string;
  code: string;
  description: string;
  discountKind: PromoDiscountKind;
  discountValue: number;
  startDate: string;
  endDate: string;
  minNights: number;
  maxUses: number;
  applicableCategoryIds?: string[];
  active: boolean;
}

export interface UpsertPromoCodeResponse {
  promo: PromoCodeDoc;
}

export interface ValidatePublicPromoCodeRequest {
  propertyId?: string;
  code: string;
  categoryId: string;
  checkIn: string;
  checkOut: string;
  subtotalCentavos: number;
}

export interface ValidatePublicPromoCodeResponse {
  valid: boolean;
  code: string;
  description?: string;
  discountCentavos: number;
  finalTotalCentavos: number;
  reason?: string;
}

export type WaveBPaymentMethodHint = PaymentMethodHint;
export const WAVE_B_PAYMENT_METHODS = PAYMENT_METHOD_HINTS;

// --- Wave B Zod Schemas ---

const nonEmptyId = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .refine((val) => !val.includes('/') && !val.includes('\\') && val !== '.' && val !== '..', {
    message: 'Identifier must not contain path separators',
  });

const dateKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD')
  .refine((value) => {
    try {
      parseUtcDateKey(value);
      return true;
    } catch {
      return false;
    }
  }, 'Must be a valid calendar date');

const centavosSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

function validateRange(checkIn: string, checkOut: string, ctx: z.RefinementCtx): void {
  try {
    nightsOf(checkIn, checkOut);
  } catch (err) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err instanceof Error ? err.message : 'Invalid stay date range',
      path: ['checkOut'],
    });
  }
}

export const VipTierSchema = z.enum(VIP_TIERS);
export const GroupBlockStatusSchema = z.enum(GROUP_BLOCK_STATUSES);
export const FolioRoutingModeSchema = z.enum(FOLIO_ROUTING_MODES);
export const ConciergeTicketKindSchema = z.enum(CONCIERGE_TICKET_KINDS);
export const ConciergeTicketStatusSchema = z.enum(CONCIERGE_TICKET_STATUSES);
export const OtaChannelSchema = z.enum(OTA_CHANNELS);
export const PromoDiscountKindSchema = z.enum(PROMO_DISCOUNT_KINDS);

export const UpsertGuestProfileSchema = z.object({
  propertyId: nonEmptyId,
  guestId: nonEmptyId.optional(),
  fullName: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().min(5).max(32),
  nationality: z.string().trim().min(2).max(60).optional(),
  vipTier: VipTierSchema,
  blacklisted: z.boolean().optional(),
  blacklistReason: z.string().trim().max(240).optional(),
  preferences: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
  notes: z.string().trim().max(500).optional(),
  idempotencyKey: nonEmptyId.optional(),
});

export const ExportGuestDataSchema = z.object({
  propertyId: nonEmptyId,
  guestId: nonEmptyId,
});

export const AnonymizeGuestPiiSchema = z.object({
  propertyId: nonEmptyId,
  guestId: nonEmptyId,
  reason: z.string().trim().min(3).max(240),
  idempotencyKey: nonEmptyId,
});

export const CreateGroupBlockSchema = z
  .object({
    propertyId: nonEmptyId,
    groupName: z.string().trim().min(2).max(120),
    companyName: z.string().trim().max(120).optional(),
    contactName: z.string().trim().min(2).max(120),
    contactEmail: z.string().trim().email().max(160),
    contactPhone: z.string().trim().max(32).optional(),
    categoryId: nonEmptyId,
    checkIn: dateKeySchema,
    checkOut: dateKeySchema,
    cutoffDate: dateKeySchema,
    allottedRooms: z.number().int().min(1).max(50),
    negotiatedRateCentavos: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    folioRouting: FolioRoutingModeSchema,
    notes: z.string().trim().max(400).optional(),
    idempotencyKey: nonEmptyId,
  })
  .superRefine((val, ctx) => {
    validateRange(val.checkIn, val.checkOut, ctx);
    if (val.cutoffDate > val.checkIn) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'cutoffDate cannot be after checkIn',
        path: ['cutoffDate'],
      });
    }
  });

export const PickUpGroupRoomSchema = z.object({
  propertyId: nonEmptyId,
  groupBlockId: nonEmptyId,
  roomId: nonEmptyId.nullable().optional(),
  adults: z.number().int().min(1).max(10),
  children: z.number().int().min(0).max(10),
  guest: z.object({
    fullName: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(160),
    phone: z.string().trim().min(5).max(32),
  }),
  idempotencyKey: nonEmptyId,
});

export const ReleaseGroupBlockSchema = z.object({
  propertyId: nonEmptyId,
  groupBlockId: nonEmptyId,
  reason: z.string().trim().max(240).optional(),
  idempotencyKey: nonEmptyId.optional(),
});

export const CreateConciergeTicketSchema = z.object({
  propertyId: nonEmptyId,
  kind: ConciergeTicketKindSchema,
  bookingId: nonEmptyId.nullable().optional(),
  guestName: z.string().trim().min(1).max(120),
  title: z.string().trim().min(2).max(140),
  details: z.string().trim().max(500).optional(),
  flightNumber: z.string().trim().max(24).optional(),
  luggageTagNumber: z.string().trim().max(32).optional(),
  scheduledTimeIso: z.string().trim().max(40).optional(),
  assignedStaffUid: nonEmptyId.nullable().optional(),
  chargeCentavos: centavosSchema.optional(),
  slaMinutes: z.number().int().min(5).max(1440).optional(),
  idempotencyKey: nonEmptyId,
});

export const CreatePublicConciergeRequestSchema = z.object({
  propertyId: nonEmptyId.optional(),
  stayToken: z.string().trim().min(8).max(256),
  kind: ConciergeTicketKindSchema,
  title: z.string().trim().min(2).max(140),
  details: z.string().trim().max(400).optional(),
  flightNumber: z.string().trim().max(24).optional(),
  scheduledTimeIso: z.string().trim().max(40).optional(),
  idempotencyKey: nonEmptyId,
});

export const AdvanceConciergeTicketSchema = z.object({
  propertyId: nonEmptyId,
  ticketId: nonEmptyId,
  status: ConciergeTicketStatusSchema,
  assignedStaffUid: nonEmptyId.nullable().optional(),
  chargeToRoomOnComplete: z.boolean().optional(),
  notes: z.string().trim().max(240).optional(),
  idempotencyKey: nonEmptyId.optional(),
});

export const UpsertChannelConnectionSchema = z.object({
  propertyId: nonEmptyId,
  channel: OtaChannelSchema,
  displayName: z.string().trim().min(2).max(80),
  commissionBps: z.number().int().min(0).max(5000),
  enabled: z.boolean(),
  externalPropertyCode: z.string().trim().max(80).optional(),
  icalImportUrl: z.string().trim().url().max(300).optional(),
});

export const IngestOtaReservationSchema = z
  .object({
    propertyId: nonEmptyId,
    channel: OtaChannelSchema,
    externalRef: z.string().trim().min(2).max(80),
    categoryId: nonEmptyId,
    roomId: nonEmptyId.nullable().optional(),
    checkIn: dateKeySchema,
    checkOut: dateKeySchema,
    adults: z.number().int().min(1).max(10),
    children: z.number().int().min(0).max(10),
    guest: z.object({
      fullName: z.string().trim().min(1).max(120),
      email: z.string().trim().email().max(160),
      phone: z.string().trim().min(5).max(32),
      nationality: z.string().trim().min(2).max(60).optional(),
    }),
    grossTotalCentavos: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    prepaid: z.boolean().optional(),
    idempotencyKey: nonEmptyId,
  })
  .superRefine((val, ctx) => {
    validateRange(val.checkIn, val.checkOut, ctx);
  });

export const UpsertPromoCodeSchema = z
  .object({
    propertyId: nonEmptyId,
    code: z
      .string()
      .trim()
      .min(2)
      .max(32)
      .regex(/^[A-Za-z0-9_-]+$/, 'Promo code must be alphanumeric, hyphen, or underscore'),
    description: z.string().trim().min(2).max(200),
    discountKind: PromoDiscountKindSchema,
    discountValue: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    startDate: dateKeySchema,
    endDate: dateKeySchema,
    minNights: z.number().int().min(1).max(30),
    maxUses: z.number().int().min(1).max(100_000),
    applicableCategoryIds: z.array(nonEmptyId).max(20).optional(),
    active: z.boolean(),
  })
  .superRefine((val, ctx) => {
    if (val.startDate > val.endDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'startDate must be <= endDate',
        path: ['endDate'],
      });
    }
    if (val.discountKind === 'percent_bps' && val.discountValue > 10_000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'percent_bps discountValue cannot exceed 10000 (100%)',
        path: ['discountValue'],
      });
    }
  });

export const ValidatePublicPromoCodeSchema = z
  .object({
    propertyId: nonEmptyId.optional(),
    code: z.string().trim().min(2).max(32),
    categoryId: nonEmptyId,
    checkIn: dateKeySchema,
    checkOut: dateKeySchema,
    subtotalCentavos: centavosSchema,
  })
  .superRefine((val, ctx) => {
    validateRange(val.checkIn, val.checkOut, ctx);
  });
