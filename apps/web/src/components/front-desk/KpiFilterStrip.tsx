'use client';

import { deriveFrontDeskKpis, type BookingDoc, type RoomDoc } from '@hms/domain';
import { cn, type KpiFilterValue } from '@/lib/utils';

interface KpiFilterStripProps {
  rooms: readonly RoomDoc[];
  bookings: readonly BookingDoc[];
  businessDate: string;
  activeFilter: KpiFilterValue;
  onFilterChange: (next: KpiFilterValue) => void;
}

export function KpiFilterStrip({
  rooms,
  bookings,
  businessDate,
  activeFilter,
  onFilterChange,
}: KpiFilterStripProps) {
  const kpis = deriveFrontDeskKpis(rooms, bookings, businessDate);

  const cards: Array<{
    id: Exclude<KpiFilterValue, 'all'>;
    label: string;
    value: string;
    dotClass: string;
  }> = [
    {
      id: 'vacant_ready',
      label: 'Vacant Ready',
      value: String(kpis.vacantReady),
      dotClass: 'bg-[#10B981] dark:bg-[#34D399]',
    },
    {
      id: 'occupied',
      label: 'Occupied',
      value: `${kpis.occupiedPct}%`,
      dotClass: 'bg-[#3B82F6] dark:bg-[#60A5FA]',
    },
    {
      id: 'arriving',
      label: 'Arriving Today',
      value: String(kpis.arrivingToday),
      dotClass: 'bg-[#F59E0B] dark:bg-[#FBBF24]',
    },
    {
      id: 'needs_attention',
      label: 'Needs Attention',
      value: String(kpis.needsAttention),
      dotClass: 'bg-[#F97316] dark:bg-[#FB923C]',
    },
  ];

  return (
    <section
      aria-label="Front desk key metrics"
      className="grid grid-cols-2 gap-3 lg:grid-cols-4"
    >
      {cards.map((card) => {
        const isActive = activeFilter === card.id;
        return (
          <button
            key={card.id}
            type="button"
            aria-pressed={isActive}
            onClick={() => onFilterChange(isActive ? 'all' : card.id)}
            className={cn(
              'flex flex-col items-start justify-between rounded-lg border p-4 text-left transition-[background-color,border-color,box-shadow,transform] duration-150 active:translate-y-px active:shadow-none focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
              isActive
                ? 'border-brand-ink bg-brand-soft ring-1 ring-brand-ink/30 shadow-sm'
                : 'border-border-strong bg-surface-subtle shadow-[inset_0_-1px_0_rgba(15,35,42,0.12),0_1px_2px_rgba(15,23,42,0.08)] hover:border-brand-ink hover:bg-surface hover:shadow-sm',
            )}
          >
            <span className="flex w-full items-center justify-between gap-2 text-xs font-semibold text-ink-muted">
              <span className="flex items-center gap-2">
                <span
                  className={cn('h-2 w-2 rounded-full', card.dotClass)}
                  aria-hidden="true"
                />
                <span>{card.label}</span>
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  'rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                  isActive
                    ? 'border-brand-hover bg-brand text-white'
                    : 'border-border-card bg-surface text-ink-muted',
                )}
              >
                {isActive ? 'Active' : 'Filter'}
              </span>
            </span>
            <span className="mt-2 text-2xl font-semibold text-ink tabular-nums">
              {card.value}
            </span>
          </button>
        );
      })}
    </section>
  );
}
