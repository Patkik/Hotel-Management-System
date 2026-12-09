'use client';

import React, { useState } from 'react';
import {
  formatPhpFromCentavos,
  WORK_ORDER_PRIORITIES,
  type BookingDoc,
  type LostFoundItemDoc,
  type RoomDoc,
  type StockItemDoc,
  type WorkOrderDoc,
  type WorkOrderPriority,
} from '@hms/domain';
import { CheckCircle2, ClipboardCheck, Scale, SearchCheck, Wine, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { useLiveCollection } from '@/hooks/useLiveCollection';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';

interface HousekeepingOpsExtensionsProps {
  propertyId: string;
  rooms: RoomDoc[];
  bookings: BookingDoc[];
  housekeeperUids: string[];
  enableLive?: boolean;
}

export function HousekeepingOpsExtensions({
  propertyId,
  rooms,
  bookings,
  housekeeperUids,
  enableLive = true,
}: HousekeepingOpsExtensionsProps) {
  const { data: workOrders } = useLiveCollection<WorkOrderDoc>(
    propertyId,
    'workOrders',
    enableLive,
  );
  const { data: lostFound } = useLiveCollection<LostFoundItemDoc>(
    propertyId,
    'lostFound',
    enableLive,
  );
  const { data: stockItems } = useLiveCollection<StockItemDoc>(
    propertyId,
    'stockItems',
    enableLive,
  );

  const [balancing, setBalancing] = useState(false);
  const [qaRoomId, setQaRoomId] = useState(rooms[0]?.id ?? '');
  const [qaBusy, setQaBusy] = useState(false);

  // Work order form
  const [woRoomId, setWoRoomId] = useState('');
  const [woTitle, setWoTitle] = useState('');
  const [woDesc, setWoDesc] = useState('');
  const [woPriority, setWoPriority] = useState<WorkOrderPriority>('medium');
  const [woSaving, setWoSaving] = useState(false);

  // Lost & Found form
  const [lfLocation, setLfLocation] = useState('');
  const [lfDesc, setLfDesc] = useState('');
  const [lfSaving, setLfSaving] = useState(false);

  // Minibar billing form
  const checkedInBookings = bookings.filter((b) => b.status === 'checked_in');
  const minibarStock = stockItems.filter((s) => s.category === 'minibar');
  const [mbBookingId, setMbBookingId] = useState(checkedInBookings[0]?.id ?? '');
  const [mbStockId, setMbStockId] = useState('');
  const [mbQty, setMbQty] = useState(1);
  const [mbSaving, setMbSaving] = useState(false);

  async function handleAutoBalance() {
    setBalancing(true);
    try {
      const res = await hmsCallables.autoBalanceHousekeeping({
        propertyId,
        housekeeperUids,
      });
      const totalAssigned = res.assignments.reduce((s, a) => s + a.roomIds.length, 0);
      toast.success(
        `Auto-balanced ${totalAssigned} dirty/cleaning room(s) across ${res.assignments.length} housekeepers by LPT credit minutes.`,
      );
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBalancing(false);
    }
  }

  async function handleQaInspect(approved: boolean) {
    const target = qaRoomId || rooms[0]?.id;
    if (!target) return;
    setQaBusy(true);
    try {
      const res = await hmsCallables.inspectHousekeepingRoom({
        propertyId,
        roomId: target,
        approved,
        notes: approved ? 'Supervisor QA approved' : 'Reclean requested by supervisor',
      });
      toast.success(
        `Room QA ${approved ? 'passed' : 'rejected'}: status is now ${res.housekeepingStatus}.`,
      );
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setQaBusy(false);
    }
  }

  async function handleCreateWorkOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!woTitle.trim() || !woDesc.trim()) return;
    setWoSaving(true);
    try {
      const matchedRoom = rooms.find((r) => r.id === woRoomId);
      const res = await hmsCallables.createWorkOrder({
        propertyId,
        roomId: woRoomId || null,
        locationLabel: matchedRoom ? `Room ${matchedRoom.roomNumber}` : 'Common Area',
        title: woTitle.trim(),
        description: woDesc.trim(),
        priority: woPriority,
        idempotencyKey: `ui_wo_${Date.now()}`,
      });
      toast.success(`Logged maintenance work order ${res.workOrder.ticketNumber}.`);
      setWoTitle('');
      setWoDesc('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setWoSaving(false);
    }
  }

  async function handleCreateLostFound(e: React.FormEvent) {
    e.preventDefault();
    if (!lfLocation.trim() || !lfDesc.trim()) return;
    setLfSaving(true);
    try {
      const res = await hmsCallables.createLostFoundItem({
        propertyId,
        foundLocation: lfLocation.trim(),
        description: lfDesc.trim(),
        idempotencyKey: `ui_lf_${Date.now()}`,
      });
      toast.success(`Logged Lost & Found item ${res.item.itemNumber}.`);
      setLfLocation('');
      setLfDesc('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLfSaving(false);
    }
  }

  async function handlePostMinibar(e: React.FormEvent) {
    e.preventDefault();
    const targetBooking = mbBookingId || checkedInBookings[0]?.id;
    const targetStock = mbStockId || minibarStock[0]?.id;
    if (!targetBooking || !targetStock) {
      toast.error('Select a checked-in booking and a minibar stock SKU.');
      return;
    }
    setMbSaving(true);
    try {
      const res = await hmsCallables.logMinibarConsumption({
        propertyId,
        bookingId: targetBooking,
        items: [{ stockItemId: targetStock, quantity: mbQty }],
        idempotencyKey: `ui_mb_${Date.now()}`,
      });
      toast.success(
        `Posted ${formatPhpFromCentavos(res.totalChargedCentavos)} minibar charge and deducted ${res.itemsDeducted} item(s).`,
      );
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setMbSaving(false);
    }
  }

  return (
    <div className="space-y-6 pt-2">
      {/* Supervisor QA & LPT Auto-Balance Strip */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
          <div className="mb-2 flex items-center gap-2">
            <Scale className="h-4 w-4 text-brand" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">
              Deterministic LPT Credit Workload Auto-Balancer
            </h2>
          </div>
          <p className="mb-3 text-xs text-ink-muted">
            Distributes all dirty and cleaning rooms evenly by category cleaning credit minutes
            (Standard 25m, Deluxe 35m, Suite 45m) with floor affinity.
          </p>
          <Button size="sm" disabled={balancing} onClick={() => void handleAutoBalance()}>
            {balancing ? 'Balancing...' : 'Auto-Balance All Dirty Rooms'}
          </Button>
        </div>

        <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
          <div className="mb-2 flex items-center gap-2">
            <ClipboardCheck className="h-4 w-4 text-brand" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">Supervisor QA Room Inspection</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Room for QA Inspection"
              value={qaRoomId}
              onChange={(e) => setQaRoomId(e.target.value)}
              className="w-44"
            >
              {rooms
                .filter((r) => r.housekeepingStatus !== 'out_of_order')
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    Room {r.roomNumber} ({r.housekeepingStatus})
                  </option>
                ))}
            </Select>
            <Button
              size="sm"
              variant="primary"
              disabled={qaBusy}
              onClick={() => void handleQaInspect(true)}
            >
              QA Approve (Ready)
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={qaBusy}
              onClick={() => void handleQaInspect(false)}
            >
              Reject (Reclean)
            </Button>
          </div>
        </div>
      </div>

      {/* Minibar Consumption Sync */}
      {checkedInBookings.length > 0 && minibarStock.length > 0 ? (
        <form
          onSubmit={handlePostMinibar}
          className="rounded-lg border border-border-card bg-surface p-4 shadow-xs"
        >
          <div className="mb-2 flex items-center gap-2">
            <Wine className="h-4 w-4 text-brand" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">
              Minibar Checkout Sync (Stock Deduction + Folio Charge)
            </h2>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <Select
              aria-label="Checked-in booking for minibar"
              value={mbBookingId || checkedInBookings[0]?.id || ''}
              onChange={(e) => setMbBookingId(e.target.value)}
            >
              {checkedInBookings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.confirmationCode} ({b.guest.fullName})
                </option>
              ))}
            </Select>
            <Select
              aria-label="Minibar item"
              value={mbStockId || minibarStock[0]?.id || ''}
              onChange={(e) => setMbStockId(e.target.value)}
            >
              {minibarStock.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({formatPhpFromCentavos(s.retailPriceCentavos ?? s.unitCostCentavos)})
                </option>
              ))}
            </Select>
            <Input
              aria-label="Minibar quantity"
              type="number"
              min={1}
              max={10}
              value={mbQty}
              onChange={(e) => setMbQty(Number(e.target.value))}
            />
            <Button type="submit" size="sm" disabled={mbSaving}>
              {mbSaving ? 'Posting...' : 'Post Minibar Charge'}
            </Button>
          </div>
        </form>
      ) : null}

      {/* Work Orders & Lost & Found */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
          <div className="mb-3 flex items-center gap-2">
            <Wrench className="h-4 w-4 text-brand" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">
              Maintenance Work Orders ({workOrders.length})
            </h2>
          </div>
          <form onSubmit={handleCreateWorkOrder} className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Select
              aria-label="Work order room"
              value={woRoomId}
              onChange={(e) => setWoRoomId(e.target.value)}
            >
              <option value="">Common Area</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  Room {r.roomNumber}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Work order priority"
              value={woPriority}
              onChange={(e) => setWoPriority(e.target.value as WorkOrderPriority)}
            >
              {WORK_ORDER_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p.toUpperCase()}
                </option>
              ))}
            </Select>
            <Input
              aria-label="Work order title"
              placeholder="Issue title (e.g. Shower mixer drip)"
              value={woTitle}
              onChange={(e) => setWoTitle(e.target.value)}
              required
            />
            <Input
              aria-label="Work order description"
              placeholder="Details"
              value={woDesc}
              onChange={(e) => setWoDesc(e.target.value)}
              required
            />
            <div className="sm:col-span-2">
              <Button type="submit" size="sm" disabled={woSaving}>
                {woSaving ? 'Logging...' : 'Log Work Order'}
              </Button>
            </div>
          </form>
          <div className="space-y-2 text-xs">
            {workOrders.slice(0, 6).map((wo) => (
              <div
                key={wo.id}
                className="flex items-center justify-between gap-2 rounded bg-canvas px-3 py-2"
              >
                <div>
                  <span className="font-mono font-semibold text-brand">{wo.ticketNumber}</span>{' '}
                  <strong className="text-ink">{wo.title}</strong> ({wo.locationLabel})
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge variant={wo.status === 'resolved' || wo.status === 'closed' ? 'success' : 'warning'}>
                    {wo.status}
                  </Badge>
                  {wo.status !== 'resolved' && wo.status !== 'closed' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        void hmsCallables
                          .advanceWorkOrderStatus({
                            propertyId,
                            workOrderId: wo.id,
                            status: 'resolved',
                          })
                          .then(() => toast.success(`Resolved ${wo.ticketNumber}`))
                          .catch((err) => toast.error(getErrorMessage(err)))
                      }
                    >
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      Resolve
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
          <div className="mb-3 flex items-center gap-2">
            <SearchCheck className="h-4 w-4 text-brand" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">
              Lost &amp; Found Register ({lostFound.length})
            </h2>
          </div>
          <form onSubmit={handleCreateLostFound} className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Input
              aria-label="Lost item location"
              placeholder="Found location (e.g. Room 201)"
              value={lfLocation}
              onChange={(e) => setLfLocation(e.target.value)}
              required
            />
            <Input
              aria-label="Lost item description"
              placeholder="Item description"
              value={lfDesc}
              onChange={(e) => setLfDesc(e.target.value)}
              required
            />
            <div className="sm:col-span-2">
              <Button type="submit" size="sm" disabled={lfSaving}>
                {lfSaving ? 'Logging...' : 'Log Found Item'}
              </Button>
            </div>
          </form>
          <div className="space-y-2 text-xs">
            {lostFound.slice(0, 6).map((lf) => (
              <div
                key={lf.id}
                className="flex items-center justify-between gap-2 rounded bg-canvas px-3 py-2"
              >
                <div>
                  <span className="font-mono font-semibold text-brand">{lf.itemNumber}</span>{' '}
                  <strong className="text-ink">{lf.description}</strong> · {lf.foundLocation}
                </div>
                <div className="flex items-center gap-1.5">
                  <Badge variant={lf.status === 'claimed' ? 'success' : 'neutral'}>
                    {lf.status}
                  </Badge>
                  {lf.status === 'logged' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        void hmsCallables
                          .claimLostFoundItem({
                            propertyId,
                            itemId: lf.id,
                            claimedByName: 'Verified Guest at Front Desk',
                          })
                          .then(() => toast.success(`Marked ${lf.itemNumber} claimed`))
                          .catch((err) => toast.error(getErrorMessage(err)))
                      }
                    >
                      Mark Claimed
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
