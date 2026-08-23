/**
 * ErrorLogItem render tests: the full message is in the DOM (the one-line
 * ellipsis is CSS, so the dialog and screen readers still get the whole
 * text), the time renders, "Reported" renders only once reported, and a tap
 * opens the entry by id.
 */

import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ErrorLogItem from './ErrorLogItem';
import type { ErrorLogEntry } from '../store/errorLog.store';

function buildEntry(overrides: Partial<ErrorLogEntry> = {}): ErrorLogEntry {
  return {
    id: 'entry-1',
    at: new Date(Date.now() - 3 * 60_000).toISOString(),
    message: 'Server error. Please try again later.',
    name: 'SERVER_ERROR',
    detail: null,
    url: 'https://app.example/tracker/budgets',
    reportedAt: null,
    ...overrides,
  };
}

describe('ErrorLogItem', () => {
  it('renders the full message in the DOM (the ellipsis is CSS, not truncation)', () => {
    const message =
      'The budget "A deliberately long budget name that the toast would have cut" could not be created: injected failure';
    render(<ErrorLogItem entry={buildEntry({ message })} onOpen={vi.fn()} />);
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.getByText(message)).toHaveClass('error-log-message');
  });

  it('renders the time ago', () => {
    render(<ErrorLogItem entry={buildEntry()} onOpen={vi.fn()} />);
    expect(screen.getByText('3 minutes ago')).toBeInTheDocument();
  });

  it('does not render "Reported" until the entry is reported', () => {
    render(<ErrorLogItem entry={buildEntry()} onOpen={vi.fn()} />);
    expect(screen.queryByText('Reported')).toBeNull();
  });

  it('renders "Reported" once reportedAt is set', () => {
    render(
      <ErrorLogItem
        entry={buildEntry({ reportedAt: new Date().toISOString() })}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByText('Reported')).toBeInTheDocument();
  });

  it('calls onOpen with the entry itself when tapped (the panel pins that object)', () => {
    const onOpen = vi.fn();
    const entry = buildEntry({ id: 'abc' });
    render(<ErrorLogItem entry={entry} onOpen={onOpen} />);
    fireEvent.click(screen.getByTestId('error-log-item'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(entry);
    expect(onOpen.mock.calls[0][0]).toBe(entry);
  });

  it('is a row in the notification-item family with the danger glyph', () => {
    const { container } = render(
      <ErrorLogItem entry={buildEntry()} onOpen={vi.fn()} />,
    );
    const item = container.querySelector('ion-item.notification-item');
    expect(item).not.toBeNull();
    expect(item).toHaveClass('error-log-item');
    expect(container.querySelector('.error-log-icon')).not.toBeNull();
  });
});
