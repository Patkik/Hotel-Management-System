import { describe, expect, it } from 'vitest';
import {
  AUDIT_DAY_STATUSES,
  DEFAULT_NIGHT_AUDIT_CUTOFF_TIME,
  DEFAULT_PROPERTY_ID,
  FOLIO_EXTRA_CATEGORIES,
  FOLIO_EXTRA_PRESETS,
  KEY_LOG_ACTIONS,
  MOVE_PRICING_MODES,
  OUTBOX_EVENT_TYPES,
  OUTBOX_STATUSES,
  PAYMENT_SESSION_STATUSES,
  TRANSACTION_DIRECTIONS,
  TRANSACTION_TYPES,
} from './constants';
import {
  AddFolioExtraSchema,
  AdjustFolioExtraSchema,
  AssignHousekeeperRoomsSchema,
  CancelPublicStaySchema,
  ClearRoomMaintenanceBlockSchema,
  CloseNightAuditSchema,
  CreateBookingSchema,
  CreateHoldSchema,
  CreatePublicBookingCheckoutSchema,
  DeleteRateCalendarRuleSchema,
  DeleteRatePlanSchema,
  DeleteRoomCategorySchema,
  EvaluateRevenueControlsSchema,
  ExpirePendingBookingsNowSchema,
  ExtendStaySchema,
  GetNightAuditPreviewSchema,
  GetRevenueAnalyticsSchema,
  ModifyBookingDatesSchema,
  MoveRoomSchema,
  RecordPhysicalKeyEventSchema,
  RefundBookingPaymentSchema,
  RollInventoryNowSchema,
  SaveFloorPlanSchema,
  SetRoomMaintenanceBlockSchema,
  SimulateWebhookInputSchema,
  UpsertRateCalendarRuleSchema,
  UpsertRatePlanSchema,
  UpsertRoomCategorySchema,
} from './schemas';

describe('Zod schemas & DTO contracts', () => {
  it('validates CreateBookingSchema with integer centavos and valid stay window', () => {
    const parsed = CreateBookingSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      categoryId: 'deluxe',
      roomId: null,
      checkIn: '2026-12-10',
      checkOut: '2026-12-12',
      adults: 2,
      children: 0,
      guest: {
        fullName: 'Maria Santos',
        email: 'maria@example.com',
        phone: '+639171234567',
      },
      source: 'front_desk',
      idempotencyKey: 'idem_123456',
    });
    expect(parsed.propertyId).toBe('prop_demo_manila');

    expect(() =>
      CreateBookingSchema.parse({
        propertyId: DEFAULT_PROPERTY_ID,
        categoryId: 'deluxe',
        roomId: null,
        checkIn: '2026-12-12',
        checkOut: '2026-12-10',
        adults: 2,
        children: 0,
        guest: { fullName: 'Maria Santos', email: 'maria@example.com', phone: '09171234567' },
        source: 'front_desk',
        idempotencyKey: 'idem_123456',
      }),
    ).toThrow();
  });

  it('validates CreateHoldSchema and SimulateWebhookInputSchema', () => {
    const hold = CreateHoldSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      categoryId: 'standard',
      roomId: null,
      checkIn: '2026-12-10',
      checkOut: '2026-12-11',
      channel: 'messenger',
      guestName: 'Carlo Reyes',
      guestContact: '@carlo',
      idempotencyKey: 'hold_1',
    });
    expect(hold.channel).toBe('messenger');

    const sim = SimulateWebhookInputSchema.parse({
      sessionId: 'sess_1',
      eventType: 'checkout_session.payment.paid',
    });
    expect(sim.eventType).toBe('checkout_session.payment.paid');
  });

  it('validates SaveFloorPlanSchema with placement tags and structural elements', () => {
    const fp = SaveFloorPlanSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      floorId: 'floor_1',
      floorNumber: 1,
      name: 'Ground Floor',
      gridWidth: 800,
      gridHeight: 600,
      gridSize: 20,
      rooms: [
        {
          roomId: 'room_101',
          roomNumber: '101',
          categoryId: 'standard',
          x: 40,
          y: 40,
          width: 120,
          height: 100,
          placementTags: ['ground_floor', 'quiet'],
        },
      ],
      elements: [
        {
          id: 'elev_1',
          kind: 'elevator',
          label: 'Lift',
          x: 200,
          y: 40,
          width: 60,
          height: 60,
        },
      ],
    });
    expect(fp.rooms).toHaveLength(1);
  });

  it('rejects non-existent calendar dates in ExtendStaySchema', () => {
    const res = ExtendStaySchema.safeParse({
      propertyId: DEFAULT_PROPERTY_ID,
      bookingId: 'bk_1',
      newCheckOut: '2026-02-30',
    });
    expect(res.success).toBe(false);
  });

  it('validates CreatePublicBookingCheckoutSchema and CancelPublicStaySchema', () => {
    const validCheckout = CreatePublicBookingCheckoutSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      categoryId: 'cat_standard',
      checkIn: '2026-12-10',
      checkOut: '2026-12-12',
      adults: 2,
      children: 1,
      guest: {
        fullName: 'Juan Dela Cruz',
        email: 'juan@example.ph',
        phone: '+639171234567',
      },
      placementPreference: ['quiet'],
      methodHint: 'qrph',
      paymentOption: 'deposit_50',
      idempotencyKey: 'pub-idem-1',
    });
    expect(validCheckout.paymentOption).toBe('deposit_50');

    expect(
      CreatePublicBookingCheckoutSchema.safeParse({
        categoryId: 'cat_standard',
        checkIn: '2026-12-12',
        checkOut: '2026-12-10',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Juan',
          email: 'bad-email',
          phone: '+639171234567',
        },
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'pub-idem-2',
      }).success,
    ).toBe(false);

    const validCancel = CancelPublicStaySchema.parse({
      stayToken: 'stay_token_1234567890abcdef',
      idempotencyKey: 'cancel-idem-1',
    });
    expect(validCancel.idempotencyKey).toBe('cancel-idem-1');

    expect(
      CancelPublicStaySchema.safeParse({
        stayToken: 'too-short',
        idempotencyKey: 'cancel-idem-2',
      }).success,
    ).toBe(false);

    const withAddons = CreatePublicBookingCheckoutSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      categoryId: 'cat_standard',
      checkIn: '2026-12-10',
      checkOut: '2026-12-12',
      adults: 2,
      children: 0,
      guest: {
        fullName: 'Juan Dela Cruz',
        email: 'juan@example.ph',
        phone: '+639171234567',
      },
      addOns: [
        { category: 'breakfast', quantity: 4 },
        { category: 'late_checkout', quantity: 1 },
      ],
      methodHint: 'qrph',
      paymentOption: 'deposit_50',
      idempotencyKey: 'pub-addons-1',
    });
    expect(withAddons.addOns).toHaveLength(2);

    // Rejects airport_transfer, duplicate categories, or unsupported categories
    expect(
      CreatePublicBookingCheckoutSchema.safeParse({
        categoryId: 'cat_standard',
        checkIn: '2026-12-10',
        checkOut: '2026-12-12',
        adults: 2,
        children: 0,
        guest: { fullName: 'Juan', email: 'juan@example.ph', phone: '+639171234567' },
        addOns: [{ category: 'airport_transfer', quantity: 1 }],
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'pub-addons-trip',
      }).success,
    ).toBe(false);
    expect(
      CreatePublicBookingCheckoutSchema.safeParse({
        categoryId: 'cat_standard',
        checkIn: '2026-12-10',
        checkOut: '2026-12-12',
        adults: 2,
        children: 0,
        guest: { fullName: 'Juan', email: 'juan@example.ph', phone: '+639171234567' },
        addOns: [
          { category: 'breakfast', quantity: 1 },
          { category: 'breakfast', quantity: 2 },
        ],
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'pub-addons-dup',
      }).success,
    ).toBe(false);

    expect(
      CreatePublicBookingCheckoutSchema.safeParse({
        categoryId: 'cat_standard',
        checkIn: '2026-12-10',
        checkOut: '2026-12-12',
        adults: 2,
        children: 0,
        guest: { fullName: 'Juan', email: 'juan@example.ph', phone: '+639171234567' },
        addOns: [{ category: 'minibar', quantity: 1 }],
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'pub-addons-unsupported',
      }).success,
    ).toBe(false);
  });

  it('validates Phase 4 housekeeping assignment and maintenance block schemas', () => {
    const assign = AssignHousekeeperRoomsSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      roomIds: ['room_101', 'room_102'],
      housekeeperUid: 'hk_uid_1',
      idempotencyKey: 'assign-1',
    });
    expect(assign.roomIds).toHaveLength(2);

    expect(
      AssignHousekeeperRoomsSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        roomIds: [],
        housekeeperUid: null,
      }).success,
    ).toBe(false);

    const setBlock = SetRoomMaintenanceBlockSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      roomId: 'room_302',
      checkIn: '2026-12-08',
      checkOut: '2026-12-10',
      notes: 'Replace AC fan motor',
      idempotencyKey: 'ooo-1',
    });
    expect(setBlock.notes).toBe('Replace AC fan motor');

    expect(
      SetRoomMaintenanceBlockSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        roomId: 'room_302',
        checkIn: '2026-12-10',
        checkOut: '2026-12-09',
      }).success,
    ).toBe(false);

    const clearBlock = ClearRoomMaintenanceBlockSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      roomId: 'room_302',
      targetStatus: 'dirty',
    });
    expect(clearBlock.targetStatus).toBe('dirty');
  });

  it('validates Waves 1-3 saga, ledger, modification, and revenue schemas', () => {
    expect(PAYMENT_SESSION_STATUSES).toContain('creating');
    expect(TRANSACTION_TYPES).toContain('paymongo_refund');
    expect(TRANSACTION_DIRECTIONS).toEqual(['debit', 'credit']);
    expect(MOVE_PRICING_MODES).toEqual(['complimentary_upgrade', 'reprice']);
    expect(OUTBOX_STATUSES).toContain('dead_letter');
    expect(OUTBOX_EVENT_TYPES).toContain('hold_converted');

    expect(
      MoveRoomSchema.parse({
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'bk_1',
        targetRoomId: 'room_201',
        pricingMode: 'reprice',
      }).pricingMode,
    ).toBe('reprice');

    expect(
      ExpirePendingBookingsNowSchema.parse({ propertyId: DEFAULT_PROPERTY_ID }).propertyId,
    ).toBe(DEFAULT_PROPERTY_ID);
    expect(
      RollInventoryNowSchema.parse({ propertyId: DEFAULT_PROPERTY_ID, horizonDays: 90 }).horizonDays,
    ).toBe(90);

    const mod = ModifyBookingDatesSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      bookingId: 'bk_1',
      newCheckIn: '2026-12-10',
      newCheckOut: '2026-12-13',
      idempotencyKey: 'mod_1',
    });
    expect(mod.newCheckOut).toBe('2026-12-13');
    expect(
      ModifyBookingDatesSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'bk_1',
        newCheckIn: '2026-12-13',
        newCheckOut: '2026-12-10',
      }).success,
    ).toBe(false);

    const refund = RefundBookingPaymentSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      bookingId: 'bk_1',
      paymentSessionId: 'sess_1',
      amountCentavos: 150000,
      reason: 'Guest cancelled within free window',
      idempotencyKey: 'ref_1',
    });
    expect(refund.amountCentavos).toBe(150000);
    expect(
      RefundBookingPaymentSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'bk_1',
        paymentSessionId: 'sess_1',
        amountCentavos: 0,
        reason: 'zero',
        idempotencyKey: 'ref_0',
      }).success,
    ).toBe(false);

    const rule = UpsertRateCalendarRuleSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      categoryId: 'cat_deluxe',
      name: 'Christmas Peak',
      startDate: '2026-12-20',
      endDate: '2026-12-31',
      daysOfWeek: [5, 6],
      multiplierBps: 15000,
      priority: 10,
      idempotencyKey: 'rc_1',
    });
    expect(rule.multiplierBps).toBe(15000);
    expect(
      UpsertRateCalendarRuleSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        categoryId: 'cat_deluxe',
        name: 'Bad range',
        startDate: '2026-12-31',
        endDate: '2026-12-20',
        rateCentavos: 500000,
        priority: 5,
        idempotencyKey: 'rc_bad',
      }).success,
    ).toBe(false);
    expect(
      DeleteRateCalendarRuleSchema.parse({
        propertyId: DEFAULT_PROPERTY_ID,
        ruleId: 'rc_1',
      }).ruleId,
    ).toBe('rc_1');

    const plan = UpsertRatePlanSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      categoryId: 'cat_standard',
      name: 'Early Bird Non-Refundable',
      code: 'EARLY_NR',
      refundable: false,
      freeCancelHoursBeforeCheckIn: 0,
      minAdvanceDays: 7,
      minLengthOfStay: 2,
      rateAdjustmentBps: 9000,
      active: true,
      sortOrder: 2,
      idempotencyKey: 'rp_1',
    });
    expect(plan.rateAdjustmentBps).toBe(9000);
    expect(
      DeleteRatePlanSchema.parse({ propertyId: DEFAULT_PROPERTY_ID, planId: 'rp_1' }).planId,
    ).toBe('rp_1');

    const evalCtrl = EvaluateRevenueControlsSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      categoryId: 'cat_standard',
      capacity: 6,
      classes: [
        { id: 'rack', name: 'Rack', fareCentavos: 350000, meanDemand: 3, sdDemand: 1.2 },
        { id: 'promo', name: 'Promo', fareCentavos: 250000, meanDemand: 4, sdDemand: 1.5 },
      ],
      nightlyThresholdsCentavos: [200000, 220000],
      stayTotalCentavos: 500000,
      optInOverbooking: false,
    });
    expect(evalCtrl.optInOverbooking).toBe(false);

    expect(
      GetRevenueAnalyticsSchema.parse({
        propertyId: DEFAULT_PROPERTY_ID,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      }).endDate,
    ).toBe('2026-12-31');
  });

  it('rejects IDs containing path separator slashes', () => {
    expect(
      CreatePublicBookingCheckoutSchema.safeParse({
        propertyId: 'prop/nested',
        categoryId: 'cat_standard',
        checkIn: '2026-12-10',
        checkOut: '2026-12-12',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Juan Dela Cruz',
          email: 'juan@example.ph',
          phone: '+639171234567',
        },
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'pub-slash-1',
      }).success,
    ).toBe(false);

    expect(
      DeleteRatePlanSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        planId: '../escape',
      }).success,
    ).toBe(false);
  });

  it('validates R1 folio extras constants and schemas', () => {
    expect(FOLIO_EXTRA_CATEGORIES).toEqual([
      'extra_bed',
      'breakfast',
      'airport_transfer',
      'laundry',
      'minibar',
      'late_checkout',
      'other',
    ]);
    expect(FOLIO_EXTRA_PRESETS.length).toBeGreaterThanOrEqual(6);
    expect(TRANSACTION_TYPES).toContain('folio_extra');
    expect(TRANSACTION_TYPES).toContain('folio_extra_adjustment');

    const added = AddFolioExtraSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      bookingId: 'bk_1',
      category: 'extra_bed',
      label: 'Extra Bed (Per Night)',
      unitPriceCentavos: 80_000,
      quantity: 2,
      businessDate: '2026-12-10',
      notes: 'Rollaway cot',
      idempotencyKey: 'extra_add_1',
    });
    expect(added.unitPriceCentavos).toBe(80_000);

    // Rejects non-positive / float unitPriceCentavos and out-of-range quantity
    expect(
      AddFolioExtraSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'bk_1',
        category: 'breakfast',
        label: 'Breakfast',
        unitPriceCentavos: 0,
        quantity: 1,
        idempotencyKey: 'extra_bad_0',
      }).success,
    ).toBe(false);
    expect(
      AddFolioExtraSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'bk_1',
        category: 'breakfast',
        label: 'Breakfast',
        unitPriceCentavos: 350.5,
        quantity: 1,
        idempotencyKey: 'extra_bad_float',
      }).success,
    ).toBe(false);
    expect(
      AddFolioExtraSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'bk_1',
        category: 'breakfast',
        label: 'Breakfast',
        unitPriceCentavos: 35_000,
        quantity: 100,
        idempotencyKey: 'extra_bad_qty',
      }).success,
    ).toBe(false);

    const updated = AdjustFolioExtraSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      bookingId: 'bk_1',
      extraId: 'ext_1',
      action: 'update',
      quantity: 3,
      idempotencyKey: 'extra_upd_1',
    });
    expect(updated.action).toBe('update');

    // Update requires at least one mutable field
    expect(
      AdjustFolioExtraSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'bk_1',
        extraId: 'ext_1',
        action: 'update',
        idempotencyKey: 'extra_upd_empty',
      }).success,
    ).toBe(false);

    const voided = AdjustFolioExtraSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      bookingId: 'bk_1',
      extraId: 'ext_1',
      action: 'void',
      reason: 'Guest declined breakfast',
      idempotencyKey: 'extra_void_1',
    });
    expect(voided.action).toBe('void');

    // Rejects safe-integer multiplication overflow (unitPriceCentavos * quantity)
    expect(
      AddFolioExtraSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'bk_1',
        category: 'other',
        label: 'Overflow Test',
        unitPriceCentavos: Number.MAX_SAFE_INTEGER,
        quantity: 2,
        idempotencyKey: 'extra_add_overflow',
      }).success,
    ).toBe(false);

    expect(
      AdjustFolioExtraSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'bk_1',
        extraId: 'ext_1',
        action: 'update',
        unitPriceCentavos: Number.MAX_SAFE_INTEGER,
        quantity: 2,
        idempotencyKey: 'extra_upd_overflow',
      }).success,
    ).toBe(false);
  });

  it('validates R2 Night Audit and R3 Physical Key Log constants and schemas', () => {
    expect(AUDIT_DAY_STATUSES).toEqual(['open', 'locked']);
    expect(DEFAULT_NIGHT_AUDIT_CUTOFF_TIME).toBe('18:00');
    expect(KEY_LOG_ACTIONS).toEqual(['issued', 'returned']);

    const preview = GetNightAuditPreviewSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      businessDate: '2026-12-10',
      cutoffTime: '18:00',
    });
    expect(preview.cutoffTime).toBe('18:00');

    expect(
      GetNightAuditPreviewSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        cutoffTime: '25:00',
      }).success,
    ).toBe(false);

    const close = CloseNightAuditSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      businessDate: '2026-12-10',
      markNoShowBookingIds: ['bk_1', 'bk_2'],
      horizonDays: 90,
      idempotencyKey: 'close_1',
    });
    expect(close.markNoShowBookingIds).toHaveLength(2);

    // Rejects > 50 no-show IDs to stay well below Firestore transaction write limits
    expect(
      CloseNightAuditSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        businessDate: '2026-12-10',
        markNoShowBookingIds: Array.from({ length: 51 }, (_, idx) => `bk_${idx}`),
        idempotencyKey: 'close_too_many',
      }).success,
    ).toBe(false);

    const keyEvt = RecordPhysicalKeyEventSchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      bookingId: 'bk_1',
      action: 'issued',
      keyCount: 2,
      keyTag: 'TAG-101A',
      notes: 'Issued at check-in',
      idempotencyKey: 'key_1',
    });
    expect(keyEvt.keyCount).toBe(2);

    expect(
      RecordPhysicalKeyEventSchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        bookingId: 'bk_1',
        action: 'issued',
        keyCount: 11,
        idempotencyKey: 'key_bad',
      }).success,
    ).toBe(false);
  });

  it('validates custom RoomCategory upsert and delete schemas with integer centavos', () => {
    const valid = UpsertRoomCategorySchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      name: 'Luxury Penthouse',
      description: 'Top-floor corner suite with private terrace',
      maxGuests: 4,
      baseRateCentavos: 850_000,
      amenities: ['wifi', 'ac', 'balcony', 'bathtub'],
      sortOrder: 4,
      idempotencyKey: 'cat_upsert_1',
    });
    expect(valid.baseRateCentavos).toBe(850_000);

    expect(
      UpsertRoomCategorySchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        name: 'Luxury Penthouse',
        description: 'Bad float rate',
        maxGuests: 4,
        baseRateCentavos: 8500.5,
        amenities: ['wifi'],
        sortOrder: 4,
        idempotencyKey: 'cat_upsert_bad_float',
      }).success,
    ).toBe(false);

    expect(
      UpsertRoomCategorySchema.safeParse({
        propertyId: DEFAULT_PROPERTY_ID,
        categoryId: 'cat/escape',
        name: 'Bad Id',
        description: 'Slash in category id',
        maxGuests: 2,
        baseRateCentavos: 250_000,
        amenities: [],
        sortOrder: 1,
        idempotencyKey: 'cat_upsert_bad_id',
      }).success,
    ).toBe(false);

    const del = DeleteRoomCategorySchema.parse({
      propertyId: DEFAULT_PROPERTY_ID,
      categoryId: 'cat_luxury_penthouse',
      idempotencyKey: 'cat_del_1',
    });
    expect(del.categoryId).toBe('cat_luxury_penthouse');
  });
});
