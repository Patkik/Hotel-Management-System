import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RoomCategoryDoc } from '@hms/domain';
import { RoomCategoriesClient } from './RoomCategoriesClient';

const mockUpsertRoomCategory = vi.fn();
const mockDeleteRoomCategory = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('@/lib/callables', () => ({
  hmsCallables: {
    upsertRoomCategory: (...args: unknown[]) => mockUpsertRoomCategory(...args),
    deleteRoomCategory: (...args: unknown[]) => mockDeleteRoomCategory(...args),
  },
}));

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

const sampleCategories: RoomCategoryDoc[] = [
  {
    id: 'cat_standard',
    name: 'Standard Mabini',
    description: 'Cozy air-conditioned Queen room',
    maxGuests: 2,
    baseRateCentavos: 280000,
    physicalRoomCount: 6,
    amenities: ['wifi', 'ac', 'rain_shower'],
    sortOrder: 1,
  },
  {
    id: 'cat_loft',
    name: 'Empty Loft Tier',
    description: 'Draft category with zero rooms assigned yet',
    maxGuests: 2,
    baseRateCentavos: 520000,
    physicalRoomCount: 0,
    amenities: ['wifi', 'ac'],
    sortOrder: 4,
  },
];

afterEach(() => {
  cleanup();
});

describe('RoomCategoriesClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 })),
    );
    mockUpsertRoomCategory.mockResolvedValue({
      category: {
        id: 'cat_luxury_penthouse',
        name: 'Luxury Penthouse',
        description: 'Top-floor corner suite',
        maxGuests: 4,
        baseRateCentavos: 850000,
        physicalRoomCount: 0,
        amenities: ['wifi', 'ac', 'balcony', 'bathtub'],
        sortOrder: 5,
      },
      created: true,
      materializedAvailabilityDocs: 60,
    });
    mockDeleteRoomCategory.mockResolvedValue({
      categoryId: 'cat_loft',
      deleted: true,
    });
  });

  it('shows read-only RBAC guard for front_desk without create/edit/delete mutations', () => {
    render(
      <RoomCategoriesClient
        propertyId="prop_demo_manila"
        role="front_desk"
        categories={sampleCategories}
      />,
    );

    expect(
      screen.getByText(/Owner or Admin role is required to create, edit, or remove room categories/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Room Category/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Edit/i })).toBeNull();
  });

  it('allows admin or owner to create custom categories in PHP centavos, edit categories, and delete unused categories only', async () => {
    render(
      <RoomCategoriesClient
        propertyId="prop_demo_manila"
        role="admin"
        categories={sampleCategories}
      />,
    );

    // Unused category delete enabled; assigned category delete disabled
    const deleteButtons = screen.getAllByRole('button', { name: /Delete/i });
    expect(deleteButtons[0]).toBeDisabled();
    expect(deleteButtons[1]).not.toBeDisabled();

    // Create custom Luxury Penthouse category
    fireEvent.click(screen.getByRole('button', { name: /Add Room Category/i }));
    fireEvent.change(screen.getByLabelText(/Category Name/i), {
      target: { value: 'Luxury Penthouse' },
    });
    fireEvent.change(screen.getByLabelText(/Nightly Flat Rate \(PHP\)/i), {
      target: { value: '8500' },
    });
    fireEvent.change(screen.getByLabelText(/Max Guests/i), {
      target: { value: '4' },
    });
    fireEvent.change(screen.getByLabelText(/Description/i), {
      target: { value: 'Top-floor corner suite with capiz terrace' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'balcony' }));
    fireEvent.click(screen.getByRole('button', { name: 'bathtub' }));

    fireEvent.click(screen.getByRole('button', { name: /Save Category/i }));

    await waitFor(() => {
      expect(mockUpsertRoomCategory).toHaveBeenCalledTimes(1);
    });

    expect(mockUpsertRoomCategory).toHaveBeenCalledWith(
      expect.objectContaining({
        propertyId: 'prop_demo_manila',
        name: 'Luxury Penthouse',
        baseRateCentavos: 850000,
        maxGuests: 4,
        amenities: expect.arrayContaining(['wifi', 'ac', 'balcony', 'bathtub']),
      }),
    );

    // Delete unused Empty Loft Tier (two-step inline confirmation)
    fireEvent.click(deleteButtons[1]!);
    fireEvent.click(screen.getByRole('button', { name: /Confirm Delete Empty Loft Tier/i }));

    await waitFor(() => {
      expect(mockDeleteRoomCategory).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          categoryId: 'cat_loft',
        }),
      );
    });
  });
});
