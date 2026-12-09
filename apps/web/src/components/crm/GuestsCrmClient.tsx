'use client';

import React, { useMemo, useState } from 'react';
import {
  formatPhpFromCentavos,
  VIP_TIERS,
  type GuestProfileDoc,
  type StaffRole,
  type VipTier,
} from '@hms/domain';
import { Download, ShieldAlert, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { useLiveCollection } from '@/hooks/useLiveCollection';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

interface GuestsCrmClientProps {
  propertyId: string;
  role: StaffRole;
  guestsOverride?: GuestProfileDoc[];
}

export function GuestsCrmClient({
  propertyId,
  role,
  guestsOverride,
}: GuestsCrmClientProps) {
  const { data: liveGuests } = useLiveCollection<GuestProfileDoc>(
    propertyId,
    'guests',
    !guestsOverride,
  );
  const guests = guestsOverride ?? liveGuests;

  const [search, setSearch] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [nationality, setNationality] = useState('PH');
  const [vipTier, setVipTier] = useState<VipTier>('standard');
  const [preferencesText, setPreferencesText] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyGuestId, setBusyGuestId] = useState<string | null>(null);

  const isAdmin = role === 'admin' || role === 'owner';

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...guests]
      .filter((g) => {
        if (!q) return true;
        return (
          g.fullName.toLowerCase().includes(q) ||
          g.email.toLowerCase().includes(q) ||
          g.phone.toLowerCase().includes(q) ||
          g.vipTier.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.lifetimeSpendCentavos - a.lifetimeSpendCentavos);
  }, [guests, search]);

  async function handleSaveGuest(e: React.FormEvent) {
    e.preventDefault();
    if (!fullName.trim() || !email.trim() || !phone.trim()) {
      toast.error('Enter full name, email, and phone number.');
      return;
    }
    setSaving(true);
    try {
      const prefs = preferencesText
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      const res = await hmsCallables.upsertGuestProfile({
        propertyId,
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        nationality: nationality.trim() || 'PH',
        vipTier,
        preferences: prefs,
        notes: notes.trim(),
        idempotencyKey: `ui_crm_${Date.now()}`,
      });
      toast.success(
        res.created
          ? `Guest profile created for ${res.profile.fullName}.`
          : `Guest profile updated for ${res.profile.fullName}.`,
      );
      setFullName('');
      setEmail('');
      setPhone('');
      setPreferencesText('');
      setNotes('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleExportDpa(guest: GuestProfileDoc) {
    setBusyGuestId(guest.id);
    try {
      const exported = await hmsCallables.exportGuestData({
        propertyId,
        guestId: guest.id,
      });
      const blob = new Blob([JSON.stringify(exported, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dpa-ra10173-${guest.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported RA 10173 data package (${exported.bookings.length} stay(s)).`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusyGuestId(null);
    }
  }

  async function handleAnonymize(guest: GuestProfileDoc) {
    setBusyGuestId(guest.id);
    try {
      const res = await hmsCallables.anonymizeGuestPii({
        propertyId,
        guestId: guest.id,
        reason: 'Guest RA 10173 Right to Erasure request',
        idempotencyKey: `anon_${guest.id}_${Date.now()}`,
      });
      toast.success(
        `Anonymized guest PII across profile and ${res.anonymizedBookingsCount} booking(s).`,
      );
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusyGuestId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-bold text-ink">Guest CRM &amp; DPA Compliance</h1>
          <p className="text-sm text-ink-muted">
            Canonical guest profiles, VIP recognition, stay history, and Philippine Data Privacy Act
            (RA 10173) subject access controls.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="brand">
            <Users className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            {guests.length} Profiles
          </Badge>
          <Badge variant="success">
            {guests.filter((g) => g.vipTier !== 'standard').length} VIPs
          </Badge>
        </div>
      </div>

      <form
        onSubmit={handleSaveGuest}
        className="rounded-lg border border-border-card bg-surface p-4 shadow-xs"
      >
        <div className="mb-3 flex items-center gap-2">
          <UserPlus className="h-4 w-4 text-brand" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">Add or Update Guest Profile</h2>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Label htmlFor="crm-name">Full Name</Label>
            <Input
              id="crm-name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Maria Clara Santos"
              required
            />
          </div>
          <div>
            <Label htmlFor="crm-email">Email</Label>
            <Input
              id="crm-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="maria@example.ph"
              required
            />
          </div>
          <div>
            <Label htmlFor="crm-phone">Phone</Label>
            <Input
              id="crm-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+63 917 555 0101"
              required
            />
          </div>
          <div>
            <Label htmlFor="crm-tier">VIP Tier</Label>
            <Select
              id="crm-tier"
              value={vipTier}
              onChange={(e) => setVipTier(e.target.value as VipTier)}
            >
              {VIP_TIERS.map((tier) => (
                <option key={tier} value={tier}>
                  {tier.toUpperCase()}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="crm-nat">Nationality (ISO)</Label>
            <Input
              id="crm-nat"
              value={nationality}
              onChange={(e) => setNationality(e.target.value)}
              placeholder="PH"
            />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="crm-prefs">Preferences (comma separated)</Label>
            <Input
              id="crm-prefs"
              value={preferencesText}
              onChange={(e) => setPreferencesText(e.target.value)}
              placeholder="Quiet Room, Feather Pillows, Barako Coffee"
            />
          </div>
          <div>
            <Label htmlFor="crm-notes">Staff Notes</Label>
            <Input
              id="crm-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Allergies or anniversary dates"
            />
          </div>
        </div>
        <div className="mt-3 flex justify-end">
          <Button type="submit" disabled={saving}>
            {saving ? 'Saving...' : 'Save Guest Profile'}
          </Button>
        </div>
      </form>

      <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-ink">Guest Directory</h2>
          <Input
            aria-label="Search guest directory"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, phone, or VIP tier..."
            className="w-full sm:w-72"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border-divider text-xs uppercase text-ink-muted">
                <th className="py-2 pr-3">Guest</th>
                <th className="py-2 pr-3">Tier &amp; Nationality</th>
                <th className="py-2 pr-3">Preferences</th>
                <th className="py-2 pr-3 text-right">Stays</th>
                <th className="py-2 pr-3 text-right">Lifetime Spend</th>
                <th className="py-2 text-right">DPA RA 10173</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-divider">
              {filtered.map((guest) => (
                <tr key={guest.id}>
                  <td className="py-3 pr-3">
                    <div className="font-semibold text-ink">{guest.fullName}</div>
                    <div className="text-xs text-ink-muted">
                      {guest.email} · {guest.phone}
                    </div>
                  </td>
                  <td className="py-3 pr-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={
                          guest.vipTier === 'platinum' || guest.vipTier === 'gold'
                            ? 'brand'
                            : 'neutral'
                        }
                      >
                        {guest.vipTier}
                      </Badge>
                      <Badge variant="neutral">{guest.nationality ?? 'PH'}</Badge>
                      {guest.blacklisted ? <Badge variant="danger">Do Not Rent</Badge> : null}
                      {guest.anonymized ? <Badge variant="warning">Anonymized</Badge> : null}
                    </div>
                  </td>
                  <td className="py-3 pr-3 text-xs text-ink-muted">
                    {guest.preferences.length > 0 ? guest.preferences.join(', ') : 'None recorded'}
                  </td>
                  <td className="py-3 pr-3 text-right tabular-nums">{guest.stayCount}</td>
                  <td className="py-3 pr-3 text-right font-semibold tabular-nums">
                    {formatPhpFromCentavos(guest.lifetimeSpendCentavos)}
                  </td>
                  <td className="py-3 text-right">
                    {isAdmin ? (
                      <div className="flex justify-end gap-1.5">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busyGuestId === guest.id}
                          onClick={() => void handleExportDpa(guest)}
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          Export
                        </Button>
                        {!guest.anonymized ? (
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={busyGuestId === guest.id}
                            onClick={() => void handleAnonymize(guest)}
                          >
                            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                            Anonymize
                          </Button>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-xs text-ink-muted">Admin only</span>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-sm text-ink-muted">
                    No guest profiles match your search.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
