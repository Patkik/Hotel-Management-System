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
      dotClass: 'bg-[#10B981]',
    },
    {
      id: 'occupied',
      label: 'Occupied',
      value: `${kpis.occupiedPct}%`,
      dotClass: 'bg-[#3B82F6]',
    },
    {
      id: 'arriving',
      label: 'Arriving Today',
      value: String(kpis.arrivingToday),
      dotClass: 'bg-[#F59E0B]',
    },
    {
      id: 'needs_attention',
      label: 'Needs Attention',
      value: String(kpis.needsAttention),
      dotClass: 'bg-[#F97316]',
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
              'flex flex-col items-start justify-between rounded-lg border bg-white p-4 text-left transition-colors cursor-pointer',
              isActive
                ? 'border-[#0F4C5C] bg-[#E6F0F2]/40'
                : 'border-[#E5E7EB] hover:border-[#D1D5DB]',
            )}
          >
            <span className="flex items-center gap-2 text-xs font-medium text-[#4B5563]">
              <span
                className={cn('h-2 w-2 rounded-full', card.dotClass)}
                aria-hidden="true"
              />
              <span>{card.label}</span>
            </span>
            <span className="mt-2 text-2xl font-semibold text-[#111827] tabular-nums">
              {card.value}
            </span>
          </button>
        );
      })}
    </section>
  );
}
