'use client';

import React, { useState } from 'react';
import {
  formatPhpFromCentavos,
  parsePhpToCentavos,
  STOCK_CATEGORIES,
  type StockCategory,
  type StockItemDoc,
  type StockMovementDoc,
  type StockMovementKind,
} from '@hms/domain';
import { AlertTriangle, Package, Plus, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useLiveCollection } from '@/hooks/useLiveCollection';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

interface StockroomClientProps {
  propertyId: string;
  itemsOverride?: StockItemDoc[];
  movementsOverride?: StockMovementDoc[];
}

export function StockroomClient({
  propertyId,
  itemsOverride,
  movementsOverride,
}: StockroomClientProps) {
  const { data: liveItems } = useLiveCollection<StockItemDoc>(
    propertyId,
    'stockItems',
    !itemsOverride,
  );
  const { data: liveMovements } = useLiveCollection<StockMovementDoc>(
    propertyId,
    'stockMovements',
    !movementsOverride,
  );
  const items = itemsOverride ?? liveItems;
  const movements = movementsOverride ?? liveMovements;

  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<StockCategory>('linen');
  const [unit, setUnit] = useState('pcs');
  const [currentQty, setCurrentQty] = useState(20);
  const [parLevel, setParLevel] = useState(15);
  const [unitCostPhp, setUnitCostPhp] = useState('150');
  const [savingItem, setSavingItem] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);

  const lowStockCount = items.filter((i) => i.currentQty < i.parLevel).length;

  async function handleSaveItem(e: React.FormEvent) {
    e.preventDefault();
    setSavingItem(true);
    try {
      const res = await hmsCallables.upsertStockItem({
        propertyId,
        sku: sku.trim(),
        name: name.trim(),
        category,
        unit: unit.trim(),
        currentQty,
        parLevel,
        unitCostCentavos: parsePhpToCentavos(unitCostPhp),
      });
      toast.success(`Saved stock SKU ${res.item.sku}.`);
      setSku('');
      setName('');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingItem(false);
    }
  }

  async function handleQuickMovement(
    item: StockItemDoc,
    kind: StockMovementKind,
    qty: number,
    wasteGrams?: number,
  ) {
    setBusyId(item.id);
    try {
      const res = await hmsCallables.recordStockMovement({
        propertyId,
        stockItemId: item.id,
        kind,
        quantityDelta: qty,
        ...(wasteGrams !== undefined ? { wasteGrams } : {}),
        reason:
          kind === 'restock'
            ? 'PO Vendor Restock'
            : kind === 'waste'
              ? 'Kitchen / Pantry Waste Log'
              : 'Departmental Issue',
        idempotencyKey: `ui_stk_${item.id}_${kind}_${Date.now()}`,
      });
      toast.success(`${item.name} updated to ${res.item.currentQty} ${item.unit}.`);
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
            Stockroom, Linen Par Levels &amp; Pantry Control
          </h1>
          <p className="text-sm text-ink-muted">
            Monitor hotel linen, minibar, housekeeping amenities, and Café Barako pantry par levels
            with atomic stock movements and waste tracking.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="brand">
            <Package className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            {items.length} SKUs
          </Badge>
          {lowStockCount > 0 ? (
            <Badge variant="warning">
              <AlertTriangle className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              {lowStockCount} Below Par
            </Badge>
          ) : (
            <Badge variant="success">All Par Levels Healthy</Badge>
          )}
        </div>
      </div>

      <form
        onSubmit={handleSaveItem}
        className="rounded-lg border border-border-card bg-surface p-4 shadow-xs"
      >
        <div className="mb-3 flex items-center gap-2">
          <Plus className="h-4 w-4 text-brand" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">Add or Update Stock SKU</h2>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Label htmlFor="stk-sku">SKU</Label>
            <Input
              id="stk-sku"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              placeholder="LIN-PIL-01"
              required
            />
          </div>
          <div>
            <Label htmlFor="stk-name">Item Name</Label>
            <Input
              id="stk-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Hypoallergenic Pillowcases"
              required
            />
          </div>
          <div>
            <Label htmlFor="stk-cat">Category</Label>
            <Select
              id="stk-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value as StockCategory)}
            >
              {STOCK_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c.replace('_', ' ')}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="stk-unit">Unit</Label>
            <Input id="stk-unit" value={unit} onChange={(e) => setUnit(e.target.value)} required />
          </div>
          <div>
            <Label htmlFor="stk-qty">Current Qty</Label>
            <Input
              id="stk-qty"
              type="number"
              min={0}
              value={currentQty}
              onChange={(e) => setCurrentQty(Number(e.target.value))}
            />
          </div>
          <div>
            <Label htmlFor="stk-par">Par Level</Label>
            <Input
              id="stk-par"
              type="number"
              min={0}
              value={parLevel}
              onChange={(e) => setParLevel(Number(e.target.value))}
            />
          </div>
          <div>
            <Label htmlFor="stk-cost">Unit Cost (PHP)</Label>
            <Input
              id="stk-cost"
              value={unitCostPhp}
              onChange={(e) => setUnitCostPhp(e.target.value)}
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" disabled={savingItem} className="w-full">
              {savingItem ? 'Saving...' : 'Save Stock Item'}
            </Button>
          </div>
        </div>
      </form>

      <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
        <h2 className="mb-3 text-sm font-semibold text-ink">Par Inventory Register</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border-divider text-xs uppercase text-ink-muted">
                <th className="py-2 pr-3">SKU &amp; Item</th>
                <th className="py-2 pr-3">Category</th>
                <th className="py-2 pr-3 text-right">On Hand / Par</th>
                <th className="py-2 pr-3 text-right">Unit Cost</th>
                <th className="py-2 text-right">Quick Adjustments</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-divider">
              {items.map((item) => {
                const belowPar = item.currentQty < item.parLevel;
                return (
                  <tr key={item.id}>
                    <td className="py-3 pr-3">
                      <div className="font-semibold text-ink">{item.name}</div>
                      <div className="font-mono text-xs text-ink-muted">{item.sku}</div>
                    </td>
                    <td className="py-3 pr-3">
                      <Badge variant="neutral">{item.category.replace('_', ' ')}</Badge>
                    </td>
                    <td className="py-3 pr-3 text-right tabular-nums">
                      <span className={belowPar ? 'font-bold text-amber-700 dark:text-amber-300' : 'font-semibold text-ink'}>
                        {item.currentQty}
                      </span>{' '}
                      / {item.parLevel} {item.unit}
                      {belowPar ? (
                        <Badge variant="warning" className="ml-2">
                          Reorder
                        </Badge>
                      ) : null}
                    </td>
                    <td className="py-3 pr-3 text-right tabular-nums">
                      {formatPhpFromCentavos(item.unitCostCentavos)}
                    </td>
                    <td className="py-3 text-right">
                      <div className="flex justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busyId === item.id}
                          onClick={() => void handleQuickMovement(item, 'restock', 10)}
                        >
                          <RefreshCw className="h-3 w-3" aria-hidden="true" />
                          +10 Restock
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busyId === item.id || item.currentQty < 1}
                          onClick={() => void handleQuickMovement(item, 'consume', 1)}
                        >
                          -1 Issue
                        </Button>
                        {item.category === 'fnb_pantry' ? (
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={busyId === item.id || item.currentQty < 1}
                            onClick={() => void handleQuickMovement(item, 'waste', 1, 500)}
                          >
                            Log Waste
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {movements.length > 0 ? (
        <div className="rounded-lg border border-border-card bg-surface p-4 shadow-xs">
          <h2 className="mb-2 text-sm font-semibold text-ink">Recent Stock Movements</h2>
          <div className="space-y-1.5 text-xs">
            {movements.slice(0, 8).map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between rounded bg-canvas px-3 py-1.5"
              >
                <span>
                  <strong className="text-ink">{m.itemName}</strong> ({m.kind}) · {m.reason}
                </span>
                <span className="font-mono font-semibold tabular-nums">
                  {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta} (bal:{' '}
                  {m.resultingQty})
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
