/**
 * app-dependency-direction.test.ts - the tripwire behind D76 #2: the product
 * apps and the admin app never depend on each other (milestone requirement
 * R4). `apps/admin` may import `@my-eb-app/shared` (S12); nothing else
 * crosses.
 *
 * Both directions, over SOURCE and not only manifests (a relative
 * `../../admin/...` import never shows in a package.json):
 *   - `apps/mobile/package.json` declares no `@my-eb-app/admin`;
 *   - no file under `apps/mobile/src` imports a specifier that names or
 *     resolves into `apps/admin` (`apps/admin`, `@my-eb-app/admin`);
 *   - no file under `apps/admin/src` (once it exists) imports `apps/mobile`,
 *     `apps/backend`, `@eb-app/sse-*`, or a relative path that resolves
 *     outside `apps/admin/`.
 *
 * A `src` tree that lists zero files while its `package.json` exists FAILS
 * the test: a check that cannot see is not green. Each rule is also fed a
 * synthetic offending file through the pure function, so a rule that stopped
 * matching would show here before it showed as a silent pass.
 *
 * Runner: bun test (root `test:harness`, which the loop gate's G2 leg runs).
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  declaredDependencies,
  extractImportSpecifiers,
  findImportsCrossing,
  readFileTree,
  type FileEntry,
} from './app-boundaries';

const REPO_ROOT = join(import.meta.dir, '../..');
const MOBILE = join(REPO_ROOT, 'apps/mobile');
const ADMIN = join(REPO_ROOT, 'apps/admin');
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];

const MOBILE_RULES = { forbidden: ['apps/admin', '@my-eb-app/admin'] };
const ADMIN_RULES = {
  forbidden: ['apps/mobile', 'apps/backend', '@eb-app/sse-'],
  containWithin: join(ADMIN),
};

function readPackage(dir: string): Record<string, Record<string, string>> {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
}

function sourceTree(app: string): FileEntry[] {
  return readFileTree(join(app, 'src'), { extensions: SOURCE_EXTENSIONS });
}

const describeHits = (hits: { path: string; line: number; reason: string }[]) =>
  hits.map((h) => `${h.path}:${h.line} ${h.reason}`);

describe('R4: mobile never depends on admin', () => {
  test('apps/mobile/package.json declares no @my-eb-app/admin', () => {
    expect(declaredDependencies(readPackage(MOBILE))).not.toContain(
      '@my-eb-app/admin',
    );
  });

  test('apps/mobile/src lists source files (the scan can see)', () => {
    expect(sourceTree(MOBILE).length).toBeGreaterThan(0);
  });

  test('no apps/mobile/src file imports from apps/admin', () => {
    expect(
      describeHits(findImportsCrossing(sourceTree(MOBILE), MOBILE_RULES)),
    ).toEqual([]);
  });
});

describe('R4: admin never depends on mobile or backend', () => {
  const adminExists = existsSync(join(ADMIN, 'package.json'));

  test('apps/admin/src lists source files once apps/admin exists', () => {
    if (!adminExists) return; // A.1 creates it; the rule applies from then on.
    expect(sourceTree(ADMIN).length).toBeGreaterThan(0);
  });

  test('no apps/admin/src file imports mobile, backend, sse-*, or outside apps/admin', () => {
    if (!adminExists) return;
    expect(
      describeHits(findImportsCrossing(sourceTree(ADMIN), ADMIN_RULES)),
    ).toEqual([]);
  });
});

// Branch review B4: a `paths` entry in tsconfig or a `resolve.alias` in the
// vite config could map an innocent-looking specifier into apps/admin, which
// the import scanner (relative and literal specifiers only) would not see.
export const MOBILE_ALIAS_INTO_ADMIN =
  /apps\/admin|\.\.\/admin(?![A-Za-z0-9_-])/;
const MOBILE_BUILD_CONFIGS = ['tsconfig.json', 'vite.config.ts'];

describe('R4: mobile build configuration aliases nothing into apps/admin', () => {
  test.each(MOBILE_BUILD_CONFIGS)(
    'apps/mobile/%s names no admin path',
    (file) => {
      const text = readFileSync(join(MOBILE, file), 'utf8');
      const hit = text
        .split('\n')
        .findIndex((line) => MOBILE_ALIAS_INTO_ADMIN.test(line));
      expect(hit === -1 ? null : `${file}:${hit + 1}`).toBeNull();
    },
  );

  test('self-check: an alias line into apps/admin is caught', () => {
    expect(
      MOBILE_ALIAS_INTO_ADMIN.test(
        "'@admin': path.resolve(__dirname, '../admin/src'),",
      ),
    ).toBe(true);
    expect(
      MOBILE_ALIAS_INTO_ADMIN.test('"@admin/*": ["../../apps/admin/src/*"]'),
    ).toBe(true);
    expect(
      MOBILE_ALIAS_INTO_ADMIN.test("'@': path.resolve(__dirname, './src'),"),
    ).toBe(false);
    expect(MOBILE_ALIAS_INTO_ADMIN.test("'../admin-users'")).toBe(false);
  });
});

describe('self-check: the rules still bite', () => {
  const mobileFile = (content: string): FileEntry => ({
    path: 'apps/mobile/src/pages/Home.tsx',
    content,
  });
  const adminFile = (content: string): FileEntry => ({
    path: `${ADMIN}/src/lib/proxy-handler.ts`,
    content,
  });

  test('extracts static, re-export, require and dynamic specifiers with lines', () => {
    const content = [
      "import a from 'a';",
      'import {',
      '  b,',
      "} from '../b';",
      "export { c } from './c';",
      "const d = require('d');",
      "const e = await import('./e');",
      "import './side-effect';",
      "const notAnImport = 'from nowhere';",
    ].join('\n');
    expect(extractImportSpecifiers(content)).toEqual([
      { specifier: 'a', line: 1 },
      { specifier: '../b', line: 2 },
      { specifier: './c', line: 5 },
      { specifier: 'd', line: 6 },
      { specifier: './e', line: 7 },
      { specifier: './side-effect', line: 8 },
    ]);
  });

  test('a mobile file importing the admin package by name is a hit', () => {
    const hits = findImportsCrossing(
      [mobileFile("import { x } from '@my-eb-app/admin/lib/x';")],
      MOBILE_RULES,
    );
    expect(describeHits(hits)).toEqual([
      'apps/mobile/src/pages/Home.tsx:1 imports @my-eb-app/admin',
    ]);
  });

  test('a mobile file importing an admin file by RELATIVE path is a hit', () => {
    // The raw text never says "apps/admin"; only the resolved path does.
    const hits = findImportsCrossing(
      [mobileFile("import { x } from '../../../admin/src/lib/x';")],
      MOBILE_RULES,
    );
    expect(describeHits(hits)).toEqual([
      'apps/mobile/src/pages/Home.tsx:1 imports apps/admin',
    ]);
  });

  test('a mobile file importing shared and its own files is clean', () => {
    const hits = findImportsCrossing(
      [
        mobileFile(
          [
            "import { z } from '@my-eb-app/shared';",
            "import { Page } from '../components/Page';",
            "import { admin } from './adminBadge';",
          ].join('\n'),
        ),
      ],
      MOBILE_RULES,
    );
    expect(hits).toEqual([]);
  });

  test('an admin file importing mobile by relative path is a hit', () => {
    const hits = findImportsCrossing(
      [adminFile("import { x } from '../../../mobile/src/x';")],
      ADMIN_RULES,
    );
    expect(describeHits(hits)).toEqual([
      `${ADMIN}/src/lib/proxy-handler.ts:1 imports apps/mobile`,
    ]);
  });

  test('an admin file importing the sse client package is a hit', () => {
    const hits = findImportsCrossing(
      [adminFile("import { connect } from '@eb-app/sse-client';")],
      ADMIN_RULES,
    );
    expect(describeHits(hits)).toEqual([
      `${ADMIN}/src/lib/proxy-handler.ts:1 imports @eb-app/sse-`,
    ]);
  });

  test('an admin relative import that escapes apps/admin is a hit even when it names no app', () => {
    const hits = findImportsCrossing(
      [adminFile("import { x } from '../../../../scripts/dev/x';")],
      ADMIN_RULES,
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]?.reason).toBe(
      `resolves to ${join(REPO_ROOT, 'scripts/dev/x')}, outside ${ADMIN}/`,
    );
  });

  test('an admin file importing shared, next and its own files is clean', () => {
    const hits = findImportsCrossing(
      [
        adminFile(
          [
            "import { z } from '@my-eb-app/shared';",
            "import { cookies } from 'next/headers';",
            "import { getSessionStore } from './session-store';",
            "import { Button } from '@/components/ui/button';",
          ].join('\n'),
        ),
      ],
      ADMIN_RULES,
    );
    expect(hits).toEqual([]);
  });

  test('declaredDependencies reads every dependency field', () => {
    expect(
      declaredDependencies({
        dependencies: { a: '1' },
        devDependencies: { b: '1' },
        peerDependencies: { c: '1' },
        optionalDependencies: { d: '1' },
      }),
    ).toEqual(['a', 'b', 'c', 'd']);
  });
});
