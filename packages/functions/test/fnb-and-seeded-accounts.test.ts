import { beforeEach, describe, expect, it } from 'vitest';
import {
  addDays,
  DEFAULT_PROPERTY_ID,
  EMULATOR_DEMO_PASSWORD,
  SEEDED_DEMO_STAFF_ACCOUNTS,
  type AdvanceFnbOrderStatusRequest,
  type AdvanceFnbOrderStatusResponse,
  type BookingActionRequest,
  type BookingActionResponse,
  type CreateBookingRequest,
  type CreateBookingResponse,
  type CreateFnbOrderRequest,
  type CreateFnbOrderResponse,
  type CreatePublicRoomServiceOrderRequest,
  type CreatePublicRoomServiceOrderResponse,
  type GetDevPaymentSessionRequest,
  type GetDevPaymentSessionResponse,
  type GetFnbAnalyticsRequest,
  type GetFnbAnalyticsResponse,
  type GetPublicStayRequest,
  type GetPublicStayResponse,
  type GetRevenueAnalyticsRequest,
  type GetRevenueAnalyticsResponse,
  type ListCheckedInRoomChargesRequest,
  type ListCheckedInRoomChargesResponse,
  type RedeemBreakfastEntitlementRequest,
  type RedeemBreakfastEntitlementResponse,
  type RequestPublicTrayPickupRequest,
  type RequestPublicTrayPickupResponse,
  type SeedDemoPropertyRequest,
  type SeedDemoPropertyResponse,
  type SimulateWebhookRequest,
  type SimulateWebhookResponse,
  type UpsertFnbMenuItemRequest,
  type UpsertFnbMenuItemResponse,
} from '@hms/domain';
import {
  CallableInvokeError,
  clearEmulatorFirestore,
  ensureAdminApp,
  getEmulatorIdToken,
  invokeCallable,
} from './helpers';
import {
  deliverOutboxItem,
  setNotificationTransport,
} from '../src/notifications/outbox';

const PROP_ID = DEFAULT_PROPERTY_ID;

async function signInWithEmailPassword(email: string, password: string): Promise<{
  localId: string;
  idToken: string;
}> {
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099';
  const res = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  if (!res.ok) {
    throw new Error(`signInWithPassword failed for ${email}: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as { localId: string; idToken: string };
}

describe('Wave A — Seeded Staff Accounts, F&B POS/KDS/Room Service, Breakfast Roster & TRevPAR', () => {
  let adminToken: string;
  let fnbToken: string;
  let frontDeskToken: string;
  let hkToken: string;

  beforeEach(async () => {
    await clearEmulatorFirestore();
    await invokeCallable<SeedDemoPropertyRequest, SeedDemoPropertyResponse>('seedDemoProperty', {
      propertyId: PROP_ID,
    });
    adminToken = await getEmulatorIdToken('staff_admin_fnb_test', {
      role: 'admin',
      propertyId: PROP_ID,
    });
    fnbToken = await getEmulatorIdToken('staff_fnb_test', {
      role: 'fnb',
      propertyId: PROP_ID,
    });
    frontDeskToken = await getEmulatorIdToken('staff_fd_fnb_test', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
    hkToken = await getEmulatorIdToken('staff_hk_fnb_test', {
      role: 'housekeeping',
      propertyId: PROP_ID,
    });
  });

  it('seeds emulator email/password accounts for all 5 staff roles with matching custom claims', async () => {
    const { auth } = ensureAdminApp();

    for (const account of SEEDED_DEMO_STAFF_ACCOUNTS) {
      const signedIn = await signInWithEmailPassword(account.email, EMULATOR_DEMO_PASSWORD);
      expect(signedIn.localId).toBe(account.uid);
      const userRecord = await auth.getUser(account.uid);
      expect(userRecord.customClaims?.role).toBe(account.role);
      expect(userRecord.customClaims?.propertyId).toBe(PROP_ID);
    }
  });

  it('runs Café POS PayMongo order, webhook settlement, KDS progression, and table release', async () => {
    const { db } = ensureAdminApp();

    // 1. Place Café dine-in order settled via PayMongo QR Ph
    const created = await invokeCallable<CreateFnbOrderRequest, CreateFnbOrderResponse>(
      'createFnbOrder',
      {
        propertyId: PROP_ID,
        channel: 'cafe_dine_in',
        tableId: 'tbl_courtyard_1',
        guestName: 'Walk-In Diner',
        settlementMode: 'paymongo',
        methodHint: 'qrph',
        items: [
          { menuItemId: 'menu_tapsilog', quantity: 2 },
          { menuItemId: 'menu_barako', quantity: 1 },
        ],
        idempotencyKey: 'idem-fnb-walkin-1',
      },
      fnbToken,
    );

    expect(created.order.status).toBe('queued');
    expect(created.order.paymentStatus).toBe('unpaid');
    expect(created.order.totalCentavos).toBe(2 * 38_000 + 15_000);
    expect(created.paymentSessionId).toBeTruthy();
    expect(created.checkoutUrl).toContain('/dev/paymongo-simulator/');

    // Table should now be occupied
    const occupiedTable = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('fnbTables')
      .doc('tbl_courtyard_1')
      .get();
    expect(occupiedTable.data()?.status).toBe('occupied');

    // Dev payment simulator metadata should load cleanly for fnb_order
    const devSession = await invokeCallable<
      GetDevPaymentSessionRequest,
      GetDevPaymentSessionResponse
    >('getDevPaymentSession', {
      propertyId: PROP_ID,
      sessionId: created.paymentSessionId!,
    });
    expect(devSession.targetType).toBe('fnb_order');
    expect(devSession.amountCentavos).toBe(created.order.totalCentavos);

    // 2. Simulate PayMongo payment paid webhook
    const wh = await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
      'simulatePaymongoWebhook',
      {
        propertyId: PROP_ID,
        sessionId: created.paymentSessionId!,
        eventType: 'checkout_session.payment.paid',
      },
    );
    expect(wh.status).toBe('paid');
    expect(wh.targetType).toBe('fnb_order');

    const paidOrderSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('fnbOrders')
      .doc(created.order.id)
      .get();
    expect(paidOrderSnap.data()?.paymentStatus).toBe('paid');

    // 3. Advance through KDS: queued -> preparing -> ready -> served
    const prep = await invokeCallable<AdvanceFnbOrderStatusRequest, AdvanceFnbOrderStatusResponse>(
      'advanceFnbOrderStatus',
      { propertyId: PROP_ID, orderId: created.order.id, event: 'start_prep' },
      fnbToken,
    );
    expect(prep.status).toBe('preparing');

    const ready = await invokeCallable<AdvanceFnbOrderStatusRequest, AdvanceFnbOrderStatusResponse>(
      'advanceFnbOrderStatus',
      { propertyId: PROP_ID, orderId: created.order.id, event: 'mark_ready' },
      fnbToken,
    );
    expect(ready.status).toBe('ready');

    const served = await invokeCallable<
      AdvanceFnbOrderStatusRequest,
      AdvanceFnbOrderStatusResponse
    >(
      'advanceFnbOrderStatus',
      { propertyId: PROP_ID, orderId: created.order.id, event: 'mark_served' },
      fnbToken,
    );
    expect(served.status).toBe('served');

    // Table should be released back to available
    const releasedTable = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('fnbTables')
      .doc('tbl_courtyard_1')
      .get();
    expect(releasedTable.data()?.status).toBe('available');
  });

  it('posts Charge-to-Room atomically onto checked_in folio, rejects non-checked-in, and blocks 86d items', async () => {
    const { db } = ensureAdminApp();

    // Checked-in room targets list returns MAB101 (Mateo Mendoza) without leaking email/phone
    const targets = await invokeCallable<
      ListCheckedInRoomChargesRequest,
      ListCheckedInRoomChargesResponse
    >('listCheckedInRoomCharges', { propertyId: PROP_ID }, fnbToken);

    const mab101 = targets.targets.find((t) => t.confirmationCode === 'MAB101');
    expect(mab101).toBeDefined();
    expect(mab101?.roomNumber).toBe('101');
    expect(mab101?.guestLastName).toBe('Mendoza');

    // Charge-to-room on checked-in MAB101 succeeds and updates BookingDoc + transactions
    const charged = await invokeCallable<CreateFnbOrderRequest, CreateFnbOrderResponse>(
      'createFnbOrder',
      {
        propertyId: PROP_ID,
        channel: 'cafe_dine_in',
        bookingId: 'booking_demo_checked_in',
        guestName: 'Mateo Mendoza',
        settlementMode: 'charge_to_room',
        items: [{ menuItemId: 'menu_kare_kare', quantity: 1 }],
        idempotencyKey: 'idem-fnb-room-charge-1',
      },
      fnbToken,
    );
    expect(charged.order.totalCentavos).toBe(65_000);
    expect(charged.order.roomNumber).toBe('101');

    const bookingSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('bookings')
      .doc('booking_demo_checked_in')
      .get();
    expect(bookingSnap.data()?.balanceCentavos).toBe(65_000);
    expect(bookingSnap.data()?.extrasTotalCentavos).toBe(65_000);

    // Rejects Charge-to-Room on confirmed (not checked_in) booking MAB201
    await expect(
      invokeCallable<CreateFnbOrderRequest, CreateFnbOrderResponse>(
        'createFnbOrder',
        {
          propertyId: PROP_ID,
          channel: 'cafe_dine_in',
          bookingId: 'booking_demo_arriving',
          guestName: 'Clara Villanueva',
          settlementMode: 'charge_to_room',
          items: [{ menuItemId: 'menu_barako', quantity: 1 }],
          idempotencyKey: 'idem-fnb-room-charge-bad',
        },
        fnbToken,
      ),
    ).rejects.toThrow(CallableInvokeError);

    // 86 (disable) menu_barako and verify subsequent orders are rejected
    const toggled = await invokeCallable<UpsertFnbMenuItemRequest, UpsertFnbMenuItemResponse>(
      'upsertFnbMenuItem',
      {
        propertyId: PROP_ID,
        itemId: 'menu_barako',
        name: 'Kapeng Barako Press',
        description: 'Batangas heritage press coffee',
        category: 'coffee_bar',
        priceCentavos: 15_000,
        foodCostCentavos: 4_500,
        prepMinutes: 5,
        available: false,
        roomServiceEligible: true,
        allergens: [],
      },
      fnbToken,
    );
    expect(toggled.item.available).toBe(false);

    await expect(
      invokeCallable<CreateFnbOrderRequest, CreateFnbOrderResponse>(
        'createFnbOrder',
        {
          propertyId: PROP_ID,
          channel: 'cafe_takeout',
          guestName: 'Walk-In',
          settlementMode: 'paymongo',
          items: [{ menuItemId: 'menu_barako', quantity: 1 }],
          idempotencyKey: 'idem-fnb-86-rejected',
        },
        fnbToken,
      ),
    ).rejects.toThrow(CallableInvokeError);

    // Housekeeping role is denied F&B order creation
    await expect(
      invokeCallable<CreateFnbOrderRequest, CreateFnbOrderResponse>(
        'createFnbOrder',
        {
          propertyId: PROP_ID,
          channel: 'cafe_takeout',
          guestName: 'Unauthorized',
          settlementMode: 'paymongo',
          items: [{ menuItemId: 'menu_tapsilog', quantity: 1 }],
          idempotencyKey: 'idem-fnb-hk-denied',
        },
        hkToken,
      ),
    ).rejects.toThrow(CallableInvokeError);
  });

  it('allows checked-in guest contactless Room Service via /stay/[token] without leaking roomNumber, plus tray pickup', async () => {
    const { db } = ensureAdminApp();
    const propSnap = await db.collection('properties').doc(PROP_ID).get();
    const businessDate = propSnap.data()?.businessDate as string;

    // Create + check in a fresh booking so we possess the raw stayToken
    const created = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_deluxe',
        roomId: 'room_103',
        checkIn: businessDate,
        checkOut: addDays(businessDate, 1),
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Josefa Llanes',
          email: 'josefa@example.ph',
          phone: '+639171234567',
        },
        source: 'front_desk',
        paidCentavos: 420_000,
        idempotencyKey: 'idem-rs-booking-1',
      },
      frontDeskToken,
    );

    await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'checkInBooking',
      { propertyId: PROP_ID, bookingId: created.bookingId },
      frontDeskToken,
    );

    // Public stay response enables in-room dining for checked_in stay
    const stayBefore = await invokeCallable<GetPublicStayRequest, GetPublicStayResponse>(
      'getPublicStayByToken',
      { propertyId: PROP_ID, stayToken: created.stayToken },
    );
    expect(stayBefore.inRoomDiningEnabled).toBe(true);
    expect((stayBefore.roomServiceMenu ?? []).length).toBeGreaterThan(0);

    // Guest places contactless room service order charged to room
    const rsOrder = await invokeCallable<
      CreatePublicRoomServiceOrderRequest,
      CreatePublicRoomServiceOrderResponse
    >('createPublicRoomServiceOrder', {
      propertyId: PROP_ID,
      stayToken: created.stayToken,
      settlementMode: 'charge_to_room',
      items: [{ menuItemId: 'menu_tapsilog', quantity: 2 }],
      notes: 'Extra garlic rice',
      idempotencyKey: 'idem-rs-order-1',
    });

    // Staff-Only Room Visualization Firewall: guest response MUST NOT contain roomNumber or roomId
    expect('roomNumber' in rsOrder.order).toBe(false);
    expect('roomId' in rsOrder.order).toBe(false);
    expect(rsOrder.order.totalCentavos).toBe(76_000);
    expect(rsOrder.bookingBalanceCentavos).toBe(76_000);

    // Advance order to served, then guest requests tray pickup, then F&B marks tray collected
    await invokeCallable<AdvanceFnbOrderStatusRequest, AdvanceFnbOrderStatusResponse>(
      'advanceFnbOrderStatus',
      { propertyId: PROP_ID, orderId: rsOrder.order.id, event: 'start_prep' },
      fnbToken,
    );
    await invokeCallable<AdvanceFnbOrderStatusRequest, AdvanceFnbOrderStatusResponse>(
      'advanceFnbOrderStatus',
      { propertyId: PROP_ID, orderId: rsOrder.order.id, event: 'mark_ready' },
      fnbToken,
    );
    await invokeCallable<AdvanceFnbOrderStatusRequest, AdvanceFnbOrderStatusResponse>(
      'advanceFnbOrderStatus',
      { propertyId: PROP_ID, orderId: rsOrder.order.id, event: 'mark_served' },
      fnbToken,
    );

    const pickup = await invokeCallable<
      RequestPublicTrayPickupRequest,
      RequestPublicTrayPickupResponse
    >('requestPublicTrayPickup', {
      propertyId: PROP_ID,
      stayToken: created.stayToken,
      orderId: rsOrder.order.id,
    });
    expect(pickup.trayPickupRequested).toBe(true);

    const collected = await invokeCallable<
      AdvanceFnbOrderStatusRequest,
      AdvanceFnbOrderStatusResponse
    >(
      'advanceFnbOrderStatus',
      { propertyId: PROP_ID, orderId: rsOrder.order.id, event: 'mark_tray_collected' },
      fnbToken,
    );
    expect(collected.trayCollected).toBe(true);
  });

  it('enforces breakfast entitlement caps and computes RevPASH, Menu Engineering, and TRevPAR', async () => {
    const { db } = ensureAdminApp();
    const propSnap = await db.collection('properties').doc(PROP_ID).get();
    const businessDate = propSnap.data()?.businessDate as string;

    // MAB101 has 2 adults -> 2 breakfast entitlements
    const redeemed1 = await invokeCallable<
      RedeemBreakfastEntitlementRequest,
      RedeemBreakfastEntitlementResponse
    >(
      'redeemBreakfastEntitlement',
      {
        propertyId: PROP_ID,
        bookingId: 'booking_demo_checked_in',
        paxToRedeem: 2,
        idempotencyKey: 'idem-bf-1',
      },
      fnbToken,
    );
    expect(redeemed1.remainingPax).toBe(0);

    // Double-redemption beyond entitled pax must fail
    await expect(
      invokeCallable<RedeemBreakfastEntitlementRequest, RedeemBreakfastEntitlementResponse>(
        'redeemBreakfastEntitlement',
        {
          propertyId: PROP_ID,
          bookingId: 'booking_demo_checked_in',
          paxToRedeem: 1,
          idempotencyKey: 'idem-bf-2',
        },
        fnbToken,
      ),
    ).rejects.toThrow(CallableInvokeError);

    // Place one F&B order so analytics reflects live sales
    await invokeCallable<CreateFnbOrderRequest, CreateFnbOrderResponse>(
      'createFnbOrder',
      {
        propertyId: PROP_ID,
        channel: 'cafe_dine_in',
        bookingId: 'booking_demo_checked_in',
        guestName: 'Mateo Mendoza',
        settlementMode: 'charge_to_room',
        items: [{ menuItemId: 'menu_tapsilog', quantity: 3 }],
        idempotencyKey: 'idem-fnb-analytics-1',
      },
      fnbToken,
    );

    const fnbAnalytics = await invokeCallable<GetFnbAnalyticsRequest, GetFnbAnalyticsResponse>(
      'getFnbAnalytics',
      {
        propertyId: PROP_ID,
        startDate: businessDate,
        endDate: businessDate,
        operatingHoursPerDay: 12,
      },
      fnbToken,
    );
    expect(fnbAnalytics.totalSeats).toBeGreaterThan(0);
    expect(fnbAnalytics.fnbRevenueCentavos).toBeGreaterThanOrEqual(3 * 38_000);
    expect(fnbAnalytics.revPashCentavos).toBeGreaterThan(0);
    expect(fnbAnalytics.menuEngineering.length).toBeGreaterThan(0);

    const revAnalytics = await invokeCallable<
      GetRevenueAnalyticsRequest,
      GetRevenueAnalyticsResponse
    >(
      'getRevenueAnalytics',
      {
        propertyId: PROP_ID,
        startDate: businessDate,
        endDate: businessDate,
      },
      adminToken,
    );
    expect(revAnalytics.totals.fnbRevenueCentavos).toBeGreaterThanOrEqual(3 * 38_000);
    expect(revAnalytics.totals.trevparCentavos).toBeGreaterThanOrEqual(
      revAnalytics.totals.revparCentavos,
    );
  });

  it('dispatches notification outbox items through pluggable NotificationTransport and wipes ephemeral deliveryPayload', async () => {
    const { db } = ensureAdminApp();
    const sentEvents: string[] = [];

    setNotificationTransport({
      async send(item) {
        sentEvents.push(item.eventType);
        return { transport: 'webhook', providerMessageId: 'msg_test_1' };
      },
    });

    try {
      const outboxRef = db
        .collection('properties')
        .doc(PROP_ID)
        .collection('notificationOutbox')
        .doc('outbox_transport_test_1');

      // Seed initially with status 'sent' then update to 'pending' so any running
      // background onDocumentCreated Functions emulator trigger cannot race this test.
      await outboxRef.set({
        id: 'outbox_transport_test_1',
        propertyId: PROP_ID,
        eventType: 'fnb_order_ready',
        status: 'sent',
        recipientType: 'guest',
        bookingId: 'booking_demo_checked_in',
        holdId: null,
        sessionId: null,
        confirmationCode: 'MAB101',
        deliveryPayload: {
          guestEmail: 'mateo.mendoza@example.ph',
          orderNumber: 'FNB-TEST',
        },
        attemptCount: 0,
        lastError: null,
        sentAt: null,
      });
      await outboxRef.update({ status: 'pending' });

      const outcome = await deliverOutboxItem(PROP_ID, 'outbox_transport_test_1');
      expect(outcome).toBe('sent');
      expect(sentEvents).toEqual(['fnb_order_ready']);

      const after = await outboxRef.get();
      expect(after.data()?.status).toBe('sent');
      expect(after.data()?.deliveryPayload).toBeNull();
    } finally {
      setNotificationTransport(null);
    }
  });
});
