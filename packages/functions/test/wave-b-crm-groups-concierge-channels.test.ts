import { beforeEach, describe, expect, it } from 'vitest';
import {
  addDays,
  DEFAULT_PROPERTY_ID,
  type AdvanceConciergeTicketRequest,
  type AdvanceConciergeTicketResponse,
  type AnonymizeGuestPiiRequest,
  type AnonymizeGuestPiiResponse,
  type CreateBookingRequest,
  type CreateBookingResponse,
  type CreateConciergeTicketRequest,
  type CreateConciergeTicketResponse,
  type CreateGroupBlockRequest,
  type CreateGroupBlockResponse,
  type CreatePublicBookingCheckoutRequest,
  type CreatePublicBookingCheckoutResponse,
  type CreatePublicConciergeRequestInput,
  type CreatePublicConciergeRequestResponse,
  type ExportGuestDataRequest,
  type ExportGuestDataResponse,
  type GetPublicStayRequest,
  type GetPublicStayResponse,
  type IngestOtaReservationRequest,
  type IngestOtaReservationResponse,
  type PickUpGroupRoomRequest,
  type PickUpGroupRoomResponse,
  type ReleaseGroupBlockRequest,
  type ReleaseGroupBlockResponse,
  type SeedDemoPropertyRequest,
  type SeedDemoPropertyResponse,
  type UpsertChannelConnectionRequest,
  type UpsertChannelConnectionResponse,
  type UpsertGuestProfileRequest,
  type UpsertGuestProfileResponse,
  type UpsertPromoCodeRequest,
  type UpsertPromoCodeResponse,
  type ValidatePublicPromoCodeRequest,
  type ValidatePublicPromoCodeResponse,
} from '@hms/domain';
import {
  clearEmulatorFirestore,
  ensureAdminApp,
  FUNCTIONS_BASE_URL,
  getEmulatorIdToken,
  invokeCallable,
} from './helpers';

const PROP_ID = DEFAULT_PROPERTY_ID;

describe('Wave B — Guest CRM (RA 10173), Group Blocks, e-Concierge, OTA Channels & Promos', () => {
  let adminToken: string;
  let frontDeskToken: string;
  let businessDate: string;

  beforeEach(async () => {
    await clearEmulatorFirestore();
    await invokeCallable<SeedDemoPropertyRequest, SeedDemoPropertyResponse>('seedDemoProperty', {
      propertyId: PROP_ID,
    });
    const { db } = ensureAdminApp();
    const propSnap = await db.collection('properties').doc(PROP_ID).get();
    businessDate = (propSnap.data() as { businessDate: string }).businessDate;

    adminToken = await getEmulatorIdToken('waveb_admin', { role: 'admin', propertyId: PROP_ID });
    frontDeskToken = await getEmulatorIdToken('waveb_fd', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
  });

  it('upserts Guest CRM profile, exports DPA RA 10173 data, and anonymizes PII while preserving ledger', async () => {
    const upsert = await invokeCallable<UpsertGuestProfileRequest, UpsertGuestProfileResponse>(
      'upsertGuestProfile',
      {
        propertyId: PROP_ID,
        fullName: 'Isabel Roxas',
        email: 'isabel.roxas@example.ph',
        phone: '+63 917 800 9900',
        nationality: 'PH',
        vipTier: 'platinum',
        preferences: ['High Floor', 'Hypoallergenic Pillows'],
      },
      frontDeskToken,
    );
    expect(upsert.created).toBe(true);
    expect(upsert.profile.vipTier).toBe('platinum');

    const checkIn = addDays(businessDate, 2);
    const checkOut = addDays(businessDate, 4);
    await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_deluxe',
        roomId: null,
        checkIn,
        checkOut,
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Isabel Roxas',
          email: 'isabel.roxas@example.ph',
          phone: '+63 917 800 9900',
        },
        source: 'front_desk',
        idempotencyKey: 'waveb_crm_bk_1',
      },
      frontDeskToken,
    );

    const exported = await invokeCallable<ExportGuestDataRequest, ExportGuestDataResponse>(
      'exportGuestData',
      {
        propertyId: PROP_ID,
        guestId: upsert.profile.id,
      },
      adminToken,
    );
    expect(exported.dpaNotice).toContain('RA 10173');
    expect(exported.bookings).toHaveLength(1);

    const anon = await invokeCallable<AnonymizeGuestPiiRequest, AnonymizeGuestPiiResponse>(
      'anonymizeGuestPii',
      {
        propertyId: PROP_ID,
        guestId: upsert.profile.id,
        reason: 'Guest RA 10173 erasure request',
        idempotencyKey: 'waveb_anon_1',
      },
      adminToken,
    );
    expect(anon.anonymizedBookingsCount).toBe(1);

    const { db } = ensureAdminApp();
    const gSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('guests')
      .doc(upsert.profile.id)
      .get();
    expect(gSnap.data()?.fullName).toBe('Anonymized Guest');
    expect(gSnap.data()?.phone).toBe('REDACTED');
    expect(gSnap.data()?.anonymized).toBe(true);
  });

  it('creates a Group Block, converts pick-ups atomically, and releases unused holds cleanly', async () => {
    const checkIn = addDays(businessDate, 10);
    const checkOut = addDays(businessDate, 12);
    const cutoffDate = addDays(businessDate, 8);

    const created = await invokeCallable<CreateGroupBlockRequest, CreateGroupBlockResponse>(
      'createGroupBlock',
      {
        propertyId: PROP_ID,
        groupName: 'Ayala Leadership Summit',
        companyName: 'Ayala Corp',
        contactName: 'Ramon Ang',
        contactEmail: 'ramon@corp.ph',
        categoryId: 'cat_deluxe',
        checkIn,
        checkOut,
        cutoffDate,
        allottedRooms: 2,
        negotiatedRateCentavos: 360_000,
        folioRouting: 'master_room_only',
        idempotencyKey: 'waveb_grp_1',
      },
      frontDeskToken,
    );
    expect(created.block.allottedRooms).toBe(2);
    expect(created.block.status).toBe('active');

    const { db } = ensureAdminApp();
    const availAfterCreate = (
      await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('availability')
        .doc(`cat_deluxe_${checkIn}`)
        .get()
    ).data() as { activeHolds: number; sold: number };
    expect(availAfterCreate.activeHolds).toBe(2);

    const picked = await invokeCallable<PickUpGroupRoomRequest, PickUpGroupRoomResponse>(
      'pickUpGroupRoom',
      {
        propertyId: PROP_ID,
        groupBlockId: created.block.id,
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Delegate One',
          email: 'delegate1@corp.ph',
          phone: '+63 917 555 0001',
        },
        idempotencyKey: 'waveb_grp_pickup_1',
      },
      frontDeskToken,
    );
    expect(picked.pickedUpRooms).toBe(1);
    expect(picked.remainingRooms).toBe(1);

    const released = await invokeCallable<ReleaseGroupBlockRequest, ReleaseGroupBlockResponse>(
      'releaseGroupBlock',
      {
        propertyId: PROP_ID,
        groupBlockId: created.block.id,
        reason: 'Cutoff reached',
      },
      frontDeskToken,
    );
    expect(released.releasedRooms).toBe(1);
    expect(released.status).toBe('released');

    const availAfterRelease = (
      await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('availability')
        .doc(`cat_deluxe_${checkIn}`)
        .get()
    ).data() as { activeHolds: number; sold: number };
    expect(availAfterRelease.activeHolds).toBe(0);
    expect(availAfterRelease.sold).toBe(1);
  });

  it('handles staff & guest e-Concierge requests, charges completed transfer to folio, and preserves room firewall', async () => {
    const checkIn = addDays(businessDate, 3);
    const checkOut = addDays(businessDate, 5);
    const bk = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_standard',
        roomId: 'room_102',
        checkIn,
        checkOut,
        adults: 1,
        children: 0,
        guest: {
          fullName: 'Andres Bonifacio',
          email: 'andres@example.ph',
          phone: '+63 917 300 4000',
        },
        source: 'front_desk',
        idempotencyKey: 'waveb_conc_bk_1',
      },
      frontDeskToken,
    );

    const pubReq = await invokeCallable<
      CreatePublicConciergeRequestInput,
      CreatePublicConciergeRequestResponse
    >('createPublicConciergeRequest', {
      propertyId: PROP_ID,
      stayToken: bk.stayToken,
      kind: 'extra_amenity',
      title: 'Two extra feather pillows',
      details: 'Please deliver around 6 PM',
      idempotencyKey: 'waveb_pub_conc_1',
    });
    expect(pubReq.ticket.status).toBe('open');
    expect('roomNumber' in pubReq.ticket).toBe(false);

    const transferTicket = await invokeCallable<
      CreateConciergeTicketRequest,
      CreateConciergeTicketResponse
    >(
      'createConciergeTicket',
      {
        propertyId: PROP_ID,
        kind: 'airport_transfer',
        bookingId: bk.bookingId,
        guestName: 'Andres Bonifacio',
        title: 'NAIA T3 Pickup',
        flightNumber: 'PR 102',
        chargeCentavos: 120_000,
        idempotencyKey: 'waveb_staff_conc_1',
      },
      frontDeskToken,
    );

    const completed = await invokeCallable<
      AdvanceConciergeTicketRequest,
      AdvanceConciergeTicketResponse
    >(
      'advanceConciergeTicket',
      {
        propertyId: PROP_ID,
        ticketId: transferTicket.ticket.id,
        status: 'completed',
        chargeToRoomOnComplete: true,
        idempotencyKey: 'waveb_conc_adv_1',
      },
      frontDeskToken,
    );
    expect(completed.chargedToFolio).toBe(true);

    const publicStay = await invokeCallable<GetPublicStayRequest, GetPublicStayResponse>(
      'getPublicStayByToken',
      {
        propertyId: PROP_ID,
        stayToken: bk.stayToken,
      },
    );
    expect(publicStay.totalCentavos).toBe(bk.totalCentavos + 120_000);
    expect((publicStay.conciergeTickets ?? []).length).toBe(2);
    expect(JSON.stringify(publicStay)).not.toContain('"roomNumber"');
    expect(JSON.stringify(publicStay)).not.toContain('"roomId"');
  });

  it('ingests OTA reservations with net commission tracking, serves PII-free iCal, and applies direct promo codes', async () => {
    await invokeCallable<UpsertChannelConnectionRequest, UpsertChannelConnectionResponse>(
      'upsertChannelConnection',
      {
        propertyId: PROP_ID,
        channel: 'agoda',
        displayName: 'Agoda PH',
        commissionBps: 1800,
        enabled: true,
      },
      adminToken,
    );

    const checkIn = addDays(businessDate, 14);
    const checkOut = addDays(businessDate, 16);
    const ota = await invokeCallable<IngestOtaReservationRequest, IngestOtaReservationResponse>(
      'ingestOtaReservation',
      {
        propertyId: PROP_ID,
        channel: 'agoda',
        externalRef: 'AGD-992817',
        categoryId: 'cat_deluxe',
        checkIn,
        checkOut,
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Kenji Sato',
          email: 'kenji.sato@example.jp',
          phone: '+81 90 1234 5678',
          nationality: 'JP',
        },
        grossTotalCentavos: 1_000_000,
        prepaid: true,
        idempotencyKey: 'waveb_ota_1',
      },
      frontDeskToken,
    );
    expect(ota.otaCommissionBps).toBe(1800);
    expect(ota.commissionCentavos).toBe(180_000);
    expect(ota.netRevenueCentavos).toBe(820_000);

    // Public category iCal feed contains VEVENT range with ZERO guest PII or room numbers
    const icalRes = await fetch(
      `${FUNCTIONS_BASE_URL}/getCategoryIcalFeed?propertyId=${PROP_ID}&categoryId=cat_deluxe`,
    );
    expect(icalRes.status).toBe(200);
    const icsText = await icalRes.text();
    expect(icsText).toContain('BEGIN:VCALENDAR');
    expect(icsText).toContain(`DTSTART;VALUE=DATE:${checkIn.replace(/-/g, '')}`);
    expect(icsText).not.toContain('Kenji Sato');
    expect(icsText).not.toContain('kenji.sato@example.jp');

    // Promo code upsert + public validation + storefront checkout application
    await invokeCallable<UpsertPromoCodeRequest, UpsertPromoCodeResponse>(
      'upsertPromoCode',
      {
        propertyId: PROP_ID,
        code: 'HERITAGE15',
        description: '15% off direct booking',
        discountKind: 'percent_bps',
        discountValue: 1500,
        startDate: addDays(businessDate, -5),
        endDate: addDays(businessDate, 60),
        minNights: 1,
        maxUses: 10,
        active: true,
      },
      adminToken,
    );

    const validated = await invokeCallable<
      ValidatePublicPromoCodeRequest,
      ValidatePublicPromoCodeResponse
    >('validatePublicPromoCode', {
      propertyId: PROP_ID,
      code: 'heritage15',
      categoryId: 'cat_standard',
      checkIn: addDays(businessDate, 5),
      checkOut: addDays(businessDate, 7),
      subtotalCentavos: 560_000,
    });
    expect(validated.valid).toBe(true);
    expect(validated.discountCentavos).toBe(84_000);
    expect(validated.finalTotalCentavos).toBe(476_000);

    const checkout = await invokeCallable<
      CreatePublicBookingCheckoutRequest,
      CreatePublicBookingCheckoutResponse
    >('createPublicBookingCheckout', {
      propertyId: PROP_ID,
      categoryId: 'cat_standard',
      checkIn: addDays(businessDate, 5),
      checkOut: addDays(businessDate, 7),
      adults: 2,
      children: 0,
      guest: {
        fullName: 'Direct Promo Guest',
        email: 'direct.promo@example.ph',
        phone: '+63 917 111 2222',
      },
      promoCode: 'HERITAGE15',
      methodHint: 'qrph',
      paymentOption: 'full',
      idempotencyKey: 'waveb_promo_checkout_1',
    });
    expect(checkout.promoCode).toBe('HERITAGE15');
    expect(checkout.promoDiscountCentavos).toBe(84_000);
    expect(checkout.totalCentavos).toBe(476_000);
  });
});
