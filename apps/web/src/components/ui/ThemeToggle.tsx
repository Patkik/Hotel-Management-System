'use client';

import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '@/hooks/useTheme';
import { cn } from '@/lib/utils';

export interface ThemeToggleProps {
  className?: string;
  compact?: boolean;
}

export function ThemeToggle({ className, compact = false }: ThemeToggleProps) {
  const { toggleTheme } = useTheme();

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={compact ? 'Toggle color theme' : undefined}
      className={cn(
        'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-surface-subtle px-2.5 sm:px-3 text-xs font-semibold text-ink shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.08)] transition-[background-color,border-color,box-shadow,transform] duration-150 select-none hover:border-brand-ink hover:bg-surface-hover hover:text-brand-ink active:translate-y-px active:shadow-none focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:outline-offset-2 cursor-pointer',
        compact ? 'w-9 px-0 sm:px-0' : '',
        className,
      )}
    >
      {!compact ? <span className="sr-only">Toggle color theme: </span> : null}
      <span className="inline-flex items-center gap-1.5 dark:hidden">
        <Moon className="h-4 w-4 shrink-0" aria-hidden="true" />
        {!compact ? <span className="hidden sm:inline">Dark</span> : null}
      </span>
      <span className="hidden items-center gap-1.5 dark:inline-flex">
        <Sun className="h-4 w-4 shrink-0" aria-hidden="true" />
        {!compact ? <span className="hidden sm:inline">Light</span> : null}
      </span>
    </button>
  );
}
