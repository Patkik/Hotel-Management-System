'use client';

import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { StaffShell } from '@/components/shell/StaffShell';
import { ChannelsDistributionClient } from '@/components/channels/ChannelsDistributionClient';

export default function AdminChannelsPage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const canSync = !loading && Boolean(user) && Boolean(role);
  const liveData = usePropertyLive(propertyId, role, canSync);

  return (
    <StaffShell liveData={liveData}>
      {role ? (
        <ChannelsDistributionClient
          propertyId={propertyId}
          role={role}
          businessDate={liveData.property?.businessDate ?? '2026-12-08'}
          categories={liveData.categories}
          bookings={liveData.bookings}
        />
      ) : null}
    </StaffShell>
  );
}
