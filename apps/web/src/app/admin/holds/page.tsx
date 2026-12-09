'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { Copy, ExternalLink, Plus, Printer, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import {
  addDays,
  buildHoldTransactionReceipt,
  formatPhpFromCentavos,
  HOLD_CHANNELS,
  PAYMENT_METHOD_HINTS,
  type HoldChannel,
  type HoldDoc,
  type HoldStatus,
  type PaymentMethodHint,
  type TransactionReceiptDto,
} from '@hms/domain';
import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { hmsCallables } from '@/lib/callables';
import { isEmulatorMode } from '@/lib/firebase';
import { cn, getErrorMessage, timestampToMs } from '@/lib/utils';
import { StaffShell } from '@/components/shell/StaffShell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { ReceiptModal } from '@/components/receipts/ReceiptModal';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

const columnHelper = createColumnHelper<HoldDoc>();

function formatRemaining(expiresAtMs: number | null, nowMs: number): string {
  if (!expiresAtMs) return '—';
  const diffSec = Math.max(0, Math.floor((expiresAtMs - nowMs) / 1000));
  if (diffSec === 0) return 'Expired';
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `${mins}m ${secs.toString().padStart(2, '0')}s`;
}

export default function HoldsBoardPage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const liveData = usePropertyLive(
    propertyId,
    role,
    !loading && Boolean(user) && role !== 'housekeeping',
  );

  const [statusFilter, setStatusFilter] = useState<'all' | HoldStatus>('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyHoldId, setBusyHoldId] = useState<string | null>(null);
  const [expiring, setExpiring] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [activeReceipt, setActiveReceipt] = useState<TransactionReceiptDto | null>(null);

  // Create Hold form state (<= 3 clicks from button)
  const businessDate = liveData.property?.businessDate ?? '2026-12-07';
  const [categoryId, setCategoryId] = useState('cat_standard');
  const [roomId, setRoomId] = useState('');
  const [checkIn, setCheckIn] = useState(businessDate);
  const [checkOut, setCheckOut] = useState(addDays(businessDate, 1));
  const [channel, setChannel] = useState<HoldChannel>('messenger');
  const [guestName, setGuestName] = useState('');
  const [guestContact, setGuestContact] = useState('');
  const [ttlMinutes, setTtlMinutes] = useState(60);
  const [methodHint, setMethodHint] = useState<PaymentMethodHint>('qrph');
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    setCheckIn(businessDate);
    setCheckOut(addDays(businessDate, 1));
  }, [businessDate]);

  useEffect(() => {
    if (
      liveData.categories.length > 0 &&
      !liveData.categories.some((c) => c.id === categoryId)
    ) {
      setCategoryId(liveData.categories[0]!.id);
    }
  }, [categoryId, liveData.categories]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const showSim = isEmulatorMode();
  const categoryMap = useMemo(
    () => new Map(liveData.categories.map((c) => [c.id, c.name])),
    [liveData.categories],
  );
  const roomMap = useMemo(
    () => new Map(liveData.rooms.map((r) => [r.id, r.roomNumber])),
    [liveData.rooms],
  );
  const sessionById = useMemo(
    () => new Map(liveData.paymentSessions.map((s) => [s.id, s])),
    [liveData.paymentSessions],
  );

  const openHoldReceipt = React.useCallback(
    (hold: HoldDoc) => {
      const paymentSession = hold.paymentSessionId
        ? (sessionById.get(hold.paymentSessionId) ?? null)
        : null;
      const roomNum = hold.roomId ? roomMap.get(hold.roomId) : undefined;
      const dto = buildHoldTransactionReceipt({
        hold,
        categoryName: categoryMap.get(hold.categoryId) ?? hold.categoryId,
        property: liveData.property,
        paymentSession,
        scope: 'staff',
        roomLabel: roomNum ? `Room ${roomNum}` : undefined,
      });
      setActiveReceipt(dto);
      setReceiptOpen(true);
    },
    [categoryMap, liveData.property, roomMap, sessionById],
  );

  const filteredHolds = useMemo(() => {
    const list =
      statusFilter === 'all'
        ? liveData.holds
        : liveData.holds.filter((h) => h.status === statusFilter);
    return [...list].sort(
      (a, b) => (timestampToMs(b.createdAt) ?? 0) - (timestampToMs(a.createdAt) ?? 0),
    );
  }, [liveData.holds, statusFilter]);

  const handleCancelHold = async (holdId: string) => {
    setBusyHoldId(holdId);
    try {
      await hmsCallables.cancelHold({
        propertyId,
        holdId,
        idempotencyKey: crypto.randomUUID(),
      });
      toast.success('Hold cancelled and inventory released.');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusyHoldId(null);
    }
  };

  const handleExpireNow = async () => {
    setExpiring(true);
    try {
      const res = await hmsCallables.expireHoldsNow({ propertyId });
      toast.success(`Expired ${res.expiredCount} hold(s).`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setExpiring(false);
    }
  };

  const handleCreateHold = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await hmsCallables.createHold({
        propertyId,
        categoryId,
        roomId: roomId ? roomId : null,
        checkIn,
        checkOut,
        channel,
        guestName: guestName.trim(),
        guestContact: guestContact.trim(),
        ttlMinutes,
        methodHint,
        idempotencyKey,
      });
      toast.success(`Hold created (${formatPhpFromCentavos(res.amountCentavos)}).`);
      setIdempotencyKey(crypto.randomUUID());
      setGuestName('');
      setGuestContact('');
      setDrawerOpen(false);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const columns = useMemo(
    () => [
      columnHelper.accessor('guestName', {
        header: 'Guest & Contact',
        cell: (info) => {
          const row = info.row.original;
          return (
            <div>
              <div className="font-medium text-ink">{row.guestName}</div>
              <div className="text-xs text-ink-muted">{row.guestContact}</div>
            </div>
          );
        },
      }),
      columnHelper.accessor('channel', {
        header: 'Channel',
        cell: (info) => (
          <Badge variant="brand">{info.getValue().replace('_', ' ')}</Badge>
        ),
      }),
      columnHelper.display({
        id: 'stay',
        header: 'Category / Room / Dates',
        cell: (info) => {
          const row = info.row.original;
          const catName = categoryMap.get(row.categoryId) ?? row.categoryId;
          const rNum = row.roomId ? roomMap.get(row.roomId) : null;
          return (
            <div className="text-xs">
              <div className="font-medium text-ink">
                {catName}
                {rNum ? (
                  <span className="ml-1.5 tabular-nums text-brand-ink">
                    · Rm {rNum}
                  </span>
                ) : null}
              </div>
              <div className="tabular-nums text-ink-muted">
                {row.checkIn} → {row.checkOut}
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor('amountCentavos', {
        header: 'Amount',
        cell: (info) => (
          <span className="font-semibold text-ink tabular-nums">
            {formatPhpFromCentavos(info.getValue())}
          </span>
        ),
      }),
      columnHelper.display({
        id: 'countdown',
        header: 'Status / TTL',
        cell: (info) => {
          const row = info.row.original;
          const expiresMs = timestampToMs(row.expiresAt);
          return (
            <div className="space-y-1">
              <Badge
                variant={
                  row.status === 'active'
                    ? 'warning'
                    : row.status === 'converted'
                      ? 'success'
                      : 'neutral'
                }
              >
                {row.status}
              </Badge>
              {row.status === 'active' ? (
                <div className="tabular-nums text-xs text-ink-muted">
                  {formatRemaining(expiresMs, nowMs)}
                </div>
              ) : null}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: 'actions',
        header: 'PayMongo & Actions',
        cell: (info) => {
          const row = info.row.original;
          return (
            <div className="flex flex-wrap items-center gap-2">
              {row.checkoutUrl ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(row.checkoutUrl!);
                    toast.success('PayMongo link copied.');
                  }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy Link</span>
                </Button>
              ) : null}

              <Button
                variant="secondary"
                size="sm"
                onClick={() => openHoldReceipt(row)}
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Print Receipt</span>
              </Button>

              {showSim && row.paymentSessionId ? (
                <Link
                  href={`/dev/paymongo-simulator/${row.paymentSessionId}?propertyId=${encodeURIComponent(propertyId)}`}
                  className="inline-flex h-9 items-center gap-1 rounded-md border border-brand-ink bg-brand-soft px-2.5 text-xs font-semibold text-brand-ink hover:bg-surface-hover"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Simulator</span>
                </Link>
              ) : null}

              {row.status === 'active' ? (
                <Button
                  variant="danger"
                  size="sm"
                  disabled={busyHoldId === row.id}
                  onClick={() => void handleCancelHold(row.id)}
                >
                  Cancel
                </Button>
              ) : null}
            </div>
          );
        },
      }),
    ],
    [busyHoldId, categoryMap, nowMs, openHoldReceipt, propertyId, roomMap, showSim],
  );

  const table = useReactTable({
    data: filteredHolds,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const filterOptions: Array<{ id: 'all' | HoldStatus; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'active', label: 'Active' },
    { id: 'converted', label: 'Converted' },
    { id: 'expired', label: 'Expired' },
    { id: 'cancelled', label: 'Cancelled' },
  ];

  const availableRooms = useMemo(
    () =>
      liveData.rooms.filter(
        (r) => r.categoryId === categoryId && r.housekeepingStatus !== 'out_of_order',
      ),
    [categoryId, liveData.rooms],
  );

  return (
    <StaffShell liveData={liveData}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-ink">
              Messenger, Viber &amp; Front-Desk Holds
            </h1>
            <p className="text-sm text-ink-muted">
              Issue time-boxed inventory holds with PayMongo payment links.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="md"
              disabled={expiring}
              onClick={() => void handleExpireNow()}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>{expiring ? 'Checking...' : 'Sweep Expired'}</span>
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={() => setDrawerOpen(true)}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>New Hold</span>
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {filterOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={statusFilter === opt.id}
              onClick={() => setStatusFilter(opt.id)}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-semibold shadow-xs transition-[background-color,border-color,box-shadow,transform] active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
                statusFilter === opt.id
                  ? 'border-brand-hover bg-brand text-white'
                  : 'border-border-strong bg-surface-subtle text-ink hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink',
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="overflow-x-auto rounded-lg border border-border-card bg-surface">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="border-b border-border-divider bg-surface-subtle text-xs font-semibold text-ink-muted">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((header) => (
                    <th key={header.id} className="px-4 py-3">
                      {header.isPlaceholder
                        ? null
                        : flexRender(
                            header.column.columnDef.header,
                            header.getContext(),
                          )}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-border-divider">
              {table.getRowModel().rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="px-4 py-10 text-center text-sm text-ink-muted"
                  >
                    No holds found for this filter.
                  </td>
                </tr>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="hover:bg-surface-subtle/60">
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3 align-middle">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Create Payment Hold</SheetTitle>
            <SheetDescription>
              Lock inventory and generate a PayMongo checkout link for Messenger or Viber.
            </SheetDescription>
          </SheetHeader>

          <form
            onSubmit={(e) => void handleCreateHold(e)}
            className="flex-1 space-y-4 overflow-y-auto px-6 py-5"
          >
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="hold-channel">Channel</Label>
                <Select
                  id="hold-channel"
                  wrapperClassName="mt-1.5"
                  value={channel}
                  onChange={(e) => setChannel(e.target.value as HoldChannel)}
                >
                  {HOLD_CHANNELS.map((c) => (
                    <option key={c} value={c}>
                      {c.replace('_', ' ')}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="hold-method">PayMongo Method</Label>
                <Select
                  id="hold-method"
                  wrapperClassName="mt-1.5"
                  value={methodHint}
                  onChange={(e) =>
                    setMethodHint(e.target.value as PaymentMethodHint)
                  }
                >
                  {PAYMENT_METHOD_HINTS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="hold-category">Room Category</Label>
                <Select
                  id="hold-category"
                  wrapperClassName="mt-1.5"
                  value={categoryId}
                  onChange={(e) => {
                    setCategoryId(e.target.value);
                    setRoomId('');
                    setIdempotencyKey(crypto.randomUUID());
                  }}
                >
                  {liveData.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({formatPhpFromCentavos(c.baseRateCentavos)})
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="hold-room">Room (Optional)</Label>
                <Select
                  id="hold-room"
                  wrapperClassName="mt-1.5"
                  value={roomId}
                  onChange={(e) => {
                    setRoomId(e.target.value);
                    setIdempotencyKey(crypto.randomUUID());
                  }}
                >
                  <option value="">Category Hold Only</option>
                  {availableRooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      Room {r.roomNumber}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="hold-checkin">Check-in</Label>
                <Input
                  id="hold-checkin"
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
                <Label htmlFor="hold-checkout">Check-out</Label>
                <Input
                  id="hold-checkout"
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
              <Label htmlFor="hold-guest-name">Guest Name</Label>
              <Input
                id="hold-guest-name"
                required
                placeholder="e.g. Jose Rizal"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                className="mt-1.5"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="hold-guest-contact">Contact (Messenger / Mobile)</Label>
                <Input
                  id="hold-guest-contact"
                  required
                  placeholder="@joserizal or +63917..."
                  value={guestContact}
                  onChange={(e) => setGuestContact(e.target.value)}
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label htmlFor="hold-ttl">Hold TTL (minutes)</Label>
                <Input
                  id="hold-ttl"
                  type="number"
                  min={5}
                  max={1440}
                  value={ttlMinutes}
                  onChange={(e) => setTtlMinutes(Number(e.target.value) || 60)}
                  className="mt-1.5 tabular-nums"
                />
              </div>
            </div>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              disabled={submitting}
              className="w-full"
            >
              {submitting ? 'Creating Hold & Link...' : 'Create Hold & PayMongo Link'}
            </Button>
          </form>
        </SheetContent>
      </Sheet>

      <ReceiptModal
        open={receiptOpen}
        onOpenChange={setReceiptOpen}
        receipt={activeReceipt}
      />
    </StaffShell>
  );
}
