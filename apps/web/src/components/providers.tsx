'use client';

import React, { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { AuthProvider } from '@/hooks/useAuthSession';
import { ThemeProvider } from '@/hooks/useTheme';
import { LocaleProvider } from '@/components/i18n/LocaleProvider';

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: Infinity,
            retry: false,
          },
        },
      }),
  );

  return (
    <ThemeProvider>
      <LocaleProvider>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            {children}
            <Toaster
              position="top-right"
              toastOptions={{
                classNames: {
                  toast:
                    'border border-border-card bg-surface text-ink shadow-md',
                  title: 'text-ink font-medium',
                  description: 'text-ink-muted',
                  success:
                    '!border-[#059669] !bg-[#ECFDF5] !text-[#065F46] [&_[data-title]]:!text-[#065F46] [&_[data-description]]:!text-[#065F46] dark:!border-[#34D399] dark:!bg-[#064E3B] dark:!text-[#A7F3D0] dark:[&_[data-title]]:!text-[#A7F3D0] dark:[&_[data-description]]:!text-[#A7F3D0]',
                  error:
                    '!border-[#DC2626] !bg-[#FEF2F2] !text-[#991B1B] [&_[data-title]]:!text-[#991B1B] [&_[data-description]]:!text-[#991B1B] dark:!border-[#F87171] dark:!bg-[#450A0A] dark:!text-[#FCA5A5] dark:[&_[data-title]]:!text-[#FCA5A5] dark:[&_[data-description]]:!text-[#FCA5A5]',
                  warning:
                    '!border-[#D97706] !bg-[#FFFBEB] !text-[#92400E] [&_[data-title]]:!text-[#92400E] [&_[data-description]]:!text-[#92400E] dark:!border-[#FBBF24] dark:!bg-[#78350F] dark:!text-[#FDE68A] dark:[&_[data-title]]:!text-[#FDE68A] dark:[&_[data-description]]:!text-[#FDE68A]',
                  info:
                    '!border-brand !bg-brand-soft !text-brand-ink [&_[data-title]]:!text-brand-ink [&_[data-description]]:!text-brand-ink',
                },
              }}
            />
          </AuthProvider>
        </QueryClientProvider>
      </LocaleProvider>
    </ThemeProvider>
  );
}
