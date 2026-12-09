'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Clock,
  Hotel,
  LayoutGrid,
  LogOut,
  Map as MapIcon,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import { useAuthSession } from '@/hooks/useAuthSession';
import { type LivePropertyData } from '@/hooks/usePropertyLive';
import { useUiStore } from '@/stores/ui';
import { cn, formatShortDate } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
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

  useEffect(() => {
    if (loading) return;
    if (!user || !role) {
      router.replace('/login');
      return;
    }
    if (role === 'housekeeping') {
      router.replace('/hk');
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

  if (loading || !user || !role || role === 'housekeeping') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF9F7] text-sm text-[#4B5563]">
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
      href: '/admin/setup/floor-plan',
      label: 'Floor Plan',
      icon: MapIcon,
      visible: canEditFloorPlan,
    },
    {
      href: '/hk',
      label: 'Housekeeping',
      icon: Sparkles,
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
    <div className="flex min-h-screen bg-[#FAF9F7] text-[#111827]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-[#0F4C5C] focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to main content
      </a>

      {/* Collapsible NavRail: 240px expanded / 64px collapsed */}
      <aside
        aria-label="Primary Sidebar"
        className={cn(
          'flex shrink-0 flex-col border-r border-[#E5E7EB] bg-white transition-[width] duration-150',
          navCollapsed ? 'w-16' : 'w-60',
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-[#E5E7EB] px-3">
          <Link
            href="/admin/front-desk"
            className="flex items-center gap-2.5 overflow-hidden font-semibold text-[#111827]"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#0F4C5C] text-white">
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
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#E5E7EB] bg-white text-[#4B5563] hover:bg-[#F3F4F6] cursor-pointer"
          >
            {navCollapsed ? (
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        <nav aria-label="Staff navigation" className="flex-1 space-y-1 p-2">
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
                  'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-[#0F4C5C] text-white'
                    : 'text-[#374151] hover:bg-[#F3F4F6] hover:text-[#111827]',
                  navCollapsed ? 'justify-center px-0' : '',
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {!navCollapsed ? <span>{item.label}</span> : null}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-[#E5E7EB] p-3">
          {!navCollapsed ? (
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="truncate text-xs font-medium text-[#4B5563]">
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

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* TopBar: 56px */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#E5E7EB] bg-white px-4 lg:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex h-9 w-56 sm:w-72 items-center justify-between rounded-md border border-[#E5E7EB] bg-[#FAF9F7] px-3 text-sm text-[#4B5563] hover:border-[#D1D5DB] cursor-pointer"
            >
              <span className="flex items-center gap-2 truncate">
                <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">Search rooms, guests...</span>
              </span>
              <span className="sr-only">Open command palette</span>
              <kbd
                aria-hidden="true"
                className="hidden sm:inline-block rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 text-[11px] font-medium text-[#4B5563]"
              >
                Ctrl+K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="hidden sm:inline-flex items-center rounded-md border border-[#E5E7EB] bg-[#FAF9F7] px-2.5 py-1 text-xs font-medium text-[#111827] tabular-nums">
              Business Date: {formatShortDate(businessDate)} ({businessDate})
            </span>

            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="secondary"
                  size="sm"
                  className="relative"
                >
                  <Bell className="h-4 w-4" aria-hidden="true" />
                  <span className="sr-only">Operational alerts: </span>
                  <span className="tabular-nums">{alerts.count}</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent>
                <h2 className="text-sm font-semibold text-[#111827]">
                  Operational Alerts
                </h2>
                <p className="mt-0.5 text-xs text-[#4B5563]">
                  Rooms needing housekeeping/attention and active payment holds.
                </p>
                <div className="mt-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between rounded-md border border-[#E5E7EB] bg-[#FAF9F7] px-2.5 py-2">
                    <span>Dirty / Out of Order rooms</span>
                    <span className="tabular-nums font-semibold">
                      {alerts.dirtyRooms.length}
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-md border border-[#E5E7EB] bg-[#FAF9F7] px-2.5 py-2">
                    <span>Active holds awaiting payment</span>
                    <span className="tabular-nums font-semibold">
                      {alerts.activeHolds.length}
                    </span>
                  </div>
                </div>
              </PopoverContent>
            </Popover>

            <Button variant="primary" size="md" onClick={handleNewBookingClick}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>New Booking</span>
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
