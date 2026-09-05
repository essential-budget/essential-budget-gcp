import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SidebarProvider } from '@/components/ui/sidebar';
import { AppSidebar, MODULES } from './app-sidebar';

describe('AppSidebar', () => {
  it('links to the three modules', () => {
    render(
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>,
    );
    expect(screen.getByText('EB Admin')).toBeInTheDocument();
    expect(screen.getByText('Modules')).toBeInTheDocument();
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual([
      'Support',
      'Insights',
      'Health',
    ]);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/support',
      '/insights',
      '/health',
    ]);
    expect(MODULES).toHaveLength(3);
  });
});
