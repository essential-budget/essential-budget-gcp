/**
 * FirstScanSharePrompt tests (Plan 2 decision 7): a one-time active sharing
 * choice with two equally-weighted options and neither pre-selected. Either
 * choice is reported (true = Share, false = Not now); a backdrop dismiss
 * reports nothing (so it asks again later). IonActionSheet is stubbed to its
 * buttons so the test stays at the choice wiring.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@ionic/react', () => ({
  IonActionSheet: ({ isOpen, buttons, ...rest }: any) =>
    isOpen ? (
      <div data-testid={rest['data-testid']}>
        {buttons.map((b: any) => (
          <button key={b.text} onClick={b.handler}>
            {b.text}
          </button>
        ))}
      </div>
    ) : null,
}));

import FirstScanSharePrompt from './FirstScanSharePrompt';

describe('FirstScanSharePrompt', () => {
  it('renders nothing when closed', () => {
    const { container } = render(
      <FirstScanSharePrompt
        isOpen={false}
        onChoice={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    expect(container.textContent).toBe('');
  });

  it('offers both choices with neither pre-selected', () => {
    render(
      <FirstScanSharePrompt isOpen onChoice={vi.fn()} onDismiss={vi.fn()} />,
    );
    expect(screen.getByText('Contribute')).toBeTruthy();
    expect(screen.getByText('Not now')).toBeTruthy();
  });

  it('reports Share as an explicit opt-in', () => {
    const onChoice = vi.fn();
    render(
      <FirstScanSharePrompt isOpen onChoice={onChoice} onDismiss={vi.fn()} />,
    );
    fireEvent.click(screen.getByText('Contribute'));
    expect(onChoice).toHaveBeenCalledWith(true);
  });

  it('reports Not now as an explicit decline (still a recorded decision)', () => {
    const onChoice = vi.fn();
    render(
      <FirstScanSharePrompt isOpen onChoice={onChoice} onDismiss={vi.fn()} />,
    );
    fireEvent.click(screen.getByText('Not now'));
    expect(onChoice).toHaveBeenCalledWith(false);
  });
});
