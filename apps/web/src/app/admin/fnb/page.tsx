'use client';

import React from 'react';
import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { StaffShell } from '@/components/shell/StaffShell';
import { FnbWorkspaceClient } from '@/components/fnb/FnbWorkspaceClient';

export default function AdminFnbPage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const liveData = usePropertyLive(
    propertyId,
    role,
    !loading && Boolean(user) && role !== 'housekeeping' && role !== 'fnb',
  );

  return (
    <StaffShell liveData={liveData}>
      <FnbWorkspaceClient
        propertyId={propertyId}
        role={role}
        property={liveData.property}
        menu={liveData.fnbMenu}
        tables={liveData.fnbTables}
        orders={liveData.fnbOrders}
      />
    </StaffShell>
  );
}
