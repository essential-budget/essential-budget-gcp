import { describe, it, expect } from 'vitest';
import {
  ConflictModifiedBySchema,
  parseConflictModifiedBy,
} from './version-conflict.schema';

describe('ConflictModifiedBySchema', () => {
  it('accepts the three kinds', () => {
    expect(parseConflictModifiedBy({ kind: 'self' })).toEqual({ kind: 'self' });
    expect(parseConflictModifiedBy({ kind: 'member', label: 'sam' })).toEqual({
      kind: 'member',
      label: 'sam',
    });
    expect(parseConflictModifiedBy({ kind: 'unknown' })).toEqual({
      kind: 'unknown',
    });
  });

  it('strips any extra field, so a user id can never reach the UI', () => {
    expect(
      parseConflictModifiedBy({
        kind: 'member',
        label: 'sam',
        pgUserId: '11111111-1111-4111-8111-111111111111',
      }),
    ).toEqual({ kind: 'member', label: 'sam' });
  });

  it('reads anything malformed as absent rather than throwing', () => {
    expect(parseConflictModifiedBy(undefined)).toBeUndefined();
    expect(parseConflictModifiedBy(null)).toBeUndefined();
    expect(parseConflictModifiedBy('self')).toBeUndefined();
    expect(parseConflictModifiedBy({ kind: 'admin' })).toBeUndefined();
    // A member without a name to show is not a member attribution.
    expect(parseConflictModifiedBy({ kind: 'member' })).toBeUndefined();
    expect(
      parseConflictModifiedBy({ kind: 'member', label: '' }),
    ).toBeUndefined();
  });

  it('is a discriminated union on kind', () => {
    expect(ConflictModifiedBySchema.safeParse({ kind: 'self' }).success).toBe(
      true,
    );
    expect(ConflictModifiedBySchema.safeParse({}).success).toBe(false);
  });
});
