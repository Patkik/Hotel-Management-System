'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { CheckCircle2, Flame, LogOut, Sparkles, UserCheck } from 'lucide-react';
import { toast } from 'sonner';
import type { HousekeepingStatus, RoomDoc } from '@hms/domain';
import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { getFirebaseClient, isLocalSandboxMode } from '@/lib/firebase';
import { updateSandboxRoomHousekeeping } from '@/lib/localSandbox';
import { cn, getErrorMessage, HOUSEKEEPING_STATUS_META } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { BrownoutBanner } from '@/components/shell/BrownoutBanner';

type HkTab = 'my_rooms' | 'rush_arrivals' | 'all_dirty';

export default function HousekeepingPage() {
  const router = useRouter();
  const { user, role, propertyId, loading, signOut } = useAuthSession();
  const [tab, setTab] = useState<HkTab>('all_dirty');
  const [updatingRoomId, setUpdatingRoomId] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && (!user || !role)) {
      router.replace('/login');
    }
  }, [loading, role, router, user]);

  const liveData = usePropertyLive(
    propertyId,
    role,
    !loading && Boolean(user) && Boolean(role),
  );

  const businessDate = liveData.property?.businessDate ?? '2026-12-07';

  const rushRoomIds = useMemo(() => {
    const ids = new Set<string>();
    for (const sched of liveData.roomSchedules) {
      if (
        sched.dateKey === businessDate &&
        (sched.status === 'confirmed' || sched.status === 'held')
      ) {
        ids.add(sched.roomId);
      }
    }
    return ids;
  }, [businessDate, liveData.roomSchedules]);

  const visibleRooms = useMemo(() => {
    if (!user) return [];
    if (tab === 'my_rooms') {
      const assigned = liveData.rooms.filter(
        (r) => r.assignedHousekeeperUid === user.uid,
      );
      return assigned.length > 0 ? assigned : liveData.rooms;
    }
    if (tab === 'rush_arrivals') {
      return liveData.rooms.filter(
        (r) => rushRoomIds.has(r.id) && r.housekeepingStatus !== 'out_of_order',
      );
    }
    return liveData.rooms.filter(
      (r) =>
        r.housekeepingStatus === 'dirty' || r.housekeepingStatus === 'cleaning',
    );
  }, [liveData.rooms, rushRoomIds, tab, user]);

  const handleTransition = async (room: RoomDoc, next: HousekeepingStatus) => {
    if (!user) return;
    setUpdatingRoomId(room.id);
    try {
      if (isLocalSandboxMode()) {
        await updateSandboxRoomHousekeeping(propertyId, room.id, next, user.uid);
      } else {
        const { db } = getFirebaseClient();
        await updateDoc(doc(db, 'properties', propertyId, 'rooms', room.id), {
          housekeepingStatus: next,
          housekeepingUpdatedBy: user.uid,
          housekeepingUpdatedAt: serverTimestamp(),
        });
      }
      toast.success(`Room ${room.roomNumber} marked ${next}.`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setUpdatingRoomId(null);
    }
  };

  if (loading || !user || !role) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF9F7] text-sm text-[#4B5563]">
        Loading housekeeping board...
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF9F7] pb-24 text-[#111827]">
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-[#E5E7EB] bg-white px-4">
        <div>
          <h1 className="text-base font-semibold text-[#111827]">
            Housekeeping Turnover
          </h1>
          <p className="text-xs text-[#4B5563] tabular-nums">
            {businessDate} · Role: {role.replace('_', ' ')}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {role !== 'housekeeping' ? (
            <Link
              href="/admin/front-desk"
              className="inline-flex min-h-[44px] items-center rounded-md border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111827]"
            >
              Front Desk
            </Link>
          ) : null}
          <Button
            variant="secondary"
            size="touch"
            aria-label="Sign out"
            onClick={() => void signOut().then(() => router.replace('/login'))}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </header>

      <BrownoutBanner
        isFromCache={liveData.isFromCache}
        isOffline={liveData.isOffline}
        syncError={liveData.syncError}
      />

      <main className="mx-auto w-full max-w-xl flex-1 space-y-3 p-4">
        {visibleRooms.length === 0 ? (
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-8 text-center text-sm text-[#4B5563]">
            All rooms in this view are clean and ready.
          </div>
        ) : (
          visibleRooms.map((room) => {
            const meta = HOUSEKEEPING_STATUS_META[room.housekeepingStatus];
            const isOutOfOrder = room.housekeepingStatus === 'out_of_order';
            const isRush = rushRoomIds.has(room.id);

            return (
              <article
                key={room.id}
                className="rounded-xl border border-[#E5E7EB] bg-white p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xl font-bold text-[#111827] tabular-nums">
                      Room {room.roomNumber}
                    </span>
                    <span className="text-xs text-[#4B5563] tabular-nums">
                      Floor {room.floorNumber}
                    </span>
                    {isRush ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-xs font-medium text-[#92400E]">
                        <Flame className="h-3 w-3" aria-hidden="true" />
                        <span>Rush</span>
                      </span>
                    ) : null}
                  </div>
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium',
                      meta.bgClass,
                      meta.textClass,
                      meta.borderClass,
                    )}
                  >
                    {meta.label}
                  </span>
                </div>

                {isOutOfOrder ? (
                  <p className="text-xs text-[#4B5563]">
                    Out of Order — only Front Desk or Admin can reopen this room.
                  </p>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    <Button
                      variant={
                        room.housekeepingStatus === 'dirty' ? 'primary' : 'secondary'
                      }
                      size="touch"
                      disabled={updatingRoomId === room.id}
                      onClick={() => void handleTransition(room, 'dirty')}
                    >
                      Dirty
                    </Button>
                    <Button
                      variant={
                        room.housekeepingStatus === 'cleaning'
                          ? 'primary'
                          : 'secondary'
                      }
                      size="touch"
                      disabled={updatingRoomId === room.id}
                      onClick={() => void handleTransition(room, 'cleaning')}
                    >
                      Cleaning
                    </Button>
                    <Button
                      variant={
                        room.housekeepingStatus === 'ready' ? 'primary' : 'secondary'
                      }
                      size="touch"
                      disabled={updatingRoomId === room.id}
                      onClick={() => void handleTransition(room, 'ready')}
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>Ready</span>
                    </Button>
                  </div>
                )}
              </article>
            );
          })
        )}
      </main>

      {/* Mobile Bottom Navigation Bar (>= 44x44px tap targets) */}
      <nav
        aria-label="Housekeeping views"
        className="fixed inset-x-0 bottom-0 z-30 flex border-t border-[#E5E7EB] bg-white"
      >
        {(
          [
            { id: 'my_rooms', label: 'My Rooms', icon: UserCheck },
            { id: 'rush_arrivals', label: 'Rush Arrivals', icon: Flame },
            { id: 'all_dirty', label: 'All Dirty', icon: Sparkles },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => setTab(item.id)}
              className={cn(
                'flex min-h-[56px] flex-1 flex-col items-center justify-center gap-1 text-xs font-medium cursor-pointer',
                active
                  ? 'bg-[#E6F0F2] text-[#0F4C5C]'
                  : 'text-[#4B5563] hover:bg-[#FAF9F7]',
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
