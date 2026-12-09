import { z } from 'zod';
import { CURRENCY, type StaffRole } from './constants';
import type { CancellationPolicy, TimestampLike } from './contracts';
import { assertCentavos, formatPhpFromCentavos } from './money';
import { nightsOf, parseUtcDateKey } from './stay';

// --- Wave D Constants & Types ---

export const USALI_DEPARTMENTS = [
  'rooms',
  'fnb',
  'spa',
  'events',
  'undistributed_admin',
  'undistributed_utilities',
  'undistributed_maintenance',
  'sales_marketing',
] as const;
export type UsaliDepartment = (typeof USALI_DEPARTMENTS)[number];

export const SHIFT_KINDS = ['morning', 'afternoon', 'night_audit'] as const;
export type ShiftKind = (typeof SHIFT_KINDS)[number];

// --- Firestore Document Interfaces ---

export interface StayRestrictionDoc {
  id: string;
  propertyId: string;
  categoryId: string;
  dateKey: string;
  stopSell: boolean;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  minLengthOfStay: number | null;
  maxLengthOfStay: number | null;
  minFareCentavos: number | null;
  updatedByUid?: string;
  updatedAt?: TimestampLike;
}

export interface DepartmentExpenseDoc {
  id: string;
  propertyId: string;
  department: UsaliDepartment;
  businessDate: string;
  description: string;
  amountCentavos: number;
  currency: typeof CURRENCY;
  vendorName?: string | null;
  recordedByUid: string;
  createdAt: TimestampLike;
}

export interface ShiftHandoverDoc {
  id: string;
  propertyId: string;
  businessDate: string;
  shift: ShiftKind;
  authorUid: string;
  authorName: string;
  summary: string;
  pendingIssues: string[];
  vipNotes?: string;
  acknowledgedByUid?: string | null;
  acknowledgedByName?: string | null;
  acknowledgedAt?: TimestampLike;
  createdAt: TimestampLike;
}

export interface EcoUtilityLogDoc {
  id: string;
  propertyId: string;
  dateKey: string;
  electricityKwhTenths: number;
  waterLiters: number;
  foodWasteGrams: number;
  linenReuseRoomsCount: number;
  notes?: string;
  recordedByUid: string;
  createdAt: TimestampLike;
}

// --- Pure Domain Evaluators & Report Builders ---

export interface StayRestrictionEvalResult {
  allowed: boolean;
  reasons: string[];
  effectiveMinLos: number | null;
  effectiveMaxLos: number | null;
  effectiveMinFareCentavos: number | null;
}

export function evaluateStayRestrictions(input: {
  categoryId: string;
  checkIn: string;
  checkOut: string;
  nightlyRateCentavos: number;
  restrictions: readonly StayRestrictionDoc[];
}): StayRestrictionEvalResult {
  const stayNights = nightsOf(input.checkIn, input.checkOut);
  const nightsCount = stayNights.length;
  const byDate = new Map<string, StayRestrictionDoc>();

  for (const r of input.restrictions) {
    if (r.categoryId === input.categoryId) {
      byDate.set(r.dateKey, r);
    }
  }

  const reasons: string[] = [];
  let effectiveMinLos: number | null = null;
  let effectiveMaxLos: number | null = null;
  let effectiveMinFareCentavos: number | null = null;

  const arrivalRule = byDate.get(input.checkIn);
  if (arrivalRule?.closedToArrival) {
    reasons.push(`Closed to arrival (CTA) on ${input.checkIn}`);
  }

  const departureRule = byDate.get(input.checkOut);
  if (departureRule?.closedToDeparture) {
    reasons.push(`Closed to departure (CTD) on ${input.checkOut}`);
  }

  for (const night of stayNights) {
    const rule = byDate.get(night);
    if (!rule) continue;

    if (rule.stopSell) {
      reasons.push(`Stop-sell active on ${night}`);
    }
    if (rule.minLengthOfStay !== null) {
      effectiveMinLos =
        effectiveMinLos === null
          ? rule.minLengthOfStay
          : Math.max(effectiveMinLos, rule.minLengthOfStay);
    }
    if (rule.maxLengthOfStay !== null) {
      effectiveMaxLos =
        effectiveMaxLos === null
          ? rule.maxLengthOfStay
          : Math.min(effectiveMaxLos, rule.maxLengthOfStay);
    }
    if (rule.minFareCentavos !== null) {
      effectiveMinFareCentavos =
        effectiveMinFareCentavos === null
          ? rule.minFareCentavos
          : Math.max(effectiveMinFareCentavos, rule.minFareCentavos);
    }
  }

  if (effectiveMinLos !== null && nightsCount < effectiveMinLos) {
    reasons.push(`Minimum length of stay is ${effectiveMinLos} night(s)`);
  }
  if (effectiveMaxLos !== null && nightsCount > effectiveMaxLos) {
    reasons.push(`Maximum length of stay is ${effectiveMaxLos} night(s)`);
  }
  if (effectiveMinFareCentavos !== null && input.nightlyRateCentavos < effectiveMinFareCentavos) {
    reasons.push(
      `Nightly rate ${formatPhpFromCentavos(input.nightlyRateCentavos)} is below EMSR-b floor fare ${formatPhpFromCentavos(effectiveMinFareCentavos)}`,
    );
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    effectiveMinLos,
    effectiveMaxLos,
    effectiveMinFareCentavos,
  };
}

export interface UsaliDepartmentRow {
  department: string;
  revenueCentavos: number;
  expenseCentavos: number;
  profitCentavos: number;
}

export interface UsaliReportSummary {
  propertyId: string;
  startDate: string;
  endDate: string;
  availableRoomNights: number;
  departments: UsaliDepartmentRow[];
  undistributedExpenses: UsaliDepartmentRow[];
  totalRevenueCentavos: number;
  totalExpenseCentavos: number;
  grossOperatingProfitCentavos: number;
  trevparCentavos: number;
  gopparCentavos: number;
}

export function buildUsaliSummary(input: {
  propertyId: string;
  startDate: string;
  endDate: string;
  availableRoomNights: number;
  revenues: {
    roomsCentavos: number;
    fnbCentavos: number;
    spaCentavos: number;
    eventsCentavos: number;
    otherCentavos: number;
  };
  expenses: ReadonlyArray<{ department: UsaliDepartment; amountCentavos: number }>;
}): UsaliReportSummary {
  const expenseMap = new Map<UsaliDepartment, number>();
  for (const dep of USALI_DEPARTMENTS) {
    expenseMap.set(dep, 0);
  }
  for (const exp of input.expenses) {
    const prev = expenseMap.get(exp.department) ?? 0;
    expenseMap.set(exp.department, assertCentavos(prev + assertCentavos(exp.amountCentavos)));
  }

  const operatingDefs: Array<{ label: string; key: UsaliDepartment | null; revenue: number }> = [
    { label: 'Rooms Department', key: 'rooms', revenue: assertCentavos(input.revenues.roomsCentavos) },
    { label: 'Food & Beverage', key: 'fnb', revenue: assertCentavos(input.revenues.fnbCentavos) },
    { label: 'Spa & Wellness', key: 'spa', revenue: assertCentavos(input.revenues.spaCentavos) },
    { label: 'Events & Banquets', key: 'events', revenue: assertCentavos(input.revenues.eventsCentavos) },
    { label: 'Other Operated / Extras', key: null, revenue: assertCentavos(input.revenues.otherCentavos) },
  ];

  const departments: UsaliDepartmentRow[] = operatingDefs.map((def) => {
    const expense = def.key ? (expenseMap.get(def.key) ?? 0) : 0;
    return {
      department: def.label,
      revenueCentavos: def.revenue,
      expenseCentavos: expense,
      profitCentavos: def.revenue - expense,
    };
  });

  const undistributedDefs: Array<{ label: string; key: UsaliDepartment }> = [
    { label: 'Administrative & General', key: 'undistributed_admin' },
    { label: 'Utilities & Energy', key: 'undistributed_utilities' },
    { label: 'Property Operations & Maintenance', key: 'undistributed_maintenance' },
    { label: 'Sales & Marketing', key: 'sales_marketing' },
  ];

  const undistributedExpenses: UsaliDepartmentRow[] = undistributedDefs.map((def) => {
    const expense = expenseMap.get(def.key) ?? 0;
    return {
      department: def.label,
      revenueCentavos: 0,
      expenseCentavos: expense,
      profitCentavos: -expense,
    };
  });

  const totalRevenueCentavos = departments.reduce((acc, row) => acc + row.revenueCentavos, 0);
  const totalExpenseCentavos =
    departments.reduce((acc, row) => acc + row.expenseCentavos, 0) +
    undistributedExpenses.reduce((acc, row) => acc + row.expenseCentavos, 0);
  const grossOperatingProfitCentavos = totalRevenueCentavos - totalExpenseCentavos;

  const denom = Math.max(0, Math.trunc(input.availableRoomNights));
  const trevparCentavos = denom > 0 ? Math.round(totalRevenueCentavos / denom) : 0;
  const gopparCentavos = denom > 0 ? Math.round(grossOperatingProfitCentavos / denom) : 0;

  return {
    propertyId: input.propertyId,
    startDate: input.startDate,
    endDate: input.endDate,
    availableRoomNights: denom,
    departments,
    undistributedExpenses,
    totalRevenueCentavos,
    totalExpenseCentavos,
    grossOperatingProfitCentavos,
    trevparCentavos,
    gopparCentavos,
  };
}

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function formatSignedPesos(centavos: number): string {
  const negative = centavos < 0;
  const abs = Math.abs(centavos);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

export function buildUsaliReportCsv(summary: UsaliReportSummary): string {
  const rows: string[][] = [
    ['Department', 'Revenue (PHP)', 'Expenses (PHP)', 'Departmental Profit (PHP)'],
  ];

  for (const dep of summary.departments) {
    rows.push([
      dep.department,
      formatSignedPesos(dep.revenueCentavos),
      formatSignedPesos(dep.expenseCentavos),
      formatSignedPesos(dep.profitCentavos),
    ]);
  }
  for (const und of summary.undistributedExpenses) {
    rows.push([
      und.department,
      formatSignedPesos(0),
      formatSignedPesos(und.expenseCentavos),
      formatSignedPesos(und.profitCentavos),
    ]);
  }
  rows.push([
    'Gross Operating Profit (GOP)',
    formatSignedPesos(summary.totalRevenueCentavos),
    formatSignedPesos(summary.totalExpenseCentavos),
    formatSignedPesos(summary.grossOperatingProfitCentavos),
  ]);
  rows.push([
    'TRevPAR / GOPPAR (Per Available Room-Night)',
    formatSignedPesos(summary.trevparCentavos),
    '0.00',
    formatSignedPesos(summary.gopparCentavos),
  ]);

  return rows.map((cols) => cols.map(escapeCsvCell).join(',')).join('\r\n');
}

export interface EmergencyMusterEntry {
  bookingId: string;
  confirmationCode: string;
  roomNumber: string;
  floorNumber: number;
  guestName: string;
  phone: string;
  adults: number;
  children: number;
  checkOut: string;
}

export interface EmergencyMusterManifest {
  totalOccupiedRooms: number;
  totalPersonsOnPremise: number;
  entries: EmergencyMusterEntry[];
}

export function buildEmergencyMusterList(
  entries: readonly EmergencyMusterEntry[],
): EmergencyMusterManifest {
  const sorted = [...entries].sort((a, b) => {
    if (a.floorNumber !== b.floorNumber) {
      return a.floorNumber - b.floorNumber;
    }
    return a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true });
  });
  const totalPersonsOnPremise = sorted.reduce((acc, e) => acc + e.adults + e.children, 0);
  return {
    totalOccupiedRooms: sorted.length,
    totalPersonsOnPremise,
    entries: sorted,
  };
}

export interface DotTourismSummary {
  startDate: string;
  endDate: string;
  availableRoomNights: number;
  roomNightsSold: number;
  occupancyRateBps: number;
  totalGuestArrivals: number;
  domesticArrivals: number;
  foreignArrivals: number;
  averageLengthOfStayHundredths: number;
}

export function buildDotTourismSummary(input: {
  startDate: string;
  endDate: string;
  availableRoomNights: number;
  bookings: ReadonlyArray<{
    nights: number;
    adults: number;
    children: number;
    nationality?: string | null;
  }>;
}): DotTourismSummary {
  let roomNightsSold = 0;
  let totalGuestArrivals = 0;
  let domesticArrivals = 0;
  let foreignArrivals = 0;

  for (const bk of input.bookings) {
    const pax = bk.adults + bk.children;
    roomNightsSold += bk.nights;
    totalGuestArrivals += pax;
    const nat = (bk.nationality ?? 'PH').trim().toUpperCase();
    if (nat === '' || nat === 'PH' || nat === 'PHILIPPINES' || nat === 'FILIPINO') {
      domesticArrivals += pax;
    } else {
      foreignArrivals += pax;
    }
  }

  const occupancyRateBps =
    input.availableRoomNights > 0
      ? Math.round((roomNightsSold * 10_000) / input.availableRoomNights)
      : 0;
  const averageLengthOfStayHundredths =
    input.bookings.length > 0 ? Math.round((roomNightsSold * 100) / input.bookings.length) : 0;

  return {
    startDate: input.startDate,
    endDate: input.endDate,
    availableRoomNights: input.availableRoomNights,
    roomNightsSold,
    occupancyRateBps,
    totalGuestArrivals,
    domesticArrivals,
    foreignArrivals,
    averageLengthOfStayHundredths,
  };
}

// --- Wave D Callable Request / Response DTOs ---

export interface UpdatePropertySettingsRequest {
  propertyId: string;
  name?: string;
  tin?: string;
  address?: string;
  phone?: string;
  email?: string;
  checkInTime?: string;
  checkOutTime?: string;
  nightAuditCutoffTime?: string;
  cancellationPolicy?: CancellationPolicy;
}

export interface UpdatePropertySettingsResponse {
  propertyId: string;
  updatedAtIso: string;
}

export interface StaffDirectoryEntry {
  uid: string;
  email: string;
  displayName: string;
  role: StaffRole;
  propertyId: string;
  disabled: boolean;
}

export interface ListStaffDirectoryRequest {
  propertyId: string;
}

export interface ListStaffDirectoryResponse {
  staff: StaffDirectoryEntry[];
}

export interface UpsertStayRestrictionRequest {
  propertyId: string;
  categoryId: string;
  dateKey: string;
  stopSell: boolean;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  minLengthOfStay?: number | null;
  maxLengthOfStay?: number | null;
  minFareCentavos?: number | null;
}

export interface UpsertStayRestrictionResponse {
  restriction: StayRestrictionDoc;
}

export interface RecordDepartmentExpenseRequest {
  propertyId: string;
  department: UsaliDepartment;
  businessDate: string;
  description: string;
  amountCentavos: number;
  vendorName?: string;
  idempotencyKey: string;
}

export interface RecordDepartmentExpenseResponse {
  expense: DepartmentExpenseDoc;
}

export interface GetUsaliReportRequest {
  propertyId: string;
  startDate: string;
  endDate: string;
}

export interface GetUsaliReportResponse {
  summary: UsaliReportSummary;
  csvContent: string;
}

export interface CreateShiftHandoverRequest {
  propertyId: string;
  shift: ShiftKind;
  summary: string;
  pendingIssues: string[];
  vipNotes?: string;
  idempotencyKey: string;
}

export interface CreateShiftHandoverResponse {
  handover: ShiftHandoverDoc;
}

export interface AcknowledgeShiftHandoverRequest {
  propertyId: string;
  handoverId: string;
}

export interface AcknowledgeShiftHandoverResponse {
  handover: ShiftHandoverDoc;
}

export interface RecordEcoUtilityLogRequest {
  propertyId: string;
  dateKey: string;
  electricityKwhTenths: number;
  waterLiters: number;
  foodWasteGrams: number;
  linenReuseRoomsCount: number;
  notes?: string;
}

export interface RecordEcoUtilityLogResponse {
  log: EcoUtilityLogDoc;
}

export interface GetGovernanceReportsRequest {
  propertyId: string;
  startDate: string;
  endDate: string;
}

export interface GetGovernanceReportsResponse {
  generatedAtIso: string;
  muster: EmergencyMusterManifest;
  dotTourism: DotTourismSummary;
  ecoTotals: {
    electricityKwhTenths: number;
    waterLiters: number;
    foodWasteGrams: number;
    linenReuseRoomsCount: number;
    daysLogged: number;
  };
}

// --- Wave D Zod Schemas ---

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

export const UsaliDepartmentSchema = z.enum(USALI_DEPARTMENTS);
export const ShiftKindSchema = z.enum(SHIFT_KINDS);

export const UpdatePropertySettingsSchema = z.object({
  propertyId: nonEmptyId,
  name: z.string().trim().min(2).max(120).optional(),
  tin: z.string().trim().min(5).max(40).optional(),
  address: z.string().trim().min(5).max(240).optional(),
  phone: z.string().trim().min(5).max(40).optional(),
  email: z.string().trim().email().max(160).optional(),
  checkInTime: time24Schema.optional(),
  checkOutTime: time24Schema.optional(),
  nightAuditCutoffTime: time24Schema.optional(),
  cancellationPolicy: z
    .object({
      freeCancelHoursBeforeCheckIn: z.number().int().min(0).max(720),
      allowGuestSelfCancelAfterCutoff: z.boolean(),
    })
    .optional(),
});

export const ListStaffDirectorySchema = z.object({
  propertyId: nonEmptyId,
});

export const UpsertStayRestrictionSchema = z
  .object({
    propertyId: nonEmptyId,
    categoryId: nonEmptyId,
    dateKey: dateKeySchema,
    stopSell: z.boolean(),
    closedToArrival: z.boolean(),
    closedToDeparture: z.boolean(),
    minLengthOfStay: z.number().int().min(1).max(30).nullable().optional(),
    maxLengthOfStay: z.number().int().min(1).max(30).nullable().optional(),
    minFareCentavos: centavosSchema.nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (
      val.minLengthOfStay != null &&
      val.maxLengthOfStay != null &&
      val.minLengthOfStay > val.maxLengthOfStay
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'minLengthOfStay cannot exceed maxLengthOfStay',
        path: ['maxLengthOfStay'],
      });
    }
  });

export const RecordDepartmentExpenseSchema = z.object({
  propertyId: nonEmptyId,
  department: UsaliDepartmentSchema,
  businessDate: dateKeySchema,
  description: z.string().trim().min(2).max(200),
  amountCentavos: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  vendorName: z.string().trim().max(120).optional(),
  idempotencyKey: nonEmptyId,
});

export const GetUsaliReportSchema = z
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

export const CreateShiftHandoverSchema = z.object({
  propertyId: nonEmptyId,
  shift: ShiftKindSchema,
  summary: z.string().trim().min(4).max(1000),
  pendingIssues: z.array(z.string().trim().min(1).max(240)).max(20),
  vipNotes: z.string().trim().max(500).optional(),
  idempotencyKey: nonEmptyId,
});

export const AcknowledgeShiftHandoverSchema = z.object({
  propertyId: nonEmptyId,
  handoverId: nonEmptyId,
});

export const RecordEcoUtilityLogSchema = z.object({
  propertyId: nonEmptyId,
  dateKey: dateKeySchema,
  electricityKwhTenths: z.number().int().min(0).max(10_000_000),
  waterLiters: z.number().int().min(0).max(100_000_000),
  foodWasteGrams: z.number().int().min(0).max(10_000_000),
  linenReuseRoomsCount: z.number().int().min(0).max(500),
  notes: z.string().trim().max(300).optional(),
});

export const GetGovernanceReportsSchema = z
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
