'use client';

import Link from 'next/link';
import type { Route } from 'next';
import { usePathname } from 'next/navigation';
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
  { title: 'Consultants', href: '/consultants' },
  { title: 'Insights', href: '/insights' },
  { title: 'Health', href: '/health' },
];

/** True for the module's route and anything under it. */
export function isModuleActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppSidebar() {
  const pathname = usePathname();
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
              {MODULES.map((module) => {
                const active = isModuleActive(pathname, module.href);
                return (
                  <SidebarMenuItem key={module.href}>
                    <SidebarMenuButton
                      isActive={active}
                      render={
                        <Link
                          href={module.href}
                          aria-current={active ? 'page' : undefined}
                        />
                      }
                    >
                      {module.title}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
