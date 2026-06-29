/**
 * CommunityGateBody tests (Plan 2.5 correction). The recruiting / opt-in states:
 * card-free copy, a link to Settings, and - critically - the build-your-area
 * states recruit NEIGHBORS (never "keep scanning") and show progress as a coarse
 * percentage rounded to the nearest 25%, never a raw count or a fine percentage
 * that could be inverted to one.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { CommunityDashboard } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockShareInvite, mockNavigate } = vi.hoisted(() => ({
  mockShareInvite: vi.fn(),
  mockNavigate: vi.fn(),
}));

vi.mock('../shareInvite', () => ({ shareInvite: mockShareInvite }));
vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));
vi.mock('@/core/features/app/Routes', () => ({
  ROUTES: { USER_SETTINGS: '/user/settings' },
}));
vi.mock('@ionic/react', () => ({
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonProgressBar: ({ value }: any) => (
    <div data-testid="ion-progress-bar" data-value={value} />
  ),
  IonButton: ({ children, onClick, ...rest }: any) => (
    <button data-testid={rest['data-testid']} onClick={onClick}>
      {children}
    </button>
  ),
}));

import CommunityGateBody from './CommunityGateBody';

const dash = (over: Partial<CommunityDashboard>): CommunityDashboard => ({
  access: { sharing: true, hasRecentReceipt: true, eligible: true },
  area: { country: 'US', state: 'ID', city: 'Boise', postal: '83702' },
  level: null,
  availableLevels: [],
  areaProgressPercent: null,
  comparisons: [],
  summary: null,
  ...over,
});

beforeEach(() => {
  mockShareInvite.mockReset().mockResolvedValue('shared');
  mockNavigate.mockReset();
});

describe('CommunityGateBody', () => {
  it('optin links to Settings', () => {
    render(<CommunityGateBody state="optin" dashboard={dash({})} />);
    expect(screen.getByTestId('community-gate-optin')).toBeTruthy();
    fireEvent.click(screen.getByTestId('shared-settings-link'));
    expect(mockNavigate).toHaveBeenCalledWith('/user/settings');
  });

  it('setarea asks only for an optional ZIP', () => {
    render(<CommunityGateBody state="setarea" dashboard={dash({})} />);
    const body = screen.getByTestId('community-gate-setarea').textContent ?? '';
    expect(body).toMatch(/optional ZIP/i);
    expect(body).not.toMatch(/city/i);
    expect(body).not.toMatch(/state/i);
    expect(screen.getByText('Add ZIP in Settings')).toBeTruthy();
  });

  it('buildarea (area still filling) shows a coarse percentage, never an exact count', () => {
    render(
      <CommunityGateBody
        state="buildarea"
        dashboard={dash({ areaProgressPercent: 75 })}
      />,
    );
    const progress = screen.getByTestId('buildarea-progress').textContent ?? '';
    expect(progress).toContain('75%');
    // Coarse on purpose: the only number shown is the nearest-25% bucket, which
    // can't be inverted to an exact contributor count.
    const numbers = progress.match(/\d+/g) ?? [];
    expect(numbers).toEqual(['75']);
    expect(Number(numbers[0]) % 25).toBe(0);
  });

  it('buildarea (area active) recruits neighbors, never "keep scanning"', () => {
    render(
      <CommunityGateBody
        state="buildarea"
        dashboard={dash({ areaProgressPercent: 100 })}
      />,
    );
    const products = screen.getByTestId('buildarea-products').textContent ?? '';
    expect(products).toMatch(/neighbor/i);
    expect(products).not.toMatch(/keep scanning/i);
    // No contradictory progress stepper when the area is already active.
    expect(screen.queryByTestId('buildarea-progress')).toBeNull();
  });

  it('the invite button triggers the share', async () => {
    render(
      <CommunityGateBody
        state="buildarea"
        dashboard={dash({ areaProgressPercent: 75 })}
      />,
    );
    fireEvent.click(screen.getByTestId('buildarea-share'));
    await waitFor(() => expect(mockShareInvite).toHaveBeenCalled());
  });
});
