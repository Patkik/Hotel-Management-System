'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { toast } from 'sonner';
import {
  selectHousekeepingQueue,
  type HousekeepingQueueTab,
  type HousekeepingStatus,
  type RoomDoc,
} from '@hms/domain';
import { CheckCircle2, Flame, LogOut, Sparkles, UserCheck } from 'lucide-react';
import { useAuthSession } from '@/hooks/useAuthSession';
import { propertyQueryKeys, usePropertyLive } from '@/hooks/usePropertyLive';
import { getFirebaseClient } from '@/lib/firebase';
import { cn, getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { LocaleToggle } from '@/components/i18n/LocaleProvider';

export default function HousekeepingMobilePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, role, propertyId, loading, signOut } = useAuthSession();
  const liveData = usePropertyLive(
    propertyId,
    role,
    !loading && Boolean(user) && role !== 'fnb',
  );
  const [activeTab, setActiveTab] = useState<HousekeepingQueueTab>('all_dirty');
  const [busyRoomId, setBusyRoomId] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && (!user || !role)) {
      router.replace('/login');
      return;
    }
    if (!loading && role === 'fnb') {
      router.replace('/fnb');
    }
  }, [loading, role, router, user]);

  const businessDate = liveData.property?.businessDate ?? '2026-12-08';
  const checkInTime = liveData.property?.checkInTime ?? '14:00';

  const rushRoomIds = useMemo(() => {
    const ids = new Set<string>();
    for (const sched of liveData.roomSchedules) {
      if (
        sched.dateKey === businessDate &&
        sched.lockType === 'booking' &&
        sched.status === 'confirmed'
      ) {
        ids.add(sched.roomId);
      }
    }
    for (const b of liveData.bookings) {
      if (
        b.roomId &&
        b.checkIn === businessDate &&
        (b.status === 'confirmed' || b.status === 'pending_payment')
      ) {
        ids.add(b.roomId);
      }
    }
    return ids;
  }, [businessDate, liveData.bookings, liveData.roomSchedules]);

  const categoryNameMap = useMemo(
    () => new Map(liveData.categories.map((c) => [c.id, c.name])),
    [liveData.categories],
  );

  const queueItems = useMemo(
    () =>
      selectHousekeepingQueue({
        rooms: liveData.rooms,
        rushRoomIds,
        currentUid: user?.uid ?? null,
        tab: activeTab,
      }),
    [activeTab, liveData.rooms, rushRoomIds, user?.uid],
  );

  const handleTransition = async (
    room: RoomDoc,
    nextStatus: Exclude<HousekeepingStatus, 'out_of_order'>,
  ) => {
    if (!user) return;
    setBusyRoomId(room.id);
    const roomsKey = propertyQueryKeys.rooms(propertyId);
    const previous =
      queryClient.getQueryData<RoomDoc[]>(roomsKey) ?? liveData.rooms;

    // Optimistic cache update
    queryClient.setQueryData<RoomDoc[]>(roomsKey, (old) =>
      (old ?? previous).map((r) =>
        r.id === room.id
          ? {
              ...r,
              housekeepingStatus: nextStatus,
              housekeepingUpdatedBy: user.uid,
              housekeepingUpdatedAt: new Date(),
            }
          : r,
      ),
    );

    try {
      const { db } = getFirebaseClient();
      await updateDoc(doc(db, 'properties', propertyId, 'rooms', room.id), {
        housekeepingStatus: nextStatus,
        housekeepingUpdatedBy: user.uid,
        housekeepingUpdatedAt: serverTimestamp(),
      });
      toast.success(`Room ${room.roomNumber} marked ${nextStatus}.`);
    } catch (err) {
      queryClient.setQueryData(roomsKey, previous);
      toast.error(getErrorMessage(err));
    } finally {
      setBusyRoomId(null);
    }
  };

  if (loading || !user || !role) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas text-sm text-ink-muted">
        Loading housekeeping queue...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-ink pb-24">
      <header className="sticky top-0 z-20 border-b border-border-card bg-surface px-4 py-3">
        <div className="mx-auto flex max-w-lg items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold text-ink">
              Housekeeping Turnover
            </h1>
            <p className="truncate text-xs text-ink-muted tabular-nums">
              {liveData.property?.name ?? 'Casa Mabini'} · {businessDate}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <LocaleToggle />
            <ThemeToggle className="min-h-[44px] min-w-[44px]" compact />
            {role !== 'housekeeping' && (
              <Link
                href="/admin/housekeeping"
                className="inline-flex min-h-[44px] items-center rounded-md border border-border-strong bg-surface-subtle px-3 text-xs font-semibold text-ink hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink"
              >
                Admin Board
              </Link>
            )}
            <Button
              type="button"
              size="touch"
              variant="ghost"
              aria-label="Sign out"
              onClick={async () => {
                await signOut();
                router.replace('/login');
              }}
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-lg space-y-3 p-4">
        {queueItems.length === 0 ? (
          <div className="rounded-xl border border-border-card bg-surface p-6 text-center space-y-3">
            <CheckCircle2
              className="mx-auto h-8 w-8 text-brand-ink"
              aria-hidden="true"
            />
            <p className="text-sm font-medium text-ink">
              {activeTab === 'my_rooms'
                ? 'No rooms are currently assigned to your account.'
                : activeTab === 'rush'
                  ? 'No rush arrivals waiting for turnaround right now.'
                  : 'All active rooms are marked ready.'}
            </p>
            {activeTab !== 'all_dirty' && (
              <Button
                type="button"
                size="touch"
                variant="secondary"
                onClick={() => setActiveTab('all_dirty')}
              >
                View All Dirty
              </Button>
            )}
          </div>
        ) : (
          queueItems.map(({ room, isRush, isAssignedToMe }) => (
            <article
              key={room.id}
              aria-label={`Room ${room.roomNumber}`}
              className="rounded-xl border border-border-card bg-surface p-4 shadow-xs space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-lg font-semibold text-ink tabular-nums">
                      Room {room.roomNumber}
                    </span>
                    <span className="text-xs text-ink-muted tabular-nums">
                      Floor {room.floorNumber}
                    </span>
                    {isRush && (
                      <Badge variant="danger">
                        <Flame className="mr-1 h-3 w-3" aria-hidden="true" />
                        Arrival {checkInTime}
                      </Badge>
                    )}
                    {isAssignedToMe && (
                      <Badge variant="brand">Assigned to me</Badge>
                    )}
                  </div>
                  <p className="text-xs text-ink-muted">
                    {categoryNameMap.get(room.categoryId) ?? room.categoryId}
                  </p>
                </div>

                <Badge
                  variant={
                    room.housekeepingStatus === 'ready'
                      ? 'success'
                      : room.housekeepingStatus === 'cleaning'
                        ? 'brand'
                        : 'warning'
                  }
                >
                  {room.housekeepingStatus === 'ready'
                    ? 'Ready'
                    : room.housekeepingStatus === 'cleaning'
                      ? 'Cleaning'
                      : 'Dirty'}
                </Badge>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(['dirty', 'cleaning', 'ready'] as const).map((statusOption) => {
                  const isCurrent = room.housekeepingStatus === statusOption;
                  const label =
                    statusOption === 'dirty'
                      ? 'Dirty'
                      : statusOption === 'cleaning'
                        ? 'Cleaning'
                        : 'Ready';
                  return (
                    <Button
                      key={statusOption}
                      type="button"
                      size="touch"
                      variant={isCurrent ? 'primary' : 'secondary'}
                      disabled={busyRoomId === room.id || isCurrent}
                      onClick={() => handleTransition(room, statusOption)}
                    >
                      {label}
                    </Button>
                  );
                })}
              </div>
            </article>
          ))
        )}
      </main>

      <nav
        aria-label="Housekeeping views"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border-card bg-surface px-2 py-2 shadow-[0_-2px_8px_rgba(15,23,42,0.06)]"
      >
        <div className="mx-auto grid max-w-lg grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('all_dirty')}
            aria-current={activeTab === 'all_dirty' ? 'page' : undefined}
            className={cn(
              'flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-semibold shadow-xs transition-[background-color,border-color,box-shadow,transform] active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
              activeTab === 'all_dirty'
                ? 'border-brand-hover bg-brand text-white'
                : 'border-border-strong bg-surface-subtle text-ink hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink',
            )}
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            All Dirty
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('rush')}
            aria-current={activeTab === 'rush' ? 'page' : undefined}
            className={cn(
              'flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-semibold shadow-xs transition-[background-color,border-color,box-shadow,transform] active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
              activeTab === 'rush'
                ? 'border-brand-hover bg-brand text-white'
                : 'border-border-strong bg-surface-subtle text-ink hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink',
            )}
          >
            <Flame className="h-4 w-4" aria-hidden="true" />
            Rush Arrivals
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('my_rooms')}
            aria-current={activeTab === 'my_rooms' ? 'page' : undefined}
            className={cn(
              'flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-semibold shadow-xs transition-[background-color,border-color,box-shadow,transform] active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
              activeTab === 'my_rooms'
                ? 'border-brand-hover bg-brand text-white'
                : 'border-border-strong bg-surface-subtle text-ink hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink',
            )}
          >
            <UserCheck className="h-4 w-4" aria-hidden="true" />
            My Rooms
          </button>
        </div>
      </nav>
    </div>
  );
}
