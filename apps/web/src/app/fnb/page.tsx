'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { LogOut, UtensilsCrossed } from 'lucide-react';
import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { FnbWorkspaceClient } from '@/components/fnb/FnbWorkspaceClient';
import { BrownoutBanner } from '@/components/shell/BrownoutBanner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/ui/ThemeToggle';

export default function FnbPortalPage() {
  const router = useRouter();
  const { user, role, propertyId, loading, signOut } = useAuthSession();
  const canAccess =
    role === 'fnb' || role === 'front_desk' || role === 'admin' || role === 'owner';

  useEffect(() => {
    if (loading) return;
    if (!user || !role) {
      router.replace('/login');
      return;
    }
    if (role === 'housekeeping') {
      router.replace('/hk');
    }
  }, [loading, role, router, user]);

  const liveData = usePropertyLive(propertyId, role, !loading && Boolean(user) && canAccess);

  if (loading || !user || !role || !canAccess) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas text-sm text-ink-muted">
        Loading Casa Mabini Café &amp; Kitchen...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <BrownoutBanner
        isFromCache={liveData.isFromCache}
        isOffline={liveData.isOffline}
        syncError={liveData.syncError}
      />
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-border-card bg-surface px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-md bg-brand text-white">
            <UtensilsCrossed className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <span className="text-sm font-semibold text-ink">Casa Mabini F&amp;B Portal</span>
            <Badge variant="brand" className="ml-2">
              {role}
            </Badge>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle compact />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              void signOut().then(() => router.replace('/login'));
            }}
          >
            <LogOut className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Sign Out
          </Button>
        </div>
      </header>
      <main className="mx-auto max-w-7xl p-4 sm:p-6">
        <FnbWorkspaceClient
          propertyId={propertyId}
          role={role}
          property={liveData.property}
          menu={liveData.fnbMenu}
          tables={liveData.fnbTables}
          orders={liveData.fnbOrders}
        />
      </main>
    </div>
  );
}
