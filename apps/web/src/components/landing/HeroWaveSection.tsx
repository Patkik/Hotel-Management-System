'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import { DEFAULT_PROPERTY_RECEIPT_HEADER, formatPhpFromCentavos } from '@hms/domain';
import { cn } from '@/lib/utils';
import { HERO_HIGHLIGHT_SLIDES } from './landingData';
import { HeroBookingBar } from './HeroBookingBar';
import { useHeroParallax } from './useLandingMotion';

export interface HeroWaveSectionProps {
  checkInTime: string;
  checkOutTime: string;
  startingRatePhp: number;
  reducedMotion: boolean;
  todayManila: string;
  stayCheckIn: string;
  stayCheckOut: string;
  stayAdults: number;
  stayChildren: number;
  stayQueryString: string;
  onDatesConfirm: (nextCheckIn: string, nextCheckOut: string) => void;
  onAdultsChange: (nextAdults: number) => void;
  onChildrenChange: (nextChildren: number) => void;
}

export function HeroWaveSection({
  checkInTime,
  checkOutTime,
  startingRatePhp,
  reducedMotion,
  todayManila,
  stayCheckIn,
  stayCheckOut,
  stayAdults,
  stayChildren,
  stayQueryString,
  onDatesConfirm,
  onAdultsChange,
  onChildrenChange,
}: HeroWaveSectionProps) {
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [slideDirection, setSlideDirection] = useState<'next' | 'prev'>('next');
  const parallaxOffset = useHeroParallax(reducedMotion, 20);

  const slideCount = HERO_HIGHLIGHT_SLIDES.length;
  const activeSlide = HERO_HIGHLIGHT_SLIDES[activeSlideIndex]!;

  const goNext = () => {
    setSlideDirection('next');
    setActiveSlideIndex((prev) => (prev + 1) % slideCount);
  };

  const goPrev = () => {
    setSlideDirection('prev');
    setActiveSlideIndex((prev) => (prev - 1 + slideCount) % slideCount);
  };

  const goTo = (nextIndex: number) => {
    setSlideDirection(nextIndex >= activeSlideIndex ? 'next' : 'prev');
    setActiveSlideIndex(nextIndex);
  };

  const progressScale = (activeSlideIndex + 1) / slideCount;

  return (
    <section
      id="hero-top"
      aria-label="Casa Mabini Boutique Hotel introduction"
      className="relative overflow-x-clip border-b border-border-divider bg-canvas pt-20 lg:min-h-[min(100svh,780px)] lg:pt-0"
    >
      {/* Desktop Right-Side Wave-Masked Editorial Photography Stage */}
      <div className="relative hidden lg:block lg:absolute lg:inset-y-0 lg:right-0 lg:w-[54%] xl:w-[55%] lg:overflow-hidden">
        <div
          data-testid="hero-parallax-frame"
          style={{
            transform: reducedMotion
              ? 'none'
              : `translate3d(0, ${parallaxOffset}px, 0)`,
          }}
          className="relative h-full w-full transition-transform duration-150 ease-out"
        >
          {HERO_HIGHLIGHT_SLIDES.map((slide, index) => {
            const isActive = index === activeSlideIndex;
            return (
              <div
                key={slide.id}
                aria-hidden={!isActive}
                className={cn(
                  'absolute inset-0 transition-[opacity,transform] duration-700 ease-[var(--ease-out-expo)]',
                  isActive
                    ? 'z-10 opacity-100 scale-100'
                    : 'z-0 pointer-events-none opacity-0 scale-[1.035]',
                )}
              >
                <Image
                  src={slide.imageSrc}
                  alt={slide.imageAlt}
                  fill
                  priority={index === 0}
                  sizes="(min-width: 1024px) 55vw, 100vw"
                  className={cn(
                    'object-cover object-center',
                    isActive && !reducedMotion && 'hero-photo-settle',
                  )}
                />
              </div>
            );
          })}

          {/* Subtle top-edge tonal vignette for crisp top-right navigation framing */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-10 h-32 bg-gradient-to-b from-[#0C1D24]/35 to-transparent"
          />
        </div>

        {/* Unified Organic S-Curve & Bottom Wave Mask + Animated Brass Contour */}
        <svg
          data-testid="hero-wave-divider"
          viewBox="0 0 1000 800"
          preserveAspectRatio="none"
          aria-hidden="true"
          className="pointer-events-none absolute -inset-px z-20 h-[calc(100%+2px)] w-[calc(100%+2px)]"
        >
          <path
            d="M 0 0 L 155 0 C 265 140, 260 285, 175 430 C 102 555, 130 695, 255 744 C 415 806, 610 755, 760 706 C 860 672, 932 688, 1000 726 L 1000 800 L 0 800 Z"
            fill="var(--hms-canvas)"
          />
          <path
            d="M 155 0 C 265 140, 260 285, 175 430 C 102 555, 130 695, 255 744 C 415 806, 610 755, 760 706 C 860 672, 932 688, 1000 726"
            fill="none"
            stroke="var(--hms-luxury-gold)"
            strokeOpacity="0.62"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            className="line-draw"
          />
        </svg>

        {/* Bottom-Right Architectural Corner Accent Tab (Ermita Teal + Brass Hairline) */}
        <div
          data-testid="hero-corner-accent"
          className="pointer-events-none absolute bottom-0 right-0 z-30 flex h-[112px] w-[160px] flex-col items-end justify-end overflow-hidden bg-brand px-5 pb-4 text-right text-white shadow-[-6px_0_24px_rgba(15,35,42,0.22)]"
          style={{
            clipPath: 'polygon(14% 0%, 100% 28%, 100% 100%, 0% 100%)',
          }}
        >
          <span className="mb-1.5 h-px w-8 bg-white/55" aria-hidden="true" />
          <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/90">
            Starting Nightly
          </span>
          <span className="font-display mt-0.5 text-lg font-bold tracking-tight text-white tabular-nums">
            {formatPhpFromCentavos(startingRatePhp * 100)}
          </span>
        </div>
      </div>

      {/* Main Content Grid (Left Editorial Column + Bridging Search Bar) */}
      <div className="relative z-20 mx-auto max-w-7xl px-4 pb-10 pt-4 sm:px-6 sm:pb-12 lg:flex lg:min-h-[min(100svh,780px)] lg:flex-col lg:justify-between lg:px-10 lg:pb-10 lg:pt-28">
        <div className="lg:max-w-[49%] xl:max-w-[47%]">
          {/* Ermita Location Rule */}
          <div
            className="landing-fade-up flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.16em] text-[#7C531E] dark:text-luxury-gold"
            style={{ animationDelay: '0ms' }}
          >
            <span className="h-px w-7 bg-luxury-gold" aria-hidden="true" />
            <span>1420 A. Mabini St., Ermita · Manila 1000</span>
          </div>

          {/* Editorial Bitter Display Headline */}
          <h1 className="font-display mt-5 text-[clamp(2.15rem,1.45rem+2.5vw,3.55rem)] leading-[1.08] tracking-tight text-balance">
            <span className="block overflow-hidden pb-1">
              <span
                className="kinetic-reveal block font-normal italic text-ink"
                style={{ animationDelay: '40ms' }}
              >
                Quiet Rooms on
              </span>
            </span>{' '}
            <span className="block overflow-hidden pb-1">
              <span
                className="kinetic-reveal block font-bold text-brand-ink"
                style={{ animationDelay: '150ms' }}
              >
                A. Mabini Since 1938.
              </span>
            </span>
          </h1>

          {/* Concise Flat-PHP Description */}
          <p
            className="landing-fade-up mt-4 max-w-[50ch] text-base leading-relaxed text-ink-muted"
            style={{ animationDelay: '180ms' }}
          >
            Fourteen timber-framed rooms in Ermita, booked by category at flat Philippine peso
            rates. Settle through PayMongo QR Ph, GCash, Maya, or card (check-in {checkInTime},
            check-out {checkOutTime}).
          </p>

          {/* Overlapping Floating Booking Search Bar */}
          <div className="mt-7 lg:mt-8">
            <HeroBookingBar
              todayManila={todayManila}
              stayCheckIn={stayCheckIn}
              stayCheckOut={stayCheckOut}
              stayAdults={stayAdults}
              stayChildren={stayChildren}
              stayQueryString={stayQueryString}
              onDatesConfirm={onDatesConfirm}
              onAdultsChange={onAdultsChange}
              onChildrenChange={onChildrenChange}
            />
          </div>

          {/* Mobile / Tablet Curved Hero Photo Showcase */}
          <div className="mt-7 overflow-hidden rounded-2xl border border-border-card bg-surface shadow-md lg:hidden">
            <div className="relative aspect-[16/10] w-full overflow-hidden">
              {HERO_HIGHLIGHT_SLIDES.map((slide, index) => {
                const isActive = index === activeSlideIndex;
                return (
                  <div
                    key={slide.id}
                    aria-hidden={!isActive}
                    className={cn(
                      'absolute inset-0 transition-[opacity,transform] duration-600 ease-[var(--ease-out-expo)]',
                      isActive
                        ? 'z-10 opacity-100 scale-100'
                        : 'z-0 pointer-events-none opacity-0 scale-[1.03]',
                    )}
                  >
                    <Image
                      src={slide.imageSrc}
                      alt={slide.imageAlt}
                      fill
                      priority={index === 0}
                      sizes="100vw"
                      className="object-cover object-center"
                    />
                  </div>
                );
              })}

              <svg
                viewBox="0 0 600 44"
                preserveAspectRatio="none"
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 -bottom-px z-20 h-8 w-full"
              >
                <path
                  d="M 0 44 L 0 18 C 165 44, 385 0, 600 26 L 600 44 Z"
                  fill="var(--hms-surface)"
                />
              </svg>
            </div>
            <div className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
              <span className="font-semibold text-ink">{activeSlide.badge}</span>
              <span className="font-bold text-brand-ink tabular-nums">
                From {formatPhpFromCentavos(startingRatePhp * 100)} / night
              </span>
            </div>
          </div>

          {/* Lower-Left "Discover More" Interactive Story Carousel */}
          <div
            data-testid="hero-discover-carousel"
            className="landing-fade-up mt-8 flex flex-col gap-4 border-t border-border-divider pt-6 sm:flex-row sm:items-start sm:justify-between lg:mt-10"
            style={{ animationDelay: '300ms' }}
          >
            <div className="min-w-0 flex-1 space-y-1.5" aria-live="polite">
              <p className="font-display text-sm font-semibold italic text-ink">
                Discover More
              </p>
              <div
                key={activeSlide.id}
                className={
                  slideDirection === 'next' ? 'discover-slide-next' : 'discover-slide-prev'
                }
              >
                <p
                  data-testid="hero-discover-title"
                  className="text-sm font-bold text-brand-ink"
                >
                  {activeSlide.title}
                </p>
                <p className="mt-1 max-w-[38ch] text-xs leading-relaxed text-ink-muted">
                  {activeSlide.description}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 flex-col items-start gap-3 sm:items-end">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={goPrev}
                  aria-label="Previous property highlight"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-border-strong bg-surface text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.08)] transition-[background-color,border-color,color,transform] duration-150 hover:border-brand-hover hover:bg-brand hover:text-white active:scale-95 cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={goNext}
                  aria-label="Next property highlight"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-brand-hover bg-brand text-white shadow-[inset_0_-1px_0_rgba(8,30,38,0.28),0_2px_6px_rgba(15,76,92,0.24)] transition-[background-color,border-color,transform] duration-150 hover:bg-brand-hover active:scale-95 cursor-pointer"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="flex items-center gap-3">
                <span className="text-xs font-bold tracking-wider text-ink-muted tabular-nums">
                  {activeSlide.indexLabel} / 0{slideCount}
                </span>
                <div className="flex items-center gap-0.5" role="group" aria-label="Highlight slides">
                  {HERO_HIGHLIGHT_SLIDES.map((slide, idx) => {
                    const isCurrent = idx === activeSlideIndex;
                    return (
                      <button
                        key={slide.id}
                        type="button"
                        onClick={() => goTo(idx)}
                        aria-label={`Show highlight ${idx + 1} of ${slideCount}: ${slide.title}`}
                        aria-current={isCurrent ? 'true' : undefined}
                        className="inline-flex h-8 min-w-[28px] items-center justify-center rounded-full px-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:outline-offset-1"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'block h-2.5 rounded-full border transition-[background-color,border-color,transform] duration-200 ease-[var(--ease-out-quart)]',
                            isCurrent
                              ? 'w-7 border-brand-hover bg-brand'
                              : 'w-2.5 border-border-strong bg-surface-subtle hover:border-brand-ink',
                          )}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* GPU scaleX progress bar */}
              <div
                aria-hidden="true"
                className="h-0.5 w-28 overflow-hidden rounded-full bg-border-divider"
              >
                <div
                  className="h-full w-full origin-left bg-brand transition-transform duration-300 ease-[var(--ease-out-quint)]"
                  style={{ transform: `scaleX(${progressScale})` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Bottom-Left Heritage Utility & Trust Strip */}
        <div
          className="landing-fade-up mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-ink-muted lg:mt-8 lg:max-w-[46%]"
          style={{ animationDelay: '360ms' }}
        >
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 text-brand-ink" aria-hidden="true" />
            <span>PayMongo Checkout &amp; QR Ph</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 text-brand-ink" aria-hidden="true" />
            <span>Flat PHP Official Receipts</span>
          </span>
          <a
            href={`tel:${DEFAULT_PROPERTY_RECEIPT_HEADER.phone.replace(/[^+\d]/g, '')}`}
            className="inline-flex items-center gap-1.5 font-semibold text-ink transition-colors duration-150 hover:text-brand-ink tabular-nums"
          >
            <Phone className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />
            <span>{DEFAULT_PROPERTY_RECEIPT_HEADER.phone}</span>
          </a>
        </div>
      </div>
    </section>
  );
}
