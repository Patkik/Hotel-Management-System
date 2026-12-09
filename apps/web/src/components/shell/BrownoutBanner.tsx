'use client';

import { WifiOff } from 'lucide-react';

interface BrownoutBannerProps {
  isFromCache: boolean;
  isOffline: boolean;
  syncError: string | null;
}

export function BrownoutBanner({
  isFromCache,
  isOffline,
  syncError,
}: BrownoutBannerProps) {
  if (!isOffline && !isFromCache && !syncError) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-between gap-3 border-b border-[#FDE68A] bg-[#FFFBEB] px-4 py-2 text-xs text-[#92400E]"
    >
      <div className="flex items-center gap-2 font-medium">
        <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          {isOffline
            ? 'Offline mode — showing cached Firestore snapshot. Mutations require connectivity.'
            : syncError
              ? `Live sync degraded (${syncError}) — showing latest snapshot.`
              : 'Showing cached Firestore snapshot while syncing with server.'}
        </span>
      </div>
    </div>
  );
}
