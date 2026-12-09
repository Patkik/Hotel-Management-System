import React from 'react';
import { render, waitFor, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StaffRole } from '@hms/domain';

const mockState = vi.hoisted(() => {
  return {
    emulatorMode: true,
    authStateCallback: null as ((user: unknown) => void) | null,
    currentUser: null as unknown,
    authStateReady: vi.fn<() => Promise<void>>(),
    signInAnonymously: vi.fn(),
    signInWithEmailAndPassword: vi.fn(),
    signOut: vi.fn(),
    devSetEmulatorRole: vi.fn(),
    seedDemoProperty: vi.fn(),
    getDoc: vi.fn(),
  };
});

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, cb: (user: unknown) => void) => {
    mockState.authStateCallback = cb;
    queueMicrotask(() => cb(mockState.currentUser));
    return () => {
      mockState.authStateCallback = null;
    };
  },
  signInAnonymously: (...args: unknown[]) => mockState.signInAnonymously(...args),
  signInWithEmailAndPassword: (...args: unknown[]) =>
    mockState.signInWithEmailAndPassword(...args),
  signOut: (...args: unknown[]) => mockState.signOut(...args),
}));

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  getDoc: (...args: unknown[]) => mockState.getDoc(...args),
}));

vi.mock('@/lib/firebase', () => ({
  isEmulatorMode: () => mockState.emulatorMode,
  getFirebaseClient: () => ({
    app: {},
    auth: {
      get currentUser() {
        return mockState.currentUser;
      },
      authStateReady: mockState.authStateReady,
    },
    db: {},
    functions: {},
  }),
}));

vi.mock('@/lib/callables', () => ({
  hmsCallables: {
    devSetEmulatorRole: (...args: unknown[]) => mockState.devSetEmulatorRole(...args),
    seedDemoProperty: (...args: unknown[]) => mockState.seedDemoProperty(...args),
  },
}));

import { AuthProvider, useAuthSession } from './useAuthSession';

function makeMockUser(
  uid: string,
  options: {
    role?: StaffRole | null;
    propertyId?: string;
    tokenError?: Error;
    tokenResultError?: Error;
  } = {},
) {
  let claims: Record<string, unknown> = {
    ...(options.role ? { role: options.role } : {}),
    ...(options.propertyId ? { propertyId: options.propertyId } : {}),
  };
  return {
    uid,
    getIdToken: vi.fn(async (forceRefresh?: boolean) => {
      if (options.tokenError) throw options.tokenError;
      return `token-${uid}-${forceRefresh ? 'fresh' : 'cached'}`;
    }),
    getIdTokenResult: vi.fn(async () => {
      if (options.tokenResultError) throw options.tokenResultError;
      return { claims };
    }),
    _setClaims: (next: Record<string, unknown>) => {
      claims = next;
    },
  };
}

describe('useAuthSession emulator role switcher resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.emulatorMode = true;
    mockState.currentUser = null;
    mockState.authStateCallback = null;
    mockState.authStateReady.mockResolvedValue(undefined);
    mockState.getDoc.mockResolvedValue({ exists: () => true });
    mockState.seedDemoProperty.mockResolvedValue({
      propertyId: 'prop_demo_manila',
      floorCount: 3,
      roomCount: 12,
    });
    mockState.signOut.mockImplementation(async () => {
      mockState.currentUser = null;
    });
  });

  it('recovers automatically when auth.currentUser is a stale IndexedDB user from a restarted emulator', async () => {
    const staleError = Object.assign(
      new Error('Firebase: Error (auth/invalid-user-token). INVALID_REFRESH_TOKEN'),
      { code: 'auth/invalid-user-token' },
    );
    const staleUser = makeMockUser('stale_uid_old_session', {
      tokenError: staleError,
      tokenResultError: staleError,
    });
    const freshUser = makeMockUser('fresh_uid_new_session');

    mockState.currentUser = staleUser;
    mockState.signInAnonymously.mockImplementation(async () => {
      mockState.currentUser = freshUser;
      return { user: freshUser };
    });
    mockState.devSetEmulatorRole.mockImplementation(
      async ({ role, propertyId }: { role: StaffRole; propertyId: string }) => {
        if ((mockState.currentUser as { uid?: string } | null)?.uid === 'stale_uid_old_session') {
          throw Object.assign(new Error('Authentication required'), {
            code: 'functions/unauthenticated',
          });
        }
        freshUser._setClaims({ role, propertyId });
        return { uid: freshUser.uid, role, propertyId };
      },
    );

    let sessionRef: ReturnType<typeof useAuthSession> | null = null;
    function Harness() {
      sessionRef = useAuthSession();
      return null;
    }

    render(
      <AuthProvider>
        <Harness />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(sessionRef?.loading).toBe(false);
    });

    // Stale session must be cleared cleanly on mount without stranding an error banner
    expect(sessionRef!.user).toBeNull();
    expect(sessionRef!.error).toBeNull();

    // Even if a stale currentUser reappears right before click, switchEmulatorRole must recover
    mockState.currentUser = staleUser;
    await act(async () => {
      await sessionRef!.switchEmulatorRole('owner', 'prop_demo_manila');
    });

    expect(mockState.signOut).toHaveBeenCalled();
    expect(mockState.signInAnonymously).toHaveBeenCalledTimes(1);
    expect(mockState.devSetEmulatorRole).toHaveBeenCalledWith({
      role: 'owner',
      propertyId: 'prop_demo_manila',
    });
    expect(sessionRef!.role).toBe('owner');
    expect(sessionRef!.user?.uid).toBe('fresh_uid_new_session');
  });

  it('retries once with a fresh anonymous user when devSetEmulatorRole rejects with functions/unauthenticated', async () => {
    const expiredMidFlightUser = makeMockUser('midflight_uid');
    const retryUser = makeMockUser('retry_uid');
    mockState.currentUser = expiredMidFlightUser;

    mockState.signInAnonymously.mockImplementation(async () => {
      mockState.currentUser = retryUser;
      return { user: retryUser };
    });

    let callCount = 0;
    mockState.devSetEmulatorRole.mockImplementation(
      async ({ role, propertyId }: { role: StaffRole; propertyId: string }) => {
        callCount += 1;
        if (callCount === 1) {
          throw Object.assign(new Error('Authentication required'), {
            code: 'functions/unauthenticated',
          });
        }
        retryUser._setClaims({ role, propertyId });
        return { uid: retryUser.uid, role, propertyId };
      },
    );

    let sessionRef: ReturnType<typeof useAuthSession> | null = null;
    function Harness() {
      sessionRef = useAuthSession();
      return null;
    }

    render(
      <AuthProvider>
        <Harness />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(sessionRef?.loading).toBe(false);
    });

    await act(async () => {
      await sessionRef!.switchEmulatorRole('front_desk', 'prop_demo_manila');
    });

    expect(callCount).toBe(2);
    expect(mockState.signInAnonymously).toHaveBeenCalledTimes(1);
    expect(sessionRef!.role).toBe('front_desk');
    expect(sessionRef!.user?.uid).toBe('retry_uid');
  });

  it('surfaces a clear diagnostic error when devSetEmulatorRole returns 404 (functions/not-found)', async () => {
    const freshUser = makeMockUser('uid_404');
    mockState.signInAnonymously.mockImplementation(async () => {
      mockState.currentUser = freshUser;
      return { user: freshUser };
    });
    mockState.devSetEmulatorRole.mockRejectedValue(
      Object.assign(new Error('not-found'), { code: 'functions/not-found' }),
    );

    let sessionRef: ReturnType<typeof useAuthSession> | null = null;
    function Harness() {
      sessionRef = useAuthSession();
      return null;
    }

    render(
      <AuthProvider>
        <Harness />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(sessionRef?.loading).toBe(false);
    });

    let caughtMessage = '';
    await act(async () => {
      try {
        await sessionRef!.switchEmulatorRole('fnb', 'prop_demo_manila');
      } catch (err) {
        caughtMessage = err instanceof Error ? err.message : String(err);
      }
    });

    expect(caughtMessage).toMatch(/404|not-found/i);
    expect(caughtMessage).toMatch(/Functions Emulator/i);
    expect(caughtMessage).toMatch(/npm run dev/i);
  });
});
