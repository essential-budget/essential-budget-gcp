/**
 * useVisibilityGate tests (R-H2).
 *
 * The gate must run work immediately while visible, buffer while hidden
 * (latest-wins for snapshots, in-order replay for deltas), and flush once
 * on re-enter. Ionic lifecycle hooks are mocked so the tests drive
 * enter/leave directly.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { useVisibilityGate } from './useVisibilityGate';

const lifecycle: { enter?: () => void; leave?: () => void } = {};

vi.mock('@ionic/react', () => ({
  useIonViewWillEnter: (cb: () => void) => {
    lifecycle.enter = cb;
  },
  useIonViewWillLeave: (cb: () => void) => {
    lifecycle.leave = cb;
  },
}));

type Gate = ReturnType<typeof useVisibilityGate>;

function Harness({ onGate }: { onGate: (gate: Gate) => void }) {
  onGate(useVisibilityGate());
  return null;
}

function setup(): { gate: Gate } {
  let gate!: Gate;
  render(
    <Harness
      onGate={(g) => {
        gate = g;
      }}
    />,
  );
  return {
    get gate() {
      return gate;
    },
  };
}

describe('useVisibilityGate', () => {
  beforeEach(() => {
    lifecycle.enter = undefined;
    lifecycle.leave = undefined;
  });

  it('runs work immediately while visible', () => {
    const { gate } = setup();
    const work = vi.fn();
    gate('k', work);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('buffers latest-wins per key while hidden and flushes once on enter', () => {
    const { gate } = setup();
    lifecycle.leave!();

    const applied: string[] = [];
    gate('accounts', () => applied.push('accounts-1'));
    gate('accounts', () => applied.push('accounts-2'));
    gate('items', () => applied.push('items-1'));
    expect(applied).toEqual([]);

    lifecycle.enter!();
    // Only the newest per key, in key insertion order.
    expect(applied).toEqual(['accounts-2', 'items-1']);

    // Flush is one-shot: re-entering again applies nothing further.
    lifecycle.enter!();
    expect(applied).toEqual(['accounts-2', 'items-1']);
  });

  it('queue mode replays every delta in arrival order', () => {
    const { gate } = setup();
    lifecycle.leave!();

    const applied: string[] = [];
    gate('added', () => applied.push('add-1'), 'queue');
    gate('removed', () => applied.push('remove-1'), 'queue');
    gate('added', () => applied.push('add-2'), 'queue');

    lifecycle.enter!();
    expect(applied).toEqual(['add-1', 'add-2', 'remove-1']);
  });

  it('resumes immediate execution after re-enter', () => {
    const { gate } = setup();
    lifecycle.leave!();
    gate('k', () => {});
    lifecycle.enter!();

    const work = vi.fn();
    gate('k', work);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('one throwing buffered task does not block the rest of the flush', () => {
    const { gate } = setup();
    lifecycle.leave!();

    const applied: string[] = [];
    gate('bad', () => {
      throw new Error('boom');
    });
    gate('good', () => applied.push('good'));

    expect(() => lifecycle.enter!()).not.toThrow();
    expect(applied).toEqual(['good']);
  });
});
