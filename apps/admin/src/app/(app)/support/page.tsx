import type { Metadata } from 'next';
import { ModulePlaceholder } from '@/components/module-placeholder';
import { requireSession } from '@/lib/auth-guard';

export const metadata: Metadata = { title: 'Support' };

export default async function SupportPage() {
  await requireSession();
  return (
    <ModulePlaceholder title="Support">
      Lands with C: the support module.
    </ModulePlaceholder>
  );
}
