import { z } from 'zod';
import {
  BOOKING_SOURCES,
  FLOOR_ELEMENT_KINDS,
  HOLD_CHANNELS,
  PAYMENT_METHOD_HINTS,
  PLACEMENT_TAGS,
  PUBLIC_PAYMENT_OPTIONS,
  STAFF_ROLES,
} from './constants';
import { nightsOf, parseUtcDateKey } from './stay';

const nonEmptyId = z.string().trim().min(1).max(128);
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

export const PlacementTagSchema = z.enum(PLACEMENT_TAGS);
export const StaffRoleSchema = z.enum(STAFF_ROLES);
export const BookingSourceSchema = z.enum(BOOKING_SOURCES);
export const HoldChannelSchema = z.enum(HOLD_CHANNELS);
export const PaymentMethodHintSchema = z.enum(PAYMENT_METHOD_HINTS);
export const PublicPaymentOptionSchema = z.enum(PUBLIC_PAYMENT_OPTIONS);
export const FloorElementKindSchema = z.enum(FLOOR_ELEMENT_KINDS);

function validateStayRange(checkIn: string, checkOut: string, ctx: z.RefinementCtx): void {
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

export const CreateBookingSchema = z
  .object({
    propertyId: nonEmptyId,
    categoryId: nonEmptyId,
    roomId: nonEmptyId.nullable(),
    checkIn: dateKeySchema,
    checkOut: dateKeySchema,
    adults: z.number().int().min(1).max(10),
    children: z.number().int().min(0).max(10),
    guest: z.object({
      fullName: z.string().trim().min(1).max(120),
      email: z.string().trim().email().max(160),
      phone: z.string().trim().min(5).max(32),
    }),
    source: BookingSourceSchema,
    pendingPayment: z.boolean().optional(),
    paidCentavos: centavosSchema.optional(),
    placementPreference: z.array(PlacementTagSchema).max(4).optional(),
    idempotencyKey: nonEmptyId,
  })
  .superRefine((val, ctx) => {
    validateStayRange(val.checkIn, val.checkOut, ctx);
  });

export const BookingActionSchema = z.object({
  propertyId: nonEmptyId,
  bookingId: nonEmptyId,
  idempotencyKey: nonEmptyId.optional(),
});

export const MoveRoomSchema = z.object({
  propertyId: nonEmptyId,
  bookingId: nonEmptyId,
  targetRoomId: nonEmptyId,
  idempotencyKey: nonEmptyId.optional(),
});

export const ExtendStaySchema = z.object({
  propertyId: nonEmptyId,
  bookingId: nonEmptyId,
  newCheckOut: dateKeySchema,
  idempotencyKey: nonEmptyId.optional(),
});

export const CreateHoldSchema = z
  .object({
    propertyId: nonEmptyId,
    categoryId: nonEmptyId,
    roomId: nonEmptyId.nullable(),
    checkIn: dateKeySchema,
    checkOut: dateKeySchema,
    channel: HoldChannelSchema,
    guestName: z.string().trim().min(1).max(120),
    guestContact: z.string().trim().min(2).max(120),
    ttlMinutes: z.number().int().min(5).max(1440).optional(),
    methodHint: PaymentMethodHintSchema.optional(),
    idempotencyKey: nonEmptyId,
  })
  .superRefine((val, ctx) => {
    validateStayRange(val.checkIn, val.checkOut, ctx);
  });

export const CancelHoldSchema = z.object({
  propertyId: nonEmptyId,
  holdId: nonEmptyId,
  idempotencyKey: nonEmptyId.optional(),
});

export const ExpireHoldsNowSchema = z.object({
  propertyId: nonEmptyId,
});

export const CreatePaymentSessionSchema = z.object({
  propertyId: nonEmptyId,
  targetType: z.enum(['booking', 'hold']),
  targetId: nonEmptyId,
  methodHint: PaymentMethodHintSchema,
  amountCentavos: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  idempotencyKey: nonEmptyId,
});

export const SimulateWebhookInputSchema = z.object({
  sessionId: nonEmptyId,
  propertyId: nonEmptyId.optional(),
  eventType: z.enum(['checkout_session.payment.paid', 'payment.failed']),
});

export const GetDevPaymentSessionSchema = z.object({
  sessionId: nonEmptyId,
  propertyId: nonEmptyId.optional(),
});

export const DevSetEmulatorRoleSchema = z.object({
  role: StaffRoleSchema,
  propertyId: nonEmptyId,
});

export const FloorRoomBoxSchema = z.object({
  roomId: nonEmptyId,
  roomNumber: z.string().trim().min(1).max(16),
  categoryId: nonEmptyId,
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  placementTags: z.array(PlacementTagSchema),
});

export const FloorElementSchema = z.object({
  id: nonEmptyId,
  kind: FloorElementKindSchema,
  label: z.string().trim().max(40).optional(),
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  connectedRoomIds: z.tuple([nonEmptyId, nonEmptyId]).optional(),
});

export const SaveFloorPlanSchema = z.object({
  propertyId: nonEmptyId,
  floorId: nonEmptyId,
  floorNumber: z.number().int().min(1).max(99),
  name: z.string().trim().min(1).max(80),
  gridWidth: z.number().int().min(100).max(5000),
  gridHeight: z.number().int().min(100).max(5000),
  gridSize: z.number().int().min(5).max(100),
  rooms: z.array(FloorRoomBoxSchema),
  elements: z.array(FloorElementSchema),
});

export const SetStaffRoleSchema = z.object({
  targetUid: nonEmptyId,
  role: StaffRoleSchema,
  propertyId: nonEmptyId,
});

export const GetPublicStaySchema = z.object({
  propertyId: nonEmptyId.optional(),
  stayToken: z.string().trim().min(16).max(256),
});

export const CreatePublicStayPaymentSessionSchema = z.object({
  propertyId: nonEmptyId.optional(),
  stayToken: z.string().trim().min(16).max(256),
  methodHint: PaymentMethodHintSchema,
  idempotencyKey: nonEmptyId,
});

export const CreatePublicBookingCheckoutSchema = z
  .object({
    propertyId: nonEmptyId.optional(),
    categoryId: nonEmptyId,
    checkIn: dateKeySchema,
    checkOut: dateKeySchema,
    adults: z.number().int().min(1).max(10),
    children: z.number().int().min(0).max(10),
    guest: z.object({
      fullName: z.string().trim().min(1).max(120),
      email: z.string().trim().email().max(160),
      phone: z.string().trim().min(5).max(32),
    }),
    placementPreference: z.array(PlacementTagSchema).max(4).optional(),
    methodHint: PaymentMethodHintSchema,
    paymentOption: PublicPaymentOptionSchema,
    idempotencyKey: nonEmptyId,
  })
  .superRefine((val, ctx) => {
    validateStayRange(val.checkIn, val.checkOut, ctx);
  });

export const CancelPublicStaySchema = z.object({
  propertyId: nonEmptyId.optional(),
  stayToken: z.string().trim().min(16).max(256),
  idempotencyKey: nonEmptyId,
});

export const SeedDemoPropertySchema = z.object({
  propertyId: nonEmptyId.optional(),
});
