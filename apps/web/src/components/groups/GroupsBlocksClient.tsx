'use client';

import React, { useMemo, useState } from 'react';
import {
  addDays,
  FOLIO_ROUTING_MODES,
  formatPhpFromCentavos,
  parsePhpToCentavos,
  type FolioRoutingMode,
  type GroupBlockDoc,
  type RoomCategoryDoc,
} from '@hms/domain';
import { Briefcase, Calculator, PlusCircle, Unlock } from 'lucide-react';
import { toast } from 'sonner';
import { useLiveCollection } from '@/hooks/useLiveCollection';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

interface GroupsBlocksClientProps {
  propertyId: string;
  businessDate: string;
  categories: RoomCategoryDoc[];
  blocksOverride?: GroupBlockDoc[];
}

export function GroupsBlocksClient({
  propertyId,
  businessDate,
  categories,
  blocksOverride,
}: GroupsBlocksClientProps) {
  const { data: liveBlocks } = useLiveCollection<GroupBlockDoc>(
    propertyId,
    'groupBlocks',
    !blocksOverride,
  );
  const blocks = blocksOverride ?? liveBlocks;

  const [groupName, setGroupName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? 'cat_deluxe');
  const [checkIn, setCheckIn] = useState(addDays(businessDate, 7));
  const [checkOut, setCheckOut] = useState(addDays(businessDate, 9));
  const [cutoffDate, setCutoffDate] = useState(addDays(businessDate, 5));
  const [allottedRooms, setAllottedRooms] = useState(3);
  const [negotiatedRatePhp, setNegotiatedRatePhp] = useState('3400');
  const [folioRouting, setFolioRouting] = useState<FolioRoutingMode>('master_room_only');
  const [submitting, setSubmitting] = useState(false);

  // Pick-up inline fields
  const [pickupBlockId, setPickupBlockId] = useState<string | null>(null);
  const [delegateName, setDelegateName] = useState('');
  const [delegateEmail, setDelegateEmail] = useState('');
  const [delegatePhone, setDelegatePhone] = useState('+63 917 555 0199');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Deterministic Group Displacement Calculator state (pure integer centavos)
  const [calcRoomNights, setCalcRoomNights] = useState(10);
  const [calcGroupRatePhp, setCalcGroupRatePhp] = useState('3200');
  const [calcAncillaryPhp, setCalcAncillaryPhp] = useState('15000');
  const [calcDisplacedNights, setCalcDisplacedNights] = useState(6);
  const [calcTransientAdrPhp, setCalcTransientAdrPhp] = useState('4200');
  const [calcVarCostPhp, setCalcVarCostPhp] = useState('650');

  const displacement = useMemo(() => {
    try {
      const grpRate = parsePhpToCentavos(calcGroupRatePhp || '0');
      const anc = parsePhpToCentavos(calcAncillaryPhp || '0');
      const transAdr = parsePhpToCentavos(calcTransientAdrPhp || '0');
      const varCost = parsePhpToCentavos(calcVarCostPhp || '0');
      const rn = Math.max(1, calcRoomNights);
      const disp = Math.max(0, calcDisplacedNights);

      const groupContribution = rn * (grpRate - varCost) + anc;
      const displacedContribution = disp * (transAdr - varCost);
      const netGain = groupContribution - displacedContribution;
      const minRate = Math.max(0, varCost + Math.ceil((displacedContribution - anc) / rn));
      return {
        groupContribution,
        displacedContribution,
        netGain,
        minRate,
        accept: netGain >= 0,
      };
    } catch {
      return null;
    }
  }, [
    calcAncillaryPhp,
    calcDisplacedNights,
    calcGroupRatePhp,
    calcRoomNights,
    calcTransientAdrPhp,
    calcVarCostPhp,
  ]);

  async function handleCreateBlock(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const rateCentavos = parsePhpToCentavos(negotiatedRatePhp);
      const res = await hmsCallables.createGroupBlock({
        propertyId,
        groupName: groupName.trim(),
        contactName: contactName.trim(),
        contactEmail: contactEmail.trim(),
        categoryId,
        checkIn,
        checkOut,
        cutoffDate,
        allottedRooms,
        negotiatedRateCentavos: rateCentavos,
        folioRouting,
        idempotencyKey: `ui_grp_${Date.now()}`,
      });
      toast.success(
        `Created block '${res.block.groupName}' holding ${res.block.allottedRooms} room(s).`,
      );
      setGroupName('');
      setContactName('');
      setContactEmail('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePickup(blockId: string) {
    if (!delegateName.trim() || !delegateEmail.trim()) {
      toast.error('Enter delegate full name and email.');
      return;
    }
    setBusyId(blockId);
    try {
      const res = await hmsCallables.pickUpGroupRoom({
        propertyId,
        groupBlockId: blockId,
        adults: 2,
        children: 0,
        guest: {
          fullName: delegateName.trim(),
          email: delegateEmail.trim(),
          phone: delegatePhone.trim() || '+63 917 555 0100',
        },
        idempotencyKey: `ui_pick_${blockId}_${Date.now()}`,
      });
      toast.success(
        `Picked up room (${res.confirmationCode}). ${res.remainingRooms} remaining in block.`,
      );
      setDelegateName('');
      setDelegateEmail('');
      setPickupBlockId(null);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleRelease(blockId: string) {
    setBusyId(blockId);
    try {
      const res = await hmsCallables.releaseGroupBlock({
        propertyId,
        groupBlockId: blockId,
        reason: 'Manual cutoff release from Group Blocks console',
      });
      toast.success(`Released ${res.releasedRooms} unpicked room(s) back to general inventory.`);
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
            Group Blocks &amp; Split Folio Routing
          </h1>
          <p className="text-sm text-ink-muted">
            Reserve category room allotments, evaluate deterministic group vs. transient
            displacement, and convert delegate pick-ups atomically.
          </p>
        </div>
        <Badge variant="brand">
          <Briefcase className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
          {blocks.filter((b) => b.status === 'active').length} Active Blocks
        </Badge>
      </div>

      {/* Deterministic Group Displacement Evaluator */}
      <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calculator className="h-4 w-4 text-brand" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">
              Deterministic Group Displacement Calculator
            </h2>
          </div>
          {displacement ? (
            <Badge variant={displacement.accept ? 'success' : 'danger'}>
              {displacement.accept ? 'RECOMMEND ACCEPT' : 'RECOMMEND DECLINE / REQUOTE'}
            </Badge>
          ) : null}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div>
            <Label htmlFor="disp-rn">Group Room-Nights</Label>
            <Input
              id="disp-rn"
              type="number"
              min={1}
              value={calcRoomNights}
              onChange={(e) => setCalcRoomNights(Number(e.target.value))}
            />
          </div>
          <div>
            <Label htmlFor="disp-rate">Group Rate (PHP)</Label>
            <Input
              id="disp-rate"
              value={calcGroupRatePhp}
              onChange={(e) => setCalcGroupRatePhp(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="disp-anc">Banquet / F&amp;B Profit (PHP)</Label>
            <Input
              id="disp-anc"
              value={calcAncillaryPhp}
              onChange={(e) => setCalcAncillaryPhp(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="disp-dn">Displaced Transient Nights</Label>
            <Input
              id="disp-dn"
              type="number"
              min={0}
              value={calcDisplacedNights}
              onChange={(e) => setCalcDisplacedNights(Number(e.target.value))}
            />
          </div>
          <div>
            <Label htmlFor="disp-adr">Transient ADR (PHP)</Label>
            <Input
              id="disp-adr"
              value={calcTransientAdrPhp}
              onChange={(e) => setCalcTransientAdrPhp(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="disp-vc">Variable Cost / Night (PHP)</Label>
            <Input
              id="disp-vc"
              value={calcVarCostPhp}
              onChange={(e) => setCalcVarCostPhp(e.target.value)}
            />
          </div>
        </div>
        {displacement ? (
          <div className="mt-3 grid grid-cols-1 gap-3 rounded-md bg-canvas p-3 text-xs sm:grid-cols-3">
            <div>
              <span className="text-ink-muted">Net Gain vs. Transient: </span>
              <span
                className={`font-semibold tabular-nums ${displacement.netGain >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}
              >
                {displacement.netGain < 0 ? '-' : '+'}
                {formatPhpFromCentavos(Math.abs(displacement.netGain))}
              </span>
            </div>
            <div>
              <span className="text-ink-muted">Min Break-Even Rate: </span>
              <span className="font-semibold text-ink tabular-nums">
                {formatPhpFromCentavos(displacement.minRate)} / night
              </span>
            </div>
            <div>
              <span className="text-ink-muted">Group Total Contribution: </span>
              <span className="font-semibold text-ink tabular-nums">
                {formatPhpFromCentavos(Math.max(0, displacement.groupContribution))}
              </span>
            </div>
          </div>
        ) : null}
      </div>

      {/* Create Group Block Form */}
      <form
        onSubmit={handleCreateBlock}
        className="rounded-lg border border-border-card bg-surface p-4 shadow-xs"
      >
        <div className="mb-3 flex items-center gap-2">
          <PlusCircle className="h-4 w-4 text-brand" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">Create Group Room Block</h2>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Label htmlFor="grp-name">Group / Event Name</Label>
            <Input
              id="grp-name"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="BPI Executive Retreat"
              required
            />
          </div>
          <div>
            <Label htmlFor="grp-contact">Organizer Contact Name</Label>
            <Input
              id="grp-contact"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder="Jose Reyes"
              required
            />
          </div>
          <div>
            <Label htmlFor="grp-email">Organizer Email</Label>
            <Input
              id="grp-email"
              type="email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              placeholder="jose@corp.ph"
              required
            />
          </div>
          <div>
            <Label htmlFor="grp-cat">Room Category</Label>
            <Select
              id="grp-cat"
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
            <Label htmlFor="grp-in">Check-In</Label>
            <Input
              id="grp-in"
              type="date"
              value={checkIn}
              onChange={(e) => setCheckIn(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="grp-out">Check-Out</Label>
            <Input
              id="grp-out"
              type="date"
              value={checkOut}
              onChange={(e) => setCheckOut(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="grp-cut">Cutoff Date</Label>
            <Input
              id="grp-cut"
              type="date"
              value={cutoffDate}
              onChange={(e) => setCutoffDate(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="grp-rooms">Allotted Rooms</Label>
            <Input
              id="grp-rooms"
              type="number"
              min={1}
              max={20}
              value={allottedRooms}
              onChange={(e) => setAllottedRooms(Number(e.target.value))}
              required
            />
          </div>
          <div>
            <Label htmlFor="grp-rate">Negotiated Rate / Night (PHP)</Label>
            <Input
              id="grp-rate"
              value={negotiatedRatePhp}
              onChange={(e) => setNegotiatedRatePhp(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="grp-routing">Split Folio Routing</Label>
            <Select
              id="grp-routing"
              value={folioRouting}
              onChange={(e) => setFolioRouting(e.target.value as FolioRoutingMode)}
            >
              {FOLIO_ROUTING_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {mode.replace(/_/g, ' ')}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div className="mt-3 flex justify-end">
          <Button type="submit" disabled={submitting}>
            {submitting ? 'Allocating...' : 'Reserve Group Block'}
          </Button>
        </div>
      </form>

      {/* Active & Historical Group Blocks */}
      <div className="space-y-3">
        {blocks.map((block) => {
          const remaining = Math.max(0, block.allottedRooms - block.pickedUpRooms);
          return (
            <div
              key={block.id}
              className="rounded-lg border border-border-card bg-surface p-4 shadow-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold text-ink">{block.groupName}</h3>
                    <Badge
                      variant={
                        block.status === 'active'
                          ? 'brand'
                          : block.status === 'picked_up'
                            ? 'success'
                            : 'neutral'
                      }
                    >
                      {block.status}
                    </Badge>
                    <Badge variant="neutral">{block.folioRouting.replace(/_/g, ' ')}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-ink-muted">
                    {block.checkIn} to {block.checkOut} ({block.nights} nights) · Cutoff{' '}
                    {block.cutoffDate} · Organizer: {block.contactName} ({block.contactEmail})
                  </p>
                </div>
                <div className="text-right text-xs">
                  <div className="font-semibold text-ink tabular-nums">
                    Picked Up: {block.pickedUpRooms} / {block.allottedRooms} rooms
                  </div>
                  <div className="text-ink-muted tabular-nums">
                    Rate: {formatPhpFromCentavos(block.negotiatedRateCentavos)} · Master Folio:{' '}
                    {formatPhpFromCentavos(block.masterFolioTotalCentavos)}
                  </div>
                </div>
              </div>

              {block.status === 'active' ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {remaining > 0 ? (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() =>
                        setPickupBlockId(pickupBlockId === block.id ? null : block.id)
                      }
                    >
                      Pick Up Room ({remaining} left)
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busyId === block.id}
                    onClick={() => void handleRelease(block.id)}
                  >
                    <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                    Release Unpicked Allotment
                  </Button>
                </div>
              ) : null}

              {pickupBlockId === block.id ? (
                <div className="mt-3 grid grid-cols-1 gap-2 rounded-md border border-border-divider bg-canvas p-3 sm:grid-cols-4">
                  <Input
                    aria-label="Delegate Full Name"
                    placeholder="Delegate Full Name"
                    value={delegateName}
                    onChange={(e) => setDelegateName(e.target.value)}
                  />
                  <Input
                    aria-label="Delegate Email"
                    type="email"
                    placeholder="delegate@corp.ph"
                    value={delegateEmail}
                    onChange={(e) => setDelegateEmail(e.target.value)}
                  />
                  <Input
                    aria-label="Delegate Phone"
                    placeholder="+63 917 555 0100"
                    value={delegatePhone}
                    onChange={(e) => setDelegatePhone(e.target.value)}
                  />
                  <Button
                    size="sm"
                    disabled={busyId === block.id}
                    onClick={() => void handlePickup(block.id)}
                  >
                    Confirm Room Pick-Up
                  </Button>
                </div>
              ) : null}
            </div>
          );
        })}
        {blocks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border-card p-8 text-center text-sm text-ink-muted">
            No group blocks yet. Reserve one above to hold category allotments atomically.
          </div>
        ) : null}
      </div>
    </div>
  );
}
