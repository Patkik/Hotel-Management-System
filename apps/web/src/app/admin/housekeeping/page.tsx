'use client';

import React from 'react';
import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { StaffShell } from '@/components/shell/StaffShell';
import { HousekeepingAdminClient } from '@/components/housekeeping/HousekeepingAdminClient';

export default function AdminHousekeepingPage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const liveData = usePropertyLive(
    propertyId,
    role,
    !loading && Boolean(user) && role !== 'housekeeping',
  );

  return (
    <StaffShell liveData={liveData}>
      <HousekeepingAdminClient propertyId={propertyId} liveData={liveData} />
    </StaffShell>
  );
}
