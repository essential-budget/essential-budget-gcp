import { describe, it, expect } from 'vitest';
import { isValidUuid, areValidUuids } from './ValidationUtils';

describe('ValidationUtils', () => {
  describe('isValidUuid', () => {
    it('should return true for valid lowercase UUID', () => {
      expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    });

    it('should return true for valid uppercase UUID', () => {
      expect(isValidUuid('550E8400-E29B-41D4-A716-446655440000')).toBe(true);
    });

    it('should return true for valid mixed case UUID', () => {
      expect(isValidUuid('550e8400-E29B-41d4-A716-446655440000')).toBe(true);
    });

    it('should return true for all-zeros UUID', () => {
      expect(isValidUuid('00000000-0000-0000-0000-000000000000')).toBe(true);
    });

    it('should return false for empty string', () => {
      expect(isValidUuid('')).toBe(false);
    });

    it('should return false for string without hyphens', () => {
      expect(isValidUuid('550e8400e29b41d4a716446655440000')).toBe(false);
    });

    it('should return false for string with wrong segment lengths', () => {
      expect(isValidUuid('550e840-0e29b-41d4-a716-446655440000')).toBe(false);
    });

    it('should return false for string with invalid characters', () => {
      expect(isValidUuid('550e8400-e29b-41d4-a716-44665544000g')).toBe(false);
    });

    it('should return false for random string', () => {
      expect(isValidUuid('not-a-uuid')).toBe(false);
    });

    it('should return false for UUID with extra characters', () => {
      expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000-extra')).toBe(
        false,
      );
    });

    it('should return false for UUID with prefix', () => {
      expect(isValidUuid('prefix-550e8400-e29b-41d4-a716-446655440000')).toBe(
        false,
      );
    });
  });

  describe('areValidUuids', () => {
    it('should return true for empty array', () => {
      expect(areValidUuids([])).toBe(true);
    });

    it('should return true for array of valid UUIDs', () => {
      expect(
        areValidUuids([
          '550e8400-e29b-41d4-a716-446655440000',
          '6ba7b810-9dad-11d1-80b4-00c04fd430c8',
        ]),
      ).toBe(true);
    });

    it('should return false if any UUID is invalid', () => {
      expect(
        areValidUuids(['550e8400-e29b-41d4-a716-446655440000', 'not-a-uuid']),
      ).toBe(false);
    });

    it('should return false if all UUIDs are invalid', () => {
      expect(areValidUuids(['invalid1', 'invalid2'])).toBe(false);
    });

    it('should return true for single valid UUID', () => {
      expect(areValidUuids(['550e8400-e29b-41d4-a716-446655440000'])).toBe(
        true,
      );
    });

    it('should return false for single invalid UUID', () => {
      expect(areValidUuids(['invalid'])).toBe(false);
    });
  });
});
