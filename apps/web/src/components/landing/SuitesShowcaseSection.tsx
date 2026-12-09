'use client';

import React, { useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Users } from 'lucide-react';
import { formatPhpFromCentavos, type RoomCategoryDoc } from '@hms/domain';
import { cn } from '@/lib/utils';
import { resolveCategoryVisual } from './landingData';
import { useRevealOnce } from './useLandingMotion';

export interface SuitesShowcaseSectionProps {
  categories: readonly RoomCategoryDoc[];
  stayQueryString: string;
  reducedMotion: boolean;
}

export function SuitesShowcaseSection({
  categories,
  stayQueryString,
  reducedMotion,
}: SuitesShowcaseSectionProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const visible = useRevealOnce(sectionRef, reducedMotion, true);

  return (
    <section
      id="suites"
      ref={sectionRef}
      aria-label="Signature Suite Categories"
      className="mx-auto max-w-7xl space-y-10 px-4 py-16 sm:px-6 lg:px-10 lg:py-20"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#7C531E] dark:text-luxury-gold">
            Room Categories
          </p>
          <h2 className="font-display text-[clamp(1.6rem,1.2rem+1.2vw,2.2rem)] font-bold tracking-tight text-ink text-balance">
            Rooms &amp; Suites at Casa Mabini
          </h2>
          <p className="max-w-[60ch] text-sm leading-relaxed text-ink-muted">
            Every booking holds your room category in flat PHP centavos. Front desk assigns your
            exact room on arrival.
          </p>
        </div>

        <Link
          href={`/book?${stayQueryString}`}
          className="group inline-flex h-10 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-surface px-4 text-xs font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.06)] transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px"
        >
          <span>Check Live Dates</span>
          <ArrowRight
            className="h-3.5 w-3.5 transition-transform duration-200 ease-[var(--ease-out-quart)] motion-safe:group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>
      </div>

      {categories.length === 0 ? (
        <div className="rounded-2xl border border-border-card bg-surface p-8 text-center">
          <p className="font-display text-lg font-bold text-ink">
            Room categories are currently updating
          </p>
          <p className="mx-auto mt-2 max-w-[52ch] text-sm text-ink-muted">
            Check live date availability directly on our reservation page to view open room
            categories and flat PHP rates.
          </p>
          <div className="mt-5">
            <Link
              href={`/book?${stayQueryString}`}
              className="light-sweep inline-flex h-10 items-center justify-center gap-2 rounded-md border border-brand-hover bg-brand px-5 text-xs font-semibold text-white transition-[background-color,transform] duration-150 hover:bg-brand-hover active:translate-y-px"
            >
              <span>Check Live Availability</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-7 md:grid-cols-2">
          {categories.map((category, index) => {
            const isFeatured =
              index === categories.length - 1 && categories.length % 2 === 1;
            const visual = resolveCategoryVisual(category.id, index);

            return (
              <article
                key={category.id}
                style={{
                  animationDelay: reducedMotion ? '0ms' : `${index * 100}ms`,
                }}
                className={cn(
                  'group flex flex-col overflow-hidden rounded-2xl border bg-surface shadow-xs transition-[border-color,box-shadow,transform] duration-300 ease-[var(--ease-out-quart)] hover:border-brand-ink hover:shadow-md',
                  visible ? 'mask-reveal' : 'opacity-0',
                  isFeatured
                    ? 'border-brand ring-1 ring-brand/25 md:col-span-2 md:grid md:grid-cols-12'
                    : 'border-border-card',
                )}
              >
                {/* Category Editorial Visual */}
                <div
                  className={cn(
                    'relative overflow-hidden bg-surface-subtle',
                    isFeatured ? 'aspect-[16/10] md:col-span-5 md:aspect-auto md:min-h-[280px]' : 'aspect-[16/10]',
                  )}
                >
                  <Image
                    src={visual.imageSrc}
                    alt={visual.imageAlt}
                    fill
                    sizes={
                      isFeatured
                        ? '(min-width: 768px) 42vw, 100vw'
                        : '(min-width: 768px) 50vw, 100vw'
                    }
                    className="object-cover object-center transition-transform duration-500 ease-[var(--ease-out-expo)] motion-safe:group-hover:scale-[1.035]"
                  />
                  <div className="absolute left-4 top-4 z-10 flex items-center gap-2">
                    <span className="rounded-md border border-border-card bg-surface/95 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-ink shadow-xs">
                      {visual.caption}
                    </span>
                    {isFeatured ? (
                      <span className="rounded-md border border-brand-hover bg-brand px-2.5 py-1 text-[11px] font-semibold text-white shadow-xs">
                        Flagship Suite
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Category Ledger Body */}
                <div
                  className={cn(
                    'flex flex-1 flex-col justify-between p-6',
                    isFeatured && 'md:col-span-7 md:p-7',
                  )}
                >
                  <div className="space-y-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink-muted tabular-nums">
                          {category.physicalRoomCount}{' '}
                          {category.physicalRoomCount === 1 ? 'Suite' : 'Rooms'}
                        </p>
                        <h3 className="mt-1 font-display text-xl font-bold text-ink">
                          {category.name}
                        </h3>
                      </div>
                    </div>

                    <p className="max-w-[58ch] text-sm leading-relaxed text-ink-muted">
                      {category.description}
                    </p>

                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                      <span className="inline-flex items-center gap-1 rounded-md border border-border-divider bg-surface-subtle px-2.5 py-1 font-medium text-ink tabular-nums">
                        <Users className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />
                        Up to {category.maxGuests} guests
                      </span>
                      {category.amenities.slice(0, 3).map((amenity) => (
                        <span
                          key={amenity}
                          className="rounded-md border border-border-divider bg-surface-subtle px-2.5 py-1 text-ink"
                        >
                          {amenity.replace(/_/g, ' ')}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-border-divider pt-4">
                    <div>
                      <span className="block text-[11px] font-medium uppercase tracking-wide text-ink-muted">
                        Nightly Flat Rate
                      </span>
                      <span className="font-display text-xl font-bold text-brand-ink tabular-nums">
                        {formatPhpFromCentavos(category.baseRateCentavos)}
                      </span>
                    </div>

                    <Link
                      href={`/book?category=${encodeURIComponent(category.id)}&${stayQueryString}`}
                      className={cn(
                        'inline-flex h-10 items-center justify-center gap-1.5 rounded-md border px-4 text-xs font-semibold transition-[background-color,border-color,transform] duration-150 active:translate-y-px',
                        isFeatured
                          ? 'light-sweep border-brand-hover bg-brand text-white shadow-[inset_0_-1px_0_rgba(8,30,38,0.28)] hover:bg-brand-hover'
                          : 'border-border-strong bg-surface-subtle text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14)] hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink',
                      )}
                    >
                      <span>Select Suite</span>
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
