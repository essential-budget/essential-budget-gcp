/**
 * Entity-list surface convention (2026-07-25): the receipts, shopping lists,
 * and recipes lists carry no surface color of their own (rows sit on the page
 * background) and separate rows with a themed hairline. Styles are not
 * rendered in unit tests, so this asserts on the stylesheet + page sources:
 * crude, but it catches the shared rule being dropped or a page silently
 * losing its opt-in class.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

// Vitest's jsdom transform rewrites import.meta.url to a non-file scheme, so
// resolve from the runner's cwd (apps/mobile, or the repo root in a workspace
// run) instead.
function read(relative: string): string {
  const candidates = [
    resolve(process.cwd(), relative),
    resolve(process.cwd(), 'apps/mobile', relative),
  ];
  return readFileSync(candidates.find(existsSync) ?? candidates[0], 'utf8');
}

describe('eb-lined-list (shared entity-list surface)', () => {
  it('keeps the shared rule: transparent list, page-background rows, hairline between rows', () => {
    const scss = read('src/main.scss');
    const start = scss.indexOf('ion-list.eb-lined-list {');
    expect(start, 'ion-list.eb-lined-list exists in main.scss').toBeGreaterThan(
      -1,
    );
    // The block up to its closing brace at column 0.
    const block = scss.slice(start, scss.indexOf('\n}', start));
    expect(block).toContain('background: transparent');
    // Rows keep an OPAQUE page background (never `transparent`), so
    // swipe-to-manage options cannot show through a sliding row.
    expect(block).toContain('--background: var(--ion-background-color)');
    expect(block).toContain('--border-width: 0 0 1px 0');
    expect(block).toContain('--border-color: var(--ion-border-color)');
    // The last row drops its line so the hairline sits BETWEEN rows only.
    expect(block).toContain('ion-item:last-child');
    expect(block).toContain('ion-item-sliding:last-child ion-item');
    expect(block).toContain(
      'ion-reorder-group > ion-item-sliding:last-child ion-item',
    );
  });

  it.each([
    'src/features/receipts/pages/ReceiptsPage.tsx',
    'src/features/shopping/pages/ShoppingListsPage.tsx',
    'src/features/shopping/pages/RecipesPage.tsx',
  ])('%s opts its entity list in', (page) => {
    expect(read(page)).toContain('className="eb-lined-list"');
  });
});
