/**
 * The two support page shells C.1 registers routes against (R9, R10).
 *
 * C.1 owns the routes, their flag gate and every entry point that navigates
 * to them; C.2 fills the bodies. What is pinned here is what C.1 is
 * responsible for: both pages exist as default exports, render, and name
 * themselves with the feature's one string so the header's beta badge
 * matches (AppHeader's BETA_FEATURES).
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/core/components/AppHeader/AppHeader', () => ({
  default: ({ featureName }: { featureName?: string }) => (
    <div data-testid="header" data-feature={featureName} />
  ),
}));

vi.mock('@ionic/react', () => ({
  IonPage: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="page">{children}</div>
  ),
  IonContent: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

import SupportPage from './SupportPage';
import SupportTicketPage from './SupportTicketPage';
import { SUPPORT_STRINGS } from '../supportStrings';

describe.each([
  ['SupportPage', SupportPage],
  ['SupportTicketPage', SupportTicketPage],
])('%s', (_name, Page) => {
  it('renders under the feature name the beta badge matches', () => {
    render(<Page />);
    expect(screen.getByTestId('page')).toBeInTheDocument();
    expect(screen.getByTestId('header')).toHaveAttribute(
      'data-feature',
      SUPPORT_STRINGS.featureName,
    );
  });
});
