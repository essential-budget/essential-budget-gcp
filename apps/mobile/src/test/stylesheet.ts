/**
 * Helpers for stylesheet tests: jsdom applies no CSS, so a defect that was
 * pure CSS (a pin, a nowrap, a dropped line-height) is pinned by reading the
 * SCSS source and asserting on the rule body. Used by the typography,
 * marker-key, receipts-layout, home-card fade and button-case tests.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The SCSS file beside a test, as text. */
export function readStylesheet(dir: string, file: string): string {
  return readFileSync(join(dir, file), 'utf8');
}

/**
 * Body of the first rule in `scss` whose selector contains `selector`,
 * searching from `from`; throws when the selector is absent or the braces do
 * not balance, so a renamed selector fails loudly instead of passing on an
 * empty body.
 */
export function ruleBody(scss: string, selector: string, from = 0): string {
  const at = scss.indexOf(selector, from);
  if (at < 0) throw new Error(`rule ${selector} not found`);
  const open = scss.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < scss.length; i++) {
    if (scss[i] === '{') depth++;
    else if (scss[i] === '}' && --depth === 0) return scss.slice(open, i + 1);
  }
  throw new Error(`unterminated rule ${selector}`);
}
