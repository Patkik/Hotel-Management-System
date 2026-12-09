'use client';

import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { getFirebaseClient } from '@/lib/firebase';

export function useLiveCollection<T extends { id: string }>(
  propertyId: string,
  subcollection: string,
  enabled: boolean,
): { data: T[]; loading: boolean; error: string | null } {
  const [data, setData] = useState<T[]>([]);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !propertyId) {
      setData([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    const { db } = getFirebaseClient();
    const unsub = onSnapshot(
      collection(db, 'properties', propertyId, subcollection),
      (snap) => {
        const rows = snap.docs.map((d) => ({
          ...(d.data() as Omit<T, 'id'>),
          id: d.id,
        })) as T[];
        setData(rows);
        setLoading(false);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      },
    );

    return () => unsub();
  }, [enabled, propertyId, subcollection]);

  return { data, loading, error };
}
