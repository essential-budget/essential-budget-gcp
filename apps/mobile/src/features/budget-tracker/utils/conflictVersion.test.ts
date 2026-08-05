import { describe, it, expect } from 'vitest';
import { conflictVersion } from './conflictVersion';

describe('conflictVersion', () => {
  it('sends a positive integer version so the backend can reject a stale save', () => {
    expect(conflictVersion(1)).toEqual({ ver: 1 });
    expect(conflictVersion(42)).toEqual({ ver: 42 });
  });

  it('sends nothing when there is no version to send', () => {
    expect(conflictVersion(undefined)).toEqual({});
  });

  it('sends nothing for a legacy zero or negative version, which the schema would reject', () => {
    expect(conflictVersion(0)).toEqual({});
    expect(conflictVersion(-1)).toEqual({});
  });

  it('sends nothing for a non-integer version', () => {
    expect(conflictVersion(1.5)).toEqual({});
    expect(conflictVersion(NaN)).toEqual({});
  });
});
