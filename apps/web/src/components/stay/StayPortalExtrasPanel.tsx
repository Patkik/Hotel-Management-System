'use client';

import React, { useState } from 'react';
import {
  CONCIERGE_TICKET_KINDS,
  formatPhpFromCentavos,
  type ConciergeTicketKind,
  type GetPublicStayResponse,
} from '@hms/domain';
import { ConciergeBell, Flower2 } from 'lucide-react';
import { toast } from 'sonner';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useLocale } from '@/components/i18n/LocaleProvider';

interface StayPortalExtrasPanelProps {
  stay: GetPublicStayResponse;
  stayToken: string;
  onRefresh: () => Promise<void>;
}

export function StayPortalExtrasPanel({
  stay,
  stayToken,
  onRefresh,
}: StayPortalExtrasPanelProps) {
  const { t } = useLocale();
  const [kind, setKind] = useState<ConciergeTicketKind>('extra_amenity');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [flightNumber, setFlightNumber] = useState('');
  const [sendingConcierge, setSendingConcierge] = useState(false);

  const [treatmentId, setTreatmentId] = useState(stay.spaTreatments?.[0]?.id ?? '');
  const [spaDate, setSpaDate] = useState(stay.checkIn);
  const [spaTime, setSpaTime] = useState('15:00');
  const [spaSettle, setSpaSettle] = useState<'charge_to_room' | 'paymongo'>('charge_to_room');
  const [bookingSpa, setBookingSpa] = useState(false);

  const isActiveStay = stay.status === 'confirmed' || stay.status === 'checked_in';
  if (!isActiveStay) return null;

  async function handleSubmitConcierge(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSendingConcierge(true);
    try {
      const res = await hmsCallables.createPublicConciergeRequest({
        propertyId: stay.propertyId,
        stayToken,
        kind,
        title: title.trim(),
        details: details.trim(),
        flightNumber: flightNumber.trim() || undefined,
        idempotencyKey: `stay_conc_${Date.now()}`,
      });
      toast.success(`Concierge request ${res.ticket.ticketNumber} received by Front Desk.`);
      setTitle('');
      setDetails('');
      setFlightNumber('');
      await onRefresh();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSendingConcierge(false);
    }
  }

  async function handleBookSpa(e: React.FormEvent) {
    e.preventDefault();
    const chosenId = treatmentId || stay.spaTreatments?.[0]?.id;
    if (!chosenId) return;
    setBookingSpa(true);
    try {
      const res = await hmsCallables.createPublicSpaBooking({
        propertyId: stay.propertyId,
        stayToken,
        treatmentId: chosenId,
        dateKey: spaDate,
        startTime: spaTime,
        settlementMode: spaSettle,
        methodHint: 'qrph',
        idempotencyKey: `stay_spa_${Date.now()}`,
      });
      toast.success(`Spa reservation ${res.appointment.appointmentNumber} confirmed.`);
      await onRefresh();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBookingSpa(false);
    }
  }

  return (
    <div className="space-y-4 border-t border-border-divider pt-4">
      {/* e-Concierge Request Section */}
      <div className="rounded-lg border border-border-card bg-surface-subtle p-4 space-y-3">
        <div className="flex items-center gap-2">
          <ConciergeBell className="h-4 w-4 text-brand" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">{t('stay.concierge')}</h2>
        </div>

        <form onSubmit={handleSubmitConcierge} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Select
            aria-label="Concierge request type"
            value={kind}
            onChange={(e) => setKind(e.target.value as ConciergeTicketKind)}
          >
            {CONCIERGE_TICKET_KINDS.map((k) => (
              <option key={k} value={k}>
                {k.replace(/_/g, ' ')}
              </option>
            ))}
          </Select>
          <Input
            aria-label="Concierge request title"
            placeholder="e.g. Extra feather pillows or NAIA pickup"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
          {kind === 'airport_transfer' ? (
            <Input
              aria-label="Flight number"
              placeholder="Flight number (e.g. PR 103)"
              value={flightNumber}
              onChange={(e) => setFlightNumber(e.target.value)}
            />
          ) : null}
          <Input
            aria-label="Concierge notes"
            placeholder="Preferred time or special note"
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            className={kind === 'airport_transfer' ? '' : 'sm:col-span-2'}
          />
          <div className="sm:col-span-2">
            <Button type="submit" size="sm" disabled={sendingConcierge}>
              {sendingConcierge ? 'Sending...' : t('stay.requestConcierge')}
            </Button>
          </div>
        </form>

        {(stay.conciergeTickets ?? []).length > 0 ? (
          <div className="space-y-1.5 pt-1 text-xs">
            {(stay.conciergeTickets ?? []).map((tk) => (
              <div
                key={tk.id}
                className="flex items-center justify-between rounded bg-surface px-2.5 py-1.5"
              >
                <span>
                  <strong className="font-mono text-brand">{tk.ticketNumber}</strong> · {tk.title}
                </span>
                <Badge variant={tk.status === 'completed' ? 'success' : 'brand'}>
                  {tk.status.replace(/_/g, ' ')}
                </Badge>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Spa & Wellness Self-Booking Section */}
      {(stay.spaTreatments ?? []).length > 0 ? (
        <div className="rounded-lg border border-border-card bg-surface-subtle p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Flower2 className="h-4 w-4 text-brand" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">{t('stay.spa')}</h2>
          </div>

          <form onSubmit={handleBookSpa} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Select
              aria-label="Spa treatment"
              value={treatmentId || stay.spaTreatments?.[0]?.id || ''}
              onChange={(e) => setTreatmentId(e.target.value)}
              className="sm:col-span-2"
            >
              {(stay.spaTreatments ?? []).map((tr) => (
                <option key={tr.id} value={tr.id}>
                  {tr.name} ({tr.durationMinutes} min · {formatPhpFromCentavos(tr.priceCentavos)})
                </option>
              ))}
            </Select>
            <Input
              aria-label="Spa date"
              type="date"
              value={spaDate}
              min={stay.checkIn}
              max={stay.checkOut}
              onChange={(e) => setSpaDate(e.target.value)}
              required
            />
            <Input
              aria-label="Spa time"
              type="time"
              value={spaTime}
              onChange={(e) => setSpaTime(e.target.value)}
              required
            />
            <Select
              aria-label="Spa settlement mode"
              value={spaSettle}
              onChange={(e) => setSpaSettle(e.target.value as 'charge_to_room' | 'paymongo')}
            >
              <option value="charge_to_room">Charge to Stay Folio</option>
              <option value="paymongo">Pay Now via PayMongo</option>
            </Select>
            <Button type="submit" size="sm" disabled={bookingSpa}>
              {bookingSpa ? 'Reserving...' : t('stay.bookSpa')}
            </Button>
          </form>

          {(stay.spaAppointments ?? []).length > 0 ? (
            <div className="space-y-1.5 pt-1 text-xs">
              {(stay.spaAppointments ?? []).map((app) => (
                <div
                  key={app.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded bg-surface px-2.5 py-1.5"
                >
                  <span>
                    <strong className="font-mono text-brand">{app.appointmentNumber}</strong> ·{' '}
                    {app.treatmentName} ({app.dateKey} {app.startTime})
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={app.status === 'confirmed' || app.status === 'completed' ? 'success' : 'brand'}>
                      {app.status}
                    </Badge>
                    {app.checkoutUrl && app.paymentStatus !== 'paid' ? (
                      <a
                        href={app.checkoutUrl}
                        className="font-semibold text-brand underline"
                      >
                        Pay
                      </a>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
