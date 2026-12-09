'use client';

import { httpsCallable } from 'firebase/functions';
import type {
  BookingActionRequest,
  BookingActionResponse,
  CancelHoldRequest,
  CancelHoldResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  CreateHoldRequest,
  CreateHoldResponse,
  CreatePaymentSessionRequest,
  CreatePaymentSessionResponse,
  CreatePublicStayPaymentSessionRequest,
  CreatePublicStayPaymentSessionResponse,
  DevSetEmulatorRoleRequest,
  DevSetEmulatorRoleResponse,
  ExpireHoldsNowRequest,
  ExpireHoldsNowResponse,
  ExtendStayRequest,
  ExtendStayResponse,
  GetDevPaymentSessionRequest,
  GetDevPaymentSessionResponse,
  GetPublicStayRequest,
  GetPublicStayResponse,
  MoveRoomRequest,
  MoveRoomResponse,
  SaveFloorPlanRequest,
  SaveFloorPlanResponse,
  SeedDemoPropertyRequest,
  SeedDemoPropertyResponse,
  SetStaffRoleRequest,
  SetStaffRoleResponse,
  SimulateWebhookRequest,
  SimulateWebhookResponse,
} from '@hms/domain';
import { getFirebaseClient, isLocalSandboxMode } from './firebase';
import { sandboxCallables } from './localSandbox';

type CallableKey = keyof typeof sandboxCallables;

async function callFn<Req, Res>(name: CallableKey, payload: Req): Promise<Res> {
  if (isLocalSandboxMode()) {
    const handler = sandboxCallables[name] as (arg: Req) => Promise<Res>;
    return handler(payload);
  }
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
  setStaffRole: (req: SetStaffRoleRequest) =>
    callFn<SetStaffRoleRequest, SetStaffRoleResponse>('setStaffRole', req),
  devSetEmulatorRole: (req: DevSetEmulatorRoleRequest) =>
    callFn<DevSetEmulatorRoleRequest, DevSetEmulatorRoleResponse>(
      'devSetEmulatorRole',
      req,
    ),
  getPublicStayByToken: (req: GetPublicStayRequest) =>
    callFn<GetPublicStayRequest, GetPublicStayResponse>('getPublicStayByToken', req),
  createPublicStayPaymentSession: (req: CreatePublicStayPaymentSessionRequest) =>
    callFn<
      CreatePublicStayPaymentSessionRequest,
      CreatePublicStayPaymentSessionResponse
    >('createPublicStayPaymentSession', req),
  seedDemoProperty: (req: SeedDemoPropertyRequest = {}) =>
    callFn<SeedDemoPropertyRequest, SeedDemoPropertyResponse>('seedDemoProperty', req),
};
