'use client';

import { useCallback, useEffect, useState } from 'react';

export interface OfflineQueuedAction {
  id: string;
  label: string;
  callableName: string;
  payload: Record<string, unknown>;
  createdAtMs: number;
}

const STORAGE_KEY = 'casa_mabini_offline_queue_v1';

function readQueue(): OfflineQueuedAction[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OfflineQueuedAction[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(items: OfflineQueuedAction[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent('hms:offline-queue-changed'));
  } catch {
    // Ignore storage quota errors in restricted browsing modes
  }
}

export function enqueueOfflineAction(action: Omit<OfflineQueuedAction, 'createdAtMs'>): void {
  const existing = readQueue();
  if (existing.some((item) => item.id === action.id)) {
    return;
  }
  writeQueue([...existing, { ...action, createdAtMs: Date.now() }]);
}

export function clearOfflineQueue(): void {
  writeQueue([]);
}

export function useOfflineQueue(
  executor?: (action: OfflineQueuedAction) => Promise<void>,
) {
  const [items, setItems] = useState<OfflineQueuedAction[]>([]);
  const [replaying, setReplaying] = useState(false);

  const syncFromStorage = useCallback(() => {
    setItems(readQueue());
  }, []);

  const replayNow = useCallback(async () => {
    if (!executor || typeof window === 'undefined' || !window.navigator.onLine) {
      return;
    }
    const current = readQueue();
    if (current.length === 0) return;

    setReplaying(true);
    const remaining: OfflineQueuedAction[] = [];
    for (const action of current) {
      try {
        await executor(action);
      } catch {
        remaining.push(action);
      }
    }
    writeQueue(remaining);
    setItems(remaining);
    setReplaying(false);
  }, [executor]);

  useEffect(() => {
    syncFromStorage();
    if (typeof window === 'undefined') return;

    const onChanged = () => syncFromStorage();
    const onOnline = () => {
      void replayNow();
    };

    window.addEventListener('hms:offline-queue-changed', onChanged);
    window.addEventListener('storage', onChanged);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('hms:offline-queue-changed', onChanged);
      window.removeEventListener('storage', onChanged);
      window.removeEventListener('online', onOnline);
    };
  }, [replayNow, syncFromStorage]);

  return {
    queuedItems: items,
    pendingCount: items.length,
    replaying,
    enqueue: enqueueOfflineAction,
    replayNow,
    clearAll: clearOfflineQueue,
  };
}
