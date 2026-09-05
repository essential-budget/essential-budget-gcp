import { AppSidebar } from '@/components/app-sidebar';
import { SignOutButton } from '@/components/sign-out-button';
import { Separator } from '@/components/ui/separator';
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar';
import { requireSession } from '@/lib/auth-guard';

// The module frame (R13): sidebar, a header with the signed-in account and
// sign-out, and the page. Guarded by the real session lookup (R7); every page
// under this layout calls `requireSession()` again, because a layout does not
// re-render on client-side navigation (Next's authentication guide).
export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireSession();
  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset>
        <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger />
          <Separator orientation="vertical" className="h-4" />
          <span className="ml-auto text-sm text-muted-foreground">
            Signed in as {session.email}
          </span>
          <SignOutButton />
        </header>
        <div className="flex flex-1 flex-col gap-4 p-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
