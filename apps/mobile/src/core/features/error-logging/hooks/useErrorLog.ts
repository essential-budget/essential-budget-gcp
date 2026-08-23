import { useSyncExternalStore } from 'react';
import {
  subscribeErrorLog,
  getErrorLogSnapshot,
  type ErrorLogEntry,
} from '../store/errorLog.store';

/**
 * React handle on the in-app error log: the newest-first entries the current
 * user has seen this session (`ERROR_LOG_MAX` at most).
 *
 * `useSyncExternalStore` over the module store, with the store's stable
 * `subscribe` / `getSnapshot` identities, so components re-render on every
 * recorded error, mark-as-reported and user change, and never on anything
 * else. Design: docs/core-platform/features/error-log/client-log.md.
 */
export function useErrorLog(): readonly ErrorLogEntry[] {
  return useSyncExternalStore(subscribeErrorLog, getErrorLogSnapshot);
}
