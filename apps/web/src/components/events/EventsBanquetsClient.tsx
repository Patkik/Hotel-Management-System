'use client';

import React, { useState } from 'react';
import {
  addDays,
  formatPhpFromCentavos,
  FUNCTION_SPACE_SLOTS,
  parsePhpToCentavos,
  type EventBookingDoc,
  type EventBookingStatus,
  type FunctionSpaceDoc,
  type FunctionSpaceSlot,
  type GetEventYieldAnalyticsResponse,
} from '@hms/domain';
import { BarChart3, CalendarHeart, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useLiveCollection } from '@/hooks/useLiveCollection';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

interface EventsBanquetsClientProps {
  propertyId: string;
  businessDate: string;
  spacesOverride?: FunctionSpaceDoc[];
  eventsOverride?: EventBookingDoc[];
}

export function EventsBanquetsClient({
  propertyId,
  businessDate,
  spacesOverride,
  eventsOverride,
}: EventsBanquetsClientProps) {
  const { data: liveSpaces } = useLiveCollection<FunctionSpaceDoc>(
    propertyId,
    'functionSpaces',
    !spacesOverride,
  );
  const { data: liveEvents } = useLiveCollection<EventBookingDoc>(
    propertyId,
    'eventBookings',
    !eventsOverride,
  );
  const spaces = spacesOverride ?? liveSpaces;
  const events = eventsOverride ?? liveEvents;

  const [spaceId, setSpaceId] = useState(spaces[0]?.id ?? 'space_courtyard');
  const [eventName, setEventName] = useState('');
  const [organizerName, setOrganizerName] = useState('');
  const [organizerEmail, setOrganizerEmail] = useState('');
  const [organizerPhone, setOrganizerPhone] = useState('+63 917 555 0142');
  const [dateKey, setDateKey] = useState(addDays(businessDate, 7));
  const [slot, setSlot] = useState<FunctionSpaceSlot>('evening');
  const [guestCount, setGuestCount] = useState(40);
  const [cateringLabel, setCateringLabel] = useState('Filipino Heritage Plated Banquet');
  const [cateringPricePhp, setCateringPricePhp] = useState('950');
  const [settlementMode, setSettlementMode] = useState<'paymongo' | 'invoice'>('paymongo');
  const [creating, setCreating] = useState(false);

  const [analytics, setAnalytics] = useState<GetEventYieldAnalyticsResponse | null>(null);
  const [loadingYield, setLoadingYield] = useState(false);

  async function handleCreateEvent(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const targetSpaceId = spaceId || spaces[0]?.id || 'space_courtyard';
      const beoItems =
        cateringLabel.trim() && Number(cateringPricePhp) > 0
          ? [
              {
                label: cateringLabel.trim(),
                quantity: guestCount,
                unitPriceCentavos: parsePhpToCentavos(cateringPricePhp),
              },
            ]
          : [];
      const res = await hmsCallables.createEventBooking({
        propertyId,
        spaceId: targetSpaceId,
        eventName: eventName.trim(),
        organizerName: organizerName.trim(),
        organizerEmail: organizerEmail.trim(),
        organizerPhone: organizerPhone.trim(),
        dateKey,
        slot,
        guestCount,
        beoItems,
        settlementMode,
        methodHint: 'qrph',
        idempotencyKey: `ui_evt_${Date.now()}`,
      });
      toast.success(
        `Booked ${res.eventBooking.eventNumber} (${formatPhpFromCentavos(res.eventBooking.totalCentavos)}).`,
      );
      setEventName('');
      setOrganizerName('');
      setOrganizerEmail('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  async function handleStatus(ev: EventBookingDoc, status: EventBookingStatus) {
    try {
      await hmsCallables.updateEventBookingStatus({
        propertyId,
        eventBookingId: ev.id,
        status,
      });
      toast.success(`Updated ${ev.eventNumber} to ${status}.`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  }

  async function handleLoadYield() {
    setLoadingYield(true);
    try {
      const res = await hmsCallables.getEventYieldAnalytics({
        propertyId,
        startDate: businessDate,
        endDate: addDays(businessDate, 30),
      });
      setAnalytics(res);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoadingYield(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-bold text-ink">
            Function Spaces, Banquets &amp; RevPASM
          </h1>
          <p className="text-sm text-ink-muted">
            Book meeting rooms and wedding courtyards with atomic slot locks, Banquet Event Order
            (BEO) line items, PayMongo deposits, and deterministic RevPASM analytics.
          </p>
        </div>
        <Button variant="secondary" size="sm" disabled={loadingYield} onClick={() => void handleLoadYield()}>
          <BarChart3 className="h-4 w-4" aria-hidden="true" />
          {loadingYield ? 'Computing...' : 'Compute 30-Day RevPASM'}
        </Button>
      </div>

      {analytics ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-border-card bg-surface p-3">
            <div className="text-xs text-ink-muted">RevPASM (Per sqm / day)</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-brand">
              {formatPhpFromCentavos(analytics.revPasmCentavos)}
            </div>
          </div>
          <div className="rounded-lg border border-border-card bg-surface p-3">
            <div className="text-xs text-ink-muted">Event Revenue (30d)</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-ink">
              {formatPhpFromCentavos(analytics.totalEventRevenueCentavos)}
            </div>
          </div>
          <div className="rounded-lg border border-border-card bg-surface p-3">
            <div className="text-xs text-ink-muted">Space Utilization</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-ink">
              {(analytics.utilizationBps / 100).toFixed(1)}%
            </div>
          </div>
          <div className="rounded-lg border border-border-card bg-surface p-3">
            <div className="text-xs text-ink-muted">Active Spaces</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-ink">
              {analytics.totalSpaceSqm} sqm ({analytics.eventCount} events)
            </div>
          </div>
        </div>
      ) : null}

      {/* Function Spaces Catalog */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {spaces.map((sp) => (
          <div key={sp.id} className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-ink">{sp.name}</h2>
                <p className="text-xs text-ink-muted">{sp.description}</p>
              </div>
              <Badge variant="brand">
                {sp.areaSqm} sqm · Up to {sp.maxCapacityPax} pax
              </Badge>
            </div>
            <div className="mt-2 flex flex-wrap gap-3 text-xs text-ink-muted tabular-nums">
              <span>Half-day: {formatPhpFromCentavos(sp.halfDayRateCentavos)}</span>
              <span>Full-day: {formatPhpFromCentavos(sp.fullDayRateCentavos)}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Create Event & BEO Form */}
      <form
        onSubmit={handleCreateEvent}
        className="rounded-lg border border-border-card bg-surface p-4 shadow-xs"
      >
        <div className="mb-3 flex items-center gap-2">
          <Plus className="h-4 w-4 text-brand" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">Create Event Booking &amp; BEO</h2>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Label htmlFor="evt-space">Function Space</Label>
            <Select id="evt-space" value={spaceId} onChange={(e) => setSpaceId(e.target.value)}>
              {spaces.map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {sp.name} ({sp.maxCapacityPax} pax)
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="evt-name">Event Name</Label>
            <Input
              id="evt-name"
              value={eventName}
              onChange={(e) => setEventName(e.target.value)}
              placeholder="Mabini Wedding Reception"
              required
            />
          </div>
          <div>
            <Label htmlFor="evt-org">Organizer Name</Label>
            <Input
              id="evt-org"
              value={organizerName}
              onChange={(e) => setOrganizerName(e.target.value)}
              placeholder="Clara Mendoza"
              required
            />
          </div>
          <div>
            <Label htmlFor="evt-email">Organizer Email</Label>
            <Input
              id="evt-email"
              type="email"
              value={organizerEmail}
              onChange={(e) => setOrganizerEmail(e.target.value)}
              placeholder="clara@events.ph"
              required
            />
          </div>
          <div>
            <Label htmlFor="evt-date">Event Date</Label>
            <Input
              id="evt-date"
              type="date"
              value={dateKey}
              onChange={(e) => setDateKey(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="evt-slot">Time Slot</Label>
            <Select
              id="evt-slot"
              value={slot}
              onChange={(e) => setSlot(e.target.value as FunctionSpaceSlot)}
            >
              {FUNCTION_SPACE_SLOTS.map((s) => (
                <option key={s} value={s}>
                  {s.replace('_', ' ')}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="evt-pax">Guests (Pax)</Label>
            <Input
              id="evt-pax"
              type="number"
              min={1}
              value={guestCount}
              onChange={(e) => setGuestCount(Number(e.target.value))}
              required
            />
          </div>
          <div>
            <Label htmlFor="evt-settle">Settlement</Label>
            <Select
              id="evt-settle"
              value={settlementMode}
              onChange={(e) => setSettlementMode(e.target.value as 'paymongo' | 'invoice')}
            >
              <option value="paymongo">PayMongo Checkout Link</option>
              <option value="invoice">Corporate BEO Invoice</option>
            </Select>
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="evt-beo">Banquet Catering Package</Label>
            <Input
              id="evt-beo"
              value={cateringLabel}
              onChange={(e) => setCateringLabel(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="evt-beo-price">Catering Rate / Pax (PHP)</Label>
            <Input
              id="evt-beo-price"
              value={cateringPricePhp}
              onChange={(e) => setCateringPricePhp(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="evt-phone">Organizer Phone</Label>
            <Input
              id="evt-phone"
              value={organizerPhone}
              onChange={(e) => setOrganizerPhone(e.target.value)}
              required
            />
          </div>
        </div>
        <div className="mt-3 flex justify-end">
          <Button type="submit" disabled={creating}>
            <CalendarHeart className="h-4 w-4" aria-hidden="true" />
            {creating ? 'Booking...' : 'Lock Space & Create BEO'}
          </Button>
        </div>
      </form>

      {/* Event Bookings List */}
      <div className="space-y-3">
        {events.map((ev) => (
          <div key={ev.id} className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-brand">{ev.eventNumber}</span>
                  <h3 className="text-sm font-semibold text-ink">{ev.eventName}</h3>
                  <Badge
                    variant={
                      ev.status === 'confirmed' || ev.status === 'completed'
                        ? 'success'
                        : ev.status === 'cancelled'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {ev.status}
                  </Badge>
                  <Badge variant="neutral">{ev.paymentStatus}</Badge>
                </div>
                <p className="mt-1 text-xs text-ink-muted">
                  {ev.spaceName} · {ev.dateKey} ({ev.slot.replace('_', ' ')}) · {ev.guestCount} pax ·
                  Organizer: {ev.organizerName}
                </p>
              </div>
              <div className="text-right text-xs tabular-nums">
                <div className="font-semibold text-ink">
                  Total: {formatPhpFromCentavos(ev.totalCentavos)}
                </div>
                <div className="text-ink-muted">
                  Balance: {formatPhpFromCentavos(ev.balanceCentavos)}
                </div>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {ev.checkoutUrl && ev.paymentStatus !== 'paid' ? (
                <a
                  href={ev.checkoutUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center rounded-md border border-brand px-2.5 py-1 text-xs font-semibold text-brand hover:bg-brand-soft"
                >
                  Open PayMongo Link
                </a>
              ) : null}
              {ev.status === 'tentative' ? (
                <Button size="sm" onClick={() => void handleStatus(ev, 'confirmed')}>
                  Confirm Event
                </Button>
              ) : null}
              {ev.status === 'confirmed' ? (
                <Button size="sm" variant="secondary" onClick={() => void handleStatus(ev, 'completed')}>
                  Mark Completed
                </Button>
              ) : null}
              {ev.status !== 'cancelled' && ev.status !== 'completed' ? (
                <Button size="sm" variant="danger" onClick={() => void handleStatus(ev, 'cancelled')}>
                  Cancel &amp; Release Slot
                </Button>
              ) : null}
            </div>
          </div>
        ))}
        {events.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border-card p-8 text-center text-sm text-ink-muted">
            No function space bookings yet.
          </div>
        ) : null}
      </div>
    </div>
  );
}
