import { beforeEach, describe, expect, it } from 'vitest';
import {
  addDays,
  DEFAULT_PROPERTY_ID,
  type AdvanceSpaAppointmentStatusRequest,
  type AdvanceSpaAppointmentStatusResponse,
  type AdvanceWorkOrderStatusRequest,
  type AdvanceWorkOrderStatusResponse,
  type AutoBalanceHousekeepingRequest,
  type AutoBalanceHousekeepingResponse,
  type ClaimLostFoundItemRequest,
  type ClaimLostFoundItemResponse,
  type CreateBookingRequest,
  type CreateBookingResponse,
  type CreateEventBookingRequest,
  type CreateEventBookingResponse,
  type CreateLostFoundItemRequest,
  type CreateLostFoundItemResponse,
  type CreatePublicSpaBookingRequest,
  type CreatePublicSpaBookingResponse,
  type CreateSpaAppointmentRequest,
  type CreateSpaAppointmentResponse,
  type CreateWorkOrderRequest,
  type CreateWorkOrderResponse,
  type GetEventYieldAnalyticsRequest,
  type GetEventYieldAnalyticsResponse,
  type GetSpaYieldAnalyticsRequest,
  type GetSpaYieldAnalyticsResponse,
  type InspectHousekeepingRoomRequest,
  type InspectHousekeepingRoomResponse,
  type LogMinibarConsumptionRequest,
  type LogMinibarConsumptionResponse,
  type RecordStockMovementRequest,
  type RecordStockMovementResponse,
  type SeedDemoPropertyRequest,
  type SeedDemoPropertyResponse,
  type SimulateWebhookRequest,
  type SimulateWebhookResponse,
} from '@hms/domain';
import {
  CallableInvokeError,
  clearEmulatorFirestore,
  ensureAdminApp,
  getEmulatorIdToken,
  invokeCallable,
} from './helpers';

const PROP_ID = DEFAULT_PROPERTY_ID;

describe('Wave C — Events/MICE (RevPASM), Spa (RevPATH), Housekeeping QA/Auto-Balance, Work Orders & Stockroom', () => {
  let frontDeskToken: string;
  let hkToken: string;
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

    frontDeskToken = await getEmulatorIdToken('wavec_fd', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
    hkToken = await getEmulatorIdToken('wavec_hk', {
      role: 'housekeeping',
      propertyId: PROP_ID,
    });
  });

  it('books function space with atomic slot lock, rejects overlap, settles via PayMongo, and computes RevPASM', async () => {
    const eventDate = addDays(businessDate, 7);
    const created = await invokeCallable<CreateEventBookingRequest, CreateEventBookingResponse>(
      'createEventBooking',
      {
        propertyId: PROP_ID,
        spaceId: 'space_courtyard',
        eventName: 'Ermita Heritage Gala',
        organizerName: 'Liza Soberano',
        organizerEmail: 'liza@events.ph',
        organizerPhone: '+63 917 999 0000',
        dateKey: eventDate,
        slot: 'evening',
        guestCount: 60,
        beoItems: [
          { label: 'Plated Dinner Service', quantity: 60, unitPriceCentavos: 100_000 },
        ],
        settlementMode: 'paymongo',
        methodHint: 'qrph',
        idempotencyKey: 'wavec_evt_1',
      },
      frontDeskToken,
    );
    expect(created.eventBooking.totalCentavos).toBe(2_500_000 + 6_000_000);
    expect(created.paymentSessionId).toBeTruthy();

    // Overlapping full_day buyout must be rejected by atomic slot lock
    await expect(
      invokeCallable<CreateEventBookingRequest, CreateEventBookingResponse>(
        'createEventBooking',
        {
          propertyId: PROP_ID,
          spaceId: 'space_courtyard',
          eventName: 'Conflicting Buyout',
          organizerName: 'Other Org',
          organizerEmail: 'other@events.ph',
          organizerPhone: '+63 917 111 0000',
          dateKey: eventDate,
          slot: 'full_day',
          guestCount: 40,
          beoItems: [],
          settlementMode: 'invoice',
          idempotencyKey: 'wavec_evt_conflict',
        },
        frontDeskToken,
      ),
    ).rejects.toBeInstanceOf(CallableInvokeError);

    // Settle via PayMongo dev webhook simulator
    const sim = await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
      'simulatePaymongoWebhook',
      {
        propertyId: PROP_ID,
        sessionId: created.paymentSessionId!,
        eventType: 'checkout_session.payment.paid',
      },
    );
    expect(sim.status).toBe('paid');
    expect(sim.targetType).toBe('event_booking');

    const analytics = await invokeCallable<
      GetEventYieldAnalyticsRequest,
      GetEventYieldAnalyticsResponse
    >(
      'getEventYieldAnalytics',
      {
        propertyId: PROP_ID,
        startDate: eventDate,
        endDate: eventDate,
      },
      frontDeskToken,
    );
    expect(analytics.eventCount).toBe(1);
    expect(analytics.totalEventRevenueCentavos).toBe(8_500_000);
    expect(analytics.revPasmCentavos).toBeGreaterThan(0);
  });

  it('enforces dual therapist+room locks for Spa bookings, supports guest portal self-booking, and computes RevPATH', async () => {
    const spaDate = addDays(businessDate, 2);

    const bk = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_standard',
        roomId: null,
        checkIn: addDays(businessDate, 1),
        checkOut: addDays(businessDate, 4),
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Clara Spa Guest',
          email: 'clara.spa@example.ph',
          phone: '+63 917 888 7777',
        },
        source: 'front_desk',
        idempotencyKey: 'wavec_spa_bk_1',
      },
      frontDeskToken,
    );

    const pubSpa = await invokeCallable<
      CreatePublicSpaBookingRequest,
      CreatePublicSpaBookingResponse
    >('createPublicSpaBooking', {
      propertyId: PROP_ID,
      stayToken: bk.stayToken,
      treatmentId: 'spa_hilot',
      dateKey: spaDate,
      startTime: '15:00',
      settlementMode: 'charge_to_room',
      idempotencyKey: 'wavec_pub_spa_1',
    });
    expect(pubSpa.appointment.status).toBe('confirmed');
    expect('roomNumber' in pubSpa.appointment).toBe(false);

    // Booking the same treatment room at the same time must be rejected even with a different therapist
    await expect(
      invokeCallable<CreateSpaAppointmentRequest, CreateSpaAppointmentResponse>(
        'createSpaAppointment',
        {
          propertyId: PROP_ID,
          treatmentId: 'spa_foot_reflex', // also uses spa_room_1
          therapistId: 'ther_dante',
          dateKey: spaDate,
          startTime: '15:00',
          guestName: 'Walk-in Guest',
          settlementMode: 'paymongo',
          idempotencyKey: 'wavec_spa_conflict',
        },
        frontDeskToken,
      ),
    ).rejects.toBeInstanceOf(CallableInvokeError);

    // Advance and complete
    const done = await invokeCallable<
      AdvanceSpaAppointmentStatusRequest,
      AdvanceSpaAppointmentStatusResponse
    >(
      'advanceSpaAppointmentStatus',
      {
        propertyId: PROP_ID,
        appointmentId: pubSpa.appointment.id,
        status: 'completed',
      },
      frontDeskToken,
    );
    expect(done.appointment.status).toBe('completed');

    const spaYield = await invokeCallable<GetSpaYieldAnalyticsRequest, GetSpaYieldAnalyticsResponse>(
      'getSpaYieldAnalytics',
      {
        propertyId: PROP_ID,
        startDate: spaDate,
        endDate: spaDate,
      },
      frontDeskToken,
    );
    expect(spaYield.appointmentCount).toBe(1);
    expect(spaYield.totalSpaRevenueCentavos).toBe(180_000);
    expect(spaYield.revPathCentavos).toBeGreaterThan(0);
  });

  it('runs housekeeping QA inspection (blocking HK self-approval), auto-balance, work orders, lost & found, and minibar stock sync', async () => {
    // Housekeeper cannot self-approve QA
    await expect(
      invokeCallable<InspectHousekeepingRoomRequest, InspectHousekeepingRoomResponse>(
        'inspectHousekeepingRoom',
        {
          propertyId: PROP_ID,
          roomId: 'room_103',
          approved: true,
        },
        hkToken,
      ),
    ).rejects.toBeInstanceOf(CallableInvokeError);

    const qa = await invokeCallable<InspectHousekeepingRoomRequest, InspectHousekeepingRoomResponse>(
      'inspectHousekeepingRoom',
      {
        propertyId: PROP_ID,
        roomId: 'room_103',
        approved: false,
        notes: 'Mirror streaks found',
      },
      frontDeskToken,
    );
    expect(qa.housekeepingStatus).toBe('dirty');

    const balanced = await invokeCallable<
      AutoBalanceHousekeepingRequest,
      AutoBalanceHousekeepingResponse
    >(
      'autoBalanceHousekeeping',
      {
        propertyId: PROP_ID,
        housekeeperUids: ['hk_demo_ana', 'hk_demo_ben'],
      },
      frontDeskToken,
    );
    expect(balanced.assignments).toHaveLength(2);
    expect(
      balanced.assignments.reduce((sum, a) => sum + a.roomIds.length, 0),
    ).toBeGreaterThan(0);

    // Work Order + Lost & Found
    const wo = await invokeCallable<CreateWorkOrderRequest, CreateWorkOrderResponse>(
      'createWorkOrder',
      {
        propertyId: PROP_ID,
        roomId: 'room_104',
        locationLabel: 'Room 104',
        title: 'Shower mixer drip',
        description: 'Minor hot-water valve drip',
        priority: 'medium',
        idempotencyKey: 'wavec_wo_1',
      },
      hkToken,
    );
    const woRes = await invokeCallable<
      AdvanceWorkOrderStatusRequest,
      AdvanceWorkOrderStatusResponse
    >(
      'advanceWorkOrderStatus',
      {
        propertyId: PROP_ID,
        workOrderId: wo.workOrder.id,
        status: 'resolved',
      },
      frontDeskToken,
    );
    expect(woRes.workOrder.status).toBe('resolved');

    const lf = await invokeCallable<CreateLostFoundItemRequest, CreateLostFoundItemResponse>(
      'createLostFoundItem',
      {
        propertyId: PROP_ID,
        roomId: 'room_101',
        foundLocation: 'Room 101 closet',
        description: 'Ray-Ban sunglasses',
        idempotencyKey: 'wavec_lf_1',
      },
      hkToken,
    );
    const claimed = await invokeCallable<ClaimLostFoundItemRequest, ClaimLostFoundItemResponse>(
      'claimLostFoundItem',
      {
        propertyId: PROP_ID,
        itemId: lf.item.id,
        claimedByName: 'Mateo Mendoza',
      },
      frontDeskToken,
    );
    expect(claimed.item.status).toBe('claimed');

    // Stock movement + Minibar atomic deduction & folio billing
    const move = await invokeCallable<RecordStockMovementRequest, RecordStockMovementResponse>(
      'recordStockMovement',
      {
        propertyId: PROP_ID,
        stockItemId: 'stk_barako_beans',
        kind: 'restock',
        quantityDelta: 5,
        reason: 'Weekly Batangas roaster delivery',
        idempotencyKey: 'wavec_stk_mov_1',
      },
      frontDeskToken,
    );
    expect(move.item.currentQty).toBe(13);

    const minibar = await invokeCallable<
      LogMinibarConsumptionRequest,
      LogMinibarConsumptionResponse
    >(
      'logMinibarConsumption',
      {
        propertyId: PROP_ID,
        bookingId: 'booking_demo_checked_in',
        items: [
          { stockItemId: 'stk_minibar_water', quantity: 2 },
          { stockItemId: 'stk_minibar_mango', quantity: 1 },
        ],
        idempotencyKey: 'wavec_minibar_1',
      },
      hkToken,
    );
    expect(minibar.totalChargedCentavos).toBe(2 * 15_000 + 22_000);
    expect(minibar.itemsDeducted).toBe(3);

    const { db } = ensureAdminApp();
    const waterSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('stockItems')
      .doc('stk_minibar_water')
      .get();
    expect(waterSnap.data()?.currentQty).toBe(34);
  });
});
