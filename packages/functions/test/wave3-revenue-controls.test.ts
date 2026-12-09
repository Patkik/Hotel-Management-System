import { beforeEach, describe, expect, it } from 'vitest';
import type {
  CancelPublicStayRequest,
  CancelPublicStayResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  CreatePublicBookingCheckoutRequest,
  CreatePublicBookingCheckoutResponse,
  DeleteRateCalendarRuleRequest,
  DeleteRateCalendarRuleResponse,
  DeleteRatePlanRequest,
  DeleteRatePlanResponse,
  EvaluateRevenueControlsRequest,
  EvaluateRevenueControlsResponse,
  GetPublicStayRequest,
  GetPublicStayResponse,
  GetRevenueAnalyticsRequest,
  GetRevenueAnalyticsResponse,
  UpsertRateCalendarRuleRequest,
  UpsertRateCalendarRuleResponse,
  UpsertRatePlanRequest,
  UpsertRatePlanResponse,
} from '@hms/domain';
import {
  clearEmulatorFirestore,
  ensureAdminApp,
  getEmulatorIdToken,
  invokeCallable,
  seedMinimalProperty,
} from './helpers';

const PROP_ID = 'prop_test_wave3';
const BUSINESS_DATE = '2026-12-08';

describe('Wave 3: Revenue Controls, Rate Plans, Fenced Storefront & OR Analytics', () => {
  let frontDeskToken: string;
  let adminToken: string;

  beforeEach(async () => {
    await clearEmulatorFirestore();
    await seedMinimalProperty(PROP_ID, BUSINESS_DATE);
    frontDeskToken = await getEmulatorIdToken('staff_fd_w3', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
    adminToken = await getEmulatorIdToken('staff_admin_w3', {
      role: 'admin',
      propertyId: PROP_ID,
    });
  });

  it(
    'manages seasonal rate calendars and fenced rate plans while enforcing storefront LOS/advance fences and refundability',
    { timeout: 60_000 },
    async () => {
      // 1. front_desk cannot mutate rate calendars or rate plans
      await expect(
        invokeCallable<UpsertRateCalendarRuleRequest, UpsertRateCalendarRuleResponse>(
          'upsertRateCalendarRule',
          {
            propertyId: PROP_ID,
            categoryId: 'cat_std',
            name: 'Unauthorized Override',
            startDate: '2026-12-16',
            endDate: '2026-12-17',
            rateCentavos: 350000,
            priority: 20,
            idempotencyKey: 'w3-unauth-rc',
          },
          frontDeskToken,
        ),
      ).rejects.toMatchObject({ status: 'PERMISSION_DENIED' });

      // 2. admin upserts seasonal override rule -> materializes availability immediately
      const upRule = await invokeCallable<
        UpsertRateCalendarRuleRequest,
        UpsertRateCalendarRuleResponse
      >(
        'upsertRateCalendarRule',
        {
          propertyId: PROP_ID,
          ruleId: 'rc_festive_std',
          categoryId: 'cat_std',
          name: 'Festive Surge',
          startDate: '2026-12-16',
          endDate: '2026-12-17',
          rateCentavos: 350000,
          priority: 25,
          idempotencyKey: 'w3-upsert-rc-1',
        },
        adminToken,
      );
      expect(upRule.ruleId).toBe('rc_festive_std');
      expect(upRule.materializedDocs).toBeGreaterThanOrEqual(2);

      // Idempotent replay
      const upRuleReplay = await invokeCallable<
        UpsertRateCalendarRuleRequest,
        UpsertRateCalendarRuleResponse
      >(
        'upsertRateCalendarRule',
        {
          propertyId: PROP_ID,
          ruleId: 'rc_festive_std',
          categoryId: 'cat_std',
          name: 'Festive Surge',
          startDate: '2026-12-16',
          endDate: '2026-12-17',
          rateCentavos: 350000,
          priority: 25,
          idempotencyKey: 'w3-upsert-rc-1',
        },
        adminToken,
      );
      expect(upRuleReplay).toEqual(upRule);

      const { db } = ensureAdminApp();
      const avail16 = await db.doc(`properties/${PROP_ID}/availability/cat_std_2026-12-16`).get();
      expect(avail16.data()?.rateCentavos).toBe(350000);

      // Delete rule -> availability restores base rate (250000)
      const delRule = await invokeCallable<
        DeleteRateCalendarRuleRequest,
        DeleteRateCalendarRuleResponse
      >(
        'deleteRateCalendarRule',
        {
          propertyId: PROP_ID,
          ruleId: 'rc_festive_std',
          idempotencyKey: 'w3-del-rc-1',
        },
        adminToken,
      );
      expect(delRule.deleted).toBe(true);
      const avail16Restored = await db
        .doc(`properties/${PROP_ID}/availability/cat_std_2026-12-16`)
        .get();
      expect(avail16Restored.data()?.rateCentavos).toBe(250000);

      // 3. Rate plans: front_desk denied, admin creates Flexible + Early Bird Non-Refundable
      await expect(
        invokeCallable<UpsertRatePlanRequest, UpsertRatePlanResponse>(
          'upsertRatePlan',
          {
            propertyId: PROP_ID,
            categoryId: 'cat_std',
            name: 'Unauthorized Plan',
            code: 'NOAUTH',
            refundable: true,
            freeCancelHoursBeforeCheckIn: 24,
            minAdvanceDays: 0,
            minLengthOfStay: 1,
            rateAdjustmentBps: 10000,
            active: true,
            sortOrder: 1,
            idempotencyKey: 'w3-unauth-plan',
          },
          frontDeskToken,
        ),
      ).rejects.toMatchObject({ status: 'PERMISSION_DENIED' });

      const earlyPlan = await invokeCallable<UpsertRatePlanRequest, UpsertRatePlanResponse>(
        'upsertRatePlan',
        {
          propertyId: PROP_ID,
          planId: 'plan_std_early',
          categoryId: 'cat_std',
          name: 'Early Bird Non-Refundable (10% Off)',
          code: 'EARLY10',
          refundable: false,
          freeCancelHoursBeforeCheckIn: 0,
          minAdvanceDays: 7,
          minLengthOfStay: 2,
          rateAdjustmentBps: 9000,
          active: true,
          sortOrder: 2,
          idempotencyKey: 'w3-plan-early',
        },
        adminToken,
      );
      expect(earlyPlan.planId).toBe('plan_std_early');

      // Insufficient minAdvanceDays (businessDate 2026-12-08, checkIn 2026-12-10 -> 2 < 7)
      await expect(
        invokeCallable<CreatePublicBookingCheckoutRequest, CreatePublicBookingCheckoutResponse>(
          'createPublicBookingCheckout',
          {
            propertyId: PROP_ID,
            categoryId: 'cat_std',
            ratePlanId: 'plan_std_early',
            checkIn: '2026-12-10',
            checkOut: '2026-12-12',
            adults: 2,
            children: 0,
            guest: {
              fullName: 'Early Reject',
              email: 'early@example.ph',
              phone: '+639171001001',
            },
            methodHint: 'qrph',
            paymentOption: 'full',
            idempotencyKey: 'w3-pub-early-fail-adv',
          },
        ),
      ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

      // Insufficient minLengthOfStay (2026-12-16 -> 2026-12-17 = 1 night < 2)
      await expect(
        invokeCallable<CreatePublicBookingCheckoutRequest, CreatePublicBookingCheckoutResponse>(
          'createPublicBookingCheckout',
          {
            propertyId: PROP_ID,
            categoryId: 'cat_std',
            ratePlanId: 'plan_std_early',
            checkIn: '2026-12-16',
            checkOut: '2026-12-17',
            adults: 2,
            children: 0,
            guest: {
              fullName: 'Short Stay Reject',
              email: 'short@example.ph',
              phone: '+639171001002',
            },
            methodHint: 'qrph',
            paymentOption: 'full',
            idempotencyKey: 'w3-pub-early-fail-los',
          },
        ),
      ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

      // Eligible Early Bird stay: 2026-12-15 (320,000 * 0.9 = 288,000) + 2026-12-16 (250,000 * 0.9 = 225,000) = 513,000
      const eligibleCheckout = await invokeCallable<
        CreatePublicBookingCheckoutRequest,
        CreatePublicBookingCheckoutResponse
      >('createPublicBookingCheckout', {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        ratePlanId: 'plan_std_early',
        checkIn: '2026-12-15',
        checkOut: '2026-12-17',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Early Eligible',
          email: 'eligible@example.ph',
          phone: '+639171001003',
        },
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'w3-pub-early-ok',
      });
      expect(eligibleCheckout.totalCentavos).toBe(513000);

      const stayEarly = await invokeCallable<GetPublicStayRequest, GetPublicStayResponse>(
        'getPublicStayByToken',
        { propertyId: PROP_ID, stayToken: eligibleCheckout.stayToken },
      );
      expect(stayEarly.canCancel).toBe(false);

      await expect(
        invokeCallable<CancelPublicStayRequest, CancelPublicStayResponse>(
          'cancelPublicStayByToken',
          {
            propertyId: PROP_ID,
            stayToken: eligibleCheckout.stayToken,
            idempotencyKey: 'w3-cancel-nonref',
          },
        ),
      ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

      // Cleanup plan delete check
      const delPlan = await invokeCallable<DeleteRatePlanRequest, DeleteRatePlanResponse>(
        'deleteRatePlan',
        {
          propertyId: PROP_ID,
          planId: 'plan_std_early',
          idempotencyKey: 'w3-del-plan-1',
        },
        adminToken,
      );
      expect(delPlan.deleted).toBe(true);
    },
  );

  it(
    'evaluates deterministic OR controls (opt-in overbooking default 0) and computes integer KPI revenue analytics',
    { timeout: 60_000 },
    async () => {
      // 1. Default optInOverbooking=false preserves zero buffer
      const defaultOr = await invokeCallable<
        EvaluateRevenueControlsRequest,
        EvaluateRevenueControlsResponse
      >(
        'evaluateRevenueControls',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          capacity: 6,
          classes: [
            { id: 'flex', name: 'Flexible BAR', fareCentavos: 280000, meanDemand: 3, sdDemand: 1 },
            { id: 'early', name: 'Early Bird', fareCentavos: 252000, meanDemand: 3, sdDemand: 1 },
          ],
          nightlyThresholdsCentavos: [220000, 220000],
          stayTotalCentavos: 560000,
          minLengthOfStay: 2,
          optInOverbooking: false,
          showProbability: 0.85,
          maxDeniedRisk: 0.1,
          walkCostCentavos: 500000,
          unsoldCostCentavos: 280000,
          upgradeCapacity: 2,
          upgradeCostCentavos: 120000,
        },
        frontDeskToken,
      );
      expect(defaultOr.protectionLevels).toHaveLength(1);
      expect(defaultOr.bookingLimits).toHaveLength(2);
      expect(defaultOr.multiNightBidPrice?.accepted).toBe(true);
      expect(defaultOr.multiNightBidPrice?.marginCentavos).toBe(120000);
      expect(defaultOr.subramanianOverbookingLimit).toBe(6);
      expect(defaultOr.phumchusriOverbookingLimit).toBe(6);
      expect(defaultOr.recommendedBuffer).toBe(0);

      // 2. Opt-in overbooking computes Subramanian / Phumchusri deterministic limits
      const optInOr = await invokeCallable<
        EvaluateRevenueControlsRequest,
        EvaluateRevenueControlsResponse
      >(
        'evaluateRevenueControls',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          capacity: 12,
          classes: [
            { id: 'flex', name: 'Flexible BAR', fareCentavos: 280000, meanDemand: 5, sdDemand: 1.5 },
            { id: 'early', name: 'Early Bird', fareCentavos: 252000, meanDemand: 6, sdDemand: 2 },
          ],
          optInOverbooking: true,
          showProbability: 0.85,
          maxDeniedRisk: 0.05,
          walkCostCentavos: 450000,
          unsoldCostCentavos: 280000,
          upgradeCapacity: 3,
          upgradeCostCentavos: 100000,
        },
        adminToken,
      );
      expect(optInOr.phumchusriOverbookingLimit).toBeGreaterThanOrEqual(12);
      expect(optInOr.subramanianOverbookingLimit).toBeGreaterThanOrEqual(12);
      expect(optInOr.recommendedBuffer).toBe(optInOr.phumchusriOverbookingLimit - 12);

      // 3. Revenue Analytics from live bookings & materialized availability
      await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
        'createBooking',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          roomId: 'room_101',
          checkIn: '2026-12-08',
          checkOut: '2026-12-10',
          adults: 2,
          children: 0,
          guest: {
            fullName: 'Analytics Guest',
            email: 'analytics@example.ph',
            phone: '+639179001122',
          },
          source: 'front_desk',
          idempotencyKey: 'w3-analytics-bk',
        },
        frontDeskToken,
      );

      const analytics = await invokeCallable<
        GetRevenueAnalyticsRequest,
        GetRevenueAnalyticsResponse
      >(
        'getRevenueAnalytics',
        {
          propertyId: PROP_ID,
          startDate: '2026-12-08',
          endDate: '2026-12-09',
        },
        frontDeskToken,
      );
      const stdRow = analytics.rows.find((r) => r.categoryId === 'cat_std');
      expect(stdRow).toBeDefined();
      expect(stdRow!.physicalRoomNights).toBe(4);
      expect(stdRow!.soldNights).toBe(2);
      expect(stdRow!.occupancyBps).toBe(5000);
      expect(stdRow!.revenueCentavos).toBe(500000);
      expect(stdRow!.adrCentavos).toBe(250000);
      expect(stdRow!.revparCentavos).toBe(125000);
      expect(analytics.totals.soldNights).toBe(2);
      expect(analytics.totals.revenueCentavos).toBe(500000);
    },
  );
});
