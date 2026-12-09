'use client';

import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { StaffShell } from '@/components/shell/StaffShell';
import { GroupsBlocksClient } from '@/components/groups/GroupsBlocksClient';

export default function AdminGroupsPage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const canSync = !loading && Boolean(user) && Boolean(role);
  const liveData = usePropertyLive(propertyId, role, canSync);

  return (
    <StaffShell liveData={liveData}>
      <GroupsBlocksClient
        propertyId={propertyId}
        businessDate={liveData.property?.businessDate ?? '2026-12-08'}
        categories={liveData.categories}
      />
    </StaffShell>
  );
}
