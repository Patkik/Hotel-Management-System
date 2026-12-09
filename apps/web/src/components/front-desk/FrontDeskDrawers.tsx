'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { toast } from 'sonner';
import {
  addDays,
  deriveBoardStatus,
  formatPhpFromCentavos,
  nightsOf,
  PAYMENT_METHOD_HINTS,
  type BookingDoc,
  type BookingSource,
  type HousekeepingStatus,
  type PaymentMethodHint,
  type PaymentSessionDoc,
  type RoomCategoryDoc,
  type RoomDoc,
  type StaffRole,
} from '@hms/domain';
import { getFirebaseClient, isEmulatorMode, isLocalSandboxMode } from '@/lib/firebase';
import { updateSandboxRoomHousekeeping } from '@/lib/localSandbox';
import { hmsCallables } from '@/lib/callables';
import {
  BOARD_STATUS_META,
  cn,
  findActiveRoomBooking,
  getErrorMessage,
  parseDrawerParam,
  PLACEMENT_TAG_LABELS,
  type DrawerState,
} from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

export { parseDrawerParam, type DrawerState };

interface FrontDeskDrawersProps {
  drawer: DrawerState;
  onClose: () => void;
  onOpenDrawerParam: (next: string) => void;
  propertyId: string;
  businessDate: string;
  actorUid: string;
  role: StaffRole;
  rooms: readonly RoomDoc[];
  categories: readonly RoomCategoryDoc[];
  bookings: readonly BookingDoc[];
  paymentSessions: readonly PaymentSessionDoc[];
  onMoveRoom: (bookingId: string, targetRoomId: string) => Promise<void>;
}

const METHOD_LABELS: Record<PaymentMethodHint, string> = {
  checkout_session: 'PayMongo Checkout (All)',
  qrph: 'QR Ph',
  gcash: 'GCash',
  maya: 'Maya',
  card: 'Card',
};

export function FrontDeskDrawers({
  drawer,
  onClose,
  onOpenDrawerParam,
  propertyId,
  businessDate,
  actorUid,
  role,
  rooms,
  categories,
  bookings,
  paymentSessions,
  onMoveRoom,
}: FrontDeskDrawersProps) {
  const isOpen = drawer.kind !== 'closed';

  return (
    <Sheet open={isOpen} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <SheetContent>
        {drawer.kind === 'booking' ? (
          <BookingDrawerBody
            booking={bookings.find((b) => b.id === drawer.bookingId) ?? null}
            propertyId={propertyId}
            rooms={rooms}
            categories={categories}
            paymentSessions={paymentSessions}
            onMoveRoom={onMoveRoom}
            onClose={onClose}
          />
        ) : null}

        {drawer.kind === 'room' ? (
          <RoomDrawerBody
            room={rooms.find((r) => r.id === drawer.roomId) ?? null}
            propertyId={propertyId}
            businessDate={businessDate}
            actorUid={actorUid}
            role={role}
            categories={categories}
            bookings={bookings}
            onOpenBooking={(id) => onOpenDrawerParam(`booking:${id}`)}
            onBookRoom={(roomId, categoryId) =>
              onOpenDrawerParam(
                `new&roomId=${encodeURIComponent(roomId)}&categoryId=${encodeURIComponent(categoryId)}`,
              )
            }
          />
        ) : null}

        {drawer.kind === 'new' ? (
          <QuickBookDrawerBody
            propertyId={propertyId}
            businessDate={businessDate}
            rooms={rooms}
            categories={categories}
            prefillRoomId={drawer.prefillRoomId}
            prefillCategoryId={drawer.prefillCategoryId}
            onCreated={(bookingId) => onOpenDrawerParam(`booking:${bookingId}`)}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function BookingDrawerBody({
  booking,
  propertyId,
  rooms,
  categories,
  paymentSessions,
  onMoveRoom,
  onClose,
}: {
  booking: BookingDoc | null;
  propertyId: string;
  rooms: readonly RoomDoc[];
  categories: readonly RoomCategoryDoc[];
  paymentSessions: readonly PaymentSessionDoc[];
  onMoveRoom: (bookingId: string, targetRoomId: string) => Promise<void>;
  onClose: () => void;
}) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<string>(booking?.roomId ?? '');
  const [methodHint, setMethodHint] = useState<PaymentMethodHint>('qrph');
  const [paymentIdemKey, setPaymentIdemKey] = useState<string>(() =>
    crypto.randomUUID(),
  );

  useEffect(() => {
    setSelectedRoomId(booking?.roomId ?? rooms[0]?.id ?? '');
  }, [booking?.id, booking?.roomId, rooms]);

  if (!booking) {
    return (
      <>
        <SheetHeader>
          <SheetTitle>Booking Not Found</SheetTitle>
          <SheetDescription>
            This booking may have been removed or is still loading.
          </SheetDescription>
        </SheetHeader>
        <div className="p-6">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </>
    );
  }

  const categoryName =
    categories.find((c) => c.id === booking.categoryId)?.name ?? booking.categoryId;
  const assignedRoom = rooms.find((r) => r.id === booking.roomId) ?? null;
  const relatedSessions = paymentSessions.filter(
    (s) => s.targetType === 'booking' && s.targetId === booking.id,
  );
  const showSim = isEmulatorMode();

  const runAction = async (
    label: string,
    fn: () => Promise<unknown>,
    successMsg: string,
  ) => {
    setBusyAction(label);
    try {
      await fn();
      toast.success(successMsg);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <>
      <SheetHeader>
        <div className="flex flex-wrap items-center gap-2">
          <SheetTitle className="tabular-nums">
            Booking {booking.confirmationCode}
          </SheetTitle>
          <Badge variant="brand">{booking.status.replace('_', ' ')}</Badge>
          <Badge
            variant={
              booking.paymentStatus === 'paid'
                ? 'success'
                : booking.paymentStatus === 'partially_paid'
                  ? 'warning'
                  : 'neutral'
            }
          >
            {booking.paymentStatus.replace('_', ' ')}
          </Badge>
        </div>
        <SheetDescription>
          {booking.guest.fullName} · {categoryName}
        </SheetDescription>
      </SheetHeader>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        <Tabs defaultValue="summary">
          <TabsList className="w-full">
            <TabsTrigger value="summary" className="flex-1">
              Summary
            </TabsTrigger>
            <TabsTrigger value="actions" className="flex-1">
              Actions
            </TabsTrigger>
            <TabsTrigger value="paymongo" className="flex-1">
              PayMongo
            </TabsTrigger>
          </TabsList>

          <TabsContent value="summary" className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-[#E5E7EB] bg-[#FAF9F7] p-4">
              <div>
                <span className="text-xs text-[#4B5563]">Check-in</span>
                <p className="mt-0.5 font-semibold tabular-nums">{booking.checkIn}</p>
              </div>
              <div>
                <span className="text-xs text-[#4B5563]">Check-out</span>
                <p className="mt-0.5 font-semibold tabular-nums">{booking.checkOut}</p>
              </div>
              <div>
                <span className="text-xs text-[#4B5563]">Assigned Room</span>
                <p className="mt-0.5 font-semibold tabular-nums">
                  {assignedRoom ? `Room ${assignedRoom.roomNumber}` : 'Unassigned'}
                </p>
              </div>
              <div>
                <span className="text-xs text-[#4B5563]">Nights / Guests</span>
                <p className="mt-0.5 font-semibold tabular-nums">
                  {booking.nights} night{booking.nights === 1 ? '' : 's'} ·{' '}
                  {booking.adults}A {booking.children}C
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-[#E5E7EB] bg-white p-4 space-y-2">
              <h3 className="text-xs font-semibold text-[#4B5563]">Guest Contact</h3>
              <p className="font-medium text-[#111827]">{booking.guest.fullName}</p>
              <p className="text-xs text-[#4B5563]">{booking.guest.email}</p>
              <p className="text-xs text-[#4B5563] tabular-nums">
                {booking.guest.phone}
              </p>
            </div>

            <div className="rounded-lg border border-[#E5E7EB] bg-white p-4 space-y-2">
              <h3 className="text-xs font-semibold text-[#4B5563]">
                Flat PHP Folio Summary
              </h3>
              <div className="flex justify-between text-sm">
                <span>Total Room Charges</span>
                <span className="font-semibold tabular-nums">
                  {formatPhpFromCentavos(booking.totalCentavos)}
                </span>
              </div>
              <div className="flex justify-between text-sm text-[#065F46]">
                <span>Paid via PayMongo</span>
                <span className="font-semibold tabular-nums">
                  {formatPhpFromCentavos(booking.paidCentavos)}
                </span>
              </div>
              <div className="flex justify-between border-t border-[#E5E7EB] pt-2 text-sm font-semibold">
                <span>Balance Due</span>
                <span className="tabular-nums">
                  {formatPhpFromCentavos(booking.balanceCentavos)}
                </span>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="actions" className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {booking.status === 'confirmed' ? (
                <Button
                  variant="primary"
                  disabled={busyAction !== null || !booking.roomId}
                  onClick={() =>
                    void runAction(
                      'checkIn',
                      () =>
                        hmsCallables.checkInBooking({
                          propertyId,
                          bookingId: booking.id,
                          idempotencyKey: crypto.randomUUID(),
                        }),
                      'Guest checked in.',
                    )
                  }
                >
                  {busyAction === 'checkIn' ? 'Checking in...' : 'Check In'}
                </Button>
              ) : null}

              {booking.status === 'checked_in' ? (
                <Button
                  variant="primary"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runAction(
                      'checkOut',
                      () =>
                        hmsCallables.checkOutBooking({
                          propertyId,
                          bookingId: booking.id,
                          idempotencyKey: crypto.randomUUID(),
                        }),
                      'Guest checked out.',
                    )
                  }
                >
                  {busyAction === 'checkOut' ? 'Checking out...' : 'Check Out'}
                </Button>
              ) : null}

              {booking.status === 'confirmed' || booking.status === 'checked_in' ? (
                <Button
                  variant="secondary"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runAction(
                      'extend',
                      () =>
                        hmsCallables.extendStay({
                          propertyId,
                          bookingId: booking.id,
                          newCheckOut: addDays(booking.checkOut, 1),
                          idempotencyKey: crypto.randomUUID(),
                        }),
                      'Stay extended by 1 night.',
                    )
                  }
                >
                  {busyAction === 'extend' ? 'Extending...' : 'Extend +1 Night'}
                </Button>
              ) : null}

              {booking.status === 'confirmed' ||
              booking.status === 'pending_payment' ? (
                <Button
                  variant="danger"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runAction(
                      'cancel',
                      () =>
                        hmsCallables.cancelBooking({
                          propertyId,
                          bookingId: booking.id,
                          idempotencyKey: crypto.randomUUID(),
                        }),
                      'Booking cancelled.',
                    )
                  }
                >
                  Cancel Booking
                </Button>
              ) : null}

              {booking.status === 'confirmed' ? (
                <Button
                  variant="secondary"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runAction(
                      'noShow',
                      () =>
                        hmsCallables.markNoShowBooking({
                          propertyId,
                          bookingId: booking.id,
                          idempotencyKey: crypto.randomUUID(),
                        }),
                      'Marked as no-show.',
                    )
                  }
                >
                  Mark No-Show
                </Button>
              ) : null}
            </div>

            {booking.status === 'confirmed' ||
            booking.status === 'pending_payment' ||
            booking.status === 'checked_in' ? (
              <div className="rounded-lg border border-[#E5E7EB] bg-[#FAF9F7] p-4 space-y-2.5">
                <Label htmlFor="drawer-move-room">Assign / Move Room</Label>
                <div className="flex gap-2">
                  <select
                    id="drawer-move-room"
                    value={selectedRoomId}
                    onChange={(e) => setSelectedRoomId(e.target.value)}
                    className="h-9 flex-1 rounded-md border border-[#E5E7EB] bg-white px-2.5 text-sm text-[#111827]"
                  >
                    {rooms.map((r) => (
                      <option key={r.id} value={r.id}>
                        Room {r.roomNumber} ({r.housekeepingStatus.replace('_', ' ')})
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="secondary"
                    disabled={
                      busyAction !== null ||
                      !selectedRoomId ||
                      selectedRoomId === booking.roomId
                    }
                    onClick={() => {
                      setBusyAction('move');
                      void onMoveRoom(booking.id, selectedRoomId).finally(() =>
                        setBusyAction(null),
                      );
                    }}
                  >
                    Move Room
                  </Button>
                </div>
              </div>
            ) : null}
          </TabsContent>

          <TabsContent value="paymongo" className="space-y-4">
            <div className="rounded-lg border border-[#E5E7EB] bg-[#FAF9F7] p-4 space-y-3">
              <div>
                <Label htmlFor="booking-paymongo-method">PayMongo Method</Label>
                <select
                  id="booking-paymongo-method"
                  value={methodHint}
                  onChange={(e) => setMethodHint(e.target.value as PaymentMethodHint)}
                  className="mt-1.5 h-9 w-full rounded-md border border-[#E5E7EB] bg-white px-2.5 text-sm text-[#111827]"
                >
                  {PAYMENT_METHOD_HINTS.map((m) => (
                    <option key={m} value={m}>
                      {METHOD_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                variant="primary"
                className="w-full"
                disabled={busyAction !== null || booking.balanceCentavos <= 0}
                onClick={() =>
                  void runAction(
                    'paymongo',
                    async () => {
                      await hmsCallables.createPaymentSession({
                        propertyId,
                        targetType: 'booking',
                        targetId: booking.id,
                        methodHint,
                        amountCentavos: booking.balanceCentavos,
                        idempotencyKey: paymentIdemKey,
                      });
                      setPaymentIdemKey(crypto.randomUUID());
                    },
                    'PayMongo checkout session created.',
                  )
                }
              >
                {booking.balanceCentavos <= 0
                  ? 'Balance Already Paid'
                  : `Create PayMongo Link (${formatPhpFromCentavos(booking.balanceCentavos)})`}
              </Button>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-[#4B5563]">
                Payment Sessions
              </h3>
              {relatedSessions.length === 0 ? (
                <p className="text-xs text-[#4B5563]">No payment sessions yet.</p>
              ) : (
                relatedSessions.map((sess) => (
                  <div
                    key={sess.id}
                    className="rounded-lg border border-[#E5E7EB] bg-white p-3 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold tabular-nums">
                        {formatPhpFromCentavos(sess.amountCentavos)}
                      </span>
                      <Badge
                        variant={
                          sess.status === 'paid'
                            ? 'success'
                            : sess.status === 'failed'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {sess.status}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          void navigator.clipboard?.writeText(sess.checkoutUrl);
                          toast.success('PayMongo link copied.');
                        }}
                      >
                        Copy Link
                      </Button>
                      {showSim ? (
                        <Link
                          href={`/dev/paymongo-simulator/${sess.id}?propertyId=${encodeURIComponent(propertyId)}`}
                          className="inline-flex h-8 items-center rounded-md border border-[#0F4C5C] bg-[#E6F0F2] px-3 text-xs font-medium text-[#0F4C5C] hover:bg-[#d5e7eb]"
                        >
                          Open Simulator
                        </Link>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}

function RoomDrawerBody({
  room,
  propertyId,
  businessDate,
  actorUid,
  role,
  categories,
  bookings,
  onOpenBooking,
  onBookRoom,
}: {
  room: RoomDoc | null;
  propertyId: string;
  businessDate: string;
  actorUid: string;
  role: StaffRole;
  categories: readonly RoomCategoryDoc[];
  bookings: readonly BookingDoc[];
  onOpenBooking: (bookingId: string) => void;
  onBookRoom: (roomId: string, categoryId: string) => void;
}) {
  const [updatingHk, setUpdatingHk] = useState(false);

  if (!room) {
    return (
      <SheetHeader>
        <SheetTitle>Room Not Found</SheetTitle>
        <SheetDescription>Select a room from the floor map or grid.</SheetDescription>
      </SheetHeader>
    );
  }

  const boardStatus = deriveBoardStatus(room, bookings, businessDate);
  const visual = BOARD_STATUS_META[boardStatus];
  const category = categories.find((c) => c.id === room.categoryId);
  const activeBooking = findActiveRoomBooking(room.id, bookings, businessDate);

  const canSetOutOfOrder =
    role === 'owner' || role === 'admin' || role === 'front_desk';

  const handleHousekeepingUpdate = async (nextStatus: HousekeepingStatus) => {
    setUpdatingHk(true);
    try {
      if (isLocalSandboxMode()) {
        await updateSandboxRoomHousekeeping(propertyId, room.id, nextStatus, actorUid);
      } else {
        const { db } = getFirebaseClient();
        await updateDoc(doc(db, 'properties', propertyId, 'rooms', room.id), {
          housekeepingStatus: nextStatus,
          housekeepingUpdatedBy: actorUid,
          housekeepingUpdatedAt: serverTimestamp(),
        });
      }
      toast.success(`Room ${room.roomNumber} marked ${nextStatus.replace('_', ' ')}.`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setUpdatingHk(false);
    }
  };

  return (
    <>
      <SheetHeader>
        <div className="flex items-center gap-2.5">
          <SheetTitle className="tabular-nums">Room {room.roomNumber}</SheetTitle>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
              visual.bgClass,
              visual.textClass,
              visual.borderClass,
            )}
          >
            <span
              className={cn('h-1.5 w-1.5 rounded-full', visual.dotClass)}
              aria-hidden="true"
            />
            <span>{visual.label}</span>
          </span>
        </div>
        <SheetDescription>
          Floor <span className="tabular-nums">{room.floorNumber}</span> ·{' '}
          {category?.name ?? room.categoryId}
        </SheetDescription>
      </SheetHeader>

      <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm">
        {room.placementTags.length > 0 ? (
          <div>
            <h3 className="text-xs font-semibold text-[#4B5563]">Placement</h3>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {room.placementTags.map((tag) => (
                <Badge key={tag} variant="neutral">
                  {PLACEMENT_TAG_LABELS[tag]}
                </Badge>
              ))}
            </div>
          </div>
        ) : null}

        <div className="rounded-lg border border-[#E5E7EB] bg-[#FAF9F7] p-4 space-y-2.5">
          <h3 className="text-xs font-semibold text-[#4B5563]">
            Housekeeping Status
          </h3>
          <div className="grid grid-cols-2 gap-2">
            {(
              ['ready', 'dirty', 'cleaning', 'out_of_order'] as HousekeepingStatus[]
            ).map((statusOption) => {
              const disabled =
                updatingHk || (statusOption === 'out_of_order' && !canSetOutOfOrder);
              const active = room.housekeepingStatus === statusOption;
              return (
                <Button
                  key={statusOption}
                  variant={active ? 'primary' : 'secondary'}
                  size="sm"
                  disabled={disabled}
                  onClick={() => void handleHousekeepingUpdate(statusOption)}
                >
                  {statusOption.replace('_', ' ')}
                </Button>
              );
            })}
          </div>
        </div>

        <div className="rounded-lg border border-[#E5E7EB] bg-white p-4 space-y-3">
          <h3 className="text-xs font-semibold text-[#4B5563]">Current / Next Stay</h3>
          {activeBooking ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#111827]">
                  {activeBooking.guest.fullName}
                </span>
                <Badge variant="brand" className="tabular-nums">
                  {activeBooking.confirmationCode}
                </Badge>
              </div>
              <p className="text-xs text-[#4B5563] tabular-nums">
                {activeBooking.checkIn} → {activeBooking.checkOut}
              </p>
              <Button
                variant="secondary"
                size="sm"
                className="w-full"
                onClick={() => onOpenBooking(activeBooking.id)}
              >
                Open Booking Details
              </Button>
            </div>
          ) : (
            <p className="text-xs text-[#4B5563]">
              No active or upcoming stay assigned to this room.
            </p>
          )}
        </div>

        <Button
          variant="primary"
          size="lg"
          className="w-full"
          disabled={room.housekeepingStatus === 'out_of_order'}
          onClick={() => onBookRoom(room.id, room.categoryId)}
        >
          Book This Room
        </Button>
      </div>
    </>
  );
}

function QuickBookDrawerBody({
  propertyId,
  businessDate,
  rooms,
  categories,
  prefillRoomId,
  prefillCategoryId,
  onCreated,
}: {
  propertyId: string;
  businessDate: string;
  rooms: readonly RoomDoc[];
  categories: readonly RoomCategoryDoc[];
  prefillRoomId?: string;
  prefillCategoryId?: string;
  onCreated: (bookingId: string) => void;
}) {
  const defaultCategory =
    prefillCategoryId ?? categories[0]?.id ?? 'cat_standard';
  const [categoryId, setCategoryId] = useState(defaultCategory);
  const [roomId, setRoomId] = useState<string>(prefillRoomId ?? '');

  useEffect(() => {
    if (
      !prefillCategoryId &&
      categories.length > 0 &&
      !categories.some((c) => c.id === categoryId)
    ) {
      setCategoryId(categories[0]!.id);
    }
  }, [categories, categoryId, prefillCategoryId]);
  const [checkIn, setCheckIn] = useState(businessDate);
  const [checkOut, setCheckOut] = useState(addDays(businessDate, 1));
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [adults, setAdults] = useState(2);
  const [children, setChildren] = useState(0);
  const [source, setSource] = useState<BookingSource>('front_desk');
  const [pendingPayment, setPendingPayment] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const category = categories.find((c) => c.id === categoryId);
  const categoryRooms = useMemo(
    () =>
      rooms.filter(
        (r) => r.categoryId === categoryId && r.housekeepingStatus !== 'out_of_order',
      ),
    [categoryId, rooms],
  );

  const estimatedTotalCentavos = useMemo(() => {
    try {
      const nights = nightsOf(checkIn, checkOut).length;
      return (category?.baseRateCentavos ?? 0) * nights;
    } catch {
      return 0;
    }
  }, [category?.baseRateCentavos, checkIn, checkOut]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await hmsCallables.createBooking({
        propertyId,
        categoryId,
        roomId: roomId ? roomId : null,
        checkIn,
        checkOut,
        adults,
        children,
        guest: {
          fullName: fullName.trim(),
          email: email.trim(),
          phone: phone.trim(),
        },
        source,
        pendingPayment,
        idempotencyKey,
      });
      toast.success(`Booking ${res.confirmationCode} created.`);
      setIdempotencyKey(crypto.randomUUID());
      onCreated(res.bookingId);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <SheetHeader>
        <SheetTitle>New Booking</SheetTitle>
        <SheetDescription>
          Create a direct front-desk or walk-in reservation in flat PHP rates.
        </SheetDescription>
      </SheetHeader>

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex-1 space-y-4 overflow-y-auto px-6 py-5"
      >
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="qb-category">Room Category</Label>
            <select
              id="qb-category"
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setRoomId('');
                setIdempotencyKey(crypto.randomUUID());
              }}
              className="mt-1.5 h-9 w-full rounded-md border border-[#E5E7EB] bg-white px-2.5 text-sm"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({formatPhpFromCentavos(c.baseRateCentavos)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <Label htmlFor="qb-room">Room Assignment</Label>
            <select
              id="qb-room"
              value={roomId}
              onChange={(e) => {
                setRoomId(e.target.value);
                setIdempotencyKey(crypto.randomUUID());
              }}
              className="mt-1.5 h-9 w-full rounded-md border border-[#E5E7EB] bg-white px-2.5 text-sm"
            >
              <option value="">Unassigned (Category Lock)</option>
              {categoryRooms.map((r) => (
                <option key={r.id} value={r.id}>
                  Room {r.roomNumber} ({r.housekeepingStatus})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="qb-checkin">Check-in</Label>
            <Input
              id="qb-checkin"
              type="date"
              required
              value={checkIn}
              onChange={(e) => {
                setCheckIn(e.target.value);
                setIdempotencyKey(crypto.randomUUID());
              }}
              className="mt-1.5 tabular-nums"
            />
          </div>
          <div>
            <Label htmlFor="qb-checkout">Check-out</Label>
            <Input
              id="qb-checkout"
              type="date"
              required
              value={checkOut}
              onChange={(e) => {
                setCheckOut(e.target.value);
                setIdempotencyKey(crypto.randomUUID());
              }}
              className="mt-1.5 tabular-nums"
            />
          </div>
        </div>

        <div>
          <Label htmlFor="qb-guest-name">Guest Full Name</Label>
          <Input
            id="qb-guest-name"
            required
            placeholder="e.g. Maria Clara Santos"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="mt-1.5"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="qb-guest-email">Email</Label>
            <Input
              id="qb-guest-email"
              type="email"
              required
              placeholder="guest@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5"
            />
          </div>
          <div>
            <Label htmlFor="qb-guest-phone">Mobile Phone</Label>
            <Input
              id="qb-guest-phone"
              required
              placeholder="+63 917 000 0000"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1.5 tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div>
            <Label htmlFor="qb-adults">Adults</Label>
            <Input
              id="qb-adults"
              type="number"
              min={1}
              max={10}
              value={adults}
              onChange={(e) => setAdults(Number(e.target.value) || 1)}
              className="mt-1.5 tabular-nums"
            />
          </div>
          <div>
            <Label htmlFor="qb-children">Children</Label>
            <Input
              id="qb-children"
              type="number"
              min={0}
              max={10}
              value={children}
              onChange={(e) => setChildren(Number(e.target.value) || 0)}
              className="mt-1.5 tabular-nums"
            />
          </div>
          <div>
            <Label htmlFor="qb-source">Source</Label>
            <select
              id="qb-source"
              value={source}
              onChange={(e) => setSource(e.target.value as BookingSource)}
              className="mt-1.5 h-9 w-full rounded-md border border-[#E5E7EB] bg-white px-2 text-sm"
            >
              <option value="front_desk">Front Desk</option>
              <option value="walk_in">Walk-In</option>
              <option value="web_direct">Direct</option>
            </select>
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm text-[#374151] cursor-pointer">
          <input
            type="checkbox"
            checked={pendingPayment}
            onChange={(e) => setPendingPayment(e.target.checked)}
            className="h-4 w-4 rounded border-[#E5E7EB]"
          />
          <span>Create as Pending Payment (awaiting PayMongo link)</span>
        </label>

        <div className="flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#FAF9F7] px-4 py-3 text-sm">
          <span className="font-medium text-[#4B5563]">Estimated Flat Total</span>
          <span className="text-base font-semibold text-[#111827] tabular-nums">
            {formatPhpFromCentavos(estimatedTotalCentavos)}
          </span>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          disabled={submitting}
          className="w-full"
        >
          {submitting ? 'Creating Booking...' : 'Confirm Booking'}
        </Button>
      </form>
    </>
  );
}
