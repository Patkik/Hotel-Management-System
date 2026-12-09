'use client';

import React, { useState } from 'react';
import {
  addDays,
  formatPhpFromCentavos,
  type BookingDoc,
  type GetSpaYieldAnalyticsResponse,
  type SpaAppointmentDoc,
  type SpaAppointmentStatus,
  type SpaTherapistDoc,
  type SpaTreatmentDoc,
} from '@hms/domain';
import { BarChart3, Flower2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useLiveCollection } from '@/hooks/useLiveCollection';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

interface SpaWellnessClientProps {
  propertyId: string;
  businessDate: string;
  bookings: BookingDoc[];
  treatmentsOverride?: SpaTreatmentDoc[];
  therapistsOverride?: SpaTherapistDoc[];
  appointmentsOverride?: SpaAppointmentDoc[];
}

export function SpaWellnessClient({
  propertyId,
  businessDate,
  bookings,
  treatmentsOverride,
  therapistsOverride,
  appointmentsOverride,
}: SpaWellnessClientProps) {
  const { data: liveTreatments } = useLiveCollection<SpaTreatmentDoc>(
    propertyId,
    'spaTreatments',
    !treatmentsOverride,
  );
  const { data: liveTherapists } = useLiveCollection<SpaTherapistDoc>(
    propertyId,
    'spaTherapists',
    !therapistsOverride,
  );
  const { data: liveAppointments } = useLiveCollection<SpaAppointmentDoc>(
    propertyId,
    'spaAppointments',
    !appointmentsOverride,
  );

  const treatments = treatmentsOverride ?? liveTreatments;
  const therapists = therapistsOverride ?? liveTherapists;
  const appointments = appointmentsOverride ?? liveAppointments;

  const [treatmentId, setTreatmentId] = useState(treatments[0]?.id ?? 'spa_hilot');
  const [therapistId, setTherapistId] = useState(therapists[0]?.id ?? 'ther_ligaya');
  const [dateKey, setDateKey] = useState(businessDate);
  const [startTime, setStartTime] = useState('14:00');
  const [bookingId, setBookingId] = useState('');
  const [guestName, setGuestName] = useState('');
  const [settlementMode, setSettlementMode] = useState<'charge_to_room' | 'paymongo'>('paymongo');
  const [creating, setCreating] = useState(false);

  const [yieldData, setYieldData] = useState<GetSpaYieldAnalyticsResponse | null>(null);
  const [loadingYield, setLoadingYield] = useState(false);

  const inHouseBookings = bookings.filter(
    (b) => b.status === 'checked_in' || b.status === 'confirmed',
  );

  async function handleBookSpa(e: React.FormEvent) {
    e.preventDefault();
    const linked = inHouseBookings.find((b) => b.id === bookingId);
    const resolvedGuest = guestName.trim() || linked?.guest.fullName || '';
    if (!resolvedGuest) {
      toast.error('Enter guest name or pick an active reservation.');
      return;
    }
    setCreating(true);
    try {
      const res = await hmsCallables.createSpaAppointment({
        propertyId,
        treatmentId: treatmentId || treatments[0]?.id || 'spa_hilot',
        therapistId: therapistId || therapists[0]?.id || 'ther_ligaya',
        dateKey,
        startTime,
        guestName: resolvedGuest,
        bookingId: bookingId || null,
        settlementMode,
        methodHint: 'qrph',
        idempotencyKey: `ui_spa_${Date.now()}`,
      });
      toast.success(
        `Booked ${res.appointment.appointmentNumber} (${res.appointment.treatmentName}).`,
      );
      setGuestName('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  async function handleAdvance(app: SpaAppointmentDoc, status: SpaAppointmentStatus) {
    try {
      await hmsCallables.advanceSpaAppointmentStatus({
        propertyId,
        appointmentId: app.id,
        status,
      });
      toast.success(`Updated ${app.appointmentNumber} to ${status.replace('_', ' ')}.`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  }

  async function handleLoadYield() {
    setLoadingYield(true);
    try {
      const res = await hmsCallables.getSpaYieldAnalytics({
        propertyId,
        startDate: businessDate,
        endDate: addDays(businessDate, 7),
      });
      setYieldData(res);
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
            Spa &amp; Wellness Scheduling (RevPATH)
          </h1>
          <p className="text-sm text-ink-muted">
            Dual-locked therapist and treatment-room reservations with atomic room-folio billing,
            PayMongo settlement, and Revenue Per Available Treatment Hour (RevPATH).
          </p>
        </div>
        <Button variant="secondary" size="sm" disabled={loadingYield} onClick={() => void handleLoadYield()}>
          <BarChart3 className="h-4 w-4" aria-hidden="true" />
          {loadingYield ? 'Computing...' : 'Compute 7-Day RevPATH'}
        </Button>
      </div>

      {yieldData ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-border-card bg-surface p-3">
            <div className="text-xs text-ink-muted">RevPATH</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-brand">
              {formatPhpFromCentavos(yieldData.revPathCentavos)} / hr
            </div>
          </div>
          <div className="rounded-lg border border-border-card bg-surface p-3">
            <div className="text-xs text-ink-muted">Spa Revenue (7d)</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-ink">
              {formatPhpFromCentavos(yieldData.totalSpaRevenueCentavos)}
            </div>
          </div>
          <div className="rounded-lg border border-border-card bg-surface p-3">
            <div className="text-xs text-ink-muted">Treatment Utilization</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-ink">
              {(yieldData.utilizationBps / 100).toFixed(1)}%
            </div>
          </div>
          <div className="rounded-lg border border-border-card bg-surface p-3">
            <div className="text-xs text-ink-muted">Appointments</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-ink">
              {yieldData.appointmentCount} ({yieldData.treatmentRoomCount} rooms)
            </div>
          </div>
        </div>
      ) : null}

      <form
        onSubmit={handleBookSpa}
        className="rounded-lg border border-border-card bg-surface p-4 shadow-xs"
      >
        <div className="mb-3 flex items-center gap-2">
          <Plus className="h-4 w-4 text-brand" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">Schedule Spa Treatment</h2>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Label htmlFor="spa-tr">Treatment</Label>
            <Select id="spa-tr" value={treatmentId} onChange={(e) => setTreatmentId(e.target.value)}>
              {treatments.map((tr) => (
                <option key={tr.id} value={tr.id}>
                  {tr.name} ({formatPhpFromCentavos(tr.priceCentavos)})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="spa-th">Therapist</Label>
            <Select id="spa-th" value={therapistId} onChange={(e) => setTherapistId(e.target.value)}>
              {therapists.map((th) => (
                <option key={th.id} value={th.id}>
                  {th.fullName}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="spa-date">Date</Label>
            <Input
              id="spa-date"
              type="date"
              value={dateKey}
              onChange={(e) => setDateKey(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="spa-time">Start Time</Label>
            <Input
              id="spa-time"
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="spa-bk">In-House Booking (Optional)</Label>
            <Select
              id="spa-bk"
              value={bookingId}
              onChange={(e) => {
                setBookingId(e.target.value);
                const found = inHouseBookings.find((b) => b.id === e.target.value);
                if (found) {
                  setGuestName(found.guest.fullName);
                  setSettlementMode('charge_to_room');
                }
              }}
            >
              <option value="">Day Spa Walk-In</option>
              {inHouseBookings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.confirmationCode} ({b.guest.fullName})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="spa-guest">Guest Name</Label>
            <Input
              id="spa-guest"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder="Mateo Mendoza"
              required
            />
          </div>
          <div>
            <Label htmlFor="spa-settle">Settlement Mode</Label>
            <Select
              id="spa-settle"
              value={settlementMode}
              onChange={(e) =>
                setSettlementMode(e.target.value as 'charge_to_room' | 'paymongo')
              }
            >
              <option value="paymongo">PayMongo QR Ph / Card</option>
              <option value="charge_to_room" disabled={!bookingId}>
                Charge to Room Folio
              </option>
            </Select>
          </div>
        </div>
        <div className="mt-3 flex justify-end">
          <Button type="submit" disabled={creating}>
            <Flower2 className="h-4 w-4" aria-hidden="true" />
            {creating ? 'Locking slot...' : 'Confirm Spa Slot'}
          </Button>
        </div>
      </form>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {appointments.map((app) => (
          <div key={app.id} className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-xs font-bold text-brand">
                    {app.appointmentNumber}
                  </span>
                  <Badge
                    variant={
                      app.status === 'completed'
                        ? 'success'
                        : app.status === 'cancelled' || app.status === 'no_show'
                          ? 'danger'
                          : 'brand'
                    }
                  >
                    {app.status.replace('_', ' ')}
                  </Badge>
                  <Badge variant="neutral">{app.paymentStatus}</Badge>
                </div>
                <h3 className="mt-1 text-sm font-semibold text-ink">{app.treatmentName}</h3>
                <p className="text-xs text-ink-muted">
                  {app.dateKey} at {app.startTime} ({app.durationMinutes} min) · Therapist:{' '}
                  {app.therapistName} · Guest: {app.guestName}
                  {app.roomNumber ? ` (Room ${app.roomNumber})` : ''}
                </p>
              </div>
              <div className="text-sm font-semibold tabular-nums text-ink">
                {formatPhpFromCentavos(app.priceCentavos)}
              </div>
            </div>

            {app.status !== 'completed' && app.status !== 'cancelled' && app.status !== 'no_show' ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {app.status === 'requested' ? (
                  <Button size="sm" onClick={() => void handleAdvance(app, 'confirmed')}>
                    Confirm
                  </Button>
                ) : null}
                {app.status === 'confirmed' ? (
                  <Button size="sm" onClick={() => void handleAdvance(app, 'in_session')}>
                    Start Session
                  </Button>
                ) : null}
                {app.status === 'in_session' || app.status === 'confirmed' ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleAdvance(app, 'completed')}
                  >
                    Complete
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => void handleAdvance(app, 'cancelled')}
                >
                  Cancel
                </Button>
              </div>
            ) : null}
          </div>
        ))}
        {appointments.length === 0 ? (
          <div className="col-span-full rounded-lg border border-dashed border-border-card p-8 text-center text-sm text-ink-muted">
            No spa appointments scheduled yet.
          </div>
        ) : null}
      </div>
    </div>
  );
}
