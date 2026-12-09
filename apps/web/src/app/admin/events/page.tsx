'use client';

import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { StaffShell } from '@/components/shell/StaffShell';
import { EventsBanquetsClient } from '@/components/events/EventsBanquetsClient';

export default function AdminEventsPage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const canSync = !loading && Boolean(user) && Boolean(role);
  const liveData = usePropertyLive(propertyId, role, canSync);

  return (
    <StaffShell liveData={liveData}>
      <EventsBanquetsClient
        propertyId={propertyId}
        businessDate={liveData.property?.businessDate ?? '2026-12-08'}
      />
    </StaffShell>
  );
}
