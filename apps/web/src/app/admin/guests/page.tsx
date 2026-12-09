'use client';

import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { StaffShell } from '@/components/shell/StaffShell';
import { GuestsCrmClient } from '@/components/crm/GuestsCrmClient';

export default function AdminGuestsPage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const canSync = !loading && Boolean(user) && Boolean(role);
  const liveData = usePropertyLive(propertyId, role, canSync);

  return (
    <StaffShell liveData={liveData}>
      {role ? <GuestsCrmClient propertyId={propertyId} role={role} /> : null}
    </StaffShell>
  );
}
