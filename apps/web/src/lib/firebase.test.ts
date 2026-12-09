import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  initializeApp: vi.fn((config: unknown) => ({ name: '[DEFAULT]', options: config })),
  getApps: vi.fn(() => []),
  getApp: vi.fn(),
  getAuth: vi.fn(() => ({ emulatorConfig: null })),
  connectAuthEmulator: vi.fn(),
  initializeFirestore: vi.fn(() => ({ type: 'firestore' })),
  getFirestore: vi.fn(() => ({ type: 'firestore' })),
  connectFirestoreEmulator: vi.fn(),
  memoryLocalCache: vi.fn(() => ({ kind: 'memory' })),
  persistentLocalCache: vi.fn(() => ({ kind: 'persistent' })),
  persistentMultipleTabManager: vi.fn(() => ({ kind: 'multi' })),
  getFunctions: vi.fn((app: unknown, region: string) => ({ app, region })),
  connectFunctionsEmulator: vi.fn(),
}));

vi.mock('firebase/app', () => ({
  initializeApp: mocks.initializeApp,
  getApps: mocks.getApps,
  getApp: mocks.getApp,
}));

vi.mock('firebase/auth', () => ({
  getAuth: mocks.getAuth,
  connectAuthEmulator: mocks.connectAuthEmulator,
}));

vi.mock('firebase/firestore', () => ({
  initializeFirestore: mocks.initializeFirestore,
  getFirestore: mocks.getFirestore,
  connectFirestoreEmulator: mocks.connectFirestoreEmulator,
  memoryLocalCache: mocks.memoryLocalCache,
  persistentLocalCache: mocks.persistentLocalCache,
  persistentMultipleTabManager: mocks.persistentMultipleTabManager,
}));

vi.mock('firebase/functions', () => ({
  getFunctions: mocks.getFunctions,
  connectFunctionsEmulator: mocks.connectFunctionsEmulator,
}));

vi.mock('firebase/app-check', () => ({
  initializeAppCheck: vi.fn(),
  ReCaptchaV3Provider: vi.fn(),
}));

import { getFirebaseClient } from './firebase';

describe('firebase client emulator wiring', () => {
  const originalEnv = { ...process.env };
  const originalWindow = (globalThis as { window?: unknown }).window;

  beforeEach(() => {
    vi.clearAllMocks();
    (globalThis as { window?: unknown }).window = {};
    delete globalThis.__HMS_FIREBASE_SERVICES__;
    delete globalThis.__HMS_EMULATORS_CONNECTED__;
    delete (globalThis as Record<string, unknown>).__HMS_AUTH_EMULATOR_CONNECTED__;
    delete (globalThis as Record<string, unknown>).__HMS_FIRESTORE_EMULATOR_CONNECTED__;
    delete (globalThis as Record<string, unknown>).__HMS_FUNCTIONS_EMULATOR_CONNECTED__;
    process.env.NEXT_PUBLIC_USE_EMULATORS = 'true';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    (globalThis as { window?: unknown }).window = originalWindow;
  });

  it('falls back to demo-hms and us-central1 when env vars are empty strings (preventing 404 callable URLs)', () => {
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = '   ';
    process.env.NEXT_PUBLIC_FIREBASE_FUNCTIONS_REGION = '';

    getFirebaseClient();

    expect(mocks.initializeApp).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'demo-hms',
      }),
    );
    expect(mocks.getFunctions).toHaveBeenCalledWith(expect.anything(), 'us-central1');
    expect(mocks.connectFunctionsEmulator).toHaveBeenCalledWith(
      expect.anything(),
      '127.0.0.1',
      5001,
    );
  });

  it('still connects Functions emulator even if Auth or Firestore emulator throws an already-connected error', () => {
    mocks.connectAuthEmulator.mockImplementationOnce(() => {
      throw new Error('Auth emulator already connected');
    });
    mocks.connectFirestoreEmulator.mockImplementationOnce(() => {
      throw new Error('Firestore emulator already connected');
    });

    getFirebaseClient();

    expect(mocks.connectFunctionsEmulator).toHaveBeenCalledWith(
      expect.anything(),
      '127.0.0.1',
      5001,
    );
  });
});
