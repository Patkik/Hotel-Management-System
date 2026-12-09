import { z } from 'zod';
import {
  CURRENCY,
  PAYMENT_METHOD_HINTS,
  type PaymentMethodHint,
  type PaymentStatus,
} from './constants';
import type { TimestampLike } from './contracts';
import { assertCentavos } from './money';
import { parseUtcDateKey } from './stay';

// --- Wave C Constants & Types ---

export const FUNCTION_SPACE_SLOTS = ['morning', 'afternoon', 'evening', 'full_day'] as const;
export type FunctionSpaceSlot = (typeof FUNCTION_SPACE_SLOTS)[number];

export const EVENT_BOOKING_STATUSES = [
  'inquiry',
  'tentative',
  'confirmed',
  'completed',
  'cancelled',
] as const;
export type EventBookingStatus = (typeof EVENT_BOOKING_STATUSES)[number];

export const SPA_APPOINTMENT_STATUSES = [
  'requested',
  'confirmed',
  'in_session',
  'completed',
  'cancelled',
  'no_show',
] as const;
export type SpaAppointmentStatus = (typeof SPA_APPOINTMENT_STATUSES)[number];

export const WORK_ORDER_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type WorkOrderPriority = (typeof WORK_ORDER_PRIORITIES)[number];

export const WORK_ORDER_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

export const LOST_FOUND_STATUSES = ['logged', 'claimed', 'disposed'] as const;
export type LostFoundStatus = (typeof LOST_FOUND_STATUSES)[number];

export const STOCK_CATEGORIES = [
  'linen',
  'amenity',
  'minibar',
  'fnb_pantry',
  'cleaning',
] as const;
export type StockCategory = (typeof STOCK_CATEGORIES)[number];

export const STOCK_MOVEMENT_KINDS = ['restock', 'consume', 'waste', 'audit_adjust'] as const;
export type StockMovementKind = (typeof STOCK_MOVEMENT_KINDS)[number];

// --- Pure Domain Helpers ---

export interface BeoLineItemInput {
  quantity: number;
  unitPriceCentavos: number;
}

export function computeBeoTotalCentavos(
  spaceRentalCentavos: number,
  items: readonly BeoLineItemInput[],
): number {
  let total = assertCentavos(spaceRentalCentavos);
  for (const item of items) {
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1) {
      throw new RangeError(`BEO item quantity must be a positive integer (got ${item.quantity})`);
    }
    const line = assertCentavos(item.quantity * assertCentavos(item.unitPriceCentavos));
    total = assertCentavos(total + line);
  }
  return total;
}

export function functionSpaceSlotDocId(
  spaceId: string,
  dateKey: string,
  slot: FunctionSpaceSlot,
): string {
  parseUtcDateKey(dateKey);
  return `${spaceId}_${dateKey}_${slot}`;
}

export function spaSlotLockDocId(
  kind: 'therapist' | 'room',
  resourceId: string,
  dateKey: string,
  startTime: string,
): string {
  parseUtcDateKey(dateKey);
  const compactTime = startTime.replace(':', '');
  if (!/^\d{4}$/.test(compactTime)) {
    throw new RangeError(`Invalid HH:MM startTime: ${startTime}`);
  }
  return `${kind}_${resourceId}_${dateKey}_${compactTime}`;
}

const VALID_SPA_TRANSITIONS: Record<SpaAppointmentStatus, readonly SpaAppointmentStatus[]> = {
  requested: ['confirmed', 'in_session', 'cancelled', 'no_show'],
  confirmed: ['in_session', 'completed', 'cancelled', 'no_show'],
  in_session: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
  no_show: [],
};

export function transitionSpaAppointment(
  from: SpaAppointmentStatus,
  to: SpaAppointmentStatus,
): SpaAppointmentStatus {
  if (!VALID_SPA_TRANSITIONS[from].includes(to)) {
    throw new RangeError(`Invalid spa appointment transition: '${from}' -> '${to}'`);
  }
  return to;
}

const VALID_WORK_ORDER_TRANSITIONS: Record<WorkOrderStatus, readonly WorkOrderStatus[]> = {
  open: ['in_progress', 'resolved', 'closed'],
  in_progress: ['resolved', 'closed'],
  resolved: ['closed', 'in_progress'],
  closed: [],
};

export function transitionWorkOrder(
  from: WorkOrderStatus,
  to: WorkOrderStatus,
): WorkOrderStatus {
  if (!VALID_WORK_ORDER_TRANSITIONS[from].includes(to)) {
    throw new RangeError(`Invalid work order transition: '${from}' -> '${to}'`);
  }
  return to;
}

// --- Firestore Document Interfaces ---

export interface FunctionSpaceDoc {
  id: string;
  propertyId: string;
  name: string;
  description: string;
  areaSqm: number;
  maxCapacityPax: number;
  halfDayRateCentavos: number;
  fullDayRateCentavos: number;
  amenities: string[];
  active: boolean;
}

export interface EventBeoItem {
  label: string;
  quantity: number;
  unitPriceCentavos: number;
  lineTotalCentavos: number;
}

export interface EventBookingDoc {
  id: string;
  propertyId: string;
  eventNumber: string;
  spaceId: string;
  spaceName: string;
  eventName: string;
  organizerName: string;
  organizerEmail: string;
  organizerPhone: string;
  dateKey: string;
  slot: FunctionSpaceSlot;
  guestCount: number;
  spaceRentalCentavos: number;
  beoItems: EventBeoItem[];
  totalCentavos: number;
  paidCentavos: number;
  balanceCentavos: number;
  currency: typeof CURRENCY;
  status: EventBookingStatus;
  paymentStatus: PaymentStatus;
  paymentSessionId: string | null;
  checkoutUrl?: string | null;
  notes?: string;
  createdByUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface FunctionSpaceSlotDoc {
  id: string;
  spaceId: string;
  dateKey: string;
  slot: FunctionSpaceSlot;
  eventBookingId: string;
}

export interface SpaTreatmentDoc {
  id: string;
  propertyId: string;
  name: string;
  description: string;
  durationMinutes: number;
  priceCentavos: number;
  treatmentRoomId: string;
  active: boolean;
  sortOrder: number;
}

export interface PublicSpaTreatmentItem {
  id: string;
  name: string;
  description: string;
  durationMinutes: number;
  priceCentavos: number;
}

export interface SpaTherapistDoc {
  id: string;
  propertyId: string;
  fullName: string;
  specialties: string[];
  active: boolean;
}

export interface SpaAppointmentDoc {
  id: string;
  propertyId: string;
  appointmentNumber: string;
  treatmentId: string;
  treatmentName: string;
  durationMinutes: number;
  therapistId: string;
  therapistName: string;
  treatmentRoomId: string;
  dateKey: string;
  startTime: string;
  bookingId: string | null;
  confirmationCode: string | null;
  /** Staff-only room label for spa pickup/billing; stripped from public DTOs. */
  roomNumber: string | null;
  guestName: string;
  priceCentavos: number;
  currency: typeof CURRENCY;
  settlementMode: 'charge_to_room' | 'paymongo';
  status: SpaAppointmentStatus;
  paymentStatus: PaymentStatus;
  paymentSessionId: string | null;
  checkoutUrl?: string | null;
  notes?: string;
  createdByUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

/**
 * Staff-Only Room Visualization Firewall:
 * Public spa appointment summary returned on /stay/[token] strictly omits roomNumber and roomId.
 */
export interface PublicSpaAppointmentSummary {
  id: string;
  appointmentNumber: string;
  treatmentName: string;
  durationMinutes: number;
  dateKey: string;
  startTime: string;
  priceCentavos: number;
  status: SpaAppointmentStatus;
  paymentStatus: PaymentStatus;
  checkoutUrl?: string | null;
}

export interface SpaSlotLockDoc {
  id: string;
  kind: 'therapist' | 'room';
  resourceId: string;
  dateKey: string;
  startTime: string;
  appointmentId: string;
}

export interface WorkOrderDoc {
  id: string;
  propertyId: string;
  ticketNumber: string;
  roomId: string | null;
  roomNumber: string | null;
  locationLabel: string;
  title: string;
  description: string;
  priority: WorkOrderPriority;
  status: WorkOrderStatus;
  outOfOrderTriggered: boolean;
  assignedToName?: string | null;
  reportedByUid: string;
  resolvedAt?: TimestampLike;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface LostFoundItemDoc {
  id: string;
  propertyId: string;
  itemNumber: string;
  roomId: string | null;
  roomNumber: string | null;
  foundLocation: string;
  description: string;
  status: LostFoundStatus;
  claimedByName?: string | null;
  claimedAt?: TimestampLike;
  loggedByUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface StockItemDoc {
  id: string;
  propertyId: string;
  sku: string;
  name: string;
  category: StockCategory;
  unit: string;
  currentQty: number;
  parLevel: number;
  unitCostCentavos: number;
  retailPriceCentavos?: number;
  updatedByUid: string;
  updatedAt: TimestampLike;
}

export interface StockMovementDoc {
  id: string;
  propertyId: string;
  stockItemId: string;
  itemName: string;
  kind: StockMovementKind;
  quantityDelta: number;
  resultingQty: number;
  wasteGrams?: number;
  bookingId?: string | null;
  reason: string;
  actorUid: string;
  createdAt: TimestampLike;
}

// --- Wave C Callable Request / Response DTOs ---

export interface CreateEventBookingRequest {
  propertyId: string;
  spaceId: string;
  eventName: string;
  organizerName: string;
  organizerEmail: string;
  organizerPhone: string;
  dateKey: string;
  slot: FunctionSpaceSlot;
  guestCount: number;
  beoItems: Array<{ label: string; quantity: number; unitPriceCentavos: number }>;
  settlementMode: 'paymongo' | 'invoice';
  methodHint?: PaymentMethodHint;
  notes?: string;
  idempotencyKey: string;
}

export interface CreateEventBookingResponse {
  eventBooking: EventBookingDoc;
  paymentSessionId: string | null;
  checkoutUrl: string | null;
}

export interface UpdateEventBookingStatusRequest {
  propertyId: string;
  eventBookingId: string;
  status: EventBookingStatus;
  notes?: string;
  idempotencyKey?: string;
}

export interface UpdateEventBookingStatusResponse {
  eventBooking: EventBookingDoc;
}

export interface GetEventYieldAnalyticsRequest {
  propertyId: string;
  startDate: string;
  endDate: string;
}

export interface GetEventYieldAnalyticsResponse {
  propertyId: string;
  startDate: string;
  endDate: string;
  totalSpaceSqm: number;
  eventCount: number;
  totalEventRevenueCentavos: number;
  revPasmCentavos: number;
  utilizationBps: number;
}

export interface CreateSpaAppointmentRequest {
  propertyId: string;
  treatmentId: string;
  therapistId: string;
  dateKey: string;
  startTime: string;
  guestName: string;
  bookingId?: string | null;
  settlementMode: 'charge_to_room' | 'paymongo';
  methodHint?: PaymentMethodHint;
  notes?: string;
  idempotencyKey: string;
}

export interface CreateSpaAppointmentResponse {
  appointment: SpaAppointmentDoc;
  paymentSessionId: string | null;
  checkoutUrl: string | null;
}

export interface CreatePublicSpaBookingRequest {
  propertyId?: string;
  stayToken: string;
  treatmentId: string;
  dateKey: string;
  startTime: string;
  settlementMode: 'charge_to_room' | 'paymongo';
  methodHint?: PaymentMethodHint;
  notes?: string;
  idempotencyKey: string;
}

export interface CreatePublicSpaBookingResponse {
  appointment: PublicSpaAppointmentSummary;
  paymentSessionId: string | null;
  checkoutUrl: string | null;
}

export interface AdvanceSpaAppointmentStatusRequest {
  propertyId: string;
  appointmentId: string;
  status: SpaAppointmentStatus;
  notes?: string;
  idempotencyKey?: string;
}

export interface AdvanceSpaAppointmentStatusResponse {
  appointment: SpaAppointmentDoc;
}

export interface GetSpaYieldAnalyticsRequest {
  propertyId: string;
  startDate: string;
  endDate: string;
  operatingHoursPerDay?: number;
}

export interface GetSpaYieldAnalyticsResponse {
  propertyId: string;
  startDate: string;
  endDate: string;
  treatmentRoomCount: number;
  availableTreatmentHours: number;
  appointmentCount: number;
  totalSpaRevenueCentavos: number;
  revPathCentavos: number;
  utilizationBps: number;
}

export interface InspectHousekeepingRoomRequest {
  propertyId: string;
  roomId: string;
  approved: boolean;
  notes?: string;
  idempotencyKey?: string;
}

export interface InspectHousekeepingRoomResponse {
  roomId: string;
  housekeepingStatus: 'ready' | 'dirty';
  inspectionPending: boolean;
}

export interface AutoBalanceHousekeepingRequest {
  propertyId: string;
  housekeeperUids: string[];
  idempotencyKey?: string;
}

export interface AutoBalanceHousekeepingResponse {
  assignments: Array<{
    housekeeperUid: string;
    roomIds: string[];
    totalCreditMinutes: number;
  }>;
  unassignedRoomCount: number;
}

export interface LogMinibarConsumptionRequest {
  propertyId: string;
  bookingId: string;
  items: Array<{ stockItemId: string; quantity: number }>;
  notes?: string;
  idempotencyKey: string;
}

export interface LogMinibarConsumptionResponse {
  bookingId: string;
  totalChargedCentavos: number;
  newBalanceCentavos: number;
  itemsDeducted: number;
}

export interface CreateWorkOrderRequest {
  propertyId: string;
  roomId?: string | null;
  locationLabel: string;
  title: string;
  description: string;
  priority: WorkOrderPriority;
  markRoomOutOfOrder?: boolean;
  assignedToName?: string;
  idempotencyKey: string;
}

export interface CreateWorkOrderResponse {
  workOrder: WorkOrderDoc;
}

export interface AdvanceWorkOrderStatusRequest {
  propertyId: string;
  workOrderId: string;
  status: WorkOrderStatus;
  assignedToName?: string;
  idempotencyKey?: string;
}

export interface AdvanceWorkOrderStatusResponse {
  workOrder: WorkOrderDoc;
}

export interface CreateLostFoundItemRequest {
  propertyId: string;
  roomId?: string | null;
  foundLocation: string;
  description: string;
  idempotencyKey: string;
}

export interface CreateLostFoundItemResponse {
  item: LostFoundItemDoc;
}

export interface ClaimLostFoundItemRequest {
  propertyId: string;
  itemId: string;
  claimedByName: string;
  status?: 'claimed' | 'disposed';
  idempotencyKey?: string;
}

export interface ClaimLostFoundItemResponse {
  item: LostFoundItemDoc;
}

export interface UpsertStockItemRequest {
  propertyId: string;
  itemId?: string;
  sku: string;
  name: string;
  category: StockCategory;
  unit: string;
  currentQty: number;
  parLevel: number;
  unitCostCentavos: number;
  retailPriceCentavos?: number;
}

export interface UpsertStockItemResponse {
  item: StockItemDoc;
  created: boolean;
}

export interface RecordStockMovementRequest {
  propertyId: string;
  stockItemId: string;
  kind: StockMovementKind;
  quantityDelta: number;
  wasteGrams?: number;
  reason: string;
  idempotencyKey: string;
}

export interface RecordStockMovementResponse {
  item: StockItemDoc;
  movement: StockMovementDoc;
}

// --- Wave C Zod Schemas ---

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

const time24Schema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Must be HH:MM (24-hour)');
const centavosSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const paymentMethodSchema = z.enum(PAYMENT_METHOD_HINTS);

export const FunctionSpaceSlotSchema = z.enum(FUNCTION_SPACE_SLOTS);
export const EventBookingStatusSchema = z.enum(EVENT_BOOKING_STATUSES);
export const SpaAppointmentStatusSchema = z.enum(SPA_APPOINTMENT_STATUSES);
export const WorkOrderPrioritySchema = z.enum(WORK_ORDER_PRIORITIES);
export const WorkOrderStatusSchema = z.enum(WORK_ORDER_STATUSES);
export const LostFoundStatusSchema = z.enum(LOST_FOUND_STATUSES);
export const StockCategorySchema = z.enum(STOCK_CATEGORIES);
export const StockMovementKindSchema = z.enum(STOCK_MOVEMENT_KINDS);

export const CreateEventBookingSchema = z.object({
  propertyId: nonEmptyId,
  spaceId: nonEmptyId,
  eventName: z.string().trim().min(2).max(140),
  organizerName: z.string().trim().min(2).max(120),
  organizerEmail: z.string().trim().email().max(160),
  organizerPhone: z.string().trim().min(5).max(32),
  dateKey: dateKeySchema,
  slot: FunctionSpaceSlotSchema,
  guestCount: z.number().int().min(1).max(1000),
  beoItems: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(120),
        quantity: z.number().int().min(1).max(1000),
        unitPriceCentavos: centavosSchema,
      }),
    )
    .max(30),
  settlementMode: z.enum(['paymongo', 'invoice']),
  methodHint: paymentMethodSchema.optional(),
  notes: z.string().trim().max(500).optional(),
  idempotencyKey: nonEmptyId,
});

export const UpdateEventBookingStatusSchema = z.object({
  propertyId: nonEmptyId,
  eventBookingId: nonEmptyId,
  status: EventBookingStatusSchema,
  notes: z.string().trim().max(300).optional(),
  idempotencyKey: nonEmptyId.optional(),
});

export const GetEventYieldAnalyticsSchema = z
  .object({
    propertyId: nonEmptyId,
    startDate: dateKeySchema,
    endDate: dateKeySchema,
  })
  .superRefine((val, ctx) => {
    if (val.startDate > val.endDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'startDate must be <= endDate',
        path: ['endDate'],
      });
    }
  });

export const CreateSpaAppointmentSchema = z
  .object({
    propertyId: nonEmptyId,
    treatmentId: nonEmptyId,
    therapistId: nonEmptyId,
    dateKey: dateKeySchema,
    startTime: time24Schema,
    guestName: z.string().trim().min(1).max(120),
    bookingId: nonEmptyId.nullable().optional(),
    settlementMode: z.enum(['charge_to_room', 'paymongo']),
    methodHint: paymentMethodSchema.optional(),
    notes: z.string().trim().max(300).optional(),
    idempotencyKey: nonEmptyId,
  })
  .superRefine((val, ctx) => {
    if (val.settlementMode === 'charge_to_room' && !val.bookingId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'bookingId is required when settlementMode is charge_to_room',
        path: ['bookingId'],
      });
    }
  });

export const CreatePublicSpaBookingSchema = z.object({
  propertyId: nonEmptyId.optional(),
  stayToken: z.string().trim().min(8).max(256),
  treatmentId: nonEmptyId,
  dateKey: dateKeySchema,
  startTime: time24Schema,
  settlementMode: z.enum(['charge_to_room', 'paymongo']),
  methodHint: paymentMethodSchema.optional(),
  notes: z.string().trim().max(300).optional(),
  idempotencyKey: nonEmptyId,
});

export const AdvanceSpaAppointmentStatusSchema = z.object({
  propertyId: nonEmptyId,
  appointmentId: nonEmptyId,
  status: SpaAppointmentStatusSchema,
  notes: z.string().trim().max(300).optional(),
  idempotencyKey: nonEmptyId.optional(),
});

export const GetSpaYieldAnalyticsSchema = z
  .object({
    propertyId: nonEmptyId,
    startDate: dateKeySchema,
    endDate: dateKeySchema,
    operatingHoursPerDay: z.number().int().min(1).max(24).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.startDate > val.endDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'startDate must be <= endDate',
        path: ['endDate'],
      });
    }
  });

export const InspectHousekeepingRoomSchema = z.object({
  propertyId: nonEmptyId,
  roomId: nonEmptyId,
  approved: z.boolean(),
  notes: z.string().trim().max(300).optional(),
  idempotencyKey: nonEmptyId.optional(),
});

export const AutoBalanceHousekeepingSchema = z.object({
  propertyId: nonEmptyId,
  housekeeperUids: z.array(nonEmptyId).min(1).max(30),
  idempotencyKey: nonEmptyId.optional(),
});

export const LogMinibarConsumptionSchema = z.object({
  propertyId: nonEmptyId,
  bookingId: nonEmptyId,
  items: z
    .array(
      z.object({
        stockItemId: nonEmptyId,
        quantity: z.number().int().min(1).max(20),
      }),
    )
    .min(1)
    .max(20),
  notes: z.string().trim().max(240).optional(),
  idempotencyKey: nonEmptyId,
});

export const CreateWorkOrderSchema = z.object({
  propertyId: nonEmptyId,
  roomId: nonEmptyId.nullable().optional(),
  locationLabel: z.string().trim().min(1).max(80),
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().min(2).max(500),
  priority: WorkOrderPrioritySchema,
  markRoomOutOfOrder: z.boolean().optional(),
  assignedToName: z.string().trim().max(80).optional(),
  idempotencyKey: nonEmptyId,
});

export const AdvanceWorkOrderStatusSchema = z.object({
  propertyId: nonEmptyId,
  workOrderId: nonEmptyId,
  status: WorkOrderStatusSchema,
  assignedToName: z.string().trim().max(80).optional(),
  idempotencyKey: nonEmptyId.optional(),
});

export const CreateLostFoundItemSchema = z.object({
  propertyId: nonEmptyId,
  roomId: nonEmptyId.nullable().optional(),
  foundLocation: z.string().trim().min(1).max(100),
  description: z.string().trim().min(2).max(400),
  idempotencyKey: nonEmptyId,
});

export const ClaimLostFoundItemSchema = z.object({
  propertyId: nonEmptyId,
  itemId: nonEmptyId,
  claimedByName: z.string().trim().min(1).max(120),
  status: z.enum(['claimed', 'disposed']).optional(),
  idempotencyKey: nonEmptyId.optional(),
});

export const UpsertStockItemSchema = z.object({
  propertyId: nonEmptyId,
  itemId: nonEmptyId.optional(),
  sku: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(120),
  category: StockCategorySchema,
  unit: z.string().trim().min(1).max(24),
  currentQty: z.number().int().min(0).max(1_000_000),
  parLevel: z.number().int().min(0).max(1_000_000),
  unitCostCentavos: centavosSchema,
  retailPriceCentavos: centavosSchema.optional(),
});

export const RecordStockMovementSchema = z.object({
  propertyId: nonEmptyId,
  stockItemId: nonEmptyId,
  kind: StockMovementKindSchema,
  quantityDelta: z.number().int().min(-100_000).max(100_000),
  wasteGrams: z.number().int().min(0).max(10_000_000).optional(),
  reason: z.string().trim().min(2).max(240),
  idempotencyKey: nonEmptyId,
});
