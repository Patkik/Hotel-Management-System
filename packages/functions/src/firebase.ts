if (
  process.env.FUNCTIONS_EMULATOR === 'true' ||
  Boolean(process.env.FIRESTORE_EMULATOR_HOST)
) {
  const existing = process.env.NO_PROXY ?? process.env.no_proxy ?? '';
  const parts = new Set(
    existing
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  parts.add('127.0.0.1');
  parts.add('localhost');
  parts.add('169.254.169.254');
  parts.add('metadata.google.internal');
  const merged = [...parts].join(',');
  process.env.NO_PROXY = merged;
  process.env.no_proxy = merged;
  delete process.env.http_proxy;
  delete process.env.https_proxy;
  delete process.env.HTTP_PROXY;
  delete process.env.HTTPS_PROXY;
}

import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';

const app = getApps().length > 0 ? getApp() : initializeApp();

export const db = getFirestore(app);
export const auth = getAuth(app);
export { FieldValue, Timestamp };
