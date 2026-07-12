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
import { join } from 'node:path';
import {
  checkTerminologyArtifacts,
  findTerminologyArtifacts,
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

  it('returns no violations for a fully clean tree', () => {
    const dir = mkdtempSync(join(tmpdir(), 'term-artifacts-ok-'));
    writeFileSync(
      join(dir, 'a.md'),
      '# A\n\nA flow generates flow events. An item on a receipt is a product.\n',
    );
    expect(checkTerminologyArtifacts([dir])).toEqual([]);
  });
});
