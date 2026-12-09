import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[#0F4C5C] focus-visible:outline-offset-2 cursor-pointer',
  {
    variants: {
      variant: {
        primary: 'bg-[#0F4C5C] text-white hover:bg-[#0B3A47] border border-[#0F4C5C]',
        secondary:
          'bg-white text-[#111827] border border-[#E5E7EB] hover:bg-[#F3F4F6]',
        ghost: 'bg-transparent text-[#111827] hover:bg-[#F3F4F6]',
        danger: 'bg-[#B91C1C] text-white hover:bg-[#991B1B] border border-[#B91C1C]',
      },
      size: {
        sm: 'h-8 px-3 text-xs',
        md: 'h-9 px-4 text-sm',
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
