import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SidebarProvider } from '@/components/ui/sidebar';

const route = vi.hoisted(() => ({ pathname: '/health' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));

import { AppSidebar, isModuleActive, MODULES } from './app-sidebar';

function renderSidebar(pathname: string) {
  route.pathname = pathname;
  return render(
    <SidebarProvider>
      <AppSidebar />
    </SidebarProvider>,
  );
}

function activeLinks(): string[] {
  return screen
    .getAllByRole('link')
    .filter((a) => a.getAttribute('aria-current') === 'page')
    .map((a) => a.textContent ?? '');
}

describe('AppSidebar', () => {
  beforeEach(() => {
    route.pathname = '/health';
  });

  it('links to the four modules', () => {
    renderSidebar('/health');
    expect(screen.getByText('EB Admin')).toBeInTheDocument();
    expect(screen.getByText('Modules')).toBeInTheDocument();
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual([
      'Support',
      'Consultants',
      'Insights',
      'Health',
    ]);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/support',
      '/consultants',
      '/insights',
      '/health',
    ]);
    expect(MODULES).toHaveLength(4);
  });

  it.each([
    ['/support', 'Support'],
    ['/consultants', 'Consultants'],
    ['/insights', 'Insights'],
    ['/health', 'Health'],
    ['/support/tickets/42', 'Support'],
  ])('marks the module for %s as the current page', (pathname, title) => {
    renderSidebar(pathname);
    expect(activeLinks()).toEqual([title]);
    expect(screen.getByRole('link', { name: title })).toHaveAttribute(
      'data-active',
    );
  });

  it('marks nothing active on a path outside the modules', () => {
    renderSidebar('/sign-in');
    expect(activeLinks()).toEqual([]);
  });

  it('isModuleActive matches the route and its sub-paths only', () => {
    expect(isModuleActive('/health', '/health')).toBe(true);
    expect(isModuleActive('/health/x', '/health')).toBe(true);
    expect(isModuleActive('/healthz', '/health')).toBe(false);
    expect(isModuleActive('/', '/health')).toBe(false);
  });
});
