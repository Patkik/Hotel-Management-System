'use client';

import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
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
  var __HMS_FIREBASE_SERVICES__: FirebaseClientServices | undefined;
}

export function isFirebaseConfigured(): boolean {
  return (
    process.env.NEXT_PUBLIC_USE_EMULATORS === 'true' ||
    Boolean(process.env.NEXT_PUBLIC_FIREBASE_API_KEY)
  );
}

export function isLocalSandboxMode(): boolean {
  return !isFirebaseConfigured();
}

export function isEmulatorMode(): boolean {
  return process.env.NEXT_PUBLIC_USE_EMULATORS === 'true' || isLocalSandboxMode();
}

function getFirebaseConfig() {
  return {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? 'demo-api-key',
    authDomain:
      process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? 'demo-hms.firebaseapp.com',
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? 'demo-hms',
    storageBucket:
      process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ?? 'demo-hms.appspot.com',
    messagingSenderId:
      process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? '000000000000',
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? '1:000000000000:web:demo',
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
  const functionsRegion =
    process.env.NEXT_PUBLIC_FIREBASE_FUNCTIONS_REGION ?? 'us-central1';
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

  if (isEmulatorMode() && !globalThis.__HMS_EMULATORS_CONNECTED__) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    connectFunctionsEmulator(functions, '127.0.0.1', 5001);
    globalThis.__HMS_EMULATORS_CONNECTED__ = true;
  }

  const services = { app, auth, db, functions };
  globalThis.__HMS_FIREBASE_SERVICES__ = services;
  return services;
}
