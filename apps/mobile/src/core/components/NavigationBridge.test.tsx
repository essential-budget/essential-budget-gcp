import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import React from 'react';

const { mockNavigate } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
}));

vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import NavigationBridge from './NavigationBridge';
import {
  requestNavigation,
  subscribeToNavigationRequests,
} from '@/core/utils/navigation-requests';

describe('navigation-requests emitter', () => {
  it('delivers requests to subscribers and stops after unsubscribe', () => {
    const handler = vi.fn();
    const unsubscribe = subscribeToNavigationRequests(handler);

    requestNavigation('/somewhere');
    expect(handler).toHaveBeenCalledWith('/somewhere');

    unsubscribe();
    requestNavigation('/elsewhere');
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('is a no-op with no subscribers', () => {
    expect(() => requestNavigation('/nowhere')).not.toThrow();
  });
});

describe('NavigationBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('navigates through useNavigation when a request arrives', () => {
    render(<NavigationBridge />);

    requestNavigation('/user/notifications');

    expect(mockNavigate).toHaveBeenCalledWith('/user/notifications');
  });

  it('renders nothing', () => {
    const { container } = render(<NavigationBridge />);
    expect(container.firstChild).toBeNull();
  });

  it('stops handling requests after unmount', () => {
    const { unmount } = render(<NavigationBridge />);
    unmount();

    requestNavigation('/user/notifications');

    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
