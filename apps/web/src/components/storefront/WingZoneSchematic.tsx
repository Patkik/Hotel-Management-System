'use client';

import React from 'react';
import { Compass, Volume2, ArrowUpDown, Trees } from 'lucide-react';
import { PLACEMENT_TAGS, type PlacementTag } from '@hms/domain';
import { cn, PLACEMENT_TAG_LABELS } from '@/lib/utils';

const ZONE_META: Record<
  PlacementTag,
  {
    subtitle: string;
    wingPosition: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  ground_floor: {
    subtitle: 'Step-free lobby level access without stairs or lift waits.',
    wingPosition: 'Lobby Wing',
    icon: Compass,
  },
  near_elevator: {
    subtitle: 'Shortest walk to the central heritage lift and main corridor.',
    wingPosition: 'Central Lift',
    icon: ArrowUpDown,
  },
  quiet: {
    subtitle: 'Recessed away from street traffic along the shaded inner wall.',
    wingPosition: 'Inner Courtyard Side',
    icon: Volume2,
  },
  street_side: {
    subtitle: 'Capiz-window orientation facing A. Mabini tree canopy.',
    wingPosition: 'A. Mabini Frontage',
    icon: Trees,
  },
};

/**
 * Staff-Only Room Visualization Firewall:
 * Presents an anonymized architectural zone preference diagram only.
 * Never exposes physical room numbers, roomIds, or numbered floors.
 */
export function WingZoneSchematic({
  selectedTags,
  onToggleTag,
}: {
  selectedTags: readonly PlacementTag[];
  onToggleTag: (tag: PlacementTag) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-bold text-ink">
            Wing &amp; Location Preference
          </h3>
          <p className="text-xs text-ink-muted">
            Select preferred architectural zones. Front Desk assigns your specific room upon check-in.
          </p>
        </div>
        <span className="rounded-md border border-border-divider bg-surface-subtle px-2.5 py-1 text-[11px] font-medium text-ink-muted tabular-nums">
          {selectedTags.length === 0
            ? 'Any available wing'
            : `${selectedTags.length} preference${selectedTags.length === 1 ? '' : 's'} noted`}
        </span>
      </div>

      <div className="rounded-xl border border-border-card bg-surface-subtle p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-border-divider pb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7C531E] dark:text-luxury-gold">
          <span>A. Mabini Frontage</span>
          <span aria-hidden="true">Corridor Axis</span>
          <span>Quiet Courtyard</span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {PLACEMENT_TAGS.map((tag) => {
            const meta = ZONE_META[tag];
            const Icon = meta.icon;
            const active = selectedTags.includes(tag);
            const descId = `wing-zone-desc-${tag}`;

            return (
              <div
                key={tag}
                className={cn(
                  'rounded-lg border p-3.5 shadow-xs transition-[background-color,border-color] duration-150',
                  active
                    ? 'border-brand bg-brand-soft/60'
                    : 'border-border-card bg-surface',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-pressed={active}
                    aria-describedby={descId}
                    onClick={() => onToggleTag(tag)}
                    className={cn(
                      'inline-flex h-9 items-center gap-2 rounded-md border px-3 text-xs font-semibold shadow-[inset_0_-1px_0_rgba(15,35,42,0.14)] transition-[background-color,border-color,transform] duration-150 active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:outline-offset-2 cursor-pointer',
                      active
                        ? 'border-brand-hover bg-brand text-white'
                        : 'border-border-strong bg-surface-subtle text-ink hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink',
                    )}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{PLACEMENT_TAG_LABELS[tag]}</span>
                  </button>
                  <span className="text-[11px] font-medium text-ink-muted">
                    {meta.wingPosition}
                  </span>
                </div>
                <p id={descId} className="mt-2 text-xs leading-snug text-ink-muted">
                  {meta.subtitle}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
