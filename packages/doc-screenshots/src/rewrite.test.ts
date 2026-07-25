import { describe, expect, it } from 'vitest';
import { findMatchingPlaceholderComments, replacePlaceholder } from './rewrite';

const image = '![Recipe list](./screenshots/recipes-list.png)';

describe('findMatchingPlaceholderComments', () => {
  it('returns only matching screenshot comments with their ranges', () => {
    const markdown = `Before\n<!-- SCREENSHOT: Recipe list open -->\nAfter`;
    expect(findMatchingPlaceholderComments(markdown, 'Recipe list')).toEqual([
      {
        comment: '<!-- SCREENSHOT: Recipe list open -->',
        start: 7,
        end: 44,
      },
    ]);
  });
});

describe('replacePlaceholder', () => {
  it('replaces exactly one matching comment', () => {
    const markdown = `Before\n<!-- SCREENSHOT: Recipe list open -->\nAfter`;
    expect(replacePlaceholder(markdown, 'Recipe list', image)).toBe(
      `Before\n${image}\nAfter`,
    );
  });

  it('throws when no matching comment exists', () => {
    expect(() =>
      replacePlaceholder('No comment', 'Recipe list', image),
    ).toThrow('Missing screenshot placeholder match');
  });

  it('throws when more than one matching comment exists', () => {
    const markdown = [
      '<!-- SCREENSHOT: Recipe list open -->',
      '<!-- SCREENSHOT: Recipe list empty -->',
    ].join('\n');
    expect(() => replacePlaceholder(markdown, 'Recipe list', image)).toThrow(
      'Ambiguous screenshot placeholder match',
    );
  });

  it('is idempotent after the exact image markdown is present', () => {
    expect(replacePlaceholder(image, 'Recipe list', image)).toBe(image);
  });

  it('does not mistake inline prose for an already applied image', () => {
    expect(() =>
      replacePlaceholder(
        `The literal ${image} appears here.`,
        'Recipe list',
        image,
      ),
    ).toThrow('Missing screenshot placeholder match');
  });

  it('throws when an applied image appears more than once', () => {
    expect(() =>
      replacePlaceholder(`${image}\n${image}`, 'Recipe list', image),
    ).toThrow('Ambiguous applied screenshot image');
  });

  it('never treats matching prose as a placeholder', () => {
    const markdown = `Recipe list prose\n<!-- SCREENSHOT: Another screen -->`;
    expect(() => replacePlaceholder(markdown, 'Recipe list', image)).toThrow(
      'Missing screenshot placeholder match',
    );
    expect(markdown).toContain('Recipe list prose');
  });

  describe('upgrade of an applied phone image to the paired form', () => {
    const pair = `${image} ![The same screen on a computer.](./screenshots/recipes-list-desktop.png)`;

    it('upgrades a bare applied phone image in place', () => {
      expect(
        replacePlaceholder(
          `Before\n${image}\nAfter`,
          'Recipe list',
          pair,
          image,
        ),
      ).toBe(`Before\n${pair}\nAfter`);
    });

    it('is idempotent once the paired form is present', () => {
      expect(replacePlaceholder(pair, 'Recipe list', pair, image)).toBe(pair);
    });

    it('throws when the upgradable image appears more than once', () => {
      expect(() =>
        replacePlaceholder(`${image}\n${image}`, 'Recipe list', pair, image),
      ).toThrow('Ambiguous applied screenshot image');
    });

    it('still throws when neither form is present', () => {
      expect(() =>
        replacePlaceholder('No comment', 'Recipe list', pair, image),
      ).toThrow('Missing screenshot placeholder match');
    });
  });
});
