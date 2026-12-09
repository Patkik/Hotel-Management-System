export const DEFAULT_PROPERTY_ID = 'prop_demo_manila';

export const CURRENCY = 'PHP' as const;

export const MAX_STAY_NIGHTS = 30;

export const STAFF_ROLES = ['owner', 'admin', 'front_desk', 'housekeeping'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export type UserRole = StaffRole | 'guest';

export interface HmsCustomClaims {
  role: StaffRole;
  propertyId: string;
}

export const BOARD_STATUSES = [
  'vacant_ready',
  'occupied',
  'arriving',
  'dirty',
  'out_of_order',
] as const;
export type BoardStatus = (typeof BOARD_STATUSES)[number];

export const PLACEMENT_TAGS = [
  'ground_floor',
  'near_elevator',
  'quiet',
  'street_side',
] as const;
export type PlacementTag = (typeof PLACEMENT_TAGS)[number];

export const HOUSEKEEPING_STATUSES = [
  'dirty',
  'cleaning',
  'ready',
  'out_of_order',
] as const;
export type HousekeepingStatus = (typeof HOUSEKEEPING_STATUSES)[number];

export const BOOKING_STATUSES = [
  'pending_payment',
  'confirmed',
  'checked_in',
  'checked_out',
  'cancelled',
  'no_show',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const BOOKING_EVENTS = [
  'confirm_payment',
  'check_in',
  'check_out',
  'cancel',
  'mark_no_show',
] as const;
export type BookingEvent = (typeof BOOKING_EVENTS)[number];

export const PAYMENT_STATUSES = [
  'unpaid',
  'partially_paid',
  'paid',
  'refunded',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const BOOKING_SOURCES = [
  'front_desk',
  'messenger_hold',
  'viber_hold',
  'web_direct',
  'walk_in',
] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

export const HOLD_CHANNELS = ['messenger', 'viber', 'front_desk'] as const;
export type HoldChannel = (typeof HOLD_CHANNELS)[number];

export const HOLD_STATUSES = ['active', 'converted', 'expired', 'cancelled'] as const;
export type HoldStatus = (typeof HOLD_STATUSES)[number];

export const PAYMENT_METHOD_HINTS = [
  'checkout_session',
  'qrph',
  'gcash',
  'maya',
  'card',
] as const;
export type PaymentMethodHint = (typeof PAYMENT_METHOD_HINTS)[number];

export const PUBLIC_PAYMENT_OPTIONS = ['full', 'deposit_50'] as const;
export type PublicPaymentOption = (typeof PUBLIC_PAYMENT_OPTIONS)[number];

export const PAYMENT_SESSION_STATUSES = [
  'pending',
  'paid',
  'failed',
  'expired',
] as const;
export type PaymentSessionStatus = (typeof PAYMENT_SESSION_STATUSES)[number];

export const FLOOR_ELEMENT_KINDS = [
  'stairs',
  'elevator',
  'hallway',
  'connecting_door',
  'lobby',
] as const;
export type FloorElementKind = (typeof FLOOR_ELEMENT_KINDS)[number];

export const ROOM_SCHEDULE_LOCK_TYPES = ['booking', 'hold', 'out_of_order'] as const;
export type RoomScheduleLockType = (typeof ROOM_SCHEDULE_LOCK_TYPES)[number];

export const ROOM_SCHEDULE_STATUSES = ['confirmed', 'checked_in', 'held', 'blocked'] as const;
export type RoomScheduleStatus = (typeof ROOM_SCHEDULE_STATUSES)[number];

export const CROCKFORD_BASE32_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
