/**
 * Community price rollup math (receipt Plan 2, phase 2.5; decisions 1 + 2).
 * The privacy-critical layer, so it gets the most adversarial fixtures:
 * k-suppression at the exact boundary, k counted AFTER outlier trimming,
 * distinct-contributor anti-spam, MAD trimming, geo fill-order
 * (national first), percentiles, and the quarantine strike policy.
 */

import { describe, test, expect } from 'bun:test';
import {
  computeRollups,
  quarantineStrikes,
  areaProgressPercent,
  K_ANONYMITY_THRESHOLD,
  type RollupFact,
} from '../receipt-rollup.compute';

const BASE: Omit<RollupFact, 'contributorKey' | 'unitPrice'> = {
  product: 'milk',
  taxonomyVersion: 1,
  unit: 'gal',
  currency: 'USD',
  week: '2026-03-09',
  country: 'US',
  state: 'ID',
  city: 'Boise',
  postal: '83702',
};

function fact(
  contributorKey: string,
  unitPrice: number,
  over: Partial<RollupFact> = {},
): RollupFact {
  return { ...BASE, contributorKey, unitPrice, ...over };
}

/** n distinct contributors c{start..}, price from priceFn(i). */
function cohort(
  n: number,
  priceFn: (i: number) => number,
  over: Partial<RollupFact> = {},
  start = 0,
): RollupFact[] {
  return Array.from({ length: n }, (_, i) =>
    fact(`c${start + i}`, priceFn(i), over),
  );
}

describe('computeRollups - k-anonymity', () => {
  test('suppresses a cell with fewer than K distinct contributors', () => {
    const facts = cohort(K_ANONYMITY_THRESHOLD - 1, () => 300);
    const { cells } = computeRollups(facts);
    expect(cells).toHaveLength(0);
  });

  test('publishes at exactly K distinct contributors (boundary)', () => {
    const facts = cohort(K_ANONYMITY_THRESHOLD, () => 300);
    const { cells } = computeRollups(facts);
    // All 20 share full geo, so all four levels publish.
    const levels = cells.map((c) => c.geoLevel).sort();
    expect(levels).toEqual(['C', 'N', 'P', 'S']);
    for (const c of cells) {
      expect(c.median).toBe(300);
      expect(c.contributorCount).toBe(K_ANONYMITY_THRESHOLD);
    }
  });

  test('counts DISTINCT contributors, not facts (anti-spam)', () => {
    // One contributor with 25 facts is still ONE contributor: no cell.
    const spam = Array.from({ length: 25 }, () => fact('spammer', 300));
    expect(computeRollups(spam).cells).toHaveLength(0);

    // The spammer plus 19 distinct others = 20 distinct -> publishes, and the
    // sample count includes the spam rows but the contributor count does not.
    const withOthers = [...spam, ...cohort(19, () => 300, {}, 100)];
    const cell = computeRollups(withOthers).cells.find(
      (c) => c.geoLevel === 'N',
    )!;
    expect(cell.contributorCount).toBe(20);
    expect(cell.sampleCount).toBe(25 + 19);
  });

  test('caps each contributor to one value so a heavy contributor cannot dominate', () => {
    // 19 honest contributors at 300, plus ONE contributor with 50 rows at 1000.
    // Raw rows would put the median at 1000; collapsing each contributor to a
    // single representative value keeps the community median at the honest 300.
    const facts: RollupFact[] = [];
    for (let i = 0; i < K_ANONYMITY_THRESHOLD - 1; i++) {
      facts.push(fact(`honest-${i}`, 300));
    }
    for (let j = 0; j < 50; j++) facts.push(fact('whale', 1000));
    const cell = computeRollups(facts).cells.find((c) => c.geoLevel === 'N')!;
    expect(cell.contributorCount).toBe(K_ANONYMITY_THRESHOLD);
    expect(cell.median).toBe(300);
  });
});

describe('computeRollups - geo fill order', () => {
  test('national fills first: 20 nationally but split across cities -> only N and S', () => {
    // 10 contributors in Boise, 10 in Nampa, same state/country.
    const boise = cohort(10, () => 300, { city: 'Boise', postal: '83702' }, 0);
    const nampa = cohort(10, () => 320, { city: 'Nampa', postal: '83686' }, 50);
    const { cells } = computeRollups([...boise, ...nampa]);
    const byLevel = new Map(cells.map((c) => [c.geoLevel, c]));
    // National (country US) and state (US/ID) each have 20 distinct -> publish.
    expect(byLevel.get('N')!.contributorCount).toBe(20);
    expect(byLevel.get('S')!.contributorCount).toBe(20);
    // No city or postal cell has 20 -> all suppressed.
    expect(cells.some((c) => c.geoLevel === 'C')).toBe(false);
    expect(cells.some((c) => c.geoLevel === 'P')).toBe(false);
  });

  test('a fact with only a country contributes nationally only', () => {
    const facts = cohort(K_ANONYMITY_THRESHOLD, () => 300, {
      state: null,
      city: null,
      postal: null,
    });
    const { cells } = computeRollups(facts);
    expect(cells.map((c) => c.geoLevel)).toEqual(['N']);
  });
});

describe('computeRollups - MAD outlier trimming', () => {
  test('trims extreme outliers when MAD > 0; median is unaffected', () => {
    // 22 contributors alternating 295/305 (MAD = 5) + 1 extreme outlier.
    const bulk = cohort(22, (i) => (i % 2 === 0 ? 295 : 305), {}, 0);
    const outlier = fact('badguy', 9999);
    const { cells } = computeRollups([...bulk, outlier]);
    const cell = cells.find((c) => c.geoLevel === 'N')!;
    expect(cell.contributorCount).toBe(22); // badguy trimmed out
    expect(cell.sampleCount).toBe(22);
    expect(cell.median).toBe(300);
  });

  test('k is enforced AFTER trimming: an outlier cannot pad a cell to K', () => {
    // 19 legit (spread so MAD > 0) + 1 outlier = 20 distinct, but trimming the
    // outlier drops it back to 19 -> suppressed.
    const legit = cohort(19, (i) => (i % 2 === 0 ? 295 : 305), {}, 0);
    const outlier = fact('badguy', 9999);
    const { cells } = computeRollups([...legit, outlier]);
    expect(cells).toHaveLength(0);
  });

  test('MAD = 0 (all equal) does not over-trim; the cell still publishes', () => {
    const facts = cohort(K_ANONYMITY_THRESHOLD, () => 300);
    const cell = computeRollups(facts).cells.find((c) => c.geoLevel === 'N')!;
    expect(cell.contributorCount).toBe(K_ANONYMITY_THRESHOLD);
    expect(cell.median).toBe(300);
  });
});

describe('computeRollups - percentiles', () => {
  test('p25/p75 over a known distribution', () => {
    // 21 contributors priced 100,110,...,300 (step 10). Median = 200.
    const facts = cohort(21, (i) => 100 + i * 10);
    const cell = computeRollups(facts).cells.find((c) => c.geoLevel === 'N')!;
    expect(cell.median).toBe(200);
    // 21 points, rank for p25 = 0.25*20 = 5 -> value index 5 = 150.
    expect(cell.p25).toBe(150);
    // rank for p75 = 0.75*20 = 15 -> index 15 = 250.
    expect(cell.p75).toBe(250);
  });
});

describe('computeRollups - quarantine outlier stats', () => {
  test('records participation and outlying per contributor across cells', () => {
    // badguy is the outlier in a cell; legit contributors are not.
    const bulk = cohort(20, (i) => (i % 2 === 0 ? 295 : 305), {}, 0);
    const outlier = fact('badguy', 9999);
    const { outlierStats } = computeRollups([...bulk, outlier]);
    // badguy participates in N/S/C/P (4 cells) and is outlying in all 4.
    const bad = outlierStats.get('badguy')!;
    expect(bad.participated).toBe(4);
    expect(bad.outlying).toBe(4);
    // a legit contributor participates but is never outlying.
    const good = outlierStats.get('c0')!;
    expect(good.participated).toBe(4);
    expect(good.outlying).toBe(0);
  });
});

describe('quarantineStrikes policy', () => {
  test('strikes a systematically-outlying contributor, spares one-offs', () => {
    const stats = new Map([
      ['systematic', { participated: 6, outlying: 4 }], // rate .67, >=5 cells
      ['occasional', { participated: 6, outlying: 2 }], // rate .33
      ['rare-but-bad', { participated: 3, outlying: 3 }], // <5 cells
    ]);
    const { strike } = quarantineStrikes(stats);
    expect(strike).toEqual(['systematic']);
  });
});

describe('areaProgressPercent (build-your-area progress, decision 6 revised 2026-06-19)', () => {
  test('maps counts to coarse nearest-25% buckets at the bucket boundaries', () => {
    expect(areaProgressPercent(0)).toBe(0);
    expect(areaProgressPercent(2)).toBe(0);
    expect(areaProgressPercent(3)).toBe(25);
    expect(areaProgressPercent(7)).toBe(25);
    expect(areaProgressPercent(8)).toBe(50);
    expect(areaProgressPercent(12)).toBe(50);
    expect(areaProgressPercent(13)).toBe(75);
    expect(areaProgressPercent(K_ANONYMITY_THRESHOLD - 1)).toBe(75);
    expect(areaProgressPercent(K_ANONYMITY_THRESHOLD)).toBe(100);
    expect(areaProgressPercent(K_ANONYMITY_THRESHOLD + 30)).toBe(100);
  });

  test('below k is capped under 100, so a full 100% always means unlocked', () => {
    // Counts 18-19 round up to 100 but are still below k; they must read 75 so a
    // full bar is never shown for a locked area.
    expect(areaProgressPercent(18)).toBe(75);
    expect(areaProgressPercent(19)).toBe(75);
    expect(areaProgressPercent(K_ANONYMITY_THRESHOLD)).toBe(100);
  });

  test('the percentage is a coarse bucket, not an exact count (privacy invariant)', () => {
    // Many distinct counts collapse to the same bucket, so the value cannot be
    // inverted to a neighbor count. 25% spans 3..7; 50% spans 8..12.
    expect(areaProgressPercent(3)).toBe(areaProgressPercent(7));
    expect(areaProgressPercent(8)).toBe(areaProgressPercent(12));
    // Only the four bucket edges move the value across 0..k.
    let changes = 0;
    for (let n = 0; n < K_ANONYMITY_THRESHOLD; n++) {
      if (areaProgressPercent(n) !== areaProgressPercent(n + 1)) changes++;
    }
    expect(changes).toBe(4);
  });
});
