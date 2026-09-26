/**
 * The Select Icon dialog's stylesheet scope (R007, D-118).
 *
 * WHY A STYLESHEET TEST. IonModal moves its element to `ion-app` when it
 * presents, so the dialog is never inside the `.icon-picker` field that opens
 * it. #400 nested the dialog's rules under `.icon-picker`, every one of them
 * stopped matching, and the grid lost its 16px side padding and the picked
 * icon lost its 1.8x enlargement. jsdom computes no layout, so this pins the
 * selector facts; `e2e/tests/user-flows/icon-picker.spec.ts` measures the
 * real result, but e2e runs only locally and this runs in CI.
 *
 * The stylesheet is compiled with the real Sass compiler (the one Vite uses),
 * so nesting is resolved exactly as the app ships it. Each rule the dialog
 * needs is looked up by its full selector and must be present: a rename or a
 * move fails here rather than passing on zero matches.
 */
import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { compile } from 'sass';

interface CssRule {
  selector: string;
  declarations: string[];
}

const css = compile(join(__dirname, 'IconPicker.scss'), {
  style: 'expanded',
}).css;

/** Innermost `selector { declarations }` blocks, including ones inside @media. */
function parseRules(source: string): CssRule[] {
  const rules: CssRule[] = [];
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1].replace(/\s+/g, ' ').trim();
    const declarations = match[2]
      .split(';')
      .map((d) => d.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    rules.push({ selector, declarations });
  }
  return rules;
}

const rules = parseRules(css);

const MODAL = 'ion-modal.icon-picker-modal';

/** Declarations of every rule with exactly this selector; fails if none. */
function declarationsFor(selector: string): string[] {
  const found = rules.filter((r) => r.selector === selector);
  expect(
    found.length,
    `no rule for "${selector}" in the compiled IconPicker.scss`,
  ).toBeGreaterThan(0);
  return found.flatMap((r) => r.declarations);
}

// Classes that exist only inside the dialog, never inside the field.
const DIALOG_ONLY = [
  '.search-container',
  '.icon-grid-container',
  '.icon-wrapper',
];

describe('IconPicker.scss dialog scope', () => {
  it('parses the compiled stylesheet into rules', () => {
    expect(rules.length).toBeGreaterThan(5);
  });

  it('gives the icon grid 16px side padding on the modal', () => {
    expect(declarationsFor(`${MODAL} .icon-grid-container`)).toContain(
      'padding: 0 16px',
    );
  });

  it('enlarges the picked icon 1.8x on the modal', () => {
    expect(declarationsFor(`${MODAL} .icon-wrapper.selected-icon`)).toContain(
      'transform: scale(1.8)',
    );
  });

  it('draws a visible keyboard focus ring on the modal', () => {
    const focus = declarationsFor(`${MODAL} .icon-wrapper:focus-visible`);
    expect(focus.some((d) => /^outline: 2px solid /.test(d))).toBe(true);
  });

  it('resets the native button chrome of each icon cell', () => {
    const cell = declarationsFor(`${MODAL} .icon-wrapper`);
    expect(cell).toEqual(
      expect.arrayContaining(['border: 0', 'background: none', 'padding: 0']),
    );
  });

  it('scopes every dialog rule to the modal class, never to the field', () => {
    const dialogRules = rules.filter((r) =>
      DIALOG_ONLY.some((cls) => r.selector.includes(cls)),
    );
    expect(dialogRules.length).toBeGreaterThan(0);
    for (const rule of dialogRules) {
      expect(rule.selector, rule.selector).toMatch(
        /^ion-modal\.icon-picker-modal /,
      );
      expect(rule.selector).not.toMatch(/(^|\s)\.icon-picker(\s|$)/);
    }
  });

  it('keeps no debugging border on the grid icons', () => {
    expect(css).not.toMatch(/solid red/);
  });
});
