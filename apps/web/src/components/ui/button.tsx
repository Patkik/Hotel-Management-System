import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-semibold tracking-[0.005em] transition-[background-color,border-color,box-shadow,transform] duration-150 select-none active:translate-y-px active:shadow-none disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:outline-offset-2 cursor-pointer',
  {
    variants: {
      variant: {
        primary:
          'bg-brand text-white border border-brand-hover shadow-[inset_0_-1px_0_rgba(8,30,38,0.28),0_1px_2px_rgba(15,76,92,0.22)] hover:bg-brand-hover hover:shadow-[0_2px_4px_rgba(15,76,92,0.28)] active:opacity-95',
        secondary:
          'bg-surface-subtle text-ink border border-border-strong shadow-[inset_0_-1px_0_rgba(15,35,42,0.14),0_1px_2px_rgba(15,23,42,0.08)] hover:bg-surface-hover hover:border-brand-ink hover:text-brand-ink active:bg-brand-soft',
        ghost:
          'bg-surface-subtle/90 text-brand-ink border border-border-card shadow-[0_1px_1px_rgba(15,23,42,0.05)] hover:bg-surface-hover hover:border-brand-ink',
        danger:
          'bg-[#B91C1C] text-white border border-[#991B1B] shadow-[inset_0_-1px_0_rgba(69,10,10,0.34),0_1px_2px_rgba(185,28,28,0.24)] hover:bg-[#991B1B] active:bg-[#7F1D1D] dark:bg-[#DC2626] dark:border-[#B91C1C] dark:hover:bg-[#B91C1C]',
      },
      size: {
        sm: 'h-9 px-3.5 text-xs',
        md: 'h-10 px-4 text-sm',
        lg: 'h-11 px-5 text-sm',
        touch: 'min-h-[44px] min-w-[44px] px-4 py-2 text-sm',
        icon: 'h-9 w-9 p-0',
      },
    },
    defaultVariants: {
      variant: 'secondary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';
