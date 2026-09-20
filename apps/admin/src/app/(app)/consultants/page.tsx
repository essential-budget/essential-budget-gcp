import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth-guard';
import { ConsultantsDesk } from './consultants-desk';
import { CONSULTANT_STRINGS } from './strings';

export const metadata: Metadata = { title: CONSULTANT_STRINGS.module.title };

export default async function ConsultantsPage() {
  await requireSession();
  return (
    <>
      <h1 className="text-2xl font-semibold">
        {CONSULTANT_STRINGS.module.title}
      </h1>
      <p className="text-sm text-muted-foreground">
        {CONSULTANT_STRINGS.intro}
      </p>
      <ConsultantsDesk />
    </>
  );
}
