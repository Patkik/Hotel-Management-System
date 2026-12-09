'use client';

import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from '@tanstack/react-table';
import { toast } from 'sonner';
import {
  addDays,
  buildHousekeepingTurnaroundRows,
  type HousekeepingStatus,
  type HousekeepingTurnaroundRow,
  type RoomDoc,
} from '@hms/domain';
import {
  ArrowUpDown,
  ClipboardCheck,
  History,
  UserCheck,
  Wrench,
} from 'lucide-react';
import {
  propertyQueryKeys,
  usePropertyLive,
  type LivePropertyData,
} from '@/hooks/usePropertyLive';
import { hmsCallables } from '@/lib/callables';
import { cn, getErrorMessage } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { HousekeepingOpsExtensions } from './HousekeepingOpsExtensions';

type StatusFilter = 'all' | HousekeepingStatus;

interface HousekeepingAdminClientProps {
  propertyId: string;
  liveData?: LivePropertyData;
}

const HOUSEKEEPER_ROSTER: Array<{ uid: string; label: string }> = [
  { uid: 'hk_demo_ana', label: 'Ana Santos (Housekeeping AM)' },
  { uid: 'hk_demo_ben', label: 'Ben Reyes (Housekeeping PM)' },
  { uid: 'hk_demo_carla', label: 'Carla Mendoza (Housekeeping Floater)' },
];

type BadgeVariant = NonNullable<React.ComponentProps<typeof Badge>['variant']>;

const STATUS_BADGE_MAP: Record<
  HousekeepingStatus,
  { label: string; variant: BadgeVariant }
> = {
  dirty: { label: 'Dirty', variant: 'warning' },
  cleaning: { label: 'Cleaning', variant: 'brand' },
  ready: { label: 'Ready', variant: 'success' },
  out_of_order: { label: 'Out of Order', variant: 'danger' },
};

const columnHelper = createColumnHelper<HousekeepingTurnaroundRow>();

function formatTimestamp(ms: number | null): string {
  if (ms === null) return '—';
  return new Date(ms).toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function HousekeepingAdminClient({
  propertyId,
  liveData: providedLiveData,
}: HousekeepingAdminClientProps) {
  const queryClient = useQueryClient();
  const internalLiveData = usePropertyLive(propertyId, 'front_desk', !providedLiveData);
  const liveData = providedLiveData ?? internalLiveData;

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [assigneeUid, setAssigneeUid] = useState<string>('hk_demo_ana');
  const [assigning, setAssigning] = useState(false);
  const [busyRoomId, setBusyRoomId] = useState<string | null>(null);

  // Maintenance OOO Drawer state
  const [maintenanceTarget, setMaintenanceTarget] =
    useState<HousekeepingTurnaroundRow | null>(null);
  const [blockCheckIn, setBlockCheckIn] = useState<string>('');
  const [blockCheckOut, setBlockCheckOut] = useState<string>('');
  const [blockNotes, setBlockNotes] = useState<string>('');
  const [savingBlock, setSavingBlock] = useState(false);

  const businessDate = liveData.property?.businessDate ?? '2026-12-08';

  const rushRoomIds = useMemo(() => {
    const ids = new Set<string>();
    for (const sched of liveData.roomSchedules) {
      if (
        sched.dateKey === businessDate &&
        sched.lockType === 'booking' &&
        sched.status === 'confirmed'
      ) {
        ids.add(sched.roomId);
      }
    }
    for (const b of liveData.bookings) {
      if (
        b.roomId &&
        b.checkIn === businessDate &&
        (b.status === 'confirmed' || b.status === 'pending_payment')
      ) {
        ids.add(b.roomId);
      }
    }
    return ids;
  }, [businessDate, liveData.bookings, liveData.roomSchedules]);

  const allRows = useMemo(
    () =>
      buildHousekeepingTurnaroundRows({
        rooms: liveData.rooms,
        categories: liveData.categories,
        roomSchedules: liveData.roomSchedules,
        rushRoomIds,
        businessDate,
      }),
    [businessDate, liveData.categories, liveData.roomSchedules, liveData.rooms, rushRoomIds],
  );

  const kpiCounts = useMemo(() => {
    const counts = {
      all: allRows.length,
      dirty: 0,
      cleaning: 0,
      ready: 0,
      out_of_order: 0,
    };
    for (const row of allRows) {
      counts[row.housekeepingStatus] += 1;
    }
    return counts;
  }, [allRows]);

  const filteredRows = useMemo(
    () =>
      statusFilter === 'all'
        ? allRows
        : allRows.filter((row) => row.housekeepingStatus === statusFilter),
    [allRows, statusFilter],
  );

  const rosterOptions = useMemo(() => {
    const seen = new Set(HOUSEKEEPER_ROSTER.map((r) => r.uid));
    const merged = [...HOUSEKEEPER_ROSTER];
    for (const room of liveData.rooms) {
      if (room.assignedHousekeeperUid && !seen.has(room.assignedHousekeeperUid)) {
        seen.add(room.assignedHousekeeperUid);
        merged.push({
          uid: room.assignedHousekeeperUid,
          label: room.assignedHousekeeperUid,
        });
      }
    }
    return merged;
  }, [liveData.rooms]);

  const rosterLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of rosterOptions) {
      map.set(item.uid, item.label);
    }
    return map;
  }, [rosterOptions]);

  const selectedRoomIds = useMemo(
    () =>
      filteredRows
        .filter((r) => selectedIds[r.roomId])
        .map((r) => r.roomId),
    [filteredRows, selectedIds],
  );

  const allVisibleSelected =
    filteredRows.length > 0 && selectedRoomIds.length === filteredRows.length;

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = { ...prev };
      const target = !allVisibleSelected;
      for (const row of filteredRows) {
        next[row.roomId] = target;
      }
      return next;
    });
  };

  const handleBulkAssign = async () => {
    if (selectedRoomIds.length === 0) return;
    setAssigning(true);
    const targetUid = assigneeUid.trim().length > 0 ? assigneeUid.trim() : null;
    const roomsKey = propertyQueryKeys.rooms(propertyId);
    const previous = queryClient.getQueryData<RoomDoc[]>(roomsKey) ?? liveData.rooms;
    const targetSet = new Set(selectedRoomIds);

    queryClient.setQueryData<RoomDoc[]>(roomsKey, (old) =>
      (old ?? previous).map((r) =>
        targetSet.has(r.id) ? { ...r, assignedHousekeeperUid: targetUid } : r,
      ),
    );

    try {
      await hmsCallables.assignHousekeeperRooms({
        propertyId,
        roomIds: selectedRoomIds,
        housekeeperUid: targetUid,
        idempotencyKey: crypto.randomUUID(),
      });
      setSelectedIds({});
      toast.success(
        targetUid
          ? `Assigned ${selectedRoomIds.length} room(s) to ${rosterLabelMap.get(targetUid) ?? targetUid}.`
          : `Unassigned ${selectedRoomIds.length} room(s).`,
      );
    } catch (err) {
      queryClient.setQueryData(roomsKey, previous);
      toast.error(getErrorMessage(err));
    } finally {
      setAssigning(false);
    }
  };

  const openMaintenanceSheet = (row: HousekeepingTurnaroundRow) => {
    setMaintenanceTarget(row);
    setBlockCheckIn(row.activeBlockRange?.checkIn ?? businessDate);
    setBlockCheckOut(row.activeBlockRange?.checkOut ?? addDays(businessDate, 1));
    setBlockNotes(row.notes ?? '');
  };

  const handleSubmitMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!maintenanceTarget) return;
    setSavingBlock(true);
    const trimmedNotes = blockNotes.trim();
    try {
      const res = await hmsCallables.setRoomMaintenanceBlock({
        propertyId,
        roomId: maintenanceTarget.roomId,
        checkIn: blockCheckIn,
        checkOut: blockCheckOut,
        ...(trimmedNotes.length > 0 ? { notes: trimmedNotes } : {}),
        idempotencyKey: crypto.randomUUID(),
      });
      toast.success(
        `Room ${maintenanceTarget.roomNumber} blocked Out of Order for ${res.nightsBlocked} night(s).`,
      );
      setMaintenanceTarget(null);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSavingBlock(false);
    }
  };

  const handleClearOoo = async (row: HousekeepingTurnaroundRow) => {
    setBusyRoomId(row.roomId);
    try {
      await hmsCallables.clearRoomMaintenanceBlock({
        propertyId,
        roomId: row.roomId,
        targetStatus: 'dirty',
        idempotencyKey: crypto.randomUUID(),
      });
      toast.success(`Cleared maintenance block for Room ${row.roomNumber}.`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusyRoomId(null);
    }
  };

  const columns = useMemo(
    () => [
      columnHelper.display({
        id: 'select',
        header: () => (
          <input
            type="checkbox"
            aria-label="Select all visible rooms"
            checked={allVisibleSelected}
            onChange={toggleSelectAllVisible}
            className="h-4 w-4 rounded border-border-strong text-brand-ink cursor-pointer"
          />
        ),
        cell: ({ row }) => (
          <input
            type="checkbox"
            aria-label={`Select room ${row.original.roomNumber}`}
            checked={Boolean(selectedIds[row.original.roomId])}
            onChange={(e) =>
              setSelectedIds((prev) => ({
                ...prev,
                [row.original.roomId]: e.target.checked,
              }))
            }
            className="h-4 w-4 rounded border-border-strong text-brand-ink cursor-pointer"
          />
        ),
      }),
      columnHelper.accessor('roomNumber', {
        header: 'Room',
        cell: (info) => {
          const row = info.row.original;
          return (
            <div className="flex items-center gap-2">
              <span className="font-semibold text-ink tabular-nums">
                {row.roomNumber}
              </span>
              <span className="text-xs text-ink-muted tabular-nums">
                F{row.floorNumber}
              </span>
              {row.isRush && (
                <Badge variant="danger">Rush</Badge>
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor('categoryName', {
        header: 'Category',
        cell: (info) => (
          <span className="text-sm text-ink">{info.getValue()}</span>
        ),
      }),
      columnHelper.accessor('housekeepingStatus', {
        header: 'Status',
        cell: (info) => {
          const meta = STATUS_BADGE_MAP[info.getValue()];
          return <Badge variant={meta.variant}>{meta.label}</Badge>;
        },
      }),
      columnHelper.accessor('assignedHousekeeperUid', {
        header: 'Assigned To',
        cell: (info) => {
          const uid = info.getValue();
          if (!uid) {
            return <span className="text-xs text-ink-muted">Unassigned</span>;
          }
          return (
            <span className="text-xs font-medium text-ink">
              {rosterLabelMap.get(uid) ?? uid}
            </span>
          );
        },
      }),
      columnHelper.display({
        id: 'maintenanceNotes',
        header: 'Maintenance / Notes',
        cell: ({ row }) => {
          const { activeBlockRange, notes } = row.original;
          if (!activeBlockRange && !notes) {
            return <span className="text-xs text-ink-placeholder">—</span>;
          }
          return (
            <div className="space-y-0.5 text-xs">
              {activeBlockRange && (
                <p className="font-medium text-[#991B1B] dark:text-[#FCA5A5] tabular-nums">
                  OOO {activeBlockRange.checkIn} to {activeBlockRange.checkOut}
                </p>
              )}
              {notes && <p className="text-ink-muted">{notes}</p>}
            </div>
          );
        },
      }),
      columnHelper.accessor('updatedAtMs', {
        header: 'Last Update',
        cell: (info) => {
          const row = info.row.original;
          return (
            <div className="text-xs text-ink-muted tabular-nums">
              <div>{formatTimestamp(info.getValue())}</div>
              {row.updatedBy && (
                <div className="text-[11px] text-ink-muted">{row.updatedBy}</div>
              )}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: 'actions',
        header: 'Actions',
        cell: ({ row }) => {
          const item = row.original;
          if (item.housekeepingStatus === 'out_of_order') {
            return (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={busyRoomId === item.roomId}
                onClick={() => handleClearOoo(item)}
              >
                {busyRoomId === item.roomId ? 'Clearing...' : 'Clear OOO'}
              </Button>
            );
          }
          return (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => openMaintenanceSheet(item)}
            >
              Schedule Maintenance
            </Button>
          );
        },
      }),
    ],
    [allVisibleSelected, busyRoomId, rosterLabelMap, selectedIds],
  );

  const table = useReactTable({
    data: filteredRows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const housekeepingAudits = useMemo(
    () =>
      liveData.auditLogs.filter((entry) =>
        entry.action.startsWith('housekeeping.'),
      ),
    [liveData.auditLogs],
  );

  const kpiCards: Array<{ key: StatusFilter; label: string; count: number }> = [
    { key: 'all', label: 'All Rooms', count: kpiCounts.all },
    { key: 'dirty', label: 'Dirty', count: kpiCounts.dirty },
    { key: 'cleaning', label: 'Cleaning', count: kpiCounts.cleaning },
    { key: 'ready', label: 'Ready', count: kpiCounts.ready },
    { key: 'out_of_order', label: 'Out of Order', count: kpiCounts.out_of_order },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">
            Housekeeping Operations &amp; Maintenance
          </h1>
          <p className="text-sm text-ink-muted">
            Assign turnaround rooms to attendants, review timestamps, and manage Out of Order inventory blocks.
          </p>
        </div>
      </div>

      {/* KPI Filter Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {kpiCards.map((card) => {
          const active = statusFilter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => setStatusFilter(card.key)}
              aria-pressed={active}
              className={cn(
                'flex flex-col rounded-lg border px-4 py-3 text-left transition-[background-color,border-color,box-shadow,transform] duration-150 active:translate-y-px active:shadow-none focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
                active
                  ? 'border-brand-ink bg-brand-soft ring-1 ring-brand-ink/30 shadow-sm'
                  : 'border-border-strong bg-surface-subtle shadow-[inset_0_-1px_0_rgba(15,35,42,0.12),0_1px_2px_rgba(15,23,42,0.08)] hover:border-brand-ink hover:bg-surface hover:shadow-sm',
              )}
            >
              <span className="flex w-full items-center justify-between gap-2 text-xs font-semibold text-ink-muted">
                <span>{card.label}</span>
                <span
                  aria-hidden="true"
                  className={cn(
                    'rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                    active
                      ? 'border-brand-hover bg-brand text-white'
                      : 'border-border-card bg-surface text-ink-muted',
                  )}
                >
                  {active ? 'Active' : 'Filter'}
                </span>
              </span>
              <span className="mt-1 text-2xl font-semibold text-ink tabular-nums">
                {card.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Bulk Housekeeper Assignment Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-card bg-surface px-4 py-3">
        <div className="flex items-center gap-2 text-sm text-ink">
          <UserCheck className="h-4 w-4 text-brand-ink" aria-hidden="true" />
          <span className="font-medium tabular-nums">
            {selectedRoomIds.length} room(s) selected
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor="assign-housekeeper-select"
            className="text-xs font-medium text-ink-muted"
          >
            Assign housekeeper
          </label>
          <div className="w-full sm:w-64">
            <Select
              id="assign-housekeeper-select"
              value={assigneeUid}
              onChange={(e) => setAssigneeUid(e.target.value)}
            >
              <option value="">Unassigned</option>
              {rosterOptions.map((item) => (
                <option key={item.uid} value={item.uid}>
                  {item.label}
                </option>
              ))}
            </Select>
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={selectedRoomIds.length === 0 || assigning}
            onClick={handleBulkAssign}
          >
            {assigning ? 'Assigning...' : 'Assign Selected'}
          </Button>
        </div>
      </div>

      {/* Room Turnaround Audit Table */}
      <div className="overflow-hidden rounded-lg border border-border-card bg-surface">
        <div className="flex items-center gap-2 border-b border-border-divider px-4 py-3">
          <ClipboardCheck className="h-4 w-4 text-brand-ink" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">
            Room Turnaround Board
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-border-divider text-left text-sm">
            <thead className="bg-surface-subtle text-xs font-semibold uppercase tracking-wide text-ink-muted">
              {table.getHeaderGroups().map((headerGroup) => (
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
                            <ArrowUpDown className="h-3 w-3" aria-hidden="true" />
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
              {table.getRowModel().rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="px-4 py-8 text-center text-sm text-ink-muted"
                  >
                    No rooms match the current filter.
                  </td>
                </tr>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <tr key={row.id} className="hover:bg-surface-subtle/60">
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3 align-middle">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Wave C: LPT Auto-Balancer, Supervisor QA, Minibar, Work Orders & Lost/Found */}
      <HousekeepingOpsExtensions
        propertyId={propertyId}
        rooms={liveData.rooms}
        bookings={liveData.bookings}
        housekeeperUids={HOUSEKEEPER_ROSTER.map((h) => h.uid)}
        enableLive={!providedLiveData}
      />

      {/* Recent Housekeeping & Maintenance Audit Feed */}
      <div className="rounded-lg border border-border-card bg-surface">
        <div className="flex items-center gap-2 border-b border-border-divider px-4 py-3">
          <History className="h-4 w-4 text-brand-ink" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-ink">
            Housekeeping &amp; Maintenance Audit Log
          </h2>
        </div>
        {housekeepingAudits.length === 0 ? (
          <p className="px-4 py-6 text-sm text-ink-muted">
            No housekeeping assignment or maintenance audit entries recorded yet.
          </p>
        ) : (
          <ul className="divide-y divide-border-divider">
            {housekeepingAudits.slice(0, 10).map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <span className="font-mono font-semibold text-ink break-all">
                    {entry.action}
                  </span>
                  <p className="text-ink-muted break-all">
                    {entry.targetPath} · Actor: {entry.actorUid} ({entry.actorRole})
                  </p>
                </div>
                <span className="text-ink-muted tabular-nums">
                  {entry.createdAt &&
                  typeof entry.createdAt === 'object' &&
                  'toMillis' in entry.createdAt &&
                  typeof entry.createdAt.toMillis === 'function'
                    ? formatTimestamp(entry.createdAt.toMillis())
                    : entry.createdAt instanceof Date
                      ? formatTimestamp(entry.createdAt.getTime())
                      : 'Recent'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Schedule Out-of-Order Maintenance Sheet */}
      <Sheet
        open={Boolean(maintenanceTarget)}
        onOpenChange={(open) => {
          if (!open) setMaintenanceTarget(null);
        }}
      >
        <SheetContent>
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-brand-ink" aria-hidden="true" />
              Schedule Room Maintenance (OOO)
            </SheetTitle>
            <SheetDescription>
              {maintenanceTarget
                ? `Block Room ${maintenanceTarget.roomNumber} (${maintenanceTarget.categoryName}) from online & walk-in sale across the selected nights.`
                : 'Select dates to block room inventory.'}
            </SheetDescription>
          </SheetHeader>

          <form onSubmit={handleSubmitMaintenance} className="space-y-4 p-6">
            <div>
              <label
                htmlFor="ooo-start-date"
                className="block text-xs font-medium text-ink"
              >
                Start Date
              </label>
              <Input
                id="ooo-start-date"
                type="date"
                required
                value={blockCheckIn}
                onChange={(e) => setBlockCheckIn(e.target.value)}
                className="mt-1 tabular-nums"
              />
            </div>

            <div>
              <label
                htmlFor="ooo-end-date"
                className="block text-xs font-medium text-ink"
              >
                End Date
              </label>
              <Input
                id="ooo-end-date"
                type="date"
                required
                value={blockCheckOut}
                onChange={(e) => setBlockCheckOut(e.target.value)}
                className="mt-1 tabular-nums"
              />
            </div>

            <div>
              <label
                htmlFor="ooo-notes"
                className="block text-xs font-medium text-ink"
              >
                Maintenance Notes
              </label>
              <textarea
                id="ooo-notes"
                rows={3}
                value={blockNotes}
                onChange={(e) => setBlockNotes(e.target.value)}
                placeholder="e.g., AC compressor servicing, plumbing inspection"
                className="mt-1 w-full rounded-md border border-border-strong bg-surface p-3 text-sm text-ink placeholder:text-ink-placeholder focus-visible:outline-2 focus-visible:outline-brand-ink"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setMaintenanceTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={savingBlock}>
                {savingBlock ? 'Saving...' : 'Confirm Maintenance Block'}
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
