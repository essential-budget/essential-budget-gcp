/**
 * AppHeader: verifies the "Beta" badge appears next to the title for features
 * still in beta (Receipts, Shopping Lists, Recipes) and is absent for others.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import AppHeader from './AppHeader';

vi.mock('@/core/features/user-account/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock('react-router', () => ({
  useHistory: () => ({ push: vi.fn() }),
}));

// Sub-components pull in their own contexts; stub them out so the header renders
// in isolation. The badge logic depends only on featureName.
vi.mock('@/core/components/ThemeToggle', () => ({
  ThemeToggle: () => null,
}));
vi.mock('@/core/features/app/components/HamburgerMenu', () => ({
  default: () => null,
}));
vi.mock('@/core/features/notifications/components/NotificationBadge', () => ({
  default: () => null,
}));
vi.mock('@/core/features/notifications/components/NotificationPanel', () => ({
  default: () => null,
}));

describe('AppHeader beta badge', () => {
  it.each(['Receipts', 'Shopping Lists', 'Recipes'])(
    'shows the Beta badge when %s is the title',
    (featureName) => {
      render(<AppHeader featureName={featureName} />);
      expect(screen.getByText('Beta')).toBeInTheDocument();
      expect(screen.getByLabelText('Beta feature')).toBeInTheDocument();
    },
  );

  // The Receipts list page renders the feature name as the context chip rather
  // than the title; the badge must follow it there too. The chip is rendered in
  // both a desktop and a mobile block (one hidden via CSS), so expect >= 1.
  it('shows the Beta badge when a beta feature is the context chip', () => {
    render(<AppHeader contextName="Receipts" />);
    expect(screen.getAllByText('Beta').length).toBeGreaterThan(0);
  });

  it('does not show the Beta badge for Support & Feedback', () => {
    render(<AppHeader featureName="Support & Feedback" />);
    expect(screen.queryByText('Beta')).not.toBeInTheDocument();
  });

  it('does not show the Beta badge for a non-beta feature title', () => {
    render(<AppHeader featureName="Budgets" />);
    expect(screen.queryByText('Beta')).not.toBeInTheDocument();
  });

  it('does not show the Beta badge for a non-beta context chip', () => {
    render(<AppHeader contextName="My Budget" />);
    expect(screen.queryByText('Beta')).not.toBeInTheDocument();
  });

  it('does not show the Beta badge with no feature or context name', () => {
    render(<AppHeader />);
    expect(screen.queryByText('Beta')).not.toBeInTheDocument();
  });
});
