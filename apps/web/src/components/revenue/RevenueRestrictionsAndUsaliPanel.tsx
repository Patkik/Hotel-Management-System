'use client';

import React, { useState } from 'react';
import {
  addDays,
  formatPhpFromCentavos,
  parsePhpToCentavos,
  USALI_DEPARTMENTS,
  type GetUsaliReportResponse,
  type RoomCategoryDoc,
  type StayRestrictionDoc,
  type UsaliDepartment,
} from '@hms/domain';
import { Download, FileSpreadsheet, ShieldBan } from 'lucide-react';
import { toast } from 'sonner';
import { useLiveCollection } from '@/hooks/useLiveCollection';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

interface RevenueRestrictionsAndUsaliPanelProps {
  propertyId: string;
  businessDate: string;
  categories: RoomCategoryDoc[];
  isAdmin: boolean;
  enableLive?: boolean;
}

export function RevenueRestrictionsAndUsaliPanel({
  propertyId,
  businessDate,
  categories,
  isAdmin,
  enableLive = true,
}: RevenueRestrictionsAndUsaliPanelProps) {
  const { data: restrictions } = useLiveCollection<StayRestrictionDoc>(
    propertyId,
    'stayRestrictions',
    enableLive,
  );

  // Stay restriction form
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? 'cat_standard');
  const [dateKey, setDateKey] = useState(addDays(businessDate, 7));
  const [stopSell, setStopSell] = useState(false);
  const [cta, setCta] = useState(false);
  const [ctd, setCtd] = useState(false);
  const [minLos, setMinLos] = useState('');
  const [maxLos, setMaxLos] = useState('');
  const [minFarePhp, setMinFarePhp] = useState('');
  const [savingRule, setSavingRule] = useState(false);

  // USALI Expense & P&L
  const [expDept, setExpDept] = useState<UsaliDepartment>('rooms');
  const [expDesc, setExpDesc] = useState('');
  const [expPhp, setExpPhp] = useState('1500');
  const [savingExp, setSavingExp] = useState(false);
  const [usali, setUsali] = useState<GetUsaliReportResponse | null>(null);
  const [loadingUsali, setLoadingUsali] = useState(false);

  async function handleSaveRestriction(e: React.FormEvent) {
    e.preventDefault();
    setSavingRule(true);
    try {
      await hmsCallables.upsertStayRestriction({
        propertyId,
        categoryId: categoryId || categories[0]?.id || 'cat_standard',
        dateKey,
        stopSell,
        closedToArrival: cta,
        closedToDeparture: ctd,
        minLengthOfStay: minLos ? Number(minLos) : null,
        maxLengthOfStay: maxLos ? Number(maxLos) : null,
        minFareCentavos: minFarePhp.trim() ? parsePhpToCentavos(minFarePhp) : null,
      });
      toast.success(`Saved live stay restriction for ${dateKey}.`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingRule(false);
    }
  }

  async function handleRecordExpense(e: React.FormEvent) {
    e.preventDefault();
    if (!expDesc.trim()) return;
    setSavingExp(true);
    try {
      await hmsCallables.recordDepartmentExpense({
        propertyId,
        department: expDept,
        businessDate,
        description: expDesc.trim(),
        amountCentavos: parsePhpToCentavos(expPhp),
        idempotencyKey: `ui_usali_exp_${Date.now()}`,
      });
      toast.success('Recorded USALI departmental expense.');
      setExpDesc('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingExp(false);
    }
  }

  async function handleLoadUsali() {
    setLoadingUsali(true);
    try {
      const res = await hmsCallables.getUsaliReport({
        propertyId,
        startDate: addDays(businessDate, -7),
        endDate: businessDate,
      });
      setUsali(res);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoadingUsali(false);
    }
  }

  function handleDownloadCsv() {
    if (!usali) return;
    const blob = new Blob([usali.csvContent], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `usali-pnl-${usali.summary.startDate}-to-${usali.summary.endDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6 pt-4">
      {/* Live Stay Restrictions */}
      <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
        <div className="mb-3 flex items-center gap-2">
          <ShieldBan className="h-4 w-4 text-brand" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">
            Live Stay Restrictions (CTA, CTD, Stop-Sell, LOS &amp; EMSR-b Floor Fare)
          </h2>
        </div>

        {isAdmin ? (
          <form onSubmit={handleSaveRestriction} className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div>
              <Label htmlFor="rest-cat">Category</Label>
              <Select id="rest-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="rest-date">Date</Label>
              <Input
                id="rest-date"
                type="date"
                value={dateKey}
                onChange={(e) => setDateKey(e.target.value)}
                required
              />
            </div>
            <div>
              <Label htmlFor="rest-min">Min LOS</Label>
              <Input
                id="rest-min"
                type="number"
                min={1}
                placeholder="Any"
                value={minLos}
                onChange={(e) => setMinLos(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="rest-max">Max LOS</Label>
              <Input
                id="rest-max"
                type="number"
                min={1}
                placeholder="Any"
                value={maxLos}
                onChange={(e) => setMaxLos(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="rest-fare">Floor Fare (PHP)</Label>
              <Input
                id="rest-fare"
                placeholder="Optional"
                value={minFarePhp}
                onChange={(e) => setMinFarePhp(e.target.value)}
              />
            </div>
            <div className="flex flex-col justify-end gap-1.5 text-xs">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={stopSell} onChange={(e) => setStopSell(e.target.checked)} />
                Stop-Sell
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={cta} onChange={(e) => setCta(e.target.checked)} />
                CTA (No Arrival)
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={ctd} onChange={(e) => setCtd(e.target.checked)} />
                CTD (No Departure)
              </label>
            </div>
            <div className="sm:col-span-3 lg:col-span-6 flex justify-end">
              <Button type="submit" size="sm" disabled={savingRule}>
                {savingRule ? 'Saving...' : 'Save Live Restriction'}
              </Button>
            </div>
          </form>
        ) : null}

        <div className="space-y-1.5 text-xs">
          {restrictions.map((r) => (
            <div
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded bg-canvas px-3 py-2"
            >
              <span className="font-semibold text-ink">
                {r.dateKey} · {r.categoryId}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {r.stopSell ? <Badge variant="danger">Stop-Sell</Badge> : null}
                {r.closedToArrival ? <Badge variant="warning">CTA</Badge> : null}
                {r.closedToDeparture ? <Badge variant="warning">CTD</Badge> : null}
                {r.minLengthOfStay ? <Badge variant="neutral">Min {r.minLengthOfStay}n</Badge> : null}
                {r.maxLengthOfStay ? <Badge variant="neutral">Max {r.maxLengthOfStay}n</Badge> : null}
                {r.minFareCentavos ? (
                  <Badge variant="brand">Floor {formatPhpFromCentavos(r.minFareCentavos)}</Badge>
                ) : null}
              </div>
            </div>
          ))}
          {restrictions.length === 0 ? (
            <p className="text-xs text-ink-muted">
              No stay restrictions active. Storefront bookings follow standard availability and rate plans.
            </p>
          ) : null}
        </div>
      </div>

      {/* USALI Departmental P&L & GOPPAR CSV Export */}
      {isAdmin ? (
        <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-brand" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ink">
                USALI Departmental P&amp;L, Expenses &amp; GOPPAR Export
              </h2>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={loadingUsali}
                onClick={() => void handleLoadUsali()}
              >
                {loadingUsali ? 'Building P&L...' : 'Generate 7-Day USALI P&L'}
              </Button>
              {usali ? (
                <Button size="sm" variant="primary" onClick={handleDownloadCsv}>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Export CSV
                </Button>
              ) : null}
            </div>
          </div>

          <form onSubmit={handleRecordExpense} className="grid grid-cols-1 gap-2 rounded-md bg-canvas p-3 sm:grid-cols-4">
            <Select
              aria-label="USALI department"
              value={expDept}
              onChange={(e) => setExpDept(e.target.value as UsaliDepartment)}
            >
              {USALI_DEPARTMENTS.map((dep) => (
                <option key={dep} value={dep}>
                  {dep.replace(/_/g, ' ')}
                </option>
              ))}
            </Select>
            <Input
              aria-label="Expense description"
              placeholder="Expense description (e.g. Meralco power)"
              value={expDesc}
              onChange={(e) => setExpDesc(e.target.value)}
              required
            />
            <Input
              aria-label="Expense amount PHP"
              placeholder="Amount (PHP)"
              value={expPhp}
              onChange={(e) => setExpPhp(e.target.value)}
              required
            />
            <Button type="submit" size="sm" disabled={savingExp}>
              {savingExp ? 'Posting...' : 'Log Dept Expense'}
            </Button>
          </form>

          {usali ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded bg-canvas p-2.5">
                  <div className="text-xs text-ink-muted">Total Revenue</div>
                  <div className="font-bold tabular-nums text-ink">
                    {formatPhpFromCentavos(usali.summary.totalRevenueCentavos)}
                  </div>
                </div>
                <div className="rounded bg-canvas p-2.5">
                  <div className="text-xs text-ink-muted">Total Expenses</div>
                  <div className="font-bold tabular-nums text-ink">
                    {formatPhpFromCentavos(usali.summary.totalExpenseCentavos)}
                  </div>
                </div>
                <div className="rounded bg-canvas p-2.5">
                  <div className="text-xs text-ink-muted">TRevPAR</div>
                  <div className="font-bold tabular-nums text-brand">
                    {formatPhpFromCentavos(usali.summary.trevparCentavos)}
                  </div>
                </div>
                <div className="rounded bg-canvas p-2.5">
                  <div className="text-xs text-ink-muted">GOPPAR</div>
                  <div className="font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {usali.summary.gopparCentavos < 0 ? '-' : ''}
                    {formatPhpFromCentavos(Math.abs(usali.summary.gopparCentavos))}
                  </div>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border-divider uppercase text-ink-muted">
                      <th className="py-1.5 pr-3">USALI Department</th>
                      <th className="py-1.5 pr-3 text-right">Revenue</th>
                      <th className="py-1.5 pr-3 text-right">Expenses</th>
                      <th className="py-1.5 text-right">Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-divider">
                    {[...usali.summary.departments, ...usali.summary.undistributedExpenses].map(
                      (row) => (
                        <tr key={row.department}>
                          <td className="py-1.5 pr-3 font-medium text-ink">{row.department}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">
                            {formatPhpFromCentavos(row.revenueCentavos)}
                          </td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">
                            {formatPhpFromCentavos(row.expenseCentavos)}
                          </td>
                          <td className="py-1.5 text-right font-semibold tabular-nums">
                            {row.profitCentavos < 0 ? '-' : ''}
                            {formatPhpFromCentavos(Math.abs(row.profitCentavos))}
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
