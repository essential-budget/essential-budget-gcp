import { describe, expect, it } from 'vitest';
import type { DocShot } from './manifest';
import {
  appliedImageMarkdown,
  expectedImageMarkdown,
  pairedImageMarkdown,
  reconcileDocShots,
  type ReconcileStatus,
} from './reconcile';

const shot: DocShot = {
  id: 'recipes-list',
  doc: 'recipes.md',
  match: 'Recipes screen',
  alt: 'Recipes screen with three recipes',
  status: 'capturable',
};

const ALL_CAPTURES = [
  'recipes-list',
  'recipes-list-dark',
  'recipes-list-desktop',
  'recipes-list-desktop-dark',
];

describe('expectedImageMarkdown', () => {
  it('builds the documented relative image path', () => {
    expect(expectedImageMarkdown(shot)).toBe(
      '![Recipes screen with three recipes](./screenshots/recipes-list.png)',
    );
  });
});

describe('pairedImageMarkdown', () => {
  it('lays the phone and desktop captures out in one paragraph', () => {
    expect(pairedImageMarkdown(shot)).toBe(
      '![Recipes screen with three recipes](./screenshots/recipes-list.png) ' +
        '![The same screen on a computer.](./screenshots/recipes-list-desktop.png)',
    );
  });
});

describe('appliedImageMarkdown', () => {
  it('pairs by default and stays single for phone-only shots', () => {
    expect(appliedImageMarkdown(shot)).toBe(pairedImageMarkdown(shot));
    expect(appliedImageMarkdown({ ...shot, phoneOnly: true })).toBe(
      expectedImageMarkdown(shot),
    );
  });
});

describe('reconcileDocShots', () => {
  it('classifies every reconciliation state', () => {
    const cases: {
      name: string;
      capturedIds: string[];
      markdown: string;
      expected: ReconcileStatus[];
    }[] = [
      {
        name: 'ok placeholder',
        capturedIds: ALL_CAPTURES,
        markdown: '<!-- SCREENSHOT: Recipes screen open -->',
        expected: ['ok'],
      },
      {
        name: 'ok applied pair',
        capturedIds: ALL_CAPTURES,
        markdown: pairedImageMarkdown(shot),
        expected: ['ok'],
      },
      {
        name: 'ok legacy applied phone image (apply upgrades it)',
        capturedIds: ALL_CAPTURES,
        markdown: expectedImageMarkdown(shot),
        expected: ['ok'],
      },
      {
        name: 'missing capture',
        capturedIds: [],
        markdown: '<!-- SCREENSHOT: Recipes screen open -->',
        expected: ['missing-capture'],
      },
      {
        name: 'missing desktop capture',
        capturedIds: ['recipes-list', 'recipes-list-dark'],
        markdown: '<!-- SCREENSHOT: Recipes screen open -->',
        expected: ['missing-capture'],
      },
      {
        name: 'missing placeholder',
        capturedIds: ALL_CAPTURES,
        markdown: 'Recipes prose only',
        expected: ['missing-placeholder'],
      },
      {
        name: 'ambiguous',
        capturedIds: ALL_CAPTURES,
        markdown: [
          '<!-- SCREENSHOT: Recipes screen open -->',
          '<!-- SCREENSHOT: Recipes screen empty -->',
        ].join('\n'),
        expected: ['ambiguous'],
      },
      {
        name: 'orphan',
        capturedIds: [...ALL_CAPTURES, 'orphan-capture'],
        markdown: '<!-- SCREENSHOT: Recipes screen open -->',
        expected: ['ok', 'orphan'],
      },
    ];

    for (const testCase of cases) {
      const report = reconcileDocShots({
        shots: [shot],
        capturedIds: testCase.capturedIds,
        docs: { 'recipes.md': testCase.markdown },
      });
      expect(
        report.map((entry) => entry.status),
        testCase.name,
      ).toEqual(testCase.expected);
    }
  });

  it('does not require captures for manual rows', () => {
    const report = reconcileDocShots({
      shots: [{ ...shot, status: 'manual', reason: 'OS-owned UI' }],
      capturedIds: [],
      docs: { 'recipes.md': '<!-- SCREENSHOT: Recipes screen open -->' },
    });
    expect(report).toEqual([
      { id: 'recipes-list', doc: 'recipes.md', status: 'ok' },
    ]);
  });

  it('does not require desktop captures for phone-only shots', () => {
    const report = reconcileDocShots({
      shots: [{ ...shot, phoneOnly: true }],
      capturedIds: ['recipes-list', 'recipes-list-dark'],
      docs: { 'recipes.md': '<!-- SCREENSHOT: Recipes screen open -->' },
    });
    expect(report).toEqual([
      { id: 'recipes-list', doc: 'recipes.md', status: 'ok' },
    ]);
  });

  it('treats a missing document as a missing placeholder', () => {
    const report = reconcileDocShots({
      shots: [shot],
      capturedIds: ['recipes-list', 'recipes-list-dark'],
      docs: {},
    });
    expect(report[0].status).toBe('missing-placeholder');
  });
});
