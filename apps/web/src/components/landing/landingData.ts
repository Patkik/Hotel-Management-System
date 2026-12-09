export interface HeroHighlightSlide {
  id: string;
  indexLabel: string;
  title: string;
  description: string;
  imageSrc: string;
  imageAlt: string;
  badge: string;
}

export const HERO_HIGHLIGHT_SLIDES: readonly HeroHighlightSlide[] = [
  {
    id: 'courtyard',
    indexLabel: '01',
    title: 'Courtyard & Capiz Gallery',
    description:
      'Coral-limestone arches, narra timber eaves, and a quiet morning reflecting pool in Ermita.',
    imageSrc: '/images/hero-courtyard.jpg',
    imageAlt:
      'Casa Mabini Boutique Hotel sunlit heritage courtyard with limestone arches, capiz windows, harbor-teal shutters, and reflecting pool',
    badge: 'Heritage Courtyard',
  },
  {
    id: 'suite',
    indexLabel: '02',
    title: 'Capiz Bay Heritage Suites',
    description:
      'Philippine hardwood floors and louvered bay windows booked by category at flat PHP rates.',
    imageSrc: '/images/hero-suite.jpg',
    imageAlt:
      'Sunlit heritage hotel suite interior with hardwood floors, capiz-shell bay windows, crisp ivory linens, and harbor-teal throw',
    badge: 'Suite Sanctuary',
  },
  {
    id: 'arcade',
    indexLabel: '03',
    title: 'Travertine Veranda & Ledger Desk',
    description:
      'Direct PayMongo QR Ph, GCash, Maya, or card checkout paired with printable Philippine official receipts.',
    imageSrc: '/images/hero-arcade.jpg',
    imageAlt:
      'Airy ground-floor veranda colonnade with pale travertine floors, carved dark timber bench, brass sconces, and tropical courtyard foliage',
    badge: 'Veranda Gallery',
  },
] as const;

export interface CategoryVisual {
  imageSrc: string;
  imageAlt: string;
  caption: string;
}

const CATEGORY_VISUAL_BY_ID: Record<string, CategoryVisual> = {
  cat_standard: {
    imageSrc: '/images/hero-arcade.jpg',
    imageAlt:
      'Timber-framed heritage arcade and veranda reflecting the quiet Standard Mabini atmosphere',
    caption: 'Timber & Capiz Accent',
  },
  cat_deluxe: {
    imageSrc: '/images/hero-courtyard.jpg',
    imageAlt:
      'Sunlit limestone courtyard and reflecting pool overlooked by Deluxe Courtyard accommodations',
    caption: 'Courtyard Overlook',
  },
  cat_suite: {
    imageSrc: '/images/hero-suite.jpg',
    imageAlt:
      'Corner Mabini Heritage Suite interior with hardwood plank floors and capiz-shell bay window',
    caption: 'Corner Bay Window',
  },
};

export function resolveCategoryVisual(categoryId: string, index: number): CategoryVisual {
  if (CATEGORY_VISUAL_BY_ID[categoryId]) {
    return CATEGORY_VISUAL_BY_ID[categoryId];
  }
  const fallbackSlide = HERO_HIGHLIGHT_SLIDES[index % HERO_HIGHLIGHT_SLIDES.length]!;
  return {
    imageSrc: fallbackSlide.imageSrc,
    imageAlt: fallbackSlide.imageAlt,
    caption: fallbackSlide.badge,
  };
}
