import type { Metadata } from 'next';
import { HealthPanel } from '@/components/health-panel';
import { getAdminKeyStatus } from '@/lib/admin-key';
import { requireSession } from '@/lib/auth-guard';

export const metadata: Metadata = { title: 'Health' };

// The admin-key status is staff-only content, so it is read only after the
// session check; each visit re-attempts the Secret Manager read (B.2), which
// is how a secret created after start is picked up.
export default async function HealthPage() {
  await requireSession();
  const adminKey = await getAdminKeyStatus();
  return (
    <>
      <h1 className="text-2xl font-semibold">Health</h1>
      <HealthPanel adminKey={adminKey} />
    </>
  );
}
