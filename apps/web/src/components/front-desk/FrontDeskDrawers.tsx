'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  KeyRound,
  LogIn,
  Plus,
  Printer,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  addDays,
  buildBookingTransactionReceipt,
  buildGuestRegistrationCard,
  deriveBoardStatus,
  FOLIO_EXTRA_PRESETS,
  formatPhpFromCentavos,
  nightsOf,
  PAYMENT_METHOD_HINTS,
  sumCentavos,
  type BookingDoc,
  type BookingSource,
  type FolioExtraCategory,
  type FolioExtraItem,
  type GuestRegistrationCardDto,
  type HousekeepingStatus,
  type KeyLogDoc,
  type MovePricingMode,
  type NightAuditDayDoc,
  type PaymentMethodHint,
  type PaymentSessionDoc,
  type PropertyDoc,
  type RoomCategoryDoc,
  type RoomDoc,
  type RoomScheduleDoc,
  type StaffRole,
  type TransactionDoc,
  type TransactionReceiptDto,
} from '@hms/domain';
import { getFirebaseClient, isEmulatorMode } from '@/lib/firebase';
import { hmsCallables } from '@/lib/callables';
import {
  BOARD_STATUS_META,
  cn,
  findActiveRoomBooking,
  getErrorMessage,
  HOUSEKEEPING_STATUS_META,
  parseDrawerParam,
  PLACEMENT_TAG_LABELS,
  type DrawerState,
} from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ReceiptModal } from '@/components/receipts/ReceiptModal';
import { getConflictFreeCandidateRooms } from '@/components/front-desk/ArrivalsCheckInDesk';
import { RegistrationCardModal } from '@/components/front-desk/RegistrationCardModal';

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
  transactions?: readonly TransactionDoc[];
  roomSchedules?: readonly RoomScheduleDoc[];
  keyLogs?: readonly KeyLogDoc[];
  auditDays?: readonly NightAuditDayDoc[];
  property?: PropertyDoc | null;
  onMoveRoom: (
    bookingId: string,
    targetRoomId: string,
    pricingMode?: MovePricingMode,
  ) => Promise<void>;
}

function parsePhpInputToCentavos(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) return Number.NaN;
  const pesos = Number(match[1]);
  const cents = Number((match[2] ?? '').padEnd(2, '0'));
  const centavos = pesos * 100 + cents;
  return Number.isSafeInteger(centavos) ? centavos : Number.NaN;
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
  transactions = [],
  roomSchedules = [],
  keyLogs = [],
  auditDays = [],
  property = null,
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
            businessDate={businessDate}
            actorUid={actorUid}
            role={role}
            property={property}
            rooms={rooms}
            categories={categories}
            roomSchedules={roomSchedules}
            paymentSessions={paymentSessions}
            transactions={transactions}
            keyLogs={keyLogs}
            auditDays={auditDays}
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
  businessDate,
  actorUid,
  role,
  property,
  rooms,
  categories,
  roomSchedules,
  paymentSessions,
  transactions,
  keyLogs,
  auditDays,
  onMoveRoom,
  onClose,
}: {
  booking: BookingDoc | null;
  propertyId: string;
  businessDate: string;
  actorUid: string;
  role: StaffRole;
  property: PropertyDoc | null;
  rooms: readonly RoomDoc[];
  categories: readonly RoomCategoryDoc[];
  roomSchedules: readonly RoomScheduleDoc[];
  paymentSessions: readonly PaymentSessionDoc[];
  transactions: readonly TransactionDoc[];
  keyLogs: readonly KeyLogDoc[];
  auditDays: readonly NightAuditDayDoc[];
  onMoveRoom: (
    bookingId: string,
    targetRoomId: string,
    pricingMode?: MovePricingMode,
  ) => Promise<void>;
  onClose: () => void;
}) {
  const defaultExtraPreset = FOLIO_EXTRA_PRESETS[0]!;
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState<string>(booking?.roomId ?? '');
  const [inlineAssignRoomId, setInlineAssignRoomId] = useState<string>('');
  const [pricingMode, setPricingMode] = useState<MovePricingMode>('complimentary_upgrade');
  const [modCheckIn, setModCheckIn] = useState<string>(booking?.checkIn ?? '');
  const [modCheckOut, setModCheckOut] = useState<string>(booking?.checkOut ?? '');
  const [refundSessionId, setRefundSessionId] = useState<string>('');
  const [refundAmountPhp, setRefundAmountPhp] = useState<string>('');
  const [refundReason, setRefundReason] = useState<string>('Guest refund');
  const [methodHint, setMethodHint] = useState<PaymentMethodHint>('qrph');
  const [paymentIdemKey, setPaymentIdemKey] = useState<string>(() =>
    crypto.randomUUID(),
  );
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [activeReceipt, setActiveReceipt] = useState<TransactionReceiptDto | null>(null);
  const [regCardOpen, setRegCardOpen] = useState(false);
  const [activeRegCard, setActiveRegCard] = useState<GuestRegistrationCardDto | null>(null);
  const [extraCategory, setExtraCategory] = useState<FolioExtraCategory>(
    defaultExtraPreset.category,
  );
  const [extraLabel, setExtraLabel] = useState<string>(defaultExtraPreset.label);
  const [extraPricePhp, setExtraPricePhp] = useState<string>(
    (defaultExtraPreset.defaultUnitPriceCentavos / 100).toFixed(2),
  );
  const [extraQty, setExtraQty] = useState<string>('1');
  const [extraNotes, setExtraNotes] = useState<string>('');
  const [keyTag, setKeyTag] = useState<string>('');
  const [keyCountInput, setKeyCountInput] = useState<string>('1');

  useEffect(() => {
    setSelectedRoomId(booking?.roomId ?? rooms[0]?.id ?? '');
    setInlineAssignRoomId('');
    setPricingMode('complimentary_upgrade');
    setModCheckIn(booking?.checkIn ?? '');
    setModCheckOut(booking?.checkOut ?? '');
  }, [booking?.checkIn, booking?.checkOut, booking?.id, booking?.roomId, rooms]);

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
  const paidSessions = relatedSessions.filter((s) => s.status === 'paid');
  const relatedTransactions = transactions.filter((t) => t.bookingId === booking.id);
  const netPaidCentavos = Math.max(0, booking.paidCentavos - (booking.refundedCentavos ?? 0));
  const canIssueRefund =
    (role === 'owner' || role === 'admin') && paidSessions.length > 0 && netPaidCentavos > 0;
  const activeRefundSessionId =
    refundSessionId && paidSessions.some((s) => s.id === refundSessionId)
      ? refundSessionId
      : (paidSessions[0]?.id ?? '');
  const selectedRefundSession =
    paidSessions.find((s) => s.id === activeRefundSessionId) ?? paidSessions[0] ?? null;
  const selectedSessionRemainingCentavos = selectedRefundSession
    ? Math.max(
        0,
        selectedRefundSession.amountCentavos - (selectedRefundSession.refundedCentavos ?? 0),
      )
    : 0;
  const maxSessionRefundCentavos = Math.min(netPaidCentavos, selectedSessionRemainingCentavos);
  const showSim = isEmulatorMode();
  const conflictFreeRooms = getConflictFreeCandidateRooms(booking, rooms, roomSchedules);
  const chosenInlineRoomId =
    inlineAssignRoomId && conflictFreeRooms.some((r) => r.id === inlineAssignRoomId)
      ? inlineAssignRoomId
      : (conflictFreeRooms[0]?.id ?? '');

  const openReceipt = (options?: {
    focusTransaction?: TransactionDoc | null;
    focusSession?: PaymentSessionDoc | null;
  }) => {
    const dto = buildBookingTransactionReceipt({
      booking,
      categoryName,
      property,
      transactions: relatedTransactions,
      paymentSessions: relatedSessions,
      focusTransaction: options?.focusTransaction ?? null,
      focusSession: options?.focusSession ?? null,
      scope: 'staff',
      roomLabel: assignedRoom ? `Room ${assignedRoom.roomNumber}` : undefined,
    });
    setActiveReceipt(dto);
    setReceiptOpen(true);
  };

  const openRegistrationCard = () => {
    const dto = buildGuestRegistrationCard({
      booking,
      categoryName,
      roomNumber: assignedRoom?.roomNumber ?? null,
      property,
    });
    setActiveRegCard(dto);
    setRegCardOpen(true);
  };

  const isDayLocked = auditDays.some(
    (d) => d.businessDate === businessDate && d.status === 'locked',
  );
  const folioExtras = booking.folioExtras ?? [];
  const activeExtras = folioExtras.filter((e) => e.status === 'active');
  const extrasTotalCentavos =
    booking.extrasTotalCentavos ?? sumCentavos(activeExtras.map((e) => e.totalCentavos));
  const roomChargesCentavos = Math.max(0, booking.totalCentavos - extrasTotalCentavos);
  const canModifyFolio = booking.status !== 'cancelled' && booking.status !== 'no_show';
  const activeKeyCount = booking.activeKeyCount ?? 0;
  const bookingKeyLogs = keyLogs.filter((k) => k.bookingId === booking.id).slice(0, 10);

  const handleCategoryChange = (nextCategory: FolioExtraCategory) => {
    setExtraCategory(nextCategory);
    const preset = FOLIO_EXTRA_PRESETS.find((p) => p.category === nextCategory);
    if (preset) {
      setExtraLabel(preset.label);
      setExtraPricePhp((preset.defaultUnitPriceCentavos / 100).toFixed(2));
    } else {
      setExtraLabel('');
      setExtraPricePhp('');
    }
  };

  const handleAddExtra = () => {
    const trimmedLabel = extraLabel.trim();
    if (!trimmedLabel) {
      toast.error('Enter an extra item description.');
      return;
    }
    const parsedCentavos = parsePhpInputToCentavos(extraPricePhp);
    if (parsedCentavos === null || !Number.isSafeInteger(parsedCentavos) || parsedCentavos <= 0) {
      toast.error('Enter a valid positive PHP amount (up to 2 decimals).');
      return;
    }
    const parsedQty = Number.parseInt(extraQty, 10);
    if (!Number.isSafeInteger(parsedQty) || parsedQty < 1 || parsedQty > 99) {
      toast.error('Quantity must be an integer between 1 and 99.');
      return;
    }

    void runAction(
      'addExtra',
      async () => {
        await hmsCallables.addFolioExtra({
          propertyId,
          bookingId: booking.id,
          category: extraCategory,
          label: trimmedLabel,
          unitPriceCentavos: parsedCentavos,
          quantity: parsedQty,
          businessDate,
          ...(extraNotes.trim() ? { notes: extraNotes.trim() } : {}),
          idempotencyKey: crypto.randomUUID(),
        });
        setExtraNotes('');
        setExtraQty('1');
      },
      `Added ${trimmedLabel} to folio.`,
    );
  };

  const handleAdjustExtraQty = (extra: FolioExtraItem, delta: number) => {
    const nextQty = extra.quantity + delta;
    if (nextQty < 1 || nextQty > 99) return;
    void runAction(
      `adjExtra:${extra.id}`,
      () =>
        hmsCallables.adjustFolioExtra({
          propertyId,
          bookingId: booking.id,
          extraId: extra.id,
          action: 'update',
          quantity: nextQty,
          businessDate,
          idempotencyKey: crypto.randomUUID(),
        }),
      `Updated ${extra.label} quantity to ${nextQty}.`,
    );
  };

  const handleVoidExtra = (extra: FolioExtraItem) => {
    void runAction(
      `voidExtra:${extra.id}`,
      () =>
        hmsCallables.adjustFolioExtra({
          propertyId,
          bookingId: booking.id,
          extraId: extra.id,
          action: 'void',
          reason: 'Voided by front desk',
          businessDate,
          idempotencyKey: crypto.randomUUID(),
        }),
      `Voided ${extra.label}.`,
    );
  };

  const handleKeyEvent = (action: 'issued' | 'returned') => {
    const parsedCount = Number.parseInt(keyCountInput, 10);
    if (!Number.isSafeInteger(parsedCount) || parsedCount < 1 || parsedCount > 10) {
      toast.error('Key count must be an integer between 1 and 10.');
      return;
    }
    void runAction(
      `key:${action}`,
      async () => {
        await hmsCallables.recordPhysicalKeyEvent({
          propertyId,
          bookingId: booking.id,
          action,
          keyCount: parsedCount,
          ...(keyTag.trim() ? { keyTag: keyTag.trim() } : {}),
          idempotencyKey: crypto.randomUUID(),
        });
        setKeyTag('');
        setKeyCountInput('1');
      },
      action === 'issued'
        ? `Issued ${parsedCount} physical key${parsedCount === 1 ? '' : 's'}.`
        : `Recorded return of ${parsedCount} physical key${parsedCount === 1 ? '' : 's'}.`,
    );
  };

  const readinessSteps = [
    { label: '1. Room Assigned', done: Boolean(assignedRoom) },
    { label: '2. Room Ready', done: assignedRoom?.housekeepingStatus === 'ready' },
    { label: '3. Folio Settled', done: booking.balanceCentavos === 0 },
    {
      label: '4. Checked In',
      done: booking.status === 'checked_in' || booking.status === 'checked_out',
    },
  ];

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
            {/* 4-Step Stay & Check-In Readiness Bar */}
            <div
              aria-label="Stay and check-in readiness"
              className="rounded-lg border border-border-card bg-surface-subtle p-3.5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  Stay &amp; Check-In Readiness
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={openRegistrationCard}
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Registration Card</span>
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => openReceipt()}
                  >
                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Print Folio Receipt</span>
                  </Button>
                </div>
              </div>
              <ol className="grid grid-cols-2 gap-2">
                {readinessSteps.map((step) => (
                  <li
                    key={step.label}
                    className={cn(
                      'flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold',
                      step.done
                        ? 'border-[#059669] bg-[#ECFDF5] text-[#065F46] dark:border-[#34D399] dark:bg-[#064E3B] dark:text-[#A7F3D0]'
                        : 'border-border-card bg-surface text-ink-muted',
                    )}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{step.label}</span>
                  </li>
                ))}
              </ol>

              {booking.status === 'confirmed' && !assignedRoom ? (
                <div className="rounded-md border border-[#D97706] bg-[#FFFBEB] p-3 text-xs text-[#92400E] dark:border-[#FBBF24] dark:bg-[#78350F] dark:text-[#FDE68A] space-y-2">
                  <p className="font-semibold">
                    Assign a conflict-free room before check-in:
                  </p>
                  {conflictFreeRooms.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <Select
                          aria-label="Assign conflict-free room"
                          value={chosenInlineRoomId}
                          onChange={(e) => setInlineAssignRoomId(e.target.value)}
                        >
                          {conflictFreeRooms.map((r) => (
                            <option key={r.id} value={r.id}>
                              Room {r.roomNumber} (
                              {HOUSEKEEPING_STATUS_META[r.housekeepingStatus].label})
                            </option>
                          ))}
                        </Select>
                      </div>
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={!chosenInlineRoomId || busyAction !== null}
                        onClick={() =>
                          void runAction(
                            'inlineAssign',
                            () =>
                              onMoveRoom(
                                booking.id,
                                chosenInlineRoomId,
                                'complimentary_upgrade',
                              ),
                            'Room assigned.',
                          )
                        }
                      >
                        Assign Room
                      </Button>
                    </div>
                  ) : (
                    <p>No conflict-free rooms available in {categoryName}.</p>
                  )}
                </div>
              ) : null}

              {booking.status === 'confirmed' &&
              assignedRoom &&
              assignedRoom.housekeepingStatus !== 'ready' ? (
                <div className="rounded-md border border-[#EA580C] bg-[#FFF7ED] p-3 text-xs text-[#9A3412] dark:border-[#FB923C] dark:bg-[#7C2D12] dark:text-[#FED7AA] space-y-2">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      Room {assignedRoom.roomNumber} is{' '}
                      {HOUSEKEEPING_STATUS_META[assignedRoom.housekeepingStatus].label}.
                    </span>
                  </div>
                  {assignedRoom.housekeepingStatus === 'out_of_order' ? (
                    conflictFreeRooms.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <Select
                            aria-label="Move to conflict-free ready room"
                            value={chosenInlineRoomId}
                            onChange={(e) => setInlineAssignRoomId(e.target.value)}
                          >
                            {conflictFreeRooms.map((r) => (
                              <option key={r.id} value={r.id}>
                                Room {r.roomNumber} (
                                {HOUSEKEEPING_STATUS_META[r.housekeepingStatus].label})
                              </option>
                            ))}
                          </Select>
                        </div>
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={!chosenInlineRoomId || busyAction !== null}
                          onClick={() =>
                            void runAction(
                              'moveOoo',
                              () =>
                                onMoveRoom(
                                  booking.id,
                                  chosenInlineRoomId,
                                  'complimentary_upgrade',
                                ),
                              'Moved to conflict-free room.',
                            )
                          }
                        >
                          Move to Ready Room
                        </Button>
                      </div>
                    ) : (
                      <p>No conflict-free rooms available in {categoryName}.</p>
                    )
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction(
                          'markReady',
                          async () => {
                            const { db } = getFirebaseClient();
                            await updateDoc(
                              doc(db, 'properties', propertyId, 'rooms', assignedRoom.id),
                              {
                                housekeepingStatus: 'ready',
                                housekeepingUpdatedBy: actorUid,
                                housekeepingUpdatedAt: serverTimestamp(),
                              },
                            );
                          },
                          `Room ${assignedRoom.roomNumber} marked ready.`,
                        )
                      }
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {busyAction === 'markReady' ? 'Marking...' : 'Mark Room Ready'}
                      </span>
                    </Button>
                  )}
                </div>
              ) : null}

              {booking.status === 'confirmed' ? (
                <Button
                  variant="primary"
                  size="md"
                  className="w-full"
                  disabled={
                    busyAction !== null ||
                    !assignedRoom ||
                    assignedRoom.housekeepingStatus !== 'ready'
                  }
                  onClick={() =>
                    void runAction(
                      'checkInSummary',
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
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {busyAction === 'checkInSummary' ? 'Checking in...' : 'Check In Guest'}
                  </span>
                </Button>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-border-card bg-surface-subtle p-4">
              <div>
                <span className="text-xs text-ink-muted">Check-in</span>
                <p className="mt-0.5 font-semibold text-ink tabular-nums">{booking.checkIn}</p>
              </div>
              <div>
                <span className="text-xs text-ink-muted">Check-out</span>
                <p className="mt-0.5 font-semibold text-ink tabular-nums">{booking.checkOut}</p>
              </div>
              <div>
                <span className="text-xs text-ink-muted">Assigned Room</span>
                <p className="mt-0.5 font-semibold text-ink tabular-nums">
                  {assignedRoom ? `Room ${assignedRoom.roomNumber}` : 'Unassigned'}
                </p>
              </div>
              <div>
                <span className="text-xs text-ink-muted">Nights / Guests</span>
                <p className="mt-0.5 font-semibold text-ink tabular-nums">
                  {booking.nights} night{booking.nights === 1 ? '' : 's'} ·{' '}
                  {booking.adults}A {booking.children}C
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-border-card bg-surface p-4 space-y-2">
              <h3 className="text-xs font-semibold text-ink-muted">Guest Contact</h3>
              <p className="font-medium text-ink">{booking.guest.fullName}</p>
              <p className="text-xs text-ink-muted">{booking.guest.email}</p>
              <p className="text-xs text-ink-muted tabular-nums">
                {booking.guest.phone}
              </p>
            </div>

            <div className="rounded-lg border border-border-card bg-surface p-4 space-y-2">
              <h3 className="text-xs font-semibold text-ink-muted">
                Flat PHP Folio Summary
              </h3>
              <div className="flex justify-between text-sm text-ink">
                <span>Room Stay Charges</span>
                <span className="font-semibold tabular-nums">
                  {formatPhpFromCentavos(roomChargesCentavos)}
                </span>
              </div>
              <div className="flex justify-between text-sm text-ink">
                <span>Extras &amp; Incidentals</span>
                <span className="font-semibold tabular-nums">
                  {formatPhpFromCentavos(extrasTotalCentavos)}
                </span>
              </div>
              <div className="flex justify-between text-sm text-ink">
                <span>Total Folio Charges</span>
                <span className="font-semibold tabular-nums">
                  {formatPhpFromCentavos(booking.totalCentavos)}
                </span>
              </div>
              <div className="flex justify-between text-sm text-[#065F46] dark:text-[#A7F3D0]">
                <span>Paid via PayMongo</span>
                <span className="font-semibold tabular-nums">
                  {formatPhpFromCentavos(booking.paidCentavos)}
                </span>
              </div>
              <div className="flex justify-between border-t border-border-divider pt-2 text-sm font-semibold text-ink">
                <span>Balance Due</span>
                <span className="tabular-nums">
                  {formatPhpFromCentavos(booking.balanceCentavos)}
                </span>
              </div>
            </div>

            {/* R1: Folio Extras & Incidentals */}
            <section
              aria-label="Folio Extras and Incidentals"
              className="rounded-lg border border-border-card bg-surface p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  Folio Extras &amp; Incidentals
                </h3>
                <Badge variant="brand" className="tabular-nums">
                  {activeExtras.length} Active
                </Badge>
              </div>

              {isDayLocked ? (
                <div
                  role="status"
                  className="rounded-md border border-[#D97706] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E] dark:border-[#FBBF24] dark:bg-[#78350F] dark:text-[#FDE68A]"
                >
                  Business day {businessDate} is locked by Night Audit. Folio extra additions and adjustments are disabled.
                </div>
              ) : null}

              {folioExtras.length === 0 ? (
                <p className="text-xs text-ink-muted">
                  No extras or incidentals posted yet.
                </p>
              ) : (
                <ul className="divide-y divide-border-divider rounded-md border border-border-divider bg-surface-subtle">
                  {folioExtras.map((extra) => (
                    <li
                      key={extra.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              'font-semibold text-ink',
                              extra.status === 'voided' ? 'line-through text-ink-muted' : '',
                            )}
                          >
                            {extra.label}
                          </span>
                          <Badge variant={extra.status === 'active' ? 'success' : 'neutral'}>
                            {extra.status}
                          </Badge>
                        </div>
                        <p className="text-ink-muted tabular-nums">
                          {extra.quantity} × {formatPhpFromCentavos(extra.unitPriceCentavos)} ·{' '}
                          <span className="font-semibold text-ink">
                            {formatPhpFromCentavos(extra.totalCentavos)}
                          </span>
                        </p>
                        {extra.notes ? (
                          <p className="text-[11px] text-ink-muted">{extra.notes}</p>
                        ) : null}
                      </div>

                      {extra.status === 'active' && canModifyFolio ? (
                        <div className="flex items-center gap-1">
                          <Button
                            variant="secondary"
                            size="sm"
                            aria-label={`Decrease quantity for ${extra.label}`}
                            disabled={
                              busyAction !== null || isDayLocked || extra.quantity <= 1
                            }
                            onClick={() => handleAdjustExtraQty(extra, -1)}
                            className="h-8 px-2 text-xs"
                          >
                            -1 Qty
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            aria-label={`+1 Qty for ${extra.label}`}
                            disabled={
                              busyAction !== null || isDayLocked || extra.quantity >= 99
                            }
                            onClick={() => handleAdjustExtraQty(extra, 1)}
                            className="h-8 px-2 text-xs"
                          >
                            +1 Qty
                          </Button>
                          <Button
                            variant="danger"
                            size="sm"
                            aria-label={`Void Extra ${extra.label}`}
                            disabled={busyAction !== null || isDayLocked}
                            onClick={() => handleVoidExtra(extra)}
                            className="h-8 px-2 text-xs"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            <span>Void</span>
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}

              {canModifyFolio ? (
                <div className="space-y-2.5 border-t border-border-divider pt-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="folio-extra-category">Extra Category</Label>
                      <Select
                        id="folio-extra-category"
                        wrapperClassName="mt-1"
                        value={extraCategory}
                        onChange={(e) =>
                          handleCategoryChange(e.target.value as FolioExtraCategory)
                        }
                      >
                        {FOLIO_EXTRA_PRESETS.map((preset) => (
                          <option key={preset.category} value={preset.category}>
                            {preset.label} ({formatPhpFromCentavos(preset.defaultUnitPriceCentavos)})
                          </option>
                        ))}
                        <option value="other">Custom / Other</option>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="folio-extra-label">Description</Label>
                      <Input
                        id="folio-extra-label"
                        value={extraLabel}
                        onChange={(e) => setExtraLabel(e.target.value)}
                        placeholder="e.g. Extra Bed, Airport Transfer"
                        className="mt-1"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label htmlFor="folio-extra-price">Unit Price (PHP)</Label>
                      <Input
                        id="folio-extra-price"
                        type="text"
                        inputMode="decimal"
                        value={extraPricePhp}
                        onChange={(e) => setExtraPricePhp(e.target.value)}
                        placeholder="350.00"
                        className="mt-1 tabular-nums"
                      />
                    </div>
                    <div>
                      <Label htmlFor="folio-extra-qty">Quantity</Label>
                      <Input
                        id="folio-extra-qty"
                        type="number"
                        min={1}
                        max={99}
                        value={extraQty}
                        onChange={(e) => setExtraQty(e.target.value)}
                        className="mt-1 tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <Label htmlFor="folio-extra-notes">Notes (Optional)</Label>
                    <Input
                      id="folio-extra-notes"
                      value={extraNotes}
                      onChange={(e) => setExtraNotes(e.target.value)}
                      placeholder="Optional staff reference"
                      className="mt-1"
                    />
                  </div>

                  <Button
                    variant="primary"
                    size="sm"
                    className="w-full"
                    disabled={busyAction !== null || isDayLocked}
                    onClick={handleAddExtra}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{busyAction === 'addExtra' ? 'Adding Extra...' : 'Add Extra'}</span>
                  </Button>
                </div>
              ) : null}
            </section>

            {/* R3: Physical Key Log & Custody */}
            <section
              aria-label="Physical Key Log"
              className="rounded-lg border border-border-card bg-surface p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  Physical Key Log
                </h3>
                <Badge
                  variant={activeKeyCount > 0 ? 'brand' : 'neutral'}
                  className="tabular-nums"
                >
                  <KeyRound className="h-3 w-3" aria-hidden="true" />
                  <span>
                    {activeKeyCount > 0 ? `Keys Out: ${activeKeyCount}` : 'No Keys Issued'}
                  </span>
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="drawer-key-tag">Key Tag (Optional)</Label>
                  <Input
                    id="drawer-key-tag"
                    value={keyTag}
                    onChange={(e) => setKeyTag(e.target.value)}
                    placeholder="e.g. Brass Key #101A"
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label htmlFor="drawer-key-count">Key Count</Label>
                  <Input
                    id="drawer-key-count"
                    type="number"
                    min={1}
                    max={10}
                    value={keyCountInput}
                    onChange={(e) => setKeyCountInput(e.target.value)}
                    className="mt-1 tabular-nums"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  className="flex-1"
                  disabled={
                    busyAction !== null ||
                    isDayLocked ||
                    !booking.roomId ||
                    (booking.status !== 'confirmed' && booking.status !== 'checked_in') ||
                    activeKeyCount >= 10
                  }
                  onClick={() => handleKeyEvent('issued')}
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Issue Key</span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="flex-1"
                  disabled={busyAction !== null || isDayLocked || activeKeyCount <= 0}
                  onClick={() => handleKeyEvent('returned')}
                >
                  <span>Return Key</span>
                </Button>
              </div>

              {bookingKeyLogs.length === 0 ? (
                <p className="text-xs text-ink-muted">No physical key events logged yet.</p>
              ) : (
                <ul className="divide-y divide-border-divider rounded-md border border-border-divider bg-surface-subtle">
                  {bookingKeyLogs.map((log) => (
                    <li
                      key={log.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-1.5">
                        <Badge variant={log.action === 'issued' ? 'brand' : 'success'}>
                          {log.action}
                        </Badge>
                        <span className="font-semibold text-ink tabular-nums">
                          {log.keyCount} key{log.keyCount === 1 ? '' : 's'}
                        </span>
                        {log.keyTag ? (
                          <span className="text-ink-muted">· {log.keyTag}</span>
                        ) : null}
                      </div>
                      <span className="text-ink-muted tabular-nums">
                        Room {log.roomNumber} · {log.businessDate}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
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
              <>
                <div className="rounded-lg border border-border-card bg-surface-subtle p-4 space-y-2.5">
                  <Label htmlFor="drawer-move-room">Assign / Move Room</Label>
                  <div className="space-y-2">
                    <Select
                      id="drawer-move-room"
                      value={selectedRoomId}
                      onChange={(e) => setSelectedRoomId(e.target.value)}
                    >
                      {rooms.map((r) => (
                        <option key={r.id} value={r.id}>
                          Room {r.roomNumber} ({r.housekeepingStatus.replace('_', ' ')})
                        </option>
                      ))}
                    </Select>
                    <Label htmlFor="drawer-move-pricing-mode" className="block text-xs text-ink-muted">
                      Category Move Pricing Policy
                    </Label>
                    <div className="flex flex-wrap gap-2">
                      <Select
                        id="drawer-move-pricing-mode"
                        wrapperClassName="flex-1 min-w-[180px]"
                        value={pricingMode}
                        onChange={(e) => setPricingMode(e.target.value as MovePricingMode)}
                      >
                        <option value="complimentary_upgrade">
                          Complimentary Upgrade (keep rate)
                        </option>
                        <option value="reprice">Reprice to Target Category</option>
                      </Select>
                      <Button
                        variant="secondary"
                        disabled={
                          busyAction !== null ||
                          !selectedRoomId ||
                          selectedRoomId === booking.roomId
                        }
                        onClick={() => {
                          setBusyAction('move');
                          void onMoveRoom(booking.id, selectedRoomId, pricingMode).finally(() =>
                            setBusyAction(null),
                          );
                        }}
                      >
                        Move Room
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-border-card bg-surface-subtle p-4 space-y-2.5">
                  <h3 className="text-xs font-semibold text-ink-muted">Modify Stay Dates</h3>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label htmlFor="drawer-mod-checkin">New Check-in</Label>
                      <Input
                        id="drawer-mod-checkin"
                        type="date"
                        value={modCheckIn}
                        onChange={(e) => setModCheckIn(e.target.value)}
                        className="mt-1 tabular-nums"
                      />
                    </div>
                    <div>
                      <Label htmlFor="drawer-mod-checkout">New Check-out</Label>
                      <Input
                        id="drawer-mod-checkout"
                        type="date"
                        value={modCheckOut}
                        onChange={(e) => setModCheckOut(e.target.value)}
                        className="mt-1 tabular-nums"
                      />
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={
                      busyAction !== null ||
                      !modCheckIn ||
                      !modCheckOut ||
                      (modCheckIn === booking.checkIn && modCheckOut === booking.checkOut)
                    }
                    onClick={() =>
                      void runAction(
                        'modifyDates',
                        () =>
                          hmsCallables.modifyBookingDates({
                            propertyId,
                            bookingId: booking.id,
                            newCheckIn: modCheckIn,
                            newCheckOut: modCheckOut,
                            idempotencyKey: crypto.randomUUID(),
                          }),
                        'Stay dates updated.',
                      )
                    }
                  >
                    {busyAction === 'modifyDates' ? 'Updating Dates...' : 'Update Dates'}
                  </Button>
                </div>
              </>
            ) : null}
          </TabsContent>

          <TabsContent value="paymongo" className="space-y-4">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border-card bg-surface px-4 py-3">
              <div>
                <p className="text-xs font-semibold text-ink">Philippine Official Folio</p>
                <p className="text-[11px] text-ink-muted">
                  A4/Letter &amp; 80mm thermal POS layout
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => openReceipt()}>
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Print Folio Receipt</span>
              </Button>
            </div>

            <div className="rounded-lg border border-border-card bg-surface-subtle p-4 space-y-3">
              <div>
                <Label htmlFor="booking-paymongo-method">PayMongo Method</Label>
                <Select
                  id="booking-paymongo-method"
                  wrapperClassName="mt-1.5"
                  value={methodHint}
                  onChange={(e) => setMethodHint(e.target.value as PaymentMethodHint)}
                >
                  {PAYMENT_METHOD_HINTS.map((m) => (
                    <option key={m} value={m}>
                      {METHOD_LABELS[m]}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                variant="primary"
                className="w-full"
                disabled={
                  busyAction !== null ||
                  booking.balanceCentavos <= 0 ||
                  booking.status === 'cancelled' ||
                  booking.status === 'no_show'
                }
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
              <h3 className="text-xs font-semibold text-ink-muted">
                PayMongo Financial Ledger
              </h3>
              {relatedTransactions.length === 0 ? (
                <p className="text-xs text-ink-muted">No ledger entries recorded yet.</p>
              ) : (
                <ul className="divide-y divide-border-divider rounded-lg border border-border-card bg-surface">
                  {relatedTransactions.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-ink">
                          {entry.type.replace(/_/g, ' ')}
                        </span>
                        <span className="ml-1.5 text-ink-muted">{entry.reason}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Badge
                          variant={
                            entry.type === 'paymongo_refund'
                              ? 'warning'
                              : entry.direction === 'credit'
                                ? 'success'
                                : 'neutral'
                          }
                        >
                          {entry.direction}
                        </Badge>
                        <span className="font-semibold text-ink tabular-nums">
                          {formatPhpFromCentavos(entry.amountCentavos)}
                        </span>
                        {(entry.type === 'paymongo_payment' ||
                          entry.type === 'paymongo_refund') && (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Receipt for ${entry.type.replace(/_/g, ' ')}`}
                            onClick={() => openReceipt({ focusTransaction: entry })}
                            className="h-7 px-2 text-[11px]"
                          >
                            <Printer className="h-3 w-3" aria-hidden="true" />
                            <span>Receipt</span>
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {canIssueRefund ? (
              <div className="rounded-lg border border-border-card bg-surface-subtle p-4 space-y-2.5">
                <h3 className="text-xs font-semibold text-ink-muted">
                  Issue PayMongo Refund (Admin / Owner)
                </h3>
                <div>
                  <Label htmlFor="drawer-refund-session">Paid Session</Label>
                  <Select
                    id="drawer-refund-session"
                    wrapperClassName="mt-1"
                    value={activeRefundSessionId}
                    onChange={(e) => setRefundSessionId(e.target.value)}
                  >
                    {paidSessions.map((sess) => {
                      const rem = Math.max(0, sess.amountCentavos - (sess.refundedCentavos ?? 0));
                      return (
                        <option key={sess.id} value={sess.id}>
                          {sess.methodHint} · {formatPhpFromCentavos(rem)} remaining ({sess.id.slice(0, 8)})
                        </option>
                      );
                    })}
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label htmlFor="drawer-refund-php">Refund Amount (PHP)</Label>
                    <Input
                      id="drawer-refund-php"
                      type="text"
                      inputMode="decimal"
                      placeholder={(maxSessionRefundCentavos / 100).toFixed(2)}
                      value={refundAmountPhp}
                      onChange={(e) => setRefundAmountPhp(e.target.value)}
                      className="mt-1 tabular-nums"
                    />
                  </div>
                  <div>
                    <Label htmlFor="drawer-refund-reason">Reason</Label>
                    <Input
                      id="drawer-refund-reason"
                      value={refundReason}
                      onChange={(e) => setRefundReason(e.target.value)}
                      className="mt-1"
                    />
                  </div>
                </div>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={
                    busyAction !== null || !activeRefundSessionId || maxSessionRefundCentavos <= 0
                  }
                  onClick={() => {
                    const parsedCentavos = parsePhpInputToCentavos(refundAmountPhp);
                    const centavos =
                      parsedCentavos === null ? maxSessionRefundCentavos : parsedCentavos;
                    if (!Number.isSafeInteger(centavos) || centavos <= 0) {
                      toast.error('Enter a valid positive refund amount in PHP (up to 2 decimals).');
                      return;
                    }
                    if (centavos > maxSessionRefundCentavos) {
                      toast.error(
                        `Refund exceeds remaining refundable limit (${formatPhpFromCentavos(maxSessionRefundCentavos)}).`,
                      );
                      return;
                    }
                    void runAction(
                      'refund',
                      async () => {
                        await hmsCallables.refundBookingPayment({
                          propertyId,
                          bookingId: booking.id,
                          paymentSessionId: activeRefundSessionId,
                          amountCentavos: centavos,
                          reason: refundReason.trim() || 'Guest refund',
                          idempotencyKey: crypto.randomUUID(),
                        });
                        setRefundAmountPhp('');
                      },
                      'PayMongo refund issued.',
                    );
                  }}
                >
                  {busyAction === 'refund' ? 'Issuing Refund...' : 'Issue PayMongo Refund'}
                </Button>
              </div>
            ) : null}

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-ink-muted">
                Payment Sessions
              </h3>
              {relatedSessions.length === 0 ? (
                <p className="text-xs text-ink-muted">No payment sessions yet.</p>
              ) : (
                relatedSessions.map((sess) => (
                  <div
                    key={sess.id}
                    className="rounded-lg border border-border-card bg-surface p-3 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-ink tabular-nums">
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
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openReceipt({ focusSession: sess })}
                      >
                        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Receipt</span>
                      </Button>
                      {showSim ? (
                        <Link
                          href={`/dev/paymongo-simulator/${sess.id}?propertyId=${encodeURIComponent(propertyId)}`}
                          className="inline-flex h-9 items-center rounded-md border border-brand-ink bg-brand-soft px-3 text-xs font-semibold text-brand-ink hover:bg-surface-hover"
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
  const [checkingIn, setCheckingIn] = useState(false);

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
    if (nextStatus === room.housekeepingStatus) {
      return;
    }
    setUpdatingHk(true);
    try {
      if (nextStatus === 'out_of_order') {
        await hmsCallables.setRoomMaintenanceBlock({
          propertyId,
          roomId: room.id,
          checkIn: businessDate,
          checkOut: addDays(businessDate, 1),
          notes: 'Marked out of order from Front Desk drawer',
          idempotencyKey: crypto.randomUUID(),
        });
      } else if (room.housekeepingStatus === 'out_of_order') {
        await hmsCallables.clearRoomMaintenanceBlock({
          propertyId,
          roomId: room.id,
          targetStatus: nextStatus,
          idempotencyKey: crypto.randomUUID(),
        });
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

  const handleExpressCheckIn = async (booking: BookingDoc) => {
    setCheckingIn(true);
    try {
      await hmsCallables.checkInBooking({
        propertyId,
        bookingId: booking.id,
        idempotencyKey: crypto.randomUUID(),
      });
      toast.success(`${booking.guest.fullName} checked in to Room ${room.roomNumber}.`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setCheckingIn(false);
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
        {activeBooking?.status === 'confirmed' ? (
          <div
            aria-label="Express Check-In"
            className="rounded-lg border border-brand-ink bg-brand-soft p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-brand-ink">
                Express Check-In
              </span>
              <Badge variant="brand" className="tabular-nums">
                {activeBooking.confirmationCode}
              </Badge>
            </div>
            <div>
              <p className="font-semibold text-ink">{activeBooking.guest.fullName}</p>
              <p className="text-xs text-ink-muted tabular-nums">
                {activeBooking.checkIn} → {activeBooking.checkOut} · Balance:{' '}
                {formatPhpFromCentavos(activeBooking.balanceCentavos)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {room.housekeepingStatus === 'dirty' ||
              room.housekeepingStatus === 'cleaning' ? (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={updatingHk || checkingIn}
                  onClick={() => void handleHousekeepingUpdate('ready')}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Mark Room Ready</span>
                </Button>
              ) : null}
              <Button
                variant="primary"
                size="sm"
                className="flex-1"
                disabled={
                  room.housekeepingStatus !== 'ready' || updatingHk || checkingIn
                }
                onClick={() => void handleExpressCheckIn(activeBooking)}
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{checkingIn ? 'Checking in...' : 'Check In Guest'}</span>
              </Button>
            </div>
          </div>
        ) : null}

        {room.placementTags.length > 0 ? (
          <div>
            <h3 className="text-xs font-semibold text-ink-muted">Placement</h3>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {room.placementTags.map((tag) => (
                <Badge key={tag} variant="neutral">
                  {PLACEMENT_TAG_LABELS[tag]}
                </Badge>
              ))}
            </div>
          </div>
        ) : null}

        <div className="rounded-lg border border-border-card bg-surface-subtle p-4 space-y-2.5">
          <h3 className="text-xs font-semibold text-ink-muted">
            Housekeeping Status
          </h3>
          <div className="grid grid-cols-2 gap-2">
            {(
              ['ready', 'dirty', 'cleaning', 'out_of_order'] as HousekeepingStatus[]
            ).map((statusOption) => {
              const disabled =
                updatingHk ||
                ((statusOption === 'out_of_order' || room.housekeepingStatus === 'out_of_order') &&
                  !canSetOutOfOrder);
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

        <div className="rounded-lg border border-border-card bg-surface p-4 space-y-3">
          <h3 className="text-xs font-semibold text-ink-muted">Current / Next Stay</h3>
          {activeBooking ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-ink">
                  {activeBooking.guest.fullName}
                </span>
                <Badge variant="brand" className="tabular-nums">
                  {activeBooking.confirmationCode}
                </Badge>
              </div>
              <p className="text-xs text-ink-muted tabular-nums">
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
            <p className="text-xs text-ink-muted">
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
            <Select
              id="qb-category"
              wrapperClassName="mt-1.5"
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setRoomId('');
                setIdempotencyKey(crypto.randomUUID());
              }}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({formatPhpFromCentavos(c.baseRateCentavos)})
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor="qb-room">Room Assignment</Label>
            <Select
              id="qb-room"
              wrapperClassName="mt-1.5"
              value={roomId}
              onChange={(e) => {
                setRoomId(e.target.value);
                setIdempotencyKey(crypto.randomUUID());
              }}
            >
              <option value="">Unassigned (Category Lock)</option>
              {categoryRooms.map((r) => (
                <option key={r.id} value={r.id}>
                  Room {r.roomNumber} ({r.housekeepingStatus})
                </option>
              ))}
            </Select>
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
            <Select
              id="qb-source"
              wrapperClassName="mt-1.5"
              value={source}
              onChange={(e) => setSource(e.target.value as BookingSource)}
            >
              <option value="front_desk">Front Desk</option>
              <option value="walk_in">Walk-In</option>
              <option value="web_direct">Direct</option>
            </Select>
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
          <input
            type="checkbox"
            checked={pendingPayment}
            onChange={(e) => setPendingPayment(e.target.checked)}
            className="h-4 w-4 rounded border-border-strong"
          />
          <span>Create as Pending Payment (awaiting PayMongo link)</span>
        </label>

        <div className="flex items-center justify-between rounded-lg border border-border-card bg-surface-subtle px-4 py-3 text-sm">
          <span className="font-medium text-ink-muted">Estimated Flat Total</span>
          <span className="text-base font-semibold text-ink tabular-nums">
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
