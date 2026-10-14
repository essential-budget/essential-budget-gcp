/**
 * Self-test for check-terminology-artifacts.ts. Run with:
 *   bun test scripts/docs/check-terminology-artifacts.test.ts
 *
 * Includes the safety case that a genuine artifact IS flagged (the checker must
 * be able to fail, or a green result proves nothing). The regression fixture is
 * the literal defect the docs-slice review caught twice: "An Flow is NOT a
 * transaction." (BUDGET_MODEL.md, review round 2).
 */

import { describe, expect, it } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import {
  checkTerminologyArtifacts,
  findTerminologyArtifacts,
  isLaunchEmailDraft,
  isPublishedCopy,
  isUserDocsPage,
  mermaidFenceLines,
} from './check-terminology-artifacts';

describe('findTerminologyArtifacts', () => {
  it('flags the review-round regression "An Flow is NOT a transaction."', () => {
    const artifacts = findTerminologyArtifacts(
      '**An Flow is NOT a transaction.** It is a **rule**.\n',
    );
    expect(artifacts).toEqual([
      {
        line: 1,
        match: 'An Flow',
        reason: 'wrong article: "an flow" should be "a flow"',
      },
    ]);
  });

  it('flags lowercase and plural wrong-article forms in both directions', () => {
    const artifacts = findTerminologyArtifacts(
      'Select an flow event.\nResolve an flows batch.\nEdit a item here.\nDelete a items list.\n',
    );
    expect(artifacts.map((a) => [a.line, a.match])).toEqual([
      [1, 'an flow'],
      [2, 'an flows'],
      [3, 'a item'],
      [4, 'a items'],
    ]);
  });

  it('passes correct articles and protected vocabulary', () => {
    expect(
      findTerminologyArtifacts(
        'A Flow is a rule. An Item was the old name. Resolve a flow event.\n' +
          'An itemized receipt lists products; add an item to a shopping list.\n',
      ),
    ).toEqual([]);
  });

  it('does not flag a capital "A" used as a label before "items"', () => {
    // Real case from docs/core-platform/testing/test-scripts/09-real-time-updates.md:
    // "Budget A items page" names a budget "A"; it is not the article.
    expect(
      findTerminologyArtifacts('1. Open Tab 1: Budget A items page\n'),
    ).toEqual([]);
  });

  it('skips code fences and inline code spans', () => {
    expect(
      findTerminologyArtifacts(
        '```ts\n// an flow inside a fence is identifier land\n```\n\nUse `an flow` only as a literal.\n',
      ),
    ).toEqual([]);
  });
});

describe('mermaid diagram content (review round 3 regression class)', () => {
  it('flags the literal round-3 blocker labels inside a mermaid fence', () => {
    // The two label shapes that survived rounds 1-2: a sequence-diagram
    // message and a flowchart node label, both budget-parent prose.
    const artifacts = findTerminologyArtifacts(
      '# Doc\n\n```mermaid\nsequenceDiagram\n    User->>PlannerGrid: Click "Resolve" on item event\n```\n\n```mermaid\nflowchart TD\n    Resolve --> Update[Update Budget Items]\n```\n',
    );
    expect(artifacts.map((a) => [a.line, a.match])).toEqual([
      [5, 'item event'],
      [10, 'Budget Items'],
    ]);
    expect(artifacts[0].reason).toContain('flow event');
    expect(artifacts[1].reason).toContain('flow(s)');
  });

  it('flags wrong articles inside mermaid fences too', () => {
    expect(
      findTerminologyArtifacts(
        '```mermaid\nsequenceDiagram\n    Note over User: Select an flow event\n```\n',
      ).map((a) => a.match),
    ).toEqual(['an flow']);
  });

  it('does not flag identifiers, wire keys, SQL, or routes inside mermaid', () => {
    // Real accepted-debt lines from RESOLVE_DELETE_UNDO_FLOW.md and
    // transaction-matching/README.md: code identifiers and wire strings in
    // diagrams keep their item names until the wire/DB rename slices land.
    expect(
      findTerminologyArtifacts(
        '```mermaid\nsequenceDiagram\n' +
          '    BudgetTrackerService->>ApiService: resolveItemEventAtomic(itemEvent, "R")\n' +
          '    ApiService->>Backend: POST /api/budgets/:budgetId/items/:id/resolve-event\n' +
          '    Backend->>Database: INSERT INTO item_resolved_positions<br/>(item_id, position)\n' +
          '    Backend->>Redis: PUBLISH data-changed<br/>{entities: [item, history, account]}\n' +
          '    Note over Backend: item.txHsh[] += new hash; entityType: "item"\n' +
          '```\n',
      ),
    ).toEqual([]);
  });

  it('does not flag protected receipt/shopping/Plaid vocabulary inside mermaid', () => {
    expect(
      findTerminologyArtifacts(
        '```mermaid\nflowchart TD\n    A[Scan Receipt] --> B[Extract Line Items]\n    B --> C[Shopping List Items]\n    C --> D[Plaid Item Webhook]\n```\n',
      ),
    ).toEqual([]);
  });

  it('keeps skipping the budget-parent phrases in NON-mermaid fences and prose', () => {
    // Historical snippets in ts/sql fences and prose in not-yet-swept docs
    // legitimately keep "budget item(s)"/"item event(s)"; only mermaid
    // diagram content hard-fails on them.
    expect(
      findTerminologyArtifacts(
        '```ts\n// matching bank transactions to scheduled budget items\n```\n\n' +
          'Archived note: the affiliate system read item events data.\n',
      ),
    ).toEqual([]);
  });
});

describe('retired allowance term in published user docs (P6 review regression class)', () => {
  it('flags the literal P6 blocker "never touch the AI budget"', () => {
    const artifacts = findTerminologyArtifacts(
      'Making a budget public, adding one, and viewing one never touch the AI budget.\n',
      { publishedCopy: true },
    );
    expect(artifacts.map((a) => [a.line, a.match])).toEqual([[1, 'AI budget']]);
    expect(artifacts[0].reason).toContain('AI credits');
  });

  it('passes the feature-name and AI-generated-budget senses', () => {
    // Every legitimate sense live in docs/user-documentation when this pattern
    // was added: the two feature names (both capitalizations) and the plural.
    expect(
      findTerminologyArtifacts(
        'AI budget creation writes flows when you create a budget that way.\n' +
          '**Integrated AI Budget Creation and Transaction Matching.**\n' +
          'AI budget generation writes categories for you.\n' +
          'Heavy receipt scanning one month, a batch of AI budgets the next.\n',
        { publishedCopy: true },
      ),
    ).toEqual([]);
  });

  it('applies only when publishedCopy is set (engineering docs keep the internal term)', () => {
    expect(
      findTerminologyArtifacts(
        'Both tiers are bounded by the unified monthly AI budget.\n',
      ),
    ).toEqual([]);
  });

  it('flags the retired term inside mermaid content of a user-docs page too', () => {
    expect(
      findTerminologyArtifacts(
        '```mermaid\nflowchart TD\n    A[Scan] --> B[Draws the AI budget]\n```\n',
        { publishedCopy: true },
      ).map((a) => a.match),
    ).toEqual(['AI budget']);
  });
});

describe('retired removal claim in published copy (S9 review regression class)', () => {
  // The literal sentence the S9 review rejected, which had reached the help
  // page, the in-app popover, the schema JSDoc and the launch email at once.
  const RETIRED_SENTENCE =
    'Removing a line deletes only the planned amount; the category, transactions, and history stay.\n';

  it('flags both halves of the literal retired sentence', () => {
    const artifacts = findTerminologyArtifacts(RETIRED_SENTENCE, {
      publishedCopy: true,
    });
    expect(artifacts.map((a) => a.match)).toEqual([
      'only the planned amount',
      'category, transactions, and history stay',
    ]);
    expect(artifacts[0].reason).toContain('false removal promise');
  });

  it('flags the "its transactions ... its history" phrasing the fact-check notes recorded', () => {
    expect(
      findTerminologyArtifacts(
        'Checking one deletes only the planned amount: the category, its transactions, and its history stay exactly as they are.\n',
        { publishedCopy: true },
      ).map((a) => a.match),
    ).toEqual([
      'only the planned amount',
      'category, its transactions, and its history stay',
    ]);
  });

  it('passes the shipped wording that replaced it on both pages', () => {
    // Verbatim from receipt-based-budgeting.md and flows.md "Deleting a flow".
    expect(
      findTerminologyArtifacts(
        'Removing a quiet line keeps your category, and it keeps your History rows with the name, amount, category, and account they held when they were resolved. The individual transactions filed with those past events are removed, so a row keeps its total but loses the itemized detail behind it.\n' +
          'Your History rows stay, with the name, amount, category, and account they held when you resolved them.\n',
        { publishedCopy: true },
      ),
    ).toEqual([]);
  });

  it('passes true "stay" sentences about other subjects on the same pages', () => {
    // Real published sentences: a bank unlink and a category reassignment. A
    // semantic "transactions ... stay near a delete word" pattern would flag
    // both, which is why the claim patterns are literal.
    expect(
      findTerminologyArtifacts(
        'Unlink stops the sync. Existing transactions and History are not affected.\n' +
          'Their schedules, transactions, and events stay attached to the flows; only the category they file under changes.\n',
        { publishedCopy: true },
      ),
    ).toEqual([]);
  });

  it('exempts a deliberate quote wrapped in backticks (the claims-to-avoid convention)', () => {
    expect(
      findTerminologyArtifacts(
        '- `"Removing a line deletes only the planned amount; the category, transactions, and history stay."`\n',
        { publishedCopy: true },
      ),
    ).toEqual([]);
  });

  it('leaves engineering and planning prose alone', () => {
    expect(findTerminologyArtifacts(RETIRED_SENTENCE)).toEqual([]);
  });
});

describe('isLaunchEmailDraft / isPublishedCopy', () => {
  it('treats a launch email draft as published copy wherever it lives', () => {
    const draft = join('docs', 'plans', '2026-08-09-feature-launch-email.md');
    expect(isLaunchEmailDraft(draft)).toBe(true);
    expect(isPublishedCopy(draft)).toBe(true);
    expect(isUserDocsPage(draft)).toBe(false);
  });

  it('is false for ordinary plan docs and true for user-doc pages', () => {
    const plan = join('docs', 'plans', '2026-08-08-feature-plan.md');
    expect(isLaunchEmailDraft(plan)).toBe(false);
    expect(isPublishedCopy(plan)).toBe(false);
    expect(
      isPublishedCopy(join('docs', 'user-documentation', 'receipts.md')),
    ).toBe(true);
  });
});

describe('isUserDocsPage', () => {
  it('is true for pages under user-documentation, false for its CLAUDE.md and other trees', () => {
    expect(
      isUserDocsPage(join('docs', 'user-documentation', 'receipts.md')),
    ).toBe(true);
    expect(
      isUserDocsPage(join('docs', 'user-documentation', 'CLAUDE.md')),
    ).toBe(false);
    expect(isUserDocsPage(join('docs', 'core-platform', 'README.md'))).toBe(
      false,
    );
  });
});

describe('mermaidFenceLines', () => {
  it('returns only mermaid fence content, with real line numbers', () => {
    const lines = mermaidFenceLines(
      'prose\n```ts\ncode\n```\n```mermaid\ngraph TD\n```\ntail\n',
    );
    expect(lines).toEqual([{ line: 6, text: 'graph TD' }]);
  });
});

describe('checkTerminologyArtifacts (end to end over a temp docs tree)', () => {
  it('flags a file containing an artifact and reports its location', () => {
    const dir = mkdtempSync(join(tmpdir(), 'term-artifacts-'));
    writeFileSync(join(dir, 'clean.md'), '# Clean\n\nA Flow is a rule.\n');
    writeFileSync(
      join(dir, 'broken.md'),
      '# Broken\n\nAn Flow is NOT a transaction.\n',
    );

    const violations = checkTerminologyArtifacts([dir]);
    expect(violations).toHaveLength(1);
    expect(violations[0].file.endsWith('broken.md')).toBe(true);
    expect(violations[0].line).toBe(3);
    expect(violations[0].match).toBe('An Flow');
  });

  it('skips excluded roots (plans and run logs quote artifacts deliberately)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'term-artifacts-excl-'));
    mkdirSync(join(dir, 'plans'));
    writeFileSync(
      join(dir, 'plans', 'rename-plan.md'),
      'The review caught "An Flow is NOT a transaction."\n',
    );
    writeFileSync(join(dir, 'index.md'), '# Index\n\nA Flow is a rule.\n');

    expect(checkTerminologyArtifacts([dir], [join(dir, 'plans')])).toEqual([]);
    // Same tree without the exclusion IS flagged: the exclusion is doing the work.
    expect(checkTerminologyArtifacts([dir])).toHaveLength(1);
  });

  it('still scans a launch email draft inside an excluded root, and only that file', () => {
    // The S9 gap exactly: the retired claim sat in a mass-email draft under
    // docs/plans, which the exclusion above skips wholesale.
    const dir = mkdtempSync(join(tmpdir(), 'term-artifacts-launch-'));
    mkdirSync(join(dir, 'plans'));
    const retired =
      'Removing a line deletes only the planned amount; the category, transactions, and history stay.\n';
    writeFileSync(join(dir, 'plans', '2026-08-09-x-launch-email.md'), retired);
    // A sibling plan doc quoting the same claim stays exempt (the fact-check
    // notes record it under "Inaccuracies in prior versions" on purpose).
    writeFileSync(
      join(dir, 'plans', 'fact-check.md'),
      `Superseded claim: "${retired.trim()}"\n`,
    );

    const violations = checkTerminologyArtifacts([dir], [join(dir, 'plans')]);
    expect(violations.map((v) => [basename(v.file), v.match])).toEqual([
      ['2026-08-09-x-launch-email.md', 'only the planned amount'],
      [
        '2026-08-09-x-launch-email.md',
        'category, transactions, and history stay',
      ],
    ]);
  });

  it('applies the user-docs patterns only under user-documentation, never to its CLAUDE.md or engineering docs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'term-artifacts-userdocs-'));
    mkdirSync(join(dir, 'user-documentation'));
    mkdirSync(join(dir, 'core-platform'));
    writeFileSync(
      join(dir, 'user-documentation', 'public-budgets.md'),
      'Viewing one never touches the AI budget.\n',
    );
    writeFileSync(
      join(dir, 'user-documentation', 'CLAUDE.md'),
      'A missing word ("draws the monthly AI budget") fails this bar.\n',
    );
    writeFileSync(
      join(dir, 'core-platform', 'receipts.md'),
      'Bounded by the unified monthly AI budget.\n',
    );

    const violations = checkTerminologyArtifacts([dir]);
    expect(violations).toHaveLength(1);
    expect(violations[0].file.endsWith('public-budgets.md')).toBe(true);
    expect(violations[0].match).toBe('AI budget');
  });

  it('returns no violations for a fully clean tree', () => {
    const dir = mkdtempSync(join(tmpdir(), 'term-artifacts-ok-'));
    writeFileSync(
      join(dir, 'a.md'),
      '# A\n\nA flow generates flow events. An item on a receipt is a product.\n',
    );
    expect(checkTerminologyArtifacts([dir])).toEqual([]);
  });
});
