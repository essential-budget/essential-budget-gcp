import { describe, test, expect } from 'bun:test';

// base.repository imports db/config, which throws at module load when
// DATABASE_URL is unset. The package test script preloads test env; this
// fallback keeps the file runnable under a bare `bun test` as well.
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
const { BaseRepository } = await import('../base.repository');

/**
 * rethrowUniqueViolation maps Postgres unique-constraint violations
 * (code 23505) to a user-facing Error with the caller's message and
 * rethrows every other error unchanged. Item/category/account create
 * and update paths rely on both behaviors.
 */
class TestRepository extends BaseRepository<unknown> {
  rethrow(error: unknown, message: string): never {
    this.rethrowUniqueViolation(error, message);
  }
}

const repo = new TestRepository();

describe('rethrowUniqueViolation', () => {
  test('maps a 23505 error object to a user-facing Error', () => {
    const pgError = Object.assign(new Error('duplicate key value'), {
      code: '23505',
    });
    expect(() =>
      repo.rethrow(pgError, 'An item named "Rent" already exists'),
    ).toThrow('An item named "Rent" already exists');
  });

  test('maps a plain object with code 23505 (non-Error shape)', () => {
    expect(() =>
      repo.rethrow({ code: '23505' }, 'A category named "Food" already exists'),
    ).toThrow('A category named "Food" already exists');
  });

  test('rethrows other coded errors unchanged (same instance)', () => {
    const pgError = Object.assign(new Error('foreign key violation'), {
      code: '23503',
    });
    let caught: unknown;
    try {
      repo.rethrow(pgError, 'should not be used');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBe(pgError);
  });

  test('rethrows non-object errors unchanged', () => {
    let caught: unknown;
    try {
      repo.rethrow('boom', 'should not be used');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBe('boom');
  });

  test('rethrows errors without a code property unchanged', () => {
    const plain = new Error('no code here');
    let caught: unknown;
    try {
      repo.rethrow(plain, 'should not be used');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBe(plain);
  });
});
