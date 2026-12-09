'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  buildFnbOrderReceipt,
  formatPhpFromCentavos,
  PAYMENT_METHOD_HINTS,
  type FnbMenuCategory,
  type FnbMenuItemDoc,
  type FnbOrderChannel,
  type FnbOrderDoc,
  type FnbOrderEvent,
  type FnbSettlementMode,
  type FnbTableDoc,
  type GetFnbAnalyticsResponse,
  type ListCheckedInRoomChargesResponse,
  type PaymentMethodHint,
  type PropertyDoc,
  type StaffRole,
  type TransactionReceiptDto,
} from '@hms/domain';
import {
  BarChart3,
  CheckCircle2,
  ChefHat,
  Coffee,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  UtensilsCrossed,
} from 'lucide-react';
import { toast } from 'sonner';
import { hmsCallables } from '@/lib/callables';
import { cn, getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ReceiptModal } from '@/components/receipts/ReceiptModal';

export interface FnbWorkspaceClientProps {
  propertyId: string;
  role: StaffRole | null;
  property: PropertyDoc | null;
  menu: FnbMenuItemDoc[];
  tables: FnbTableDoc[];
  orders: FnbOrderDoc[];
}

type FnbTab = 'pos' | 'kds' | 'breakfast' | 'menu-yield';

const CATEGORY_LABELS: Record<FnbMenuCategory, string> = {
  breakfast: 'Heritage Breakfast',
  all_day_dining: 'All-Day Dining',
  coffee_bar: 'Coffee & Bar',
  in_room_dining: 'In-Room Dining',
  minibar: 'Minibar',
};

const QUADRANT_BADGE: Record<
  'star' | 'plowhorse' | 'puzzle' | 'dog',
  { label: string; variant: 'success' | 'warning' | 'brand' | 'neutral' }
> = {
  star: { label: 'Star', variant: 'success' },
  plowhorse: { label: 'Plowhorse', variant: 'brand' },
  puzzle: { label: 'Puzzle', variant: 'warning' },
  dog: { label: 'Dog', variant: 'neutral' },
};

const STATUS_BADGE: Record<
  FnbOrderDoc['status'],
  { label: string; variant: 'warning' | 'brand' | 'success' | 'neutral' | 'danger' }
> = {
  queued: { label: 'Queued', variant: 'warning' },
  preparing: { label: 'Preparing', variant: 'brand' },
  ready: { label: 'Ready', variant: 'success' },
  served: { label: 'Served', variant: 'neutral' },
  cancelled: { label: 'Cancelled', variant: 'danger' },
};

export function FnbWorkspaceClient({
  propertyId,
  role,
  property,
  menu,
  tables,
  orders,
}: FnbWorkspaceClientProps) {
  const businessDate = property?.businessDate ?? '2026-12-08';
  const canEditMenu = role === 'owner' || role === 'admin' || role === 'fnb';

  const [activeTab, setActiveTab] = useState<FnbTab>('pos');
  const [categoryFilter, setCategoryFilter] = useState<'all' | FnbMenuCategory>('all');
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [channel, setChannel] = useState<FnbOrderChannel>('cafe_dine_in');
  const [settlementMode, setSettlementMode] = useState<FnbSettlementMode>('paymongo');
  const [methodHint, setMethodHint] = useState<PaymentMethodHint>('qrph');
  const [selectedBookingId, setSelectedBookingId] = useState<string>('');
  const [guestName, setGuestName] = useState<string>('');
  const [orderNotes, setOrderNotes] = useState<string>('');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [lastCheckoutUrl, setLastCheckoutUrl] = useState<string | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<TransactionReceiptDto | null>(null);

  const [roomCharges, setRoomCharges] =
    useState<ListCheckedInRoomChargesResponse | null>(null);
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [redeemingBookingId, setRedeemingBookingId] = useState<string | null>(null);
  const [advancingOrderId, setAdvancingOrderId] = useState<string | null>(null);
  const [togglingMenuId, setTogglingMenuId] = useState<string | null>(null);

  const [analytics, setAnalytics] = useState<GetFnbAnalyticsResponse | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  const loadCheckedInTargets = useCallback(async () => {
    setLoadingTargets(true);
    try {
      const res = await hmsCallables.listCheckedInRoomCharges({
        propertyId,
        dateKey: businessDate,
      });
      setRoomCharges(res);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoadingTargets(false);
    }
  }, [businessDate, propertyId]);

  const loadAnalytics = useCallback(async () => {
    setLoadingAnalytics(true);
    try {
      const res = await hmsCallables.getFnbAnalytics({
        propertyId,
        startDate: businessDate,
        endDate: businessDate,
        operatingHoursPerDay: 14,
      });
      setAnalytics(res);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoadingAnalytics(false);
    }
  }, [businessDate, propertyId]);

  useEffect(() => {
    void loadCheckedInTargets();
  }, [loadCheckedInTargets]);

  useEffect(() => {
    if (activeTab === 'menu-yield' && !analytics && !loadingAnalytics) {
      void loadAnalytics();
    }
  }, [activeTab, analytics, loadAnalytics, loadingAnalytics]);

  const menuById = useMemo(() => {
    const map = new Map<string, FnbMenuItemDoc>();
    for (const item of menu) map.set(item.id, item);
    return map;
  }, [menu]);

  const filteredMenu = useMemo(() => {
    if (categoryFilter === 'all') return menu;
    return menu.filter((m) => m.category === categoryFilter);
  }, [categoryFilter, menu]);

  const cartLines = useMemo(() => {
    const lines: Array<{ item: FnbMenuItemDoc; quantity: number; lineTotalCentavos: number }> = [];
    for (const [id, qty] of Object.entries(cart)) {
      if (qty <= 0) continue;
      const item = menuById.get(id);
      if (!item) continue;
      lines.push({ item, quantity: qty, lineTotalCentavos: item.priceCentavos * qty });
    }
    return lines;
  }, [cart, menuById]);

  const cartTotalCentavos = useMemo(
    () =>
      settlementMode === 'included_breakfast'
        ? 0
        : cartLines.reduce((sum, l) => sum + l.lineTotalCentavos, 0),
    [cartLines, settlementMode],
  );

  const adjustCart = (menuItemId: string, delta: number) => {
    setCart((prev) => {
      const nextQty = (prev[menuItemId] ?? 0) + delta;
      if (nextQty <= 0) {
        const copy = { ...prev };
        delete copy[menuItemId];
        return copy;
      }
      return { ...prev, [menuItemId]: Math.min(50, nextQty) };
    });
  };

  const handleSelectTargetBooking = (bookingId: string) => {
    setSelectedBookingId(bookingId);
    const match = roomCharges?.targets.find((t) => t.bookingId === bookingId);
    if (match && !guestName.trim()) {
      setGuestName(`${match.guestLastName} (Room ${match.roomNumber ?? 'Unassigned'})`);
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cartLines.length === 0) {
      toast.error('Add at least one menu item to place an order.');
      return;
    }
    const effectiveGuest = guestName.trim() || 'Café Guest';
    if (
      (settlementMode === 'charge_to_room' || settlementMode === 'included_breakfast') &&
      !selectedBookingId
    ) {
      toast.error('Select a checked-in guest stay for room charges or breakfast entitlements.');
      return;
    }

    setSubmittingOrder(true);
    setLastCheckoutUrl(null);
    try {
      const res = await hmsCallables.createFnbOrder({
        propertyId,
        channel,
        tableId: channel === 'cafe_dine_in' ? selectedTableId : null,
        bookingId:
          settlementMode === 'charge_to_room' || settlementMode === 'included_breakfast'
            ? selectedBookingId
            : null,
        guestName: effectiveGuest,
        settlementMode,
        ...(settlementMode === 'paymongo' ? { methodHint } : {}),
        items: cartLines.map((l) => ({
          menuItemId: l.item.id,
          quantity: l.quantity,
        })),
        ...(orderNotes.trim() ? { notes: orderNotes.trim() } : {}),
        idempotencyKey: crypto.randomUUID(),
      });

      setCart({});
      setOrderNotes('');
      setLastCheckoutUrl(res.checkoutUrl);
      toast.success(`Order ${res.order.orderNumber} sent to Kitchen Display.`);
      if (res.order) {
        setActiveReceipt(
          buildFnbOrderReceipt({
            order: res.order,
            propertyHeader: property,
            methodHint: settlementMode === 'paymongo' ? methodHint : undefined,
            scope: 'staff',
          }),
        );
      }
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleAdvanceOrder = async (orderId: string, event: FnbOrderEvent) => {
    setAdvancingOrderId(orderId);
    try {
      const res = await hmsCallables.advanceFnbOrderStatus({
        propertyId,
        orderId,
        event,
      });
      toast.success(`Order updated (${res.status}).`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setAdvancingOrderId(null);
    }
  };

  const handleRedeemBreakfast = async (bookingId: string, paxToRedeem: number) => {
    setRedeemingBookingId(bookingId);
    try {
      const res = await hmsCallables.redeemBreakfastEntitlement({
        propertyId,
        bookingId,
        dateKey: businessDate,
        paxToRedeem,
        idempotencyKey: crypto.randomUUID(),
      });
      toast.success(
        `Checked off ${paxToRedeem} breakfast pax (${res.remainingPax} remaining).`,
      );
      await loadCheckedInTargets();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setRedeemingBookingId(null);
    }
  };

  const handleToggleMenu86 = async (item: FnbMenuItemDoc) => {
    setTogglingMenuId(item.id);
    try {
      await hmsCallables.upsertFnbMenuItem({
        propertyId,
        itemId: item.id,
        name: item.name,
        description: item.description,
        category: item.category,
        priceCentavos: item.priceCentavos,
        foodCostCentavos: item.foodCostCentavos,
        prepMinutes: item.prepMinutes,
        available: !item.available,
        roomServiceEligible: item.roomServiceEligible,
        allergens: item.allergens,
        sortOrder: item.sortOrder,
      });
      toast.success(
        item.available
          ? `${item.name} marked 86 (Sold Out).`
          : `${item.name} restored to menu.`,
      );
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setTogglingMenuId(null);
    }
  };

  const activeKdsOrders = useMemo(
    () => orders.filter((o) => o.status !== 'cancelled'),
    [orders],
  );
  const queuedOrders = activeKdsOrders.filter((o) => o.status === 'queued');
  const preparingOrders = activeKdsOrders.filter((o) => o.status === 'preparing');
  const readyOrders = activeKdsOrders.filter((o) => o.status === 'ready');
  const trayPickupOrders = activeKdsOrders.filter(
    (o) => o.status === 'served' && o.trayPickupRequested,
  );

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            Casa Mabini Café, Room Service &amp; Kitchen
          </h1>
          <p className="mt-0.5 text-sm text-ink-muted">
            Table POS, atomic Charge-to-Room folio transfers, PayMongo QR Ph checkout, KDS queue, Breakfast Roster, and deterministic RevPASH yield.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="warning" className="tabular-nums">
            {queuedOrders.length} Queued
          </Badge>
          <Badge variant="brand" className="tabular-nums">
            {preparingOrders.length} Preparing
          </Badge>
          <Badge variant="success" className="tabular-nums">
            {readyOrders.length} Ready
          </Badge>
          {trayPickupOrders.length > 0 ? (
            <Badge variant="danger" className="tabular-nums">
              {trayPickupOrders.length} Tray Pickup
            </Badge>
          ) : null}
        </div>
      </header>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as FnbTab)}>
        <TabsList>
          <TabsTrigger value="pos">
            <UtensilsCrossed className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Café POS &amp; Tables
          </TabsTrigger>
          <TabsTrigger value="kds">
            <ChefHat className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Kitchen Display ({queuedOrders.length + preparingOrders.length + readyOrders.length})
          </TabsTrigger>
          <TabsTrigger value="breakfast">
            <Coffee className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Breakfast Roster
          </TabsTrigger>
          <TabsTrigger value="menu-yield">
            <BarChart3 className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Menu &amp; Yield
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: CAFÉ POS & SVG TABLE MAP */}
        <TabsContent value="pos" className="space-y-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              {/* SVG Courtyard & Café Table Map */}
              <section
                aria-label="Café and Courtyard Table Map"
                className="rounded-xl border border-border-card bg-surface p-4"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-ink">
                      Courtyard &amp; Café Seating Map
                    </h2>
                    <p className="text-xs text-ink-muted">
                      Select a table for dine-in orders ({tables.reduce((s, t) => s + t.seats, 0)} total seats).
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <Badge variant="success">Available</Badge>
                    <Badge variant="brand">Occupied</Badge>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {tables.map((tbl) => {
                    const isSelected = selectedTableId === tbl.id;
                    const isOccupied = tbl.status === 'occupied';
                    return (
                      <button
                        key={tbl.id}
                        type="button"
                        onClick={() => {
                          setSelectedTableId(isSelected ? null : tbl.id);
                          setChannel('cafe_dine_in');
                        }}
                        className={cn(
                          'flex flex-col items-start rounded-lg border p-3 text-left shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.06)] transition-[background-color,border-color,box-shadow,transform] active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
                          isSelected
                            ? 'border-brand-hover bg-brand text-white'
                            : isOccupied
                              ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1E3A8A] dark:border-[#60A5FA] dark:bg-[#172554] dark:text-[#DBEAFE]'
                              : 'border-border-strong bg-surface-subtle text-ink hover:border-brand-ink hover:bg-surface-hover',
                        )}
                      >
                        <div className="flex w-full items-center justify-between">
                          <span className="text-sm font-semibold tabular-nums">
                            {tbl.tableNumber}
                          </span>
                          <span className="text-[11px] opacity-85 tabular-nums">
                            {tbl.seats} seats
                          </span>
                        </div>
                        <span className="mt-1 truncate text-xs opacity-90">{tbl.label}</span>
                        <span className="mt-1 text-[11px] font-medium uppercase tracking-wide opacity-80">
                          {tbl.status}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Menu Catalog */}
              <section
                aria-label="F&B Menu Items"
                className="rounded-xl border border-border-card bg-surface p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-ink">Heritage Menu</h2>
                  <div className="flex flex-wrap gap-1.5">
                    {(['all', 'breakfast', 'all_day_dining', 'coffee_bar', 'in_room_dining'] as const).map(
                      (cat) => (
                        <Button
                          key={cat}
                          type="button"
                          size="sm"
                          variant={categoryFilter === cat ? 'primary' : 'secondary'}
                          onClick={() => setCategoryFilter(cat)}
                        >
                          {cat === 'all' ? 'All' : CATEGORY_LABELS[cat]}
                        </Button>
                      ),
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {filteredMenu.map((item) => {
                    const qty = cart[item.id] ?? 0;
                    return (
                      <div
                        key={item.id}
                        className={cn(
                          'flex flex-col justify-between rounded-lg border p-3',
                          item.available
                            ? 'border-border-card bg-surface-subtle/60'
                            : 'border-border-divider bg-surface-subtle opacity-60',
                        )}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-semibold text-ink">{item.name}</p>
                            <span className="shrink-0 text-sm font-semibold text-brand-ink tabular-nums">
                              {formatPhpFromCentavos(item.priceCentavos)}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-ink-muted line-clamp-2">
                            {item.description}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-1">
                            <Badge variant="neutral" className="tabular-nums">
                              {item.prepMinutes}m
                            </Badge>
                            {!item.available ? (
                              <Badge variant="danger">86 Sold Out</Badge>
                            ) : null}
                            {item.allergens.map((a) => (
                              <Badge key={a} variant="neutral">
                                {a.replace('_', ' ')}
                              </Badge>
                            ))}
                          </div>
                        </div>

                        <div className="mt-3 flex items-center justify-end gap-2">
                          {qty > 0 ? (
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                aria-label={`Remove one ${item.name}`}
                                onClick={() => adjustCart(item.id, -1)}
                              >
                                <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                              </Button>
                              <span className="min-w-6 text-center text-sm font-semibold tabular-nums">
                                {qty}
                              </span>
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                aria-label={`Add ${item.name}`}
                                disabled={!item.available}
                                onClick={() => adjustCart(item.id, 1)}
                              >
                                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                              </Button>
                            </div>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={!item.available}
                              aria-label={`Add ${item.name}`}
                              onClick={() => adjustCart(item.id, 1)}
                            >
                              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                              Add
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>

            {/* Order Composer & Settlement Card */}
            <form
              onSubmit={(e) => void handlePlaceOrder(e)}
              className="rounded-xl border border-border-card bg-surface p-4 space-y-4 lg:col-span-5 self-start"
            >
              <div className="flex items-center justify-between border-b border-border-divider pb-3">
                <h2 className="text-base font-semibold text-ink">Current Order Ticket</h2>
                <Badge variant="brand" className="tabular-nums">
                  {cartLines.reduce((s, l) => s + l.quantity, 0)} items
                </Badge>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="fnb-channel">Service Channel</Label>
                  <Select
                    id="fnb-channel"
                    value={channel}
                    onChange={(e) => setChannel(e.target.value as FnbOrderChannel)}
                    wrapperClassName="mt-1"
                  >
                    <option value="cafe_dine_in">Café Dine-In</option>
                    <option value="cafe_takeout">Café Takeout</option>
                    <option value="room_service">In-Room Dining</option>
                    <option value="breakfast_entitlement">Breakfast Entitlement</option>
                  </Select>
                </div>

                <div>
                  <Label htmlFor="fnb-settlement">Settlement Rail</Label>
                  <Select
                    id="fnb-settlement"
                    value={settlementMode}
                    onChange={(e) => setSettlementMode(e.target.value as FnbSettlementMode)}
                    wrapperClassName="mt-1"
                  >
                    <option value="paymongo">PayMongo Checkout / QR Ph</option>
                    <option value="charge_to_room">Charge to Room Folio</option>
                    <option value="included_breakfast">Included Breakfast (₱0)</option>
                  </Select>
                </div>
              </div>

              {settlementMode === 'paymongo' ? (
                <div>
                  <Label htmlFor="fnb-method-hint">PayMongo Method Hint</Label>
                  <Select
                    id="fnb-method-hint"
                    value={methodHint}
                    onChange={(e) => setMethodHint(e.target.value as PaymentMethodHint)}
                    wrapperClassName="mt-1"
                  >
                    {PAYMENT_METHOD_HINTS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </Select>
                </div>
              ) : (
                <div>
                  <Label htmlFor="fnb-room-target">Checked-In Guest Room</Label>
                  <Select
                    id="fnb-room-target"
                    value={selectedBookingId}
                    onChange={(e) => handleSelectTargetBooking(e.target.value)}
                    wrapperClassName="mt-1"
                  >
                    <option value="">Select checked-in room...</option>
                    {(roomCharges?.targets ?? []).map((t) => (
                      <option key={t.bookingId} value={t.bookingId}>
                        Room {t.roomNumber ?? '—'} · {t.guestLastName} ({t.confirmationCode})
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              <div>
                <Label htmlFor="fnb-guest-name">Guest / Diner Name</Label>
                <Input
                  id="fnb-guest-name"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="e.g. Mateo Mendoza or Walk-In Diner"
                  className="mt-1"
                  required
                />
              </div>

              <div>
                <Label htmlFor="fnb-notes">Kitchen Notes (optional)</Label>
                <Input
                  id="fnb-notes"
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  placeholder="No peanuts, less ice, extra calamansi"
                  className="mt-1"
                />
              </div>

              <div className="space-y-2 rounded-lg border border-border-divider bg-surface-subtle p-3">
                {cartLines.length === 0 ? (
                  <p className="text-xs text-ink-muted">
                    Tap any menu item on the left to add it to this order.
                  </p>
                ) : (
                  cartLines.map((line) => (
                    <div
                      key={line.item.id}
                      className="flex items-center justify-between text-xs"
                    >
                      <span className="font-medium text-ink">
                        {line.quantity} × {line.item.name}
                      </span>
                      <span className="font-semibold text-ink tabular-nums">
                        {formatPhpFromCentavos(line.lineTotalCentavos)}
                      </span>
                    </div>
                  ))
                )}
                <div className="flex items-center justify-between border-t border-border-divider pt-2 text-sm font-semibold text-ink">
                  <span>Total (Flat PHP)</span>
                  <span className="text-brand-ink tabular-nums">
                    {formatPhpFromCentavos(cartTotalCentavos)}
                  </span>
                </div>
              </div>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                disabled={submittingOrder || cartLines.length === 0}
              >
                {submittingOrder
                  ? 'Sending to Kitchen...'
                  : `Place Order (${formatPhpFromCentavos(cartTotalCentavos)})`}
              </Button>

              {lastCheckoutUrl ? (
                <div className="rounded-lg border border-brand-ink/40 bg-surface-subtle p-3 text-xs space-y-1.5">
                  <p className="font-semibold text-ink">PayMongo Checkout Link Ready</p>
                  <Link
                    href={lastCheckoutUrl}
                    className="inline-flex font-semibold text-brand-ink underline"
                  >
                    Open PayMongo Payment / Sandbox Simulator →
                  </Link>
                </div>
              ) : null}
            </form>
          </div>
        </TabsContent>

        {/* TAB 2: KITCHEN DISPLAY SYSTEM (KDS) */}
        <TabsContent value="kds" className="space-y-5">
          {trayPickupOrders.length > 0 ? (
            <section
              aria-label="Room Service Tray Pickup Queue"
              className="rounded-xl border border-[#D97706] bg-[#FFFBEB] p-4 dark:border-[#FBBF24] dark:bg-[#78350F]"
            >
              <h2 className="text-sm font-semibold text-[#92400E] dark:text-[#FDE68A]">
                Corridor Tray Pickup Requests ({trayPickupOrders.length})
              </h2>
              <div className="mt-2.5 flex flex-wrap gap-2.5">
                {trayPickupOrders.map((order) => (
                  <div
                    key={order.id}
                    className="flex items-center gap-3 rounded-lg border border-border-card bg-surface px-3 py-2 text-xs"
                  >
                    <span className="font-semibold text-ink tabular-nums">
                      {order.orderNumber} · Room {order.roomNumber ?? '—'}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      disabled={advancingOrderId === order.id}
                      onClick={() => void handleAdvanceOrder(order.id, 'mark_tray_collected')}
                    >
                      Mark Tray Collected
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {(
              [
                { title: 'Queued', list: queuedOrders, nextEvent: 'start_prep' as const, nextLabel: 'Start Prep' },
                { title: 'Preparing', list: preparingOrders, nextEvent: 'mark_ready' as const, nextLabel: 'Mark Ready' },
                { title: 'Ready for Delivery / Service', list: readyOrders, nextEvent: 'mark_served' as const, nextLabel: 'Mark Served' },
              ] as const
            ).map((col) => (
              <section
                key={col.title}
                className="rounded-xl border border-border-card bg-surface p-4 space-y-3"
              >
                <div className="flex items-center justify-between border-b border-border-divider pb-2">
                  <h2 className="text-sm font-semibold text-ink">{col.title}</h2>
                  <Badge variant="neutral" className="tabular-nums">
                    {col.list.length}
                  </Badge>
                </div>

                {col.list.length === 0 ? (
                  <p className="py-6 text-center text-xs text-ink-muted">No tickets.</p>
                ) : (
                  col.list.map((order) => (
                    <article
                      key={order.id}
                      className="rounded-lg border border-border-card bg-surface-subtle p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-ink tabular-nums">
                          {order.orderNumber}
                        </span>
                        <Badge variant={STATUS_BADGE[order.status].variant}>
                          {order.channel.replace('_', ' ')}
                        </Badge>
                      </div>
                      <p className="text-xs font-medium text-ink-muted">
                        {order.guestName}
                        {order.roomNumber ? ` · Room ${order.roomNumber}` : ''}
                        {order.tableId ? ` · Table ${tables.find((t) => t.id === order.tableId)?.tableNumber ?? order.tableId}` : ''}
                      </p>
                      <ul className="space-y-1 text-xs text-ink">
                        {order.items.map((line, i) => (
                          <li key={`${order.id}-${i}`} className="flex justify-between">
                            <span>
                              {line.quantity} × {line.name}
                            </span>
                            <span className="tabular-nums text-ink-muted">
                              {formatPhpFromCentavos(line.lineTotalCentavos)}
                            </span>
                          </li>
                        ))}
                      </ul>
                      {order.notes ? (
                        <p className="text-[11px] italic text-ink-muted">Note: {order.notes}</p>
                      ) : null}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-divider pt-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setActiveReceipt(
                              buildFnbOrderReceipt({
                                order,
                                propertyHeader: property,
                                scope: 'staff',
                              }),
                            )
                          }
                        >
                          <Printer className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                          Receipt
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="primary"
                          disabled={advancingOrderId === order.id}
                          onClick={() => void handleAdvanceOrder(order.id, col.nextEvent)}
                        >
                          {col.nextLabel}
                        </Button>
                      </div>
                    </article>
                  ))
                )}
              </section>
            ))}
          </div>
        </TabsContent>

        {/* TAB 3: BREAKFAST ENTITLEMENT ROSTER */}
        <TabsContent value="breakfast" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-card bg-surface p-4">
            <div>
              <h2 className="text-base font-semibold text-ink">
                Daily Breakfast Headcount &amp; Voucher Roster ({businessDate})
              </h2>
              <p className="text-xs text-ink-muted">
                Tracks included Bed &amp; Breakfast entitlements to prevent double-billing and reduce buffet waste.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <Badge variant="brand" className="tabular-nums">
                {roomCharges?.totalRedeemedBreakfastPax ?? 0} /{' '}
                {roomCharges?.totalEntitledBreakfastPax ?? 0} Pax Served
              </Badge>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={loadingTargets}
                onClick={() => void loadCheckedInTargets()}
              >
                <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Refresh
              </Button>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-border-card bg-surface">
            <table className="min-w-full divide-y divide-border-divider text-left text-sm">
              <thead className="bg-surface-subtle text-xs font-semibold uppercase tracking-wide text-ink-muted">
                <tr>
                  <th className="px-4 py-3">Room</th>
                  <th className="px-4 py-3">Guest / Code</th>
                  <th className="px-4 py-3">Entitled</th>
                  <th className="px-4 py-3">Redeemed</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-divider">
                {(roomCharges?.targets ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-ink-muted">
                      No checked-in guests for {businessDate}.
                    </td>
                  </tr>
                ) : (
                  (roomCharges?.targets ?? []).map((t) => {
                    const remaining = Math.max(
                      0,
                      t.entitledBreakfastPax - t.redeemedBreakfastPax,
                    );
                    return (
                      <tr key={t.bookingId}>
                        <td className="px-4 py-3 font-semibold text-ink tabular-nums">
                          Room {t.roomNumber ?? '—'}
                        </td>
                        <td className="px-4 py-3 text-ink">
                          {t.guestLastName}{' '}
                          <span className="text-xs text-ink-muted tabular-nums">
                            ({t.confirmationCode})
                          </span>
                        </td>
                        <td className="px-4 py-3 tabular-nums">{t.entitledBreakfastPax} pax</td>
                        <td className="px-4 py-3 tabular-nums">
                          <Badge variant={remaining === 0 ? 'success' : 'warning'}>
                            {t.redeemedBreakfastPax} / {t.entitledBreakfastPax}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {remaining > 0 ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="primary"
                              disabled={redeemingBookingId === t.bookingId}
                              onClick={() => void handleRedeemBreakfast(t.bookingId, 1)}
                            >
                              <CheckCircle2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                              Check Off 1 Pax
                            </Button>
                          ) : (
                            <span className="text-xs font-medium text-ink-muted">
                              Completed
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </TabsContent>

        {/* TAB 4: MENU 86 CONTROL & DETERMINISTIC REVPASH / MENU ENGINEERING */}
        <TabsContent value="menu-yield" className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-card bg-surface p-4">
            <div>
              <h2 className="text-base font-semibold text-ink">
                Deterministic F&amp;B Yield: RevPASH &amp; Kasavana-Smith Menu Engineering
              </h2>
              <p className="text-xs text-ink-muted">
                Exact integer centavo contribution margins and 70% popularity rule over {businessDate}.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={loadingAnalytics}
              onClick={() => void loadAnalytics()}
            >
              <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              {loadingAnalytics ? 'Computing...' : 'Recompute Yield'}
            </Button>
          </div>

          {analytics ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-border-card bg-surface p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  RevPASH
                </p>
                <p className="mt-1 text-2xl font-semibold text-brand-ink tabular-nums">
                  {formatPhpFromCentavos(analytics.revPashCentavos)}
                </p>
                <p className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
                  {analytics.availableSeatHours} seat-hours ({analytics.totalSeats} seats)
                </p>
              </div>
              <div className="rounded-xl border border-border-card bg-surface p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  F&amp;B Revenue
                </p>
                <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                  {formatPhpFromCentavos(analytics.fnbRevenueCentavos)}
                </p>
                <p className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
                  {analytics.orderCount} orders · {analytics.coversServed} covers
                </p>
              </div>
              <div className="rounded-xl border border-border-card bg-surface p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  Average Check
                </p>
                <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                  {formatPhpFromCentavos(analytics.averageCheckCentavos)}
                </p>
              </div>
              <div className="rounded-xl border border-border-card bg-surface p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  Avg Item Margin
                </p>
                <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                  {formatPhpFromCentavos(analytics.averageContributionMarginCentavos)}
                </p>
              </div>
            </div>
          ) : null}

          <div className="overflow-hidden rounded-xl border border-border-card bg-surface">
            <table className="min-w-full divide-y divide-border-divider text-left text-sm">
              <thead className="bg-surface-subtle text-xs font-semibold uppercase tracking-wide text-ink-muted">
                <tr>
                  <th className="px-4 py-3">Menu Item</th>
                  <th className="px-4 py-3">Price / Cost</th>
                  <th className="px-4 py-3">Sold</th>
                  <th className="px-4 py-3">Quadrant</th>
                  <th className="px-4 py-3 text-right">Stock (86)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-divider">
                {menu.map((item) => {
                  const eng = analytics?.menuEngineering.find((m) => m.id === item.id);
                  const q = eng ? QUADRANT_BADGE[eng.quadrant] : null;
                  return (
                    <tr key={item.id}>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-ink">{item.name}</p>
                        <p className="text-xs text-ink-muted">
                          {CATEGORY_LABELS[item.category]}
                        </p>
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        <span className="font-semibold text-ink">
                          {formatPhpFromCentavos(item.priceCentavos)}
                        </span>
                        <span className="ml-1.5 text-xs text-ink-muted">
                          (cost {formatPhpFromCentavos(item.foodCostCentavos)})
                        </span>
                      </td>
                      <td className="px-4 py-3 tabular-nums">{eng?.unitsSold ?? 0}</td>
                      <td className="px-4 py-3">
                        {q ? <Badge variant={q.variant}>{q.label}</Badge> : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canEditMenu ? (
                          <Button
                            type="button"
                            size="sm"
                            variant={item.available ? 'secondary' : 'primary'}
                            disabled={togglingMenuId === item.id}
                            onClick={() => void handleToggleMenu86(item)}
                          >
                            {item.available ? 'Mark 86 (Sold Out)' : 'Restore Item'}
                          </Button>
                        ) : (
                          <Badge variant={item.available ? 'success' : 'danger'}>
                            {item.available ? 'Available' : '86 Sold Out'}
                          </Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </TabsContent>
      </Tabs>

      <ReceiptModal
        open={activeReceipt !== null}
        onOpenChange={(open) => {
          if (!open) setActiveReceipt(null);
        }}
        receipt={activeReceipt}
      />
    </div>
  );
}
