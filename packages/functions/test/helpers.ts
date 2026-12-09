process.env.NO_PROXY = '127.0.0.1,localhost,169.254.169.254,metadata.google.internal';
process.env.no_proxy = '127.0.0.1,localhost,169.254.169.254,metadata.google.internal';
process.env.NO_GCE_CHECK = 'true';
process.env.METADATA_SERVER_DETECTION = 'none';
delete process.env.http_proxy;
delete process.env.https_proxy;
delete process.env.HTTP_PROXY;
delete process.env.HTTPS_PROXY;

import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import type { StaffRole } from '@hms/domain';
import * as allFunctions from '../src/index';

export const PROJECT_ID = process.env.GCLOUD_PROJECT ?? 'demo-hms';
export const FUNCTIONS_BASE_URL =
  process.env.HMS_FUNCTIONS_IN_PROCESS === '1'
    ? `http://127.0.0.1:${process.env.HMS_INPROCESS_HTTP_PORT ?? '5099'}/${PROJECT_ID}/us-central1`
    : `http://127.0.0.1:5001/${PROJECT_ID}/us-central1`;

export function ensureAdminApp() {
  if (getApps().length === 0) {
    initializeApp({ projectId: PROJECT_ID });
  }
  return {
    db: getFirestore(),
    auth: getAuth(),
  };
}

const tokenCache = new Map<string, string>();
const decodedTokenCache = new Map<string, DecodedIdToken>();
const ensuredUsers = new Set<string>();

export async function clearEmulatorFirestore(): Promise<void> {
  const host = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
  const res = await fetch(
    `http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' },
  );
  if (!res.ok) {
    throw new Error(`Failed to clear Firestore emulator: ${res.status} ${await res.text()}`);
  }
}

export async function getEmulatorIdToken(
  uid: string,
  claims?: { role: StaffRole; propertyId: string } | { role: 'guest' },
  opts?: { forceRefresh?: boolean },
): Promise<string> {
  const canUseCache = !opts?.forceRefresh && claims !== undefined;
  const cacheKey = `${uid}:${JSON.stringify(claims ?? null)}`;
  if (canUseCache) {
    const cached = tokenCache.get(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const { auth } = ensureAdminApp();
  const email = `${uid}@casamabini.test`;
  const password = 'password123';
  if (!ensuredUsers.has(uid) || opts?.forceRefresh) {
    try {
      await auth.getUser(uid);
    } catch {
      await auth.createUser({ uid, email, password });
    }
    ensuredUsers.add(uid);
  }
  if (claims !== undefined || opts?.forceRefresh) {
    await auth.setCustomUserClaims(uid, claims ?? null);
  }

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
    throw new Error(`Auth emulator signInWithPassword failed: ${res.status} ${await res.text()}`);
  }
  const json = (await res.json()) as { idToken: string };
  if (canUseCache) {
    tokenCache.set(cacheKey, json.idToken);
  }
  return json.idToken;
}

export class CallableInvokeError extends Error {
  public readonly status: string;
  public readonly httpStatus: number;

  constructor(status: string, message: string, httpStatus: number) {
    super(message);
    this.name = 'CallableInvokeError';
    this.status = status;
    this.httpStatus = httpStatus;
  }
}

export async function invokeCallable<TReq, TRes>(
  functionName: string,
  data: TReq,
  idToken?: string,
): Promise<TRes> {
  if (process.env.HMS_FUNCTIONS_IN_PROCESS === '1') {
    const registry = allFunctions as Record<
      string,
      { run?: (request: CallableRequest<TReq>) => Promise<TRes> }
    >;
    const fn = registry[functionName];
    if (!fn?.run) {
      throw new Error(`Unknown or non-callable function: ${functionName}`);
    }

    let authCtx: CallableRequest<TReq>['auth'] = undefined;
    if (idToken) {
      let decoded = decodedTokenCache.get(idToken);
      if (!decoded) {
        const { auth } = ensureAdminApp();
        decoded = await auth.verifyIdToken(idToken);
        decodedTokenCache.set(idToken, decoded);
      }
      authCtx = {
        uid: decoded.uid,
        token: decoded,
        rawToken: idToken,
      };
    }

    try {
      return await fn.run({ data, auth: authCtx } as unknown as CallableRequest<TReq>);
    } catch (err) {
      if (err instanceof HttpsError) {
        const status = err.code.toUpperCase().replace(/-/g, '_');
        throw new CallableInvokeError(status, err.message, err.httpErrorCode?.status ?? 500);
      }
      throw err;
    }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }

  const res = await fetch(`${FUNCTIONS_BASE_URL}/${functionName}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ data }),
  });

  const payload = (await res.json()) as {
    result?: TRes;
    error?: { status?: string; message?: string };
  };

  if (!res.ok || payload.error) {
    throw new CallableInvokeError(
      payload.error?.status ?? 'UNKNOWN',
      payload.error?.message ?? `HTTP ${res.status}`,
      res.status,
    );
  }

  return payload.result as TRes;
}

export async function seedMinimalProperty(
  propertyId: string,
  businessDate: string,
  opts?: { overbookingBuffer?: number },
): Promise<void> {
  const { db } = ensureAdminApp();
  const batch = db.batch();

  const propRef = db.collection('properties').doc(propertyId);
  batch.set(propRef, {
    id: propertyId,
    name: 'Test Mabini Hotel',
    timezone: 'Asia/Manila',
    currency: 'PHP',
    businessDate,
    overbookingBuffer: opts?.overbookingBuffer ?? 0,
    useSubramanianDp: false,
    checkInTime: '14:00',
    checkOutTime: '12:00',
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  batch.set(propRef.collection('roomCategories').doc('cat_std'), {
    id: 'cat_std',
    name: 'Standard',
    description: 'Standard Queen',
    maxGuests: 2,
    baseRateCentavos: 250000,
    physicalRoomCount: 2,
    amenities: ['wifi', 'ac'],
    sortOrder: 1,
  });

  batch.set(propRef.collection('roomCategories').doc('cat_dlx'), {
    id: 'cat_dlx',
    name: 'Deluxe',
    description: 'Deluxe Twin',
    maxGuests: 3,
    baseRateCentavos: 400000,
    physicalRoomCount: 1,
    amenities: ['wifi', 'ac', 'balcony'],
    sortOrder: 2,
  });

  const rooms = [
    { id: 'room_101', roomNumber: '101', floorId: 'floor_1', floorNumber: 1, categoryId: 'cat_std', housekeepingStatus: 'ready' },
    { id: 'room_102', roomNumber: '102', floorId: 'floor_1', floorNumber: 1, categoryId: 'cat_std', housekeepingStatus: 'ready' },
    { id: 'room_201', roomNumber: '201', floorId: 'floor_2', floorNumber: 2, categoryId: 'cat_dlx', housekeepingStatus: 'ready' },
  ];

  for (const r of rooms) {
    batch.set(propRef.collection('rooms').doc(r.id), {
      ...r,
      placementTags: ['quiet'],
      assignedHousekeeperUid: null,
      housekeepingUpdatedBy: null,
      housekeepingUpdatedAt: null,
      notes: '',
    });
  }

  batch.set(propRef.collection('floors').doc('floor_1'), {
    id: 'floor_1',
    floorNumber: 1,
    name: 'Ground Floor',
    gridWidth: 800,
    gridHeight: 400,
    gridSize: 20,
    rooms: [
      { roomId: 'room_101', roomNumber: '101', categoryId: 'cat_std', x: 40, y: 40, width: 120, height: 80, placementTags: ['quiet'] },
      { roomId: 'room_102', roomNumber: '102', categoryId: 'cat_std', x: 180, y: 40, width: 120, height: 80, placementTags: ['quiet'] },
    ],
    elements: [],
  });

  batch.set(propRef.collection('floors').doc('floor_2'), {
    id: 'floor_2',
    floorNumber: 2,
    name: 'Second Floor',
    gridWidth: 800,
    gridHeight: 400,
    gridSize: 20,
    rooms: [
      { roomId: 'room_201', roomNumber: '201', categoryId: 'cat_dlx', x: 40, y: 40, width: 140, height: 100, placementTags: ['quiet'] },
    ],
    elements: [],
  });

  const startMs = Date.parse(`${businessDate}T00:00:00Z`);
  for (let i = 0; i < 10; i++) {
    const dateKey = new Date(startMs + i * 86_400_000).toISOString().slice(0, 10);
    batch.set(propRef.collection('availability').doc(`cat_std_${dateKey}`), {
      categoryId: 'cat_std',
      dateKey,
      physicalRooms: 2,
      overbookingBuffer: opts?.overbookingBuffer ?? 0,
      sold: 0,
      activeHolds: 0,
      rateCentavos: 250000,
    });
    batch.set(propRef.collection('availability').doc(`cat_dlx_${dateKey}`), {
      categoryId: 'cat_dlx',
      dateKey,
      physicalRooms: 1,
      overbookingBuffer: opts?.overbookingBuffer ?? 0,
      sold: 0,
      activeHolds: 0,
      rateCentavos: 400000,
    });
  }

  batch.set(propRef.collection('rateCalendars').doc('rc_peak_std'), {
    id: 'rc_peak_std',
    categoryId: 'cat_std',
    name: 'Holiday Surge',
    startDate: '2026-12-10',
    endDate: '2026-12-15',
    rateCentavos: 320000,
    priority: 10,
  });

  await batch.commit();
}
