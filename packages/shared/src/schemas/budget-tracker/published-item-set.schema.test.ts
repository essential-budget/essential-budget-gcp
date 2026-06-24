import { describe, it, expect } from 'vitest';
import {
  PublishHeadlineSchema,
  PublishedItemSetSchema,
  PublicSnapshotViewSchema,
  ImportSnapshotSchema,
  ImportResultSchema,
} from './published-item-set.schema';

/**
 * Published item-set schemas (plan sections 5, 8; D8): the publish API boundary.
 * The publish body carries only opt-ins (the source id + budget come from the
 * path); the artifact + public view round-trip the frozen snapshot.
 */

describe('PublishHeadlineSchema', () => {
  it('accepts an empty body (no disclosure - the D8 default)', () => {
    expect(PublishHeadlineSchema.safeParse({}).success).toBe(true);
  });

  it('accepts an opt-in non-negative integer headlineTotal', () => {
    const parsed = PublishHeadlineSchema.safeParse({ headlineTotal: 4200 });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.headlineTotal).toBe(4200);
  });

  it('rejects a negative headlineTotal', () => {
    expect(PublishHeadlineSchema.safeParse({ headlineTotal: -1 }).success).toBe(
      false,
    );
  });

  it('rejects a fractional headlineTotal (cents are integers)', () => {
    expect(
      PublishHeadlineSchema.safeParse({ headlineTotal: 9.99 }).success,
    ).toBe(false);
  });
});

describe('PublishedItemSetSchema', () => {
  const base = {
    id: 'p1',
    slug: 'weekly-groceries-abc123',
    kind: 'list' as const,
    title: 'Weekly groceries',
    srcListId: 'l1',
    srcRecipeId: null,
    snapshot: { kind: 'list' as const, title: 'Weekly groceries', items: [] },
    cre: '2026-06-23T00:00:00.000Z',
    upd: '2026-06-23T00:00:00.000Z',
  };

  it('accepts a published list artifact and coerces dates', () => {
    const parsed = PublishedItemSetSchema.safeParse(base);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.cre instanceof Date).toBe(true);
    expect(parsed.success && parsed.data.srcRecipeId).toBeNull();
  });

  it('accepts a recipe artifact carrying snapshot metadata', () => {
    const parsed = PublishedItemSetSchema.safeParse({
      ...base,
      kind: 'recipe',
      srcListId: null,
      srcRecipeId: 'r1',
      snapshot: {
        kind: 'recipe',
        title: 'Pancakes',
        items: [{ nm: 'flour', qty: 2, unit: 'cup' }],
        instructions: 'Mix and cook.',
        servings: 4,
      },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an invalid kind', () => {
    expect(
      PublishedItemSetSchema.safeParse({ ...base, kind: 'budget' }).success,
    ).toBe(false);
  });
});

describe('PublicSnapshotViewSchema', () => {
  it('accepts the minimal public view (no owner/budget identity)', () => {
    const parsed = PublicSnapshotViewSchema.safeParse({
      slug: 'pancakes-xyz789',
      kind: 'recipe',
      title: 'Pancakes',
      snapshot: { kind: 'recipe', title: 'Pancakes', items: [] },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a view missing the snapshot', () => {
    expect(
      PublicSnapshotViewSchema.safeParse({
        slug: 's',
        kind: 'list',
        title: 't',
      }).success,
    ).toBe(false);
  });
});

describe('ImportSnapshotSchema', () => {
  it('accepts a slug to import', () => {
    const parsed = ImportSnapshotSchema.safeParse({ slug: 'pancakes-abc123' });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.slug).toBe('pancakes-abc123');
  });

  it('rejects a blank slug', () => {
    expect(ImportSnapshotSchema.safeParse({ slug: '' }).success).toBe(false);
  });

  it('rejects a missing slug', () => {
    expect(ImportSnapshotSchema.safeParse({}).success).toBe(false);
  });

  it('rejects an over-long slug', () => {
    expect(
      ImportSnapshotSchema.safeParse({ slug: 'x'.repeat(121) }).success,
    ).toBe(false);
  });
});

describe('ImportResultSchema', () => {
  it('accepts a list import result', () => {
    const parsed = ImportResultSchema.safeParse({ kind: 'list', id: 'l1' });
    expect(parsed.success).toBe(true);
  });

  it('accepts a recipe import result', () => {
    expect(
      ImportResultSchema.safeParse({ kind: 'recipe', id: 'r1' }).success,
    ).toBe(true);
  });

  it('rejects an invalid kind', () => {
    expect(
      ImportResultSchema.safeParse({ kind: 'budget', id: 'x' }).success,
    ).toBe(false);
  });
});
