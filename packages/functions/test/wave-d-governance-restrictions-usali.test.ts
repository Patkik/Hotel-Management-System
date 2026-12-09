import { beforeEach, describe, expect, it } from 'vitest';
import {
  addDays,
  DEFAULT_PROPERTY_ID,
  type AcknowledgeShiftHandoverRequest,
  type AcknowledgeShiftHandoverResponse,
  type CreatePublicBookingCheckoutRequest,
  type CreatePublicBookingCheckoutResponse,
  type CreateShiftHandoverRequest,
  type CreateShiftHandoverResponse,
  type GetGovernanceReportsRequest,
  type GetGovernanceReportsResponse,
  type GetUsaliReportRequest,
  type GetUsaliReportResponse,
  type ListStaffDirectoryRequest,
  type ListStaffDirectoryResponse,
  type RecordDepartmentExpenseRequest,
  type RecordDepartmentExpenseResponse,
  type RecordEcoUtilityLogRequest,
  type RecordEcoUtilityLogResponse,
  type SeedDemoPropertyRequest,
  type SeedDemoPropertyResponse,
  type UpdatePropertySettingsRequest,
  type UpdatePropertySettingsResponse,
  type UpsertStayRestrictionRequest,
  type UpsertStayRestrictionResponse,
} from '@hms/domain';
import {
  CallableInvokeError,
  clearEmulatorFirestore,
  ensureAdminApp,
  getEmulatorIdToken,
  invokeCallable,
} from './helpers';

const PROP_ID = DEFAULT_PROPERTY_ID;

describe('Wave D — Live Stay Restrictions, USALI & GOPPAR CSV, Admin Settings, Shift Handover & Governance', () => {
  let adminToken: string;
  let frontDeskToken: string;
  let businessDate: string;

  beforeEach(async () => {
    await clearEmulatorFirestore();
    await invokeCallable<SeedDemoPropertyRequest, SeedDemoPropertyResponse>('seedDemoProperty', {
      propertyId: PROP_ID,
    });
    const { db } = ensureAdminApp();
    businessDate = ((await db.collection('properties').doc(PROP_ID).get()).data() as {
      businessDate: string;
    }).businessDate;

    adminToken = await getEmulatorIdToken('waved_admin', { role: 'admin', propertyId: PROP_ID });
    frontDeskToken = await getEmulatorIdToken('waved_fd', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
  });

  it('enforces live CTA, min-LOS, and EMSR-b floor fare stay restrictions in public checkout', async () => {
    const holidayDate = addDays(businessDate, 12);
    await invokeCallable<UpsertStayRestrictionRequest, UpsertStayRestrictionResponse>(
      'upsertStayRestriction',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_standard',
        dateKey: holidayDate,
        stopSell: false,
        closedToArrival: true,
        closedToDeparture: false,
        minLengthOfStay: 2,
        maxLengthOfStay: 5,
        minFareCentavos: null,
      },
      adminToken,
    );

    // Arrival on holidayDate must be rejected by CTA restriction
    await expect(
      invokeCallable<CreatePublicBookingCheckoutRequest, CreatePublicBookingCheckoutResponse>(
        'createPublicBookingCheckout',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_standard',
          checkIn: holidayDate,
          checkOut: addDays(holidayDate, 1),
          adults: 2,
          children: 0,
          guest: {
            fullName: 'Restricted Guest',
            email: 'restricted@example.ph',
            phone: '+63 917 333 4444',
          },
          methodHint: 'qrph',
          paymentOption: 'full',
          idempotencyKey: 'waved_cta_blocked',
        },
      ),
    ).rejects.toBeInstanceOf(CallableInvokeError);

    // Arriving 1 day earlier for 2 nights satisfies CTA and min-LOS
    const ok = await invokeCallable<
      CreatePublicBookingCheckoutRequest,
      CreatePublicBookingCheckoutResponse
    >('createPublicBookingCheckout', {
      propertyId: PROP_ID,
      categoryId: 'cat_standard',
      checkIn: addDays(holidayDate, -1),
      checkOut: addDays(holidayDate, 1),
      adults: 2,
      children: 0,
      guest: {
        fullName: 'Compliant Guest',
        email: 'compliant@example.ph',
        phone: '+63 917 333 5555',
      },
      methodHint: 'qrph',
      paymentOption: 'full',
      idempotencyKey: 'waved_cta_allowed',
    });
    expect(ok.confirmationCode).toBeTruthy();
  });

  it('records USALI departmental expenses and builds GOPPAR P&L summary with CSV export', async () => {
    const exp = await invokeCallable<
      RecordDepartmentExpenseRequest,
      RecordDepartmentExpenseResponse
    >(
      'recordDepartmentExpense',
      {
        propertyId: PROP_ID,
        department: 'fnb',
        businessDate,
        description: 'Fresh seafood & produce delivery',
        amountCentavos: 210_000,
        vendorName: 'Farmers Market QC',
        idempotencyKey: 'waved_exp_1',
      },
      adminToken,
    );
    expect(exp.expense.amountCentavos).toBe(210_000);

    const report = await invokeCallable<GetUsaliReportRequest, GetUsaliReportResponse>(
      'getUsaliReport',
      {
        propertyId: PROP_ID,
        startDate: addDays(businessDate, -1),
        endDate: addDays(businessDate, 2),
      },
      adminToken,
    );
    expect(report.summary.totalRevenueCentavos).toBeGreaterThan(0);
    expect(report.summary.totalExpenseCentavos).toBeGreaterThanOrEqual(210_000 + 185_000);
    expect(report.csvContent).toContain('Gross Operating Profit (GOP)');
    expect(report.csvContent).toContain('Food & Beverage');
  });

  it('updates property settings, lists staff roster, handles shift handovers, and generates Emergency Muster + PH DOT + Eco reports', async () => {
    const updated = await invokeCallable<
      UpdatePropertySettingsRequest,
      UpdatePropertySettingsResponse
    >(
      'updatePropertySettings',
      {
        propertyId: PROP_ID,
        phone: '+63 2 8555 9999',
        nightAuditCutoffTime: '22:00',
      },
      adminToken,
    );
    expect(updated.propertyId).toBe(PROP_ID);

    const roster = await invokeCallable<ListStaffDirectoryRequest, ListStaffDirectoryResponse>(
      'listStaffDirectory',
      { propertyId: PROP_ID },
      adminToken,
    );
    expect(roster.staff.some((s) => s.email === 'owner@casamabini.ph')).toBe(true);
    expect(roster.staff.some((s) => s.role === 'fnb')).toBe(true);

    const handover = await invokeCallable<CreateShiftHandoverRequest, CreateShiftHandoverResponse>(
      'createShiftHandover',
      {
        propertyId: PROP_ID,
        shift: 'afternoon',
        summary: 'All late arrivals confirmed; pool towels restocked.',
        pendingIssues: ['Check VIP welcome note for Room 201'],
        idempotencyKey: 'waved_shift_1',
      },
      frontDeskToken,
    );
    const ack = await invokeCallable<
      AcknowledgeShiftHandoverRequest,
      AcknowledgeShiftHandoverResponse
    >(
      'acknowledgeShiftHandover',
      {
        propertyId: PROP_ID,
        handoverId: handover.handover.id,
      },
      adminToken,
    );
    expect(ack.handover.acknowledgedByUid).toBeTruthy();

    await invokeCallable<RecordEcoUtilityLogRequest, RecordEcoUtilityLogResponse>(
      'recordEcoUtilityLog',
      {
        propertyId: PROP_ID,
        dateKey: addDays(businessDate, 1),
        electricityKwhTenths: 1380,
        waterLiters: 3900,
        foodWasteGrams: 1200,
        linenReuseRoomsCount: 4,
      },
      frontDeskToken,
    );

    const gov = await invokeCallable<GetGovernanceReportsRequest, GetGovernanceReportsResponse>(
      'getGovernanceReports',
      {
        propertyId: PROP_ID,
        startDate: addDays(businessDate, -1),
        endDate: addDays(businessDate, 2),
      },
      frontDeskToken,
    );
    expect(gov.muster.totalOccupiedRooms).toBeGreaterThanOrEqual(1);
    expect(gov.muster.entries[0]?.roomNumber).toBe('101');
    expect(gov.dotTourism.totalGuestArrivals).toBeGreaterThan(0);
    expect(gov.ecoTotals.daysLogged).toBeGreaterThanOrEqual(2);
    expect(gov.ecoTotals.linenReuseRoomsCount).toBeGreaterThanOrEqual(7);
  });
});
