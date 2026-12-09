'use client';

import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { StaffShell } from '@/components/shell/StaffShell';
import { AdminSettingsClient } from '@/components/settings/AdminSettingsClient';

export default function AdminSettingsPage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const canSync = !loading && Boolean(user) && Boolean(role);
  const liveData = usePropertyLive(propertyId, role, canSync);

  return (
    <StaffShell liveData={liveData}>
      {role ? (
        <AdminSettingsClient
          propertyId={propertyId}
          role={role}
          property={liveData.property}
        />
      ) : null}
    </StaffShell>
  );
}
