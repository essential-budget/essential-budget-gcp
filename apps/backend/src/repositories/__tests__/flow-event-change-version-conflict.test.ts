/**
 * Version conflict error tests for the flow-event-change repository
 *
 * Tests the VersionConflictError class used by upsert() when version mismatch is detected.
 * The actual SQL-level version check (SELECT FOR UPDATE + version comparison) requires
 * a live database and is covered by the version trigger in migration 039.
 */

import { describe, it, expect } from 'bun:test';
import {
  VersionConflictError,
  isVersionConflictError,
  versionConflictMessage,
} from '../../errors/version-conflict.error';

describe('VersionConflictError', () => {
  it('has correct properties', () => {
    const error = new VersionConflictError(
      'This event changed since you opened it.',
      5,
      { id: 'change-1', schId: 'sch-1', pos: 0, nm: 'Server Name', ver: 5 },
    );

    expect(error.name).toBe('VersionConflictError');
    expect(error.message).toBe('This event changed since you opened it.');
    expect(error.statusCode).toBe(409);
    expect(error.code).toBe('VERSION_CONFLICT');
    expect(error.currentVersion).toBe(5);
    expect(error.currentData).toEqual({
      id: 'change-1',
      schId: 'sch-1',
      pos: 0,
      nm: 'Server Name',
      ver: 5,
    });
  });

  it('is an instance of Error', () => {
    const error = new VersionConflictError('test', 1, {});
    expect(error instanceof Error).toBe(true);
  });

  it('preserves generic type for currentData', () => {
    interface ChangeData {
      id: string;
      ver: number;
    }

    const data: ChangeData = { id: 'c-1', ver: 3 };
    const error = new VersionConflictError<ChangeData>('conflict', 3, data);

    // TypeScript ensures currentData is ChangeData
    expect(error.currentData.id).toBe('c-1');
    expect(error.currentData.ver).toBe(3);
  });
});

describe('isVersionConflictError', () => {
  it('returns true for VersionConflictError instances', () => {
    const error = new VersionConflictError('test', 1, {});
    expect(isVersionConflictError(error)).toBe(true);
  });

  it('returns false for regular Error', () => {
    expect(isVersionConflictError(new Error('test'))).toBe(false);
  });

  it('returns false for null/undefined', () => {
    expect(isVersionConflictError(null)).toBe(false);
    expect(isVersionConflictError(undefined)).toBe(false);
  });

  it('returns false for non-error objects', () => {
    expect(isVersionConflictError('string')).toBe(false);
    expect(isVersionConflictError(42)).toBe(false);
    expect(isVersionConflictError({ code: 'VERSION_CONFLICT' })).toBe(false);
  });
});

describe('VersionConflictError - HTTP response format', () => {
  it('produces correct 409 response payload structure', () => {
    const serverData = {
      id: 'change-abc',
      budgetId: 'budget-1',
      itemId: 'item-1',
      schId: 'sch-1',
      pos: 3,
      nm: 'Updated by other user',
      amt: 150,
      ver: 7,
    };

    const error = new VersionConflictError(
      'This event changed since you opened it. Please refresh and try again.',
      7,
      serverData,
    );

    // Verify the structure that the route handler would use to build the 409 response
    const responseBody = {
      code: error.code,
      error: error.message,
      currentVersion: error.currentVersion,
      currentData: error.currentData,
    };

    expect(responseBody).toEqual({
      code: 'VERSION_CONFLICT',
      error:
        'This event changed since you opened it. Please refresh and try again.',
      currentVersion: 7,
      currentData: serverData,
    });
  });

  it('matches the format expected by frontend ApiClient 409 parser', () => {
    // Frontend ApiClient expects: { code: 'VERSION_CONFLICT', currentVersion: number, currentData: T }
    const error = new VersionConflictError('conflict', 5, { id: 'x', ver: 5 });

    // These are the exact fields the frontend checks
    expect(error.code).toBe('VERSION_CONFLICT');
    expect(typeof error.currentVersion).toBe('number');
    expect(error.currentData).toBeDefined();
  });
});

describe('versionConflictMessage (bug batch plan L1)', () => {
  it('names the entity and never guesses who changed it', () => {
    const message = versionConflictMessage('receipt');
    expect(message).toBe(
      'This receipt changed since you opened it. Please refresh and try again.',
    );
    expect(message).not.toMatch(/another user|someone else/i);
  });
});
