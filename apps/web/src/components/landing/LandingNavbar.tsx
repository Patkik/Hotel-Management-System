'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Menu, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { useScrolledPast } from './useLandingMotion';

export interface LandingNavbarProps {
  propertyName: string;
}

function CasaMabiniCrest() {
  return (
    <span
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-brand-hover bg-brand text-white shadow-[inset_0_-1px_0_rgba(8,30,38,0.30),0_2px_6px_rgba(15,76,92,0.22)] transition-transform duration-200 ease-[var(--ease-out-quart)] group-hover:scale-[1.03] sm:h-10 sm:w-10"
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none">
        <path
          d="M7 24V15.5C7 10.5 11 7 16 7C21 7 25 10.5 25 15.5V24"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M11.5 24V16.5C11.5 13.7 13.5 11.75 16 11.75C18.5 11.75 20.5 13.7 20.5 16.5V24"
          stroke="currentColor"
          strokeOpacity="0.8"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <line
          x1="5.5"
          y1="24"
          x2="26.5"
          y2="24"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx="16" cy="17.5" r="1.5" fill="currentColor" />
      </svg>
    </span>
  );
}

const NAV_LINKS = [
  { label: 'Home', href: '#hero-top', isAnchor: true },
  { label: 'Suites', href: '#suites', isAnchor: true },
  { label: 'Transparency', href: '#transparency', isAnchor: true },
  { label: 'Manage Stay', href: '/book', isAnchor: false },
] as const;

export function LandingNavbar({ propertyName }: LandingNavbarProps) {
  const scrolled = useScrolledPast(36);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <header
      className={cn(
        'fixed inset-x-0 top-0 z-40 transition-[background-color,border-color,box-shadow] duration-200 ease-[var(--ease-out-quart)]',
        scrolled || mobileMenuOpen
          ? 'border-b border-border-card bg-surface shadow-[0_6px_20px_-12px_rgba(15,35,42,0.28)]'
          : 'border-b border-transparent bg-canvas/95 lg:bg-transparent',
      )}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:border focus:border-brand-hover focus:bg-brand focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-white focus:shadow-md"
      >
        Skip to main content
      </a>

      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-3 sm:gap-4 sm:px-6 sm:py-3.5 lg:px-10 lg:py-4">
        {/* Brand Crest + Wordmark */}
        <Link
          href="/"
          className="group flex min-w-0 flex-1 items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:outline-offset-2 sm:flex-initial sm:gap-3"
        >
          <CasaMabiniCrest />
          <span className="min-w-0">
            <span className="font-display block truncate text-sm font-bold tracking-tight text-ink sm:text-base">
              {propertyName}
            </span>
            <span className="block truncate text-[10px] font-semibold uppercase tracking-[0.12em] text-[#7C531E] dark:text-luxury-gold sm:text-[11px] sm:tracking-[0.14em]">
              Ermita, Manila · Est. 1938
            </span>
          </span>
        </Link>

        {/* Primary Navigation Landmark (Desktop Editorial Links + Sign In CTA) */}
        <nav
          aria-label="Primary navigation"
          className="flex shrink-0 items-center justify-end gap-2 lg:flex-1 lg:justify-between lg:pl-4 xl:pl-6"
        >
          <div className="hidden items-center gap-0.5 lg:flex">
            {NAV_LINKS.map((item) =>
              item.isAnchor ? (
                <a
                  key={item.href}
                  href={item.href}
                  className="nav-link-underline inline-flex h-9 items-center rounded-md px-2.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-muted transition-colors duration-150 hover:text-brand-ink focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:outline-offset-2 xl:text-xs"
                >
                  {item.label}
                </a>
              ) : (
                <Link
                  key={item.href}
                  href={item.href}
                  className="nav-link-underline inline-flex h-9 items-center rounded-md px-2.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-muted transition-colors duration-150 hover:text-brand-ink focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:outline-offset-2 xl:text-xs"
                >
                  {item.label}
                </Link>
              ),
            )}
          </div>

          <Link
            href="/login"
            className="light-sweep inline-flex h-9 shrink-0 items-center justify-center rounded-md border border-brand-hover bg-brand px-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-white shadow-[inset_0_-1px_0_rgba(8,30,38,0.28),0_4px_14px_rgba(15,35,42,0.22)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:bg-brand-hover active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:outline-offset-2 sm:h-10 sm:px-4 sm:text-xs sm:tracking-[0.1em]"
          >
            Staff Sign In
          </Link>
        </nav>

        {/* Utility Controls: Theme Toggle + Mobile Menu Toggle */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <ThemeToggle
            compact
            className="h-9 w-9 bg-surface shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_4px_12px_rgba(15,35,42,0.16)] sm:h-10 sm:w-10"
          />

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-controls="landing-mobile-menu"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border-strong bg-surface text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.08)] transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover active:translate-y-px sm:h-10 sm:w-10 lg:hidden cursor-pointer"
          >
            {mobileMenuOpen ? (
              <X className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Menu className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Responsive Mobile Menu Panel */}
      {mobileMenuOpen ? (
        <div
          id="landing-mobile-menu"
          className="border-t border-border-divider bg-surface px-4 py-3 sm:px-6 lg:hidden"
        >
          <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
            {NAV_LINKS.map((item) =>
              item.isAnchor ? (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex min-h-[44px] items-center rounded-md px-3 text-sm font-semibold text-ink transition-colors duration-150 hover:bg-surface-hover hover:text-brand-ink"
                >
                  {item.label}
                </a>
              ) : (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex min-h-[44px] items-center rounded-md px-3 text-sm font-semibold text-ink transition-colors duration-150 hover:bg-surface-hover hover:text-brand-ink"
                >
                  {item.label}
                </Link>
              ),
            )}
          </nav>
        </div>
      ) : null}
    </header>
  );
}
