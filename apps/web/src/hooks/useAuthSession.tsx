'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  onAuthStateChanged,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { DEFAULT_PROPERTY_ID, STAFF_ROLES, type StaffRole } from '@hms/domain';
import { getFirebaseClient, isEmulatorMode } from '@/lib/firebase';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';

interface AuthSessionValue {
  user: User | null;
  role: StaffRole | null;
  propertyId: string;
  rawPropertyClaim: string | null;
  loading: boolean;
  switchingRole: boolean;
  error: string | null;
  emulatorMode: boolean;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  switchEmulatorRole: (role: StaffRole, targetPropertyId?: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthSessionContext = createContext<AuthSessionValue | null>(null);

function parseStaffRole(val: unknown): StaffRole | null {
  if (typeof val === 'string' && (STAFF_ROLES as readonly string[]).includes(val)) {
    return val as StaffRole;
  }
  return null;
}

function readErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string') return code.toLowerCase();
  }
  return '';
}

function isStaleAuthSessionError(err: unknown): boolean {
  const code = readErrorCode(err);
  if (
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-user-token' ||
    code === 'auth/user-token-expired' ||
    code === 'auth/user-disabled' ||
    code === 'auth/token-expired'
  ) {
    return true;
  }
  const message = getErrorMessage(err);
  return /INVALID_REFRESH_TOKEN|USER_NOT_FOUND|TOKEN_EXPIRED/i.test(message);
}

function isFunctionsUnauthenticatedError(err: unknown): boolean {
  const code = readErrorCode(err);
  return code === 'functions/unauthenticated' || code === 'unauthenticated';
}

function isFunctionsNotFoundError(err: unknown): boolean {
  const code = readErrorCode(err);
  return code === 'functions/not-found' || code === 'not-found';
}

async function createFreshAnonymousUser(
  auth: ReturnType<typeof getFirebaseClient>['auth'],
): Promise<User> {
  try {
    await firebaseSignOut(auth);
  } catch {
    // Best-effort cleanup of stale persisted emulator credentials
  }
  const cred = await signInAnonymously(auth);
  return cred.user;
}

async function ensureLiveEmulatorUser(
  auth: ReturnType<typeof getFirebaseClient>['auth'],
): Promise<User> {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  const existing = auth.currentUser;
  if (!existing) {
    const cred = await signInAnonymously(auth);
    return cred.user;
  }
  try {
    // Force a refresh against the running Auth Emulator so stale IndexedDB sessions
    // from prior emulator runs are detected and replaced before calling Cloud Functions.
    await existing.getIdToken(true);
    return existing;
  } catch {
    return createFreshAnonymousUser(auth);
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<StaffRole | null>(null);
  const [rawPropertyClaim, setRawPropertyClaim] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [switchingRole, setSwitchingRole] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [emulatorMode, setEmulatorMode] = useState<boolean>(false);

  const hydrateClaims = useCallback(async (fbUser: User | null) => {
    if (!fbUser) {
      setUser(null);
      setRole(null);
      setRawPropertyClaim(null);
      return;
    }
    const tokenResult = await fbUser.getIdTokenResult();
    const parsedRole = parseStaffRole(tokenResult.claims['role']);
    const propClaim =
      typeof tokenResult.claims['propertyId'] === 'string'
        ? tokenResult.claims['propertyId']
        : null;
    setUser(fbUser);
    setRole(parsedRole);
    setRawPropertyClaim(propClaim);
  }, []);

  useEffect(() => {
    setEmulatorMode(isEmulatorMode());
    const { auth } = getFirebaseClient();
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      void (async () => {
        try {
          await hydrateClaims(fbUser);
          setError(null);
        } catch (err) {
          if (fbUser && isStaleAuthSessionError(err)) {
            try {
              await firebaseSignOut(auth);
            } catch {
              // Ignore cleanup failure for already-invalidated emulator user
            }
            setUser(null);
            setRole(null);
            setRawPropertyClaim(null);
            setError(null);
          } else {
            setError(getErrorMessage(err));
          }
        } finally {
          setLoading(false);
        }
      })();
    });
    return () => unsub();
  }, [hydrateClaims]);

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      setError(null);
      const { auth } = getFirebaseClient();
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      await cred.user.getIdToken(true);
      await hydrateClaims(cred.user);
    },
    [hydrateClaims],
  );

  const switchEmulatorRole = useCallback(
    async (nextRole: StaffRole, targetPropertyId = DEFAULT_PROPERTY_ID) => {
      if (!isEmulatorMode()) {
        throw new Error('Emulator role switcher is only available in emulator mode.');
      }
      setSwitchingRole(true);
      setError(null);
      try {
        const { auth, db } = getFirebaseClient();
        let activeUser = await ensureLiveEmulatorUser(auth);

        try {
          await hmsCallables.devSetEmulatorRole({
            role: nextRole,
            propertyId: targetPropertyId,
          });
        } catch (firstErr) {
          if (isFunctionsUnauthenticatedError(firstErr)) {
            // Emulator may have restarted or invalidated the UID mid-flight;
            // sign out stale session, mint a fresh anonymous user, and retry once.
            activeUser = await createFreshAnonymousUser(auth);
            await hmsCallables.devSetEmulatorRole({
              role: nextRole,
              propertyId: targetPropertyId,
            });
          } else if (isFunctionsNotFoundError(firstErr)) {
            throw new Error(
              'Emulator Role Switcher failed with 404 (not-found): devSetEmulatorRole is unreachable on the Firebase Functions Emulator. Start or restart the stack with `npm run dev` so @hms/functions is built and loaded.',
            );
          } else {
            throw firstErr;
          }
        }

        await activeUser.getIdToken(true);
        await hydrateClaims(activeUser);

        // Auto-seed demo property if not yet present in emulator Firestore.
        // Note: if getDoc races with Firestore SDK token propagation (permission-denied),
        // fall through to idempotent seedDemoProperty so initial login never skips seeding.
        let alreadySeeded = false;
        try {
          const propSnap = await getDoc(doc(db, 'properties', targetPropertyId));
          alreadySeeded = propSnap.exists();
        } catch {
          alreadySeeded = false;
        }
        if (!alreadySeeded) {
          try {
            await hmsCallables.seedDemoProperty({ propertyId: targetPropertyId });
          } catch {
            // Non-fatal if emulator functions are unavailable
          }
        }
      } catch (err) {
        const msg = getErrorMessage(err);
        setError(msg);
        throw err;
      } finally {
        setSwitchingRole(false);
      }
    },
    [hydrateClaims],
  );

  const signOut = useCallback(async () => {
    const { auth } = getFirebaseClient();
    await firebaseSignOut(auth);
    await hydrateClaims(null);
  }, [hydrateClaims]);

  const propertyId =
    rawPropertyClaim && rawPropertyClaim !== '*'
      ? rawPropertyClaim
      : DEFAULT_PROPERTY_ID;

  const value = useMemo<AuthSessionValue>(
    () => ({
      user,
      role,
      propertyId,
      rawPropertyClaim,
      loading,
      switchingRole,
      error,
      emulatorMode,
      signInWithEmail,
      switchEmulatorRole,
      signOut,
    }),
    [
      user,
      role,
      propertyId,
      rawPropertyClaim,
      loading,
      switchingRole,
      error,
      emulatorMode,
      signInWithEmail,
      switchEmulatorRole,
      signOut,
    ],
  );

  return (
    <AuthSessionContext.Provider value={value}>{children}</AuthSessionContext.Provider>
  );
}

export function useAuthSession(): AuthSessionValue {
  const ctx = useContext(AuthSessionContext);
  if (!ctx) {
    throw new Error('useAuthSession must be used inside <AuthProvider>.');
  }
  return ctx;
}
