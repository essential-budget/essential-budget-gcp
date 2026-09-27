/**
 * The header safe-area rule in main.scss (R011, installed iOS PWA).
 *
 * WHY A STYLESHEET TEST. The bug lives entirely in a selector: jsdom computes
 * no layout and resolves no env(), so there is nothing to render and measure
 * here. The e2e spec `e2e/tests/user-flows/header-safe-area.spec.ts` measures
 * the real geometry, but e2e runs only locally, so this CI-running test pins
 * the one fact that regressed: WHICH element receives the top inset.
 *
 * On an installed iPhone app the status bar reports a top inset and the app
 * pads its header by it. The old rule padded the first toolbar of EVERY
 * `ion-header`, and six pages (Receipts, a receipt, Shopping Lists, a list,
 * Recipes, a recipe) render a second, page-level header below the app
 * header, so each showed an empty band the height of the status bar between
 * the two. The inset belongs to exactly one element: the app header's own
 * toolbar.
 *
 * The rules are read by a small SCSS flattener (nesting and `&` resolved,
 * comments stripped) rather than by string search, so a reformat of the
 * block cannot make the guard pass while checking nothing: if no rule pads
 * by the inset at all, the test fails and says so.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const scss = readFileSync(join(__dirname, 'main.scss'), 'utf8');

interface FlatRule {
  /** Fully resolved selectors (nesting and `&` expanded). */
  selectors: string[];
  /** The rule's own declarations, `name: value`, whitespace-collapsed. */
  declarations: string[];
}

/** Drop `//` line comments and block comments. main.scss carries no URLs. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

function splitSelectors(text: string): string[] {
  return text
    .split(',')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** Resolve a nested selector list against its parents, SCSS-style. */
function resolveSelectors(parents: string[], own: string[]): string[] {
  if (parents.length === 0) return own;
  return parents.flatMap((parent) =>
    own.map((child) =>
      child.includes('&') ? child.replace(/&/g, parent) : `${parent} ${child}`,
    ),
  );
}

/** Flatten a (brace-balanced, interpolation-free) SCSS source into rules. */
function flattenScss(source: string): FlatRule[] {
  const rules: FlatRule[] = [];
  // Each frame is a rule; at-rules (`@media`) pass their parents through.
  const stack: FlatRule[] = [];
  let buffer = '';
  const currentSelectors = () =>
    stack.length ? stack[stack.length - 1].selectors : [];
  const addDeclaration = (text: string) => {
    const decl = text.replace(/\s+/g, ' ').trim();
    if (decl && stack.length) stack[stack.length - 1].declarations.push(decl);
  };
  for (const ch of stripComments(source)) {
    if (ch === '{') {
      const head = buffer.trim();
      buffer = '';
      const selectors = head.startsWith('@')
        ? currentSelectors()
        : resolveSelectors(currentSelectors(), splitSelectors(head));
      const rule: FlatRule = { selectors, declarations: [] };
      stack.push(rule);
      if (!head.startsWith('@')) rules.push(rule);
    } else if (ch === ';') {
      addDeclaration(buffer);
      buffer = '';
    } else if (ch === '}') {
      addDeclaration(buffer);
      buffer = '';
      stack.pop();
    } else {
      buffer += ch;
    }
  }
  if (stack.length !== 0) throw new Error('main.scss braces do not balance');
  return rules;
}

const SAFE_AREA_TOP = /safe-area-(inset-)?top/;

/** Rules that pad their element's top by the top safe-area inset. */
function insetPaddingRules(rules: FlatRule[]): FlatRule[] {
  return rules.filter((r) =>
    r.declarations.some(
      (d) => /^padding(-top)?\s*:/.test(d) && SAFE_AREA_TOP.test(d),
    ),
  );
}

describe('header safe-area rule in main.scss', () => {
  const rules = flattenScss(scss);

  it('the flattener resolves nesting (self-test against a known rule)', () => {
    // If this ever reads nothing, every assertion below would be vacuous.
    const shadow = rules.find((r) =>
      r.selectors.includes('ion-header.header-md'),
    );
    expect(shadow?.declarations).toContain('box-shadow: none !important');
  });

  it('pads exactly one element by the top inset: the app header toolbar', () => {
    const padded = insetPaddingRules(rules);
    // Zero means the rule was deleted (the logo would sit under the status
    // bar); more than one means another header is taking the inset again.
    expect(
      padded.map((r) => r.selectors),
      'exactly one rule pads by the top safe-area inset',
    ).toHaveLength(1);
    expect(padded[0].selectors).toEqual([
      'ion-header.app-header > .eb-toolbar:first-child',
    ]);
  });

  it('reads the Ionic variable first, then env(), then 0', () => {
    const [rule] = insetPaddingRules(rules);
    // The variable first so a test (or a future override) can drive it;
    // env() as the device fallback; 0 off-device.
    expect(rule.declarations).toContain(
      'padding-top: var(--ion-safe-area-top, env(safe-area-inset-top, 0px))',
    );
  });

  it('no header rule is scoped by position alone', () => {
    // `:first-of-type` / an unqualified `ion-header > ...:first-child` match
    // the page-level headers too, which is the bug.
    for (const rule of insetPaddingRules(rules)) {
      for (const selector of rule.selectors) {
        expect(selector).toMatch(/^ion-header\.app-header\b/);
        expect(selector).not.toContain(':first-of-type');
      }
    }
  });

  it('maps the device insets onto the Ionic variables on :root', () => {
    const root = rules.find((r) => r.selectors.includes(':root'));
    expect(root?.declarations).toContain(
      '--ion-safe-area-top: env(safe-area-inset-top, 0px)',
    );
  });
});

describe('flattenScss', () => {
  it('resolves `&`, descendant nesting and @media pass-through', () => {
    const flat = flattenScss(`
      a { color: red; &.b > .c { x: 1 } d { y: 2; } @media (x) { &.e { z: 3 } } }
    `);
    expect(flat.map((r) => r.selectors[0])).toEqual([
      'a',
      'a.b > .c',
      'a d',
      'a.e',
    ]);
    expect(flat[1].declarations).toEqual(['x: 1']);
  });

  it('expands selector lists against every parent', () => {
    const flat = flattenScss('p, q { > r, > s { t: 1 } }');
    expect(flat[1].selectors).toEqual(['p > r', 'p > s', 'q > r', 'q > s']);
  });

  it('fails loudly on unbalanced braces', () => {
    expect(() => flattenScss('a { b: 1')).toThrow(/do not balance/);
  });
});
