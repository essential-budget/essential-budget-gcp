import { describe, expect, it } from 'vitest';
import {
  BUDGET_DELETION_KEEPS,
  BUDGET_DELETION_REMOVES,
} from './budget-deletion';

// The database binding (every key probed against a real delete) lives in the
// backend integration test budget-delete-cascade-inventory.test.ts. These
// checks guard the copy itself, which runs in CI where that suite does not.
describe('budget deletion inventory copy', () => {
  const all = [...BUDGET_DELETION_REMOVES, ...BUDGET_DELETION_KEEPS];

  it('gives every group a unique key and label', () => {
    expect(new Set(all.map((g) => g.key)).size).toBe(all.length);
    expect(new Set(all.map((g) => g.label)).size).toBe(all.length);
  });

  it('lists notifications among what the delete removes (R010)', () => {
    expect(BUDGET_DELETION_REMOVES.map((g) => g.key)).toContain(
      'notifications',
    );
  });

  it('never describes bank connections as removed', () => {
    for (const group of BUDGET_DELETION_REMOVES) {
      expect(group.label).not.toMatch(/bank/i);
    }
    expect(BUDGET_DELETION_KEEPS.map((g) => g.key)).toEqual([
      'bankConnections',
    ]);
  });

  it('writes no em dashes and no British checkbox words', () => {
    for (const group of all) {
      expect(group.label).not.toContain('\u2014');
      expect(group.label).not.toMatch(/\b(tick|ticked|untick)\b/i);
    }
  });
});
