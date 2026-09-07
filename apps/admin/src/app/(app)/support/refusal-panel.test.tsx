/**
 * The module's one refusal panel (R5). The rule it encodes - Retry is
 * offered only where it can help - is tested directly as well as through
 * the rendering, because it is a rule rather than a rendering detail.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { InlineRefusal, RefusalPanel, isRetryable } from './refusal-panel';
import { SUPPORT_STRINGS, toRefusal } from './strings';

describe('isRetryable', () => {
  it('offers Retry for everything except the two the operator must fix', () => {
    expect(isRetryable(toRefusal('NO_SESSION', 401))).toBe(false);
    expect(isRetryable(toRefusal('ADMIN_KEY_REQUIRED', 401))).toBe(false);
    expect(isRetryable(toRefusal('NOT_STAFF', 403))).toBe(false);
    expect(isRetryable(toRefusal('NOT_ALLOWLISTED', 403))).toBe(false);
    expect(isRetryable(toRefusal('NOT_FOUND', 404))).toBe(true);
    expect(isRetryable(toRefusal(null, 502))).toBe(true);
    expect(isRetryable(toRefusal('NETWORK_FAILED', 0))).toBe(true);
  });
});

describe('RefusalPanel', () => {
  it('shows the words the mapper chose and retries on demand', () => {
    const onRetry = vi.fn();
    render(
      <RefusalPanel
        refusal={toRefusal('UPSTREAM_UNREACHABLE', 502)}
        onRetry={onRetry}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(
      SUPPORT_STRINGS.refusal.UPSTREAM_UNREACHABLE,
    );
    fireEvent.click(
      screen.getByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    );
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('tells the two 403s apart and offers neither of them a retry', () => {
    const onRetry = vi.fn();
    const { unmount } = render(
      <RefusalPanel refusal={toRefusal('NOT_STAFF', 403)} onRetry={onRetry} />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      SUPPORT_STRINGS.refusal.NOT_STAFF,
    );
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    ).not.toBeInTheDocument();
    unmount();

    render(
      <RefusalPanel
        refusal={toRefusal('NOT_ALLOWLISTED', 403)}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      SUPPORT_STRINGS.refusal.NOT_ALLOWLISTED,
    );
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    ).not.toBeInTheDocument();
    expect(onRetry).not.toHaveBeenCalled();
  });
});

describe('InlineRefusal', () => {
  it('says the same words with no Retry of its own', () => {
    // The composer's Send and the field editor's Save ARE the retry, so this
    // variant offers no second control - but the words still come from the
    // one mapper, which is the part that must not be duplicated.
    render(<InlineRefusal refusal={toRefusal('TICKET_CLOSED', 409)} />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      SUPPORT_STRINGS.refusal.TICKET_CLOSED,
    );
    expect(
      screen.queryByRole('button', { name: SUPPORT_STRINGS.state.retry }),
    ).not.toBeInTheDocument();
  });
});
