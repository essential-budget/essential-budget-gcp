/**
 * The in-app error log's capture surface is `useAppToast.present()`: every
 * danger toast raised through the hook is recorded (client-log.md, "The
 * capture point"). A danger toast raised AROUND the hook (a direct
 * `useIonToast`, a declarative `<IonToast color="danger">`) is not recorded
 * (defect D-102), and the user documentation names every such place as an
 * exception in the reader's terms:
 *
 *   docs/user-documentation/notifications.md, "Errors you saw"
 *   docs/user-documentation/troubleshooting.md,
 *     "An error message disappeared before I could read it"
 *
 * This test pins that inventory to the source so the published claim ("every
 * other error message is kept") stays true. A new bypass, or a bypass moved
 * onto the hook (closing D-102), fails here and names the two pages to
 * update. It reads sources, not rendered output: crude, but it is the only
 * check that ties the coverage claim to the code it describes.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vitest's jsdom transform rewrites import.meta.url to a non-file scheme, so
// resolve from the runner's cwd (apps/mobile, or the repo root in a workspace
// run) instead.
const mobileRoot = [
  resolve(process.cwd()),
  resolve(process.cwd(), 'apps/mobile'),
].find((dir) =>
  existsSync(join(dir, 'src', 'core', 'hooks', 'useAppToast.ts')),
);
if (!mobileRoot) throw new Error('apps/mobile not found from cwd');
const repoRoot = resolve(mobileRoot, '..', '..');

const HOOK = 'src/core/hooks/useAppToast.ts';

/** Files that call Ionic's `useIonToast` directly instead of the hook. */
const DIRECT_PRESENTERS = [
  'src/features/credits/CreditNotifications.tsx', // warning only
  'src/features/plaid/hooks/usePlaidEvents.ts', // success and warning only
  'src/features/plaid/hooks/usePlaidReauth.ts', // danger: Reconnect failures
];

/**
 * The danger toasts that bypass the hook, keyed by source file, with the
 * user-facing place each one is documented as. The two user pages must name
 * every place on the right-hand side.
 */
const DOCUMENTED_BYPASSES: Record<string, string> = {
  'src/features/plaid/hooks/usePlaidReauth.ts':
    'a **Reconnect** that fails on a linked bank',
  'src/core/features/user-settings/pages/UserSettingsPage.tsx':
    'a change that fails on the Settings page',
  'src/core/features/subscription/components/SubscriptionManagement.tsx':
    '**Manage Subscription** or **Delete Account** failing on the Billing page',
  'src/core/features/user-account/pages/AccountPage.tsx':
    '**Manage Subscription** or **Delete Account** failing on the Billing page',
  'src/features/ai/transaction-analysis/components/ReconciliationDialog.tsx':
    'a failure inside the **Match Transactions** dialog',
};

const UPDATE_HINT =
  'Route the toast through useAppToast (it is then recorded), or, if it must ' +
  'stay outside the hook, add it to DOCUMENTED_BYPASSES here AND to the ' +
  'exceptions named in docs/user-documentation/notifications.md ("Errors you ' +
  'saw") and docs/user-documentation/troubleshooting.md ("An error message ' +
  'disappeared before I could read it"), with the citation in ' +
  'docs/plans/user-documentation-fact-check/. A bypass moved onto the hook ' +
  'comes OUT of all four places (and D-102 moves to defects-resolved).';

const SKIP_SEGMENTS = new Set([
  'node_modules',
  'test',
  '__tests__',
  '__mocks__',
]);

function isSourceFile(path: string): boolean {
  return (
    /\.(ts|tsx)$/.test(path) &&
    !/\.(test|spec|stories|d)\.tsx?$/.test(path) &&
    !path.endsWith('setupTests.ts')
  );
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_SEGMENTS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (isSourceFile(full)) out.push(full);
  }
  return out;
}

const posix = (path: string): string =>
  relative(mobileRoot, path).split(sep).join('/');

const IMPORTS_USE_ION_TOAST =
  /import\s*(?:type\s*)?\{[^}]*\buseIonToast\b[^}]*\}\s*from\s*['"]@ionic\/react['"]/;

/**
 * The attribute text of every `<IonToast ...>` opening tag in `source`. The
 * scan stops at the first `>` outside braces and quotes, so an arrow function
 * in a prop (`onDidDismiss={() => ...}`) does not end the tag early.
 */
function ionToastTags(source: string): string[] {
  const tags: string[] = [];
  const open = /<IonToast(?=[\s/>])/g;
  let match: RegExpExecArray | null;
  while ((match = open.exec(source)) !== null) {
    let depth = 0;
    let quote: string | null = null;
    let i = match.index + match[0].length;
    for (; i < source.length; i += 1) {
      const ch = source[i];
      if (quote) {
        if (ch === '\\') i += 1;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
      } else if (ch === '>' && depth === 0) {
        break;
      }
    }
    tags.push(source.slice(match.index + match[0].length, i));
  }
  return tags;
}

/** A tag whose colour is, or could resolve to, danger. */
const raisesDanger = (text: string): boolean => /\bdanger\b/.test(text);

const files = walk(join(mobileRoot, 'src')).map((full) => ({
  path: posix(full),
  source: readFileSync(full, 'utf8'),
}));

describe('error log capture surface (D-102 inventory)', () => {
  it('useAppToast is the only toast presenter besides the known direct useIonToast callers', () => {
    const importers = files
      .filter((f) => IMPORTS_USE_ION_TOAST.test(f.source))
      .map((f) => f.path)
      .sort();
    expect(importers, UPDATE_HINT).toEqual([HOOK, ...DIRECT_PRESENTERS].sort());
  });

  it('the danger toasts that bypass the hook are exactly the places the user docs name as exceptions', () => {
    const directDanger = files
      .filter(
        (f) =>
          f.path !== HOOK &&
          IMPORTS_USE_ION_TOAST.test(f.source) &&
          raisesDanger(f.source),
      )
      .map((f) => f.path);
    const declarativeDanger = files
      .filter((f) => ionToastTags(f.source).some(raisesDanger))
      .map((f) => f.path);
    const bypasses = [
      ...new Set([...directDanger, ...declarativeDanger]),
    ].sort();
    expect(bypasses, UPDATE_HINT).toEqual(
      Object.keys(DOCUMENTED_BYPASSES).sort(),
    );
  });

  it.each([
    ['docs/user-documentation/notifications.md', '## Errors you saw'],
    [
      'docs/user-documentation/troubleshooting.md',
      '## An error message disappeared before I could read it',
    ],
  ])(
    '%s names every documented exception in its error-log section',
    (doc, heading) => {
      const page = readFileSync(join(repoRoot, doc), 'utf8');
      const start = page.indexOf(heading);
      expect(start, `${doc} has the section "${heading}"`).toBeGreaterThan(-1);
      const end = page.indexOf('\n## ', start + heading.length);
      const section = page.slice(start, end === -1 ? undefined : end);
      for (const place of new Set(Object.values(DOCUMENTED_BYPASSES))) {
        expect(section, `${doc} names "${place}" as an exception`).toContain(
          place,
        );
      }
    },
  );
});

describe('ionToastTags (the scanner itself)', () => {
  it('reads a tag whose props contain arrow functions and strings with >', () => {
    const source = [
      '<IonToast',
      '  isOpen={open}',
      '  onDidDismiss={() => setOpen(false)}',
      '  message="a > b"',
      '  color="danger"',
      '/>',
      '<IonToast isOpen message="fine" />',
      '<IonToastLike color="danger" />',
    ].join('\n');
    const tags = ionToastTags(source);
    expect(tags).toHaveLength(2);
    expect(raisesDanger(tags[0])).toBe(true);
    expect(raisesDanger(tags[1])).toBe(false);
  });

  it('treats a dynamic colour that can resolve to danger as a bypass', () => {
    const [tag] = ionToastTags(
      "<IonToast isOpen color={isError ? 'danger' : 'success'} />",
    );
    expect(raisesDanger(tag)).toBe(true);
  });
});
