import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';

vi.mock('@/core/features/subscription/components/SubscriptionView', () => ({
  SubscriptionView: () => <div data-testid="subscription-view" />,
}));

import { TransactionInputPanel } from './TransactionInputPanel';

const inputContent = <div data-testid="input-content">File upload area</div>;

describe('TransactionInputPanel', () => {
  it('renders the input for a subscriber on a Premium mode', () => {
    render(
      <TransactionInputPanel
        isPremium
        requiresPremium
        inputContent={inputContent}
      />,
    );
    expect(screen.getByTestId('input-content')).toBeTruthy();
    expect(screen.queryByTestId('subscription-view')).toBeNull();
  });

  it('shows the upgrade panel instead of the input to a free user on a Premium mode', () => {
    render(
      <TransactionInputPanel
        isPremium={false}
        requiresPremium
        inputContent={inputContent}
      />,
    );
    expect(screen.queryByTestId('input-content')).toBeNull();
    expect(screen.getByTestId('subscription-view')).toBeTruthy();
  });

  it('renders the input to a free user on a free mode (matching)', () => {
    render(
      <TransactionInputPanel
        isPremium={false}
        requiresPremium={false}
        inputContent={inputContent}
      />,
    );
    expect(screen.getByTestId('input-content')).toBeTruthy();
    expect(screen.queryByTestId('subscription-view')).toBeNull();
  });
});
