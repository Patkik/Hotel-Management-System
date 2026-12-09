import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  wrapperClassName?: string;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, wrapperClassName, children, ...props }, ref) => {
    return (
      <div className={cn('relative w-full', wrapperClassName)}>
        <select
          ref={ref}
          className={cn(
            'flex h-10 w-full appearance-none rounded-md border border-border-strong bg-surface pl-3 pr-9 py-1.5 text-sm font-medium text-ink transition-[background-color,border-color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-brand-ink focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:bg-surface-subtle disabled:opacity-60 cursor-pointer',
            className,
          )}
          {...props}
        >
          {children}
        </select>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
        />
      </div>
    );
  },
);
Select.displayName = 'Select';
