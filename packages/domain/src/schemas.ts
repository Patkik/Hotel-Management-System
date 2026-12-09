import { z } from 'zod';
import {
  ALLERGEN_TAGS,
  BOOKING_SOURCES,
  FLOOR_ELEMENT_KINDS,
  FNB_MENU_CATEGORIES,
  FNB_ORDER_CHANNELS,
  FNB_ORDER_EVENTS,
  FNB_ORDER_STATUSES,
  FNB_SETTLEMENT_MODES,
  FOLIO_EXTRA_CATEGORIES,
  HOLD_CHANNELS,
  KEY_LOG_ACTIONS,
  MEAL_PLAN_CODES,
  MOVE_PRICING_MODES,
  PAYMENT_METHOD_HINTS,
  PAYMENT_TARGET_TYPES,
  PLACEMENT_TAGS,
  PUBLIC_BOOKING_ADDON_CATEGORIES,
  PUBLIC_PAYMENT_OPTIONS,
  STAFF_ROLES,
} from './constants';
import { nightsOf, parseUtcDateKey } from './stay';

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

export const PlacementTagSchema = z.enum(PLACEMENT_TAGS);
export const StaffRoleSchema = z.enum(STAFF_ROLES);
export const BookingSourceSchema = z.enum(BOOKING_SOURCES);
export const HoldChannelSchema = z.enum(HOLD_CHANNELS);
export const PaymentMethodHintSchema = z.enum(PAYMENT_METHOD_HINTS);
export const PublicPaymentOptionSchema = z.enum(PUBLIC_PAYMENT_OPTIONS);
export const FloorElementKindSchema = z.enum(FLOOR_ELEMENT_KINDS);
export const MovePricingModeSchema = z.enum(MOVE_PRICING_MODES);
export const FolioExtraCategorySchema = z.enum(FOLIO_EXTRA_CATEGORIES);
export const PublicBookingAddonCategorySchema = z.enum(PUBLIC_BOOKING_ADDON_CATEGORIES);
export const PublicBookingAddonInputSchema = z.object({
  category: PublicBookingAddonCategorySchema,
  quantity: z.number().int().min(1).max(30),
});
export const KeyLogActionSchema = z.enum(KEY_LOG_ACTIONS);
export const FnbMenuCategorySchema = z.enum(FNB_MENU_CATEGORIES);
export const FnbOrderChannelSchema = z.enum(FNB_ORDER_CHANNELS);
export const FnbOrderStatusSchema = z.enum(FNB_ORDER_STATUSES);
export const FnbOrderEventSchema = z.enum(FNB_ORDER_EVENTS);
export const FnbSettlementModeSchema = z.enum(FNB_SETTLEMENT_MODES);
export const AllergenTagSchema = z.enum(ALLERGEN_TAGS);
export const MealPlanCodeSchema = z.enum(MEAL_PLAN_CODES);

const time24Schema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Must be HH:MM (24-hour)');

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
  pricingMode: MovePricingModeSchema.optional(),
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
  targetType: z.enum(PAYMENT_TARGET_TYPES),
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
    ratePlanId: nonEmptyId.optional(),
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
    addOns: z.array(PublicBookingAddonInputSchema).max(3).optional(),
    promoCode: z.string().trim().min(2).max(32).optional(),
    methodHint: PaymentMethodHintSchema,
    paymentOption: PublicPaymentOptionSchema,
    idempotencyKey: nonEmptyId,
  })
  .superRefine((val, ctx) => {
    validateStayRange(val.checkIn, val.checkOut, ctx);
    if (val.addOns && val.addOns.length > 0) {
      const seen = new Set<string>();
      for (const item of val.addOns) {
        if (seen.has(item.category)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Duplicate add-on category '${item.category}'`,
            path: ['addOns'],
          });
          break;
        }
        seen.add(item.category);
      }
    }
  });

export const CancelPublicStaySchema = z.object({
  propertyId: nonEmptyId.optional(),
  stayToken: z.string().trim().min(16).max(256),
  idempotencyKey: nonEmptyId,
});

export const SeedDemoPropertySchema = z.object({
  propertyId: nonEmptyId.optional(),
});

export const AssignHousekeeperRoomsSchema = z.object({
  propertyId: nonEmptyId,
  roomIds: z.array(nonEmptyId).min(1).max(100),
  housekeeperUid: nonEmptyId.nullable(),
  idempotencyKey: nonEmptyId.optional(),
});

export const SetRoomMaintenanceBlockSchema = z
  .object({
    propertyId: nonEmptyId,
    roomId: nonEmptyId,
    checkIn: dateKeySchema,
    checkOut: dateKeySchema,
    notes: z.string().trim().min(1).max(500).optional(),
    idempotencyKey: nonEmptyId.optional(),
  })
  .superRefine((data, ctx) => {
    validateStayRange(data.checkIn, data.checkOut, ctx);
  });

export const ClearRoomMaintenanceBlockSchema = z.object({
  propertyId: nonEmptyId,
  roomId: nonEmptyId,
  targetStatus: z.enum(['dirty', 'cleaning', 'ready']).optional(),
  idempotencyKey: nonEmptyId.optional(),
});

export const ExpirePendingBookingsNowSchema = z.object({
  propertyId: nonEmptyId,
});

export const RollInventoryNowSchema = z.object({
  propertyId: nonEmptyId,
  horizonDays: z.number().int().min(1).max(365).optional(),
  advanceBusinessDate: z.boolean().optional(),
});

export const ModifyBookingDatesSchema = z
  .object({
    propertyId: nonEmptyId,
    bookingId: nonEmptyId,
    newCheckIn: dateKeySchema,
    newCheckOut: dateKeySchema,
    idempotencyKey: nonEmptyId.optional(),
  })
  .superRefine((val, ctx) => {
    validateStayRange(val.newCheckIn, val.newCheckOut, ctx);
  });

export const RefundBookingPaymentSchema = z.object({
  propertyId: nonEmptyId,
  bookingId: nonEmptyId,
  paymentSessionId: nonEmptyId,
  amountCentavos: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  reason: z.string().trim().min(2).max(240),
  idempotencyKey: nonEmptyId,
});

export const UpsertRateCalendarRuleSchema = z
  .object({
    propertyId: nonEmptyId,
    ruleId: nonEmptyId.optional(),
    categoryId: nonEmptyId,
    name: z.string().trim().min(1).max(120),
    startDate: dateKeySchema,
    endDate: dateKeySchema,
    daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    rateCentavos: centavosSchema.optional(),
    multiplierBps: z.number().int().min(1000).max(100000).optional(),
    priority: z.number().int().min(0).max(1000),
    idempotencyKey: nonEmptyId.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.startDate > val.endDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'startDate must be <= endDate',
        path: ['endDate'],
      });
    }
    if (val.rateCentavos === undefined && val.multiplierBps === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide either rateCentavos or multiplierBps',
        path: ['rateCentavos'],
      });
    }
  });

export const DeleteRateCalendarRuleSchema = z.object({
  propertyId: nonEmptyId,
  ruleId: nonEmptyId,
  idempotencyKey: nonEmptyId.optional(),
});

export const UpsertRatePlanSchema = z.object({
  propertyId: nonEmptyId,
  planId: nonEmptyId.optional(),
  categoryId: nonEmptyId,
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().min(1).max(32),
  refundable: z.boolean(),
  freeCancelHoursBeforeCheckIn: z.number().int().min(0).max(720),
  minAdvanceDays: z.number().int().min(0).max(365),
  minLengthOfStay: z.number().int().min(1).max(30),
  rateAdjustmentBps: z.number().int().min(1000).max(50000),
  mealPlanCode: MealPlanCodeSchema.optional(),
  includedBreakfastPax: z.number().int().min(0).max(10).optional(),
  active: z.boolean(),
  sortOrder: z.number().int().min(0).max(1000),
  idempotencyKey: nonEmptyId.optional(),
});

export const DeleteRatePlanSchema = z.object({
  propertyId: nonEmptyId,
  planId: nonEmptyId,
  idempotencyKey: nonEmptyId.optional(),
});

export const RevenueFareClassInputSchema = z.object({
  id: nonEmptyId,
  name: z.string().trim().min(1).max(80),
  fareCentavos: centavosSchema,
  meanDemand: z.number().finite().nonnegative().max(10000),
  sdDemand: z.number().finite().nonnegative().max(10000),
});

export const EvaluateRevenueControlsSchema = z.object({
  propertyId: nonEmptyId,
  categoryId: nonEmptyId,
  capacity: z.number().int().nonnegative().max(1000),
  classes: z.array(RevenueFareClassInputSchema).min(1).max(20),
  nightlyThresholdsCentavos: z.array(centavosSchema).max(30).optional(),
  stayTotalCentavos: centavosSchema.optional(),
  minLengthOfStay: z.number().int().min(1).max(30).optional(),
  optInOverbooking: z.boolean().optional(),
  showProbability: z.number().finite().min(0).max(1).optional(),
  maxDeniedRisk: z.number().finite().min(0).max(1).optional(),
  walkCostCentavos: centavosSchema.optional(),
  unsoldCostCentavos: centavosSchema.optional(),
  upgradeCapacity: z.number().int().nonnegative().max(1000).optional(),
  upgradeCostCentavos: centavosSchema.optional(),
});

export const GetRevenueAnalyticsSchema = z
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

export const AddFolioExtraSchema = z
  .object({
    propertyId: nonEmptyId,
    bookingId: nonEmptyId,
    category: FolioExtraCategorySchema,
    label: z.string().trim().min(1).max(120),
    unitPriceCentavos: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    quantity: z.number().int().min(1).max(99),
    businessDate: dateKeySchema.optional(),
    notes: z.string().trim().max(240).optional(),
    idempotencyKey: nonEmptyId,
  })
  .superRefine((val, ctx) => {
    if (!Number.isSafeInteger(val.unitPriceCentavos * val.quantity)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'unitPriceCentavos * quantity must be a safe integer',
        path: ['unitPriceCentavos'],
      });
    }
  });

export const AdjustFolioExtraSchema = z
  .object({
    propertyId: nonEmptyId,
    bookingId: nonEmptyId,
    extraId: nonEmptyId,
    action: z.enum(['update', 'void']),
    label: z.string().trim().min(1).max(120).optional(),
    unitPriceCentavos: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    quantity: z.number().int().min(1).max(99).optional(),
    notes: z.string().trim().max(240).optional(),
    reason: z.string().trim().min(1).max(240).optional(),
    businessDate: dateKeySchema.optional(),
    idempotencyKey: nonEmptyId,
  })
  .superRefine((val, ctx) => {
    if (
      val.action === 'update' &&
      val.label === undefined &&
      val.unitPriceCentavos === undefined &&
      val.quantity === undefined &&
      val.notes === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Update action requires at least one of label, unitPriceCentavos, quantity, or notes',
        path: ['action'],
      });
    }
    if (
      val.unitPriceCentavos !== undefined &&
      val.quantity !== undefined &&
      !Number.isSafeInteger(val.unitPriceCentavos * val.quantity)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'unitPriceCentavos * quantity must be a safe integer',
        path: ['unitPriceCentavos'],
      });
    }
  });

export const GetNightAuditPreviewSchema = z.object({
  propertyId: nonEmptyId,
  businessDate: dateKeySchema.optional(),
  cutoffTime: time24Schema.optional(),
});

export const CloseNightAuditSchema = z.object({
  propertyId: nonEmptyId,
  businessDate: dateKeySchema,
  markNoShowBookingIds: z.array(nonEmptyId).max(50).optional(),
  cutoffTime: time24Schema.optional(),
  horizonDays: z.number().int().min(1).max(365).optional(),
  idempotencyKey: nonEmptyId,
});

export const RecordPhysicalKeyEventSchema = z.object({
  propertyId: nonEmptyId,
  bookingId: nonEmptyId,
  action: KeyLogActionSchema,
  keyCount: z.number().int().min(1).max(10),
  keyTag: z.string().trim().min(1).max(60).optional(),
  notes: z.string().trim().max(240).optional(),
  idempotencyKey: nonEmptyId,
});

export const UpsertRoomCategorySchema = z.object({
  propertyId: nonEmptyId,
  categoryId: nonEmptyId.optional(),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(300),
  maxGuests: z.number().int().min(1).max(12),
  baseRateCentavos: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  amenities: z.array(z.string().trim().min(1).max(48)).max(16),
  sortOrder: z.number().int().min(0).max(1000),
  idempotencyKey: nonEmptyId.optional(),
});

export const DeleteRoomCategorySchema = z.object({
  propertyId: nonEmptyId,
  categoryId: nonEmptyId,
  idempotencyKey: nonEmptyId.optional(),
});

// --- Wave A: Food & Beverage Zod Schemas ---

export const FnbOrderItemInputSchema = z.object({
  menuItemId: nonEmptyId,
  quantity: z.number().int().min(1).max(50),
  notes: z.string().trim().max(160).optional(),
});

export const UpsertFnbMenuItemSchema = z
  .object({
    propertyId: nonEmptyId,
    itemId: nonEmptyId.optional(),
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(300).optional(),
    category: FnbMenuCategorySchema,
    priceCentavos: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    foodCostCentavos: centavosSchema,
    prepMinutes: z.number().int().min(1).max(180),
    available: z.boolean(),
    roomServiceEligible: z.boolean(),
    allergens: z.array(AllergenTagSchema).max(7),
    sortOrder: z.number().int().min(0).max(1000).optional(),
    idempotencyKey: nonEmptyId.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.foodCostCentavos > val.priceCentavos) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'foodCostCentavos cannot exceed priceCentavos',
        path: ['foodCostCentavos'],
      });
    }
  });

export const CreateFnbOrderSchema = z
  .object({
    propertyId: nonEmptyId,
    channel: FnbOrderChannelSchema,
    tableId: nonEmptyId.nullable().optional(),
    bookingId: nonEmptyId.nullable().optional(),
    guestName: z.string().trim().min(1).max(120),
    settlementMode: FnbSettlementModeSchema,
    methodHint: PaymentMethodHintSchema.optional(),
    items: z.array(FnbOrderItemInputSchema).min(1).max(40),
    notes: z.string().trim().max(240).optional(),
    idempotencyKey: nonEmptyId,
  })
  .superRefine((val, ctx) => {
    if (
      (val.settlementMode === 'charge_to_room' ||
        val.settlementMode === 'included_breakfast') &&
      !val.bookingId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'bookingId is required for charge_to_room or included_breakfast orders',
        path: ['bookingId'],
      });
    }
  });

export const CreatePublicRoomServiceOrderSchema = z.object({
  propertyId: nonEmptyId.optional(),
  stayToken: z.string().trim().min(8).max(256),
  settlementMode: z.enum(['charge_to_room', 'paymongo']),
  methodHint: PaymentMethodHintSchema.optional(),
  items: z.array(FnbOrderItemInputSchema).min(1).max(30),
  notes: z.string().trim().max(240).optional(),
  idempotencyKey: nonEmptyId,
});

export const RequestPublicTrayPickupSchema = z.object({
  propertyId: nonEmptyId.optional(),
  stayToken: z.string().trim().min(8).max(256),
  orderId: nonEmptyId,
});

export const AdvanceFnbOrderStatusSchema = z.object({
  propertyId: nonEmptyId,
  orderId: nonEmptyId,
  event: FnbOrderEventSchema,
  notes: z.string().trim().max(240).optional(),
  idempotencyKey: nonEmptyId.optional(),
});

export const RedeemBreakfastEntitlementSchema = z.object({
  propertyId: nonEmptyId,
  bookingId: nonEmptyId,
  dateKey: dateKeySchema.optional(),
  paxToRedeem: z.number().int().min(1).max(20),
  notes: z.string().trim().max(240).optional(),
  idempotencyKey: nonEmptyId,
});

export const ListCheckedInRoomChargesSchema = z.object({
  propertyId: nonEmptyId,
  dateKey: dateKeySchema.optional(),
});

export const GetFnbAnalyticsSchema = z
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
