import type {
  BookingSource,
  BookingStatus,
  CURRENCY,
  FloorElementKind,
  HoldChannel,
  HoldStatus,
  HousekeepingStatus,
  PaymentMethodHint,
  PaymentSessionStatus,
  PaymentStatus,
  PlacementTag,
  PublicPaymentOption,
  RoomScheduleLockType,
  RoomScheduleStatus,
  StaffRole,
} from './constants';

export type TimestampLike =
  | { seconds: number; nanoseconds: number; toDate?: () => Date }
  | string
  | number
  | Date
  | null;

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
  targetType: 'booking' | 'hold';
  targetId: string;
  provider: 'paymongo';
  paymongoSessionId: string;
  methodHint: PaymentMethodHint;
  amountCentavos: number;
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
  idempotencyKey?: string;
}

export interface MoveRoomResponse {
  bookingId: string;
  roomId: string;
  categoryId: string;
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
  targetType: 'booking' | 'hold';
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
  targetType: 'booking' | 'hold';
  targetId: string;
}

export interface GetDevPaymentSessionRequest {
  sessionId: string;
  propertyId?: string;
}

export interface GetDevPaymentSessionResponse {
  sessionId: string;
  propertyId: string;
  targetType: 'booking' | 'hold';
  targetId: string;
  amountCentavos: number;
  currency: typeof CURRENCY;
  status: PaymentSessionStatus;
  methodHint: PaymentMethodHint;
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
  paidAtMs: number | null;
  createdAtMs: number | null;
}

export interface GetPublicStayResponse {
  bookingId: string;
  confirmationCode: string;
  propertyId: string;
  propertyName: string;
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
}

export interface CreatePublicBookingCheckoutRequest {
  propertyId?: string;
  categoryId: string;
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
