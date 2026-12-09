'use client';

import React, { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { AuthProvider } from '@/hooks/useAuthSession';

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
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        {children}
        <Toaster
          position="top-right"
          toastOptions={{
            classNames: {
              toast: 'border border-[#E5E7EB] bg-white text-[#111827] shadow-md',
              title: 'text-[#111827] font-medium',
              description: 'text-[#374151]',
              success:
                '!border-[#A7F3D0] !bg-[#ECFDF5] !text-[#065F46] [&_[data-title]]:!text-[#065F46] [&_[data-description]]:!text-[#065F46]',
              error:
                '!border-[#FECACA] !bg-[#FEF2F2] !text-[#991B1B] [&_[data-title]]:!text-[#991B1B] [&_[data-description]]:!text-[#991B1B]',
              warning:
                '!border-[#FDE68A] !bg-[#FFFBEB] !text-[#92400E] [&_[data-title]]:!text-[#92400E] [&_[data-description]]:!text-[#92400E]',
              info: '!border-[#B8D4DA] !bg-[#E6F0F2] !text-[#0F4C5C] [&_[data-title]]:!text-[#0F4C5C] [&_[data-description]]:!text-[#0F4C5C]',
            },
          }}
        />
      </AuthProvider>
    </QueryClientProvider>
  );
}
