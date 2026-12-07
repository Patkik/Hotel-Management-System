import { describe, expect, it } from 'vitest';
import {
  InvalidTransitionError,
  releasesInventoryOnEvent,
  transitionBooking,
} from './bookingStatus';

describe('booking state machine', () => {
  it('allows valid booking transitions', () => {
    expect(transitionBooking('pending_payment', 'confirm_payment')).toBe('confirmed');
    expect(transitionBooking('pending_payment', 'cancel')).toBe('cancelled');
    expect(transitionBooking('confirmed', 'check_in')).toBe('checked_in');
    expect(transitionBooking('confirmed', 'cancel')).toBe('cancelled');
    expect(transitionBooking('confirmed', 'mark_no_show')).toBe('no_show');
    expect(transitionBooking('checked_in', 'check_out')).toBe('checked_out');
  });

  it('throws InvalidTransitionError on illegal transitions including terminal states', () => {
    expect(() => transitionBooking('checked_in', 'cancel')).toThrow(InvalidTransitionError);
    expect(() => transitionBooking('checked_in', 'mark_no_show')).toThrow(InvalidTransitionError);
    expect(() => transitionBooking('pending_payment', 'check_in')).toThrow(InvalidTransitionError);
    expect(() => transitionBooking('checked_out', 'cancel')).toThrow(InvalidTransitionError);
    expect(() => transitionBooking('cancelled', 'confirm_payment')).toThrow(InvalidTransitionError);
    expect(() => transitionBooking('no_show', 'check_in')).toThrow(InvalidTransitionError);
  });

  it('marks cancel and mark_no_show as inventory-releasing events', () => {
    expect(releasesInventoryOnEvent('cancel')).toBe(true);
    expect(releasesInventoryOnEvent('mark_no_show')).toBe(true);
    expect(releasesInventoryOnEvent('check_in')).toBe(false);
    expect(releasesInventoryOnEvent('check_out')).toBe(false);
    expect(releasesInventoryOnEvent('confirm_payment')).toBe(false);
  });
});
