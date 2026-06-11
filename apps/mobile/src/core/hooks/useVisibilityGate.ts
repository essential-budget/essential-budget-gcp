import { useCallback, useRef } from 'react';
import { useIonViewWillEnter, useIonViewWillLeave } from '@ionic/react';

export type VisibilityGateMode = 'latest' | 'queue';

/**
 * Gate expensive subscription work while an Ionic tab page is hidden (R-H2).
 *
 * Ionic keeps every visited tab page mounted, and the budget pages hold
 * whole-collection store subscriptions, so one SSE event used to re-render
 * Planner AND History AND Charts simultaneously, including the hidden ones.
 *
 * Usage: wrap each subscription callback body:
 *
 *   store.accounts$.subscribe((a) => gate('accounts', () => setAccounts(a)));
 *
 * While the page is visible, the work runs immediately (behavior unchanged).
 * While hidden, work buffers and runs once on ionViewWillEnter:
 *
 * - 'latest' (default): only the newest buffered call per key runs. Correct
 *   for snapshot streams (whole-collection emissions) where the last value
 *   supersedes earlier ones.
 * - 'queue': every buffered call replays in arrival order. REQUIRED for
 *   delta streams (functional setState like prev => [...prev, added]);
 *   latest-wins would silently drop intermediate deltas.
 *
 * Deliberately NOT done here: unsubscribing on hide. Subscriptions stay
 * registered (no missed-event windows) and the DOM stays mounted
 * (observer-target rule); only the React work is deferred.
 */
export function useVisibilityGate(): (
  key: string,
  apply: () => void,
  mode?: VisibilityGateMode,
) => void {
  const visibleRef = useRef(true);
  const pendingRef = useRef(new Map<string, Array<() => void>>());

  useIonViewWillEnter(() => {
    visibleRef.current = true;
    const pending = pendingRef.current;
    if (pending.size === 0) return;
    pendingRef.current = new Map();
    for (const applies of pending.values()) {
      for (const apply of applies) {
        try {
          apply();
        } catch (error) {
          console.error('[useVisibilityGate] buffered work threw:', error);
        }
      }
    }
  });

  useIonViewWillLeave(() => {
    visibleRef.current = false;
  });

  return useCallback(
    (key: string, apply: () => void, mode: VisibilityGateMode = 'latest') => {
      if (visibleRef.current) {
        apply();
        return;
      }
      if (mode === 'queue') {
        const existing = pendingRef.current.get(key);
        if (existing) {
          existing.push(apply);
        } else {
          pendingRef.current.set(key, [apply]);
        }
      } else {
        pendingRef.current.set(key, [apply]);
      }
    },
    [],
  );
}
