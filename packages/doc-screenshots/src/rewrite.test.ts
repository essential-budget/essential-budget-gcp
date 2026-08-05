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

  it('accepts an applied image that appears more than once (D-025)', () => {
    // The style guide asks every page to open with a showcase image and says
    // reusing one of the page's detail captures for it is expected, so the
    // same image line legitimately appears twice. This used to throw, and
    // because the apply plan is built across every shot before anything is
    // written, that one page aborted the run for all of them.
    const reused = `${image}\nprose\n${image}`;
    expect(replacePlaceholder(reused, 'Recipe list', image)).toBe(reused);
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

    it('upgrades EVERY occurrence of a reused bare phone image (D-025)', () => {
      // Half-upgrading a page that reuses its showcase capture would leave the
      // two spots showing different things.
      expect(
        replacePlaceholder(
          `${image}\nprose\n${image}`,
          'Recipe list',
          pair,
          image,
        ),
      ).toBe(`${pair}\nprose\n${pair}`);
    });

    it('upgrades the bare occurrence when the page is half applied', () => {
      // Showcase already paired, detail capture still bare.
      expect(
        replacePlaceholder(
          `${pair}\nprose\n${image}`,
          'Recipe list',
          pair,
          image,
        ),
      ).toBe(`${pair}\nprose\n${pair}`);
    });

    it('is idempotent when the paired form is reused', () => {
      const reused = `${pair}\nprose\n${pair}`;
      expect(replacePlaceholder(reused, 'Recipe list', pair, image)).toBe(
        reused,
      );
    });

    it('still throws when neither form is present', () => {
      expect(() =>
        replacePlaceholder('No comment', 'Recipe list', pair, image),
      ).toThrow('Missing screenshot placeholder match');
    });
  });
});
