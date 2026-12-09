'use client';

import { httpsCallable } from 'firebase/functions';
import type {
  AddFolioExtraRequest,
  AddFolioExtraResponse,
  AdjustFolioExtraRequest,
  AdjustFolioExtraResponse,
  AdvanceFnbOrderStatusRequest,
  AdvanceFnbOrderStatusResponse,
  BookingActionRequest,
  BookingActionResponse,
  CancelHoldRequest,
  CancelHoldResponse,
  CancelPublicStayRequest,
  CancelPublicStayResponse,
  CloseNightAuditRequest,
  CloseNightAuditResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  CreateFnbOrderRequest,
  CreateFnbOrderResponse,
  CreateHoldRequest,
  CreateHoldResponse,
  CreatePaymentSessionRequest,
  CreatePaymentSessionResponse,
  CreatePublicBookingCheckoutRequest,
  CreatePublicBookingCheckoutResponse,
  CreatePublicRoomServiceOrderRequest,
  CreatePublicRoomServiceOrderResponse,
  CreatePublicStayPaymentSessionRequest,
  CreatePublicStayPaymentSessionResponse,
  DeleteRateCalendarRuleRequest,
  DeleteRateCalendarRuleResponse,
  DeleteRatePlanRequest,
  DeleteRatePlanResponse,
  DeleteRoomCategoryRequest,
  DeleteRoomCategoryResponse,
  DevSetEmulatorRoleRequest,
  DevSetEmulatorRoleResponse,
  EvaluateRevenueControlsRequest,
  EvaluateRevenueControlsResponse,
  ExpireHoldsNowRequest,
  ExpireHoldsNowResponse,
  ExpirePendingBookingsNowRequest,
  ExpirePendingBookingsNowResponse,
  ExtendStayRequest,
  ExtendStayResponse,
  GetDevPaymentSessionRequest,
  GetDevPaymentSessionResponse,
  GetFnbAnalyticsRequest,
  GetFnbAnalyticsResponse,
  GetNightAuditPreviewRequest,
  GetNightAuditPreviewResponse,
  GetPublicStayRequest,
  GetPublicStayResponse,
  GetRevenueAnalyticsRequest,
  GetRevenueAnalyticsResponse,
  ListCheckedInRoomChargesRequest,
  ListCheckedInRoomChargesResponse,
  ModifyBookingDatesRequest,
  ModifyBookingDatesResponse,
  MoveRoomRequest,
  MoveRoomResponse,
  RecordPhysicalKeyEventRequest,
  RecordPhysicalKeyEventResponse,
  RedeemBreakfastEntitlementRequest,
  RedeemBreakfastEntitlementResponse,
  RefundBookingPaymentRequest,
  RefundBookingPaymentResponse,
  RequestPublicTrayPickupRequest,
  RequestPublicTrayPickupResponse,
  RollInventoryNowRequest,
  RollInventoryNowResponse,
  SaveFloorPlanRequest,
  SaveFloorPlanResponse,
  SeedDemoPropertyRequest,
  SeedDemoPropertyResponse,
  SetStaffRoleRequest,
  SetStaffRoleResponse,
  SimulateWebhookRequest,
  SimulateWebhookResponse,
  UpsertFnbMenuItemRequest,
  UpsertFnbMenuItemResponse,
  UpsertRateCalendarRuleRequest,
  UpsertRateCalendarRuleResponse,
  UpsertRatePlanRequest,
  UpsertRatePlanResponse,
  UpsertRoomCategoryRequest,
  UpsertRoomCategoryResponse,
  // Wave B
  UpsertGuestProfileRequest,
  UpsertGuestProfileResponse,
  ExportGuestDataRequest,
  ExportGuestDataResponse,
  AnonymizeGuestPiiRequest,
  AnonymizeGuestPiiResponse,
  CreateGroupBlockRequest,
  CreateGroupBlockResponse,
  PickUpGroupRoomRequest,
  PickUpGroupRoomResponse,
  ReleaseGroupBlockRequest,
  ReleaseGroupBlockResponse,
  CreateConciergeTicketRequest,
  CreateConciergeTicketResponse,
  CreatePublicConciergeRequestInput,
  CreatePublicConciergeRequestResponse,
  AdvanceConciergeTicketRequest,
  AdvanceConciergeTicketResponse,
  UpsertChannelConnectionRequest,
  UpsertChannelConnectionResponse,
  IngestOtaReservationRequest,
  IngestOtaReservationResponse,
  UpsertPromoCodeRequest,
  UpsertPromoCodeResponse,
  ValidatePublicPromoCodeRequest,
  ValidatePublicPromoCodeResponse,
  // Wave C
  CreateEventBookingRequest,
  CreateEventBookingResponse,
  UpdateEventBookingStatusRequest,
  UpdateEventBookingStatusResponse,
  GetEventYieldAnalyticsRequest,
  GetEventYieldAnalyticsResponse,
  CreateSpaAppointmentRequest,
  CreateSpaAppointmentResponse,
  CreatePublicSpaBookingRequest,
  CreatePublicSpaBookingResponse,
  AdvanceSpaAppointmentStatusRequest,
  AdvanceSpaAppointmentStatusResponse,
  GetSpaYieldAnalyticsRequest,
  GetSpaYieldAnalyticsResponse,
  InspectHousekeepingRoomRequest,
  InspectHousekeepingRoomResponse,
  AutoBalanceHousekeepingRequest,
  AutoBalanceHousekeepingResponse,
  LogMinibarConsumptionRequest,
  LogMinibarConsumptionResponse,
  CreateWorkOrderRequest,
  CreateWorkOrderResponse,
  AdvanceWorkOrderStatusRequest,
  AdvanceWorkOrderStatusResponse,
  CreateLostFoundItemRequest,
  CreateLostFoundItemResponse,
  ClaimLostFoundItemRequest,
  ClaimLostFoundItemResponse,
  UpsertStockItemRequest,
  UpsertStockItemResponse,
  RecordStockMovementRequest,
  RecordStockMovementResponse,
  // Wave D
  UpdatePropertySettingsRequest,
  UpdatePropertySettingsResponse,
  ListStaffDirectoryRequest,
  ListStaffDirectoryResponse,
  UpsertStayRestrictionRequest,
  UpsertStayRestrictionResponse,
  RecordDepartmentExpenseRequest,
  RecordDepartmentExpenseResponse,
  GetUsaliReportRequest,
  GetUsaliReportResponse,
  CreateShiftHandoverRequest,
  CreateShiftHandoverResponse,
  AcknowledgeShiftHandoverRequest,
  AcknowledgeShiftHandoverResponse,
  RecordEcoUtilityLogRequest,
  RecordEcoUtilityLogResponse,
  GetGovernanceReportsRequest,
  GetGovernanceReportsResponse,
} from '@hms/domain';
import { getFirebaseClient } from './firebase';

async function callFn<Req, Res>(name: string, payload: Req): Promise<Res> {
  const { functions } = getFirebaseClient();
  const callable = httpsCallable<Req, Res>(functions, name);
  const result = await callable(payload);
  return result.data;
}

export const hmsCallables = {
  createBooking: (req: CreateBookingRequest) =>
    callFn<CreateBookingRequest, CreateBookingResponse>('createBooking', req),
  checkInBooking: (req: BookingActionRequest) =>
    callFn<BookingActionRequest, BookingActionResponse>('checkInBooking', req),
  checkOutBooking: (req: BookingActionRequest) =>
    callFn<BookingActionRequest, BookingActionResponse>('checkOutBooking', req),
  cancelBooking: (req: BookingActionRequest) =>
    callFn<BookingActionRequest, BookingActionResponse>('cancelBooking', req),
  markNoShowBooking: (req: BookingActionRequest) =>
    callFn<BookingActionRequest, BookingActionResponse>('markNoShowBooking', req),
  moveRoom: (req: MoveRoomRequest) =>
    callFn<MoveRoomRequest, MoveRoomResponse>('moveRoom', req),
  extendStay: (req: ExtendStayRequest) =>
    callFn<ExtendStayRequest, ExtendStayResponse>('extendStay', req),
  createHold: (req: CreateHoldRequest) =>
    callFn<CreateHoldRequest, CreateHoldResponse>('createHold', req),
  cancelHold: (req: CancelHoldRequest) =>
    callFn<CancelHoldRequest, CancelHoldResponse>('cancelHold', req),
  expireHoldsNow: (req: ExpireHoldsNowRequest) =>
    callFn<ExpireHoldsNowRequest, ExpireHoldsNowResponse>('expireHoldsNow', req),
  createPaymentSession: (req: CreatePaymentSessionRequest) =>
    callFn<CreatePaymentSessionRequest, CreatePaymentSessionResponse>(
      'createPaymentSession',
      req,
    ),
  getDevPaymentSession: (req: GetDevPaymentSessionRequest) =>
    callFn<GetDevPaymentSessionRequest, GetDevPaymentSessionResponse>(
      'getDevPaymentSession',
      req,
    ),
  simulatePaymongoWebhook: (req: SimulateWebhookRequest) =>
    callFn<SimulateWebhookRequest, SimulateWebhookResponse>(
      'simulatePaymongoWebhook',
      req,
    ),
  saveFloorPlan: (req: SaveFloorPlanRequest) =>
    callFn<SaveFloorPlanRequest, SaveFloorPlanResponse>('saveFloorPlan', req),
  upsertRoomCategory: (req: UpsertRoomCategoryRequest) =>
    callFn<UpsertRoomCategoryRequest, UpsertRoomCategoryResponse>('upsertRoomCategory', req),
  deleteRoomCategory: (req: DeleteRoomCategoryRequest) =>
    callFn<DeleteRoomCategoryRequest, DeleteRoomCategoryResponse>('deleteRoomCategory', req),
  setStaffRole: (req: SetStaffRoleRequest) =>
    callFn<SetStaffRoleRequest, SetStaffRoleResponse>('setStaffRole', req),
  devSetEmulatorRole: (req: DevSetEmulatorRoleRequest) =>
    callFn<DevSetEmulatorRoleRequest, DevSetEmulatorRoleResponse>(
      'devSetEmulatorRole',
      req,
    ),
  getPublicStayByToken: (req: GetPublicStayRequest) =>
    callFn<GetPublicStayRequest, GetPublicStayResponse>('getPublicStayByToken', req),
  createPublicBookingCheckout: (req: CreatePublicBookingCheckoutRequest) =>
    callFn<CreatePublicBookingCheckoutRequest, CreatePublicBookingCheckoutResponse>(
      'createPublicBookingCheckout',
      req,
    ),
  createPublicStayPaymentSession: (req: CreatePublicStayPaymentSessionRequest) =>
    callFn<
      CreatePublicStayPaymentSessionRequest,
      CreatePublicStayPaymentSessionResponse
    >('createPublicStayPaymentSession', req),
  cancelPublicStayByToken: (req: CancelPublicStayRequest) =>
    callFn<CancelPublicStayRequest, CancelPublicStayResponse>(
      'cancelPublicStayByToken',
      req,
    ),
  assignHousekeeperRooms: (
    req: import('@hms/domain').AssignHousekeeperRoomsRequest,
  ) =>
    callFn<
      import('@hms/domain').AssignHousekeeperRoomsRequest,
      import('@hms/domain').AssignHousekeeperRoomsResponse
    >('assignHousekeeperRooms', {
      propertyId: req.propertyId,
      roomIds: req.roomIds,
      housekeeperUid: req.housekeeperUid,
      ...(req.idempotencyKey !== undefined
        ? { idempotencyKey: req.idempotencyKey }
        : {}),
    }),
  setRoomMaintenanceBlock: (
    req: import('@hms/domain').SetRoomMaintenanceBlockRequest,
  ) =>
    callFn<
      import('@hms/domain').SetRoomMaintenanceBlockRequest,
      import('@hms/domain').SetRoomMaintenanceBlockResponse
    >('setRoomMaintenanceBlock', {
      propertyId: req.propertyId,
      roomId: req.roomId,
      checkIn: req.checkIn,
      checkOut: req.checkOut,
      ...(req.notes !== undefined && req.notes.trim().length > 0
        ? { notes: req.notes.trim() }
        : {}),
      ...(req.idempotencyKey !== undefined
        ? { idempotencyKey: req.idempotencyKey }
        : {}),
    }),
  clearRoomMaintenanceBlock: (
    req: import('@hms/domain').ClearRoomMaintenanceBlockRequest,
  ) =>
    callFn<
      import('@hms/domain').ClearRoomMaintenanceBlockRequest,
      import('@hms/domain').ClearRoomMaintenanceBlockResponse
    >('clearRoomMaintenanceBlock', {
      propertyId: req.propertyId,
      roomId: req.roomId,
      ...(req.targetStatus !== undefined
        ? { targetStatus: req.targetStatus }
        : {}),
      ...(req.idempotencyKey !== undefined
        ? { idempotencyKey: req.idempotencyKey }
        : {}),
    }),
  seedDemoProperty: (req: SeedDemoPropertyRequest = {}) =>
    callFn<SeedDemoPropertyRequest, SeedDemoPropertyResponse>('seedDemoProperty', req),
  expirePendingBookingsNow: (req: ExpirePendingBookingsNowRequest) =>
    callFn<ExpirePendingBookingsNowRequest, ExpirePendingBookingsNowResponse>(
      'expirePendingBookingsNow',
      req,
    ),
  rollInventoryNow: (req: RollInventoryNowRequest) =>
    callFn<RollInventoryNowRequest, RollInventoryNowResponse>('rollInventoryNow', req),
  modifyBookingDates: (req: ModifyBookingDatesRequest) =>
    callFn<ModifyBookingDatesRequest, ModifyBookingDatesResponse>('modifyBookingDates', req),
  refundBookingPayment: (req: RefundBookingPaymentRequest) =>
    callFn<RefundBookingPaymentRequest, RefundBookingPaymentResponse>(
      'refundBookingPayment',
      req,
    ),
  upsertRateCalendarRule: (req: UpsertRateCalendarRuleRequest) =>
    callFn<UpsertRateCalendarRuleRequest, UpsertRateCalendarRuleResponse>(
      'upsertRateCalendarRule',
      req,
    ),
  deleteRateCalendarRule: (req: DeleteRateCalendarRuleRequest) =>
    callFn<DeleteRateCalendarRuleRequest, DeleteRateCalendarRuleResponse>(
      'deleteRateCalendarRule',
      req,
    ),
  upsertRatePlan: (req: UpsertRatePlanRequest) =>
    callFn<UpsertRatePlanRequest, UpsertRatePlanResponse>('upsertRatePlan', req),
  deleteRatePlan: (req: DeleteRatePlanRequest) =>
    callFn<DeleteRatePlanRequest, DeleteRatePlanResponse>('deleteRatePlan', req),
  evaluateRevenueControls: (req: EvaluateRevenueControlsRequest) =>
    callFn<EvaluateRevenueControlsRequest, EvaluateRevenueControlsResponse>(
      'evaluateRevenueControls',
      req,
    ),
  getRevenueAnalytics: (req: GetRevenueAnalyticsRequest) =>
    callFn<GetRevenueAnalyticsRequest, GetRevenueAnalyticsResponse>('getRevenueAnalytics', req),
  addFolioExtra: (req: AddFolioExtraRequest) =>
    callFn<AddFolioExtraRequest, AddFolioExtraResponse>('addFolioExtra', req),
  adjustFolioExtra: (req: AdjustFolioExtraRequest) =>
    callFn<AdjustFolioExtraRequest, AdjustFolioExtraResponse>('adjustFolioExtra', req),
  recordPhysicalKeyEvent: (req: RecordPhysicalKeyEventRequest) =>
    callFn<RecordPhysicalKeyEventRequest, RecordPhysicalKeyEventResponse>(
      'recordPhysicalKeyEvent',
      req,
    ),
  getNightAuditPreview: (req: GetNightAuditPreviewRequest) =>
    callFn<GetNightAuditPreviewRequest, GetNightAuditPreviewResponse>(
      'getNightAuditPreview',
      req,
    ),
  closeNightAudit: (req: CloseNightAuditRequest) =>
    callFn<CloseNightAuditRequest, CloseNightAuditResponse>('closeNightAudit', req),
  upsertFnbMenuItem: (req: UpsertFnbMenuItemRequest) =>
    callFn<UpsertFnbMenuItemRequest, UpsertFnbMenuItemResponse>('upsertFnbMenuItem', req),
  createFnbOrder: (req: CreateFnbOrderRequest) =>
    callFn<CreateFnbOrderRequest, CreateFnbOrderResponse>('createFnbOrder', req),
  createPublicRoomServiceOrder: (req: CreatePublicRoomServiceOrderRequest) =>
    callFn<CreatePublicRoomServiceOrderRequest, CreatePublicRoomServiceOrderResponse>(
      'createPublicRoomServiceOrder',
      req,
    ),
  requestPublicTrayPickup: (req: RequestPublicTrayPickupRequest) =>
    callFn<RequestPublicTrayPickupRequest, RequestPublicTrayPickupResponse>(
      'requestPublicTrayPickup',
      req,
    ),
  advanceFnbOrderStatus: (req: AdvanceFnbOrderStatusRequest) =>
    callFn<AdvanceFnbOrderStatusRequest, AdvanceFnbOrderStatusResponse>(
      'advanceFnbOrderStatus',
      req,
    ),
  redeemBreakfastEntitlement: (req: RedeemBreakfastEntitlementRequest) =>
    callFn<RedeemBreakfastEntitlementRequest, RedeemBreakfastEntitlementResponse>(
      'redeemBreakfastEntitlement',
      req,
    ),
  listCheckedInRoomCharges: (req: ListCheckedInRoomChargesRequest) =>
    callFn<ListCheckedInRoomChargesRequest, ListCheckedInRoomChargesResponse>(
      'listCheckedInRoomCharges',
      req,
    ),
  getFnbAnalytics: (req: GetFnbAnalyticsRequest) =>
    callFn<GetFnbAnalyticsRequest, GetFnbAnalyticsResponse>('getFnbAnalytics', req),

  // Wave B: Guest CRM, Group Blocks, Concierge & Channels/Promos
  upsertGuestProfile: (req: UpsertGuestProfileRequest) =>
    callFn<UpsertGuestProfileRequest, UpsertGuestProfileResponse>('upsertGuestProfile', req),
  exportGuestData: (req: ExportGuestDataRequest) =>
    callFn<ExportGuestDataRequest, ExportGuestDataResponse>('exportGuestData', req),
  anonymizeGuestPii: (req: AnonymizeGuestPiiRequest) =>
    callFn<AnonymizeGuestPiiRequest, AnonymizeGuestPiiResponse>('anonymizeGuestPii', req),
  createGroupBlock: (req: CreateGroupBlockRequest) =>
    callFn<CreateGroupBlockRequest, CreateGroupBlockResponse>('createGroupBlock', req),
  pickUpGroupRoom: (req: PickUpGroupRoomRequest) =>
    callFn<PickUpGroupRoomRequest, PickUpGroupRoomResponse>('pickUpGroupRoom', req),
  releaseGroupBlock: (req: ReleaseGroupBlockRequest) =>
    callFn<ReleaseGroupBlockRequest, ReleaseGroupBlockResponse>('releaseGroupBlock', req),
  createConciergeTicket: (req: CreateConciergeTicketRequest) =>
    callFn<CreateConciergeTicketRequest, CreateConciergeTicketResponse>(
      'createConciergeTicket',
      req,
    ),
  createPublicConciergeRequest: (req: CreatePublicConciergeRequestInput) =>
    callFn<CreatePublicConciergeRequestInput, CreatePublicConciergeRequestResponse>(
      'createPublicConciergeRequest',
      req,
    ),
  advanceConciergeTicket: (req: AdvanceConciergeTicketRequest) =>
    callFn<AdvanceConciergeTicketRequest, AdvanceConciergeTicketResponse>(
      'advanceConciergeTicket',
      req,
    ),
  upsertChannelConnection: (req: UpsertChannelConnectionRequest) =>
    callFn<UpsertChannelConnectionRequest, UpsertChannelConnectionResponse>(
      'upsertChannelConnection',
      req,
    ),
  ingestOtaReservation: (req: IngestOtaReservationRequest) =>
    callFn<IngestOtaReservationRequest, IngestOtaReservationResponse>('ingestOtaReservation', req),
  upsertPromoCode: (req: UpsertPromoCodeRequest) =>
    callFn<UpsertPromoCodeRequest, UpsertPromoCodeResponse>('upsertPromoCode', req),
  validatePublicPromoCode: (req: ValidatePublicPromoCodeRequest) =>
    callFn<ValidatePublicPromoCodeRequest, ValidatePublicPromoCodeResponse>(
      'validatePublicPromoCode',
      req,
    ),

  // Wave C: Events, Spa, Extended Housekeeping & Stockroom
  createEventBooking: (req: CreateEventBookingRequest) =>
    callFn<CreateEventBookingRequest, CreateEventBookingResponse>('createEventBooking', req),
  updateEventBookingStatus: (req: UpdateEventBookingStatusRequest) =>
    callFn<UpdateEventBookingStatusRequest, UpdateEventBookingStatusResponse>(
      'updateEventBookingStatus',
      req,
    ),
  getEventYieldAnalytics: (req: GetEventYieldAnalyticsRequest) =>
    callFn<GetEventYieldAnalyticsRequest, GetEventYieldAnalyticsResponse>(
      'getEventYieldAnalytics',
      req,
    ),
  createSpaAppointment: (req: CreateSpaAppointmentRequest) =>
    callFn<CreateSpaAppointmentRequest, CreateSpaAppointmentResponse>('createSpaAppointment', req),
  createPublicSpaBooking: (req: CreatePublicSpaBookingRequest) =>
    callFn<CreatePublicSpaBookingRequest, CreatePublicSpaBookingResponse>(
      'createPublicSpaBooking',
      req,
    ),
  advanceSpaAppointmentStatus: (req: AdvanceSpaAppointmentStatusRequest) =>
    callFn<AdvanceSpaAppointmentStatusRequest, AdvanceSpaAppointmentStatusResponse>(
      'advanceSpaAppointmentStatus',
      req,
    ),
  getSpaYieldAnalytics: (req: GetSpaYieldAnalyticsRequest) =>
    callFn<GetSpaYieldAnalyticsRequest, GetSpaYieldAnalyticsResponse>('getSpaYieldAnalytics', req),
  inspectHousekeepingRoom: (req: InspectHousekeepingRoomRequest) =>
    callFn<InspectHousekeepingRoomRequest, InspectHousekeepingRoomResponse>(
      'inspectHousekeepingRoom',
      req,
    ),
  autoBalanceHousekeeping: (req: AutoBalanceHousekeepingRequest) =>
    callFn<AutoBalanceHousekeepingRequest, AutoBalanceHousekeepingResponse>(
      'autoBalanceHousekeeping',
      req,
    ),
  logMinibarConsumption: (req: LogMinibarConsumptionRequest) =>
    callFn<LogMinibarConsumptionRequest, LogMinibarConsumptionResponse>(
      'logMinibarConsumption',
      req,
    ),
  createWorkOrder: (req: CreateWorkOrderRequest) =>
    callFn<CreateWorkOrderRequest, CreateWorkOrderResponse>('createWorkOrder', req),
  advanceWorkOrderStatus: (req: AdvanceWorkOrderStatusRequest) =>
    callFn<AdvanceWorkOrderStatusRequest, AdvanceWorkOrderStatusResponse>(
      'advanceWorkOrderStatus',
      req,
    ),
  createLostFoundItem: (req: CreateLostFoundItemRequest) =>
    callFn<CreateLostFoundItemRequest, CreateLostFoundItemResponse>('createLostFoundItem', req),
  claimLostFoundItem: (req: ClaimLostFoundItemRequest) =>
    callFn<ClaimLostFoundItemRequest, ClaimLostFoundItemResponse>('claimLostFoundItem', req),
  upsertStockItem: (req: UpsertStockItemRequest) =>
    callFn<UpsertStockItemRequest, UpsertStockItemResponse>('upsertStockItem', req),
  recordStockMovement: (req: RecordStockMovementRequest) =>
    callFn<RecordStockMovementRequest, RecordStockMovementResponse>('recordStockMovement', req),

  // Wave D: Settings, Roster, Stay Restrictions, USALI, Shift Handover & Governance
  updatePropertySettings: (req: UpdatePropertySettingsRequest) =>
    callFn<UpdatePropertySettingsRequest, UpdatePropertySettingsResponse>(
      'updatePropertySettings',
      req,
    ),
  listStaffDirectory: (req: ListStaffDirectoryRequest) =>
    callFn<ListStaffDirectoryRequest, ListStaffDirectoryResponse>('listStaffDirectory', req),
  upsertStayRestriction: (req: UpsertStayRestrictionRequest) =>
    callFn<UpsertStayRestrictionRequest, UpsertStayRestrictionResponse>(
      'upsertStayRestriction',
      req,
    ),
  recordDepartmentExpense: (req: RecordDepartmentExpenseRequest) =>
    callFn<RecordDepartmentExpenseRequest, RecordDepartmentExpenseResponse>(
      'recordDepartmentExpense',
      req,
    ),
  getUsaliReport: (req: GetUsaliReportRequest) =>
    callFn<GetUsaliReportRequest, GetUsaliReportResponse>('getUsaliReport', req),
  createShiftHandover: (req: CreateShiftHandoverRequest) =>
    callFn<CreateShiftHandoverRequest, CreateShiftHandoverResponse>('createShiftHandover', req),
  acknowledgeShiftHandover: (req: AcknowledgeShiftHandoverRequest) =>
    callFn<AcknowledgeShiftHandoverRequest, AcknowledgeShiftHandoverResponse>(
      'acknowledgeShiftHandover',
      req,
    ),
  recordEcoUtilityLog: (req: RecordEcoUtilityLogRequest) =>
    callFn<RecordEcoUtilityLogRequest, RecordEcoUtilityLogResponse>('recordEcoUtilityLog', req),
  getGovernanceReports: (req: GetGovernanceReportsRequest) =>
    callFn<GetGovernanceReportsRequest, GetGovernanceReportsResponse>('getGovernanceReports', req),
};
