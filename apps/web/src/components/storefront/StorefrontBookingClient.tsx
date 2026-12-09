'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  Hotel,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  addDays,
  computeDepositCentavos,
  DEFAULT_PROPERTY_ID,
  evaluateRatePlanEligibility,
  formatPhpFromCentavos,
  nightsOf,
  PAYMENT_METHOD_HINTS,
  resolvePublicBookingAddons,
  type CreatePublicBookingCheckoutResponse,
  type PaymentMethodHint,
  type PlacementTag,
  type PublicBookingAddonCategory,
  type PublicBookingAddonInput,
  type PublicPaymentOption,
  type RatePlanDoc,
} from '@hms/domain';
import { usePublicStorefront, type PublicPropertySummary } from '@/hooks/usePublicStorefront';
import { hmsCallables } from '@/lib/callables';
import { isEmulatorMode } from '@/lib/firebase';
import { cn, formatShortDate, getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { LocaleToggle } from '@/components/i18n/LocaleProvider';
import { BoardingPassConfirmation } from './BoardingPassConfirmation';
import { BookingAddOnsStep } from './BookingAddOnsStep';
import { BookingStepper, type BookingStepNumber } from './BookingStepper';
import { ItinerarySummaryCard } from './ItinerarySummaryCard';
import { WingZoneSchematic } from './WingZoneSchematic';
import {
  clearSavedGuestProfile,
  DEMO_GUEST_PROFILE,
  loadSavedGuestProfile,
  saveGuestProfile,
} from './guestProfileStorage';

function getManilaToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

const CHANNEL_LABELS: Record<PaymentMethodHint, string> = {
  qrph: 'QR Ph (qrph)',
  gcash: 'GCash (gcash)',
  maya: 'Maya (maya)',
  card: 'Credit / Debit Card (card)',
  checkout_session: 'PayMongo Checkout (all channels)',
};

function resolvePlanForCategory(params: {
  plans: readonly RatePlanDoc[];
  chosenId: string | undefined;
  checkIn: string;
  nightlyRates: readonly number[];
  businessDate: string;
}) {
  const { plans, chosenId, checkIn, nightlyRates, businessDate } = params;
  if (plans.length === 0) return null;
  if (chosenId) {
    const chosen = plans.find((p) => p.id === chosenId);
    if (chosen) {
      const evalResult = evaluateRatePlanEligibility({
        plan: chosen,
        checkIn,
        nightlyRatesCentavos: nightlyRates,
        businessDate,
      });
      if (evalResult.eligible) {
        return { plan: chosen, ...evalResult };
      }
    }
  }
  for (const plan of plans) {
    const evalResult = evaluateRatePlanEligibility({
      plan,
      checkIn,
      nightlyRatesCentavos: nightlyRates,
      businessDate,
    });
    if (evalResult.eligible) {
      return { plan, ...evalResult };
    }
  }
  const fallback = plans[0]!;
  return {
    plan: fallback,
    ...evaluateRatePlanEligibility({
      plan: fallback,
      checkIn,
      nightlyRatesCentavos: nightlyRates,
      businessDate,
    }),
  };
}

export interface StorefrontBookingClientProps {
  propertyId?: string;
  initialCategoryId?: string;
  initialCheckIn?: string;
  initialCheckOut?: string;
  initialAdults?: number;
  initialChildren?: number;
}

export function StorefrontBookingClient({
  propertyId = DEFAULT_PROPERTY_ID,
  initialCategoryId,
  initialCheckIn,
  initialCheckOut,
  initialAdults,
  initialChildren,
}: StorefrontBookingClientProps) {
  const todayManila = useMemo(() => getManilaToday(), []);
  const [checkIn, setCheckIn] = useState(initialCheckIn ?? todayManila);
  const [checkOut, setCheckOut] = useState(
    initialCheckOut ?? addDays(initialCheckIn ?? todayManila, 2),
  );
  const [adults, setAdults] = useState(initialAdults ?? 2);
  const [children, setChildren] = useState(initialChildren ?? 0);

  const [step, setStep] = useState<BookingStepNumber>(1);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [selectedPlanByCategory, setSelectedPlanByCategory] = useState<
    Record<string, string>
  >({});
  const [wasPreselected, setWasPreselected] = useState(false);

  const [placementPreference, setPlacementPreference] = useState<PlacementTag[]>([]);
  const [addonQuantities, setAddonQuantities] = useState<
    Partial<Record<PublicBookingAddonCategory, number>>
  >({});
  const [paymentOption, setPaymentOption] = useState<PublicPaymentOption>('deposit_50');
  const [methodHint, setMethodHint] = useState<PaymentMethodHint>('qrph');

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [rememberDetails, setRememberDetails] = useState(true);
  const [autofilledFromStorage, setAutofilledFromStorage] = useState(false);
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<{
    code: string;
    description?: string;
    discountCentavos: number;
  } | null>(null);
  const [validatingPromo, setValidatingPromo] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmation, setConfirmation] =
    useState<CreatePublicBookingCheckoutResponse | null>(null);

  const [attemptKey, setAttemptKey] = useState(() => ({
    signature: '',
    key: crypto.randomUUID(),
  }));

  const emulatorMode = isEmulatorMode();

  useEffect(() => {
    const saved = loadSavedGuestProfile();
    if (saved) {
      setFullName(saved.fullName);
      setEmail(saved.email);
      setPhone(saved.phone);
      setAutofilledFromStorage(true);
    }
  }, []);

  const totalGuests = adults + children;
  const storefrontData = usePublicStorefront({
    propertyId,
    checkIn,
    checkOut,
    guests: totalGuests,
  });
  const { offers, dateRangeError, isLoading, error } = storefrontData;
  const ratePlans: RatePlanDoc[] = useMemo(
    () => (storefrontData as { ratePlans?: RatePlanDoc[] }).ratePlans ?? [],
    [storefrontData],
  );
  const propertySummary: PublicPropertySummary | null =
    (storefrontData as { propertySummary?: PublicPropertySummary | null })
      .propertySummary ?? null;

  const businessDate = propertySummary?.businessDate ?? todayManila;

  const preselectionHandledRef = useRef(false);
  useEffect(() => {
    if (
      preselectionHandledRef.current ||
      !initialCategoryId ||
      offers.length === 0
    ) {
      return;
    }
    const matched = offers.find((o) => o.category.id === initialCategoryId);
    if (!matched) return;
    preselectionHandledRef.current = true;
    if (matched.bookable) {
      setSelectedCategoryId(matched.category.id);
      setWasPreselected(true);
      setStep(2);
    }
  }, [initialCategoryId, offers]);

  const stayNights = useMemo(() => {
    try {
      return nightsOf(checkIn, checkOut).length;
    } catch {
      return 1;
    }
  }, [checkIn, checkOut]);

  const selectedOffer = useMemo(
    () => offers.find((o) => o.category.id === selectedCategoryId) ?? null,
    [offers, selectedCategoryId],
  );

  const activePlansByCategory = useMemo(() => {
    const map = new Map<string, RatePlanDoc[]>();
    for (const plan of ratePlans) {
      if (!plan.active) continue;
      const list = map.get(plan.categoryId) ?? [];
      list.push(plan);
      map.set(plan.categoryId, list);
    }
    return map;
  }, [ratePlans]);

  const selectedPlanResolution = useMemo(() => {
    if (!selectedOffer) return null;
    return resolvePlanForCategory({
      plans: activePlansByCategory.get(selectedOffer.category.id) ?? [],
      chosenId: selectedPlanByCategory[selectedOffer.category.id],
      checkIn,
      nightlyRates: selectedOffer.nightlyBreakdown.map((n) => n.rateCentavos),
      businessDate,
    });
  }, [selectedOffer, activePlansByCategory, selectedPlanByCategory, checkIn, businessDate]);

  const activeRatePlan = selectedPlanResolution?.plan ?? null;
  const roomSubtotalCentavos = selectedOffer
    ? (selectedPlanResolution?.adjustedTotalCentavos ?? selectedOffer.totalCentavos)
    : 0;

  const addOnInputs = useMemo<PublicBookingAddonInput[]>(() => {
    const items: PublicBookingAddonInput[] = [];
    for (const [category, quantity] of Object.entries(addonQuantities)) {
      if (typeof quantity === 'number' && quantity > 0) {
        items.push({
          category: category as PublicBookingAddonCategory,
          quantity,
        });
      }
    }
    return items;
  }, [addonQuantities]);

  const resolvedAddonsSummary = useMemo(
    () => resolvePublicBookingAddons(addOnInputs),
    [addOnInputs],
  );

  const promoDiscountCentavos = appliedPromo
    ? Math.min(roomSubtotalCentavos, appliedPromo.discountCentavos)
    : 0;
  const effectiveTotalCentavos =
    Math.max(0, roomSubtotalCentavos - promoDiscountCentavos) +
    resolvedAddonsSummary.extrasTotalCentavos;
  const dueNowCentavos =
    effectiveTotalCentavos > 0
      ? computeDepositCentavos(effectiveTotalCentavos, paymentOption)
      : 0;

  const currentPayloadSignature = JSON.stringify({
    propertyId,
    selectedCategoryId,
    ratePlanId: activeRatePlan?.id ?? null,
    checkIn,
    checkOut,
    adults,
    children,
    fullName,
    email,
    phone,
    placementPreference,
    addOns: resolvedAddonsSummary.items.map((i) => ({
      category: i.category,
      quantity: i.quantity,
    })),
    promoCode: appliedPromo?.code ?? null,
    paymentOption,
    methodHint,
  });

  const activeIdempotencyKey =
    attemptKey.signature === currentPayloadSignature ? attemptKey.key : undefined;

  const handleCheckInChange = (nextCheckIn: string) => {
    setCheckIn(nextCheckIn);
    if (nextCheckIn && checkOut && nextCheckIn >= checkOut) {
      try {
        setCheckOut(addDays(nextCheckIn, 1));
      } catch {
        // leave invalid partial input untouched while user types
      }
    }
  };

  const applyNightPreset = (nights: number) => {
    try {
      setCheckOut(addDays(checkIn, nights));
    } catch {
      // ignore if checkIn is temporarily incomplete
    }
  };

  const togglePreference = (tag: PlacementTag) => {
    setPlacementPreference((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const handleSetAddonQuantity = (
    category: PublicBookingAddonCategory,
    quantity: number,
  ) => {
    setAddonQuantities((prev) => {
      const next = { ...prev };
      if (quantity <= 0) {
        delete next[category];
      } else {
        next[category] = quantity;
      }
      return next;
    });
  };

  const handleFillDemoGuest = () => {
    setFullName(DEMO_GUEST_PROFILE.fullName);
    setEmail(DEMO_GUEST_PROFILE.email);
    setPhone(DEMO_GUEST_PROFILE.phone);
    setAutofilledFromStorage(false);
    toast.success('Sample Philippine guest details filled.');
  };

  const handleClearSavedDetails = () => {
    clearSavedGuestProfile();
    setFullName('');
    setEmail('');
    setPhone('');
    setAutofilledFromStorage(false);
    toast.success('Saved guest details cleared from this browser.');
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOffer || !selectedOffer.bookable) return;

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();
    const trimmedPhone = phone.trim();

    if (rememberDetails) {
      saveGuestProfile({
        fullName: trimmedName,
        email: trimmedEmail,
        phone: trimmedPhone,
      });
    } else {
      clearSavedGuestProfile();
    }

    const nextKey =
      activeIdempotencyKey ??
      (() => {
        const created = crypto.randomUUID();
        setAttemptKey({ signature: currentPayloadSignature, key: created });
        return created;
      })();

    setSubmitting(true);
    setFormError(null);
    try {
      const normalizedAddOns = resolvedAddonsSummary.items.map((item) => ({
        category: item.category,
        quantity: item.quantity,
      }));
      const res = await hmsCallables.createPublicBookingCheckout({
        propertyId,
        categoryId: selectedOffer.category.id,
        ...(activeRatePlan ? { ratePlanId: activeRatePlan.id } : {}),
        checkIn,
        checkOut,
        adults,
        children,
        guest: {
          fullName: trimmedName,
          email: trimmedEmail,
          phone: trimmedPhone,
        },
        ...(placementPreference.length > 0 ? { placementPreference } : {}),
        ...(normalizedAddOns.length > 0 ? { addOns: normalizedAddOns } : {}),
        ...(appliedPromo ? { promoCode: appliedPromo.code } : {}),
        methodHint,
        paymentOption,
        idempotencyKey: nextKey,
      });
      setConfirmation(res);
      setAttemptKey({ signature: '', key: crypto.randomUUID() });
      try {
        await fetch('/api/public/storefront/revalidate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ propertyId }),
        });
      } catch {
        // non-fatal cache invalidation
      }
      toast.success(`Reservation ${res.confirmationCode} created.`);
    } catch (err) {
      const msg = getErrorMessage(err);
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const stayPortalPath = confirmation
    ? `/stay/${confirmation.stayToken}?propertyId=${encodeURIComponent(confirmation.propertyId)}`
    : '';

  const copyStayLink = async () => {
    if (!stayPortalPath || typeof window === 'undefined') return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${stayPortalPath}`);
      toast.success('Guest stay portal link copied.');
    } catch {
      toast.error('Unable to copy link automatically.');
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <header className="border-b border-border-card bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              aria-label="Casa Mabini home"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-brand-hover bg-brand text-white transition-[background-color,transform] duration-150 hover:bg-brand-hover active:translate-y-px"
            >
              <Hotel className="h-5 w-5" aria-hidden="true" />
            </Link>
            <div className="min-w-0">
              <h1 className="font-display truncate text-lg font-bold text-ink">
                Casa Mabini Boutique Hotel
              </h1>
              <p className="text-xs text-ink-muted">
                Direct Room-Category Reservations · Check-in {propertySummary?.checkInTime ?? '14:00'} · Check-out {propertySummary?.checkOutTime ?? '12:00'} (PHP)
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/"
              className="inline-flex h-9 items-center justify-center rounded-md border border-border-strong bg-surface-subtle px-3 text-xs font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.08)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px"
            >
              Overview
            </Link>
            <Link
              href="/login"
              className="inline-flex h-9 items-center justify-center rounded-md border border-border-strong bg-surface-subtle px-3 text-xs font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.08)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px"
            >
              Staff Sign In
            </Link>
            <LocaleToggle />
            <ThemeToggle compact />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
        {confirmation ? (
          <BoardingPassConfirmation
            confirmation={confirmation}
            stayPortalPath={stayPortalPath}
            onCopyStayLink={() => void copyStayLink()}
            onBookAnother={() => {
              setConfirmation(null);
              setSelectedCategoryId(null);
              setAddonQuantities({});
              setPlacementPreference([]);
              setWasPreselected(false);
              setStep(1);
            }}
          />
        ) : (
          <>
            {/* Airline-Style Compact Trip Bar */}
            <section
              aria-label="Stay dates and guests"
              className="rounded-xl border border-border-card bg-surface p-4 sm:p-5 shadow-xs space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider pb-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                  <Hotel className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />
                  <span>1420 A. Mabini St., Ermita · Manila 1000</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[1, 2, 3].map((presetNights) => (
                    <button
                      key={presetNights}
                      type="button"
                      onClick={() => applyNightPreset(presetNights)}
                      className={cn(
                        'rounded-md border px-2.5 py-1 text-xs font-semibold tabular-nums transition-[background-color,border-color] duration-150 cursor-pointer',
                        stayNights === presetNights
                          ? 'border-brand-hover bg-brand text-white'
                          : 'border-border-strong bg-surface-subtle text-ink hover:border-brand-ink hover:bg-surface-hover',
                      )}
                    >
                      {presetNights} {presetNights === 1 ? 'Night' : 'Nights'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div>
                  <Label htmlFor="book-check-in">Check-in</Label>
                  <div className="mt-1.5">
                    <Input
                      id="book-check-in"
                      type="date"
                      value={checkIn}
                      min={todayManila}
                      onChange={(e) => handleCheckInChange(e.target.value)}
                      className="tabular-nums"
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor="book-check-out">Check-out</Label>
                  <div className="mt-1.5">
                    <Input
                      id="book-check-out"
                      type="date"
                      value={checkOut}
                      min={checkIn}
                      onChange={(e) => setCheckOut(e.target.value)}
                      className="tabular-nums"
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor="book-adults">Adults</Label>
                  <Input
                    id="book-adults"
                    type="number"
                    min={1}
                    max={10}
                    value={adults}
                    onChange={(e) =>
                      setAdults(Math.max(1, Math.min(10, Number(e.target.value) || 1)))
                    }
                    className="mt-1.5 tabular-nums"
                  />
                </div>
                <div>
                  <Label htmlFor="book-children">Children</Label>
                  <Input
                    id="book-children"
                    type="number"
                    min={0}
                    max={10}
                    value={children}
                    onChange={(e) =>
                      setChildren(Math.max(0, Math.min(10, Number(e.target.value) || 0)))
                    }
                    className="mt-1.5 tabular-nums"
                  />
                </div>
              </div>

              {dateRangeError ? (
                <p
                  role="alert"
                  className="text-xs font-medium text-[#991B1B] dark:text-[#FCA5A5]"
                >
                  {dateRangeError}
                </p>
              ) : (
                <p className="flex items-center gap-2 text-xs text-ink-muted">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-brand-ink" aria-hidden="true" />
                  <span>
                    Flat PHP rates paid securely via PayMongo (QR Ph, GCash, Maya, Card).
                  </span>
                </p>
              )}
            </section>

            {/* Stepper */}
            <BookingStepper
              currentStep={step}
              hasSelectedCategory={Boolean(selectedOffer && selectedOffer.bookable)}
              onSelectStep={(nextStep) => setStep(nextStep)}
            />

            {error ? (
              <div
                role="alert"
                className="rounded-lg border border-[#DC2626] bg-[#FEF2F2] p-4 text-sm text-[#991B1B] dark:border-[#F87171] dark:bg-[#450A0A] dark:text-[#FCA5A5]"
              >
                {error}
              </div>
            ) : null}

            {/* 2-Column Main Airline Workspace + Sticky Trip Summary */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              <div className="space-y-5 lg:col-span-8">
                {step === 1 ? (
                  <section aria-label="Available room categories" className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                      <span>
                        {propertySummary?.name ?? 'Casa Mabini Boutique Hotel'} · Check-in {propertySummary?.checkInTime ?? '14:00'} / Check-out {propertySummary?.checkOutTime ?? '12:00'}
                      </span>
                      {propertySummary?.cancellationPolicy ? (
                        <span>
                          Cancellation policy:{' '}
                          {propertySummary.cancellationPolicy.freeCancelHoursBeforeCheckIn > 0
                            ? `Free self-cancel up to ${propertySummary.cancellationPolicy.freeCancelHoursBeforeCheckIn}h before check-in`
                            : 'Flexible cancellation'}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-display text-lg font-bold text-ink">
                          Room Categories
                        </h2>
                        <p className="text-xs text-ink-muted">
                          Compare flat-PHP cabin rates and cancellation terms for {formatShortDate(checkIn)} to {formatShortDate(checkOut)}.
                        </p>
                      </div>
                      <span className="text-xs font-medium text-ink-muted tabular-nums">
                        {totalGuests} {totalGuests === 1 ? 'guest' : 'guests'} · {stayNights}{' '}
                        {stayNights === 1 ? 'night' : 'nights'}
                      </span>
                    </div>

                    {isLoading ? (
                      <div className="rounded-xl border border-border-card bg-surface p-6 text-sm text-ink-muted">
                        Checking live category availability...
                      </div>
                    ) : offers.length === 0 ? (
                      <div className="rounded-xl border border-border-card bg-surface p-6 text-sm text-ink-muted">
                        No room categories available for the selected dates.
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {offers.map((offer) => {
                          const isSelected = selectedCategoryId === offer.category.id;
                          const plans = activePlansByCategory.get(offer.category.id) ?? [];
                          const nightlyRates = offer.nightlyBreakdown.map(
                            (n) => n.rateCentavos,
                          );
                          const resolvedPlan = resolvePlanForCategory({
                            plans,
                            chosenId: selectedPlanByCategory[offer.category.id],
                            checkIn,
                            nightlyRates,
                            businessDate,
                          });

                          return (
                            <article
                              key={offer.category.id}
                              className={cn(
                                'rounded-xl border bg-surface p-5 shadow-xs transition-[border-color,box-shadow] duration-150',
                                isSelected
                                  ? 'border-brand ring-1 ring-brand'
                                  : 'border-border-card',
                              )}
                            >
                              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                                <div className="flex-1 space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="font-display text-base font-bold text-ink">
                                      {offer.category.name}
                                    </h3>
                                    <Badge
                                      variant={
                                        offer.availableRooms > 0 && offer.meetsGuestCapacity
                                          ? 'success'
                                          : 'neutral'
                                      }
                                    >
                                      {!offer.meetsGuestCapacity
                                        ? `Max ${offer.category.maxGuests} guests`
                                        : offer.availableRooms > 0
                                          ? `${offer.availableRooms} ${offer.availableRooms === 1 ? 'room' : 'rooms'} left`
                                          : 'Sold Out'}
                                    </Badge>
                                  </div>

                                  <p className="text-xs leading-relaxed text-ink-muted">
                                    {offer.category.description}
                                  </p>

                                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                                    <span className="inline-flex items-center gap-1 rounded border border-border-divider bg-surface-subtle px-2 py-0.5 text-ink tabular-nums">
                                      <Users className="h-3 w-3 text-brand-ink" aria-hidden="true" />
                                      Up to {offer.category.maxGuests}
                                    </span>
                                    {offer.category.amenities.slice(0, 3).map((amenity) => (
                                      <span
                                        key={amenity}
                                        className="rounded border border-border-divider bg-surface-subtle px-2 py-0.5 text-ink"
                                      >
                                        {amenity.replace(/_/g, ' ')}
                                      </span>
                                    ))}
                                  </div>

                                  <div className="flex flex-wrap gap-2 pt-1 text-xs text-ink-muted">
                                    {offer.nightlyBreakdown.map((n) => (
                                      <span
                                        key={n.dateKey}
                                        className="inline-flex items-center gap-1 rounded border border-border-divider bg-surface-subtle px-2 py-0.5 tabular-nums"
                                      >
                                        <Calendar className="h-3 w-3" aria-hidden="true" />
                                        {formatShortDate(n.dateKey)}: {formatPhpFromCentavos(n.rateCentavos)}
                                      </span>
                                    ))}
                                  </div>
                                </div>

                                <div className="flex shrink-0 flex-col justify-between gap-3 border-t border-border-divider pt-3 md:min-w-[205px] md:border-l md:border-t-0 md:pl-5 md:pt-0 md:text-right">
                                  <div>
                                    <span className="block text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                                      Total ({offer.nights}n)
                                    </span>
                                    <span className="text-xl font-bold text-brand-ink tabular-nums">
                                      {formatPhpFromCentavos(
                                        resolvedPlan?.adjustedTotalCentavos ??
                                          offer.totalCentavos,
                                      )}
                                    </span>
                                    <span className="block text-[11px] text-ink-muted tabular-nums">
                                      Base rate: {formatPhpFromCentavos(offer.totalCentavos)}
                                    </span>
                                  </div>

                                  <Button
                                    variant={isSelected ? 'primary' : 'secondary'}
                                    size="md"
                                    className="w-full"
                                    disabled={!offer.bookable}
                                    onClick={() => {
                                      setSelectedCategoryId(offer.category.id);
                                      setWasPreselected(false);
                                      setStep(2);
                                    }}
                                  >
                                    {offer.bookable ? (
                                      <>
                                        <span>Select {offer.category.name}</span>
                                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                                      </>
                                    ) : !offer.meetsGuestCapacity ? (
                                      'Exceeds Max Guests'
                                    ) : (
                                      'Unavailable'
                                    )}
                                  </Button>
                                </div>
                              </div>

                              {/* Airline Fare Tier Matrix per Suite Row */}
                              {plans.length > 0 ? (
                                <div className="mt-4 border-t border-border-divider pt-3">
                                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                                    Available Fare Tiers
                                  </p>
                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                    {plans.map((plan) => {
                                      const evalResult = evaluateRatePlanEligibility({
                                        plan,
                                        checkIn,
                                        nightlyRatesCentavos: nightlyRates,
                                        businessDate,
                                      });
                                      const isPlanChosen =
                                        resolvedPlan?.plan.id === plan.id;

                                      return (
                                        <button
                                          key={plan.id}
                                          type="button"
                                          disabled={!offer.bookable || !evalResult.eligible}
                                          aria-pressed={isPlanChosen}
                                          onClick={() => {
                                            setSelectedPlanByCategory((prev) => ({
                                              ...prev,
                                              [offer.category.id]: plan.id,
                                            }));
                                            setSelectedCategoryId(offer.category.id);
                                            setWasPreselected(false);
                                            setStep(2);
                                          }}
                                          className={cn(
                                            'flex items-start justify-between gap-2 rounded-lg border p-3 text-left text-xs transition-[background-color,border-color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:outline-offset-2 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer',
                                            isPlanChosen && evalResult.eligible
                                              ? 'border-brand bg-brand-soft'
                                              : 'border-border-strong bg-surface-subtle hover:border-brand-ink hover:bg-surface-hover',
                                          )}
                                        >
                                          <span className="space-y-0.5">
                                            <span className="flex items-center gap-1.5 font-semibold text-ink">
                                              {isPlanChosen && evalResult.eligible ? (
                                                <Check className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />
                                              ) : null}
                                              <span>{plan.name}</span>
                                            </span>
                                            <span className="block text-[11px] text-ink-muted">
                                              {plan.refundable
                                                ? `Free cancel ${plan.freeCancelHoursBeforeCheckIn}h before check-in`
                                                : 'Non-refundable'}
                                            </span>
                                            {!evalResult.eligible && evalResult.reason ? (
                                              <span className="inline-block rounded border border-border-divider bg-surface px-1.5 py-0.5 text-[11px] font-medium text-[#92400E] dark:text-[#FDE68A]">
                                                {evalResult.reason}
                                              </span>
                                            ) : null}
                                          </span>
                                          <span className="shrink-0 font-bold text-brand-ink tabular-nums">
                                            {formatPhpFromCentavos(
                                              evalResult.adjustedTotalCentavos,
                                            )}
                                          </span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              ) : null}
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </section>
                ) : null}

                {step === 2 && selectedOffer && selectedOffer.bookable ? (
                  <section
                    aria-label="Wing preference and optional stay add-ons"
                    className="rounded-xl border border-border-card bg-surface p-5 sm:p-6 shadow-xs space-y-6"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-divider pb-4">
                      <div>
                        {wasPreselected ? (
                          <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.14em] text-brand-ink">
                            Pre-selected from Casa Mabini overview
                          </p>
                        ) : null}
                        <h2 className="font-display text-lg font-bold text-ink">
                          Customize Stay: {selectedOffer.category.name}
                        </h2>
                        <p className="text-xs text-ink-muted tabular-nums">
                          {activeRatePlan ? `${activeRatePlan.name} · ` : ''}
                          {formatShortDate(checkIn)} – {formatShortDate(checkOut)} · {selectedOffer.nights} nights
                        </p>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setWasPreselected(false);
                          setStep(1);
                        }}
                      >
                        Change Suite
                      </Button>
                    </div>

                    <WingZoneSchematic
                      selectedTags={placementPreference}
                      onToggleTag={togglePreference}
                    />

                    <BookingAddOnsStep
                      quantities={addonQuantities}
                      nights={stayNights}
                      guests={totalGuests}
                      onSetQuantity={handleSetAddonQuantity}
                    />

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-divider pt-4">
                      <Button
                        variant="secondary"
                        size="md"
                        onClick={() => setStep(1)}
                      >
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        <span>Back to Suites</span>
                      </Button>
                      <Button
                        variant="primary"
                        size="lg"
                        onClick={() => setStep(3)}
                      >
                        <span>Continue to Guest Details</span>
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </section>
                ) : null}

                {step === 3 && selectedOffer && selectedOffer.bookable ? (
                  <section
                    aria-label="Guest checkout details"
                    className="rounded-xl border border-border-card bg-surface p-5 sm:p-6 shadow-xs"
                  >
                    <form
                      onSubmit={(e) => void handleCheckoutSubmit(e)}
                      className="space-y-5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider pb-4">
                        <div>
                          <h2 className="font-display text-lg font-bold text-ink">
                            Guest Details &amp; PayMongo Checkout
                          </h2>
                          <p className="text-xs text-ink-muted tabular-nums">
                            {selectedOffer.category.name} · {formatShortDate(checkIn)} – {formatShortDate(checkOut)} · Total {formatPhpFromCentavos(effectiveTotalCentavos)}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {emulatorMode ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={handleFillDemoGuest}
                            >
                              <UserCheck className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />
                              <span>Fill Demo Guest</span>
                            </Button>
                          ) : null}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={handleClearSavedDetails}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Clear saved details</span>
                          </Button>
                        </div>
                      </div>

                      {autofilledFromStorage ? (
                        <div className="rounded-lg border border-border-divider bg-surface-subtle px-3.5 py-2 text-xs text-ink">
                          Autofilled from your saved details on this device. Edit any field below before paying.
                        </div>
                      ) : null}

                      {/* Guest Contact Inputs with Browser AutoComplete */}
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div>
                          <Label htmlFor="guest-full-name">Full Name</Label>
                          <Input
                            id="guest-full-name"
                            name="name"
                            autoComplete="name"
                            required
                            placeholder="Juan Dela Cruz"
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            className="mt-1.5"
                          />
                        </div>
                        <div>
                          <Label htmlFor="guest-email">Email Address</Label>
                          <Input
                            id="guest-email"
                            name="email"
                            type="email"
                            autoComplete="email"
                            required
                            placeholder="juan@example.ph"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            className="mt-1.5"
                          />
                        </div>
                        <div>
                          <Label htmlFor="guest-phone">Mobile Number</Label>
                          <Input
                            id="guest-phone"
                            name="tel"
                            type="tel"
                            inputMode="tel"
                            autoComplete="tel"
                            required
                            placeholder="+639171234567"
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            className="mt-1.5 tabular-nums"
                          />
                        </div>
                      </div>

                      <label
                        htmlFor="remember-guest-details"
                        className="inline-flex items-center gap-2 text-xs font-medium text-ink cursor-pointer"
                      >
                        <input
                          id="remember-guest-details"
                          type="checkbox"
                          checked={rememberDetails}
                          onChange={(e) => setRememberDetails(e.target.checked)}
                          className="h-4 w-4 rounded border-border-strong accent-[var(--hms-brand)]"
                        />
                        <span>Remember my details on this device for faster future bookings</span>
                      </label>

                      {/* Promo Code Redemption */}
                      <div className="rounded-lg border border-border-divider bg-surface-subtle p-3.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Label htmlFor="book-promo-code" className="text-xs font-semibold">
                            Promo Code (Optional, e.g. MABINIDIRECT)
                          </Label>
                          {appliedPromo ? (
                            <Badge variant="success">
                              {appliedPromo.code}: -
                              {formatPhpFromCentavos(promoDiscountCentavos)}
                            </Badge>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Input
                            id="book-promo-code"
                            value={promoCodeInput}
                            onChange={(e) => setPromoCodeInput(e.target.value)}
                            placeholder="Enter promo code"
                            className="flex-1 min-w-[160px] uppercase"
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={validatingPromo || !promoCodeInput.trim()}
                            onClick={async () => {
                              if (!selectedOffer) return;
                              setValidatingPromo(true);
                              try {
                                const res = await hmsCallables.validatePublicPromoCode({
                                  propertyId,
                                  code: promoCodeInput.trim().toUpperCase(),
                                  categoryId: selectedOffer.category.id,
                                  checkIn,
                                  checkOut,
                                  subtotalCentavos: roomSubtotalCentavos,
                                });
                                if (!res.valid) {
                                  setAppliedPromo(null);
                                  toast.error(res.reason ?? 'Promo code is not valid.');
                                } else {
                                  setAppliedPromo({
                                    code: res.code,
                                    description: res.description,
                                    discountCentavos: res.discountCentavos,
                                  });
                                  toast.success(
                                    `Promo ${res.code} applied (-${formatPhpFromCentavos(res.discountCentavos)}).`,
                                  );
                                }
                              } catch (err) {
                                toast.error(getErrorMessage(err));
                              } finally {
                                setValidatingPromo(false);
                              }
                            }}
                          >
                            {validatingPromo ? 'Checking...' : 'Apply Promo'}
                          </Button>
                          {appliedPromo ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setAppliedPromo(null);
                                setPromoCodeInput('');
                              }}
                            >
                              Remove
                            </Button>
                          ) : null}
                        </div>
                      </div>

                      {/* PayMongo Option & Method */}
                      <div className="grid grid-cols-1 gap-4 border-t border-border-divider pt-4 sm:grid-cols-2">
                        <fieldset className="space-y-2">
                          <legend className="text-xs font-medium text-ink">
                            PayMongo Payment Option
                          </legend>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <label
                              htmlFor="pay-option-deposit"
                              className={cn(
                                'flex items-start gap-2 rounded-lg border p-3 text-xs cursor-pointer transition-[background-color,border-color] duration-150',
                                paymentOption === 'deposit_50'
                                  ? 'border-brand bg-brand-soft'
                                  : 'border-border-strong bg-surface hover:bg-surface-subtle',
                              )}
                            >
                              <input
                                id="pay-option-deposit"
                                type="radio"
                                name="paymentOption"
                                value="deposit_50"
                                checked={paymentOption === 'deposit_50'}
                                onChange={() => setPaymentOption('deposit_50')}
                                className="mt-0.5 accent-[var(--hms-brand)]"
                              />
                              <span>
                                <span className="block font-semibold text-ink">
                                  Pay 50% Deposit Now
                                </span>
                                <span className="block font-semibold text-brand-ink tabular-nums">
                                  {formatPhpFromCentavos(
                                    computeDepositCentavos(
                                      effectiveTotalCentavos,
                                      'deposit_50',
                                    ),
                                  )}
                                </span>
                              </span>
                            </label>

                            <label
                              htmlFor="pay-option-full"
                              className={cn(
                                'flex items-start gap-2 rounded-lg border p-3 text-xs cursor-pointer transition-[background-color,border-color] duration-150',
                                paymentOption === 'full'
                                  ? 'border-brand bg-brand-soft'
                                  : 'border-border-strong bg-surface hover:bg-surface-subtle',
                              )}
                            >
                              <input
                                id="pay-option-full"
                                type="radio"
                                name="paymentOption"
                                value="full"
                                checked={paymentOption === 'full'}
                                onChange={() => setPaymentOption('full')}
                                className="mt-0.5 accent-[var(--hms-brand)]"
                              />
                              <span>
                                <span className="block font-semibold text-ink">
                                  Pay Full Stay Now
                                </span>
                                <span className="block font-semibold text-brand-ink tabular-nums">
                                  {formatPhpFromCentavos(effectiveTotalCentavos)}
                                </span>
                              </span>
                            </label>
                          </div>
                        </fieldset>

                        <div>
                          <Label htmlFor="book-pay-method">
                            Preferred PayMongo Channel
                          </Label>
                          <Select
                            id="book-pay-method"
                            value={methodHint}
                            onChange={(e) =>
                              setMethodHint(e.target.value as PaymentMethodHint)
                            }
                            wrapperClassName="mt-2"
                          >
                            {PAYMENT_METHOD_HINTS.map((m) => (
                              <option key={m} value={m}>
                                {CHANNEL_LABELS[m]}
                              </option>
                            ))}
                          </Select>
                        </div>
                      </div>

                      {formError ? (
                        <p
                          role="alert"
                          className="text-xs font-medium text-[#991B1B] dark:text-[#FCA5A5]"
                        >
                          {formError}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-divider pt-4">
                        <Button
                          variant="secondary"
                          size="md"
                          onClick={() => setStep(2)}
                        >
                          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                          <span>Back to Wing &amp; Add-Ons</span>
                        </Button>

                        <Button
                          type="submit"
                          variant="primary"
                          size="lg"
                          disabled={submitting}
                        >
                          {submitting
                            ? 'Preparing PayMongo Checkout...'
                            : 'Continue to PayMongo'}
                        </Button>
                      </div>
                    </form>
                  </section>
                ) : null}
              </div>

              <div className="lg:col-span-4">
                <ItinerarySummaryCard
                  categoryName={selectedOffer?.category.name ?? null}
                  ratePlan={activeRatePlan}
                  checkIn={checkIn}
                  checkOut={checkOut}
                  nights={selectedOffer?.nights ?? stayNights}
                  adults={adults}
                  childrenCount={children}
                  placementPreference={placementPreference}
                  resolvedAddons={resolvedAddonsSummary.items}
                  roomSubtotalCentavos={roomSubtotalCentavos}
                  extrasTotalCentavos={resolvedAddonsSummary.extrasTotalCentavos}
                  totalCentavos={effectiveTotalCentavos}
                  dueNowCentavos={dueNowCentavos}
                  paymentOption={paymentOption}
                />
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
