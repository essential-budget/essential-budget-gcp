/**
 * Community price rollup - the privacy-critical aggregation (receipt Plan 2,
 * phase 2.5; decisions 1 + 2). Pure and DB-free so every privacy rule is
 * fixture-tested with adversarial inputs (including counts exactly at the
 * threshold). The job (`receipt-rollup.job.ts`) does the I/O and the atomic
 * publish; ALL the math that decides what is safe to publish lives here.
 *
 * Rules implemented (Plan 2 section 4.2):
 *   1. k-anonymity: a cell publishes ONLY at >= K distinct contributors
 *      (decision 1: K = 20 at ALL geo levels), counted AFTER outlier trimming so
 *      a trimmed-out contributor never helps a cell clear the floor.
 *   2. Geo expansion: each fact populates every level it can place - national
 *      (country), state, city, postal - so the national pool (broadest) fills
 *      first and finer levels fill as density grows.
 *   3. MAD outlier exclusion: within a cell, drop contributions beyond
 *      ~MAD_MULTIPLIER x MAD from the cell median before aggregating. The median
 *      is already robust; this mainly protects the percentiles and surfaces
 *      manipulation. When MAD = 0 (the common all-equal case) trimming is
 *      skipped - the median carries it and we do not over-trim legitimate minor
 *      variation.
 *   4. Quarantine signal: per run, report how many cells each contributor
 *      participated in vs was an outlier in, so the job can strike contributors
 *      whose data is SYSTEMATICALLY outlying (many cells), not those with one
 *      odd-but-real price.
 *
 * Aggregates are medians/percentiles (outlier-resistant); combined with the
 * k-floor + MAD trim + quarantine, moving a published cell would require many
 * distinct accounts producing mutually-consistent parseable fakes - the standard
 * and sufficient bar for crowd-sourced data (decision 8's honest ceiling).
 */

import type { CommunityAreaProgress } from '@my-eb-app/shared/schemas/budget-tracker';

/** K-anonymity threshold: distinct contributors required to publish a cell. */
export const K_ANONYMITY_THRESHOLD = 20;
/** MAD multiplier for the robust outlier cut (Plan 2: "beyond ~3x MAD"). */
export const MAD_MULTIPLIER = 3;
/** A contributor must appear in at least this many cells in a run before its
 * outlier rate can earn a quarantine strike (one odd price is not a strike). */
export const QUARANTINE_MIN_CELLS = 5;
/** Outlier rate (outlying cells / participated cells) that earns a strike. */
export const QUARANTINE_OUTLIER_RATE = 0.5;

/**
 * Map a raw contributor count to a COARSE build-your-area percentage rounded to
 * the nearest 25% (decision 6, revised 2026-06-19). Buckets are deliberately
 * wider than one contributor so a single neighbor joining changes the displayed
 * value only at a bucket edge, and the value can never be inverted to an exact
 * count. Below k the value is capped at 75, so a full 100% always means the area
 * is unlocked (k reached). Buckets vs K (20): 0..2 -> 0, 3..7 -> 25, 8..12 -> 50,
 * 13..19 -> 75, K reached -> 100.
 */
export function areaProgressPercent(count: number): CommunityAreaProgress {
  if (count >= K_ANONYMITY_THRESHOLD) return 100;
  const bucket = Math.round(((count / K_ANONYMITY_THRESHOLD) * 100) / 25) * 25;
  return Math.min(75, Math.max(0, bucket)) as CommunityAreaProgress;
}
/** Strikes at which a contributor is quarantined out of future rollups. */
export const QUARANTINE_STRIKE_THRESHOLD = 3;

export type GeoLevel = 'N' | 'S' | 'C' | 'P';

/** One eligible, opt-in fact (a staged shared_price_facts row). */
export interface RollupFact {
  contributorKey: string;
  product: string;
  taxonomyVersion: number;
  unit: string | null;
  currency: string;
  week: string; // ISO date (week start)
  country: string | null;
  state: string | null;
  city: string | null;
  postal: string | null;
  unitPrice: number; // cents
}

/** A publishable cell (>= K distinct contributors after trimming). */
export interface RollupCell {
  product: string;
  taxonomyVersion: number;
  geoLevel: GeoLevel;
  country: string;
  state: string | null;
  city: string | null;
  postal: string | null;
  week: string;
  currency: string;
  unit: string | null;
  median: number;
  p25: number;
  p75: number;
  sampleCount: number;
  contributorCount: number;
}

export interface ContributorOutlierStat {
  participated: number; // cells the contributor had a fact in
  outlying: number; // cells where at least one of its facts was trimmed
}

export interface RollupOutput {
  cells: RollupCell[];
  /** Per contributor key, cross-cell outlier stats for the quarantine policy. */
  outlierStats: Map<string, ContributorOutlierStat>;
}

export interface RollupOptions {
  k?: number;
  madMultiplier?: number;
}

// --- numeric helpers ---------------------------------------------------------

/** Facts carry rates per CANONICAL unit (fractional cents, migration 108), so
 * aggregates keep 4-decimal precision: rounding a 2.7 cents/fl-oz milk rate
 * to whole cents would be a 10%+ error on the published median. */
function rate4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function medianSorted(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 0 ? rate4((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

/** Linear-interpolation percentile over a sorted array (4-decimal rate). */
function percentileSorted(sorted: number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  if (n === 1) return sorted[0];
  const rank = (p / 100) * (n - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  if (lo === hi) return sorted[lo];
  const frac = rank - lo;
  return rate4(sorted[lo] + (sorted[hi] - sorted[lo]) * frac);
}

// --- geo expansion -----------------------------------------------------------

interface GeoCellKey {
  geoLevel: GeoLevel;
  country: string;
  state: string | null;
  city: string | null;
  postal: string | null;
}

/**
 * The geo cells a fact contributes to, broadest first. Requires a country
 * (guaranteed by the contribution job). Finer levels only when their components
 * are present. National + state + city are hierarchical; postal is a parallel
 * fine-grained level keyed on (country, postal).
 */
function geoCellsFor(fact: RollupFact): GeoCellKey[] {
  const cells: GeoCellKey[] = [];
  if (!fact.country) return cells;
  const country = fact.country;
  cells.push({ geoLevel: 'N', country, state: null, city: null, postal: null });
  if (fact.state) {
    cells.push({
      geoLevel: 'S',
      country,
      state: fact.state,
      city: null,
      postal: null,
    });
    if (fact.city) {
      cells.push({
        geoLevel: 'C',
        country,
        state: fact.state,
        city: fact.city,
        postal: null,
      });
    }
  }
  if (fact.postal) {
    cells.push({
      geoLevel: 'P',
      country,
      state: fact.state,
      city: fact.city,
      postal: fact.postal,
    });
  }
  return cells;
}

function cellKeyString(fact: RollupFact, geo: GeoCellKey): string {
  return [
    fact.product,
    fact.taxonomyVersion,
    geo.geoLevel,
    geo.country,
    geo.state ?? '',
    geo.city ?? '',
    geo.postal ?? '',
    fact.week,
    fact.currency,
    fact.unit ?? '',
  ].join('');
}

interface CellAccumulator {
  fact0: RollupFact;
  geo: GeoCellKey;
  facts: RollupFact[];
}

// --- main --------------------------------------------------------------------

export function computeRollups(
  facts: RollupFact[],
  options: RollupOptions = {},
): RollupOutput {
  const k = options.k ?? K_ANONYMITY_THRESHOLD;
  const madMultiplier = options.madMultiplier ?? MAD_MULTIPLIER;

  // 1. Bucket facts into cells, expanding each fact across its geo levels.
  const buckets = new Map<string, CellAccumulator>();
  for (const fact of facts) {
    if (fact.unitPrice <= 0) continue;
    for (const geo of geoCellsFor(fact)) {
      const key = cellKeyString(fact, geo);
      const acc = buckets.get(key);
      if (acc) acc.facts.push(fact);
      else buckets.set(key, { fact0: fact, geo, facts: [fact] });
    }
  }

  const cells: RollupCell[] = [];
  const outlierStats = new Map<string, ContributorOutlierStat>();
  const bump = (key: string, field: keyof ContributorOutlierStat) => {
    const s = outlierStats.get(key) ?? { participated: 0, outlying: 0 };
    s[field]++;
    outlierStats.set(key, s);
  };

  for (const acc of buckets.values()) {
    const prices = acc.facts.map((f) => f.unitPrice).sort((a, b) => a - b);
    const med = medianSorted(prices);

    // 2. MAD outlier trim. MAD = median absolute deviation from the median.
    const deviations = prices
      .map((p) => Math.abs(p - med))
      .sort((a, b) => a - b);
    const mad = medianSorted(deviations);
    const cut = madMultiplier * mad;

    // Track participation for quarantine (every contributor in the cell).
    const seenParticipated = new Set<string>();
    for (const f of acc.facts) {
      if (!seenParticipated.has(f.contributorKey)) {
        seenParticipated.add(f.contributorKey);
        bump(f.contributorKey, 'participated');
      }
    }

    // When MAD = 0 we do not trim (the median is robust and trimming on a
    // zero spread would discard legitimate minor variation).
    const kept: RollupFact[] = [];
    const outlierContributors = new Set<string>();
    for (const f of acc.facts) {
      const isOutlier = mad > 0 && Math.abs(f.unitPrice - med) > cut;
      if (isOutlier) outlierContributors.add(f.contributorKey);
      else kept.push(f);
    }
    for (const key of outlierContributors) bump(key, 'outlying');

    if (kept.length === 0) continue;

    // 1 (cont). k-anonymity on DISTINCT contributors AFTER trimming.
    const contributors = new Set(kept.map((f) => f.contributorKey));
    if (contributors.size < k) continue;

    // Per-contributor cap: collapse each contributor to ONE representative value
    // (their median price in this cell) before aggregating, so a single
    // high-volume contributor cannot dominate the community median/percentiles
    // even when the cell clears the distinct-contributor k floor above.
    const byContributor = new Map<string, number[]>();
    for (const f of kept) {
      const arr = byContributor.get(f.contributorKey);
      if (arr) arr.push(f.unitPrice);
      else byContributor.set(f.contributorKey, [f.unitPrice]);
    }
    const keptPrices = Array.from(byContributor.values())
      .map((ps) => medianSorted(ps.sort((a, b) => a - b)))
      .sort((a, b) => a - b);
    cells.push({
      product: acc.fact0.product,
      taxonomyVersion: acc.fact0.taxonomyVersion,
      geoLevel: acc.geo.geoLevel,
      country: acc.geo.country,
      state: acc.geo.state,
      city: acc.geo.city,
      postal: acc.geo.postal,
      week: acc.fact0.week,
      currency: acc.fact0.currency,
      unit: acc.fact0.unit,
      median: medianSorted(keptPrices),
      p25: percentileSorted(keptPrices, 25),
      p75: percentileSorted(keptPrices, 75),
      sampleCount: kept.length,
      contributorCount: contributors.size,
    });
  }

  return { cells, outlierStats };
}

export interface QuarantineDecision {
  /** Contributor keys earning a strike this run (systematically outlying). */
  strike: string[];
}

/** Apply the strike policy to a run's outlier stats. Pure: the job persists the
 * resulting strikes and flips quarantined=true at the threshold. */
export function quarantineStrikes(
  outlierStats: Map<string, ContributorOutlierStat>,
  opts: { minCells?: number; outlierRate?: number } = {},
): QuarantineDecision {
  const minCells = opts.minCells ?? QUARANTINE_MIN_CELLS;
  const rate = opts.outlierRate ?? QUARANTINE_OUTLIER_RATE;
  const strike: string[] = [];
  for (const [key, s] of outlierStats) {
    if (s.participated >= minCells && s.outlying / s.participated >= rate) {
      strike.push(key);
    }
  }
  return { strike };
}
