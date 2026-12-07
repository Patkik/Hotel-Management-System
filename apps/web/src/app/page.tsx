'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthSession } from '@/hooks/useAuthSession';

export default function HomeRedirectPage() {
  const router = useRouter();
  const { user, role, loading } = useAuthSession();

  useEffect(() => {
    if (loading) return;
    if (!user || !role) {
      router.replace('/login');
      return;
    }
    if (role === 'housekeeping') {
      router.replace('/hk');
      return;
    }
    router.replace('/admin/front-desk');
  }, [loading, role, router, user]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#FAF9F7] text-sm text-[#4B5563]">
      Redirecting to Casa Mabini HMS...
    </main>
  );
}
