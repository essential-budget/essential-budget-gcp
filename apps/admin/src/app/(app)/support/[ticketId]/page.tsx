import type { Metadata } from 'next';
import Link from 'next/link';
import { requireSession } from '@/lib/auth-guard';
import { SUPPORT_STRINGS } from '../strings';
import { SupportThread } from './support-thread';

export const metadata: Metadata = { title: SUPPORT_STRINGS.module.threadTitle };

// One ticket. The session check runs BEFORE the route's own parameter is
// awaited, so a signed-out visit reads nothing at all, and the thread itself
// is a client component because its rows travel through the app's own proxy
// in the browser (the queue's shape, `page.tsx` beside this one).
export default async function SupportTicketPage({
  params,
}: {
  params: Promise<{ ticketId: string }>;
}) {
  await requireSession();
  const { ticketId } = await params;
  return (
    <>
      <Link
        href="/support"
        className="text-sm underline underline-offset-4 text-muted-foreground"
      >
        {SUPPORT_STRINGS.thread.back}
      </Link>
      <SupportThread ticketId={ticketId} />
    </>
  );
}
