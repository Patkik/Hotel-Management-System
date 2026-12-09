'use client';

import { useEffect, useState, type RefObject } from 'react';

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

export function useHeroParallax(reducedMotion: boolean, maxPixels = 20): number {
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    if (reducedMotion || typeof window === 'undefined') {
      setOffset(0);
      return;
    }

    let ticking = false;
    const update = () => {
      const y = window.scrollY || 0;
      const next = Math.max(-maxPixels, Math.min(maxPixels, Math.round(y * 0.06)));
      setOffset(next);
      ticking = false;
    };

    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(update);
      }
    };

    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [maxPixels, reducedMotion]);

  return reducedMotion ? 0 : offset;
}

export function useScrolledPast(thresholdPx = 40): boolean {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let ticking = false;
    const update = () => {
      setScrolled((window.scrollY || 0) > thresholdPx);
      ticking = false;
    };
    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(update);
      }
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [thresholdPx]);

  return scrolled;
}

export function useRevealOnce(
  ref: RefObject<HTMLElement | null>,
  reducedMotion: boolean,
  initialVisible = false,
): boolean {
  const [visible, setVisible] = useState(initialVisible);

  useEffect(() => {
    if (visible || reducedMotion || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const node = ref.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.unobserve(entry.target);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.14 },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [reducedMotion, ref, visible]);

  return visible;
}
