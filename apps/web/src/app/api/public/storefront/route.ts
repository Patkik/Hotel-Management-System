import { unstable_cache } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';
import { DEFAULT_PROPERTY_ID, nightsOf } from '@hms/domain';

class UpstreamSnapshotError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function resolveFunctionsBaseUrl(): string {
  if (process.env.HMS_FUNCTIONS_BASE_URL) {
    return process.env.HMS_FUNCTIONS_BASE_URL.replace(/\/$/, '');
  }
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'demo-hms';
  const region = process.env.NEXT_PUBLIC_FIREBASE_FUNCTIONS_REGION || 'us-central1';
  if (process.env.NEXT_PUBLIC_USE_EMULATORS === 'true') {
    return `http://127.0.0.1:5001/${projectId}/${region}`;
  }
  return `https://${region}-${projectId}.cloudfunctions.net`;
}

async function fetchStorefrontSnapshotCached(
  propertyId: string,
  checkIn: string,
  checkOut: string,
) {
  const revalidateSeconds = process.env.NEXT_PUBLIC_USE_EMULATORS === 'true' ? 1 : 20;
  const cachedFn = unstable_cache(
    async () => {
      const baseUrl = resolveFunctionsBaseUrl();
      const targetUrl =
        `${baseUrl}/getPublicStorefrontSnapshot` +
        `?propertyId=${encodeURIComponent(propertyId)}` +
        `&checkIn=${encodeURIComponent(checkIn)}` +
        `&checkOut=${encodeURIComponent(checkOut)}`;

      const upstream = await fetch(targetUrl, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });

      if (!upstream.ok) {
        let message = `Upstream storefront error (${upstream.status})`;
        try {
          const errJson = (await upstream.json()) as { error?: string };
          if (errJson?.error) message = errJson.error;
        } catch {
          // ignore non-json error body
        }
        throw new UpstreamSnapshotError(upstream.status, message);
      }

      return upstream.json();
    },
    ['public-storefront', propertyId, checkIn, checkOut],
    {
      revalidate: revalidateSeconds,
      tags: ['public-storefront', `storefront:${propertyId}`],
    },
  );

  return cachedFn();
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const propertyId = (params.get('propertyId') ?? DEFAULT_PROPERTY_ID).trim() || DEFAULT_PROPERTY_ID;
  const checkIn = (params.get('checkIn') ?? '').trim();
  const checkOut = (params.get('checkOut') ?? '').trim();

  try {
    nightsOf(checkIn, checkOut);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid checkIn/checkOut range' },
      { status: 400 },
    );
  }

  try {
    const data = await fetchStorefrontSnapshotCached(propertyId, checkIn, checkOut);
    return NextResponse.json(data, {
      status: 200,
      headers: {
        'Cache-Control': 'public, max-age=15, s-maxage=20, stale-while-revalidate=30',
      },
    });
  } catch (err) {
    if (err instanceof UpstreamSnapshotError) {
      return NextResponse.json(
        { error: err.message },
        { status: err.status === 400 || err.status === 404 ? err.status : 502 },
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load storefront availability' },
      { status: 502 },
    );
  }
}
