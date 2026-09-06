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
 * Second half (support tickets A1, requirement R5): the staff-only shapes
 * stay out of the product and out of the package the product depends on:
 *   - `apps/mobile/package.json` declares no `@my-eb-app/admin-shared`;
 *   - no file under `apps/mobile/src` mentions `is_staff`, `isStaff`,
 *     `/api/admin/` or `admin-shared` (content, not only imports: a fetch
 *     URL or a field name never shows in an import specifier);
 *   - no file under `packages/shared/src` mentions `is_staff` or an
 *     `internal` message visibility (those belong in `packages/admin-shared`).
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
  findForbiddenContent,
  findImportsCrossing,
  readFileTree,
  type ContentPattern,
  type FileEntry,
} from './app-boundaries';

const REPO_ROOT = join(import.meta.dir, '../..');
const MOBILE = join(REPO_ROOT, 'apps/mobile');
const ADMIN = join(REPO_ROOT, 'apps/admin');
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];

const SHARED = join(REPO_ROOT, 'packages/shared');
// Every text file the trees hold (the mobile tree also carries png assets,
// which a text scan has nothing to say about).
const CONTENT_EXTENSIONS = [
  ...SOURCE_EXTENSIONS,
  '.json',
  '.scss',
  '.css',
  '.md',
  '.snap',
];

const MOBILE_RULES = { forbidden: ['apps/admin', '@my-eb-app/admin'] };
/** R5: what a product source file must never mention. */
export const MOBILE_FORBIDDEN_CONTENT: ContentPattern[] = [
  'is_staff',
  'isStaff',
  // Any other casing of the same identifier (`IS_STAFF`, `isstaff`,
  // `Is_Staff`); the two exact spellings above are excluded so a line is
  // reported once: branch review B2.
  /\b(?!is_staff\b)(?!isStaff\b)[iI][sS]_?[sS][tT][aA][fF][fF]/,
  '/api/admin/',
  'admin-shared',
];
/**
 * R5: the staff-only shapes `packages/shared` must never carry. `is_staff`
 * as plain text (a SQL string in a template literal counts); a quoted
 * `internal` within 200 characters of `visibility`, either order, across
 * lines, so `visibility: z.enum([\n  'public',\n  'internal',\n])` is one
 * hit. Case-insensitive on both words: this package names its exports
 * `VisibilitySchema` / `MESSAGE_VISIBILITY`, which is exactly how a staff
 * enum would land here, so a case-sensitive rule would wave through the
 * idiomatic wrong implementation. An unquoted `internal` (a comment,
 * `internalNote`) is not a hit, and neither is `'INTERNAL_ERROR'`: the
 * quote has to sit on both sides of the word.
 */
export const SHARED_FORBIDDEN_CONTENT: ContentPattern[] = [
  'is_staff',
  'isStaff',
  // Any other casing of the same identifier: a camelCase `isStaff:
  // z.boolean()` is exactly how the flag would land on the shared User
  // schema (branch review B2).
  /\b(?!is_staff\b)(?!isStaff\b)[iI][sS]_?[sS][tT][aA][fF][fF]/,
  /visibility[\s\S]{0,200}?['"`]internal['"`]|['"`]internal['"`][\s\S]{0,200}?visibility/i,
];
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

function contentTree(pkg: string): FileEntry[] {
  return readFileTree(join(pkg, 'src'), { extensions: CONTENT_EXTENSIONS });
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

describe('R5: mobile never depends on admin-shared or names a staff surface', () => {
  test('apps/mobile/package.json declares no @my-eb-app/admin-shared', () => {
    expect(declaredDependencies(readPackage(MOBILE))).not.toContain(
      '@my-eb-app/admin-shared',
    );
  });

  test('the content scan sees at least as many files as the import scan', () => {
    expect(contentTree(MOBILE).length).toBeGreaterThanOrEqual(
      sourceTree(MOBILE).length,
    );
  });

  test('no apps/mobile/src file mentions is_staff, isStaff, /api/admin/ or admin-shared', () => {
    expect(
      describeHits(
        findForbiddenContent(contentTree(MOBILE), MOBILE_FORBIDDEN_CONTENT),
      ),
    ).toEqual([]);
  });
});

describe('R5: packages/shared carries no staff-only shape', () => {
  test('packages/shared/src lists source files (the scan can see)', () => {
    expect(contentTree(SHARED).length).toBeGreaterThan(0);
  });

  test('no packages/shared/src file mentions is_staff or an internal visibility', () => {
    expect(
      describeHits(
        findForbiddenContent(contentTree(SHARED), SHARED_FORBIDDEN_CONTENT),
      ),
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

  const sharedFile = (content: string): FileEntry => ({
    path: 'packages/shared/src/schemas/support/ticket.schema.ts',
    content,
  });

  test.each(
    MOBILE_FORBIDDEN_CONTENT.filter(
      (p): p is string => typeof p === 'string',
    ).map((p) => [p]),
  )(
    'a mobile file that mentions %s anywhere in its text is a hit',
    (pattern) => {
      const hits = findForbiddenContent(
        [mobileFile(`const x = fetchWithAuth(\`\${pattern}\`); // ${pattern}`)],
        MOBILE_FORBIDDEN_CONTENT,
      );
      expect(describeHits(hits)).toEqual([
        `apps/mobile/src/pages/Home.tsx:1 mentions ${pattern}`,
      ]);
    },
  );

  test('a mobile file that fetches /api/admin/ from a plain string is a hit (no import involved)', () => {
    const hits = findForbiddenContent(
      [mobileFile("const r = await fetchWithAuth('/api/admin/users/ban');")],
      MOBILE_FORBIDDEN_CONTENT,
    );
    expect(describeHits(hits)).toEqual([
      'apps/mobile/src/pages/Home.tsx:1 mentions /api/admin/',
    ]);
  });

  test('a mobile file that names support, staff-free, is clean', () => {
    const hits = findForbiddenContent(
      [
        mobileFile(
          [
            "import { CreateTicketSchema } from '@my-eb-app/shared/schemas/support';",
            "const r = await fetchWithAuth('/api/support/tickets');",
            'const staff = false; // a local flag, not the column',
            "const admin = '/admin/';",
          ].join('\n'),
        ),
      ],
      MOBILE_FORBIDDEN_CONTENT,
    );
    expect(hits).toEqual([]);
  });

  test.each([
    ['camelCase isStaff on a schema', 'isStaff: z.boolean(),'],
    ['SCREAMING is_staff', 'export const IS_STAFF = true;'],
    ['lowercase isstaff', 'const isstaff = row.flag;'],
  ])('a shared file carrying %s is a hit (review B2)', (_name, line) => {
    expect(
      findForbiddenContent([sharedFile(line)], SHARED_FORBIDDEN_CONTENT).length,
    ).toBeGreaterThan(0);
    expect(
      findForbiddenContent([mobileFile(line)], MOBILE_FORBIDDEN_CONTENT).length,
    ).toBeGreaterThan(0);
  });

  test('a shared file carrying is_staff as a SQL string is a hit', () => {
    // The milestone's named wrong implementation: a token-level rule that
    // sees `is_staff` in TypeScript but not inside a template literal.
    const hits = findForbiddenContent(
      [sharedFile('export const q = sql`SELECT is_staff FROM users`;')],
      SHARED_FORBIDDEN_CONTENT,
    );
    expect(describeHits(hits)).toEqual([
      'packages/shared/src/schemas/support/ticket.schema.ts:1 mentions is_staff',
    ]);
  });

  test('a shared schema with an internal visibility is a hit, on one line or across lines', () => {
    const oneLine = findForbiddenContent(
      [sharedFile("  visibility: z.enum(['public', 'internal']),")],
      SHARED_FORBIDDEN_CONTENT,
    );
    expect(oneLine.map((h) => `${h.line} ${h.match}`)).toEqual([
      "1 visibility: z.enum(['public', 'internal'",
    ]);

    const multiLine = findForbiddenContent(
      [
        sharedFile(
          [
            'export const StaffMessageSchema = z.object({',
            '  body: z.string(),',
            '  visibility: z.enum([',
            "    'public',",
            "    'internal',",
            '  ]),',
            '});',
          ].join('\n'),
        ),
      ],
      SHARED_FORBIDDEN_CONTENT,
    );
    expect(multiLine.map((h) => h.line)).toEqual([3]);

    const reversed = findForbiddenContent(
      [
        sharedFile(
          "const INTERNAL = 'internal';\nconst visibility = INTERNAL;",
        ),
      ],
      SHARED_FORBIDDEN_CONTENT,
    );
    expect(reversed.map((h) => h.line)).toEqual([1]);
  });

  test.each([
    // The package's own naming: a PascalCase `XSchema` export, the idiomatic
    // way a staff enum extracted into its own const would land here.
    ["export const VisibilitySchema = z.enum(['public', 'internal']);"],
    // A SCREAMING_CASE tuple, the other extraction this package uses.
    ["export const MESSAGE_VISIBILITY = ['public', 'internal'] as const;"],
    // The value itself upper-cased, still adjacent to `Visibility`.
    ['const Visibility = { INTERNAL: "INTERNAL" } as const;'],
  ])(
    'a shared file naming visibility in any case near a quoted internal is a hit: %s',
    (source) => {
      const hits = findForbiddenContent(
        [sharedFile(source)],
        SHARED_FORBIDDEN_CONTENT,
      );
      expect(hits.map((h) => h.line)).toEqual([1]);
    },
  );

  test('a shared file with a public-only visibility, or internal as a plain word, is clean', () => {
    const hits = findForbiddenContent(
      [
        sharedFile(
          [
            '// internal helper: the public message shape the product reads',
            'export const SupportMessageSchema = z.object({',
            "  visibility: z.literal('public'),",
            '  internalNote: z.undefined(),',
            '  vis: z.boolean().optional(), // profile visibility',
            '});',
            // Upper-case, and a quoted word that merely STARTS with internal:
            // the quote must sit on both sides of the word for a hit.
            "export const VisibilityError = z.literal('INTERNAL_ERROR');",
            'export const InternalVisibility = Internal;',
          ].join('\n'),
        ),
      ],
      SHARED_FORBIDDEN_CONTENT,
    );
    expect(hits).toEqual([]);
  });

  test('findForbiddenContent reports every line a substring appears on, once per pattern', () => {
    const hits = findForbiddenContent(
      [mobileFile('isStaff\nisStaff isStaff\nok')],
      ['isStaff'],
    );
    expect(hits.map((h) => h.line)).toEqual([1, 2]);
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
