import * as React from 'react';
import { cn } from '@/lib/utils';

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = 'text', ...props }, ref) => {
    return (
      <input
        ref={ref}
        type={type}
        className={cn(
          'flex h-10 w-full rounded-md border border-border-strong bg-surface px-3 py-1.5 text-sm text-ink placeholder:text-ink-placeholder transition-[background-color,border-color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:bg-surface-subtle disabled:opacity-60',
          className,
        )}
        {...props}
      />
    );
  },
);
Input.displayName = 'Input';
