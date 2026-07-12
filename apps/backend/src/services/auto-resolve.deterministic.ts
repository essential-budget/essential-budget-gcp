/**
 * Deterministic Auto-Resolve
 *
 * Replaces the AI transaction matcher with a small, deterministic matcher.
 * Output shape preserves the AI response so `usePlannerMode.processAIMatchResponse()`
 * does not change. See plan §4 Phase 3.
 *
 * NOTE — tuning code (see plan §4.5):
 * Same legibility requirements as `compare-budget.deterministic.ts`. One named
 * function per rule, all thresholds at the top of the file, comments explain
 * the *why* of each rule. CLAUDE.md's "default to no comments" is relaxed
 * here.
 */

import { normalizeMerchantString } from './compare-budget.deterministic';
import type {
  AITransactionMatchingResponse,
  CanonicalFrequency,
} from '@my-eb-app/shared';

// ============================================================================
// Constants — every threshold named. See plan §3 / PromptGenerationService.ts
// "MATCHING CRITERIA" block (the AI prompt was the canonical specification of
// the predicates we're now implementing in code).
// ============================================================================

/**
 * Date tolerance by frequency, in days. Mirrors the AI prompt's matching
 * criteria. Tighten if the matcher over-matches across periods; loosen if
 * it under-matches near the period edge.
 *
 * Keyed on the shared canonical vocabulary — callers must normalize producer
 * strings with `normalizeFrequency` before building events (plan §4 item 1).
 * `daily` is 1 (not 0): bank transactions routinely post a day late, and the
 * oldest-event-first assignment keeps neighbors from stealing each other's
 * transaction in the common case.
 */
export const DATE_TOLERANCE_DAYS: Record<CanonicalFrequency, number> = {
  daily: 1,
  weekly: 2,
  biweekly: 3,
  semi_monthly: 3,
  monthly: 5,
  quarterly: 7,
  annually: 14,
  unknown: 5,
};

/**
 * Amount tolerance. Match when |Δ| ≤ max(absolute, percent * event amount).
 * Floor is the smaller of two amounts users find indistinguishable in
 * practice; percent handles legitimate price variation.
 */
export const AMOUNT_TOLERANCE_CENTS = 500; // $5
export const AMOUNT_TOLERANCE_PERCENT = 0.05; // 5%

// ============================================================================
// Types
// ============================================================================

export interface AutoResolveTransaction {
  hash: string;
  date: Date;
  description: string;
  amount: number; // cents
}

export interface AutoResolveEvent {
  itemId: string;
  pos: number;
  trk: boolean;
  amount: number; // cents
  date: Date;
  bnk?: string | null;
  frequency: CanonicalFrequency;
  periodStart?: Date;
  periodEnd?: Date;
  /** Flow name — used as a secondary signal for tracking events when bnk is missing. */
  itemName?: string;
}

export interface AutoResolveAccount {
  accountId: string;
  accountName: string;
  transactions: AutoResolveTransaction[];
  events: AutoResolveEvent[];
}

export interface AutoResolveInput {
  accounts: AutoResolveAccount[];
  /** Hashes the budget has already processed — never re-match these. */
  existingHashes: Set<string>;
}

// ============================================================================
// Per-rule helpers
// ============================================================================

const DAY_MS = 1000 * 60 * 60 * 24;

/**
 * Normalize to noon UTC on the same UTC calendar day, mirroring
 * `BaseRepository.normalizeDateToNoonUTC` and the noon convention in
 * docs/core-platform/development/patterns/date-patterns.md. All date
 * comparisons in this matcher are calendar-day comparisons; inputs arrive
 * with mixed times (CSV dates at midnight UTC, periods at noon, receipt
 * dates with real capture times), so both sides must be normalized first
 * (plan §4 items 2-3).
 */
export function toNoonUtc(date: Date): Date {
  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
      12,
      0,
      0,
      0,
    ),
  );
}

/**
 * Whole calendar days between two dates, symmetric in argument order.
 * The previous `Math.abs(Math.floor(ms / DAY_MS))` inflated "before"
 * distances by a day whenever the timestamps' times differed (floor of a
 * negative ms rounds away from zero) — plan §4 item 3.
 */
function daysBetween(a: Date, b: Date): number {
  const ms = toNoonUtc(a).getTime() - toNoonUtc(b).getTime();
  return Math.floor(Math.abs(ms) / DAY_MS);
}

/** Date-tolerance check per event frequency. */
export function withinDate(
  tx: AutoResolveTransaction,
  event: AutoResolveEvent,
): boolean {
  const tolerance =
    DATE_TOLERANCE_DAYS[event.frequency] ?? DATE_TOLERANCE_DAYS.unknown;
  return daysBetween(tx.date, event.date) <= tolerance;
}

/** Amount-tolerance check: ±$5 OR ±5%, whichever is larger. */
export function withinAmount(
  tx: AutoResolveTransaction,
  event: AutoResolveEvent,
): boolean {
  const txAbs = Math.abs(tx.amount);
  const eventAbs = Math.abs(event.amount);
  const tolerance = Math.max(
    AMOUNT_TOLERANCE_CENTS,
    Math.round(eventAbs * AMOUNT_TOLERANCE_PERCENT),
  );
  return Math.abs(txAbs - eventAbs) <= tolerance;
}

/**
 * Bnk substring check. If the event has no bnk, this defers to date+amount
 * alone (legacy AI behavior). With bnk, we require a normalized substring
 * match on the transaction description.
 */
export function matchesBnk(
  tx: AutoResolveTransaction,
  event: AutoResolveEvent,
): boolean {
  if (!event.bnk) return true;
  const description = normalizeMerchantString(tx.description);
  const bnk = normalizeMerchantString(event.bnk);
  if (bnk.length < 3) return true; // mirror the compare-budget signal floor
  return description.includes(bnk);
}

/**
 * Score a (tx, event) pair for tiebreaking. Lower is better. Closest date
 * dominates, amount is a secondary tiebreaker — mirrors the AI prompt's
 * "best match" instruction and the planner's mental model.
 */
function matchScore(
  tx: AutoResolveTransaction,
  event: AutoResolveEvent,
): number {
  const dateDelta = daysBetween(tx.date, event.date);
  const amtDelta = Math.abs(Math.abs(tx.amount) - Math.abs(event.amount));
  // Date deltas dominate amount deltas — scale by 1e6 cents (a transaction
  // that's 1 day off ranks ahead of one $1000 closer in amount).
  return dateDelta * 1_000_000 + amtDelta;
}

// ============================================================================
// Per-account matchers — fixed events first, then tracking
// ============================================================================

function matchFixedEvents(
  account: AutoResolveAccount,
  unmatched: Set<string>,
): Array<{ event: AutoResolveEvent; tx: AutoResolveTransaction }> {
  // Oldest first — per the AI prompt's "PREFER OLDER EVENTS" rule (avoid
  // a transaction matching a later event when an earlier event is still
  // open).
  const fixedEvents = account.events
    .filter((e) => !e.trk)
    .slice()
    .sort((a, b) => a.date.getTime() - b.date.getTime());

  const matches: Array<{
    event: AutoResolveEvent;
    tx: AutoResolveTransaction;
  }> = [];

  for (const event of fixedEvents) {
    const candidates = account.transactions.filter((tx) => {
      if (!unmatched.has(tx.hash)) return false;
      if (!withinDate(tx, event)) return false;
      if (!withinAmount(tx, event)) return false;
      if (!matchesBnk(tx, event)) return false;
      return true;
    });
    if (candidates.length === 0) continue;
    candidates.sort((a, b) => matchScore(a, event) - matchScore(b, event));
    const best = candidates[0];
    matches.push({ event, tx: best });
    unmatched.delete(best.hash);
  }

  return matches;
}

function matchTrackingEvents(
  account: AutoResolveAccount,
  unmatched: Set<string>,
): Array<{ event: AutoResolveEvent; tx: AutoResolveTransaction }> {
  // Tracking events: match all unmatched transactions in the period whose
  // bnk matches the event's bnk (or flow name fallback). Conservative when
  // signal is weak — no bnk and short itemName ⇒ no matches surface.
  const trackingEvents = account.events.filter((e) => e.trk);
  const matches: Array<{
    event: AutoResolveEvent;
    tx: AutoResolveTransaction;
  }> = [];

  for (const event of trackingEvents) {
    const signal = normalizeMerchantString(event.bnk ?? event.itemName ?? '');
    if (signal.length < 3) continue;
    // Calendar-day period bounds. Periods arrive at noon while CSV
    // transaction dates parse to midnight UTC; comparing raw timestamps
    // excluded every first-day transaction (plan §4 item 2).
    const periodStart = toNoonUtc(
      event.periodStart ?? new Date(event.date.getTime() - 30 * DAY_MS),
    );
    const periodEnd = toNoonUtc(
      event.periodEnd ?? new Date(event.date.getTime() + 30 * DAY_MS),
    );

    for (const tx of account.transactions) {
      if (!unmatched.has(tx.hash)) continue;
      const txDay = toNoonUtc(tx.date);
      if (txDay < periodStart || txDay > periodEnd) continue;
      const description = normalizeMerchantString(tx.description);
      if (!description.includes(signal)) continue;
      matches.push({ event, tx });
      unmatched.delete(tx.hash);
    }
  }

  return matches;
}

// ============================================================================
// Top-level orchestrator — short ordered sequence per plan §4.5
// ============================================================================

export function computeAutoResolveMatches(
  input: AutoResolveInput,
): AITransactionMatchingResponse {
  const result: AITransactionMatchingResponse = [];

  for (const account of input.accounts) {
    const unmatched = new Set<string>();
    for (const tx of account.transactions) {
      if (!input.existingHashes.has(tx.hash)) unmatched.add(tx.hash);
    }

    const fixedMatches = matchFixedEvents(account, unmatched);
    const trackingMatches = matchTrackingEvents(account, unmatched);

    // Group matches back into events to mirror the AI response shape.
    const eventMatchesByKey = new Map<
      string,
      { event: AutoResolveEvent; txs: AutoResolveTransaction[] }
    >();
    for (const m of [...fixedMatches, ...trackingMatches]) {
      const key = `${m.event.itemId}:${m.event.pos}`;
      const slot = eventMatchesByKey.get(key) ?? { event: m.event, txs: [] };
      slot.txs.push(m.tx);
      eventMatchesByKey.set(key, slot);
    }

    const events: AITransactionMatchingResponse[number]['events'] = [];
    for (const { event, txs } of eventMatchesByKey.values()) {
      events.push({
        flowId: event.itemId,
        pos: event.pos,
        trk: event.trk,
        matches: txs.map((t) => ({ hash: t.hash })),
      });
    }
    if (events.length > 0) {
      result.push({ actId: account.accountId, events });
    }
  }

  return result;
}

// ============================================================================
// CSV parsing — replaces the brittle CSV-hash regex in budgets-ai.routes.ts
// ============================================================================

/**
 * Parse a CSV line into a structured transaction. Mirrors the frontend's
 * line shape: `Date,Description,Amount,"hash"` (where the hash is wrapped in
 * quotes and is 16 hex chars per `TransactionHasher`).
 *
 * Returns null when the line doesn't have all four fields or the amount
 * isn't a number — these are skipped rather than failing the request.
 */
export function parseAutoResolveCsvLine(
  line: string,
): AutoResolveTransaction | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // Hash is always the last token, wrapped in quotes. The earlier fields may
  // contain commas inside the description, so we extract from the tail first.
  const hashMatch = trimmed.match(/"([a-f0-9]{16})"\s*$/i);
  if (!hashMatch) return null;
  const hash = hashMatch[1];

  const withoutHash = trimmed
    .slice(0, trimmed.length - hashMatch[0].length)
    .replace(/,\s*$/, '');
  // After dropping the hash, the line is `Date,Description,Amount`. The
  // description may contain commas, so we anchor on the first and last
  // commas to identify the date and amount.
  const firstComma = withoutHash.indexOf(',');
  const lastComma = withoutHash.lastIndexOf(',');
  if (firstComma === -1 || lastComma === firstComma) return null;

  const dateStr = withoutHash.slice(0, firstComma).trim();
  // The frontend always wraps the description in double quotes
  // (`usePlannerMode.ts`: `"${tx.description}"`); strip exactly one
  // surrounding pair so quotes don't leak into merchant matching.
  let description = withoutHash.slice(firstComma + 1, lastComma).trim();
  if (
    description.length >= 2 &&
    description.startsWith('"') &&
    description.endsWith('"')
  ) {
    description = description.slice(1, -1).trim();
  }
  const amountStr = withoutHash.slice(lastComma + 1).trim();

  const amountNum = parseFloat(amountStr);
  if (Number.isNaN(amountNum)) return null;
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return null;

  return {
    hash,
    date,
    description,
    amount: Math.round(amountNum * 100),
  };
}

/**
 * Parse the full CSV (header + data lines) for a single account.
 * Drops the header (first line). Skips data lines that fail
 * `parseAutoResolveCsvLine` — see plan §4 Phase 3.
 */
export function parseAutoResolveCsvSection(
  content: string,
): AutoResolveTransaction[] {
  const lines = content.split('\n');
  const out: AutoResolveTransaction[] = [];
  for (let i = 1; i < lines.length; i++) {
    const parsed = parseAutoResolveCsvLine(lines[i]);
    if (parsed) out.push(parsed);
  }
  return out;
}
