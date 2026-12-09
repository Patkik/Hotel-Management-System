'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  BedDouble,
  Map as MapIcon,
  Pencil,
  Plus,
  Save,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  formatPhpFromCentavos,
  parsePhpToCentavos,
  type RoomCategoryDoc,
  type StaffRole,
} from '@hms/domain';
import { hmsCallables } from '@/lib/callables';
import { cn, getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const COMMON_AMENITY_PRESETS = [
  'wifi',
  'ac',
  'rain_shower',
  'cable_tv',
  'work_desk',
  'mini_ref',
  'balcony',
  'living_area',
  'espresso_bar',
  'bathtub',
] as const;

interface CategoryFormState {
  editingCategoryId: string | null;
  name: string;
  description: string;
  ratePesos: string;
  maxGuests: number;
  sortOrder: number;
  selectedAmenities: string[];
  extraAmenitiesText: string;
}

function emptyForm(nextSortOrder: number): CategoryFormState {
  return {
    editingCategoryId: null,
    name: '',
    description: '',
    ratePesos: '3500',
    maxGuests: 2,
    sortOrder: nextSortOrder,
    selectedAmenities: ['wifi', 'ac'],
    extraAmenitiesText: '',
  };
}

function formFromCategory(cat: RoomCategoryDoc): CategoryFormState {
  const presetSet = new Set<string>(COMMON_AMENITY_PRESETS);
  const selectedAmenities = cat.amenities.filter((a) => presetSet.has(a));
  const extraAmenities = cat.amenities.filter((a) => !presetSet.has(a));
  const whole = Math.floor(cat.baseRateCentavos / 100);
  const frac = cat.baseRateCentavos % 100;
  const ratePesos =
    frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, '0')}`;

  return {
    editingCategoryId: cat.id,
    name: cat.name,
    description: cat.description,
    ratePesos,
    maxGuests: cat.maxGuests,
    sortOrder: cat.sortOrder,
    selectedAmenities,
    extraAmenitiesText: extraAmenities.join(', '),
  };
}

export function RoomCategoriesClient({
  propertyId,
  role,
  categories,
}: {
  propertyId: string;
  role: StaffRole;
  categories: readonly RoomCategoryDoc[];
}) {
  const canEdit = role === 'owner' || role === 'admin';
  const sortedCategories = useMemo(
    () => [...categories].sort((a, b) => a.sortOrder - b.sortOrder),
    [categories],
  );

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<CategoryFormState>(() =>
    emptyForm(sortedCategories.length + 1),
  );
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const openCreateForm = () => {
    const maxSort = sortedCategories.reduce(
      (max, c) => Math.max(max, c.sortOrder),
      0,
    );
    setForm(emptyForm(maxSort + 1));
    setFormOpen(true);
    setConfirmDeleteId(null);
  };

  const openEditForm = (cat: RoomCategoryDoc) => {
    setForm(formFromCategory(cat));
    setFormOpen(true);
    setConfirmDeleteId(null);
  };

  const togglePresetAmenity = (amenity: string) => {
    setForm((prev) => ({
      ...prev,
      selectedAmenities: prev.selectedAmenities.includes(amenity)
        ? prev.selectedAmenities.filter((a) => a !== amenity)
        : [...prev.selectedAmenities, amenity],
    }));
  };

  const revalidatePublicStorefront = async () => {
    try {
      await fetch('/api/public/storefront/revalidate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ propertyId }),
      });
    } catch {
      // non-fatal ISR cache refresh
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;

    let baseRateCentavos: number;
    try {
      baseRateCentavos = parsePhpToCentavos(form.ratePesos);
      if (baseRateCentavos <= 0) {
        toast.error('Nightly flat rate must be greater than PHP 0.00.');
        return;
      }
    } catch {
      toast.error('Enter a valid flat PHP rate (for example: 4500 or 4500.00).');
      return;
    }

    const customAmenities = form.extraAmenitiesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const amenities = [...form.selectedAmenities, ...customAmenities];

    setSaving(true);
    try {
      const res = await hmsCallables.upsertRoomCategory({
        propertyId,
        ...(form.editingCategoryId ? { categoryId: form.editingCategoryId } : {}),
        name: form.name.trim(),
        description: form.description.trim(),
        maxGuests: form.maxGuests,
        baseRateCentavos,
        amenities,
        sortOrder: form.sortOrder,
        idempotencyKey: crypto.randomUUID(),
      });
      await revalidatePublicStorefront();
      toast.success(
        res.created
          ? `Created category "${res.category.name}". Assign rooms on the Floor Plan to open availability.`
          : `Updated category "${res.category.name}".`,
      );
      setFormOpen(false);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async (cat: RoomCategoryDoc) => {
    if (!canEdit) return;
    setDeletingId(cat.id);
    try {
      await hmsCallables.deleteRoomCategory({
        propertyId,
        categoryId: cat.id,
        idempotencyKey: crypto.randomUUID(),
      });
      await revalidatePublicStorefront();
      setConfirmDeleteId(null);
      toast.success(`Removed category "${cat.name}".`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-ink">
            Room Categories Setup
          </h1>
          <p className="text-sm text-ink-muted">
            Customize hotel tiers (Standard, Deluxe, Luxury) and nightly flat-PHP rates. Controlled strictly by Owner and Admin accounts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/admin/setup/floor-plan"
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-surface-subtle px-3.5 text-xs font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.08)] transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px"
          >
            <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Assign Rooms on Floor Plan</span>
          </Link>

          {canEdit ? (
            <Button variant="primary" size="md" onClick={openCreateForm}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Room Category</span>
            </Button>
          ) : null}
        </div>
      </div>

      {!canEdit ? (
        <div
          role="alert"
          className="rounded-lg border border-[#D97706] bg-[#FFFBEB] p-4 text-sm text-[#92400E] dark:border-[#FBBF24] dark:bg-[#78350F] dark:text-[#FDE68A]"
        >
          Owner or Admin role is required to create, edit, or remove room categories.
        </div>
      ) : null}

      {formOpen && canEdit ? (
        <section
          aria-label={form.editingCategoryId ? 'Edit room category' : 'Add room category'}
          className="rounded-xl border border-brand bg-surface p-5 shadow-xs"
        >
          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-border-divider pb-3">
              <h2 className="font-display text-base font-bold text-ink">
                {form.editingCategoryId
                  ? `Edit Room Category (${form.name})`
                  : 'Create Custom Room Category'}
              </h2>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close category form"
                onClick={() => setFormOpen(false)}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="sm:col-span-2">
                <Label htmlFor="cat-name">Category Name</Label>
                <Input
                  id="cat-name"
                  required
                  maxLength={80}
                  placeholder="Luxury Penthouse"
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  className="mt-1.5"
                />
              </div>

              <div>
                <Label htmlFor="cat-rate-php">Nightly Flat Rate (PHP)</Label>
                <Input
                  id="cat-rate-php"
                  required
                  inputMode="decimal"
                  placeholder="8500"
                  value={form.ratePesos}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, ratePesos: e.target.value }))
                  }
                  className="mt-1.5 tabular-nums"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="cat-max-guests">Max Guests</Label>
                  <Input
                    id="cat-max-guests"
                    type="number"
                    min={1}
                    max={12}
                    required
                    value={form.maxGuests}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        maxGuests: Math.max(1, Math.min(12, Number(e.target.value) || 1)),
                      }))
                    }
                    className="mt-1.5 tabular-nums"
                  />
                </div>
                <div>
                  <Label htmlFor="cat-sort-order">Display Order</Label>
                  <Input
                    id="cat-sort-order"
                    type="number"
                    min={0}
                    max={1000}
                    required
                    value={form.sortOrder}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        sortOrder: Math.max(0, Math.min(1000, Number(e.target.value) || 0)),
                      }))
                    }
                    className="mt-1.5 tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div>
              <Label htmlFor="cat-description">Description</Label>
              <Input
                id="cat-description"
                required
                maxLength={300}
                placeholder="Top-floor corner suite with separate living room and capiz terrace"
                value={form.description}
                onChange={(e) =>
                  setForm((p) => ({ ...p, description: e.target.value }))
                }
                className="mt-1.5"
              />
            </div>

            <div className="space-y-2">
              <span className="block text-sm font-medium text-ink">
                Amenities
              </span>
              <div className="flex flex-wrap gap-2">
                {COMMON_AMENITY_PRESETS.map((amenity) => {
                  const active = form.selectedAmenities.includes(amenity);
                  return (
                    <button
                      key={amenity}
                      type="button"
                      aria-pressed={active}
                      onClick={() => togglePresetAmenity(amenity)}
                      className={cn(
                        'rounded-md border px-3 py-1 text-xs font-semibold shadow-xs transition-[background-color,border-color] duration-150 cursor-pointer',
                        active
                          ? 'border-brand-hover bg-brand text-white'
                          : 'border-border-strong bg-surface-subtle text-ink hover:border-brand-ink hover:bg-surface-hover',
                      )}
                    >
                      {amenity}
                    </button>
                  );
                })}
              </div>
              <div>
                <Label htmlFor="cat-extra-amenities" className="text-xs text-ink-muted">
                  Additional Amenities (comma-separated, optional)
                </Label>
                <Input
                  id="cat-extra-amenities"
                  placeholder="private_terrace, concierge_desk"
                  value={form.extraAmenitiesText}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, extraAmenitiesText: e.target.value }))
                  }
                  className="mt-1"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border-divider pt-3">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setFormOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="md" disabled={saving}>
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>{saving ? 'Saving Category...' : 'Save Category'}</span>
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      <section aria-label="Configured room categories" className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {sortedCategories.map((cat) => {
          const isConfirming = confirmDeleteId === cat.id;
          const hasRooms = cat.physicalRoomCount > 0;

          return (
            <article
              key={cat.id}
              className="flex flex-col justify-between rounded-xl border border-border-card bg-surface p-5 shadow-xs space-y-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="font-display truncate text-base font-bold text-ink">
                      {cat.name}
                    </h2>
                    <p className="text-[11px] font-medium text-ink-muted tabular-nums">
                      ID: {cat.id} · Order #{cat.sortOrder}
                    </p>
                  </div>
                  <Badge variant={hasRooms ? 'brand' : 'neutral'}>
                    <BedDouble className="h-3 w-3" aria-hidden="true" />
                    <span className="tabular-nums">
                      {cat.physicalRoomCount} {cat.physicalRoomCount === 1 ? 'room' : 'rooms'}
                    </span>
                  </Badge>
                </div>

                <p className="text-xs leading-relaxed text-ink-muted">
                  {cat.description}
                </p>

                <div className="flex items-center justify-between rounded-lg border border-border-divider bg-surface-subtle px-3 py-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-ink">
                    <Users className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />
                    <span className="tabular-nums">Max {cat.maxGuests} guests</span>
                  </span>
                  <span className="font-bold text-brand-ink tabular-nums">
                    {formatPhpFromCentavos(cat.baseRateCentavos)} / night
                  </span>
                </div>

                {cat.amenities.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {cat.amenities.map((amenity) => (
                      <span
                        key={amenity}
                        className="rounded border border-border-divider bg-surface-subtle px-2 py-0.5 text-ink"
                      >
                        {amenity.replace(/_/g, ' ')}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>

              {canEdit ? (
                <div className="space-y-2 border-t border-border-divider pt-3">
                  {isConfirming ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#DC2626] bg-[#FEF2F2] p-2.5 text-xs dark:border-[#F87171] dark:bg-[#450A0A]">
                      <span className="font-medium text-[#991B1B] dark:text-[#FCA5A5]">
                        Delete {cat.name}?
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Keep
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={deletingId === cat.id}
                          onClick={() => void handleConfirmDelete(cat)}
                        >
                          Confirm Delete {cat.name}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openEditForm(cat)}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit {cat.name}</span>
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={hasRooms}
                        title={
                          hasRooms
                            ? 'Unassign rooms on the Floor Plan before deleting'
                            : `Delete ${cat.name}`
                        }
                        onClick={() => setConfirmDeleteId(cat.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Delete</span>
                      </Button>
                    </div>
                  )}
                </div>
              ) : null}
            </article>
          );
        })}
      </section>
    </div>
  );
}
