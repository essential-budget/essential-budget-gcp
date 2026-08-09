/**
 * FirstRunCallout: a one-time hint that points at a control.
 *
 * Pins the contract every caller depends on: it shows once, a dismissal is
 * durable, an unavailable control records nothing (so the hint still waits for
 * the first visit that can act on it), and a storage failure degrades to
 * once-per-session instead of nagging or crashing.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@ionic/react', () => ({
  IonButton: ({
    children,
    onClick,
    ...rest
  }: {
    children: React.ReactNode;
    onClick?: () => void;
  }) => (
    <button onClick={onClick} {...rest}>
      {children}
    </button>
  ),
}));

import { FirstRunCallout } from './FirstRunCallout';

const KEY = 'test.callout';

/** A mounted anchor, held in state exactly as callers do. */
const Harness: React.FC<{
  storageKey?: string;
  enabled?: boolean;
  withAnchor?: boolean;
}> = ({ storageKey = KEY, enabled = true, withAnchor = true }) => {
  const [anchor, setAnchor] = React.useState<HTMLButtonElement | null>(null);
  return (
    <>
      <button ref={setAnchor} data-testid="anchor" />
      <FirstRunCallout
        storageKey={storageKey}
        message="This button does the thing."
        anchor={withAnchor ? anchor : null}
        enabled={enabled}
        testId="callout"
      />
    </>
  );
};

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('FirstRunCallout', () => {
  it('shows the message anchored to the control on a first visit', () => {
    render(<Harness />);
    expect(screen.getByTestId('callout').textContent).toContain(
      'This button does the thing.',
    );
  });

  it('draws the arrow WITH its outline path, not as a bare wedge', () => {
    // FloatingArrow renders the outline as a second, clipped path, and ONLY
    // when `strokeWidth` is passed as a prop (CSS `stroke-width` leaves the
    // prop at 0). Without it the arrow is a borderless wedge hanging off a
    // bordered panel, which is how this shipped once. Two paths = outline +
    // fill; one path = the regression.
    render(<Harness />);
    const arrow = screen
      .getByTestId('callout')
      .querySelector('svg.first-run-callout__arrow');
    expect(arrow).not.toBeNull();
    expect(arrow!.querySelectorAll('path')).toHaveLength(2);
  });

  it('waits for the anchor to mount rather than rendering unanchored', () => {
    render(<Harness withAnchor={false} />);
    expect(screen.queryByTestId('callout')).toBeNull();
  });

  it('"Got it" dismisses it and records the key durably', () => {
    const { unmount } = render(<Harness />);
    fireEvent.click(screen.getByTestId('callout-dismiss'));

    expect(screen.queryByTestId('callout')).toBeNull();
    expect(localStorage.getItem(KEY)).toBe('true');

    unmount();
    render(<Harness />);
    expect(screen.queryByTestId('callout')).toBeNull();
  });

  it('a recorded key keeps it hidden from the first render (no flash)', () => {
    localStorage.setItem(KEY, 'true');
    render(<Harness />);
    expect(screen.queryByTestId('callout')).toBeNull();
  });

  it('scopes by key, so an unrelated hint still shows', () => {
    localStorage.setItem(KEY, 'true');
    render(<Harness storageKey="test.other" />);
    expect(screen.getByTestId('callout')).toBeTruthy();
  });

  it('disabled renders nothing AND records nothing', () => {
    render(<Harness enabled={false} />);
    expect(screen.queryByTestId('callout')).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('a storage failure still stops it repeating within the session', () => {
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('private mode');
      });
    const getItem = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('private mode');
      });

    const key = 'test.callout.private';
    const first = render(<Harness storageKey={key} />);
    fireEvent.click(screen.getByTestId('callout-dismiss'));
    expect(screen.queryByTestId('callout')).toBeNull();

    // A remount in the same session must not bring it back, even though every
    // storage call throws.
    first.unmount();
    render(<Harness storageKey={key} />);
    expect(screen.queryByTestId('callout')).toBeNull();

    setItem.mockRestore();
    getItem.mockRestore();
  });
});
