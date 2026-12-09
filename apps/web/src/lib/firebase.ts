'use client';

import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import {
  connectFunctionsEmulator,
  getFunctions,
  type Functions,
} from 'firebase/functions';

export interface FirebaseClientServices {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  functions: Functions;
}

declare global {
  var __HMS_EMULATORS_CONNECTED__: boolean | undefined;
  var __HMS_AUTH_EMULATOR_CONNECTED__: boolean | undefined;
  var __HMS_FIRESTORE_EMULATOR_CONNECTED__: boolean | undefined;
  var __HMS_FUNCTIONS_EMULATOR_CONNECTED__: boolean | undefined;
  var __HMS_FIREBASE_SERVICES__: FirebaseClientServices | undefined;
  var __HMS_APP_CHECK_INITIALIZED__: boolean | undefined;
}

export function isEmulatorMode(): boolean {
  return process.env.NEXT_PUBLIC_USE_EMULATORS === 'true';
}

function nonEmptyEnv(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

function getFirebaseConfig() {
  return {
    apiKey: nonEmptyEnv(process.env.NEXT_PUBLIC_FIREBASE_API_KEY, 'demo-api-key'),
    authDomain: nonEmptyEnv(
      process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
      'demo-hms.firebaseapp.com',
    ),
    projectId: nonEmptyEnv(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID, 'demo-hms'),
    storageBucket: nonEmptyEnv(
      process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
      'demo-hms.appspot.com',
    ),
    messagingSenderId: nonEmptyEnv(
      process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
      '000000000000',
    ),
    appId: nonEmptyEnv(
      process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
      '1:000000000000:web:demo',
    ),
  };
}

export function getFirebaseClient(): FirebaseClientServices {
  if (typeof window === 'undefined') {
    throw new Error('Firebase client SDK can only be initialized in the browser.');
  }

  if (globalThis.__HMS_FIREBASE_SERVICES__) {
    return globalThis.__HMS_FIREBASE_SERVICES__;
  }

  const app = getApps().length > 0 ? getApp() : initializeApp(getFirebaseConfig());
  const auth = getAuth(app);
  const functionsRegion = nonEmptyEnv(
    process.env.NEXT_PUBLIC_FIREBASE_FUNCTIONS_REGION,
    'us-central1',
  );
  const functions = getFunctions(app, functionsRegion);

  let db: Firestore;
  try {
    db = initializeFirestore(app, {
      localCache: isEmulatorMode()
        ? memoryLocalCache()
        : persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch {
    try {
      db = initializeFirestore(app, {
        localCache: memoryLocalCache(),
      });
    } catch {
      db = getFirestore(app);
    }
  }

  if (isEmulatorMode()) {
    const authPort = Number(nonEmptyEnv(process.env.NEXT_PUBLIC_AUTH_EMULATOR_PORT, '9099'));
    const firestorePort = Number(
      nonEmptyEnv(process.env.NEXT_PUBLIC_FIRESTORE_EMULATOR_PORT, '8080'),
    );
    const functionsPort = Number(
      nonEmptyEnv(process.env.NEXT_PUBLIC_FUNCTIONS_EMULATOR_PORT, '5001'),
    );

    if (!globalThis.__HMS_AUTH_EMULATOR_CONNECTED__ && !auth.emulatorConfig) {
      try {
        connectAuthEmulator(auth, `http://127.0.0.1:${authPort}`, { disableWarnings: true });
      } catch {
        // Already connected on an existing Auth instance (e.g. Fast Refresh)
      }
      globalThis.__HMS_AUTH_EMULATOR_CONNECTED__ = true;
    }

    if (!globalThis.__HMS_FIRESTORE_EMULATOR_CONNECTED__) {
      try {
        connectFirestoreEmulator(db, '127.0.0.1', firestorePort);
      } catch {
        // Already connected on an existing Firestore instance
      }
      globalThis.__HMS_FIRESTORE_EMULATOR_CONNECTED__ = true;
    }

    if (!globalThis.__HMS_FUNCTIONS_EMULATOR_CONNECTED__) {
      try {
        connectFunctionsEmulator(functions, '127.0.0.1', functionsPort);
      } catch {
        // Already connected on an existing Functions instance
      }
      globalThis.__HMS_FUNCTIONS_EMULATOR_CONNECTED__ = true;
    }

    globalThis.__HMS_EMULATORS_CONNECTED__ = true;
  }

  const recaptchaSiteKey = process.env.NEXT_PUBLIC_RECAPTCHA_V3_SITE_KEY?.trim();
  if (recaptchaSiteKey && !globalThis.__HMS_APP_CHECK_INITIALIZED__) {
    const debugToken = process.env.NEXT_PUBLIC_APP_CHECK_DEBUG_TOKEN?.trim();
    if (debugToken) {
      (globalThis as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN =
        debugToken === 'true' ? true : debugToken;
    }
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
    globalThis.__HMS_APP_CHECK_INITIALIZED__ = true;
  }

  const services = { app, auth, db, functions };
  globalThis.__HMS_FIREBASE_SERVICES__ = services;
  return services;
}
