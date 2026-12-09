'use client';

import React from 'react';
import {
  deriveBoardStatus,
  type BookingDoc,
  type FloorDoc,
  type FloorElement,
  type PlacementTag,
  type RoomCategoryDoc,
  type RoomDoc,
} from '@hms/domain';
import { BOARD_STATUS_META, findActiveRoomBooking, surnameFromFullName } from '@/lib/utils';

interface FloorPlanMapProps {
  floor: FloorDoc | undefined;
  rooms: readonly RoomDoc[];
  filteredRoomIds: ReadonlySet<string>;
  categories: readonly RoomCategoryDoc[];
  bookings: readonly BookingDoc[];
  businessDate: string;
  onSelectRoom: (roomId: string) => void;
}

const SHORT_TAG: Record<PlacementTag, string> = {
  ground_floor: 'GF',
  near_elevator: 'EL',
  quiet: 'Q',
  street_side: 'ST',
};

function renderElementLabel(el: FloorElement): string {
  if (el.label && el.label.trim().length > 0) return el.label;
  switch (el.kind) {
    case 'stairs':
      return 'Stairs';
    case 'elevator':
      return 'Elevator';
    case 'hallway':
      return 'Hallway';
    case 'connecting_door':
      return 'Door';
    case 'lobby':
      return 'Lobby';
  }
}

export function FloorPlanMap({
  floor,
  rooms,
  filteredRoomIds,
  categories,
  bookings,
  businessDate,
  onSelectRoom,
}: FloorPlanMapProps) {
  if (!floor) {
    return (
      <div className="flex h-72 items-center justify-center rounded-lg border border-border-card bg-surface p-6 text-sm text-ink-muted">
        No floor plan configured for this property yet.
      </div>
    );
  }

  const roomMap = new Map(rooms.map((r) => [r.id, r]));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const gridSize = floor.gridSize || 20;

  return (
    <div className="rounded-lg border border-border-card bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-ink">
            Floor <span className="tabular-nums">{floor.floorNumber}</span>: {floor.name}
          </h2>
          <p className="text-xs text-ink-muted">
            Select any room box to view guest details, update housekeeping, or book.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
          <span>Tags: GF Ground Floor · EL Near Elevator · Q Quiet · ST Street Side</span>
        </div>
      </div>

      <div className="overflow-x-auto rounded-md border border-border-card bg-canvas">
        <svg
          viewBox={`0 0 ${floor.gridWidth} ${floor.gridHeight}`}
          className="h-auto min-w-[680px] w-full select-none"
          role="region"
          aria-label={`Interactive floor plan for Floor ${floor.floorNumber} ${floor.name}`}
        >
          <defs>
            <pattern
              id={`grid-${floor.id}`}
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
            width={floor.gridWidth}
            height={floor.gridHeight}
            fill={`url(#grid-${floor.id})`}
          />

          {/* Structural Elements */}
          {floor.elements.map((el) => {
            const isHallway = el.kind === 'hallway';
            const isDoor = el.kind === 'connecting_door';
            return (
              <g key={el.id} aria-hidden="true">
                <rect
                  x={el.x}
                  y={el.y}
                  width={el.width}
                  height={el.height}
                  rx={isDoor ? 2 : 6}
                  fill={
                    isDoor
                      ? 'var(--hms-brand)'
                      : isHallway
                        ? 'var(--hms-svg-hallway)'
                        : el.kind === 'lobby'
                          ? 'var(--hms-svg-lobby)'
                          : 'var(--hms-svg-element)'
                  }
                  stroke={isDoor ? 'var(--hms-brand-ink)' : 'var(--hms-svg-element-stroke)'}
                  strokeWidth={1}
                  strokeDasharray={isHallway ? '4 3' : undefined}
                />
                {!isDoor ? (
                  <text
                    x={el.x + el.width / 2}
                    y={el.y + el.height / 2 + 4}
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="500"
                    fill="var(--hms-svg-text-muted)"
                  >
                    {renderElementLabel(el)}
                  </text>
                ) : null}
              </g>
            );
          })}

          {/* Interactive Room Boxes */}
          {floor.rooms.map((box) => {
            const roomDoc = roomMap.get(box.roomId);
            const category = categoryMap.get(box.categoryId);
            const boardStatus = roomDoc
              ? deriveBoardStatus(roomDoc, bookings, businessDate)
              : 'vacant_ready';
            const visual = BOARD_STATUS_META[boardStatus];
            const activeBooking = roomDoc
              ? findActiveRoomBooking(roomDoc.id, bookings, businessDate)
              : null;
            const surname = activeBooking
              ? surnameFromFullName(activeBooking.guest.fullName)
              : '';
            const isHighlighted = filteredRoomIds.has(box.roomId);
            const tags = roomDoc?.placementTags ?? box.placementTags;

            const catDisplay = (category?.name ?? box.categoryId).slice(0, 18);
            const tagDisplay =
              tags.length > 0 ? tags.map((t) => SHORT_TAG[t]).join(' · ') : '';

            return (
              <g
                key={box.roomId}
                role="button"
                tabIndex={0}
                aria-label={`Room ${box.roomNumber} ${visual.label} ${catDisplay}${surname ? ` ${surname}` : ''}${tagDisplay ? ` ${tagDisplay}` : ''}`}
                onClick={() => onSelectRoom(box.roomId)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectRoom(box.roomId);
                  }
                }}
                style={{ cursor: 'pointer', opacity: isHighlighted ? 1 : 0.3 }}
              >
                <g aria-hidden="true">
                  <rect
                    x={box.x}
                    y={box.y}
                    width={box.width}
                    height={box.height}
                    rx={8}
                    fill={visual.svgFill}
                    stroke={visual.svgStroke}
                    strokeWidth={1.75}
                  />
                  <text
                    x={box.x + 10}
                    y={box.y + 22}
                    fontSize="14"
                    fontWeight="700"
                    fill="var(--hms-svg-text)"
                    className="tabular-nums"
                  >
                    {box.roomNumber}
                  </text>
                  {' '}
                  <text
                    x={box.x + box.width - 10}
                    y={box.y + 21}
                    textAnchor="end"
                    fontSize="10"
                    fontWeight="600"
                    fill={visual.svgText}
                  >
                    {visual.label}
                  </text>
                  {' '}
                  <text
                    x={box.x + 10}
                    y={box.y + 40}
                    fontSize="11"
                    fill="var(--hms-svg-text-muted)"
                  >
                    {catDisplay}
                  </text>
                  {surname ? (
                    <>
                      {' '}
                      <text
                        x={box.x + 10}
                        y={box.y + 56}
                        fontSize="11"
                        fontWeight="600"
                        fill="var(--hms-svg-text)"
                      >
                        {surname}
                      </text>
                    </>
                  ) : null}
                  {tagDisplay ? (
                    <>
                      {' '}
                      <text
                        x={box.x + 10}
                        y={box.y + box.height - 8}
                        fontSize="10"
                        fontWeight="600"
                        fill="var(--hms-svg-text-muted)"
                      >
                        {tagDisplay}
                      </text>
                    </>
                  ) : null}
                </g>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
