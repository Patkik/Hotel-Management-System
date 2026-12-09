'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { t as translate, type I18nKey, type SupportedLocale } from '@hms/domain';
import { Globe } from 'lucide-react';

interface LocaleContextValue {
  locale: SupportedLocale;
  setLocale: (next: SupportedLocale) => void;
  toggleLocale: () => void;
  t: (key: I18nKey) => string;
}

const STORAGE_KEY = 'casa_mabini_locale_v1';

const LocaleContext = createContext<LocaleContextValue>({
  locale: 'en',
  setLocale: () => {},
  toggleLocale: () => {},
  t: (key) => translate('en', key),
});

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<SupportedLocale>('en');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'tl') {
      setLocaleState(saved);
    }
  }, []);

  const setLocale = useCallback((next: SupportedLocale) => {
    setLocaleState(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, next);
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocale(locale === 'en' ? 'tl' : 'en');
  }, [locale, setLocale]);

  const t = useCallback((key: I18nKey) => translate(locale, key), [locale]);

  return (
    <LocaleContext.Provider value={{ locale, setLocale, toggleLocale, t }}>
      {children}
    </LocaleContext.Provider>
  );
}

export function useLocale(): LocaleContextValue {
  return useContext(LocaleContext);
}

export function LocaleToggle({ className = '' }: { className?: string }) {
  const { locale, toggleLocale } = useLocale();
  return (
    <button
      type="button"
      onClick={toggleLocale}
      aria-label="Toggle language between English and Filipino"
      className={`inline-flex h-8 items-center gap-1.5 rounded-md border border-border-card bg-surface px-2.5 text-xs font-medium text-ink transition-colors hover:bg-canvas ${className}`}
    >
      <Globe className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
      <span>{locale === 'en' ? 'EN' : 'FIL'}</span>
    </button>
  );
}
