import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth-guard';
import { SUPPORT_STRINGS } from './strings';
import { SupportQueue } from './support-queue';

export const metadata: Metadata = { title: SUPPORT_STRINGS.module.title };

// The queue is staff-only, so nothing renders before the session check (the
// layout guards too, but a layout does not re-render on client navigation).
// The rows themselves are read in the browser through the app's own proxy,
// which is why the queue below is a client component and this page holds no
// data of its own.
export default async function SupportPage() {
  await requireSession();
  return (
    <>
      <h1 className="text-2xl font-semibold">{SUPPORT_STRINGS.module.title}</h1>
      <SupportQueue />
    </>
  );
}
