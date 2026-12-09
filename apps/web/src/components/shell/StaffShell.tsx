'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BedDouble,
  Bell,
  Briefcase,
  CalendarHeart,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  ConciergeBell,
  Flower2,
  Globe,
  Hotel,
  LayoutGrid,
  LogOut,
  Map as MapIcon,
  Menu,
  Package,
  Plus,
  Search,
  Settings,
  Sparkles,
  TrendingUp,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { useAuthSession } from '@/hooks/useAuthSession';
import { type LivePropertyData } from '@/hooks/usePropertyLive';
import { useUiStore } from '@/stores/ui';
import { cn, formatShortDate } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { LocaleToggle } from '@/components/i18n/LocaleProvider';
import { BrownoutBanner } from './BrownoutBanner';
import { CommandPalette } from './CommandPalette';

interface StaffShellProps {
  liveData: LivePropertyData;
  onNewBooking?: () => void;
  onSelectRoom?: (roomId: string) => void;
  onSelectBooking?: (bookingId: string) => void;
  children: React.ReactNode;
}

export function StaffShell({
  liveData,
  onNewBooking,
  onSelectRoom,
  onSelectBooking,
  children,
}: StaffShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, role, loading, signOut } = useAuthSession();
  const { navCollapsed, toggleNavCollapsed } = useUiStore();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (loading) return;
    if (!user || !role) {
      router.replace('/login');
      return;
    }
    if (role === 'housekeeping') {
      router.replace('/hk');
      return;
    }
    if (role === 'fnb') {
      router.replace('/fnb');
    }
  }, [loading, role, router, user]);

  const canEditFloorPlan = role === 'owner' || role === 'admin';

  const alerts = useMemo(() => {
    const dirtyRooms = liveData.rooms.filter(
      (r) =>
        r.housekeepingStatus === 'dirty' ||
        r.housekeepingStatus === 'out_of_order',
    );
    const activeHolds = liveData.holds.filter((h) => h.status === 'active');
    return {
      dirtyRooms,
      activeHolds,
      count: dirtyRooms.length + activeHolds.length,
    };
  }, [liveData.holds, liveData.rooms]);

  if (loading || !user || !role || role === 'housekeeping' || role === 'fnb') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas text-sm text-ink-muted">
        Loading hotel workspace...
      </div>
    );
  }

  const businessDate = liveData.property?.businessDate ?? '2026-12-07';

  const navItems = [
    {
      href: '/admin/front-desk',
      label: 'Front Desk',
      icon: LayoutGrid,
      visible: true,
    },
    {
      href: '/admin/holds',
      label: 'Holds',
      icon: Clock,
      visible: true,
    },
    {
      href: '/admin/fnb',
      label: 'Café & F&B',
      icon: UtensilsCrossed,
      visible: true,
    },
    {
      href: '/admin/guests',
      label: 'Guests CRM',
      icon: Users,
      visible: true,
    },
    {
      href: '/admin/groups',
      label: 'Group Blocks',
      icon: Briefcase,
      visible: true,
    },
    {
      href: '/admin/concierge',
      label: 'Concierge & Bell',
      icon: ConciergeBell,
      visible: true,
    },
    {
      href: '/admin/channels',
      label: 'Channels & Promos',
      icon: Globe,
      visible: true,
    },
    {
      href: '/admin/events',
      label: 'Events & BEO',
      icon: CalendarHeart,
      visible: true,
    },
    {
      href: '/admin/spa',
      label: 'Spa & Wellness',
      icon: Flower2,
      visible: true,
    },
    {
      href: '/admin/stockroom',
      label: 'Stockroom',
      icon: Package,
      visible: true,
    },
    {
      href: '/admin/setup/categories',
      label: 'Room Categories',
      icon: BedDouble,
      visible: canEditFloorPlan,
    },
    {
      href: '/admin/setup/floor-plan',
      label: 'Floor Plan',
      icon: MapIcon,
      visible: canEditFloorPlan,
    },
    {
      href: '/admin/housekeeping',
      label: 'Housekeeping',
      icon: Sparkles,
      visible: true,
    },
    {
      href: '/admin/revenue',
      label: 'Revenue',
      icon: TrendingUp,
      visible: true,
    },
    {
      href: '/admin/audit',
      label: 'Night Audit',
      icon: ClipboardCheck,
      visible: true,
    },
    {
      href: '/admin/settings',
      label: 'Settings & Muster',
      icon: Settings,
      visible: true,
    },
  ].filter((item) => item.visible);

  const handleNewBookingClick = () => {
    if (onNewBooking) {
      onNewBooking();
    } else {
      router.push('/admin/front-desk?drawer=new');
    }
  };

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-brand focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      {/* Collapsible Desktop NavRail: 240px expanded / 64px collapsed */}
      <aside
        aria-label="Primary Sidebar"
        className={cn(
          'hidden md:flex shrink-0 flex-col border-r border-border-card bg-surface transition-[width] duration-150',
          navCollapsed ? 'w-16' : 'w-60',
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-border-divider px-3">
          <Link
            href="/admin/front-desk"
            className="flex items-center gap-2.5 overflow-hidden font-semibold text-ink"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand text-white">
              <Hotel className="h-4 w-4" aria-hidden="true" />
            </span>
            {!navCollapsed ? (
              <span className="truncate text-sm">Casa Mabini</span>
            ) : null}
          </Link>

          <button
            type="button"
            onClick={toggleNavCollapsed}
            aria-label={navCollapsed ? 'Expand navigation' : 'Collapse navigation'}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border-strong bg-surface-subtle text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.06)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:bg-surface-hover hover:border-brand-ink hover:text-brand-ink active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer"
          >
            {navCollapsed ? (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        <nav aria-label="Staff navigation" className="flex-1 space-y-1 overflow-y-auto p-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                title={navCollapsed ? item.label : undefined}
                className={cn(
                  'flex items-center gap-2.5 rounded-md border px-3 py-2 text-sm font-semibold transition-[background-color,border-color,box-shadow,transform] duration-150',
                  active
                    ? 'border-brand-hover bg-brand text-white shadow-xs'
                    : 'border-transparent text-ink hover:border-border-card hover:bg-surface-subtle',
                  navCollapsed ? 'justify-center px-0' : '',
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!navCollapsed ? <span>{item.label}</span> : null}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-border-divider p-3">
          {!navCollapsed ? (
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="truncate text-xs font-medium text-ink-muted">
                Role: {role.replace('_', ' ')}
              </span>
              <Badge variant="brand">{liveData.property?.currency ?? 'PHP'}</Badge>
            </div>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void signOut().then(() => router.replace('/login'));
            }}
            className={cn('w-full', navCollapsed ? 'px-0' : '')}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span className={navCollapsed ? 'sr-only' : undefined}>Sign out</span>
          </Button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer (< md) */}
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent side="left" className="flex w-72 flex-col p-0">
          <SheetHeader className="px-4 py-4 pr-12">
            <SheetTitle className="flex items-center gap-2.5 text-base">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand text-white">
                <Hotel className="h-4 w-4" aria-hidden="true" />
              </span>
              <span>Casa Mabini</span>
            </SheetTitle>
            <SheetDescription className="text-xs">
              Front Desk &amp; Operations
            </SheetDescription>
          </SheetHeader>

          <nav aria-label="Mobile staff navigation" className="flex-1 space-y-1 overflow-y-auto p-3">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setMobileNavOpen(false)}
                  className={cn(
                    'flex items-center gap-2.5 rounded-md border px-3 py-2.5 text-sm font-semibold transition-[background-color,border-color,box-shadow,transform] duration-150',
                    active
                      ? 'border-brand-hover bg-brand text-white shadow-xs'
                      : 'border-transparent text-ink hover:border-border-card hover:bg-surface-subtle',
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="space-y-3 border-t border-border-divider p-4">
            <div className="rounded-md border border-border-card bg-surface-subtle px-3 py-2 text-xs font-medium text-ink tabular-nums">
              Business Date: {formatShortDate(businessDate)} ({businessDate})
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-medium text-ink-muted">
                Role: {role.replace('_', ' ')}
              </span>
              <Badge variant="brand">{liveData.property?.currency ?? 'PHP'}</Badge>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setMobileNavOpen(false);
                void signOut().then(() => router.replace('/login'));
              }}
              className="w-full"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sign out</span>
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* TopBar: 56px */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 sm:gap-3 border-b border-border-card bg-surface px-3 sm:px-4 lg:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="md:hidden inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border-strong bg-surface-subtle text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.06)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex h-9 min-w-0 flex-1 sm:flex-none sm:w-72 items-center justify-between rounded-md border border-border-strong bg-surface-subtle px-2.5 sm:px-3 text-sm font-medium text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.06)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:border-brand-ink hover:bg-surface hover:text-brand-ink active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer"
            >
              <span className="flex min-w-0 items-center gap-2 truncate">
                <Search className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                <span className="truncate">Search rooms, guests...</span>
              </span>
              <span className="sr-only">Open command palette</span>
              <kbd
                aria-hidden="true"
                className="hidden sm:inline-block shrink-0 rounded border border-border-card bg-surface px-1.5 py-0.5 text-[11px] font-medium text-ink-muted"
              >
                Ctrl+K
              </kbd>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <span className="hidden xl:inline-flex items-center rounded-md border border-border-card bg-surface-subtle px-2.5 py-1 text-xs font-medium text-ink tabular-nums">
              Business Date: {formatShortDate(businessDate)} ({businessDate})
            </span>

            <LocaleToggle />
            <ThemeToggle />

            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="secondary"
                  size="sm"
                  className="relative px-2.5 sm:px-3.5"
                >
                  <Bell className="h-4 w-4" aria-hidden="true" />
                  <span className="sr-only">Operational alerts: </span>
                  <span className="tabular-nums">{alerts.count}</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent>
                <h2 className="text-sm font-semibold text-ink">
                  Operational Alerts
                </h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Rooms needing housekeeping/attention and active payment holds.
                </p>
                <div className="mt-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between rounded-md border border-border-card bg-surface-subtle px-2.5 py-2 text-ink">
                    <span>Dirty / Out of Order rooms</span>
                    <span className="tabular-nums font-semibold">
                      {alerts.dirtyRooms.length}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-md border border-border-card bg-surface-subtle px-2.5 py-2 text-ink">
                    <span>Active holds awaiting payment</span>
                    <span className="tabular-nums font-semibold">
                      {alerts.activeHolds.length}
                    </span>
                  </div>
                </div>
              </PopoverContent>
            </Popover>

            <Button
              variant="primary"
              size="md"
              onClick={handleNewBookingClick}
              className="h-9 sm:h-10 px-2.5 sm:px-4"
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">New Booking</span>
              <span aria-hidden="true" className="sm:hidden">New</span>
            </Button>
          </div>
        </header>

        <BrownoutBanner
          isFromCache={liveData.isFromCache}
          isOffline={liveData.isOffline}
          syncError={liveData.syncError}
        />

        <main id="main-content" className="flex-1 overflow-x-hidden p-4 lg:p-6">
          {children}
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        rooms={liveData.rooms}
        bookings={liveData.bookings}
        canEditFloorPlan={canEditFloorPlan}
        onSelectRoom={(roomId) => {
          if (onSelectRoom) {
            onSelectRoom(roomId);
          } else {
            router.push(`/admin/front-desk?drawer=room:${roomId}`);
          }
        }}
        onSelectBooking={(bookingId) => {
          if (onSelectBooking) {
            onSelectBooking(bookingId);
          } else {
            router.push(`/admin/front-desk?drawer=booking:${bookingId}`);
          }
        }}
        onNewBooking={handleNewBookingClick}
      />
    </div>
  );
}
