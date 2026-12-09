'use client';

import { useAuthSession } from '@/hooks/useAuthSession';
import { usePropertyLive } from '@/hooks/usePropertyLive';
import { StaffShell } from '@/components/shell/StaffShell';
import { StockroomClient } from '@/components/stockroom/StockroomClient';

export default function AdminStockroomPage() {
  const { user, role, propertyId, loading } = useAuthSession();
  const canSync = !loading && Boolean(user) && Boolean(role);
  const liveData = usePropertyLive(propertyId, role, canSync);

  return (
    <StaffShell liveData={liveData}>
      <StockroomClient propertyId={propertyId} />
    </StaffShell>
  );
}
