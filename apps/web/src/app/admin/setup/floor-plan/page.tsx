'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { BedDouble, Plus, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  FLOOR_ELEMENT_KINDS,
  PLACEMENT_TAGS,
  type FloorDoc,
  type FloorElement,
  type FloorElementKind,
  type FloorRoomBox,
  type PlacementTag,
} from '@hms/domain';
import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { hmsCallables } from '@/lib/callables';
import {
  cn,
  getErrorMessage,
  PLACEMENT_TAG_LABELS,
  snapToGrid,
} from '@/lib/utils';
import { StaffShell } from '@/components/shell/StaffShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

type SelectedTarget =
  | { kind: 'room'; id: string }
  | { kind: 'element'; id: string }
  | null;

export default function FloorPlanEditorPage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const liveData = usePropertyLive(
    propertyId,
    role,
    !loading && Boolean(user) && role !== 'housekeeping',
  );

  const [selectedFloorId, setSelectedFloorId] = useState<string>('');
  const [draft, setDraft] = useState<FloorDoc | null>(null);
  const [selected, setSelected] = useState<SelectedTarget>(null);
  const [saving, setSaving] = useState(false);

  const dragRef = useRef<{
    kind: 'room' | 'element';
    id: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    if (liveData.floors.length > 0 && !selectedFloorId) {
      setSelectedFloorId(liveData.floors[0]!.id);
    }
  }, [liveData.floors, selectedFloorId]);

  useEffect(() => {
    const source = liveData.floors.find((f) => f.id === selectedFloorId);
    if (source) {
      setDraft({
        ...source,
        rooms: source.rooms.map((r) => ({ ...r, placementTags: [...r.placementTags] })),
        elements: source.elements.map((e) => ({ ...e })),
      });
      setSelected(null);
    }
  }, [liveData.floors, selectedFloorId]);

  const canEdit = role === 'owner' || role === 'admin';
  const gridSize = draft?.gridSize ?? 20;
  const categoryNameById = useMemo(
    () => new Map(liveData.categories.map((c) => [c.id, c.name] as const)),
    [liveData.categories],
  );

  const selectedRoom: FloorRoomBox | null =
    selected?.kind === 'room' && draft
      ? draft.rooms.find((r) => r.roomId === selected.id) ?? null
      : null;

  const selectedElement: FloorElement | null =
    selected?.kind === 'element' && draft
      ? draft.elements.find((e) => e.id === selected.id) ?? null
      : null;

  const updateRoomBox = (
    roomId: string,
    updater: (box: FloorRoomBox) => FloorRoomBox,
  ) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            rooms: prev.rooms.map((r) => (r.roomId === roomId ? updater(r) : r)),
          }
        : prev,
    );
  };

  const updateElement = (
    elementId: string,
    updater: (el: FloorElement) => FloorElement,
  ) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            elements: prev.elements.map((e) => (e.id === elementId ? updater(e) : e)),
          }
        : prev,
    );
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const active = dragRef.current;
    if (!active || !draft) return;
    const dx = e.clientX - active.startClientX;
    const dy = e.clientY - active.startClientY;
    const nextX = snapToGrid(active.origX + dx, gridSize);
    const nextY = snapToGrid(active.origY + dy, gridSize);

    if (active.kind === 'room') {
      updateRoomBox(active.id, (r) => ({
        ...r,
        x: Math.min(draft.gridWidth - r.width, nextX),
        y: Math.min(draft.gridHeight - r.height, nextY),
      }));
    } else {
      updateElement(active.id, (el) => ({
        ...el,
        x: Math.min(draft.gridWidth - el.width, nextX),
        y: Math.min(draft.gridHeight - el.height, nextY),
      }));
    }
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const handleAddRoom = () => {
    if (!draft) return;
    const nextNum = `${draft.floorNumber}${(draft.rooms.length + 1)
      .toString()
      .padStart(2, '0')}`;
    const roomId = `room-${nextNum}`;
    if (draft.rooms.some((r) => r.roomId === roomId)) {
      toast.error(`Room ${roomId} already exists on this floor.`);
      return;
    }
    const defaultCat = liveData.categories[0]?.id ?? 'cat_standard';
    const newBox: FloorRoomBox = {
      roomId,
      roomNumber: nextNum,
      categoryId: defaultCat,
      x: 40,
      y: 40,
      width: 120,
      height: 80,
      placementTags: draft.floorNumber === 1 ? ['ground_floor'] : [],
    };
    setDraft({ ...draft, rooms: [...draft.rooms, newBox] });
    setSelected({ kind: 'room', id: roomId });
  };

  const handleAddElement = (kind: FloorElementKind) => {
    if (!draft) return;
    const id = `el-${kind}-${Date.now().toString(36)}`;
    const newEl: FloorElement = {
      id,
      kind,
      label: kind.replace('_', ' '),
      x: 40,
      y: 220,
      width: kind === 'hallway' ? 240 : kind === 'connecting_door' ? 20 : 100,
      height: kind === 'hallway' ? 40 : kind === 'connecting_door' ? 40 : 60,
    };
    setDraft({ ...draft, elements: [...draft.elements, newEl] });
    setSelected({ kind: 'element', id });
  };

  const handleDeleteSelected = () => {
    if (!draft || !selected) return;
    if (selected.kind === 'room') {
      setDraft({
        ...draft,
        rooms: draft.rooms.filter((r) => r.roomId !== selected.id),
      });
    } else {
      setDraft({
        ...draft,
        elements: draft.elements.filter((e) => e.id !== selected.id),
      });
    }
    setSelected(null);
  };

  const handleSave = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const res = await hmsCallables.saveFloorPlan({
        propertyId,
        floorId: draft.id,
        floorNumber: draft.floorNumber,
        name: draft.name,
        gridWidth: draft.gridWidth,
        gridHeight: draft.gridHeight,
        gridSize: draft.gridSize,
        rooms: draft.rooms,
        elements: draft.elements,
      });
      try {
        await fetch('/api/public/storefront/revalidate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ propertyId }),
        });
      } catch {
        // non-fatal cache refresh
      }
      toast.success(`Saved ${draft.name} (${res.roomCount} rooms).`);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleRoomTag = (tag: PlacementTag) => {
    if (!selectedRoom) return;
    updateRoomBox(selectedRoom.roomId, (r) => ({
      ...r,
      placementTags: r.placementTags.includes(tag)
        ? r.placementTags.filter((t) => t !== tag)
        : [...r.placementTags, tag],
    }));
  };

  return (
    <StaffShell liveData={liveData}>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-ink">
              Floor-Plan Editor
            </h1>
            <p className="text-sm text-ink-muted">
              Snap-to-<span className="tabular-nums">{gridSize}px</span> spatial layout for rooms, stairs, elevators, hallways, and connecting doors.
            </p>
          </div>
          {canEdit ? (
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/admin/setup/categories"
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-surface-subtle px-3.5 text-xs font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.08)] transition-[background-color,border-color,transform] duration-150 hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px"
              >
                <BedDouble className="h-4 w-4" aria-hidden="true" />
                <span>Manage Categories</span>
              </Link>
              <Button
                variant="primary"
                size="md"
                disabled={!draft || saving}
                onClick={() => void handleSave()}
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>{saving ? 'Saving Floor Plan...' : 'Save Floor Plan'}</span>
              </Button>
            </div>
          ) : null}
        </div>

        {!canEdit ? (
          <div
            role="alert"
            className="rounded-lg border border-[#D97706] bg-[#FFFBEB] p-4 text-sm text-[#92400E] dark:border-[#FBBF24] dark:bg-[#78350F] dark:text-[#FDE68A]"
          >
            Owner or Admin role is required to edit and save floor plans.
          </div>
        ) : null}

        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border-card bg-surface p-3">
          <div className="w-full sm:w-56">
            <Label htmlFor="editor-floor-select" className="sr-only">
              Select Floor
            </Label>
            <Select
              id="editor-floor-select"
              value={selectedFloorId}
              onChange={(e) => setSelectedFloorId(e.target.value)}
            >
              {liveData.floors.map((f) => (
                <option key={f.id} value={f.id}>
                  Floor {f.floorNumber}: {f.name}
                </option>
              ))}
            </Select>
          </div>

          <Button
            variant="secondary"
            size="sm"
            disabled={!canEdit || !draft}
            onClick={handleAddRoom}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Room</span>
          </Button>

          {FLOOR_ELEMENT_KINDS.map((kind) => (
            <Button
              key={kind}
              variant="secondary"
              size="sm"
              disabled={!canEdit || !draft}
              onClick={() => handleAddElement(kind)}
            >
              + {kind.replace('_', ' ')}
            </Button>
          ))}
        </div>

        {draft ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* SVG Editor Canvas */}
            <div className="lg:col-span-2 overflow-x-auto rounded-lg border border-border-card bg-surface p-3">
              <svg
                viewBox={`0 0 ${draft.gridWidth} ${draft.gridHeight}`}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={handlePointerUp}
                className="h-auto min-w-[640px] w-full rounded border border-border-card bg-canvas select-none"
                aria-label={`Editable floor canvas for Floor ${draft.floorNumber}`}
              >
                <defs>
                  <pattern
                    id="editor-grid"
                    width={gridSize}
                    height={gridSize}
                    patternUnits="userSpaceOnUse"
                  >
                    <path
                      d={`M ${gridSize} 0 L 0 0 0 ${gridSize}`}
                      fill="none"
                      stroke="var(--hms-svg-grid)"
                      strokeWidth="0.75"
                    />
                  </pattern>
                </defs>
                <rect
                  width={draft.gridWidth}
                  height={draft.gridHeight}
                  fill="url(#editor-grid)"
                />

                {draft.elements.map((el) => {
                  const isSel =
                    selected?.kind === 'element' && selected.id === el.id;
                  return (
                    <g
                      key={el.id}
                      role="button"
                      tabIndex={0}
                      aria-label={`Element ${el.kind} ${el.label || el.kind}`}
                      onClick={() => setSelected({ kind: 'element', id: el.id })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelected({ kind: 'element', id: el.id });
                        }
                      }}
                      onPointerDown={(e) => {
                        if (!canEdit) return;
                        setSelected({ kind: 'element', id: el.id });
                        dragRef.current = {
                          kind: 'element',
                          id: el.id,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          origX: el.x,
                          origY: el.y,
                        };
                      }}
                      style={{ cursor: canEdit ? 'move' : 'pointer' }}
                    >
                      <g aria-hidden="true">
                        <rect
                          x={el.x}
                          y={el.y}
                          width={el.width}
                          height={el.height}
                          rx={4}
                          fill="var(--hms-svg-element)"
                          stroke={
                            isSel
                              ? 'var(--hms-brand-ink)'
                              : 'var(--hms-svg-element-stroke)'
                          }
                          strokeWidth={isSel ? 2.5 : 1}
                        />
                        <text
                          x={el.x + el.width / 2}
                          y={el.y + el.height / 2 + 4}
                          textAnchor="middle"
                          fontSize="11"
                          fill="var(--hms-svg-text)"
                        >
                          {el.label || el.kind}
                        </text>
                      </g>
                    </g>
                  );
                })}

                {draft.rooms.map((room) => {
                  const isSel =
                    selected?.kind === 'room' && selected.id === room.roomId;
                  const categoryLabel =
                    categoryNameById.get(room.categoryId) ?? room.categoryId;
                  return (
                    <g
                      key={room.roomId}
                      role="button"
                      tabIndex={0}
                      aria-label={`Room box ${room.roomNumber} ${categoryLabel}`}
                      onClick={() => setSelected({ kind: 'room', id: room.roomId })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelected({ kind: 'room', id: room.roomId });
                        }
                      }}
                      onPointerDown={(e) => {
                        if (!canEdit) return;
                        setSelected({ kind: 'room', id: room.roomId });
                        dragRef.current = {
                          kind: 'room',
                          id: room.roomId,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          origX: room.x,
                          origY: room.y,
                        };
                      }}
                      style={{ cursor: canEdit ? 'move' : 'pointer' }}
                    >
                      <g aria-hidden="true">
                        <rect
                          x={room.x}
                          y={room.y}
                          width={room.width}
                          height={room.height}
                          rx={8}
                          fill="var(--hms-surface)"
                          stroke={
                            isSel
                              ? 'var(--hms-brand-ink)'
                              : 'var(--hms-status-vacant-stroke)'
                          }
                          strokeWidth={isSel ? 2.5 : 1.5}
                        />
                        <text
                          x={room.x + 10}
                          y={room.y + 22}
                          fontSize="14"
                          fontWeight="700"
                          fill="var(--hms-svg-text)"
                          className="tabular-nums"
                        >
                          {room.roomNumber}
                        </text>
                        {' '}
                        <text
                          x={room.x + 10}
                          y={room.y + 40}
                          fontSize="11"
                          fill="var(--hms-svg-text-muted)"
                        >
                          {categoryLabel}
                        </text>
                      </g>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Inspector Panel */}
            <div className="rounded-lg border border-border-card bg-surface p-4 space-y-4">
              <h2 className="text-sm font-semibold text-ink">
                Properties Inspector
              </h2>

              {selectedRoom ? (
                <div className="space-y-3">
                  <div>
                    <Label htmlFor="ed-room-num">Room Number</Label>
                    <Input
                      id="ed-room-num"
                      value={selectedRoom.roomNumber}
                      disabled={!canEdit}
                      onChange={(e) =>
                        updateRoomBox(selectedRoom.roomId, (r) => ({
                          ...r,
                          roomNumber: e.target.value,
                        }))
                      }
                      className="mt-1 tabular-nums"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="ed-room-cat">Category</Label>
                      {canEdit ? (
                        <Link
                          href="/admin/setup/categories"
                          className="text-xs font-semibold text-brand-ink hover:underline"
                        >
                          Customize categories
                        </Link>
                      ) : null}
                    </div>
                    <Select
                      id="ed-room-cat"
                      wrapperClassName="mt-1"
                      value={selectedRoom.categoryId}
                      disabled={!canEdit}
                      onChange={(e) =>
                        updateRoomBox(selectedRoom.roomId, (r) => ({
                          ...r,
                          categoryId: e.target.value,
                        }))
                      }
                    >
                      {liveData.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label htmlFor="ed-room-x">X (px)</Label>
                      <Input
                        id="ed-room-x"
                        type="number"
                        step={gridSize}
                        min={0}
                        value={selectedRoom.x}
                        disabled={!canEdit}
                        onChange={(e) =>
                          updateRoomBox(selectedRoom.roomId, (r) => ({
                            ...r,
                            x: snapToGrid(Number(e.target.value) || 0, gridSize),
                          }))
                        }
                        className="mt-1 tabular-nums"
                      />
                    </div>
                    <div>
                      <Label htmlFor="ed-room-y">Y (px)</Label>
                      <Input
                        id="ed-room-y"
                        type="number"
                        step={gridSize}
                        min={0}
                        value={selectedRoom.y}
                        disabled={!canEdit}
                        onChange={(e) =>
                          updateRoomBox(selectedRoom.roomId, (r) => ({
                            ...r,
                            y: snapToGrid(Number(e.target.value) || 0, gridSize),
                          }))
                        }
                        className="mt-1 tabular-nums"
                      />
                    </div>
                    <div>
                      <Label htmlFor="ed-room-w">Width (px)</Label>
                      <Input
                        id="ed-room-w"
                        type="number"
                        step={gridSize}
                        min={60}
                        value={selectedRoom.width}
                        disabled={!canEdit}
                        onChange={(e) =>
                          updateRoomBox(selectedRoom.roomId, (r) => ({
                            ...r,
                            width: Math.max(
                              60,
                              snapToGrid(Number(e.target.value) || 60, gridSize),
                            ),
                          }))
                        }
                        className="mt-1 tabular-nums"
                      />
                    </div>
                    <div>
                      <Label htmlFor="ed-room-h">Height (px)</Label>
                      <Input
                        id="ed-room-h"
                        type="number"
                        step={gridSize}
                        min={60}
                        value={selectedRoom.height}
                        disabled={!canEdit}
                        onChange={(e) =>
                          updateRoomBox(selectedRoom.roomId, (r) => ({
                            ...r,
                            height: Math.max(
                              60,
                              snapToGrid(Number(e.target.value) || 60, gridSize),
                            ),
                          }))
                        }
                        className="mt-1 tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <span className="text-xs font-medium text-ink">
                      Placement Tags
                    </span>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {PLACEMENT_TAGS.map((tag) => {
                        const active = selectedRoom.placementTags.includes(tag);
                        return (
                          <button
                            key={tag}
                            type="button"
                            disabled={!canEdit}
                            aria-pressed={active}
                            onClick={() => toggleRoomTag(tag)}
                            className={cn(
                              'rounded-full border px-3 py-1 text-xs font-semibold shadow-xs transition-[background-color,border-color,box-shadow,transform] active:translate-y-px focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer disabled:opacity-50',
                              active
                                ? 'border-brand-hover bg-brand text-white'
                                : 'border-border-strong bg-surface-subtle text-ink hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink',
                            )}
                          >
                            {PLACEMENT_TAG_LABELS[tag]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {canEdit ? (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={handleDeleteSelected}
                      className="w-full"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Remove Room Box</span>
                    </Button>
                  ) : null}
                </div>
              ) : selectedElement ? (
                <div className="space-y-3">
                  <div>
                    <Label htmlFor="ed-el-label">Label</Label>
                    <Input
                      id="ed-el-label"
                      value={selectedElement.label ?? ''}
                      disabled={!canEdit}
                      onChange={(e) =>
                        updateElement(selectedElement.id, (el) => ({
                          ...el,
                          label: e.target.value,
                        }))
                      }
                      className="mt-1"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label htmlFor="ed-el-x">X (px)</Label>
                      <Input
                        id="ed-el-x"
                        type="number"
                        step={gridSize}
                        min={0}
                        value={selectedElement.x}
                        disabled={!canEdit}
                        onChange={(e) =>
                          updateElement(selectedElement.id, (el) => ({
                            ...el,
                            x: snapToGrid(Number(e.target.value) || 0, gridSize),
                          }))
                        }
                        className="mt-1 tabular-nums"
                      />
                    </div>
                    <div>
                      <Label htmlFor="ed-el-y">Y (px)</Label>
                      <Input
                        id="ed-el-y"
                        type="number"
                        step={gridSize}
                        min={0}
                        value={selectedElement.y}
                        disabled={!canEdit}
                        onChange={(e) =>
                          updateElement(selectedElement.id, (el) => ({
                            ...el,
                            y: snapToGrid(Number(e.target.value) || 0, gridSize),
                          }))
                        }
                        className="mt-1 tabular-nums"
                      />
                    </div>
                  </div>
                  {canEdit ? (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={handleDeleteSelected}
                      className="w-full"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Remove Element</span>
                    </Button>
                  ) : null}
                </div>
              ) : (
                <p className="text-xs text-ink-muted">
                  Click or drag any room box or structural element on the grid to inspect or edit coordinates.
                </p>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </StaffShell>
  );
}
