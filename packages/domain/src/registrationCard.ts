import {
  type BookingStatus,
  CURRENCY,
  type PlacementTag,
  type PropertyReceiptHeader,
} from './constants';
import type { BookingDoc, PropertyDoc } from './contracts';
import { assertCentavos } from './money';
import { type PropertyHeaderSource, resolvePropertyReceiptHeader } from './receipt';

export interface GuestRegistrationCardDto {
  cardNumber: string;
  issuedAtMs: number;
  header: PropertyReceiptHeader;
  confirmationCode: string;
  bookingStatus: BookingStatus;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  adults: number;
  children: number;
  categoryName: string;
  roomNumberLabel: string;
  checkIn: string;
  checkOut: string;
  checkInTime: string;
  checkOutTime: string;
  nights: number;
  placementPreference: PlacementTag[];
  totalCentavos: number;
  paidCentavos: number;
  balanceCentavos: number;
  currency: typeof CURRENCY;
  activeKeyCount: number;
  stayTerms: readonly string[];
}

export const PHILIPPINE_HOTEL_STAY_TERMS: readonly string[] = [
  'Check-in & Check-out Policy: Standard check-in and check-out times apply. Early check-in or late check-out is subject to room availability and applicable flat-PHP folio charges.',
  'Flat-Rate PHP Transparency: All room rates and folio incidentals are quoted and settled in flat Philippine Pesos (PHP) with zero hidden surcharges.',
  'Physical Key Custody & Return: Issued room keys remain the responsibility of the registered guest during the stay and must be returned to the Front Desk upon check-out.',
  'Non-Smoking & Property Care: All guest rooms are strictly non-smoking. Guests are liable for any verified damage or missing hotel property during occupancy.',
  'Data Privacy Notice (RA 10173): Guest registration details are collected solely for hospitality operations, security, and billing in compliance with the Philippine Data Privacy Act of 2012.',
];

export interface BuildGuestRegistrationCardInput {
  booking: Pick<
    BookingDoc,
    | 'confirmationCode'
    | 'status'
    | 'guest'
    | 'adults'
    | 'children'
    | 'checkIn'
    | 'checkOut'
    | 'nights'
    | 'placementPreference'
    | 'totalCentavos'
    | 'paidCentavos'
    | 'balanceCentavos'
    | 'activeKeyCount'
  >;
  categoryName: string;
  roomNumber?: string | null;
  property?:
    | (PropertyHeaderSource & Partial<Pick<PropertyDoc, 'checkInTime' | 'checkOutTime'>>)
    | null;
  issuedAtMs?: number;
}

function nonBlankOrFallback(value: string | undefined | null, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

export function buildGuestRegistrationCard(
  input: BuildGuestRegistrationCardInput,
): GuestRegistrationCardDto {
  const { booking } = input;
  const totalCentavos = assertCentavos(booking.totalCentavos);
  const paidCentavos = assertCentavos(booking.paidCentavos);
  const balanceCentavos = assertCentavos(booking.balanceCentavos);

  const rawActiveKeys = booking.activeKeyCount ?? 0;
  if (!Number.isSafeInteger(rawActiveKeys) || rawActiveKeys < 0) {
    throw new RangeError(`activeKeyCount must be a non-negative safe integer (got ${rawActiveKeys})`);
  }

  const trimmedRoomNumber = typeof input.roomNumber === 'string' ? input.roomNumber.trim() : '';
  const roomNumberLabel = trimmedRoomNumber.length > 0 ? `Room ${trimmedRoomNumber}` : 'Unassigned';

  const issuedAtMs =
    input.issuedAtMs !== undefined && Number.isFinite(input.issuedAtMs)
      ? input.issuedAtMs
      : Date.now();

  return {
    cardNumber: `RC-${booking.confirmationCode}`,
    issuedAtMs,
    header: resolvePropertyReceiptHeader(input.property),
    confirmationCode: booking.confirmationCode,
    bookingStatus: booking.status,
    guestName: booking.guest.fullName,
    guestEmail: booking.guest.email,
    guestPhone: booking.guest.phone,
    adults: booking.adults,
    children: booking.children,
    categoryName: input.categoryName,
    roomNumberLabel,
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
    checkInTime: nonBlankOrFallback(input.property?.checkInTime, '14:00'),
    checkOutTime: nonBlankOrFallback(input.property?.checkOutTime, '12:00'),
    nights: booking.nights,
    placementPreference: [...(booking.placementPreference ?? [])],
    totalCentavos,
    paidCentavos,
    balanceCentavos,
    currency: CURRENCY,
    activeKeyCount: rawActiveKeys,
    stayTerms: PHILIPPINE_HOTEL_STAY_TERMS,
  };
}
