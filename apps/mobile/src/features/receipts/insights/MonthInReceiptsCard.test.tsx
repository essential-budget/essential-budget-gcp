/**
 * MonthInReceiptsCard tests (Plan 2, Phase 2.0c; free for all in Phase A). The
 * dashboard launcher opens the recap deck for the right period; recaps are
 * free + shareable for everyone now (no tier/unlock copy). The deck is stubbed
 * (its own behavior is covered in RecapDeckModal.test).
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('./RecapDeckModal', () => ({
  default: ({ isOpen, period, periodKey }: any) => (
    <div
      data-testid="deck"
      data-open={String(isOpen)}
      data-period={period}
      data-key={periodKey}
    />
  ),
}));

import MonthInReceiptsCard from './MonthInReceiptsCard';

describe('MonthInReceiptsCard', () => {
  it('opens the month deck, then the year deck', () => {
    render(<MonthInReceiptsCard budgetId="b1" currency="USD" />);
    // Free + shareable for everyone: it always reads "View recap", never a
    // locked "Preview recap".
    expect(screen.getByTestId('recap-open-month').textContent).toBe(
      'View recap',
    );
    expect(screen.getByTestId('deck').getAttribute('data-open')).toBe('false');

    fireEvent.click(screen.getByTestId('recap-open-month'));
    expect(screen.getByTestId('deck').getAttribute('data-open')).toBe('true');
    expect(screen.getByTestId('deck').getAttribute('data-period')).toBe(
      'month',
    );

    fireEvent.click(screen.getByTestId('recap-open-year'));
    expect(screen.getByTestId('deck').getAttribute('data-period')).toBe('year');
  });
});
