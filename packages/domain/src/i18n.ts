export const SUPPORTED_LOCALES = ['en', 'tl'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

const EN_DICTIONARY = {
  'nav.bookNow': 'Book Direct',
  'nav.staffLogin': 'Staff Sign In',
  'nav.language': 'Language',
  'book.title': 'Direct Reservations',
  'book.promoPlaceholder': 'Enter promo code (e.g. MABINIDIRECT)',
  'book.applyPromo': 'Apply Promo',
  'book.promoApplied': 'Promo Applied',
  'book.proceedCheckout': 'Proceed to PayMongo Checkout',
  'stay.title': 'Your Stay Portal',
  'stay.roomService': 'In-Room Dining & Café',
  'stay.concierge': 'e-Concierge & Requests',
  'stay.spa': 'Spa & Wellness Booking',
  'stay.requestConcierge': 'Submit Concierge Request',
  'stay.bookSpa': 'Reserve Spa Treatment',
  'offline.reconnecting': 'Connection interrupted. Queued updates will replay safely once online.',
  'offline.pendingQueue': 'Queued offline actions',
} as const;

export type I18nKey = keyof typeof EN_DICTIONARY;

const TL_DICTIONARY: Record<I18nKey, string> = {
  'nav.bookNow': 'Mag-book Direkta',
  'nav.staffLogin': 'Staff Sign In',
  'nav.language': 'Wika',
  'book.title': 'Direktang Reserbasyon',
  'book.promoPlaceholder': 'Ilagay ang promo code (hal. MABINIDIRECT)',
  'book.applyPromo': 'Gamitin ang Promo',
  'book.promoApplied': 'Nagamit ang Promo',
  'book.proceedCheckout': 'Magpatuloy sa PayMongo Checkout',
  'stay.title': 'Portal ng Iyong Pananatili',
  'stay.roomService': 'In-Room Dining at Café',
  'stay.concierge': 'e-Concierge at Kahilingan',
  'stay.spa': 'Spa at Wellness Booking',
  'stay.requestConcierge': 'Isumite ang Kahilingan',
  'stay.bookSpa': 'Mag-book ng Spa Treatment',
  'offline.reconnecting': 'Naputol ang koneksyon. Awtomatikong ipapadala ang naka-queue kapag online na.',
  'offline.pendingQueue': 'Mga naka-queue na aksyon',
};

const DICTIONARIES: Record<SupportedLocale, Record<I18nKey, string>> = {
  en: EN_DICTIONARY,
  tl: TL_DICTIONARY,
};

export function t(locale: SupportedLocale, key: I18nKey): string {
  return DICTIONARIES[locale][key] ?? EN_DICTIONARY[key];
}
