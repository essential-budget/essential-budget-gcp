import { describe, it, expect } from 'bun:test';
import { mapBulkResolveError } from './bulk-resolve-error';

describe('mapBulkResolveError', () => {
  it('maps unique violations (23505) to already_resolved', () => {
    const err = Object.assign(
      new Error('duplicate key value violates unique constraint "..."'),
      { code: '23505' },
    );
    expect(mapBulkResolveError(err)).toBe('already_resolved');
  });

  it('maps foreign key violations (23503) to reference_not_found', () => {
    expect(
      mapBulkResolveError({ code: '23503', message: 'fkey violation' }),
    ).toBe('reference_not_found');
  });

  it('maps serialization failures and deadlocks to concurrent_update', () => {
    expect(mapBulkResolveError({ code: '40001' })).toBe('concurrent_update');
    expect(mapBulkResolveError({ code: '40P01' })).toBe('concurrent_update');
  });

  it('falls back to transaction_failed for unknown postgres codes', () => {
    expect(mapBulkResolveError({ code: '99999' })).toBe('transaction_failed');
  });

  it('falls back to transaction_failed for plain Error objects with no code', () => {
    expect(mapBulkResolveError(new Error('something broke'))).toBe(
      'transaction_failed',
    );
  });

  it('falls back to transaction_failed for non-error values', () => {
    expect(mapBulkResolveError(undefined)).toBe('transaction_failed');
    expect(mapBulkResolveError(null)).toBe('transaction_failed');
    expect(mapBulkResolveError('plain string')).toBe('transaction_failed');
  });

  it('never returns a value containing internal sql identifiers — even when the input does', () => {
    const err = Object.assign(
      new Error(
        'duplicate key value violates unique constraint "transactions_active_budget_id_item_id_position_date_amount__key"',
      ),
      { code: '23505' },
    );
    const mapped = mapBulkResolveError(err);
    expect(mapped).not.toContain('transactions_active');
    expect(mapped).not.toContain('constraint');
    expect(mapped).toBe('already_resolved');
  });
});
