'use client';

import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { StaffShell } from '@/components/shell/StaffShell';
import { ConciergeDeskClient } from '@/components/concierge/ConciergeDeskClient';

export default function AdminConciergePage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const canSync = !loading && Boolean(user) && Boolean(role);
  const liveData = usePropertyLive(propertyId, role, canSync);

  return (
    <StaffShell liveData={liveData}>
      <ConciergeDeskClient propertyId={propertyId} bookings={liveData.bookings} />
    </StaffShell>
  );
}
