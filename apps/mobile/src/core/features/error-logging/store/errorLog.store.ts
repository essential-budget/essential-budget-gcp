/**
 * The in-app error log: a bounded, in-memory record of the error toasts the
 * current user has seen in this session.
 *
 * Design: docs/core-platform/features/error-log/client-log.md ("The entry").
 *
 * - Module-level store, the `useSyncExternalStore` shape this repo already
 *   uses (`useSubscriptionInfo.ts`, `navigation-requests.ts`,
 *   `services/sse/ownActionCorrelations.ts`): a `Set` of listeners, stable
 *   `subscribe` / `getSnapshot` identities, and a snapshot that is REPLACED
 *   (never mutated) on every change so React can compare it with `Object.is`.
 * - In memory ONLY. Nothing here touches `localStorage`, `sessionStorage`,
 *   IndexedDB or the network; a reload or a PWA update starts it empty. That
 *   is the "local-only, never synced" posture at its strictest (R2), and it
 *   is a one-module choice should it ever need to change.
 * - User-scoped: `setErrorLogUser` is called from the single auth listener in
 *   `AuthContext`, and a change of uid (including to `null`) clears the buffer,
 *   which covers sign-out AND account switch in one call.
 * - Bounded: the newest `ERROR_LOG_MAX` entries, newest first (R1).
 *
 * The capture point is `present()` in `core/hooks/useAppToast.ts`; the panel
 * reads it through `hooks/useErrorLog.ts`.
 */

export interface ErrorLogEntry {
  /**
   * `crypto.randomUUID()` at capture (a time-plus-random id where that API is
   * unavailable); the key the panel and the report use.
   */
  id: string;
  /** ISO timestamp of when the toast was presented. */
  at: string;
  /**
   * The FULL toast text, taken BEFORE `boundToastMessage` shortens a quoted
   * name for the one-line toast, so the detail dialog can show what the
   * toast could not (R5).
   */
  message: string;
  /**
   * `error.name` for an `Error` input, `'Error'` for a plain string, the
   * sanitized code for an API error.
   */
  name: string;
  /**
   * Technical detail shown only on demand in the dialog, never in the toast.
   * `Error`: its stack (or message). API error: the sanitized code, the raw
   * message when it differs from the displayed one, `HTTP <status>` when the
   * raw error carries one; joined with newlines. `null` when only a message
   * existed.
   */
  detail: string | null;
  /** `window.location.href` at capture. */
  url: string;
  /** ISO timestamp once "Report Error" succeeded; `null` until then. */
  reportedAt: string | null;
}

/** What the capture point records; the store fills in the rest. */
export interface RecordErrorInput {
  message: string;
  name: string;
  detail: string | null;
}

/** The store keeps the newest 25 entries, newest first (R1). */
export const ERROR_LOG_MAX = 25;

type Listener = () => void;

/** One shared empty snapshot, so clearing an already-empty log is a no-op. */
const EMPTY: readonly ErrorLogEntry[] = Object.freeze([]);

const listeners = new Set<Listener>();
let entries: readonly ErrorLogEntry[] = EMPTY;
let currentUid: string | null = null;

function notify(): void {
  for (const listener of listeners) listener();
}

/** Replace the snapshot (new array reference) and notify every subscriber. */
function replace(next: readonly ErrorLogEntry[]): void {
  entries = next;
  notify();
}

function currentUrl(): string {
  return typeof window === 'undefined' ? '' : window.location.href;
}

/**
 * A unique id for one entry. `crypto.randomUUID()` where it exists; it is
 * absent in insecure contexts (plain http on a LAN address) and in Safari
 * before 15.4, and the capture point sits on the toast path, which must never
 * throw for want of an id, so those fall back to a time-plus-random id (the
 * repositories' `generateId` form).
 */
function newEntryId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 9)}`;
}

/**
 * Record one error the user just saw. Prepends, trims to `ERROR_LOG_MAX`,
 * replaces the snapshot and notifies. Returns the stored entry.
 *
 * Never writes to storage and never makes a request (R2).
 */
export function recordError(input: RecordErrorInput): ErrorLogEntry {
  const entry: ErrorLogEntry = {
    id: newEntryId(),
    at: new Date().toISOString(),
    message: input.message,
    name: input.name,
    detail: input.detail,
    url: currentUrl(),
    reportedAt: null,
  };
  replace([entry, ...entries].slice(0, ERROR_LOG_MAX));
  return entry;
}

/**
 * Mark an entry as reported (sets `reportedAt` to now). Idempotent: a second
 * call for the same id, or a call for an unknown id, changes nothing and does
 * not notify.
 */
export function markErrorReported(id: string): void {
  const index = entries.findIndex((entry) => entry.id === id);
  if (index === -1 || entries[index].reportedAt !== null) return;
  const next = entries.slice();
  next[index] = { ...entries[index], reportedAt: new Date().toISOString() };
  replace(next);
}

/**
 * Scope the log to one signed-in user. Called from the auth listener with the
 * Firebase uid, or `null` when signed out. A CHANGE of uid (sign-out, account
 * switch, or a fresh sign-in after sign-out) clears the buffer and notifies;
 * the same uid twice is a no-op, so the listener re-firing for the same user
 * never wipes what they saw.
 */
export function setErrorLogUser(uid: string | null): void {
  if (uid === currentUid) return;
  currentUid = uid;
  if (entries !== EMPTY) replace(EMPTY);
}

/**
 * `useSyncExternalStore` subscribe: stable module identity, returns the
 * unsubscribe function.
 */
export function subscribeErrorLog(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * `useSyncExternalStore` snapshot: the stored array reference, stable between
 * changes (a new reference only when something changed).
 */
export function getErrorLogSnapshot(): readonly ErrorLogEntry[] {
  return entries;
}

/** @internal Reset the store (entries, user and listeners) between tests. */
export function _resetErrorLogForTesting(): void {
  entries = EMPTY;
  currentUid = null;
  listeners.clear();
}
