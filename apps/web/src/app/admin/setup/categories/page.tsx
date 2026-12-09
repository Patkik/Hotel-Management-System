'use client';

import React from 'react';
import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { StaffShell } from '@/components/shell/StaffShell';
import { RoomCategoriesClient } from '@/components/setup/RoomCategoriesClient';

export default function AdminRoomCategoriesSetupPage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const liveData = usePropertyLive(
    propertyId,
    role,
    !loading && Boolean(user) && role !== 'housekeeping',
  );

  const effectiveRole = role ?? 'front_desk';

  return (
    <StaffShell liveData={liveData}>
      <RoomCategoriesClient
        propertyId={propertyId}
        role={effectiveRole}
        categories={liveData.categories}
      />
    </StaffShell>
  );
}
