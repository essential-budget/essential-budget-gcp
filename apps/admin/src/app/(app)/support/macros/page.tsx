import type { Metadata } from 'next';
import Link from 'next/link';
import { requireSession } from '@/lib/auth-guard';
import { SUPPORT_STRINGS } from '../strings';
import { MacroManager } from './macro-manager';

export const metadata: Metadata = { title: SUPPORT_STRINGS.module.macrosTitle };

// The canned-reply library. The session check runs before anything renders
// (the layout guards too, but a layout does not re-render on a client
// navigation), and the library itself is a client component because its rows
// travel through the app's own proxy in the browser - the queue's shape, one
// directory up.
export default async function SupportMacrosPage() {
  await requireSession();
  return (
    <>
      <Link
        href="/support"
        className="text-sm underline underline-offset-4 text-muted-foreground"
      >
        {SUPPORT_STRINGS.macros.back}
      </Link>
      <h1 className="text-2xl font-semibold">
        {SUPPORT_STRINGS.module.macrosTitle}
      </h1>
      <MacroManager />
    </>
  );
}
