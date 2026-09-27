import { describe, it, expect } from 'vitest';
import {
  VersionConflictError,
  isVersionConflictError,
} from '../src/core/VersionConflictError.js';

describe('VersionConflictError', () => {
  describe('constructor', () => {
    it('sets all properties correctly', () => {
      const data = { id: 'a1', nm: 'Server Name', ver: 5 };
      const error = new VersionConflictError('Version mismatch', 5, data);

      expect(error.message).toBe('Version mismatch');
      expect(error.name).toBe('VersionConflictError');
      expect(error.code).toBe('VERSION_CONFLICT');
      expect(error.statusCode).toBe(409);
      expect(error.currentVersion).toBe(5);
      expect(error.currentData).toBe(data);
    });

    it('extends Error', () => {
      const error = new VersionConflictError('msg', 1, null);

      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(VersionConflictError);
    });

    it('has a stack trace', () => {
      const error = new VersionConflictError('msg', 1, null);

      expect(error.stack).toBeDefined();
      expect(error.stack).toContain('VersionConflictError');
    });

    it('preserves generic type for currentData', () => {
      const numericData = 42;
      const error = new VersionConflictError<number>('msg', 1, numericData);
      expect(error.currentData).toBe(42);

      const arrayData = [1, 2, 3];
      const error2 = new VersionConflictError<number[]>('msg', 2, arrayData);
      expect(error2.currentData).toEqual([1, 2, 3]);
    });

    it('properties are readonly', () => {
      const error = new VersionConflictError('msg', 1, { foo: 'bar' });

      // TypeScript enforces readonly at compile time. At runtime,
      // these properties are set via class field declarations.
      expect(error.name).toBe('VersionConflictError');
      expect(error.code).toBe('VERSION_CONFLICT');
      expect(error.statusCode).toBe(409);
    });
  });

  describe('modifiedBy (R005c)', () => {
    it('carries the attribution the API client validated', () => {
      const error = new VersionConflictError(
        'msg',
        4,
        {},
        {
          kind: 'member',
          label: 'sam',
        },
      );

      expect(error.modifiedBy).toEqual({ kind: 'member', label: 'sam' });
    });

    it('is absent when the server sent none (every non-account 409)', () => {
      const error = new VersionConflictError('msg', 4, {});

      expect(error.modifiedBy).toBeUndefined();
    });
  });

  describe('isVersionConflictError', () => {
    it('returns true for VersionConflictError instances', () => {
      const error = new VersionConflictError('msg', 1, {});
      expect(isVersionConflictError(error)).toBe(true);
    });

    it('returns false for plain Error', () => {
      expect(isVersionConflictError(new Error('msg'))).toBe(false);
    });

    it('returns false for null', () => {
      expect(isVersionConflictError(null)).toBe(false);
    });

    it('returns false for undefined', () => {
      expect(isVersionConflictError(undefined)).toBe(false);
    });

    it('returns false for non-error objects', () => {
      expect(isVersionConflictError({ code: 'VERSION_CONFLICT' })).toBe(false);
      expect(isVersionConflictError('string error')).toBe(false);
      expect(isVersionConflictError(42)).toBe(false);
    });

    it('returns false for similar-looking objects that are not instances', () => {
      const fakeError = {
        name: 'VersionConflictError',
        code: 'VERSION_CONFLICT',
        statusCode: 409,
        currentVersion: 1,
        currentData: {},
        message: 'fake',
      };
      expect(isVersionConflictError(fakeError)).toBe(false);
    });
  });
});
