/**
 * SupportRouteGate (support modal A2, R12 / S2): the three states of the
 * flag on `/user/support` and `/user/support/:ticketId`.
 *
 * The one that matters is `unknown`: a boolean flag reads false before
 * `user$` hydrates, and redirecting then would bounce a user who tapped a
 * "Support replied" notification straight back home before the page could
 * load. So the gate waits, and only a hydrated `off` redirects.
 */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Switch } from 'react-router-dom';

const { mockUseBetaFeatureState } = vi.hoisted(() => ({
  mockUseBetaFeatureState: vi.fn(),
}));

vi.mock('@/core/hooks/useBetaFeatureState', () => ({
  useBetaFeatureState: mockUseBetaFeatureState,
}));

vi.mock('@/core/components/DelayedSpinner', () => ({
  default: () => <div data-testid="spinner" />,
}));

import SupportRouteGate from './SupportRouteGate';
import { SUPPORT_BETA_FEATURE } from './SupportModalContext';
import { ROUTES } from '@/core/features/app/Routes';

function renderGate(state: 'unknown' | 'on' | 'off') {
  mockUseBetaFeatureState.mockReturnValue(state);
  return render(
    <MemoryRouter initialEntries={[ROUTES.USER_SUPPORT]}>
      <Switch>
        <Route exact path={ROUTES.HOME}>
          <div data-testid="home" />
        </Route>
        <Route exact path={ROUTES.USER_SUPPORT}>
          <SupportRouteGate>
            <div data-testid="page" />
          </SupportRouteGate>
        </Route>
      </Switch>
    </MemoryRouter>,
  );
}

beforeEach(() => mockUseBetaFeatureState.mockReset());

describe('SupportRouteGate', () => {
  it('waits, without redirecting, while the flag is unknown', () => {
    renderGate('unknown');
    expect(screen.getByTestId('spinner')).toBeInTheDocument();
    expect(screen.queryByTestId('home')).toBeNull();
    expect(screen.queryByTestId('page')).toBeNull();
  });

  it('redirects home once the flag is known to be off', () => {
    renderGate('off');
    expect(screen.getByTestId('home')).toBeInTheDocument();
    expect(screen.queryByTestId('page')).toBeNull();
  });

  it('renders the page with the flag on', () => {
    renderGate('on');
    expect(screen.getByTestId('page')).toBeInTheDocument();
  });

  it('gates on the same flag name as the server and the modal', () => {
    renderGate('on');
    expect(mockUseBetaFeatureState).toHaveBeenCalledWith(SUPPORT_BETA_FEATURE);
  });
});
