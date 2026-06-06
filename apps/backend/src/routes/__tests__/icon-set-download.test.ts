import { describe, test, expect } from 'bun:test';
import type { IconItem } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  generateGalleryHtml,
  type GalleryMetadata,
} from '../icon-set-download.routes';

/**
 * M4 — the downloadable gallery interpolates `icon.key` into HTML attributes
 * (`data-icon-src` / `<img src>`). A crafted key must be HTML-escaped so it
 * cannot break out of the attribute.
 */
const metadata: GalleryMetadata = {
  name: 'Test set',
  lineThickness: 'medium',
  isPublic: true,
  likes: 0,
  downloads: 0,
};

function icon(key: string): IconItem {
  return { key, nm: 'Name', desc: 'Desc', svg: '<svg></svg>' } as IconItem;
}

describe('generateGalleryHtml escapes icon.key (M4)', () => {
  test('escapes a key crafted to break out of the src attribute', () => {
    const html = generateGalleryHtml(metadata, [
      icon('Evil" onload="alert(1)'),
    ]);
    // The raw breakout sequence must not survive...
    expect(html).not.toContain('" onload="alert(1)');
    // ...it must be HTML-escaped instead.
    expect(html).toContain('&quot;');
  });

  test('escapes angle brackets in a key', () => {
    const html = generateGalleryHtml(metadata, [icon('A<script>B')]);
    expect(html).not.toContain('icons/A<script>B.svg');
    expect(html).toContain('&lt;script&gt;');
  });

  test('leaves a normal PascalCase key intact', () => {
    const html = generateGalleryHtml(metadata, [icon('ShoppingCart')]);
    expect(html).toContain('icons/ShoppingCart.svg');
  });
});
