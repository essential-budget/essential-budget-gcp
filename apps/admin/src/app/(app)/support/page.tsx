import type { Metadata } from 'next';
import { ModulePlaceholder } from '@/components/module-placeholder';
import { requireSession } from '@/lib/auth-guard';
import { SUPPORT_STRINGS } from './strings';

export const metadata: Metadata = { title: SUPPORT_STRINGS.module.title };

export default async function SupportPage() {
  await requireSession();
  return (
    <ModulePlaceholder title={SUPPORT_STRINGS.module.title}>
      {SUPPORT_STRINGS.module.placeholder}
    </ModulePlaceholder>
  );
}
