'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { toast } from 'sonner';
import {
  addDays,
  buildBookingTransactionReceipt,
  buildGuestRegistrationCard,
  buildHoldTransactionReceipt,
  formatPhpFromCentavos,
  nightsOf,
  type BookingDoc,
  type GuestRegistrationCardDto,
  type HoldDoc,
  type KeyLogDoc,
  type MovePricingMode,
  type PaymentSessionDoc,
  type PropertyDoc,
  type RoomCategoryDoc,
  type RoomDoc,
  type RoomScheduleDoc,
  type TransactionDoc,
  type TransactionReceiptDto,
} from '@hms/domain';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  KeyRound,
  LogIn,
  LogOut,
  Printer,
  Sparkles,
} from 'lucide-react';
import { getFirebaseClient } from '@/lib/firebase';
import { hmsCallables } from '@/lib/callables';
import {
  cn,
  getErrorMessage,
  HOUSEKEEPING_STATUS_META,
} from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { ReceiptModal } from '@/components/receipts/ReceiptModal';
import { RegistrationCardModal } from './RegistrationCardModal';

export interface ArrivalsCheckInDeskProps {
  propertyId: string;
  actorUid: string;
  businessDate: string;
  property: PropertyDoc | null;
  rooms: readonly RoomDoc[];
  categories: readonly RoomCategoryDoc[];
  bookings: readonly BookingDoc[];
  holds: readonly HoldDoc[];
  roomSchedules: readonly RoomScheduleDoc[];
  paymentSessions: readonly PaymentSessionDoc[];
  transactions: readonly TransactionDoc[];
  keyLogs?: readonly KeyLogDoc[];
  onOpenBooking: (bookingId: string) => void;
  onMoveRoom: (
    bookingId: string,
    targetRoomId: string,
    pricingMode?: MovePricingMode,
  ) => Promise<void>;
}

export function getConflictFreeCandidateRooms(
  booking: Pick<BookingDoc, 'id' | 'categoryId' | 'checkIn' | 'checkOut'>,
  rooms: readonly RoomDoc[],
  roomSchedules: readonly RoomScheduleDoc[],
): RoomDoc[] {
  let stayNights: Set<string>;
  try {
    stayNights = new Set(nightsOf(booking.checkIn, booking.checkOut));
  } catch {
    stayNights = new Set();
  }

  const conflictingRoomIds = new Set<string>();
  for (const sched of roomSchedules) {
    if (sched.bookingId === booking.id) continue;
    if (stayNights.has(sched.dateKey)) {
      conflictingRoomIds.add(sched.roomId);
    }
  }

  return rooms
    .filter(
      (room) =>
        room.categoryId === booking.categoryId &&
        room.housekeepingStatus !== 'out_of_order' &&
        !conflictingRoomIds.has(room.id),
    )
    .sort((a, b) => {
      const aReady = a.housekeepingStatus === 'ready' ? 0 : 1;
      const bReady = b.housekeepingStatus === 'ready' ? 0 : 1;
      if (aReady !== bReady) return aReady - bReady;
      return a.roomNumber.localeCompare(b.roomNumber, 'en', { numeric: true });
    });
}

export function ArrivalsCheckInDesk({
  propertyId,
  actorUid,
  businessDate,
  property,
  rooms,
  categories,
  bookings,
  holds,
  roomSchedules,
  paymentSessions,
  transactions,
  keyLogs = [],
  onOpenBooking,
  onMoveRoom,
}: ArrivalsCheckInDeskProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [selectedRoomByBooking, setSelectedRoomByBooking] = useState<
    Record<string, string>
  >({});
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [activeReceipt, setActiveReceipt] = useState<TransactionReceiptDto | null>(null);
  const [regCardOpen, setRegCardOpen] = useState(false);
  const [activeRegCard, setActiveRegCard] = useState<GuestRegistrationCardDto | null>(null);

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );
  const roomMap = useMemo(() => new Map(rooms.map((r) => [r.id, r])), [rooms]);
  const sessionById = useMemo(
    () => new Map(paymentSessions.map((s) => [s.id, s])),
    [paymentSessions],
  );
  const latestKeyLogByBooking = useMemo(() => {
    const map = new Map<string, KeyLogDoc>();
    for (const log of keyLogs) {
      if (!map.has(log.bookingId)) {
        map.set(log.bookingId, log);
      }
    }
    return map;
  }, [keyLogs]);

  const arrivalsQueue = useMemo(
    () =>
      bookings
        .filter(
          (b) =>
            b.checkIn <= businessDate &&
            (b.status === 'confirmed' || b.status === 'pending_payment'),
        )
        .sort((a, b) => {
          if (a.checkIn !== b.checkIn) return a.checkIn.localeCompare(b.checkIn);
          return a.confirmationCode.localeCompare(b.confirmationCode);
        }),
    [bookings, businessDate],
  );

  const inHouseGuests = useMemo(
    () =>
      bookings
        .filter((b) => b.status === 'checked_in')
        .sort((a, b) => a.checkOut.localeCompare(b.checkOut)),
    [bookings],
  );

  const activeHolds = useMemo(
    () => holds.filter((h) => h.status === 'active'),
    [holds],
  );

  const runAction = async (
    key: string,
    fn: () => Promise<unknown>,
    successMsg: string,
  ) => {
    setBusyKey(key);
    try {
      await fn();
      toast.success(successMsg);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleMarkRoomReady = async (room: RoomDoc) => {
    await runAction(
      `ready:${room.id}`,
      async () => {
        const { db } = getFirebaseClient();
        await updateDoc(doc(db, 'properties', propertyId, 'rooms', room.id), {
          housekeepingStatus: 'ready',
          housekeepingUpdatedBy: actorUid,
          housekeepingUpdatedAt: serverTimestamp(),
        });
      },
      `Room ${room.roomNumber} marked ready.`,
    );
  };

  const openBookingReceipt = (booking: BookingDoc) => {
    const assignedRoom = booking.roomId ? roomMap.get(booking.roomId) : undefined;
    const relatedSessions = paymentSessions.filter(
      (s) => s.targetType === 'booking' && s.targetId === booking.id,
    );
    const relatedTransactions = transactions.filter((t) => t.bookingId === booking.id);

    const dto = buildBookingTransactionReceipt({
      booking,
      categoryName: categoryMap.get(booking.categoryId) ?? booking.categoryId,
      property,
      transactions: relatedTransactions,
      paymentSessions: relatedSessions,
      scope: 'staff',
      roomLabel: assignedRoom ? `Room ${assignedRoom.roomNumber}` : undefined,
    });
    setActiveReceipt(dto);
    setReceiptOpen(true);
  };

  const openHoldReceipt = (hold: HoldDoc) => {
    const paymentSession = hold.paymentSessionId
      ? (sessionById.get(hold.paymentSessionId) ?? null)
      : null;
    const assignedRoom = hold.roomId ? roomMap.get(hold.roomId) : undefined;
    const dto = buildHoldTransactionReceipt({
      hold,
      categoryName: categoryMap.get(hold.categoryId) ?? hold.categoryId,
      property,
      paymentSession,
      scope: 'staff',
      roomLabel: assignedRoom ? `Room ${assignedRoom.roomNumber}` : undefined,
    });
    setActiveReceipt(dto);
    setReceiptOpen(true);
  };

  const openRegistrationCard = (booking: BookingDoc) => {
    const assignedRoom = booking.roomId ? roomMap.get(booking.roomId) : undefined;
    const dto = buildGuestRegistrationCard({
      booking,
      categoryName: categoryMap.get(booking.categoryId) ?? booking.categoryId,
      roomNumber: assignedRoom?.roomNumber ?? null,
      property,
    });
    setActiveRegCard(dto);
    setRegCardOpen(true);
  };

  const handlePhysicalKey = async (booking: BookingDoc, action: 'issued' | 'returned') => {
    await runAction(
      `key:${action}:${booking.id}`,
      () =>
        hmsCallables.recordPhysicalKeyEvent({
          propertyId,
          bookingId: booking.id,
          action,
          keyCount: 1,
          idempotencyKey: crypto.randomUUID(),
        }),
      action === 'issued'
        ? `Issued 1 physical key for ${booking.guest.fullName}.`
        : `Recorded key return for ${booking.guest.fullName}.`,
    );
  };

  return (
    <div className="space-y-6">
      {/* 1. Ready & Pending Arrivals */}
      <section
        aria-label="Ready & Pending Arrivals"
        className="rounded-lg border border-border-card bg-surface shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-ink">
              Ready &amp; Pending Arrivals
            </h2>
            <p className="text-xs text-ink-muted">
              Arriving on or before{' '}
              <span className="font-medium text-ink tabular-nums">{businessDate}</span>.
              Assign conflict-free rooms, prepare housekeeping, and check guests in directly.
            </p>
          </div>
          <Badge variant="brand" className="tabular-nums">
            {arrivalsQueue.length} Arrival{arrivalsQueue.length === 1 ? '' : 's'}
          </Badge>
        </div>

        {arrivalsQueue.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-ink-muted">
            No confirmed or pending arrivals queued for check-in today.
          </div>
        ) : (
          <div className="divide-y divide-border-divider">
            {arrivalsQueue.map((booking) => {
              const categoryName =
                categoryMap.get(booking.categoryId) ?? booking.categoryId;
              const assignedRoom = booking.roomId
                ? (roomMap.get(booking.roomId) ?? null)
                : null;
              const candidates = getConflictFreeCandidateRooms(
                booking,
                rooms,
                roomSchedules,
              );
              const alternativeCandidates = candidates.filter(
                (r) => r.id !== booking.roomId,
              );
              const needsAssignment =
                !assignedRoom || assignedRoom.housekeepingStatus === 'out_of_order';
              const isDirtyOrCleaning =
                assignedRoom !== null &&
                (assignedRoom.housekeepingStatus === 'dirty' ||
                  assignedRoom.housekeepingStatus === 'cleaning');
              const isReadyToCheckIn =
                booking.status === 'confirmed' &&
                assignedRoom !== null &&
                assignedRoom.housekeepingStatus === 'ready';

              const selectCandidates = needsAssignment
                ? candidates
                : alternativeCandidates;
              const defaultCandidateId = selectCandidates[0]?.id ?? '';
              const chosenRoomId =
                selectedRoomByBooking[booking.id] &&
                selectCandidates.some((c) => c.id === selectedRoomByBooking[booking.id])
                  ? selectedRoomByBooking[booking.id]!
                  : defaultCandidateId;

              const hkMeta = assignedRoom
                ? HOUSEKEEPING_STATUS_META[assignedRoom.housekeepingStatus]
                : null;
              const activeKeyCount = booking.activeKeyCount ?? 0;
              const latestKeyLog = latestKeyLogByBooking.get(booking.id);

              return (
                <article
                  key={booking.id}
                  data-testid={`arrival-card-${booking.id}`}
                  className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-semibold text-ink">
                        {booking.guest.fullName}
                      </span>
                      <Badge variant="brand" className="tabular-nums">
                        {booking.confirmationCode}
                      </Badge>
                      <Badge
                        variant={
                          booking.status === 'confirmed' ? 'success' : 'warning'
                        }
                      >
                        {booking.status.replace('_', ' ')}
                      </Badge>
                      {assignedRoom && hkMeta ? (
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium',
                            hkMeta.bgClass,
                            hkMeta.textClass,
                            hkMeta.borderClass,
                          )}
                        >
                          {assignedRoom.housekeepingStatus === 'ready' ? (
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>
                            Room {assignedRoom.roomNumber} · {hkMeta.label}
                          </span>
                        </span>
                      ) : (
                        <Badge variant="warning">Unassigned Room</Badge>
                      )}
                      <Badge
                        variant={activeKeyCount > 0 ? 'brand' : 'neutral'}
                        className="tabular-nums"
                      >
                        <KeyRound className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {activeKeyCount > 0 ? `Keys Out: ${activeKeyCount}` : 'No Keys Issued'}
                        </span>
                      </Badge>
                      {latestKeyLog?.keyTag ? (
                        <span className="text-[11px] font-medium text-ink-muted">
                          Tag: {latestKeyLog.keyTag}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
                      <span>{categoryName}</span>
                      <span className="tabular-nums">
                        {booking.checkIn} → {booking.checkOut} ({booking.nights}N)
                      </span>
                      <span className="font-semibold text-ink tabular-nums">
                        Balance: {formatPhpFromCentavos(booking.balanceCentavos)}
                      </span>
                    </div>

                    {(needsAssignment || isDirtyOrCleaning) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {selectCandidates.length > 0 ? (
                          <>
                            <div className="w-full sm:w-64">
                              <Select
                                aria-label={`Assign room for ${booking.guest.fullName}`}
                                value={chosenRoomId}
                                onChange={(e) =>
                                  setSelectedRoomByBooking((prev) => ({
                                    ...prev,
                                    [booking.id]: e.target.value,
                                  }))
                                }
                              >
                                {selectCandidates.map((cand) => (
                                  <option key={cand.id} value={cand.id}>
                                    Room {cand.roomNumber} (
                                    {HOUSEKEEPING_STATUS_META[cand.housekeepingStatus].label})
                                  </option>
                                ))}
                              </Select>
                            </div>
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={!chosenRoomId || busyKey !== null}
                              onClick={() =>
                                void runAction(
                                  `move:${booking.id}`,
                                  () =>
                                    onMoveRoom(
                                      booking.id,
                                      chosenRoomId,
                                      'complimentary_upgrade',
                                    ),
                                  'Room assigned.',
                                )
                              }
                            >
                              {needsAssignment ? 'Assign Room' : 'Move Room'}
                            </Button>
                          </>
                        ) : (
                          <span className="text-xs font-medium text-[#9A3412] dark:text-[#FED7AA]">
                            No conflict-free rooms available in {categoryName}.
                          </span>
                        )}

                        {isDirtyOrCleaning && assignedRoom ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busyKey !== null}
                            onClick={() => void handleMarkRoomReady(assignedRoom)}
                          >
                            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {busyKey === `ready:${assignedRoom.id}`
                                ? 'Marking...'
                                : 'Mark Ready'}
                            </span>
                          </Button>
                        ) : null}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!isReadyToCheckIn || busyKey !== null}
                      onClick={() =>
                        void runAction(
                          `checkin:${booking.id}`,
                          () =>
                            hmsCallables.checkInBooking({
                              propertyId,
                              bookingId: booking.id,
                              idempotencyKey: crypto.randomUUID(),
                            }),
                          `${booking.guest.fullName} checked in.`,
                        )
                      }
                    >
                      <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {busyKey === `checkin:${booking.id}`
                          ? 'Checking in...'
                          : 'Check In'}
                      </span>
                    </Button>

                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openRegistrationCard(booking)}
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Registration Card</span>
                    </Button>

                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={
                        !assignedRoom ||
                        booking.status !== 'confirmed' ||
                        activeKeyCount >= 10 ||
                        busyKey !== null
                      }
                      onClick={() => void handlePhysicalKey(booking, 'issued')}
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Issue Key</span>
                    </Button>

                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={activeKeyCount <= 0 || busyKey !== null}
                      onClick={() => void handlePhysicalKey(booking, 'returned')}
                    >
                      <span>Return Key</span>
                    </Button>

                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openBookingReceipt(booking)}
                    >
                      <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Print Receipt</span>
                    </Button>

                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onOpenBooking(booking.id)}
                    >
                      Open Folio
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. In-House Guests */}
      <section
        aria-label="In-House Guests"
        className="rounded-lg border border-border-card bg-surface shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-ink">In-House Guests</h2>
            <p className="text-xs text-ink-muted">
              Checked-in stays with quick stay extension, check-out, folio access, and Philippine receipts.
            </p>
          </div>
          <Badge variant="success" className="tabular-nums">
            {inHouseGuests.length} Checked In
          </Badge>
        </div>

        {inHouseGuests.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-ink-muted">
            No checked-in guests at the moment.
          </div>
        ) : (
          <div className="divide-y divide-border-divider">
            {inHouseGuests.map((booking) => {
              const categoryName =
                categoryMap.get(booking.categoryId) ?? booking.categoryId;
              const assignedRoom = booking.roomId
                ? (roomMap.get(booking.roomId) ?? null)
                : null;
              const activeKeyCount = booking.activeKeyCount ?? 0;
              const latestKeyLog = latestKeyLogByBooking.get(booking.id);
              return (
                <article
                  key={booking.id}
                  data-testid={`inhouse-card-${booking.id}`}
                  className="flex flex-col gap-3 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-semibold text-ink">
                        {booking.guest.fullName}
                      </span>
                      <Badge variant="brand" className="tabular-nums">
                        {booking.confirmationCode}
                      </Badge>
                      {assignedRoom ? (
                        <Badge variant="neutral" className="tabular-nums">
                          Room {assignedRoom.roomNumber}
                        </Badge>
                      ) : null}
                      <Badge
                        variant={activeKeyCount > 0 ? 'brand' : 'neutral'}
                        className="tabular-nums"
                      >
                        <KeyRound className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {activeKeyCount > 0 ? `Keys Out: ${activeKeyCount}` : 'No Keys Issued'}
                        </span>
                      </Badge>
                      {latestKeyLog?.keyTag ? (
                        <span className="text-[11px] font-medium text-ink-muted">
                          Tag: {latestKeyLog.keyTag}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
                      <span>{categoryName}</span>
                      <span className="tabular-nums">
                        {booking.checkIn} → {booking.checkOut} ({booking.nights}N)
                      </span>
                      <span className="font-semibold text-ink tabular-nums">
                        Balance: {formatPhpFromCentavos(booking.balanceCentavos)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runAction(
                          `extend:${booking.id}`,
                          () =>
                            hmsCallables.extendStay({
                              propertyId,
                              bookingId: booking.id,
                              newCheckOut: addDays(booking.checkOut, 1),
                              idempotencyKey: crypto.randomUUID(),
                            }),
                          `Extended ${booking.guest.fullName} by 1 night.`,
                        )
                      }
                    >
                      <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Extend +1N</span>
                    </Button>

                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runAction(
                          `checkout:${booking.id}`,
                          () =>
                            hmsCallables.checkOutBooking({
                              propertyId,
                              bookingId: booking.id,
                              idempotencyKey: crypto.randomUUID(),
                            }),
                          `${booking.guest.fullName} checked out.`,
                        )
                      }
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Check Out</span>
                    </Button>

                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openRegistrationCard(booking)}
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Registration Card</span>
                    </Button>

                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!assignedRoom || activeKeyCount >= 10 || busyKey !== null}
                      onClick={() => void handlePhysicalKey(booking, 'issued')}
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Issue Key</span>
                    </Button>

                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={activeKeyCount <= 0 || busyKey !== null}
                      onClick={() => void handlePhysicalKey(booking, 'returned')}
                    >
                      <span>Return Key</span>
                    </Button>

                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onOpenBooking(booking.id)}
                    >
                      Open Folio
                    </Button>

                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => openBookingReceipt(booking)}
                    >
                      <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Print Receipt</span>
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Active Holds Awaiting Payment */}
      <section
        aria-label="Active Holds Awaiting Payment"
        className="rounded-lg border border-border-card bg-surface shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-ink">
              Active Holds Awaiting Payment
            </h2>
            <p className="text-xs text-ink-muted">
              Messenger, Viber, and front-desk PayMongo holds pending settlement.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="warning" className="tabular-nums">
              {activeHolds.length} Active Hold{activeHolds.length === 1 ? '' : 's'}
            </Badge>
            <Link
              href="/admin/holds"
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border-strong bg-surface-subtle px-3 text-xs font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.06)] transition-[background-color,border-color,box-shadow,transform] hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px"
            >
              <span>Manage Holds</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>

        {activeHolds.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-ink-muted">
            No active holds awaiting payment.
          </div>
        ) : (
          <div className="divide-y divide-border-divider">
            {activeHolds.map((hold) => {
              const categoryName =
                categoryMap.get(hold.categoryId) ?? hold.categoryId;
              return (
                <article
                  key={hold.id}
                  data-testid={`hold-card-${hold.id}`}
                  className="flex flex-col gap-3 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-semibold text-ink">
                        {hold.guestName}
                      </span>
                      <Badge variant="brand">{hold.channel.replace('_', ' ')}</Badge>
                      <Badge variant="warning">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        <span>Awaiting Payment</span>
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
                      <span>{hold.guestContact}</span>
                      <span>{categoryName}</span>
                      <span className="tabular-nums">
                        {hold.checkIn} → {hold.checkOut}
                      </span>
                      <span className="font-semibold text-ink tabular-nums">
                        {formatPhpFromCentavos(hold.amountCentavos)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openHoldReceipt(hold)}
                    >
                      <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Print Hold Receipt</span>
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <ReceiptModal
        open={receiptOpen}
        onOpenChange={setReceiptOpen}
        receipt={activeReceipt}
      />

      <RegistrationCardModal
        open={regCardOpen}
        onOpenChange={setRegCardOpen}
        card={activeRegCard}
      />
    </div>
  );
}
