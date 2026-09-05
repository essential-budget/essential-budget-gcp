import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const mobile = vi.hoisted(() => ({ value: false }));
vi.mock('@/hooks/use-mobile', () => ({
  useIsMobile: () => mobile.value,
}));

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
} from './sidebar';

function StateProbe() {
  const { state, open, openMobile, isMobile } = useSidebar();
  return (
    <output data-testid="state">
      {[state, String(open), String(openMobile), String(isMobile)].join(',')}
    </output>
  );
}

function FullSidebar(props: React.ComponentProps<typeof Sidebar>) {
  return (
    <Sidebar {...props}>
      <SidebarHeader>
        <SidebarInput placeholder="Search" />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Group</SidebarGroupLabel>
          <SidebarGroupAction aria-label="group action" />
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton isActive tooltip="Plain tip">
                  Active item
                </SidebarMenuButton>
                <SidebarMenuAction showOnHover aria-label="item action" />
                <SidebarMenuBadge>3</SidebarMenuBadge>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  variant="outline"
                  size="sm"
                  tooltip={{ children: 'Object tip' }}
                >
                  Outlined item
                </SidebarMenuButton>
                <SidebarMenuSub>
                  <SidebarMenuSubItem>
                    <SidebarMenuSubButton href="/sub" size="sm" isActive>
                      Sub item
                    </SidebarMenuSubButton>
                  </SidebarMenuSubItem>
                </SidebarMenuSub>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuSkeleton showIcon />
                <SidebarMenuSkeleton />
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarSeparator />
      </SidebarContent>
      <SidebarFooter>footer</SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

describe('Sidebar', () => {
  beforeEach(() => {
    mobile.value = false;
  });
  afterEach(() => {
    document.cookie = 'sidebar_state=; path=/; max-age=0';
  });

  it('throws when useSidebar is used outside a provider', () => {
    expect(() => render(<StateProbe />)).toThrow(
      'useSidebar must be used within a SidebarProvider.',
    );
  });

  it('renders every part on desktop and toggles through the trigger, rail and shortcut', () => {
    render(
      <SidebarProvider>
        <FullSidebar variant="inset" />
        <SidebarInset>
          <SidebarTrigger />
          <StateProbe />
        </SidebarInset>
      </SidebarProvider>,
    );
    expect(screen.getByPlaceholderText('Search')).toBeInTheDocument();
    expect(screen.getByText('Group')).toHaveAttribute(
      'data-slot',
      'sidebar-group-label',
    );
    expect(screen.getByLabelText('group action')).toHaveAttribute(
      'data-slot',
      'sidebar-group-action',
    );
    // Base UI renders a true state flag as a bare data attribute.
    expect(screen.getByText('Active item')).toHaveAttribute('data-active');
    expect(screen.getByText('Outlined item')).toHaveAttribute(
      'data-size',
      'sm',
    );
    expect(screen.getByLabelText('item action')).toHaveClass('md:opacity-0');
    expect(screen.getByText('3')).toHaveAttribute(
      'data-slot',
      'sidebar-menu-badge',
    );
    const sub = screen.getByRole('link', { name: 'Sub item' });
    expect(sub).toHaveAttribute('href', '/sub');
    expect(sub).toHaveAttribute('data-active');
    expect(
      document.querySelectorAll('[data-sidebar="menu-skeleton-icon"]'),
    ).toHaveLength(1);
    expect(
      document.querySelectorAll('[data-sidebar="menu-skeleton-text"]'),
    ).toHaveLength(2);
    expect(screen.getByText('footer')).toHaveAttribute(
      'data-slot',
      'sidebar-footer',
    );
    expect(
      document.querySelector('[data-slot="sidebar-separator"]'),
    ).not.toBeNull();
    expect(document.querySelector('[data-slot="sidebar"]')).toHaveAttribute(
      'data-variant',
      'inset',
    );

    const state = screen.getByTestId('state');
    expect(state).toHaveTextContent('expanded,true,false,false');
    // Trigger and rail are both named "Toggle Sidebar"; the rail carries the title.
    const trigger = document.querySelector('[data-sidebar="trigger"]')!;
    fireEvent.click(trigger);
    expect(state).toHaveTextContent('collapsed,false,false,false');
    expect(document.cookie).toContain('sidebar_state=false');
    fireEvent.click(screen.getByTitle('Toggle Sidebar'));
    expect(state).toHaveTextContent('expanded,true,false,false');
    fireEvent.keyDown(window, { key: 'b', metaKey: true });
    expect(state).toHaveTextContent('collapsed,false,false,false');
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(state).toHaveTextContent('expanded,true,false,false');
    fireEvent.keyDown(window, { key: 'b' });
    expect(state).toHaveTextContent('expanded,true,false,false');
  });

  it('is controllable from outside and marks the collapsible mode', () => {
    const onOpenChange = vi.fn();
    render(
      <SidebarProvider open={false} onOpenChange={onOpenChange}>
        <Sidebar collapsible="icon" variant="floating" side="right">
          <SidebarContent>content</SidebarContent>
        </Sidebar>
        <SidebarTrigger />
        <StateProbe />
      </SidebarProvider>,
    );
    const sidebar = document.querySelector('[data-slot="sidebar"]');
    expect(sidebar).toHaveAttribute('data-state', 'collapsed');
    expect(sidebar).toHaveAttribute('data-collapsible', 'icon');
    expect(sidebar).toHaveAttribute('data-side', 'right');
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(screen.getByTestId('state')).toHaveTextContent(
      'collapsed,false,false,false',
    );
  });

  it('renders a static column when not collapsible', () => {
    render(
      <SidebarProvider>
        <Sidebar collapsible="none" className="static-col">
          <SidebarContent>static</SidebarContent>
        </Sidebar>
      </SidebarProvider>,
    );
    const sidebar = document.querySelector('[data-slot="sidebar"]');
    expect(sidebar).toHaveClass('static-col');
    expect(sidebar).not.toHaveAttribute('data-state');
    expect(screen.getByText('static')).toBeInTheDocument();
  });

  it('opens as a sheet on mobile', async () => {
    mobile.value = true;
    render(
      <SidebarProvider>
        <FullSidebar />
        <SidebarTrigger />
        <StateProbe />
      </SidebarProvider>,
    );
    const state = screen.getByTestId('state');
    expect(state).toHaveTextContent('expanded,true,false,true');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }));
    expect(state).toHaveTextContent('expanded,true,true,true');
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAttribute('data-mobile', 'true');
    expect(screen.getByText('Active item')).toBeInTheDocument();
  });
});
