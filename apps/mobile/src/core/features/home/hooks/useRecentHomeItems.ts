import { useState, useEffect } from 'react';
import type { RecentHomeItem } from '@my-eb-app/shared/schemas/budget-tracker';
import { homeApiService, type RecentKind } from '../services/HomeApiService';
import { RECENT_LIMIT } from '../utils/recentItems';

/**
 * Fetches one home "Recent" card's items - already aggregated server-side across
 * every budget the user can access, in a SINGLE request. Each card calls this
 * independently (no shared parent fetch), so cards can be shown/hidden freely.
 *
 * Returns `null` while loading (matching HomeCard's null = spinner contract) and
 * `[]` on error, so a failed card degrades to "empty" rather than breaking the
 * page.
 */
export function useRecentHomeItems(kind: RecentKind): RecentHomeItem[] | null {
  const [items, setItems] = useState<RecentHomeItem[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setItems(null);
    homeApiService
      .getRecent(kind, RECENT_LIMIT)
      .then((result) => {
        if (!cancelled) setItems(result);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [kind]);

  return items;
}
