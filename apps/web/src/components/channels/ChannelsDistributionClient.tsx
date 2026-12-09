'use client';

import React, { useMemo, useState } from 'react';
import {
  addDays,
  formatPhpFromCentavos,
  OTA_CHANNELS,
  parsePhpToCentavos,
  type BookingDoc,
  type ChannelConnectionDoc,
  type OtaChannel,
  type PromoCodeDoc,
  type PromoDiscountKind,
  type RoomCategoryDoc,
  type StaffRole,
} from '@hms/domain';
import { Copy, Globe, Percent, Tag } from 'lucide-react';
import { toast } from 'sonner';
import { useLiveCollection } from '@/hooks/useLiveCollection';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

interface ChannelsDistributionClientProps {
  propertyId: string;
  role: StaffRole;
  businessDate: string;
  categories: RoomCategoryDoc[];
  bookings: BookingDoc[];
  channelsOverride?: ChannelConnectionDoc[];
  promosOverride?: PromoCodeDoc[];
}

export function ChannelsDistributionClient({
  propertyId,
  role,
  businessDate,
  categories,
  bookings,
  channelsOverride,
  promosOverride,
}: ChannelsDistributionClientProps) {
  const { data: liveChannels } = useLiveCollection<ChannelConnectionDoc>(
    propertyId,
    'channelConnections',
    !channelsOverride,
  );
  const { data: livePromos } = useLiveCollection<PromoCodeDoc>(
    propertyId,
    'promoCodes',
    !promosOverride,
  );
  const channels = channelsOverride ?? liveChannels;
  const promos = promosOverride ?? livePromos;

  const isAdmin = role === 'admin' || role === 'owner';

  // OTA Ingest Form
  const [otaChannel, setOtaChannel] = useState<OtaChannel>('booking_com');
  const [externalRef, setExternalRef] = useState('');
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? 'cat_deluxe');
  const [checkIn, setCheckIn] = useState(addDays(businessDate, 3));
  const [checkOut, setCheckOut] = useState(addDays(businessDate, 5));
  const [guestName, setGuestName] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [guestPhone, setGuestPhone] = useState('+63 917 555 0102');
  const [ingesting, setIngesting] = useState(false);

  // Promo Code Form
  const [promoCode, setPromoCode] = useState('');
  const [promoDesc, setPromoDesc] = useState('');
  const [discountKind, setDiscountKind] = useState<PromoDiscountKind>('percent_bps');
  const [discountRaw, setDiscountRaw] = useState('10');
  const [savingPromo, setSavingPromo] = useState(false);

  const channelMix = useMemo(() => {
    let directGross = 0;
    let otaGross = 0;
    let otaCommission = 0;
    for (const b of bookings) {
      if (b.status === 'cancelled' || b.status === 'no_show') continue;
      if (b.otaChannel) {
        otaGross += b.totalCentavos;
        otaCommission += Math.round((b.totalCentavos * (b.otaCommissionBps ?? 1500)) / 10_000);
      } else {
        directGross += b.totalCentavos;
      }
    }
    return {
      directGross,
      otaGross,
      otaCommission,
      otaNet: Math.max(0, otaGross - otaCommission),
    };
  }, [bookings]);

  const icalBaseUrl = useMemo(() => {
    const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? 'demo-hms';
    const useEmulators = process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS === 'true';
    return useEmulators
      ? `http://127.0.0.1:5001/${projectId}/us-central1/getCategoryIcalFeed`
      : `https://us-central1-${projectId}.cloudfunctions.net/getCategoryIcalFeed`;
  }, []);

  async function handleToggleChannel(conn: ChannelConnectionDoc) {
    try {
      await hmsCallables.upsertChannelConnection({
        propertyId,
        channel: conn.channel,
        displayName: conn.displayName,
        commissionBps: conn.commissionBps,
        enabled: !conn.enabled,
        externalPropertyCode: conn.externalPropertyCode ?? undefined,
      });
      toast.success(`${conn.displayName} ${!conn.enabled ? 'enabled' : 'paused'}.`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  }

  async function handleIngestOta(e: React.FormEvent) {
    e.preventDefault();
    setIngesting(true);
    try {
      const res = await hmsCallables.ingestOtaReservation({
        propertyId,
        channel: otaChannel,
        externalRef: externalRef.trim(),
        categoryId,
        checkIn,
        checkOut,
        adults: 2,
        children: 0,
        guest: {
          fullName: guestName.trim(),
          email: guestEmail.trim(),
          phone: guestPhone.trim(),
        },
        prepaid: true,
        idempotencyKey: `ui_ota_${Date.now()}`,
      });
      toast.success(
        `Ingested ${res.confirmationCode} (${otaChannel}). Net after commission: ${formatPhpFromCentavos(res.netRevenueCentavos)}.`,
      );
      setExternalRef('');
      setGuestName('');
      setGuestEmail('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setIngesting(false);
    }
  }

  async function handleSavePromo(e: React.FormEvent) {
    e.preventDefault();
    setSavingPromo(true);
    try {
      const discountValue =
        discountKind === 'percent_bps'
          ? Math.round(Number(discountRaw) * 100)
          : parsePhpToCentavos(discountRaw);
      const res = await hmsCallables.upsertPromoCode({
        propertyId,
        code: promoCode.trim().toUpperCase(),
        description: promoDesc.trim(),
        discountKind,
        discountValue,
        startDate: businessDate,
        endDate: addDays(businessDate, 120),
        minNights: 1,
        maxUses: 200,
        active: true,
      });
      toast.success(`Saved direct promo code ${res.promo.code}.`);
      setPromoCode('');
      setPromoDesc('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingPromo(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-2xl font-bold text-ink">
          OTA Channels, iCal Feeds &amp; Direct Promo Codes
        </h1>
        <p className="text-sm text-ink-muted">
          Track Net Channel Revenue after OTA commissions, distribute PII-free RFC 5545 category
          iCal calendars, and manage direct-booking promo codes.
        </p>
      </div>

      {/* Net Channel Revenue Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-border-card bg-surface p-4">
          <div className="text-xs font-medium text-ink-muted">Direct &amp; Walk-In Gross</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-ink">
            {formatPhpFromCentavos(channelMix.directGross)}
          </div>
          <div className="text-xs text-emerald-700 dark:text-emerald-300">0% OTA commission</div>
        </div>
        <div className="rounded-lg border border-border-card bg-surface p-4">
          <div className="text-xs font-medium text-ink-muted">OTA Gross Revenue</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-ink">
            {formatPhpFromCentavos(channelMix.otaGross)}
          </div>
          <div className="text-xs text-ink-muted tabular-nums">
            Commissions: {formatPhpFromCentavos(channelMix.otaCommission)}
          </div>
        </div>
        <div className="rounded-lg border border-border-card bg-surface p-4">
          <div className="text-xs font-medium text-ink-muted">Net OTA Revenue</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-brand">
            {formatPhpFromCentavos(channelMix.otaNet)}
          </div>
          <div className="text-xs text-ink-muted">Post-commission contribution</div>
        </div>
      </div>

      {/* Connected OTA Channels & iCal Export */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
          <div className="mb-3 flex items-center gap-2">
            <Globe className="h-4 w-4 text-brand" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">OTA Channel Connections</h2>
          </div>
          <div className="space-y-2">
            {channels.map((conn) => (
              <div
                key={conn.id}
                className="flex items-center justify-between rounded-md border border-border-divider px-3 py-2 text-sm"
              >
                <div>
                  <div className="font-semibold text-ink">{conn.displayName}</div>
                  <div className="text-xs text-ink-muted tabular-nums">
                    Commission: {(conn.commissionBps / 100).toFixed(1)}% · Code:{' '}
                    {conn.externalPropertyCode ?? 'N/A'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={conn.enabled ? 'success' : 'neutral'}>
                    {conn.enabled ? 'Active' : 'Paused'}
                  </Badge>
                  {isAdmin ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleToggleChannel(conn)}
                    >
                      {conn.enabled ? 'Pause' : 'Enable'}
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
          <h2 className="mb-1 text-sm font-semibold text-ink">
            RFC 5545 Category iCal Export Feeds (Firewall Safe)
          </h2>
          <p className="mb-3 text-xs text-ink-muted">
            Paste these URLs into Airbnb, Booking.com, or Agoda. Emits anonymized category blocks
            with zero room numbers or guest PII.
          </p>
          <div className="space-y-2">
            {categories.map((cat) => {
              const url = `${icalBaseUrl}?propertyId=${encodeURIComponent(propertyId)}&categoryId=${encodeURIComponent(cat.id)}`;
              return (
                <div
                  key={cat.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border-divider bg-canvas px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-ink">{cat.name}</div>
                    <div className="truncate font-mono text-[11px] text-ink-muted">{url}</div>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      void navigator.clipboard?.writeText(url);
                      toast.success(`Copied iCal URL for ${cat.name}`);
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Copy
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Manual OTA Reservation Ingest */}
      <form
        onSubmit={handleIngestOta}
        className="rounded-lg border border-border-card bg-surface p-4 shadow-xs"
      >
        <h2 className="mb-3 text-sm font-semibold text-ink">Ingest OTA Reservation</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Label htmlFor="ota-ch">Channel</Label>
            <Select
              id="ota-ch"
              value={otaChannel}
              onChange={(e) => setOtaChannel(e.target.value as OtaChannel)}
            >
              {OTA_CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {c.replace('_', '.')}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="ota-ref">OTA Confirmation Ref</Label>
            <Input
              id="ota-ref"
              value={externalRef}
              onChange={(e) => setExternalRef(e.target.value)}
              placeholder="BDC-847291"
              required
            />
          </div>
          <div>
            <Label htmlFor="ota-cat">Room Category</Label>
            <Select
              id="ota-cat"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="ota-guest">Guest Full Name</Label>
            <Input
              id="ota-guest"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder="Kenji Sato"
              required
            />
          </div>
          <div>
            <Label htmlFor="ota-email">Guest Email</Label>
            <Input
              id="ota-email"
              type="email"
              value={guestEmail}
              onChange={(e) => setGuestEmail(e.target.value)}
              placeholder="kenji@example.jp"
              required
            />
          </div>
          <div>
            <Label htmlFor="ota-phone">Guest Phone</Label>
            <Input
              id="ota-phone"
              value={guestPhone}
              onChange={(e) => setGuestPhone(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="ota-in">Check-In</Label>
            <Input
              id="ota-in"
              type="date"
              value={checkIn}
              onChange={(e) => setCheckIn(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="ota-out">Check-Out</Label>
            <Input
              id="ota-out"
              type="date"
              value={checkOut}
              onChange={(e) => setCheckOut(e.target.value)}
              required
            />
          </div>
        </div>
        <div className="mt-3 flex justify-end">
          <Button type="submit" disabled={ingesting}>
            {ingesting ? 'Ingesting...' : 'Ingest OTA Booking'}
          </Button>
        </div>
      </form>

      {/* Direct Booking Promo Codes */}
      <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
        <div className="mb-3 flex items-center gap-2">
          <Tag className="h-4 w-4 text-brand" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">Direct Storefront Promo Codes</h2>
        </div>

        {isAdmin ? (
          <form
            onSubmit={handleSavePromo}
            className="mb-4 grid grid-cols-1 gap-3 rounded-md bg-canvas p-3 sm:grid-cols-2 lg:grid-cols-5"
          >
            <Input
              aria-label="Promo Code"
              placeholder="CODE (e.g. DIRECT10)"
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value)}
              required
            />
            <Input
              aria-label="Promo Description"
              placeholder="Description"
              value={promoDesc}
              onChange={(e) => setPromoDesc(e.target.value)}
              required
            />
            <Select
              aria-label="Discount Type"
              value={discountKind}
              onChange={(e) => setDiscountKind(e.target.value as PromoDiscountKind)}
            >
              <option value="percent_bps">Percent (%)</option>
              <option value="fixed_centavos">Fixed PHP</option>
            </Select>
            <Input
              aria-label="Discount Value"
              placeholder={discountKind === 'percent_bps' ? 'e.g. 10 (%)' : 'e.g. 500 (PHP)'}
              value={discountRaw}
              onChange={(e) => setDiscountRaw(e.target.value)}
              required
            />
            <Button type="submit" disabled={savingPromo}>
              <Percent className="h-3.5 w-3.5" aria-hidden="true" />
              {savingPromo ? 'Saving...' : 'Save Promo'}
            </Button>
          </form>
        ) : null}

        <div className="space-y-2">
          {promos.map((p) => (
            <div
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-divider px-3 py-2 text-sm"
            >
              <div>
                <span className="font-mono font-bold text-brand">{p.code}</span>
                <span className="ml-2 text-ink">{p.description}</span>
                <div className="text-xs text-ink-muted">
                  Valid {p.startDate} to {p.endDate} · Min {p.minNights} night(s) · Used{' '}
                  {p.usedCount}/{p.maxUses}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="brand">
                  {p.discountKind === 'percent_bps'
                    ? `${(p.discountValue / 100).toFixed(0)}% OFF`
                    : `${formatPhpFromCentavos(p.discountValue)} OFF`}
                </Badge>
                <Badge variant={p.active ? 'success' : 'neutral'}>
                  {p.active ? 'Active' : 'Inactive'}
                </Badge>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
