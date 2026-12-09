'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from '@tanstack/react-table';
import {
  addDays,
  formatPhpFromCentavos,
  type CategoryRevenueAnalyticsRow,
  type EvaluateRevenueControlsResponse,
  type GetRevenueAnalyticsResponse,
  type RateCalendarDoc,
  type RatePlanDoc,
  type RevenueFareClassInput,
  type RoomCategoryDoc,
  type StaffRole,
} from '@hms/domain';
import {
  ArrowUpDown,
  BarChart3,
  CalendarClock,
  Calculator,
  Lock,
  Plus,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { LivePropertyData } from '@/hooks/usePropertyLive';
import { hmsCallables } from '@/lib/callables';
import { getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { RevenueRestrictionsAndUsaliPanel } from './RevenueRestrictionsAndUsaliPanel';

export interface RevenueAdminClientProps {
  propertyId: string;
  role: StaffRole | null;
  liveData: LivePropertyData;
}

type RevenueTab = 'rates' | 'or-controls' | 'analytics' | 'restrictions-usali';
type RateOverrideMode = 'fixed' | 'multiplier';

const analyticsColumnHelper = createColumnHelper<CategoryRevenueAnalyticsRow>();

function formatSignedPhp(centavos: number): string {
  if (!Number.isSafeInteger(centavos)) return '₱0.00';
  if (centavos < 0) {
    return `-${formatPhpFromCentavos(Math.abs(centavos))}`;
  }
  return formatPhpFromCentavos(centavos);
}

function formatBpsPercent(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

function parseWholePhpToCentavos(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const whole = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(whole) || whole < 0) return null;
  const centavos = whole * 100;
  return Number.isSafeInteger(centavos) ? centavos : null;
}

function parseThresholdsInput(raw: string): number[] | null {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const parts = trimmed
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const parsed: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const val = Number.parseInt(part, 10);
    if (!Number.isSafeInteger(val) || val < 0) return null;
    parsed.push(val);
  }
  return parsed;
}

function buildDefaultFareClasses(
  category: RoomCategoryDoc | undefined,
): RevenueFareClassInput[] {
  const base = category?.baseRateCentavos ?? 300000;
  const saver = Math.max(10000, Math.floor((base * 85) / 100));
  return [
    {
      id: 'bar_flex',
      name: 'Flexible BAR',
      fareCentavos: base,
      meanDemand: 4,
      sdDemand: 1.5,
    },
    {
      id: 'early_saver',
      name: 'Early Bird Saver',
      fareCentavos: saver,
      meanDemand: 6,
      sdDemand: 2,
    },
  ];
}

function sortFareClassesDeterministic(
  classes: readonly RevenueFareClassInput[],
): RevenueFareClassInput[] {
  return [...classes].sort((a, b) => {
    if (b.fareCentavos !== a.fareCentavos) return b.fareCentavos - a.fareCentavos;
    return a.id.localeCompare(b.id);
  });
}

export function RevenueAdminClient({
  propertyId,
  role,
  liveData,
}: RevenueAdminClientProps) {
  const canMutate = role === 'owner' || role === 'admin';
  const businessDate = liveData.property?.businessDate ?? '2026-12-08';

  const categoryNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of liveData.categories) {
      map.set(cat.id, cat.name);
    }
    return map;
  }, [liveData.categories]);

  const categoryById = useMemo(() => {
    const map = new Map<string, RoomCategoryDoc>();
    for (const cat of liveData.categories) {
      map.set(cat.id, cat);
    }
    return map;
  }, [liveData.categories]);

  const [activeTab, setActiveTab] = useState<RevenueTab>('rates');

  // --- Tab 1: Seasonal Rate Calendar Rule Form State ---
  const [rcCategoryId, setRcCategoryId] = useState<string>(
    liveData.categories[0]?.id ?? '',
  );
  const [rcName, setRcName] = useState<string>('');
  const [rcStartDate, setRcStartDate] = useState<string>(businessDate);
  const [rcEndDate, setRcEndDate] = useState<string>(addDays(businessDate, 2));
  const [rcOverrideMode, setRcOverrideMode] = useState<RateOverrideMode>('fixed');
  const [rcFixedPhp, setRcFixedPhp] = useState<string>('3500');
  const [rcMultiplierBps, setRcMultiplierBps] = useState<string>('12000');
  const [rcPriority, setRcPriority] = useState<string>('10');
  const [savingRule, setSavingRule] = useState<boolean>(false);
  const [deletingRuleId, setDeletingRuleId] = useState<string | null>(null);

  // --- Tab 1: Rate Plan Form State ---
  const [rpCategoryId, setRpCategoryId] = useState<string>(
    liveData.categories[0]?.id ?? '',
  );
  const [rpName, setRpName] = useState<string>('');
  const [rpCode, setRpCode] = useState<string>('');
  const [rpRefundable, setRpRefundable] = useState<boolean>(true);
  const [rpFreeCancelHours, setRpFreeCancelHours] = useState<string>('24');
  const [rpMinAdvanceDays, setRpMinAdvanceDays] = useState<string>('0');
  const [rpMinLos, setRpMinLos] = useState<string>('1');
  const [rpAdjustmentBps, setRpAdjustmentBps] = useState<string>('10000');
  const [savingPlan, setSavingPlan] = useState<boolean>(false);
  const [deletingPlanId, setDeletingPlanId] = useState<string | null>(null);

  // --- Tab 2: Deterministic OR Controls State ---
  const initialOrCategory = liveData.categories[0];
  const [orCategoryId, setOrCategoryId] = useState<string>(
    initialOrCategory?.id ?? '',
  );
  const [orCapacity, setOrCapacity] = useState<string>(
    String(initialOrCategory?.physicalRoomCount ?? 6),
  );
  const [orClasses, setOrClasses] = useState<RevenueFareClassInput[]>(() =>
    buildDefaultFareClasses(initialOrCategory),
  );
  const [orThresholdsInput, setOrThresholdsInput] = useState<string>(() => {
    const rate = initialOrCategory?.baseRateCentavos ?? 300000;
    return `${rate}, ${rate}`;
  });
  const [orStayTotalCentavos, setOrStayTotalCentavos] = useState<string>(() => {
    const rate = initialOrCategory?.baseRateCentavos ?? 300000;
    return String(rate * 2);
  });
  const [orMinLos, setOrMinLos] = useState<string>('1');
  const [orOptInOverbooking, setOrOptInOverbooking] = useState<boolean>(false);
  const [orShowProbability, setOrShowProbability] = useState<string>('0.9');
  const [orMaxDeniedRisk, setOrMaxDeniedRisk] = useState<string>('0.05');
  const [orWalkCostCentavos, setOrWalkCostCentavos] = useState<string>('400000');
  const [orUnsoldCostCentavos, setOrUnsoldCostCentavos] = useState<string>('250000');
  const [orUpgradeCapacity, setOrUpgradeCapacity] = useState<string>('0');
  const [evaluatingOr, setEvaluatingOr] = useState<boolean>(false);
  const [orResult, setOrResult] = useState<EvaluateRevenueControlsResponse | null>(
    null,
  );
  const [orLastEvaluatedClasses, setOrLastEvaluatedClasses] = useState<
    RevenueFareClassInput[]
  >([]);

  // --- Tab 3: Revenue Analytics State ---
  const [analyticsStartDate, setAnalyticsStartDate] = useState<string>(() =>
    addDays(businessDate, -6),
  );
  const [analyticsEndDate, setAnalyticsEndDate] = useState<string>(() =>
    addDays(businessDate, 7),
  );
  const [loadingAnalytics, setLoadingAnalytics] = useState<boolean>(false);
  const [analyticsData, setAnalyticsData] =
    useState<GetRevenueAnalyticsResponse | null>(null);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const [analyticsSorting, setAnalyticsSorting] = useState<SortingState>([]);
  const analyticsAutoFetchedRef = useRef<boolean>(false);

  // Sync category selections if categories arrive asynchronously after mount
  useEffect(() => {
    const firstCat = liveData.categories[0];
    if (!firstCat) return;
    if (!rcCategoryId) setRcCategoryId(firstCat.id);
    if (!rpCategoryId) setRpCategoryId(firstCat.id);
    if (!orCategoryId) {
      setOrCategoryId(firstCat.id);
      setOrCapacity(String(firstCat.physicalRoomCount));
      setOrClasses(buildDefaultFareClasses(firstCat));
      setOrThresholdsInput(
        `${firstCat.baseRateCentavos}, ${firstCat.baseRateCentavos}`,
      );
      setOrStayTotalCentavos(String(firstCat.baseRateCentavos * 2));
    }
  }, [liveData.categories, orCategoryId, rcCategoryId, rpCategoryId]);

  const sortedRateCalendars = useMemo<RateCalendarDoc[]>(
    () =>
      [...liveData.rateCalendars].sort((a, b) => {
        if (b.priority !== a.priority) return b.priority - a.priority;
        return a.startDate.localeCompare(b.startDate);
      }),
    [liveData.rateCalendars],
  );

  const sortedRatePlans = useMemo<RatePlanDoc[]>(
    () =>
      [...liveData.ratePlans].sort((a, b) => {
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return a.code.localeCompare(b.code);
      }),
    [liveData.ratePlans],
  );

  const handleOrCategoryChange = (nextCatId: string) => {
    setOrCategoryId(nextCatId);
    const cat = categoryById.get(nextCatId);
    if (cat) {
      setOrCapacity(String(cat.physicalRoomCount));
      setOrClasses(buildDefaultFareClasses(cat));
      setOrThresholdsInput(`${cat.baseRateCentavos}, ${cat.baseRateCentavos}`);
      setOrStayTotalCentavos(String(cat.baseRateCentavos * 2));
    }
  };

  // --- Tab 1 Handlers ---
  const handleCreateRateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate) return;
    if (!rcCategoryId) {
      toast.error('Please select a room category.');
      return;
    }
    const trimmedName = rcName.trim();
    if (!trimmedName) {
      toast.error('Please enter a rule name.');
      return;
    }
    if (rcStartDate > rcEndDate) {
      toast.error('Start date must be on or before end date.');
      return;
    }
    const priority = Number.parseInt(rcPriority, 10);
    if (!Number.isSafeInteger(priority) || priority < 0 || priority > 1000) {
      toast.error('Priority must be an integer between 0 and 1000.');
      return;
    }

    let rateCentavos: number | undefined;
    let multiplierBps: number | undefined;
    if (rcOverrideMode === 'fixed') {
      const parsedCentavos = parseWholePhpToCentavos(rcFixedPhp);
      if (parsedCentavos === null || parsedCentavos <= 0) {
        toast.error('Fixed rate must be a positive whole PHP amount.');
        return;
      }
      rateCentavos = parsedCentavos;
    } else {
      const parsedBps = Number.parseInt(rcMultiplierBps, 10);
      if (!Number.isSafeInteger(parsedBps) || parsedBps < 1000 || parsedBps > 100000) {
        toast.error('Multiplier must be between 1000 and 100000 bps.');
        return;
      }
      multiplierBps = parsedBps;
    }

    setSavingRule(true);
    try {
      const res = await hmsCallables.upsertRateCalendarRule({
        propertyId,
        categoryId: rcCategoryId,
        name: trimmedName,
        startDate: rcStartDate,
        endDate: rcEndDate,
        ...(rateCentavos !== undefined ? { rateCentavos } : {}),
        ...(multiplierBps !== undefined ? { multiplierBps } : {}),
        priority,
        idempotencyKey: crypto.randomUUID(),
      });
      setRcName('');
      toast.success(
        `Saved rate rule "${trimmedName}" (${res.materializedDocs} availability night(s) updated).`,
      );
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingRule(false);
    }
  };

  const handleDeleteRateRule = async (rule: RateCalendarDoc) => {
    if (!canMutate) return;
    setDeletingRuleId(rule.id);
    try {
      await hmsCallables.deleteRateCalendarRule({
        propertyId,
        ruleId: rule.id,
        idempotencyKey: crypto.randomUUID(),
      });
      toast.success(`Deleted rate rule "${rule.name}".`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setDeletingRuleId(null);
    }
  };

  const handleCreateRatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate) return;
    if (!rpCategoryId) {
      toast.error('Please select a room category.');
      return;
    }
    const trimmedName = rpName.trim();
    const trimmedCode = rpCode.trim().toUpperCase();
    if (!trimmedName || !trimmedCode) {
      toast.error('Please enter both plan name and code.');
      return;
    }
    const freeCancelHoursBeforeCheckIn = Number.parseInt(rpFreeCancelHours, 10);
    const minAdvanceDays = Number.parseInt(rpMinAdvanceDays, 10);
    const minLengthOfStay = Number.parseInt(rpMinLos, 10);
    const rateAdjustmentBps = Number.parseInt(rpAdjustmentBps, 10);

    if (
      !Number.isSafeInteger(freeCancelHoursBeforeCheckIn) ||
      freeCancelHoursBeforeCheckIn < 0 ||
      freeCancelHoursBeforeCheckIn > 720
    ) {
      toast.error('Free cancellation hours must be between 0 and 720.');
      return;
    }
    if (!Number.isSafeInteger(minAdvanceDays) || minAdvanceDays < 0 || minAdvanceDays > 365) {
      toast.error('Minimum advance days must be between 0 and 365.');
      return;
    }
    if (!Number.isSafeInteger(minLengthOfStay) || minLengthOfStay < 1 || minLengthOfStay > 30) {
      toast.error('Minimum length of stay must be between 1 and 30.');
      return;
    }
    if (
      !Number.isSafeInteger(rateAdjustmentBps) ||
      rateAdjustmentBps < 1000 ||
      rateAdjustmentBps > 50000
    ) {
      toast.error('Rate adjustment must be between 1000 and 50000 bps.');
      return;
    }

    setSavingPlan(true);
    try {
      await hmsCallables.upsertRatePlan({
        propertyId,
        categoryId: rpCategoryId,
        name: trimmedName,
        code: trimmedCode,
        refundable: rpRefundable,
        freeCancelHoursBeforeCheckIn,
        minAdvanceDays,
        minLengthOfStay,
        rateAdjustmentBps,
        active: true,
        sortOrder: liveData.ratePlans.length + 1,
        idempotencyKey: crypto.randomUUID(),
      });
      setRpName('');
      setRpCode('');
      toast.success(`Saved rate plan "${trimmedName}" (${trimmedCode}).`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingPlan(false);
    }
  };

  const handleDeleteRatePlan = async (plan: RatePlanDoc) => {
    if (!canMutate) return;
    setDeletingPlanId(plan.id);
    try {
      await hmsCallables.deleteRatePlan({
        propertyId,
        planId: plan.id,
        idempotencyKey: crypto.randomUUID(),
      });
      toast.success(`Deleted rate plan "${plan.name}".`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setDeletingPlanId(null);
    }
  };

  // --- Tab 2 Handlers ---
  const updateFareClass = (
    index: number,
    patch: Partial<RevenueFareClassInput>,
  ) => {
    setOrClasses((prev) =>
      prev.map((fc, idx) => (idx === index ? { ...fc, ...patch } : fc)),
    );
  };

  const fareClassSeqRef = useRef(3);

  const addFareClass = () => {
    const seq = ++fareClassSeqRef.current;
    const base = categoryById.get(orCategoryId)?.baseRateCentavos ?? 300000;
    setOrClasses((prev) => [
      ...prev,
      {
        id: `tier_${seq}`,
        name: `Fare Class ${seq}`,
        fareCentavos: Math.max(50000, Math.floor((base * 75) / 100)),
        meanDemand: 3,
        sdDemand: 1,
      },
    ]);
  };

  const removeFareClass = (index: number) => {
    if (orClasses.length <= 1) return;
    setOrClasses((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleEvaluateOr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orCategoryId) {
      toast.error('Please select a room category.');
      return;
    }
    const capacity = Number.parseInt(orCapacity, 10);
    if (!Number.isSafeInteger(capacity) || capacity < 0 || capacity > 1000) {
      toast.error('Capacity must be an integer between 0 and 1000.');
      return;
    }
    const thresholds = parseThresholdsInput(orThresholdsInput);
    if (thresholds === null) {
      toast.error('Nightly bid-price thresholds must be comma-separated non-negative integers in centavos.');
      return;
    }
    const stayTotalCentavos = Number.parseInt(orStayTotalCentavos, 10);
    const minLengthOfStay = Number.parseInt(orMinLos, 10);
    const showProbability = Number.parseFloat(orShowProbability);
    const maxDeniedRisk = Number.parseFloat(orMaxDeniedRisk);
    const walkCostCentavos = Number.parseInt(orWalkCostCentavos, 10);
    const unsoldCostCentavos = Number.parseInt(orUnsoldCostCentavos, 10);
    const upgradeCapacity = Number.parseInt(orUpgradeCapacity, 10);

    if (
      !Number.isFinite(showProbability) ||
      showProbability < 0 ||
      showProbability > 1
    ) {
      toast.error('Show probability must be between 0 and 1.');
      return;
    }
    if (!Number.isFinite(maxDeniedRisk) || maxDeniedRisk < 0 || maxDeniedRisk > 1) {
      toast.error('Max denied-boarding risk must be between 0 and 1.');
      return;
    }

    const sanitizedClasses = orClasses.map((fc, idx) => ({
      id: fc.id.trim() || `class_${idx + 1}`,
      name: fc.name.trim() || `Class ${idx + 1}`,
      fareCentavos: Math.max(0, Math.round(fc.fareCentavos)),
      meanDemand: Math.max(0, fc.meanDemand),
      sdDemand: Math.max(0, fc.sdDemand),
    }));

    setEvaluatingOr(true);
    try {
      const response = await hmsCallables.evaluateRevenueControls({
        propertyId,
        categoryId: orCategoryId,
        capacity,
        classes: sanitizedClasses,
        ...(thresholds.length > 0
          ? {
              nightlyThresholdsCentavos: thresholds,
              ...(Number.isSafeInteger(stayTotalCentavos) && stayTotalCentavos >= 0
                ? { stayTotalCentavos }
                : {}),
              ...(Number.isSafeInteger(minLengthOfStay) && minLengthOfStay >= 1
                ? { minLengthOfStay }
                : {}),
            }
          : {}),
        optInOverbooking: orOptInOverbooking,
        showProbability,
        maxDeniedRisk,
        ...(Number.isSafeInteger(walkCostCentavos) && walkCostCentavos >= 0
          ? { walkCostCentavos }
          : {}),
        ...(Number.isSafeInteger(unsoldCostCentavos) && unsoldCostCentavos >= 0
          ? { unsoldCostCentavos }
          : {}),
        ...(Number.isSafeInteger(upgradeCapacity) && upgradeCapacity >= 0
          ? { upgradeCapacity }
          : {}),
      });
      setOrResult(response);
      setOrLastEvaluatedClasses(sortFareClassesDeterministic(sanitizedClasses));
      toast.success('Deterministic OR controls evaluated.');
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setEvaluatingOr(false);
    }
  };

  // --- Tab 3: Analytics Loader & Table ---
  const loadAnalytics = useCallback(
    async (startDate: string, endDate: string) => {
      if (startDate > endDate) {
        toast.error('Start date must be on or before end date.');
        return;
      }
      setLoadingAnalytics(true);
      setAnalyticsError(null);
      try {
        const res = await hmsCallables.getRevenueAnalytics({
          propertyId,
          startDate,
          endDate,
        });
        setAnalyticsData(res);
      } catch (err) {
        const msg = getErrorMessage(err);
        setAnalyticsError(msg);
        toast.error(msg);
      } finally {
        setLoadingAnalytics(false);
      }
    },
    [propertyId],
  );

  useEffect(() => {
    if (
      activeTab === 'analytics' &&
      !analyticsAutoFetchedRef.current &&
      propertyId
    ) {
      analyticsAutoFetchedRef.current = true;
      void loadAnalytics(analyticsStartDate, analyticsEndDate);
    }
  }, [activeTab, analyticsEndDate, analyticsStartDate, loadAnalytics, propertyId]);

  const handleLoadAnalyticsSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void loadAnalytics(analyticsStartDate, analyticsEndDate);
  };

  const analyticsColumns = useMemo(
    () => [
      analyticsColumnHelper.accessor('categoryName', {
        header: 'Category',
        cell: (info) => (
          <span className="font-medium text-ink">{info.getValue()}</span>
        ),
      }),
      analyticsColumnHelper.accessor('physicalRoomNights', {
        header: 'Room Nights',
        cell: (info) => (
          <span className="tabular-nums text-ink-muted">{info.getValue()}</span>
        ),
      }),
      analyticsColumnHelper.accessor('soldNights', {
        header: 'Sold Nights',
        cell: (info) => (
          <span className="tabular-nums text-ink-muted">{info.getValue()}</span>
        ),
      }),
      analyticsColumnHelper.accessor('occupancyBps', {
        header: 'Occupancy',
        cell: (info) => (
          <span className="tabular-nums font-medium text-ink">
            {formatBpsPercent(info.getValue())}
          </span>
        ),
      }),
      analyticsColumnHelper.accessor('revenueCentavos', {
        header: 'Revenue',
        cell: (info) => (
          <span className="tabular-nums font-semibold text-ink">
            {formatPhpFromCentavos(info.getValue())}
          </span>
        ),
      }),
      analyticsColumnHelper.accessor('adrCentavos', {
        header: 'ADR',
        cell: (info) => (
          <span className="tabular-nums text-ink-muted">
            {formatPhpFromCentavos(info.getValue())}
          </span>
        ),
      }),
      analyticsColumnHelper.accessor('revparCentavos', {
        header: 'RevPAR',
        cell: (info) => (
          <span className="tabular-nums text-brand-ink font-semibold">
            {formatPhpFromCentavos(info.getValue())}
          </span>
        ),
      }),
    ],
    [],
  );

  const analyticsTable = useReactTable({
    data: analyticsData?.rows ?? [],
    columns: analyticsColumns,
    state: { sorting: analyticsSorting },
    onSortingChange: setAnalyticsSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">
            Revenue Management &amp; Deterministic OR Controls
          </h1>
          <p className="text-sm text-ink-muted">
            Configure flat PHP seasonal rate rules, rate plans, Belobaba EMSR-b protection levels, opt-in overbooking limits, and category KPIs.
          </p>
        </div>
        <Badge variant="brand">PHP · Deterministic OR</Badge>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(val) => setActiveTab(val as RevenueTab)}
      >
        <TabsList aria-label="Revenue management sections" className="flex-wrap">
          <TabsTrigger value="rates">Rates &amp; Plans</TabsTrigger>
          <TabsTrigger value="or-controls">OR Controls</TabsTrigger>
          <TabsTrigger value="analytics">Analytics</TabsTrigger>
          <TabsTrigger value="restrictions-usali">Restrictions &amp; USALI</TabsTrigger>
        </TabsList>

        {/* TAB 1: RATES & PLANS */}
        <TabsContent value="rates" className="space-y-6">
          {!canMutate && (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-lg border border-[#D97706] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E] dark:border-[#FBBF24] dark:bg-[#78350F] dark:text-[#FDE68A]"
            >
              <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Read-only view: Only Owner or Admin staff can create or delete seasonal rate calendar rules and rate plans.
              </span>
            </div>
          )}

          {/* Seasonal Rate Calendar Section */}
          <section
            aria-labelledby="rate-calendars-heading"
            className="space-y-4 rounded-lg border border-border-card bg-surface p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider pb-3">
              <div className="flex items-center gap-2">
                <CalendarClock
                  className="h-4 w-4 text-brand-ink"
                  aria-hidden="true"
                />
                <h2
                  id="rate-calendars-heading"
                  className="text-base font-semibold text-ink"
                >
                  Seasonal Rate Calendar Rules
                </h2>
              </div>
              <Badge variant="neutral" className="tabular-nums">
                {sortedRateCalendars.length} rule(s)
              </Badge>
            </div>

            {canMutate && (
              <form
                onSubmit={handleCreateRateRule}
                className="grid grid-cols-1 gap-3 rounded-lg border border-border-card bg-surface-subtle p-4 sm:grid-cols-2 lg:grid-cols-4"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="rc-category">Category</Label>
                  <Select
                    id="rc-category"
                    value={rcCategoryId}
                    onChange={(e) => setRcCategoryId(e.target.value)}
                  >
                    {liveData.categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rc-name">Rule Name</Label>
                  <Input
                    id="rc-name"
                    value={rcName}
                    onChange={(e) => setRcName(e.target.value)}
                    placeholder="e.g. Christmas Peak"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rc-start-date">Start Date</Label>
                  <Input
                    id="rc-start-date"
                    type="date"
                    value={rcStartDate}
                    onChange={(e) => setRcStartDate(e.target.value)}
                    className="tabular-nums"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rc-end-date">End Date</Label>
                  <Input
                    id="rc-end-date"
                    type="date"
                    value={rcEndDate}
                    onChange={(e) => setRcEndDate(e.target.value)}
                    className="tabular-nums"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rc-override-mode">Override Mode</Label>
                  <Select
                    id="rc-override-mode"
                    value={rcOverrideMode}
                    onChange={(e) =>
                      setRcOverrideMode(e.target.value as RateOverrideMode)
                    }
                  >
                    <option value="fixed">Fixed Nightly Rate (Whole PHP)</option>
                    <option value="multiplier">Multiplier (bps)</option>
                  </Select>
                </div>

                {rcOverrideMode === 'fixed' ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="rc-fixed-php">Nightly Rate (PHP)</Label>
                    <Input
                      id="rc-fixed-php"
                      type="number"
                      min={1}
                      step={1}
                      value={rcFixedPhp}
                      onChange={(e) => setRcFixedPhp(e.target.value)}
                      className="tabular-nums"
                      required
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="rc-multiplier-bps">Multiplier (bps)</Label>
                    <Input
                      id="rc-multiplier-bps"
                      type="number"
                      min={1000}
                      max={100000}
                      step={100}
                      value={rcMultiplierBps}
                      onChange={(e) => setRcMultiplierBps(e.target.value)}
                      className="tabular-nums"
                      required
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="rc-priority">Priority</Label>
                  <Input
                    id="rc-priority"
                    type="number"
                    min={0}
                    max={1000}
                    value={rcPriority}
                    onChange={(e) => setRcPriority(e.target.value)}
                    className="tabular-nums"
                    required
                  />
                </div>

                <div className="flex items-end">
                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={savingRule || liveData.categories.length === 0}
                    className="w-full"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{savingRule ? 'Saving...' : 'Create Rate Rule'}</span>
                  </Button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto rounded-md border border-border-card">
              <table className="min-w-full divide-y divide-border-divider text-left text-sm">
                <thead className="bg-surface-subtle text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  <tr>
                    <th className="px-4 py-3">Rule</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Date Window</th>
                    <th className="px-4 py-3">Override</th>
                    <th className="px-4 py-3">Priority</th>
                    {canMutate && <th className="px-4 py-3 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-divider bg-surface">
                  {sortedRateCalendars.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canMutate ? 6 : 5}
                        className="px-4 py-6 text-center text-sm text-ink-muted"
                      >
                        No seasonal rate calendar rules configured.
                      </td>
                    </tr>
                  ) : (
                    sortedRateCalendars.map((rule) => (
                      <tr key={rule.id} className="hover:bg-surface-subtle/60">
                        <td className="px-4 py-3 font-medium text-ink">
                          {rule.name}
                        </td>
                        <td className="px-4 py-3 text-ink-muted">
                          {categoryNameMap.get(rule.categoryId) ?? rule.categoryId}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-ink-muted">
                          {rule.startDate} to {rule.endDate}
                        </td>
                        <td className="px-4 py-3 tabular-nums font-medium text-ink">
                          {rule.rateCentavos !== undefined
                            ? formatPhpFromCentavos(rule.rateCentavos)
                            : rule.multiplierBps !== undefined
                              ? `${formatBpsPercent(rule.multiplierBps)} (${rule.multiplierBps} bps)`
                              : '—'}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-ink-muted">
                          {rule.priority}
                        </td>
                        {canMutate && (
                          <td className="px-4 py-3 text-right">
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              aria-label={`Delete rate rule ${rule.name}`}
                              disabled={deletingRuleId === rule.id}
                              onClick={() => handleDeleteRateRule(rule)}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {deletingRuleId === rule.id ? 'Deleting...' : 'Delete'}
                              </span>
                            </Button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Rate Plans Section */}
          <section
            aria-labelledby="rate-plans-heading"
            className="space-y-4 rounded-lg border border-border-card bg-surface p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider pb-3">
              <h2
                id="rate-plans-heading"
                className="text-base font-semibold text-ink"
              >
                Bookable Rate Plans
              </h2>
              <Badge variant="neutral" className="tabular-nums">
                {sortedRatePlans.length} plan(s)
              </Badge>
            </div>

            {canMutate && (
              <form
                onSubmit={handleCreateRatePlan}
                className="grid grid-cols-1 gap-3 rounded-lg border border-border-card bg-surface-subtle p-4 sm:grid-cols-2 lg:grid-cols-4"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="rp-category">Category</Label>
                  <Select
                    id="rp-category"
                    value={rpCategoryId}
                    onChange={(e) => setRpCategoryId(e.target.value)}
                  >
                    {liveData.categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rp-name">Plan Name</Label>
                  <Input
                    id="rp-name"
                    value={rpName}
                    onChange={(e) => setRpName(e.target.value)}
                    placeholder="e.g. Early Bird Saver"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rp-code">Code</Label>
                  <Input
                    id="rp-code"
                    value={rpCode}
                    onChange={(e) => setRpCode(e.target.value)}
                    placeholder="e.g. EARLY10"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rp-adjustment-bps">
                    Rate Adjustment (bps, 10000 = 100%)
                  </Label>
                  <Input
                    id="rp-adjustment-bps"
                    type="number"
                    min={1000}
                    max={50000}
                    step={100}
                    value={rpAdjustmentBps}
                    onChange={(e) => setRpAdjustmentBps(e.target.value)}
                    className="tabular-nums"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rp-free-cancel-hours">
                    Free Cancel Hours Before Check-In
                  </Label>
                  <Input
                    id="rp-free-cancel-hours"
                    type="number"
                    min={0}
                    max={720}
                    value={rpFreeCancelHours}
                    onChange={(e) => setRpFreeCancelHours(e.target.value)}
                    className="tabular-nums"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rp-min-advance">Min Advance Days</Label>
                  <Input
                    id="rp-min-advance"
                    type="number"
                    min={0}
                    max={365}
                    value={rpMinAdvanceDays}
                    onChange={(e) => setRpMinAdvanceDays(e.target.value)}
                    className="tabular-nums"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rp-min-los">Min Length of Stay (Nights)</Label>
                  <Input
                    id="rp-min-los"
                    type="number"
                    min={1}
                    max={30}
                    value={rpMinLos}
                    onChange={(e) => setRpMinLos(e.target.value)}
                    className="tabular-nums"
                    required
                  />
                </div>

                <div className="flex flex-col justify-between gap-2">
                  <label
                    htmlFor="rp-refundable"
                    className="inline-flex items-center gap-2 pt-2 text-sm font-medium text-ink cursor-pointer"
                  >
                    <input
                      id="rp-refundable"
                      type="checkbox"
                      checked={rpRefundable}
                      onChange={(e) => setRpRefundable(e.target.checked)}
                      className="h-4 w-4 rounded border-border-strong text-brand-ink focus-visible:outline-2 focus-visible:outline-brand-ink"
                    />
                    <span>Refundable</span>
                  </label>

                  <Button
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={savingPlan || liveData.categories.length === 0}
                    className="w-full"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{savingPlan ? 'Saving...' : 'Create Rate Plan'}</span>
                  </Button>
                </div>
              </form>
            )}

            <div className="overflow-x-auto rounded-md border border-border-card">
              <table className="min-w-full divide-y divide-border-divider text-left text-sm">
                <thead className="bg-surface-subtle text-xs font-semibold uppercase tracking-wide text-ink-muted">
                  <tr>
                    <th className="px-4 py-3">Plan</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Adjustment</th>
                    <th className="px-4 py-3">Cancellation</th>
                    <th className="px-4 py-3">Restrictions</th>
                    {canMutate && <th className="px-4 py-3 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-divider bg-surface">
                  {sortedRatePlans.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canMutate ? 6 : 5}
                        className="px-4 py-6 text-center text-sm text-ink-muted"
                      >
                        No rate plans configured.
                      </td>
                    </tr>
                  ) : (
                    sortedRatePlans.map((plan) => (
                      <tr key={plan.id} className="hover:bg-surface-subtle/60">
                        <td className="px-4 py-3">
                          <span className="font-medium text-ink">{plan.name}</span>{' '}
                          <Badge variant="neutral">{plan.code}</Badge>
                        </td>
                        <td className="px-4 py-3 text-ink-muted">
                          {categoryNameMap.get(plan.categoryId) ?? plan.categoryId}
                        </td>
                        <td className="px-4 py-3 tabular-nums font-medium text-ink">
                          {formatBpsPercent(plan.rateAdjustmentBps)}
                        </td>
                        <td className="px-4 py-3 text-xs text-ink-muted tabular-nums">
                          {plan.refundable
                            ? `Refundable (${plan.freeCancelHoursBeforeCheckIn}h prior)`
                            : 'Non-refundable'}
                        </td>
                        <td className="px-4 py-3 text-xs text-ink-muted tabular-nums">
                          Adv: {plan.minAdvanceDays}d · Min LOS: {plan.minLengthOfStay}n
                        </td>
                        {canMutate && (
                          <td className="px-4 py-3 text-right">
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              aria-label={`Delete rate plan ${plan.name}`}
                              disabled={deletingPlanId === plan.id}
                              onClick={() => handleDeleteRatePlan(plan)}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {deletingPlanId === plan.id ? 'Deleting...' : 'Delete'}
                              </span>
                            </Button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </TabsContent>

        {/* TAB 2: DETERMINISTIC OR CONTROLS WORKBENCH */}
        <TabsContent value="or-controls" className="space-y-6">
          <form
            onSubmit={handleEvaluateOr}
            className="space-y-6 rounded-lg border border-border-card bg-surface p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider pb-3">
              <div className="flex items-center gap-2">
                <Calculator className="h-4 w-4 text-brand-ink" aria-hidden="true" />
                <h2 className="text-base font-semibold text-ink">
                  Deterministic Operations Research Workbench
                </h2>
              </div>
              <Badge variant="neutral">Server-Evaluated · No Predictive AI</Badge>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1.5">
                <Label htmlFor="or-category">Room Category</Label>
                <Select
                  id="or-category"
                  value={orCategoryId}
                  onChange={(e) => handleOrCategoryChange(e.target.value)}
                >
                  {liveData.categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="or-capacity">Physical Room Capacity</Label>
                <Input
                  id="or-capacity"
                  type="number"
                  min={0}
                  max={1000}
                  value={orCapacity}
                  onChange={(e) => setOrCapacity(e.target.value)}
                  className="tabular-nums"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="or-thresholds">
                  Multi-Night Bid Thresholds (centavos, CSV)
                </Label>
                <Input
                  id="or-thresholds"
                  value={orThresholdsInput}
                  onChange={(e) => setOrThresholdsInput(e.target.value)}
                  placeholder="280000, 280000"
                  className="tabular-nums"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor="or-stay-total">Stay Total (¢)</Label>
                  <Input
                    id="or-stay-total"
                    type="number"
                    min={0}
                    value={orStayTotalCentavos}
                    onChange={(e) => setOrStayTotalCentavos(e.target.value)}
                    className="tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="or-min-los">Min LOS</Label>
                  <Input
                    id="or-min-los"
                    type="number"
                    min={1}
                    max={30}
                    value={orMinLos}
                    onChange={(e) => setOrMinLos(e.target.value)}
                    className="tabular-nums"
                  />
                </div>
              </div>
            </div>

            {/* Editable Fare Classes */}
            <div className="space-y-3 rounded-lg border border-border-card bg-surface-subtle p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-ink">
                  Fare Classes (Belobaba 1989 EMSR-b)
                </h3>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={addFareClass}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add Fare Class</span>
                </Button>
              </div>

              <div className="space-y-2">
                {orClasses.map((fc, idx) => (
                  <div
                    key={`${fc.id}-${idx}`}
                    className="grid grid-cols-1 gap-2 rounded-md border border-border-card bg-surface p-3 sm:grid-cols-5"
                  >
                    <div className="space-y-1">
                      <Label htmlFor={`fc-name-${idx}`}>Class Name</Label>
                      <Input
                        id={`fc-name-${idx}`}
                        value={fc.name}
                        onChange={(e) =>
                          updateFareClass(idx, { name: e.target.value })
                        }
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`fc-fare-${idx}`}>
                        Fare (Centavos ·{' '}
                        {formatPhpFromCentavos(
                          Math.max(0, Math.round(fc.fareCentavos || 0)),
                        )}
                        )
                      </Label>
                      <Input
                        id={`fc-fare-${idx}`}
                        type="number"
                        min={0}
                        step={100}
                        value={fc.fareCentavos}
                        onChange={(e) =>
                          updateFareClass(idx, {
                            fareCentavos: Number.parseInt(e.target.value || '0', 10),
                          })
                        }
                        className="tabular-nums"
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`fc-mean-${idx}`}>Mean Demand</Label>
                      <Input
                        id={`fc-mean-${idx}`}
                        type="number"
                        min={0}
                        step={0.1}
                        value={fc.meanDemand}
                        onChange={(e) =>
                          updateFareClass(idx, {
                            meanDemand: Number.parseFloat(e.target.value || '0'),
                          })
                        }
                        className="tabular-nums"
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`fc-sd-${idx}`}>SD Demand</Label>
                      <Input
                        id={`fc-sd-${idx}`}
                        type="number"
                        min={0}
                        step={0.1}
                        value={fc.sdDemand}
                        onChange={(e) =>
                          updateFareClass(idx, {
                            sdDemand: Number.parseFloat(e.target.value || '0'),
                          })
                        }
                        className="tabular-nums"
                        required
                      />
                    </div>
                    <div className="flex items-end justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={orClasses.length <= 1}
                        aria-label={`Remove fare class ${fc.name}`}
                        onClick={() => removeFareClass(idx)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Remove</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Opt-In Overbooking Controls */}
            <div className="space-y-4 rounded-lg border border-border-card bg-surface-subtle p-4">
              <label
                htmlFor="or-opt-in-overbooking"
                className="flex items-start gap-2.5 text-sm font-semibold text-ink cursor-pointer"
              >
                <input
                  id="or-opt-in-overbooking"
                  type="checkbox"
                  checked={orOptInOverbooking}
                  onChange={(e) => setOrOptInOverbooking(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border-strong text-brand-ink focus-visible:outline-2 focus-visible:outline-brand-ink"
                />
                <span>
                  Enable Deterministic Overbooking Optimization (Opt-In; Default Buffer = 0)
                </span>
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div className="space-y-1.5">
                  <Label htmlFor="or-show-prob">Show Probability (0–1)</Label>
                  <Input
                    id="or-show-prob"
                    type="number"
                    min={0}
                    max={1}
                    step={0.01}
                    value={orShowProbability}
                    onChange={(e) => setOrShowProbability(e.target.value)}
                    className="tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="or-max-risk">Max Denied Risk (0–1)</Label>
                  <Input
                    id="or-max-risk"
                    type="number"
                    min={0}
                    max={1}
                    step={0.01}
                    value={orMaxDeniedRisk}
                    onChange={(e) => setOrMaxDeniedRisk(e.target.value)}
                    className="tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="or-walk-cost">Walk Cost (Centavos)</Label>
                  <Input
                    id="or-walk-cost"
                    type="number"
                    min={0}
                    step={1000}
                    value={orWalkCostCentavos}
                    onChange={(e) => setOrWalkCostCentavos(e.target.value)}
                    className="tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="or-unsold-cost">Unsold Cost (Centavos)</Label>
                  <Input
                    id="or-unsold-cost"
                    type="number"
                    min={0}
                    step={1000}
                    value={orUnsoldCostCentavos}
                    onChange={(e) => setOrUnsoldCostCentavos(e.target.value)}
                    className="tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="or-upgrade-capacity">Upgrade Capacity</Label>
                  <Input
                    id="or-upgrade-capacity"
                    type="number"
                    min={0}
                    max={1000}
                    value={orUpgradeCapacity}
                    onChange={(e) => setOrUpgradeCapacity(e.target.value)}
                    className="tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                size="md"
                disabled={evaluatingOr || liveData.categories.length === 0}
              >
                <Calculator className="h-4 w-4" aria-hidden="true" />
                <span>
                  {evaluatingOr ? 'Evaluating...' : 'Evaluate OR Controls'}
                </span>
              </Button>
            </div>
          </form>

          {orResult && (
            <section
              aria-labelledby="or-results-heading"
              className="space-y-4 rounded-lg border border-border-card bg-surface p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider pb-3">
                <h2
                  id="or-results-heading"
                  className="text-base font-semibold text-ink"
                >
                  Deterministic Evaluation Output
                </h2>
                <Badge variant="brand">
                  {categoryNameMap.get(orResult.categoryId) ?? orResult.categoryId}
                </Badge>
              </div>

              {/* Overbooking KPI Summary */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-border-card bg-surface-subtle p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    Subramanian (1999) Limit
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                    {orResult.subramanianOverbookingLimit}
                  </p>
                </div>
                <div className="rounded-lg border border-border-card bg-surface-subtle p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    Phumchusri (2014) Upgrade Limit
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                    {orResult.phumchusriOverbookingLimit}
                  </p>
                </div>
                <div className="rounded-lg border border-brand-ink bg-brand-soft p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-brand-ink">
                    Recommended Overbooking Buffer
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-brand-ink tabular-nums">
                    {orResult.recommendedBuffer}
                  </p>
                </div>
              </div>

              {/* EMSR-b Table */}
              <div className="overflow-x-auto rounded-md border border-border-card">
                <table className="min-w-full divide-y divide-border-divider text-left text-sm">
                  <thead className="bg-surface-subtle text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    <tr>
                      <th className="px-4 py-3">Fare Class</th>
                      <th className="px-4 py-3">Fare</th>
                      <th className="px-4 py-3">EMSR-b Protection Level</th>
                      <th className="px-4 py-3">EMSR-b Booking Limit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-divider bg-surface">
                    {orResult.bookingLimits.map((limit, idx) => {
                      const cls = orLastEvaluatedClasses[idx];
                      const hasProt = idx < orResult.protectionLevels.length;
                      const protVal = hasProt
                        ? Math.round(orResult.protectionLevels[idx]!)
                        : '—';
                      return (
                        <tr key={cls?.id ?? idx}>
                          <td className="px-4 py-3 font-medium text-ink">
                            {cls?.name ?? `Class ${idx + 1}`}
                          </td>
                          <td className="px-4 py-3 tabular-nums text-ink-muted">
                            {cls ? formatPhpFromCentavos(cls.fareCentavos) : '—'}
                          </td>
                          <td className="px-4 py-3 tabular-nums font-semibold text-ink">
                            {protVal}
                          </td>
                          <td className="px-4 py-3 tabular-nums font-semibold text-brand-ink">
                            {Math.round(limit)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Multi-Night Bid Price Result */}
              {orResult.multiNightBidPrice && (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border-card bg-surface-subtle p-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-ink">
                      Multi-Night Bid-Price Check
                    </h3>
                    <p className="text-xs text-ink-muted tabular-nums">
                      Stay Total:{' '}
                      {formatPhpFromCentavos(
                        orResult.multiNightBidPrice.stayTotalCentavos,
                      )}{' '}
                      vs Threshold Sum:{' '}
                      {formatPhpFromCentavos(
                        orResult.multiNightBidPrice.totalBidPriceCentavos,
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-semibold text-ink tabular-nums">
                      Margin:{' '}
                      {formatSignedPhp(orResult.multiNightBidPrice.marginCentavos)}
                    </span>
                    <Badge
                      variant={
                        orResult.multiNightBidPrice.accepted ? 'success' : 'danger'
                      }
                    >
                      {orResult.multiNightBidPrice.accepted ? 'Accepted' : 'Rejected'}
                    </Badge>
                  </div>
                </div>
              )}
            </section>
          )}
        </TabsContent>

        {/* TAB 3: REVENUE ANALYTICS */}
        <TabsContent value="analytics" className="space-y-6">
          <form
            onSubmit={handleLoadAnalyticsSubmit}
            className="flex flex-wrap items-end gap-3 rounded-lg border border-border-card bg-surface p-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="analytics-start">Start Date</Label>
              <Input
                id="analytics-start"
                type="date"
                value={analyticsStartDate}
                onChange={(e) => setAnalyticsStartDate(e.target.value)}
                className="tabular-nums"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="analytics-end">End Date</Label>
              <Input
                id="analytics-end"
                type="date"
                value={analyticsEndDate}
                onChange={(e) => setAnalyticsEndDate(e.target.value)}
                className="tabular-nums"
                required
              />
            </div>

            <Button type="submit" variant="primary" size="md" disabled={loadingAnalytics}>
              <BarChart3 className="h-4 w-4" aria-hidden="true" />
              <span>{loadingAnalytics ? 'Loading...' : 'Load Analytics'}</span>
            </Button>
          </form>

          {analyticsError && (
            <div
              role="alert"
              className="rounded-lg border border-[#DC2626] bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B] dark:border-[#F87171] dark:bg-[#450A0A] dark:text-[#FCA5A5]"
            >
              {analyticsError}
            </div>
          )}

          {analyticsData && (
            <>
              <div
                className={
                  analyticsData.totals.trevparCentavos !== undefined
                    ? 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6'
                    : 'grid grid-cols-2 gap-3 sm:grid-cols-4'
                }
              >
                <div className="rounded-lg border border-border-card bg-surface p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    Occupancy
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                    {formatBpsPercent(analyticsData.totals.occupancyBps)}
                  </p>
                </div>
                <div className="rounded-lg border border-border-card bg-surface p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    ADR
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                    {formatPhpFromCentavos(analyticsData.totals.adrCentavos)}
                  </p>
                </div>
                <div className="rounded-lg border border-border-card bg-surface p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    RevPAR
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-brand-ink tabular-nums">
                    {formatPhpFromCentavos(analyticsData.totals.revparCentavos)}
                  </p>
                </div>
                {analyticsData.totals.trevparCentavos !== undefined ? (
                  <>
                    <div className="rounded-lg border border-border-card bg-surface p-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                        TRevPAR
                      </p>
                      <p className="mt-1 text-2xl font-semibold text-brand-ink tabular-nums">
                        {formatPhpFromCentavos(analyticsData.totals.trevparCentavos)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border-card bg-surface p-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                        F&amp;B + Extras
                      </p>
                      <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                        {formatPhpFromCentavos(
                          (analyticsData.totals.fnbRevenueCentavos ?? 0) +
                            (analyticsData.totals.extrasRevenueCentavos ?? 0),
                        )}
                      </p>
                    </div>
                  </>
                ) : null}
                <div className="rounded-lg border border-border-card bg-surface p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    Total Revenue
                  </p>
                  <p className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                    {formatPhpFromCentavos(
                      analyticsData.totals.totalRevenueCentavos ??
                        analyticsData.totals.revenueCentavos,
                    )}
                  </p>
                </div>
              </div>

              <div className="overflow-hidden rounded-lg border border-border-card bg-surface">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider px-4 py-3">
                  <h2 className="text-sm font-semibold text-ink">
                    Category Revenue Breakdown ({analyticsData.startDate} to{' '}
                    {analyticsData.endDate})
                  </h2>
                  <span className="text-xs text-ink-muted tabular-nums">
                    {analyticsData.totals.soldNights} /{' '}
                    {analyticsData.totals.physicalRoomNights} room-nights sold
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-border-divider text-left text-sm">
                    <thead className="bg-surface-subtle text-xs font-semibold uppercase tracking-wide text-ink-muted">
                      {analyticsTable.getHeaderGroups().map((headerGroup) => (
                        <tr key={headerGroup.id}>
                          {headerGroup.headers.map((header) => {
                            const canSort = header.column.getCanSort();
                            return (
                              <th key={header.id} className="px-4 py-3">
                                {header.isPlaceholder ? null : canSort ? (
                                  <button
                                    type="button"
                                    onClick={header.column.getToggleSortingHandler()}
                                    className="inline-flex items-center gap-1 rounded border border-border-strong bg-surface px-2 py-1 text-xs font-semibold text-ink shadow-xs transition-[background-color,border-color,box-shadow,transform] hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer"
                                  >
                                    {flexRender(
                                      header.column.columnDef.header,
                                      header.getContext(),
                                    )}
                                    <ArrowUpDown
                                      className="h-3 w-3"
                                      aria-hidden="true"
                                    />
                                  </button>
                                ) : (
                                  flexRender(
                                    header.column.columnDef.header,
                                    header.getContext(),
                                  )
                                )}
                              </th>
                            );
                          })}
                        </tr>
                      ))}
                    </thead>
                    <tbody className="divide-y divide-border-divider">
                      {analyticsTable.getRowModel().rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={analyticsColumns.length}
                            className="px-4 py-8 text-center text-sm text-ink-muted"
                          >
                            No category analytics rows for this date range.
                          </td>
                        </tr>
                      ) : (
                        analyticsTable.getRowModel().rows.map((row) => (
                          <tr key={row.id} className="hover:bg-surface-subtle/60">
                            {row.getVisibleCells().map((cell) => (
                              <td key={cell.id} className="px-4 py-3 align-middle">
                                {flexRender(
                                  cell.column.columnDef.cell,
                                  cell.getContext(),
                                )}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </TabsContent>

        {/* TAB 4: LIVE STAY RESTRICTIONS & USALI GOPPAR P&L */}
        <TabsContent value="restrictions-usali">
          <RevenueRestrictionsAndUsaliPanel
            propertyId={propertyId}
            businessDate={businessDate}
            categories={liveData.categories}
            isAdmin={canMutate}
            enableLive={activeTab === 'restrictions-usali'}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
