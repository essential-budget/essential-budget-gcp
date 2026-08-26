/**
 * task-note-check.test.ts - the task/fix entry test must FAIL a note that
 * names a surface those tiers may not touch, and stay quiet on an allowed one.
 *
 * Runner: bun test scripts/dev/task-note-check.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { filesListed, refusalReasons } from './task-note-check';

const note = (files: string) =>
  [
    '# Task: x',
    '',
    '## Files',
    '',
    files,
    '',
    '## Tests that prove it',
    '',
  ].join('\n');

describe('filesListed', () => {
  test('reads paths under Files and stops at the next heading', () => {
    expect(filesListed(note('- apps/mobile/src/foo.ts\n- README.md'))).toEqual([
      'apps/mobile/src/foo.ts',
      'README.md',
    ]);
  });
});

describe('the R1 entry test, enforced', () => {
  test('a task note naming apps/backend/migrations/ is refused', () => {
    const reasons = refusalReasons(
      'task',
      note('apps/backend/migrations/999_thing.sql'),
    );
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons[0]).toContain('migration');
  });

  test('a task note naming a packages/ wire file is refused', () => {
    const reasons = refusalReasons(
      'task',
      note('packages/shared/src/schemas/item.ts'),
    );
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons[0]).toMatch(/wire file|schema/);
  });

  test('a task note naming published user docs is allowed (that is task, not fix)', () => {
    expect(
      refusalReasons('task', note('docs/user-documentation/help/foo.md')),
    ).toEqual([]);
  });

  test('a fix note naming docs/user-documentation/ is refused', () => {
    const reasons = refusalReasons(
      'fix',
      note('docs/user-documentation/help/foo.md'),
    );
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons[0]).toContain('published user documentation');
  });

  test('a fix note naming an internal doc is allowed', () => {
    expect(
      refusalReasons('fix', note('docs/core-platform/development/foo.md')),
    ).toEqual([]);
  });

  test('a task note naming ordinary source is allowed', () => {
    expect(
      refusalReasons('task', note('apps/mobile/src/components/Foo.tsx')),
    ).toEqual([]);
  });
});
