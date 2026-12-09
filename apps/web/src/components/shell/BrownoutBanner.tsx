'use client';

import { RefreshCw, WifiOff } from 'lucide-react';
import { httpsCallable } from 'firebase/functions';
import { getFirebaseClient } from '@/lib/firebase';
import { useOfflineQueue, type OfflineQueuedAction } from '@/hooks/useOfflineQueue';

interface BrownoutBannerProps {
  isFromCache: boolean;
  isOffline: boolean;
  syncError: string | null;
}

async function replayCallable(action: OfflineQueuedAction): Promise<void> {
  const { functions } = getFirebaseClient();
  const fn = httpsCallable<Record<string, unknown>, unknown>(functions, action.callableName);
  await fn(action.payload);
}

export function BrownoutBanner({
  isFromCache,
  isOffline,
  syncError,
}: BrownoutBannerProps) {
  const { pendingCount, replaying, replayNow } = useOfflineQueue(replayCallable);

  if (!isOffline && !isFromCache && !syncError && pendingCount === 0) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D97706] bg-[#FFFBEB] px-4 py-2 text-xs text-[#92400E] dark:border-[#FBBF24] dark:bg-[#78350F] dark:text-[#FDE68A]"
    >
      <div className="flex items-center gap-2 font-medium">
        <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          {isOffline
            ? 'Offline mode: showing cached Firestore snapshot. Queued updates will replay safely on reconnect.'
            : syncError
              ? `Live sync degraded (${syncError}): showing latest snapshot.`
              : pendingCount > 0
                ? `${pendingCount} offline action(s) queued with deterministic idempotency keys.`
                : 'Showing cached Firestore snapshot while syncing with server.'}
        </span>
      </div>

      {pendingCount > 0 && !isOffline ? (
        <button
          type="button"
          onClick={() => void replayNow()}
          disabled={replaying}
          className="inline-flex items-center gap-1.5 rounded border border-current px-2.5 py-1 text-[11px] font-semibold hover:bg-black/5 disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${replaying ? 'animate-spin' : ''}`} aria-hidden="true" />
          {replaying ? 'Syncing...' : `Sync ${pendingCount} queued`}
        </button>
      ) : null}
    </div>
  );
}
