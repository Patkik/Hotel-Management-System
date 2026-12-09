import type {
  AllergenTag,
  AuditDayStatus,
  BookingSource,
  BookingStatus,
  CURRENCY,
  FloorElementKind,
  FnbMenuCategory,
  FnbOrderChannel,
  FnbOrderEvent,
  FnbOrderStatus,
  FnbSettlementMode,
  FnbTableStatus,
  FnbTableZone,
  FolioExtraCategory,
  HoldChannel,
  HoldStatus,
  HousekeepingStatus,
  KeyLogAction,
  MealPlanCode,
  MovePricingMode,
  OutboxEventType,
  OutboxStatus,
  PaymentMethodHint,
  PaymentSessionStatus,
  PaymentStatus,
  PaymentTargetType,
  PlacementTag,
  PropertyReceiptHeader,
  PublicBookingAddonCategory,
  PublicPaymentOption,
  RoomScheduleLockType,
  RoomScheduleStatus,
  StaffRole,
  TransactionDirection,
  TransactionType,
} from './constants';
import type { FolioRoutingMode, PublicConciergeTicketSummary } from './waveB';
import type { PublicSpaAppointmentSummary, PublicSpaTreatmentItem } from './waveC';

export type TimestampLike =
  | { seconds: number; nanoseconds: number; toDate?: () => Date }
  | string
  | number
  | Date
  | null;

export interface CancellationPolicy {
  freeCancelHoursBeforeCheckIn: number;
  allowGuestSelfCancelAfterCutoff: boolean;
}

export interface PropertyDoc {
  id: string;
  name: string;
  timezone: 'Asia/Manila';
  currency: typeof CURRENCY;
  businessDate: string;
  overbookingBuffer: number;
  useSubramanianDp: boolean;
  checkInTime: string;
  checkOutTime: string;
  nightAuditCutoffTime?: string;
  tin?: string;
  address?: string;
  phone?: string;
  email?: string;
  cancellationPolicy?: CancellationPolicy;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface RoomCategoryDoc {
  id: string;
  name: string;
  description: string;
  maxGuests: number;
  baseRateCentavos: number;
  physicalRoomCount: number;
  amenities: string[];
  sortOrder: number;
}

export interface AvailabilityDoc {
  categoryId: string;
  dateKey: string;
  physicalRooms: number;
  overbookingBuffer: number;
  sold: number;
  activeHolds: number;
  rateCentavos: number;
}

export interface FloorRoomBox {
  roomId: string;
  roomNumber: string;
  categoryId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  placementTags: PlacementTag[];
}

export interface FloorElement {
  id: string;
  kind: FloorElementKind;
  label?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  connectedRoomIds?: [string, string];
}

export interface FloorDoc {
  id: string;
  floorNumber: number;
  name: string;
  gridWidth: number;
  gridHeight: number;
  gridSize: number;
  rooms: FloorRoomBox[];
  elements: FloorElement[];
}

export interface RoomDoc {
  id: string;
  roomNumber: string;
  floorId: string;
  floorNumber: number;
  categoryId: string;
  housekeepingStatus: HousekeepingStatus;
  placementTags: PlacementTag[];
  assignedHousekeeperUid: string | null;
  housekeepingUpdatedBy: string | null;
  housekeepingUpdatedAt: TimestampLike;
  inspectionPending?: boolean;
  inspectedByUid?: string | null;
  inspectedAt?: TimestampLike;
  cleaningCreditMinutes?: number;
  notes: string;
}

export interface RoomScheduleDoc {
  roomId: string;
  dateKey: string;
  categoryId: string;
  lockType: RoomScheduleLockType;
  bookingId: string | null;
  holdId: string | null;
  status: RoomScheduleStatus;
}

export interface BookingGuestInfo {
  fullName: string;
  surnameLower: string;
  email: string;
  phone: string;
}

export interface FolioExtraItem {
  id: string;
  category: FolioExtraCategory;
  label: string;
  unitPriceCentavos: number;
  quantity: number;
  totalCentavos: number;
  businessDate: string;
  notes?: string;
  status: 'active' | 'voided';
  addedByUid: string;
  createdAtMs: number;
  updatedAtMs: number;
  voidedByUid?: string;
  voidReason?: string;
}

export interface PublicFolioExtraEntry {
  id: string;
  category: FolioExtraCategory;
  label: string;
  unitPriceCentavos: number;
  quantity: number;
  totalCentavos: number;
}

export interface BookingDoc {
  id: string;
  confirmationCode: string;
  propertyId: string;
  categoryId: string;
  roomId: string | null;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  children: number;
  guest: BookingGuestInfo;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  totalCentavos: number;
  paidCentavos: number;
  balanceCentavos: number;
  currency: typeof CURRENCY;
  source: BookingSource;
  stayTokenHash: string;
  placementPreference?: PlacementTag[];
  paymentExpiresAt?: TimestampLike;
  ratePlanId?: string | null;
  overpaidCentavos?: number;
  refundedCentavos?: number;
  folioExtras?: FolioExtraItem[];
  extrasTotalCentavos?: number;
  activeKeyCount?: number;
  lastKeyActionAtMs?: number | null;
  guestProfileId?: string | null;
  guestNationality?: string | null;
  groupBlockId?: string | null;
  folioRouting?: FolioRoutingMode;
  promoCode?: string | null;
  promoDiscountCentavos?: number;
  otaChannel?: string | null;
  otaCommissionBps?: number;
  otaExternalRef?: string | null;
  createdByUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface HoldDoc {
  id: string;
  propertyId: string;
  categoryId: string;
  roomId: string | null;
  checkIn: string;
  checkOut: string;
  channel: HoldChannel;
  guestName: string;
  guestContact: string;
  amountCentavos: number;
  currency: typeof CURRENCY;
  status: HoldStatus;
  paymentSessionId: string | null;
  checkoutUrl: string | null;
  bookingId: string | null;
  expiresAt: TimestampLike;
  createdByUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface PaymentSessionDoc {
  id: string;
  propertyId: string;
  targetType: PaymentTargetType;
  targetId: string;
  provider: 'paymongo';
  paymongoSessionId: string;
  paymongoPaymentId?: string | null;
  methodHint: PaymentMethodHint;
  amountCentavos: number;
  refundedCentavos?: number;
  currency: typeof CURRENCY;
  status: PaymentSessionStatus;
  checkoutUrl: string;
  idempotencyKey: string;
  paidAt: TimestampLike;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface WebhookEventDoc {
  eventId: string;
  type: string;
  sessionId: string | null;
  processedAt: TimestampLike;
  status: 'processed' | 'ignored';
}

export interface IdempotencyDoc {
  key: string;
  uid: string;
  operation: string;
  result: Record<string, unknown>;
  createdAt: TimestampLike;
}

export interface RateCalendarDoc {
  id: string;
  categoryId: string;
  name: string;
  startDate: string;
  endDate: string;
  daysOfWeek?: number[];
  rateCentavos?: number;
  multiplierBps?: number;
  priority: number;
}

export interface AuditLogDoc {
  id: string;
  actorUid: string;
  actorRole: StaffRole | 'system' | 'webhook';
  action: string;
  targetPath: string;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: TimestampLike;
}

export interface TransactionDoc {
  id: string;
  propertyId: string;
  bookingId: string;
  paymentSessionId: string | null;
  type: TransactionType;
  direction: TransactionDirection;
  amountCentavos: number;
  currency: typeof CURRENCY;
  providerRef: string | null;
  reason: string;
  actorUid: string;
  businessDate?: string;
  createdAt: TimestampLike;
}

export interface RatePlanDoc {
  id: string;
  propertyId: string;
  categoryId: string;
  name: string;
  code: string;
  refundable: boolean;
  freeCancelHoursBeforeCheckIn: number;
  minAdvanceDays: number;
  minLengthOfStay: number;
  rateAdjustmentBps: number;
  mealPlanCode?: MealPlanCode;
  includedBreakfastPax?: number;
  active: boolean;
  sortOrder: number;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface NotificationOutboxDoc {
  id: string;
  propertyId: string;
  eventType: OutboxEventType;
  status: OutboxStatus;
  recipientType: 'guest' | 'staff';
  bookingId: string | null;
  holdId: string | null;
  sessionId: string | null;
  confirmationCode: string | null;
  deliveryPayload: Record<string, string | number | boolean | null> | null;
  attemptCount: number;
  lastError: string | null;
  sentAt: TimestampLike;
  expireAt?: TimestampLike;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

// --- Shared Callable Request & Response DTOs ---

export interface CreateBookingRequest {
  propertyId: string;
  categoryId: string;
  roomId: string | null;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  guest: {
    fullName: string;
    email: string;
    phone: string;
  };
  source: BookingSource;
  pendingPayment?: boolean;
  paidCentavos?: number;
  placementPreference?: PlacementTag[];
  idempotencyKey: string;
}

export interface CreateBookingResponse {
  bookingId: string;
  confirmationCode: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  totalCentavos: number;
  paidCentavos: number;
  balanceCentavos: number;
  stayToken: string;
}

export interface BookingActionRequest {
  propertyId: string;
  bookingId: string;
  idempotencyKey?: string;
}

export interface BookingActionResponse {
  bookingId: string;
  status: BookingStatus;
  releasedNights?: number;
}

export interface MoveRoomRequest {
  propertyId: string;
  bookingId: string;
  targetRoomId: string;
  pricingMode?: MovePricingMode;
  idempotencyKey?: string;
}

export interface MoveRoomResponse {
  bookingId: string;
  roomId: string;
  categoryId: string;
  totalCentavos?: number;
  balanceCentavos?: number;
}

export interface ExtendStayRequest {
  propertyId: string;
  bookingId: string;
  newCheckOut: string;
  idempotencyKey?: string;
}

export interface ExtendStayResponse {
  bookingId: string;
  checkOut: string;
  nights: number;
  totalCentavos: number;
  balanceCentavos: number;
  paymentStatus: PaymentStatus;
}

export interface CreateHoldRequest {
  propertyId: string;
  categoryId: string;
  roomId: string | null;
  checkIn: string;
  checkOut: string;
  channel: HoldChannel;
  guestName: string;
  guestContact: string;
  ttlMinutes?: number;
  methodHint?: PaymentMethodHint;
  idempotencyKey: string;
}

export interface CreateHoldResponse {
  holdId: string;
  amountCentavos: number;
  currency: typeof CURRENCY;
  status: HoldStatus;
  expiresAtMs: number;
  paymentSessionId: string;
  checkoutUrl: string;
}

export interface CancelHoldRequest {
  propertyId: string;
  holdId: string;
  idempotencyKey?: string;
}

export interface CancelHoldResponse {
  holdId: string;
  status: HoldStatus;
}

export interface ExpireHoldsNowRequest {
  propertyId: string;
}

export interface ExpireHoldsNowResponse {
  expiredCount: number;
}

export interface CreatePaymentSessionRequest {
  propertyId: string;
  targetType: PaymentTargetType;
  targetId: string;
  methodHint: PaymentMethodHint;
  amountCentavos?: number;
  idempotencyKey: string;
}

export interface CreatePaymentSessionResponse {
  sessionId: string;
  paymongoSessionId: string;
  checkoutUrl: string;
  amountCentavos: number;
  currency: typeof CURRENCY;
  status: PaymentSessionStatus;
}

export interface SimulateWebhookRequest {
  sessionId: string;
  propertyId?: string;
  eventType: 'checkout_session.payment.paid' | 'payment.failed';
}

export interface SimulateWebhookResponse {
  ok: true;
  eventId: string;
  sessionId: string;
  status: PaymentSessionStatus;
  targetType: PaymentTargetType;
  targetId: string;
}

export interface GetDevPaymentSessionRequest {
  sessionId: string;
  propertyId?: string;
}

export interface GetDevPaymentSessionResponse {
  sessionId: string;
  propertyId: string;
  targetType: PaymentTargetType;
  targetId: string;
  amountCentavos: number;
  currency: typeof CURRENCY;
  status: PaymentSessionStatus;
  methodHint: PaymentMethodHint;
  paymongoSessionId?: string;
  paymongoPaymentId?: string | null;
  propertyHeader?: PropertyReceiptHeader;
  receiptNumber?: string;
  confirmationCode?: string;
  guestName?: string;
  categoryName?: string;
  checkIn?: string;
  checkOut?: string;
  nights?: number;
  totalCentavos?: number;
  paidCentavos?: number;
  balanceCentavos?: number;
  extrasTotalCentavos?: number;
  folioExtras?: PublicFolioExtraEntry[];
  paidAtMs?: number | null;
}

export interface DevSetEmulatorRoleRequest {
  role: StaffRole;
  propertyId: string;
}

export interface DevSetEmulatorRoleResponse {
  uid: string;
  role: StaffRole;
  propertyId: string;
}

export interface SaveFloorPlanRequest {
  propertyId: string;
  floorId: string;
  floorNumber: number;
  name: string;
  gridWidth: number;
  gridHeight: number;
  gridSize: number;
  rooms: FloorRoomBox[];
  elements: FloorElement[];
}

export interface SaveFloorPlanResponse {
  floorId: string;
  roomCount: number;
}

export interface SetStaffRoleRequest {
  targetUid: string;
  role: StaffRole;
  propertyId: string;
}

export interface SetStaffRoleResponse {
  targetUid: string;
  role: StaffRole;
  propertyId: string;
}

export interface GetPublicStayRequest {
  propertyId?: string;
  stayToken: string;
}

/**
 * Staff-Only Room Visualization Firewall:
 * Public stay response explicitly omits roomId, roomNumber, and floorId.
 */
export interface PublicStayPaymentEntry {
  sessionId: string;
  methodHint: PaymentMethodHint;
  amountCentavos: number;
  currency: typeof CURRENCY;
  status: PaymentSessionStatus;
  providerRef?: string | null;
  receiptNumber?: string;
  paidAtMs: number | null;
  createdAtMs: number | null;
}

export interface GetPublicStayResponse {
  bookingId: string;
  confirmationCode: string;
  propertyId: string;
  propertyName: string;
  propertyHeader?: PropertyReceiptHeader;
  categoryId: string;
  categoryName: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  children: number;
  checkInTime: string;
  checkOutTime: string;
  placementPreference: PlacementTag[];
  guestName: string;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  totalCentavos: number;
  paidCentavos: number;
  balanceCentavos: number;
  currency: typeof CURRENCY;
  canCancel: boolean;
  payments: PublicStayPaymentEntry[];
  paymentExpiresAtMs?: number | null;
  cancellationPolicy?: CancellationPolicy;
  freeCancelDeadlineMs?: number | null;
  refundedCentavos?: number;
  overpaidCentavos?: number;
  extrasTotalCentavos?: number;
  folioExtras?: PublicFolioExtraEntry[];
  inRoomDiningEnabled?: boolean;
  roomServiceMenu?: PublicFnbMenuItem[];
  fnbOrders?: PublicFnbOrderSummary[];
  conciergeTickets?: PublicConciergeTicketSummary[];
  spaTreatments?: PublicSpaTreatmentItem[];
  spaAppointments?: PublicSpaAppointmentSummary[];
}

export interface PublicBookingAddonInput {
  category: PublicBookingAddonCategory;
  quantity: number;
}

export interface CreatePublicBookingCheckoutRequest {
  propertyId?: string;
  categoryId: string;
  ratePlanId?: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  guest: {
    fullName: string;
    email: string;
    phone: string;
  };
  placementPreference?: PlacementTag[];
  addOns?: PublicBookingAddonInput[];
  promoCode?: string;
  methodHint: PaymentMethodHint;
  paymentOption: PublicPaymentOption;
  idempotencyKey: string;
}

/**
 * Staff-Only Room Visualization Firewall:
 * Public checkout response explicitly omits roomId, roomNumber, and floorId.
 */
export interface CreatePublicBookingCheckoutResponse {
  bookingId: string;
  confirmationCode: string;
  propertyId: string;
  categoryId: string;
  categoryName: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  status: BookingStatus;
  paymentStatus: PaymentStatus;
  roomSubtotalCentavos?: number;
  extrasTotalCentavos?: number;
  folioExtras?: PublicFolioExtraEntry[];
  promoCode?: string | null;
  promoDiscountCentavos?: number;
  totalCentavos: number;
  checkoutAmountCentavos: number;
  balanceCentavos: number;
  currency: typeof CURRENCY;
  stayToken: string;
  sessionId: string;
  checkoutUrl: string;
}

export interface CancelPublicStayRequest {
  propertyId?: string;
  stayToken: string;
  idempotencyKey: string;
}

export interface CancelPublicStayResponse {
  bookingId: string;
  confirmationCode: string;
  status: BookingStatus;
  releasedNights: number;
  refundRequired: boolean;
}

export interface CreatePublicStayPaymentSessionRequest {
  propertyId?: string;
  stayToken: string;
  methodHint: PaymentMethodHint;
  idempotencyKey: string;
}

export interface CreatePublicStayPaymentSessionResponse {
  sessionId: string;
  checkoutUrl: string;
  amountCentavos: number;
  currency: typeof CURRENCY;
}

export interface SeedDemoPropertyRequest {
  propertyId?: string;
}

export interface SeedDemoPropertyResponse {
  propertyId: string;
  floorCount: number;
  roomCount: number;
  categoryCount: number;
}

export interface AssignHousekeeperRoomsRequest {
  propertyId: string;
  roomIds: string[];
  housekeeperUid: string | null;
  idempotencyKey?: string;
}

export interface AssignHousekeeperRoomsResponse {
  updatedRoomIds: string[];
  housekeeperUid: string | null;
}

export interface SetRoomMaintenanceBlockRequest {
  propertyId: string;
  roomId: string;
  checkIn: string;
  checkOut: string;
  notes?: string;
  idempotencyKey?: string;
}

export interface SetRoomMaintenanceBlockResponse {
  roomId: string;
  nightsBlocked: number;
}

export interface ClearRoomMaintenanceBlockRequest {
  propertyId: string;
  roomId: string;
  targetStatus?: 'dirty' | 'cleaning' | 'ready';
  idempotencyKey?: string;
}

export interface ClearRoomMaintenanceBlockResponse {
  roomId: string;
  housekeepingStatus: HousekeepingStatus;
}

export interface ExpirePendingBookingsNowRequest {
  propertyId: string;
}

export interface ExpirePendingBookingsNowResponse {
  expiredCount: number;
}

export interface RollInventoryNowRequest {
  propertyId: string;
  horizonDays?: number;
  advanceBusinessDate?: boolean;
}

export interface RollInventoryNowResponse {
  propertyId: string;
  businessDate: string;
  materializedDocs: number;
}

export interface ModifyBookingDatesRequest {
  propertyId: string;
  bookingId: string;
  newCheckIn: string;
  newCheckOut: string;
  idempotencyKey?: string;
}

export interface ModifyBookingDatesResponse {
  bookingId: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  totalCentavos: number;
  balanceCentavos: number;
  paymentStatus: PaymentStatus;
}

export interface RefundBookingPaymentRequest {
  propertyId: string;
  bookingId: string;
  paymentSessionId: string;
  amountCentavos: number;
  reason: string;
  idempotencyKey: string;
}

export interface RefundBookingPaymentResponse {
  refundId: string;
  transactionId: string;
  bookingId: string;
  amountCentavos: number;
  refundedCentavos: number;
  paymentStatus: PaymentStatus;
}

export interface UpsertRateCalendarRuleRequest {
  propertyId: string;
  ruleId?: string;
  categoryId: string;
  name: string;
  startDate: string;
  endDate: string;
  daysOfWeek?: number[];
  rateCentavos?: number;
  multiplierBps?: number;
  priority: number;
  idempotencyKey?: string;
}

export interface UpsertRateCalendarRuleResponse {
  ruleId: string;
  materializedDocs: number;
}

export interface DeleteRateCalendarRuleRequest {
  propertyId: string;
  ruleId: string;
  idempotencyKey?: string;
}

export interface DeleteRateCalendarRuleResponse {
  ruleId: string;
  deleted: boolean;
  materializedDocs: number;
}

export interface UpsertRatePlanRequest {
  propertyId: string;
  planId?: string;
  categoryId: string;
  name: string;
  code: string;
  refundable: boolean;
  freeCancelHoursBeforeCheckIn: number;
  minAdvanceDays: number;
  minLengthOfStay: number;
  rateAdjustmentBps: number;
  active: boolean;
  sortOrder: number;
  idempotencyKey?: string;
}

export interface UpsertRatePlanResponse {
  planId: string;
}

export interface DeleteRatePlanRequest {
  propertyId: string;
  planId: string;
  idempotencyKey?: string;
}

export interface DeleteRatePlanResponse {
  planId: string;
  deleted: boolean;
}

export interface RevenueFareClassInput {
  id: string;
  name: string;
  fareCentavos: number;
  meanDemand: number;
  sdDemand: number;
}

export interface EvaluateRevenueControlsRequest {
  propertyId: string;
  categoryId: string;
  capacity: number;
  classes: RevenueFareClassInput[];
  nightlyThresholdsCentavos?: number[];
  stayTotalCentavos?: number;
  minLengthOfStay?: number;
  optInOverbooking?: boolean;
  showProbability?: number;
  maxDeniedRisk?: number;
  walkCostCentavos?: number;
  unsoldCostCentavos?: number;
  upgradeCapacity?: number;
  upgradeCostCentavos?: number;
}

export interface EvaluateRevenueControlsResponse {
  categoryId: string;
  protectionLevels: number[];
  bookingLimits: number[];
  multiNightBidPrice?: {
    accepted: boolean;
    totalBidPriceCentavos: number;
    stayTotalCentavos: number;
    marginCentavos: number;
  };
  subramanianOverbookingLimit: number;
  phumchusriOverbookingLimit: number;
  recommendedBuffer: number;
}

export interface GetRevenueAnalyticsRequest {
  propertyId: string;
  startDate: string;
  endDate: string;
}

export interface CategoryRevenueAnalyticsRow {
  categoryId: string;
  categoryName: string;
  physicalRoomNights: number;
  soldNights: number;
  occupancyBps: number;
  revenueCentavos: number;
  adrCentavos: number;
  revparCentavos: number;
}

export interface GetRevenueAnalyticsResponse {
  propertyId: string;
  startDate: string;
  endDate: string;
  rows: CategoryRevenueAnalyticsRow[];
  totals: {
    physicalRoomNights: number;
    soldNights: number;
    occupancyBps: number;
    revenueCentavos: number;
    adrCentavos: number;
    revparCentavos: number;
    extrasRevenueCentavos?: number;
    fnbRevenueCentavos?: number;
    totalRevenueCentavos?: number;
    trevparCentavos?: number;
  };
}

// --- R1: Folio Extras & Incidentals DTOs ---

export interface AddFolioExtraRequest {
  propertyId: string;
  bookingId: string;
  category: FolioExtraCategory;
  label: string;
  unitPriceCentavos: number;
  quantity: number;
  businessDate?: string;
  notes?: string;
  idempotencyKey: string;
}

export interface AddFolioExtraResponse {
  bookingId: string;
  extra: FolioExtraItem;
  extrasTotalCentavos: number;
  totalCentavos: number;
  paidCentavos: number;
  balanceCentavos: number;
  balanceDueCentavos: number;
  paymentStatus: PaymentStatus;
}

export interface AdjustFolioExtraRequest {
  propertyId: string;
  bookingId: string;
  extraId: string;
  action: 'update' | 'void';
  label?: string;
  unitPriceCentavos?: number;
  quantity?: number;
  notes?: string;
  reason?: string;
  businessDate?: string;
  idempotencyKey: string;
}

export interface AdjustFolioExtraResponse {
  bookingId: string;
  extra: FolioExtraItem;
  extrasTotalCentavos: number;
  totalCentavos: number;
  paidCentavos: number;
  balanceCentavos: number;
  balanceDueCentavos: number;
  paymentStatus: PaymentStatus;
}

// --- R2: Night Audit & Shift Close DTOs ---

export interface NightAuditNoShowCandidate {
  bookingId: string;
  confirmationCode: string;
  guestName: string;
  categoryId: string;
  roomId: string | null;
  checkIn: string;
  checkOut: string;
  totalCentavos: number;
  paidCentavos: number;
  balanceCentavos: number;
  pastCutoff: boolean;
}

export interface NightAuditUnsettledBooking {
  bookingId: string;
  confirmationCode: string;
  guestName: string;
  categoryId: string;
  roomId: string | null;
  checkIn: string;
  checkOut: string;
  totalCentavos: number;
  paidCentavos: number;
  balanceCentavos: number;
  paymentStatus: PaymentStatus;
}

export interface NightAuditPaymentMethodTotals {
  qrph: number;
  gcash: number;
  maya: number;
  card: number;
  checkout_session: number;
}

export interface NightAuditFlashSummary {
  businessDate: string;
  zReadingNumber: string;
  header: PropertyReceiptHeader;
  totalPhysicalRooms: number;
  outOfOrderRooms: number;
  occupiedRooms: number;
  occupancyBps: number;
  arrivalsCount: number;
  departuresCount: number;
  noShowCount: number;
  roomChargesCentavos: number;
  folioExtrasCentavos: number;
  totalChargesCentavos: number;
  paymentsByMethod: NightAuditPaymentMethodTotals;
  grossPaymentsCentavos: number;
  refundsCentavos: number;
  netCollectionsCentavos: number;
  unsettledCheckedOutCount: number;
  unsettledCheckedOutTotalCentavos: number;
  openReceivablesCentavos: number;
  generatedAtMs: number;
}

export interface NightAuditDayDoc {
  id: string;
  propertyId: string;
  businessDate: string;
  status: AuditDayStatus;
  cutoffTime: string;
  flaggedNoShowBookingIds: string[];
  autoMarkedNoShowBookingIds: string[];
  unsettledCheckedOutBookingIds: string[];
  unsettledCheckedOutTotalCentavos: number;
  flashReport: NightAuditFlashSummary;
  rolloverMaterializedDocs: number;
  nextBusinessDate: string | null;
  closedByUid: string | null;
  closedAt: TimestampLike;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface GetNightAuditPreviewRequest {
  propertyId: string;
  businessDate?: string;
  cutoffTime?: string;
}

export interface GetNightAuditPreviewResponse {
  propertyId: string;
  businessDate: string;
  status: AuditDayStatus;
  cutoffTime: string;
  currentManilaTime: string;
  isPastCutoff: boolean;
  noShowCandidates: NightAuditNoShowCandidate[];
  unsettledCheckedOuts: NightAuditUnsettledBooking[];
  flashReport: NightAuditFlashSummary;
  lockedAuditDay: NightAuditDayDoc | null;
}

export interface CloseNightAuditRequest {
  propertyId: string;
  businessDate: string;
  markNoShowBookingIds?: string[];
  cutoffTime?: string;
  horizonDays?: number;
  idempotencyKey: string;
}

export interface CloseNightAuditResponse {
  propertyId: string;
  closedBusinessDate: string;
  nextBusinessDate: string;
  status: 'locked';
  markedNoShowBookingIds: string[];
  unsettledCheckedOutCount: number;
  unsettledCheckedOutTotalCentavos: number;
  rolloverMaterializedDocs: number;
  auditDay: NightAuditDayDoc;
}

// --- R3: Physical Key Log DTOs ---

export interface KeyLogDoc {
  id: string;
  propertyId: string;
  bookingId: string;
  roomId: string;
  roomNumber: string;
  guestName: string;
  confirmationCode: string;
  action: KeyLogAction;
  keyCount: number;
  keyTag?: string;
  notes?: string;
  actorUid: string;
  businessDate: string;
  createdAt: TimestampLike;
}

export interface RecordPhysicalKeyEventRequest {
  propertyId: string;
  bookingId: string;
  action: KeyLogAction;
  keyCount: number;
  keyTag?: string;
  notes?: string;
  idempotencyKey: string;
}

export interface RecordPhysicalKeyEventResponse {
  keyLogId: string;
  bookingId: string;
  roomId: string;
  roomNumber: string;
  action: KeyLogAction;
  keyCount: number;
  activeKeyCount: number;
}

// --- Custom Room Category Setup DTOs (Owner & Admin Only) ---

export interface UpsertRoomCategoryRequest {
  propertyId: string;
  categoryId?: string;
  name: string;
  description: string;
  maxGuests: number;
  baseRateCentavos: number;
  amenities: string[];
  sortOrder: number;
  idempotencyKey?: string;
}

export interface UpsertRoomCategoryResponse {
  category: RoomCategoryDoc;
  created: boolean;
  materializedAvailabilityDocs: number;
}

export interface DeleteRoomCategoryRequest {
  propertyId: string;
  categoryId: string;
  idempotencyKey?: string;
}

export interface DeleteRoomCategoryResponse {
  categoryId: string;
  deleted: true;
}

// --- Wave A: Food & Beverage (Café, Bar, Room Service, KDS & Breakfast Roster) DTOs ---

export interface FnbMenuItemDoc {
  id: string;
  propertyId: string;
  name: string;
  description: string;
  category: FnbMenuCategory;
  priceCentavos: number;
  foodCostCentavos: number;
  prepMinutes: number;
  available: boolean;
  roomServiceEligible: boolean;
  allergens: AllergenTag[];
  sortOrder: number;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface PublicFnbMenuItem {
  id: string;
  name: string;
  description: string;
  category: FnbMenuCategory;
  priceCentavos: number;
  prepMinutes: number;
  available: boolean;
  roomServiceEligible: boolean;
  allergens: AllergenTag[];
  sortOrder: number;
}

export interface FnbTableDoc {
  id: string;
  propertyId: string;
  tableNumber: string;
  label: string;
  zone: FnbTableZone;
  seats: number;
  x: number;
  y: number;
  width: number;
  height: number;
  status: FnbTableStatus;
  activeOrderId: string | null;
}

export interface FnbOrderItem {
  menuItemId: string;
  name: string;
  unitPriceCentavos: number;
  quantity: number;
  lineTotalCentavos: number;
  notes?: string;
}

export interface FnbOrderDoc {
  id: string;
  propertyId: string;
  orderNumber: string;
  channel: FnbOrderChannel;
  tableId: string | null;
  bookingId: string | null;
  confirmationCode: string | null;
  /** Staff-only room label for kitchen/runner delivery; MUST be stripped from guest DTOs. */
  roomNumber: string | null;
  guestName: string;
  items: FnbOrderItem[];
  totalCentavos: number;
  currency: typeof CURRENCY;
  status: FnbOrderStatus;
  settlementMode: FnbSettlementMode;
  paymentStatus: PaymentStatus;
  paymentSessionId: string | null;
  checkoutUrl?: string | null;
  businessDate: string;
  notes?: string;
  trayPickupRequested: boolean;
  trayCollectedAt: TimestampLike;
  createdByUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

/**
 * Staff-Only Room Visualization Firewall:
 * Public order summary returned on /stay/[token] strictly omits roomNumber and roomId.
 */
export interface PublicFnbOrderSummary {
  id: string;
  orderNumber: string;
  channel: FnbOrderChannel;
  status: FnbOrderStatus;
  settlementMode: FnbSettlementMode;
  paymentStatus: PaymentStatus;
  totalCentavos: number;
  items: FnbOrderItem[];
  checkoutUrl?: string | null;
  trayPickupRequested: boolean;
  trayCollected: boolean;
  createdAtMs: number | null;
}

export interface BreakfastRedemptionDoc {
  id: string;
  propertyId: string;
  bookingId: string;
  confirmationCode: string;
  roomNumber: string | null;
  guestName: string;
  dateKey: string;
  entitledPax: number;
  redeemedPax: number;
  notes?: string;
  updatedByUid: string;
  updatedAt: TimestampLike;
}

export interface UpsertFnbMenuItemRequest {
  propertyId: string;
  itemId?: string;
  name: string;
  description?: string;
  category: FnbMenuCategory;
  priceCentavos: number;
  foodCostCentavos: number;
  prepMinutes: number;
  available: boolean;
  roomServiceEligible: boolean;
  allergens: AllergenTag[];
  sortOrder?: number;
  idempotencyKey?: string;
}

export interface UpsertFnbMenuItemResponse {
  item: FnbMenuItemDoc;
  created: boolean;
}

export interface FnbOrderItemInput {
  menuItemId: string;
  quantity: number;
  notes?: string;
}

export interface CreateFnbOrderRequest {
  propertyId: string;
  channel: FnbOrderChannel;
  tableId?: string | null;
  bookingId?: string | null;
  guestName: string;
  settlementMode: FnbSettlementMode;
  methodHint?: PaymentMethodHint;
  items: FnbOrderItemInput[];
  notes?: string;
  idempotencyKey: string;
}

export interface CreateFnbOrderResponse {
  order: FnbOrderDoc;
  paymentSessionId: string | null;
  checkoutUrl: string | null;
}

export interface CreatePublicRoomServiceOrderRequest {
  propertyId?: string;
  stayToken: string;
  settlementMode: 'charge_to_room' | 'paymongo';
  methodHint?: PaymentMethodHint;
  items: FnbOrderItemInput[];
  notes?: string;
  idempotencyKey: string;
}

export interface CreatePublicRoomServiceOrderResponse {
  order: PublicFnbOrderSummary;
  paymentSessionId: string | null;
  checkoutUrl: string | null;
  bookingBalanceCentavos: number;
}

export interface RequestPublicTrayPickupRequest {
  propertyId?: string;
  stayToken: string;
  orderId: string;
}

export interface RequestPublicTrayPickupResponse {
  orderId: string;
  trayPickupRequested: true;
}

export interface AdvanceFnbOrderStatusRequest {
  propertyId: string;
  orderId: string;
  event: FnbOrderEvent;
  notes?: string;
  idempotencyKey?: string;
}

export interface AdvanceFnbOrderStatusResponse {
  orderId: string;
  status: FnbOrderStatus;
  trayPickupRequested: boolean;
  trayCollected: boolean;
}

export interface RedeemBreakfastEntitlementRequest {
  propertyId: string;
  bookingId: string;
  dateKey?: string;
  paxToRedeem: number;
  notes?: string;
  idempotencyKey: string;
}

export interface RedeemBreakfastEntitlementResponse {
  redemption: BreakfastRedemptionDoc;
  remainingPax: number;
}

export interface CheckedInRoomChargeTarget {
  bookingId: string;
  confirmationCode: string;
  roomNumber: string | null;
  guestLastName: string;
  adults: number;
  children: number;
  entitledBreakfastPax: number;
  redeemedBreakfastPax: number;
}

export interface ListCheckedInRoomChargesRequest {
  propertyId: string;
  dateKey?: string;
}

export interface ListCheckedInRoomChargesResponse {
  businessDate: string;
  targets: CheckedInRoomChargeTarget[];
  totalEntitledBreakfastPax: number;
  totalRedeemedBreakfastPax: number;
}

export interface GetFnbAnalyticsRequest {
  propertyId: string;
  startDate: string;
  endDate: string;
  operatingHoursPerDay?: number;
}

export interface FnbMenuEngineeringEntry {
  id: string;
  name: string;
  priceCentavos: number;
  foodCostCentavos: number;
  unitsSold: number;
  unitContributionMarginCentavos: number;
  totalRevenueCentavos: number;
  totalFoodCostCentavos: number;
  totalContributionMarginCentavos: number;
  popularityShareBps: number;
  quadrant: 'star' | 'plowhorse' | 'puzzle' | 'dog';
}

export interface GetFnbAnalyticsResponse {
  propertyId: string;
  startDate: string;
  endDate: string;
  totalSeats: number;
  availableSeatHours: number;
  orderCount: number;
  coversServed: number;
  fnbRevenueCentavos: number;
  roomChargeRevenueCentavos: number;
  paymongoRevenueCentavos: number;
  revPashCentavos: number;
  averageCheckCentavos: number;
  seatUtilizationBps: number;
  averageContributionMarginCentavos: number;
  popularityThresholdBps: number;
  menuEngineering: FnbMenuEngineeringEntry[];
}
