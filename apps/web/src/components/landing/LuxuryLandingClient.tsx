'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  addDays,
  DEFAULT_PROPERTY_RECEIPT_HEADER,
  type RoomCategoryDoc,
} from '@hms/domain';
import { BoutiqueMetricsStrip } from './BoutiqueMetricsStrip';
import { HeroWaveSection } from './HeroWaveSection';
import { LandingNavbar } from './LandingNavbar';
import { SuitesShowcaseSection } from './SuitesShowcaseSection';
import { TransparentFolioSection } from './TransparentFolioSection';
import { usePrefersReducedMotion } from './useLandingMotion';

function getManilaToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export interface LuxuryLandingClientProps {
  initialCategories: RoomCategoryDoc[];
  propertyName?: string;
  checkInTime?: string;
  checkOutTime?: string;
}

export function LuxuryLandingClient({
  initialCategories,
  propertyName = DEFAULT_PROPERTY_RECEIPT_HEADER.propertyName,
  checkInTime = '14:00',
  checkOutTime = '12:00',
}: LuxuryLandingClientProps) {
  const reducedMotion = usePrefersReducedMotion();

  const todayManila = useMemo(() => getManilaToday(), []);
  const [stayCheckIn, setStayCheckIn] = useState(todayManila);
  const [stayCheckOut, setStayCheckOut] = useState(() => addDays(todayManila, 2));
  const [stayAdults, setStayAdults] = useState(2);
  const [stayChildren, setStayChildren] = useState(0);

  const stayQueryString = useMemo(() => {
    const params = new URLSearchParams({
      checkIn: stayCheckIn,
      checkOut: stayCheckOut,
      adults: String(stayAdults),
      children: String(stayChildren),
    });
    return params.toString();
  }, [stayAdults, stayCheckIn, stayCheckOut, stayChildren]);

  const handleDatesConfirm = (nextCheckIn: string, nextCheckOut: string) => {
    setStayCheckIn(nextCheckIn);
    setStayCheckOut(nextCheckOut);
  };

  const sortedCategories = useMemo(
    () => [...initialCategories].sort((a, b) => a.sortOrder - b.sortOrder),
    [initialCategories],
  );

  const totalAccommodations = useMemo(() => {
    const sum = sortedCategories.reduce(
      (acc, c) => acc + (c.physicalRoomCount > 0 ? c.physicalRoomCount : 0),
      0,
    );
    return sum > 0 ? sum : 14;
  }, [sortedCategories]);

  const startingRatePhp = useMemo(() => {
    if (sortedCategories.length === 0) return 2800;
    const minCentavos = Math.min(...sortedCategories.map((c) => c.baseRateCentavos));
    return Math.max(1, Math.round(minCentavos / 100));
  }, [sortedCategories]);

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <LandingNavbar propertyName={propertyName} />

      <main id="main-content">
        <HeroWaveSection
          checkInTime={checkInTime}
          checkOutTime={checkOutTime}
          startingRatePhp={startingRatePhp}
          reducedMotion={reducedMotion}
          todayManila={todayManila}
          stayCheckIn={stayCheckIn}
          stayCheckOut={stayCheckOut}
          stayAdults={stayAdults}
          stayChildren={stayChildren}
          stayQueryString={stayQueryString}
          onDatesConfirm={handleDatesConfirm}
          onAdultsChange={setStayAdults}
          onChildrenChange={setStayChildren}
        />

        <BoutiqueMetricsStrip
          totalAccommodations={totalAccommodations}
          categoryCount={sortedCategories.length || 3}
          startingRatePhp={startingRatePhp}
          reducedMotion={reducedMotion}
        />

        <SuitesShowcaseSection
          categories={sortedCategories}
          stayQueryString={stayQueryString}
          reducedMotion={reducedMotion}
        />

        <TransparentFolioSection
          stayQueryString={stayQueryString}
          reducedMotion={reducedMotion}
        />
      </main>

      <footer className="border-t border-border-card bg-canvas">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-4 px-4 py-8 text-xs text-ink-muted sm:flex-row sm:items-center sm:px-6 lg:px-10">
          <div>
            <p className="font-display font-bold text-ink">
              {DEFAULT_PROPERTY_RECEIPT_HEADER.propertyName}
            </p>
            <p className="mt-0.5 tabular-nums">
              {DEFAULT_PROPERTY_RECEIPT_HEADER.address} ·{' '}
              {DEFAULT_PROPERTY_RECEIPT_HEADER.phone} · TIN{' '}
              {DEFAULT_PROPERTY_RECEIPT_HEADER.tin}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5 font-semibold">
            <a href="#hero-top" className="text-ink-muted transition-colors hover:text-brand-ink">
              Back to Top
            </a>
            <Link href="/book" className="text-brand-ink hover:underline">
              Book Direct
            </Link>
            <Link href="/login" className="text-brand-ink hover:underline">
              Staff Sign In
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
