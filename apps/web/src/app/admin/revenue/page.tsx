'use client';

import React from 'react';
import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { StaffShell } from '@/components/shell/StaffShell';
import { RevenueAdminClient } from '@/components/revenue/RevenueAdminClient';

export default function AdminRevenuePage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const liveData = usePropertyLive(
    propertyId,
    role,
    !loading && Boolean(user) && role !== 'housekeeping',
  );

  return (
    <StaffShell liveData={liveData}>
      <RevenueAdminClient propertyId={propertyId} role={role} liveData={liveData} />
    </StaffShell>
  );
}
