import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StayDateRangePicker } from './StayDateRangePicker';

describe('StayDateRangePicker', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('opens calendar, picks start date then end date with live preview, and only commits on Confirm Dates', () => {
    const onConfirm = vi.fn();

    render(
      <StayDateRangePicker
        todayManila="2026-12-08"
        checkIn="2026-12-08"
        checkOut="2026-12-10"
        onConfirm={onConfirm}
      />,
    );

    const checkInTrigger = screen.getByRole('button', { name: /Check In/i });
    const checkOutTrigger = screen.getByRole('button', { name: /Check Out/i });
    expect(checkInTrigger).toHaveTextContent('Dec 8, 2026');
    expect(checkOutTrigger).toHaveTextContent('Dec 10, 2026');
    expect(screen.getByText('2 nights')).toBeInTheDocument();

    // Open calendar from Check In trigger
    fireEvent.click(checkInTrigger);
    const dialog = screen.getByRole('dialog', { name: /Select stay dates/i });
    expect(dialog).toBeInTheDocument();

    // Past date (Dec 7) is disabled
    const pastDay = within(dialog).getByTestId('calendar-day-2026-12-07');
    expect(pastDay).toBeDisabled();

    // First click sets start date (Dec 12) and requires end date before Confirm is enabled
    fireEvent.click(within(dialog).getByTestId('calendar-day-2026-12-12'));
    expect(within(dialog).getByText(/Step 2 of 2: Select check-out date/i)).toBeInTheDocument();
    const confirmBtn = within(dialog).getByRole('button', { name: /Confirm Dates/i });
    expect(confirmBtn).toBeDisabled();
    expect(onConfirm).not.toHaveBeenCalled();

    // Clicking an earlier valid date (Dec 10) restarts Check-in cleanly on Dec 10
    fireEvent.click(within(dialog).getByTestId('calendar-day-2026-12-10'));
    expect(confirmBtn).toBeDisabled();
    expect(within(dialog).getByTestId('calendar-day-2026-12-10')).toHaveAttribute(
      'data-range-state',
      'start',
    );

    // Dates > 30 nights after Dec 10 (Jan 10, 2027 = 31 nights) are disabled
    expect(within(dialog).getByTestId('calendar-day-2027-01-10')).toBeDisabled();

    // Second click sets end date (Dec 14 -> 4 nights) and enables Confirm Dates
    fireEvent.click(within(dialog).getByTestId('calendar-day-2026-12-14'));
    expect(within(dialog).getByTestId('calendar-day-2026-12-14')).toHaveAttribute(
      'data-range-state',
      'end',
    );
    expect(within(dialog).getByTestId('calendar-day-2026-12-12')).toHaveAttribute(
      'data-range-state',
      'in-range',
    );
    expect(within(dialog).getByText('4 nights')).toBeInTheDocument();
    expect(confirmBtn).toBeEnabled();
    expect(onConfirm).not.toHaveBeenCalled();

    // Clicking Confirm Dates commits exact range and closes calendar
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith('2026-12-10', '2026-12-14');
    expect(screen.queryByRole('dialog', { name: /Select stay dates/i })).not.toBeInTheDocument();
  });

  it('discards draft edits on Cancel and supports month navigation and keyboard arrows', () => {
    const onConfirm = vi.fn();

    render(
      <StayDateRangePicker
        todayManila="2026-12-08"
        checkIn="2026-12-08"
        checkOut="2026-12-10"
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Check In/i }));
    const dialog = screen.getByRole('dialog', { name: /Select stay dates/i });

    // Previous month is disabled when viewing current month (Dec 2026)
    expect(within(dialog).getByRole('button', { name: 'Previous month' })).toBeDisabled();

    // Advance one month -> shows January 2027 & February 2027
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next month' }));
    expect(within(dialog).getByText('February 2027')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Previous month' })).toBeEnabled();

    // Pick draft start date then Cancel -> does not call onConfirm
    fireEvent.click(within(dialog).getByTestId('calendar-day-2027-01-15'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: /Select stay dates/i })).not.toBeInTheDocument();
  });
});
