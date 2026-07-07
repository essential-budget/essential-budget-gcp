/**
 * Unit tests: createUploadPlaceholder (instant-upload plan, IP3 + IP7).
 *
 * The synthetic placeholder must be a valid pst:'P' Receipt (so ReceiptListItem
 * renders it as the "Reading receipt…" card) carrying a clearly-synthetic
 * `pending:<n>` id that never collides with a real (UUID) receipt id.
 */
import { describe, it, expect } from 'vitest';
import { createUploadPlaceholder } from './uploadPlaceholder';

describe('createUploadPlaceholder', () => {
  it('builds a pst:P receipt scoped to the budget and capture source', () => {
    const placeholder = createUploadPlaceholder(0, 'budget-1', 'library');
    expect(placeholder.pst).toBe('P');
    expect(placeholder.bgt).toBe('budget-1');
    expect(placeholder.src).toBe('library');
    // A positive version + present required fields keep it a valid Receipt.
    expect(placeholder.ver).toBeGreaterThan(0);
    expect(placeholder.cre).toBeInstanceOf(Date);
    expect(placeholder.upd).toBeInstanceOf(Date);
    expect(placeholder.lineCount).toBe(0);
    expect(placeholder.segs).toBe(1);
  });

  it('uses a clearly-synthetic pending:<counter> id that reflects the counter', () => {
    expect(createUploadPlaceholder(0, 'b', 'camera').id).toBe('pending:0');
    expect(createUploadPlaceholder(7, 'b', 'camera').id).toBe('pending:7');
  });

  it('never produces a real (non-pending) receipt id', () => {
    const id = createUploadPlaceholder(3, 'b', 'file').id;
    expect(id.startsWith('pending:')).toBe(true);
  });
});
