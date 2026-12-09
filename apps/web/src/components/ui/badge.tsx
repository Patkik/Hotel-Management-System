import * as React from 'react';
import { cn } from '@/lib/utils';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: 'neutral' | 'brand' | 'success' | 'warning' | 'danger';
}

const VARIANT_CLASSES: Record<NonNullable<BadgeProps['variant']>, string> = {
  neutral: 'bg-surface-subtle text-ink border-border-card',
  brand: 'bg-brand-soft text-brand-ink border-brand-ink/40 dark:border-[#67D4EA]/60',
  success:
    'bg-[#ECFDF5] text-[#065F46] border-[#059669] dark:bg-[#064E3B] dark:text-[#A7F3D0] dark:border-[#34D399]',
  warning:
    'bg-[#FFFBEB] text-[#92400E] border-[#D97706] dark:bg-[#78350F] dark:text-[#FDE68A] dark:border-[#FBBF24]',
  danger:
    'bg-[#FEF2F2] text-[#991B1B] border-[#DC2626] dark:bg-[#450A0A] dark:text-[#FCA5A5] dark:border-[#F87171]',
};

export function Badge({
  className,
  variant = 'neutral',
  children,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium leading-tight',
        VARIANT_CLASSES[variant],
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}
