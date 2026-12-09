import crypto from 'node:crypto';
import { revalidateTag } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';
import { DEFAULT_PROPERTY_ID } from '@hms/domain';

function isValidPropertyId(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= 128 &&
    !value.includes('/') &&
    !value.includes('\\') &&
    value !== '.' &&
    value !== '..'
  );
}

function timingSafeSecretEquals(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  const isEmulator =
    process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS === 'true' ||
    Boolean(process.env.FIRESTORE_EMULATOR_HOST);

  if (!isEmulator) {
    const expectedSecret = process.env.STOREFRONT_REVALIDATE_SECRET ?? '';
    const providedSecret = request.headers.get('x-revalidate-secret') ?? '';
    if (!expectedSecret || !timingSafeSecretEquals(expectedSecret, providedSecret)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  let propertyId = DEFAULT_PROPERTY_ID;
  try {
    const body = (await request.json()) as { propertyId?: unknown };
    if (typeof body?.propertyId === 'string' && body.propertyId.trim().length > 0) {
      const candidate = body.propertyId.trim();
      if (!isValidPropertyId(candidate)) {
        return NextResponse.json({ error: 'Invalid propertyId' }, { status: 400 });
      }
      propertyId = candidate;
    }
  } catch {
    // default propertyId
  }

  revalidateTag(`storefront:${propertyId}`);
  return NextResponse.json({ revalidated: true, propertyId });
}
