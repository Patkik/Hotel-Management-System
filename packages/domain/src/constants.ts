export const DEFAULT_PROPERTY_ID = 'prop_demo_manila';

export const CURRENCY = 'PHP' as const;

export const MAX_STAY_NIGHTS = 30;

export const STAFF_ROLES = ['owner', 'admin', 'front_desk', 'housekeeping', 'fnb'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export type UserRole = StaffRole | 'guest';

export interface SeededDemoStaffAccount {
  uid: string;
  email: string;
  displayName: string;
  role: StaffRole;
  propertyId: string;
  department: string;
}

/**
 * Deterministic emulator-only staff login directory seeded by seedDemoProperty.
 * Strictly restricted to Firebase Auth Emulator environments; never used in production.
 */
export const EMULATOR_DEMO_PASSWORD = 'CasaMabini!2026' as const;

export const SEEDED_DEMO_STAFF_ACCOUNTS: readonly SeededDemoStaffAccount[] = [
  {
    uid: 'staff_demo_owner',
    email: 'owner@casamabini.ph',
    displayName: 'Elena Mabini (Owner)',
    role: 'owner',
    propertyId: DEFAULT_PROPERTY_ID,
    department: 'Executive & Ownership',
  },
  {
    uid: 'staff_demo_admin',
    email: 'admin@casamabini.ph',
    displayName: 'Rafael Alvarez (Hotel Manager)',
    role: 'admin',
    propertyId: DEFAULT_PROPERTY_ID,
    department: 'Operations & Admin',
  },
  {
    uid: 'staff_demo_front_desk',
    email: 'frontdesk@casamabini.ph',
    displayName: 'Marisol Cruz (Front Desk)',
    role: 'front_desk',
    propertyId: DEFAULT_PROPERTY_ID,
    department: 'Front Office',
  },
  {
    uid: 'staff_demo_fnb',
    email: 'fnb@casamabini.ph',
    displayName: 'Chef Paolo Navarro (Café & Kitchen)',
    role: 'fnb',
    propertyId: DEFAULT_PROPERTY_ID,
    department: 'Food & Beverage',
  },
  {
    uid: 'hk_demo_ana',
    email: 'ana.hk@casamabini.ph',
    displayName: 'Ana Santos (Housekeeping AM)',
    role: 'housekeeping',
    propertyId: DEFAULT_PROPERTY_ID,
    department: 'Housekeeping',
  },
  {
    uid: 'hk_demo_ben',
    email: 'ben.hk@casamabini.ph',
    displayName: 'Ben Reyes (Housekeeping PM)',
    role: 'housekeeping',
    propertyId: DEFAULT_PROPERTY_ID,
    department: 'Housekeeping',
  },
  {
    uid: 'hk_demo_carla',
    email: 'carla.hk@casamabini.ph',
    displayName: 'Carla Mendoza (Housekeeping Floater)',
    role: 'housekeeping',
    propertyId: DEFAULT_PROPERTY_ID,
    department: 'Housekeeping',
  },
] as const;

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
  'ota_booking_com',
  'ota_agoda',
  'ota_airbnb',
  'ota_expedia',
  'group_block',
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

export const PAYMENT_TARGET_TYPES = [
  'booking',
  'hold',
  'fnb_order',
  'event_booking',
  'spa_appointment',
] as const;
export type PaymentTargetType = (typeof PAYMENT_TARGET_TYPES)[number];

export const PAYMENT_SESSION_STATUSES = [
  'creating',
  'pending',
  'paid',
  'failed',
  'expired',
] as const;
export type PaymentSessionStatus = (typeof PAYMENT_SESSION_STATUSES)[number];

export const TRANSACTION_TYPES = [
  'stay_charge',
  'stay_modification_delta',
  'upgrade_delta',
  'complimentary_upgrade',
  'folio_extra',
  'folio_extra_adjustment',
  'fnb_charge',
  'spa_charge',
  'concierge_charge',
  'minibar_charge',
  'event_charge',
  'group_master_transfer',
  'paymongo_payment',
  'paymongo_refund',
] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export const FOLIO_EXTRA_CATEGORIES = [
  'extra_bed',
  'breakfast',
  'airport_transfer',
  'laundry',
  'minibar',
  'late_checkout',
  'other',
] as const;
export type FolioExtraCategory = (typeof FOLIO_EXTRA_CATEGORIES)[number];

export interface FolioExtraPreset {
  category: FolioExtraCategory;
  label: string;
  defaultUnitPriceCentavos: number;
}

export const FOLIO_EXTRA_PRESETS: readonly FolioExtraPreset[] = [
  { category: 'extra_bed', label: 'Extra Bed (Per Night)', defaultUnitPriceCentavos: 80_000 },
  {
    category: 'breakfast',
    label: 'Filipino / Continental Breakfast',
    defaultUnitPriceCentavos: 35_000,
  },
  { category: 'airport_transfer', label: 'NAIA Airport Transfer', defaultUnitPriceCentavos: 120_000 },
  { category: 'laundry', label: 'Express Laundry Service', defaultUnitPriceCentavos: 25_000 },
  { category: 'minibar', label: 'Minibar Consumption', defaultUnitPriceCentavos: 20_000 },
  { category: 'late_checkout', label: 'Late Check-Out Fee', defaultUnitPriceCentavos: 60_000 },
];

export const PUBLIC_BOOKING_ADDON_CATEGORIES = [
  'breakfast',
  'extra_bed',
  'late_checkout',
] as const;
export type PublicBookingAddonCategory = (typeof PUBLIC_BOOKING_ADDON_CATEGORIES)[number];

export interface PublicBookingAddonSpec {
  category: PublicBookingAddonCategory;
  label: string;
  shortDescription: string;
  unitLabel: string;
  unitPriceCentavos: number;
  maxQuantity: number;
  presetKind: 'guests_x_nights' | 'nights' | 'single';
}

function presetFor(category: PublicBookingAddonCategory): FolioExtraPreset {
  const found = FOLIO_EXTRA_PRESETS.find((preset) => preset.category === category);
  if (!found) {
    throw new RangeError(`Missing preset for pre-bookable add-on category '${category}'`);
  }
  return found;
}

export const PUBLIC_BOOKING_ADDON_CATALOG: readonly PublicBookingAddonSpec[] = [
  {
    category: 'breakfast',
    label: presetFor('breakfast').label,
    shortDescription: 'Daily plated tapsilog or continental breakfast in the Mabini dining room.',
    unitLabel: 'per serving',
    unitPriceCentavos: presetFor('breakfast').defaultUnitPriceCentavos,
    maxQuantity: 30,
    presetKind: 'guests_x_nights',
  },
  {
    category: 'extra_bed',
    label: presetFor('extra_bed').label,
    shortDescription: 'Rollaway mattress with crisp linens prepared ahead of your check-in.',
    unitLabel: 'per night',
    unitPriceCentavos: presetFor('extra_bed').defaultUnitPriceCentavos,
    maxQuantity: 30,
    presetKind: 'nights',
  },
  {
    category: 'late_checkout',
    label: presetFor('late_checkout').label,
    shortDescription: 'Extend check-out until 15:00 when front-desk schedule allows.',
    unitLabel: 'per stay',
    unitPriceCentavos: presetFor('late_checkout').defaultUnitPriceCentavos,
    maxQuantity: 1,
    presetKind: 'single',
  },
];

export const AUDIT_DAY_STATUSES = ['open', 'locked'] as const;
export type AuditDayStatus = (typeof AUDIT_DAY_STATUSES)[number];

export const DEFAULT_NIGHT_AUDIT_CUTOFF_TIME = '18:00' as const;

export const KEY_LOG_ACTIONS = ['issued', 'returned'] as const;
export type KeyLogAction = (typeof KEY_LOG_ACTIONS)[number];

export const TRANSACTION_DIRECTIONS = ['debit', 'credit'] as const;
export type TransactionDirection = (typeof TRANSACTION_DIRECTIONS)[number];

export const MOVE_PRICING_MODES = ['complimentary_upgrade', 'reprice'] as const;
export type MovePricingMode = (typeof MOVE_PRICING_MODES)[number];

export const OUTBOX_STATUSES = ['pending', 'sending', 'sent', 'dead_letter'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

export const OUTBOX_EVENT_TYPES = [
  'booking_confirmed',
  'hold_converted',
  'booking_cancelled',
  'payment_refunded',
  'staff_alert_late_payment',
  'staff_alert_overpayment',
  'fnb_order_placed',
  'fnb_order_ready',
  'concierge_ticket_updated',
  'spa_appointment_confirmed',
  'event_booking_confirmed',
] as const;
export type OutboxEventType = (typeof OUTBOX_EVENT_TYPES)[number];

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

export interface PropertyReceiptHeader {
  propertyName: string;
  tin: string;
  address: string;
  phone: string;
  email?: string;
}

export const DEFAULT_PROPERTY_RECEIPT_HEADER: PropertyReceiptHeader = {
  propertyName: 'Casa Mabini Boutique Hotel',
  tin: '009-482-715-000',
  address: '1420 A. Mabini St., Ermita, Manila 1000',
  phone: '+63 2 8555 0142',
  email: 'concierge@casamabini.ph',
};

// --- Food & Beverage (Café, Bar, Room Service & Kitchen) Constants ---

export const FNB_MENU_CATEGORIES = [
  'breakfast',
  'all_day_dining',
  'coffee_bar',
  'in_room_dining',
  'minibar',
] as const;
export type FnbMenuCategory = (typeof FNB_MENU_CATEGORIES)[number];

export const FNB_ORDER_CHANNELS = [
  'cafe_dine_in',
  'cafe_takeout',
  'room_service',
  'breakfast_entitlement',
] as const;
export type FnbOrderChannel = (typeof FNB_ORDER_CHANNELS)[number];

export const FNB_ORDER_STATUSES = [
  'queued',
  'preparing',
  'ready',
  'served',
  'cancelled',
] as const;
export type FnbOrderStatus = (typeof FNB_ORDER_STATUSES)[number];

export const FNB_ORDER_EVENTS = [
  'start_prep',
  'mark_ready',
  'mark_served',
  'cancel',
  'request_tray_pickup',
  'mark_tray_collected',
] as const;
export type FnbOrderEvent = (typeof FNB_ORDER_EVENTS)[number];

export const FNB_SETTLEMENT_MODES = [
  'charge_to_room',
  'paymongo',
  'included_breakfast',
] as const;
export type FnbSettlementMode = (typeof FNB_SETTLEMENT_MODES)[number];

export const FNB_TABLE_STATUSES = ['available', 'occupied', 'reserved'] as const;
export type FnbTableStatus = (typeof FNB_TABLE_STATUSES)[number];

export const FNB_TABLE_ZONES = ['courtyard', 'cafe_indoor', 'bar'] as const;
export type FnbTableZone = (typeof FNB_TABLE_ZONES)[number];

export const ALLERGEN_TAGS = [
  'gluten',
  'dairy',
  'nuts',
  'shellfish',
  'pork',
  'vegetarian',
  'halal_friendly',
] as const;
export type AllergenTag = (typeof ALLERGEN_TAGS)[number];

export const MEAL_PLAN_CODES = ['RO', 'BB', 'HB', 'FB'] as const;
export type MealPlanCode = (typeof MEAL_PLAN_CODES)[number];
