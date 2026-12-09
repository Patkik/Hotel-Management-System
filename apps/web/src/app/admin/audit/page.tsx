'use client';

import React from 'react';
import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { StaffShell } from '@/components/shell/StaffShell';
import { NightAuditClient } from '@/components/audit/NightAuditClient';

export default function AdminNightAuditPage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const liveData = usePropertyLive(
    propertyId,
    role,
    !loading && Boolean(user) && role !== 'housekeeping',
  );

  return (
    <StaffShell liveData={liveData}>
      <NightAuditClient propertyId={propertyId} role={role} liveData={liveData} />
    </StaffShell>
  );
}
