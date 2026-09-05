import Link from 'next/link';
import type { Route } from 'next';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';

export const MODULES: ReadonlyArray<{ title: string; href: Route }> = [
  { title: 'Support', href: '/support' },
  { title: 'Insights', href: '/insights' },
  { title: 'Health', href: '/health' },
];

// Active-link state (from `usePathname`) lands in C.2.
export function AppSidebar() {
  return (
    <Sidebar>
      <SidebarHeader>
        <p className="px-2 text-sm font-semibold">EB Admin</p>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Modules</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {MODULES.map((module) => (
                <SidebarMenuItem key={module.href}>
                  <SidebarMenuButton render={<Link href={module.href} />}>
                    {module.title}
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
