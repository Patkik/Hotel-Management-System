'use client';

import React, { useEffect, useState } from 'react';
import {
  addDays,
  SHIFT_KINDS,
  STAFF_ROLES,
  type EmergencyMusterManifest,
  type GetGovernanceReportsResponse,
  type PropertyDoc,
  type ShiftHandoverDoc,
  type ShiftKind,
  type StaffDirectoryEntry,
  type StaffRole,
} from '@hms/domain';
import {
  AlertOctagon,
  BookOpen,
  Building2,
  CheckCircle2,
  Leaf,
  Printer,
  Shield,
} from 'lucide-react';
import { toast } from 'sonner';
import { useLiveCollection } from '@/hooks/useLiveCollection';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

const MUSTER_CACHE_KEY = 'casa_mabini_emergency_muster_v1';

interface AdminSettingsClientProps {
  propertyId: string;
  role: StaffRole;
  property: PropertyDoc | null;
  handoversOverride?: ShiftHandoverDoc[];
}

export function AdminSettingsClient({
  propertyId,
  role,
  property,
  handoversOverride,
}: AdminSettingsClientProps) {
  const isAdmin = role === 'admin' || role === 'owner';
  const businessDate = property?.businessDate ?? '2026-12-08';

  const { data: liveHandovers } = useLiveCollection<ShiftHandoverDoc>(
    propertyId,
    'shiftHandovers',
    !handoversOverride,
  );
  const handovers = handoversOverride ?? liveHandovers;

  // Property settings form
  const [name, setName] = useState(property?.name ?? 'Casa Mabini Boutique Hotel');
  const [tin, setTin] = useState(property?.tin ?? '009-482-715-000');
  const [address, setAddress] = useState(
    property?.address ?? '1420 A. Mabini St., Ermita, Manila 1000',
  );
  const [phone, setPhone] = useState(property?.phone ?? '+63 2 8555 0142');
  const [checkInTime, setCheckInTime] = useState(property?.checkInTime ?? '14:00');
  const [checkOutTime, setCheckOutTime] = useState(property?.checkOutTime ?? '12:00');
  const [savingSettings, setSavingSettings] = useState(false);

  // Staff directory
  const [staffList, setStaffList] = useState<StaffDirectoryEntry[]>([]);
  const [loadingStaff, setLoadingStaff] = useState(false);

  // Shift handover form
  const [shiftKind, setShiftKind] = useState<ShiftKind>('morning');
  const [shiftSummary, setShiftSummary] = useState('');
  const [shiftPending, setShiftPending] = useState('');
  const [savingShift, setSavingShift] = useState(false);

  // Governance, Emergency Muster & Eco-Utility
  const [govReport, setGovReport] = useState<GetGovernanceReportsResponse | null>(null);
  const [cachedMuster, setCachedMuster] = useState<EmergencyMusterManifest | null>(null);
  const [loadingGov, setLoadingGov] = useState(false);

  const [kwhTenths, setKwhTenths] = useState(1400);
  const [waterLiters, setWaterLiters] = useState(4000);
  const [foodWasteGrams, setFoodWasteGrams] = useState(1500);
  const [linenReuse, setLinenReuse] = useState(3);
  const [savingEco, setSavingEco] = useState(false);

  useEffect(() => {
    if (property) {
      setName(property.name);
      if (property.tin) setTin(property.tin);
      if (property.address) setAddress(property.address);
      if (property.phone) setPhone(property.phone);
      setCheckInTime(property.checkInTime);
      setCheckOutTime(property.checkOutTime);
    }
  }, [property]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(MUSTER_CACHE_KEY);
      if (raw) {
        setCachedMuster(JSON.parse(raw) as EmergencyMusterManifest);
      }
    } catch {
      // Ignore malformed cache
    }
  }, []);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await hmsCallables.updatePropertySettings({
        propertyId,
        name: name.trim(),
        tin: tin.trim(),
        address: address.trim(),
        phone: phone.trim(),
        checkInTime,
        checkOutTime,
      });
      toast.success('Property profile and BIR receipt header updated.');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleLoadStaff() {
    setLoadingStaff(true);
    try {
      const res = await hmsCallables.listStaffDirectory({ propertyId });
      setStaffList(res.staff);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoadingStaff(false);
    }
  }

  async function handleChangeRole(uid: string, nextRole: StaffRole) {
    try {
      await hmsCallables.setStaffRole({ targetUid: uid, role: nextRole, propertyId });
      setStaffList((prev) =>
        prev.map((entry) => (entry.uid === uid ? { ...entry, role: nextRole } : entry)),
      );
      toast.success(`Updated staff role to ${nextRole}.`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    }
  }

  async function handleCreateHandover(e: React.FormEvent) {
    e.preventDefault();
    if (!shiftSummary.trim()) return;
    setSavingShift(true);
    try {
      const issues = shiftPending
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      await hmsCallables.createShiftHandover({
        propertyId,
        shift: shiftKind,
        summary: shiftSummary.trim(),
        pendingIssues: issues,
        idempotencyKey: `ui_shift_${Date.now()}`,
      });
      toast.success('Shift handover logged.');
      setShiftSummary('');
      setShiftPending('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingShift(false);
    }
  }

  async function handleLoadGovernance() {
    setLoadingGov(true);
    try {
      const res = await hmsCallables.getGovernanceReports({
        propertyId,
        startDate: addDays(businessDate, -7),
        endDate: businessDate,
      });
      setGovReport(res);
      setCachedMuster(res.muster);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(MUSTER_CACHE_KEY, JSON.stringify(res.muster));
      }
      toast.success('Refreshed Emergency Muster Manifest, PH DOT stats, and Eco totals.');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoadingGov(false);
    }
  }

  async function handleRecordEco(e: React.FormEvent) {
    e.preventDefault();
    setSavingEco(true);
    try {
      await hmsCallables.recordEcoUtilityLog({
        propertyId,
        dateKey: businessDate,
        electricityKwhTenths: kwhTenths,
        waterLiters,
        foodWasteGrams,
        linenReuseRoomsCount: linenReuse,
      });
      toast.success(`Recorded eco-utility readings for ${businessDate}.`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingEco(false);
    }
  }

  const activeMuster = govReport?.muster ?? cachedMuster;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-bold text-ink">
            Property Settings, Shift Handover &amp; Emergency Muster
          </h1>
          <p className="text-sm text-ink-muted">
            Manage hotel profile &amp; TIN, staff RBAC roster, shift handover logs, offline-cached
            evacuation muster manifest, PH DOT tourism stats, and eco-utility telemetry.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="primary"
            disabled={loadingGov}
            onClick={() => void handleLoadGovernance()}
          >
            <AlertOctagon className="h-4 w-4" aria-hidden="true" />
            {loadingGov ? 'Refreshing...' : 'Refresh Muster & DOT Reports'}
          </Button>
          {activeMuster ? (
            <Button size="sm" variant="secondary" onClick={() => window.print()}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print Muster
            </Button>
          ) : null}
        </div>
      </div>

      {/* Offline-Ready Emergency Evacuation Muster Manifest */}
      <div className="rounded-lg border border-rose-300 bg-surface p-4 shadow-xs dark:border-rose-800">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertOctagon className="h-4 w-4 text-rose-600" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">
              Emergency Evacuation Muster Manifest (Offline Cached)
            </h2>
          </div>
          {activeMuster ? (
            <Badge variant="danger">
              {activeMuster.totalOccupiedRooms} Occupied Rooms · {activeMuster.totalPersonsOnPremise}{' '}
              Persons on Premise
            </Badge>
          ) : (
            <Badge variant="neutral">Click Refresh Muster to cache locally</Badge>
          )}
        </div>

        {activeMuster && activeMuster.entries.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border-divider uppercase text-ink-muted">
                  <th className="py-1.5 pr-3">Floor / Room</th>
                  <th className="py-1.5 pr-3">Guest Name</th>
                  <th className="py-1.5 pr-3">Phone</th>
                  <th className="py-1.5 pr-3 text-right">Headcount</th>
                  <th className="py-1.5 text-right">Check-Out</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-divider">
                {activeMuster.entries.map((entry) => (
                  <tr key={entry.bookingId}>
                    <td className="py-2 pr-3 font-semibold tabular-nums">
                      F{entry.floorNumber} · Room {entry.roomNumber}
                    </td>
                    <td className="py-2 pr-3 font-medium text-ink">{entry.guestName}</td>
                    <td className="py-2 pr-3 text-ink-muted">{entry.phone}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {entry.adults + entry.children} ({entry.adults}A/{entry.children}C)
                    </td>
                    <td className="py-2 text-right tabular-nums">{entry.checkOut}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-ink-muted">
            No checked-in guests loaded yet. Click Refresh Muster to snapshot all on-premise guests
            into offline browser storage.
          </p>
        )}
      </div>

      {/* PH DOT Tourism & Eco-Efficiency Strip */}
      {govReport ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-border-card bg-surface p-3">
            <div className="text-xs text-ink-muted">DOT Occupancy (7d)</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-brand">
              {(govReport.dotTourism.occupancyRateBps / 100).toFixed(1)}%
            </div>
          </div>
          <div className="rounded-lg border border-border-card bg-surface p-3">
            <div className="text-xs text-ink-muted">Arrivals (Domestic / Foreign)</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-ink">
              {govReport.dotTourism.domesticArrivals} / {govReport.dotTourism.foreignArrivals}
            </div>
          </div>
          <div className="rounded-lg border border-border-card bg-surface p-3">
            <div className="text-xs text-ink-muted">Energy &amp; Water Logged</div>
            <div className="mt-1 text-sm font-bold tabular-nums text-ink">
              {(govReport.ecoTotals.electricityKwhTenths / 10).toFixed(1)} kWh ·{' '}
              {govReport.ecoTotals.waterLiters} L
            </div>
          </div>
          <div className="rounded-lg border border-border-card bg-surface p-3">
            <div className="text-xs text-ink-muted">Food Waste / Linen Reuse</div>
            <div className="mt-1 text-sm font-bold tabular-nums text-ink">
              {(govReport.ecoTotals.foodWasteGrams / 1000).toFixed(2)} kg ·{' '}
              {govReport.ecoTotals.linenReuseRoomsCount} rooms
            </div>
          </div>
        </div>
      ) : null}

      {/* Property Profile & Staff Roster */}
      {isAdmin ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <form
            onSubmit={handleSaveSettings}
            className="rounded-lg border border-border-card bg-surface p-4 shadow-xs space-y-3"
          >
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-brand" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ink">Property Profile &amp; BIR Header</h2>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <Label htmlFor="set-name">Hotel Name</Label>
                <Input id="set-name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="set-tin">TIN</Label>
                <Input id="set-tin" value={tin} onChange={(e) => setTin(e.target.value)} />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="set-addr">Address</Label>
                <Input id="set-addr" value={address} onChange={(e) => setAddress(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="set-phone">Phone</Label>
                <Input id="set-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="set-in">Check-In</Label>
                  <Input
                    id="set-in"
                    type="time"
                    value={checkInTime}
                    onChange={(e) => setCheckInTime(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="set-out">Check-Out</Label>
                  <Input
                    id="set-out"
                    type="time"
                    value={checkOutTime}
                    onChange={(e) => setCheckOutTime(e.target.value)}
                  />
                </div>
              </div>
            </div>
            <Button type="submit" size="sm" disabled={savingSettings}>
              {savingSettings ? 'Saving...' : 'Save Property Settings'}
            </Button>
          </form>

          <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-brand" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-ink">Staff RBAC Directory</h2>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={loadingStaff}
                onClick={() => void handleLoadStaff()}
              >
                {loadingStaff ? 'Loading...' : 'Load Staff Roster'}
              </Button>
            </div>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {staffList.map((member) => (
                <div
                  key={member.uid}
                  className="flex items-center justify-between gap-2 rounded bg-canvas px-3 py-2 text-xs"
                >
                  <div>
                    <div className="font-semibold text-ink">{member.displayName}</div>
                    <div className="text-ink-muted">{member.email}</div>
                  </div>
                  <Select
                    aria-label={`Role for ${member.displayName}`}
                    value={member.role}
                    onChange={(e) => void handleChangeRole(member.uid, e.target.value as StaffRole)}
                    className="w-36"
                  >
                    {STAFF_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </Select>
                </div>
              ))}
              {staffList.length === 0 ? (
                <p className="text-xs text-ink-muted">
                  Click Load Staff Roster to view and manage Firebase custom-claim staff roles.
                </p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* Shift Handover & Eco Log */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs space-y-3">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-brand" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">Front Desk Shift Handover Logbook</h2>
          </div>
          <form onSubmit={handleCreateHandover} className="space-y-2">
            <Select
              aria-label="Shift period"
              value={shiftKind}
              onChange={(e) => setShiftKind(e.target.value as ShiftKind)}
            >
              {SHIFT_KINDS.map((sk) => (
                <option key={sk} value={sk}>
                  {sk.replace('_', ' ')} shift
                </option>
              ))}
            </Select>
            <Input
              aria-label="Shift handover summary"
              placeholder="Summary of shift departures, arrivals, and cashless settlements..."
              value={shiftSummary}
              onChange={(e) => setShiftSummary(e.target.value)}
              required
            />
            <Input
              aria-label="Pending action items"
              placeholder="Pending follow-up item (optional)"
              value={shiftPending}
              onChange={(e) => setShiftPending(e.target.value)}
            />
            <Button type="submit" size="sm" disabled={savingShift}>
              {savingShift ? 'Logging...' : 'Log Shift Handover'}
            </Button>
          </form>

          <div className="space-y-2 text-xs">
            {handovers.slice(0, 5).map((h) => (
              <div key={h.id} className="rounded border border-border-divider bg-canvas p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">
                    {h.businessDate} · {h.shift.replace('_', ' ')} ({h.authorName})
                  </span>
                  {h.acknowledgedByUid ? (
                    <Badge variant="success">Ack by {h.acknowledgedByName}</Badge>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        void hmsCallables
                          .acknowledgeShiftHandover({ propertyId, handoverId: h.id })
                          .then(() => toast.success('Shift handover acknowledged'))
                          .catch((err) => toast.error(getErrorMessage(err)))
                      }
                    >
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      Acknowledge
                    </Button>
                  )}
                </div>
                <p className="mt-1 text-ink-muted">{h.summary}</p>
              </div>
            ))}
          </div>
        </div>

        <form
          onSubmit={handleRecordEco}
          className="rounded-lg border border-border-card bg-surface p-4 shadow-xs space-y-3"
        >
          <div className="flex items-center gap-2">
            <Leaf className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">
              Daily Eco-Utility &amp; Food Waste Log ({businessDate})
            </h2>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="eco-kwh">Electricity (0.1 kWh units)</Label>
              <Input
                id="eco-kwh"
                type="number"
                min={0}
                value={kwhTenths}
                onChange={(e) => setKwhTenths(Number(e.target.value))}
              />
            </div>
            <div>
              <Label htmlFor="eco-water">Water Consumption (Liters)</Label>
              <Input
                id="eco-water"
                type="number"
                min={0}
                value={waterLiters}
                onChange={(e) => setWaterLiters(Number(e.target.value))}
              />
            </div>
            <div>
              <Label htmlFor="eco-waste">Kitchen Food Waste (Grams)</Label>
              <Input
                id="eco-waste"
                type="number"
                min={0}
                value={foodWasteGrams}
                onChange={(e) => setFoodWasteGrams(Number(e.target.value))}
              />
            </div>
            <div>
              <Label htmlFor="eco-linen">Linen Reuse Opt-In Rooms</Label>
              <Input
                id="eco-linen"
                type="number"
                min={0}
                value={linenReuse}
                onChange={(e) => setLinenReuse(Number(e.target.value))}
              />
            </div>
          </div>
          <Button type="submit" size="sm" disabled={savingEco}>
            {savingEco ? 'Saving...' : 'Record Eco-Utility Log'}
          </Button>
        </form>
      </div>
    </div>
  );
}
