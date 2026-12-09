'use client';

import React, { useMemo, useState } from 'react';
import {
  CONCIERGE_TICKET_KINDS,
  formatPhpFromCentavos,
  parsePhpToCentavos,
  type BookingDoc,
  type ConciergeTicketDoc,
  type ConciergeTicketKind,
  type ConciergeTicketStatus,
} from '@hms/domain';
import { CheckCircle2, ConciergeBell, Plane, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useLiveCollection } from '@/hooks/useLiveCollection';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

interface ConciergeDeskClientProps {
  propertyId: string;
  bookings: BookingDoc[];
  ticketsOverride?: ConciergeTicketDoc[];
}

export function ConciergeDeskClient({
  propertyId,
  bookings,
  ticketsOverride,
}: ConciergeDeskClientProps) {
  const { data: liveTickets } = useLiveCollection<ConciergeTicketDoc>(
    propertyId,
    'conciergeTickets',
    !ticketsOverride,
  );
  const tickets = ticketsOverride ?? liveTickets;

  const [statusFilter, setStatusFilter] = useState<'active' | 'all'>('active');
  const [kind, setKind] = useState<ConciergeTicketKind>('airport_transfer');
  const [bookingId, setBookingId] = useState<string>('');
  const [guestName, setGuestName] = useState('');
  const [title, setTitle] = useState('');
  const [flightNumber, setFlightNumber] = useState('');
  const [luggageTagNumber, setLuggageTagNumber] = useState('');
  const [chargePhp, setChargePhp] = useState('1200');
  const [details, setDetails] = useState('');
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const activeBookings = useMemo(
    () => bookings.filter((b) => b.status === 'confirmed' || b.status === 'checked_in'),
    [bookings],
  );

  const filtered = useMemo(() => {
    return tickets.filter((t) =>
      statusFilter === 'all' ? true : t.status !== 'completed' && t.status !== 'cancelled',
    );
  }, [statusFilter, tickets]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const linked = activeBookings.find((b) => b.id === bookingId);
    const resolvedGuest = guestName.trim() || linked?.guest.fullName || '';
    if (!resolvedGuest || !title.trim()) {
      toast.error('Enter guest name (or pick a reservation) and request title.');
      return;
    }
    setCreating(true);
    try {
      const chargeCentavos = chargePhp.trim() ? parsePhpToCentavos(chargePhp) : 0;
      const res = await hmsCallables.createConciergeTicket({
        propertyId,
        kind,
        bookingId: bookingId || null,
        guestName: resolvedGuest,
        title: title.trim(),
        details: details.trim(),
        flightNumber: flightNumber.trim() || undefined,
        luggageTagNumber: luggageTagNumber.trim() || undefined,
        chargeCentavos,
        idempotencyKey: `ui_conc_${Date.now()}`,
      });
      toast.success(`Logged concierge ticket ${res.ticket.ticketNumber}.`);
      setTitle('');
      setDetails('');
      setFlightNumber('');
      setLuggageTagNumber('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  async function handleAdvance(
    ticket: ConciergeTicketDoc,
    nextStatus: ConciergeTicketStatus,
    chargeToRoomOnComplete = false,
  ) {
    setBusyId(ticket.id);
    try {
      const res = await hmsCallables.advanceConciergeTicket({
        propertyId,
        ticketId: ticket.id,
        status: nextStatus,
        chargeToRoomOnComplete,
        idempotencyKey: `ui_conc_adv_${ticket.id}_${nextStatus}_${Date.now()}`,
      });
      toast.success(
        res.chargedToFolio
          ? `Completed ${ticket.ticketNumber} and charged ${formatPhpFromCentavos(ticket.chargeCentavos)} to folio.`
          : `Updated ${ticket.ticketNumber} to ${nextStatus.replace(/_/g, ' ')}.`,
      );
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-bold text-ink">
            e-Concierge, Airport Dispatch &amp; Bell Desk
          </h1>
          <p className="text-sm text-ink-muted">
            Coordinate NAIA transfers, luggage storage tags, laundry, wake-up calls, and live guest
            stay-portal requests.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={statusFilter === 'active' ? 'primary' : 'secondary'}
            onClick={() => setStatusFilter('active')}
          >
            Active Queue ({tickets.filter((t) => t.status !== 'completed' && t.status !== 'cancelled').length})
          </Button>
          <Button
            size="sm"
            variant={statusFilter === 'all' ? 'primary' : 'secondary'}
            onClick={() => setStatusFilter('all')}
          >
            All ({tickets.length})
          </Button>
        </div>
      </div>

      <form
        onSubmit={handleCreate}
        className="rounded-lg border border-border-card bg-surface p-4 shadow-xs"
      >
        <div className="mb-3 flex items-center gap-2">
          <Plus className="h-4 w-4 text-brand" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">Log Dispatch / Concierge Ticket</h2>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Label htmlFor="conc-kind">Service Type</Label>
            <Select
              id="conc-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as ConciergeTicketKind)}
            >
              {CONCIERGE_TICKET_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k.replace(/_/g, ' ')}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="conc-booking">Linked Reservation (Optional)</Label>
            <Select
              id="conc-booking"
              value={bookingId}
              onChange={(e) => {
                setBookingId(e.target.value);
                const found = activeBookings.find((b) => b.id === e.target.value);
                if (found) setGuestName(found.guest.fullName);
              }}
            >
              <option value="">Walk-in / Non-linked</option>
              {activeBookings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.confirmationCode} ({b.guest.fullName})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="conc-guest">Guest Name</Label>
            <Input
              id="conc-guest"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder="Mateo Mendoza"
              required
            />
          </div>
          <div>
            <Label htmlFor="conc-title">Request Title</Label>
            <Input
              id="conc-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="NAIA T3 Sedan Pickup"
              required
            />
          </div>
          <div>
            <Label htmlFor="conc-flight">Flight Number</Label>
            <Input
              id="conc-flight"
              value={flightNumber}
              onChange={(e) => setFlightNumber(e.target.value)}
              placeholder="PR 103"
            />
          </div>
          <div>
            <Label htmlFor="conc-tag">Luggage Tag</Label>
            <Input
              id="conc-tag"
              value={luggageTagNumber}
              onChange={(e) => setLuggageTagNumber(e.target.value)}
              placeholder="TAG-101A"
            />
          </div>
          <div>
            <Label htmlFor="conc-charge">Charge (PHP, 0 if free)</Label>
            <Input
              id="conc-charge"
              value={chargePhp}
              onChange={(e) => setChargePhp(e.target.value)}
              placeholder="0"
            />
          </div>
          <div>
            <Label htmlFor="conc-details">Dispatch Notes</Label>
            <Input
              id="conc-details"
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Driver notes or pickup time"
            />
          </div>
        </div>
        <div className="mt-3 flex justify-end">
          <Button type="submit" disabled={creating}>
            {creating ? 'Logging...' : 'Create Concierge Ticket'}
          </Button>
        </div>
      </form>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {filtered.map((ticket) => (
          <div
            key={ticket.id}
            className="rounded-lg border border-border-card bg-surface p-4 shadow-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-xs font-semibold text-brand">
                    {ticket.ticketNumber}
                  </span>
                  <Badge variant="neutral">{ticket.kind.replace(/_/g, ' ')}</Badge>
                  <Badge
                    variant={
                      ticket.status === 'completed'
                        ? 'success'
                        : ticket.status === 'in_progress'
                          ? 'brand'
                          : 'warning'
                    }
                  >
                    {ticket.status.replace(/_/g, ' ')}
                  </Badge>
                </div>
                <h3 className="mt-1 text-sm font-semibold text-ink">{ticket.title}</h3>
                <p className="text-xs text-ink-muted">
                  Guest: {ticket.guestName}
                  {ticket.roomNumber ? ` · Room ${ticket.roomNumber}` : ''}
                  {ticket.confirmationCode ? ` · ${ticket.confirmationCode}` : ''}
                </p>
              </div>
              {ticket.chargeCentavos > 0 ? (
                <div className="text-right text-xs">
                  <div className="font-semibold tabular-nums text-ink">
                    {formatPhpFromCentavos(ticket.chargeCentavos)}
                  </div>
                  <div className="text-ink-muted">
                    {ticket.chargedToFolio ? 'Posted to Folio' : 'Pending Charge'}
                  </div>
                </div>
              ) : null}
            </div>

            {ticket.flightNumber || ticket.luggageTagNumber || ticket.details ? (
              <div className="mt-2 rounded bg-canvas px-2.5 py-2 text-xs text-ink-muted">
                {ticket.flightNumber ? (
                  <span className="mr-3 inline-flex items-center gap-1 font-medium text-ink">
                    <Plane className="h-3 w-3" aria-hidden="true" />
                    Flight {ticket.flightNumber}
                  </span>
                ) : null}
                {ticket.luggageTagNumber ? (
                  <span className="mr-3 font-medium text-ink">
                    Tag: {ticket.luggageTagNumber}
                  </span>
                ) : null}
                <span>{ticket.details}</span>
              </div>
            ) : null}

            {ticket.status !== 'completed' && ticket.status !== 'cancelled' ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {ticket.status === 'open' || ticket.status === 'assigned' ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busyId === ticket.id}
                    onClick={() => void handleAdvance(ticket, 'in_progress')}
                  >
                    <ConciergeBell className="h-3.5 w-3.5" aria-hidden="true" />
                    Start Dispatch
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busyId === ticket.id}
                  onClick={() => void handleAdvance(ticket, 'completed', false)}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Mark Complete
                </Button>
                {ticket.chargeCentavos > 0 && ticket.bookingId && !ticket.chargedToFolio ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busyId === ticket.id}
                    onClick={() => void handleAdvance(ticket, 'completed', true)}
                  >
                    Complete &amp; Charge Room
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ))}
        {filtered.length === 0 ? (
          <div className="col-span-full rounded-lg border border-dashed border-border-card p-8 text-center text-sm text-ink-muted">
            No concierge tickets in this view.
          </div>
        ) : null}
      </div>
    </div>
  );
}
