import type { Metadata } from 'next';
import { ModulePlaceholder } from '@/components/module-placeholder';
import { requireSession } from '@/lib/auth-guard';

export const metadata: Metadata = { title: 'Insights' };

export default async function InsightsPage() {
  await requireSession();
  return (
    <ModulePlaceholder title="Insights">
      Lands with C: insights.
    </ModulePlaceholder>
  );
}
