'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  PLACEMENT_TAGS,
  type BookingDoc,
  type MovePricingMode,
  type PlacementTag,
} from '@hms/domain';
import { useAuthSession } from '@/hooks/useAuthSession';
import { propertyQueryKeys, usePropertyLive } from '@/hooks/usePropertyLive';
import { hmsCallables } from '@/lib/callables';
import { useUiStore, type FrontDeskView } from '@/stores/ui';
import {
  cn,
  filterRoomsForBoard,
  getErrorMessage,
  PLACEMENT_TAG_LABELS,
  type KpiFilterValue,
} from '@/lib/utils';
import { StaffShell } from '@/components/shell/StaffShell';
import { Select } from '@/components/ui/select';
import { KpiFilterStrip } from '@/components/front-desk/KpiFilterStrip';
import { FloorPlanMap } from '@/components/front-desk/FloorPlanMap';
import { RoomStatusGrid } from '@/components/front-desk/RoomStatusGrid';
import { TapeChart } from '@/components/front-desk/TapeChart';
import { ArrivalsCheckInDesk } from '@/components/front-desk/ArrivalsCheckInDesk';
import {
  FrontDeskDrawers,
  parseDrawerParam,
  type DrawerState,
} from '@/components/front-desk/FrontDeskDrawers';

function FrontDeskContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const { user, role, propertyId, loading } = useAuthSession();
  const liveData = usePropertyLive(
    propertyId,
    role,
    !loading && Boolean(user) && role !== 'housekeeping',
  );

  const { activeFloorId, setActiveFloorId, activeView, setActiveView } = useUiStore();
  const [kpiFilter, setKpiFilter] = useState<KpiFilterValue>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [selectedTags, setSelectedTags] = useState<PlacementTag[]>([]);

  const businessDate = liveData.property?.businessDate ?? '2026-12-07';

  // Ensure activeFloorId defaults to first available floor
  useEffect(() => {
    if (liveData.floors.length > 0) {
      const exists = liveData.floors.some((f) => f.id === activeFloorId);
      if (!exists) {
        setActiveFloorId(liveData.floors[0]!.id);
      }
    }
  }, [activeFloorId, liveData.floors, setActiveFloorId]);

  const activeFloor = useMemo(
    () =>
      liveData.floors.find((f) => f.id === activeFloorId) ??
      liveData.floors[0],
    [activeFloorId, liveData.floors],
  );

  const filteredRooms = useMemo(
    () =>
      filterRoomsForBoard(liveData.rooms, liveData.bookings, businessDate, {
        kpiFilter,
        categoryId: categoryFilter,
        placementTags: selectedTags,
      }),
    [businessDate, categoryFilter, kpiFilter, liveData.bookings, liveData.rooms, selectedTags],
  );

  const filteredRoomIds = useMemo(
    () => new Set(filteredRooms.map((r) => r.id)),
    [filteredRooms],
  );

  const drawerParam = searchParams.get('drawer');
  const drawerState: DrawerState = useMemo(() => {
    const parsed = parseDrawerParam(drawerParam);
    if (parsed.kind === 'new') {
      return {
        kind: 'new',
        prefillRoomId: searchParams.get('roomId') ?? undefined,
        prefillCategoryId: searchParams.get('categoryId') ?? undefined,
      };
    }
    return parsed;
  }, [drawerParam, searchParams]);

  const openDrawer = useCallback(
    (drawerValue: string) => {
      router.push(`${pathname}?drawer=${drawerValue}`, { scroll: false });
    },
    [pathname, router],
  );

  const closeDrawer = useCallback(() => {
    router.push(pathname, { scroll: false });
  }, [pathname, router]);

  const handleMoveRoom = useCallback(
    async (bookingId: string, targetRoomId: string, pricingMode?: MovePricingMode) => {
      const targetRoom = liveData.rooms.find((r) => r.id === targetRoomId);
      if (!targetRoom) return;

      const queryKey = propertyQueryKeys.bookings(propertyId);
      const previous = queryClient.getQueryData<BookingDoc[]>(queryKey) ?? liveData.bookings;

      // Optimistic cache update
      queryClient.setQueryData<BookingDoc[]>(queryKey, (old) =>
        (old ?? previous).map((b) =>
          b.id === bookingId
            ? { ...b, roomId: targetRoomId, categoryId: targetRoom.categoryId }
            : b,
        ),
      );

      try {
        await hmsCallables.moveRoom({
          propertyId,
          bookingId,
          targetRoomId,
          ...(pricingMode ? { pricingMode } : {}),
          idempotencyKey: crypto.randomUUID(),
        });
        toast.success(`Assigned to Room ${targetRoom.roomNumber}.`);
      } catch (err) {
        // Rollback on conflict
        queryClient.setQueryData(queryKey, previous);
        toast.error(getErrorMessage(err));
      }
    },
    [liveData.bookings, liveData.rooms, propertyId, queryClient],
  );

  const toggleTag = (tag: PlacementTag) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const viewTabs: Array<{ id: FrontDeskView; label: string }> = [
    { id: 'floor_map', label: 'Floor Map' },
    { id: 'room_grid', label: 'Room Grid' },
    { id: 'tape_chart', label: '14-Day Tape Chart' },
    { id: 'arrivals', label: 'Check-In Desk' },
  ];

  return (
    <StaffShell
      liveData={liveData}
      onNewBooking={() => openDrawer('new')}
      onSelectRoom={(roomId) => openDrawer(`room:${roomId}`)}
      onSelectBooking={(bookingId) => openDrawer(`booking:${bookingId}`)}
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-ink">
              Front Desk
            </h1>
            <p className="text-sm text-ink-muted">
              {liveData.property?.name ?? 'Casa Mabini Boutique Hotel'}: live room status, arrivals, and floor map.
            </p>
          </div>
        </div>

        <KpiFilterStrip
          rooms={liveData.rooms}
          bookings={liveData.bookings}
          businessDate={businessDate}
          activeFilter={kpiFilter}
          onFilterChange={setKpiFilter}
        />

        {/* Toolbar */}
        <section
          aria-label="Board view and filters"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-card bg-surface p-3"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div
              role="tablist"
              aria-label="Front desk view switcher"
              className="flex flex-wrap gap-1 rounded-md border border-border-strong bg-surface-subtle p-1"
            >
              {viewTabs.map((tab) => {
                const active = activeView === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveView(tab.id)}
                    className={cn(
                      'rounded-sm border px-3 py-1.5 text-xs font-semibold transition-[background-color,border-color,box-shadow,transform] active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
                      active
                        ? 'border-brand-hover bg-brand text-white shadow-xs'
                        : 'border-border-divider bg-surface text-ink hover:border-brand-ink hover:text-brand-ink',
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {activeView === 'floor_map' && liveData.floors.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <label htmlFor="fd-floor-select" className="sr-only">
                  Select floor
                </label>
                <Select
                  id="fd-floor-select"
                  value={activeFloor?.id ?? ''}
                  onChange={(e) => setActiveFloorId(e.target.value)}
                  className="h-9 text-xs"
                >
                  {liveData.floors.map((f) => (
                    <option key={f.id} value={f.id}>
                      Floor {f.floorNumber}: {f.name}
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}

            <div>
              <label htmlFor="fd-category-select" className="sr-only">
                Filter by category
              </label>
              <Select
                id="fd-category-select"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-9 text-xs"
              >
                <option value="all">All Categories</option>
                {liveData.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div
            role="group"
            aria-label="Placement tag filters"
            className="flex flex-wrap items-center gap-1.5"
          >
            {PLACEMENT_TAGS.map((tag) => {
              const active = selectedTags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleTag(tag)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-semibold shadow-xs transition-[background-color,border-color,box-shadow,transform] active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
                    active
                      ? 'border-brand-hover bg-brand text-white'
                      : 'border-border-strong bg-surface-subtle text-ink hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink',
                  )}
                >
                  {PLACEMENT_TAG_LABELS[tag]}
                </button>
              );
            })}
          </div>
        </section>

        {/* Active Board View */}
        {activeView === 'floor_map' ? (
          <FloorPlanMap
            floor={activeFloor}
            rooms={liveData.rooms}
            filteredRoomIds={filteredRoomIds}
            categories={liveData.categories}
            bookings={liveData.bookings}
            businessDate={businessDate}
            onSelectRoom={(roomId) => openDrawer(`room:${roomId}`)}
          />
        ) : null}

        {activeView === 'room_grid' ? (
          <RoomStatusGrid
            floors={liveData.floors}
            rooms={filteredRooms}
            categories={liveData.categories}
            bookings={liveData.bookings}
            businessDate={businessDate}
            onSelectRoom={(roomId) => openDrawer(`room:${roomId}`)}
          />
        ) : null}

        {activeView === 'tape_chart' ? (
          <TapeChart
            rooms={filteredRooms}
            bookings={liveData.bookings}
            categories={liveData.categories}
            startDate={businessDate}
            days={14}
            onSelectBooking={(bookingId) => openDrawer(`booking:${bookingId}`)}
            onMoveRoom={handleMoveRoom}
          />
        ) : null}

        {activeView === 'arrivals' && user ? (
          <ArrivalsCheckInDesk
            propertyId={propertyId}
            actorUid={user.uid}
            businessDate={businessDate}
            property={liveData.property}
            rooms={liveData.rooms}
            categories={liveData.categories}
            bookings={liveData.bookings}
            holds={liveData.holds}
            roomSchedules={liveData.roomSchedules}
            paymentSessions={liveData.paymentSessions}
            transactions={liveData.transactions}
            keyLogs={liveData.keyLogs}
            onOpenBooking={(bookingId) => openDrawer(`booking:${bookingId}`)}
            onMoveRoom={handleMoveRoom}
          />
        ) : null}
      </div>

      {user && role ? (
        <FrontDeskDrawers
          drawer={drawerState}
          onClose={closeDrawer}
          onOpenDrawerParam={openDrawer}
          propertyId={propertyId}
          businessDate={businessDate}
          actorUid={user.uid}
          role={role}
          rooms={liveData.rooms}
          categories={liveData.categories}
          bookings={liveData.bookings}
          paymentSessions={liveData.paymentSessions}
          transactions={liveData.transactions}
          roomSchedules={liveData.roomSchedules}
          keyLogs={liveData.keyLogs}
          auditDays={liveData.auditDays}
          property={liveData.property}
          onMoveRoom={handleMoveRoom}
        />
      ) : null}
    </StaffShell>
  );
}

export default function FrontDeskPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-canvas text-sm text-ink-muted">
          Loading Front Desk...
        </div>
      }
    >
      <FrontDeskContent />
    </Suspense>
  );
}
