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
import { getFirebaseClient, isEmulatorMode, isLocalSandboxMode } from '@/lib/firebase';
import {
  getSandboxAuthSnapshot,
  signInSandboxEmail,
  signOutSandbox,
  subscribeSandboxAuth,
  switchSandboxRole,
} from '@/lib/localSandbox';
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

  const hydrateSandbox = useCallback(() => {
    const snap = getSandboxAuthSnapshot();
    if (!snap) {
      setUser(null);
      setRole(null);
      setRawPropertyClaim(null);
      return;
    }
    setUser({ uid: snap.uid, email: snap.email } as User);
    setRole(snap.role);
    setRawPropertyClaim(snap.propertyId);
  }, []);

  useEffect(() => {
    setEmulatorMode(isEmulatorMode());
    if (isLocalSandboxMode()) {
      hydrateSandbox();
      setLoading(false);
      return subscribeSandboxAuth(() => {
        hydrateSandbox();
      });
    }

    const { auth } = getFirebaseClient();
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      void (async () => {
        try {
          await hydrateClaims(fbUser);
          setError(null);
        } catch (err) {
          setError(getErrorMessage(err));
        } finally {
          setLoading(false);
        }
      })();
    });
    return () => unsub();
  }, [hydrateClaims, hydrateSandbox]);

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      setError(null);
      if (isLocalSandboxMode()) {
        await signInSandboxEmail(email, password);
        hydrateSandbox();
        return;
      }
      const { auth } = getFirebaseClient();
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      await cred.user.getIdToken(true);
      await hydrateClaims(cred.user);
    },
    [hydrateClaims, hydrateSandbox],
  );

  const switchEmulatorRole = useCallback(
    async (nextRole: StaffRole, targetPropertyId = DEFAULT_PROPERTY_ID) => {
      if (!isEmulatorMode()) {
        throw new Error('Emulator role switcher is only available in emulator mode.');
      }
      setSwitchingRole(true);
      setError(null);
      try {
        if (isLocalSandboxMode()) {
          await switchSandboxRole(nextRole, targetPropertyId);
          hydrateSandbox();
          return;
        }
        const { auth, db } = getFirebaseClient();
        let activeUser = auth.currentUser;
        if (!activeUser) {
          const cred = await signInAnonymously(auth);
          activeUser = cred.user;
        }
        await hmsCallables.devSetEmulatorRole({
          role: nextRole,
          propertyId: targetPropertyId,
        });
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
    [hydrateClaims, hydrateSandbox],
  );

  const signOut = useCallback(async () => {
    if (isLocalSandboxMode()) {
      await signOutSandbox();
      hydrateSandbox();
      return;
    }
    const { auth } = getFirebaseClient();
    await firebaseSignOut(auth);
    await hydrateClaims(null);
  }, [hydrateClaims, hydrateSandbox]);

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
