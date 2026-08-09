/**
 * useLinkedFlowNames - schedule id -> flow name, for naming what a receipt is
 * linked TO.
 *
 * A receipt's attachment is the `(schId, pos)` pair; the payload carries no
 * flow name, so a surface that wants to say "Linked to Groceries" has to
 * resolve it. The budget's flows are already hydrated app-wide in
 * `EntityStateStore` (the same source the product-mapping pickers read), so
 * this adds NO request: it subscribes to that store and flattens each flow's
 * schedules into one lookup.
 *
 * Resolved receipts keep their `schId` (it is retained for undo), so the same
 * lookup names them too.
 *
 * A miss is normal and must stay quiet: flows may not have hydrated yet, and a
 * receipt can outlive the flow it was linked to. Callers fall back to the bare
 * "Linked" wording.
 */

import { useEffect, useMemo, useState } from 'react';
import type { Flow } from '@my-eb-app/shared/types/budget-tracker';
import { EntityStateStore } from '@/services/api/EntityStateStore';

export function useLinkedFlowNames(): Map<string, string> {
  const [flows, setFlows] = useState<Flow[]>(
    () => EntityStateStore.getInstance().currentFlows ?? [],
  );

  useEffect(() => {
    const sub = EntityStateStore.getInstance().flows$.subscribe((next) =>
      setFlows(next ?? []),
    );
    return () => sub.unsubscribe();
  }, []);

  return useMemo(() => {
    const bySchedule = new Map<string, string>();
    for (const flow of flows) {
      for (const schedule of flow.sch ?? []) {
        if (schedule.id) bySchedule.set(schedule.id, flow.nm);
      }
    }
    return bySchedule;
  }, [flows]);
}
