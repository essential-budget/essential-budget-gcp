import { describe, test, expect } from 'bun:test';
import { CreateIconSchema } from '@my-eb-app/shared/schemas/budget-tracker';
import { createIconSetRepository } from '../icon-set.repository';

/**
 * M4 — the icon-set repository must sanitize untrusted SVG before it reaches
 * SQL on every write path. We inject a capturing mock as the repository's
 * `transactionClient` (BaseRepository uses it as its sql client) and stub the
 * side-effect / ownership / transform helpers so each method body runs to its
 * INSERT/UPDATE without a database.
 */
const MALICIOUS =
  '<svg onload="alert(1)"><script>alert(2)</script><path d="M0 0"/></svg>';

function makeCapturingRepo() {
  const captured: unknown[] = [];

  // Tagged-template calls: sql`... ${v} ...` -> sql(strings, ...values)
  const mockSql = Object.assign(
    (_strings: TemplateStringsArray, ...values: unknown[]) => {
      captured.push(...values);
      return Promise.resolve([
        { id: 'icon-1', key: 'Foo', svg: '', status: 'generated' },
      ]);
    },
    {
      // Dynamic builder path: sql.unsafe(query, params)
      unsafe: (_query: string, params: unknown[] = []) => {
        captured.push(...params);
        return Promise.resolve([{ id: 'icon-1', key: 'Foo' }]);
      },
    },
  );

  const repo = createIconSetRepository({
    transactionClient: mockSql,
  } as never);

  // Stub everything that isn't the write itself. The cast is scoped to these
  // assignments so the repository METHODS the tests call below still type-check
  // against the real signatures; loosening `repo` itself would let a renamed
  // method silently become a no-op stub.
  const stubs = repo as unknown as Record<string, unknown>;
  stubs.verifyOwnershipAndNotRevoked = async () => undefined;
  stubs.bumpIconSetVersion = async () => undefined;
  stubs.publishIconSetChangeEvent = async () => undefined;
  stubs.transformIconToFrontend = (row: unknown) => row;
  stubs.transformOverrideToFrontend = (row: unknown) => row;

  return { repo, captured };
}

function expectSanitized(captured: unknown[]) {
  const strings = captured.filter((v): v is string => typeof v === 'string');
  // The sanitized SVG is still present...
  expect(strings.some((s) => s.includes('<svg'))).toBe(true);
  // ...but no captured value carries the dangerous bits.
  for (const s of strings) {
    expect(s.toLowerCase()).not.toContain('onload');
    expect(s.toLowerCase()).not.toContain('<script');
  }
}

describe('icon-set repository sanitizes SVG on ingest (M4)', () => {
  test('upsertIcon sanitizes svg before INSERT', async () => {
    const { repo, captured } = makeCapturingRepo();
    await repo.upsertIcon('set-1', {
      key: 'Foo',
      nm: 'n',
      desc: 'd',
      svg: MALICIOUS,
      status: 'generated',
    });
    expectSanitized(captured);
  });

  test('upsertOverride sanitizes svg before INSERT', async () => {
    const { repo, captured } = makeCapturingRepo();
    await repo.upsertOverride('user-1', 'set-1', {
      key: 'Foo',
      svg: MALICIOUS,
    });
    expectSanitized(captured);
  });

  test('updateIconByKey sanitizes svg before UPDATE', async () => {
    const { repo, captured } = makeCapturingRepo();
    await repo.updateIconByKey('user-1', 'set-1', 'Foo', { svg: MALICIOUS });
    expectSanitized(captured);
  });
});

describe('AI-generated iconKey route validation (M4)', () => {
  // The /ai-generated route validates the route-param key with this exact schema.
  test('accepts PascalCase keys', () => {
    expect(CreateIconSchema.shape.key.safeParse('ShoppingCart').success).toBe(
      true,
    );
  });
  test('rejects keys with HTML/breakout characters', () => {
    expect(CreateIconSchema.shape.key.safeParse('Bad"key<x>').success).toBe(
      false,
    );
  });
  test('rejects non-PascalCase keys', () => {
    expect(CreateIconSchema.shape.key.safeParse('lowercase').success).toBe(
      false,
    );
    expect(CreateIconSchema.shape.key.safeParse('has space').success).toBe(
      false,
    );
  });
});
