import type { BookingEvent, BookingStatus } from './constants';

export class InvalidTransitionError extends Error {
  public readonly from: BookingStatus;
  public readonly event: BookingEvent;

  constructor(from: BookingStatus, event: BookingEvent) {
    super(`Invalid booking transition: cannot apply '${event}' from '${from}'`);
    this.name = 'InvalidTransitionError';
    this.from = from;
    this.event = event;
  }
}

const TRANSITION_TABLE: Record<
  BookingStatus,
  Partial<Record<BookingEvent, BookingStatus>>
> = {
  pending_payment: {
    confirm_payment: 'confirmed',
    cancel: 'cancelled',
  },
  confirmed: {
    check_in: 'checked_in',
    cancel: 'cancelled',
    mark_no_show: 'no_show',
  },
  checked_in: {
    check_out: 'checked_out',
  },
  checked_out: {},
  cancelled: {},
  no_show: {},
};

export function transitionBooking(from: BookingStatus, event: BookingEvent): BookingStatus {
  const next = TRANSITION_TABLE[from][event];
  if (!next) {
    throw new InvalidTransitionError(from, event);
  }
  return next;
}

export function releasesInventoryOnEvent(event: BookingEvent): boolean {
  return event === 'cancel' || event === 'mark_no_show';
}
