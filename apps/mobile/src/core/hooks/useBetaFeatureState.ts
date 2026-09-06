import { useState, useEffect } from 'react';
import { useApp } from '../features/app/contexts/AppContext';
import type { User } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Whether the current user has a beta feature, as three states rather than
 * a boolean (support modal A2, S2 / R12).
 *
 * `'unknown'` until `user$` has emitted a signed-in user: a route that
 * redirects on "not on" must not bounce every signed-in user during the
 * moment before hydration, and a plain boolean cannot tell that moment from
 * a user who lacks the flag. Sign-out (a `null` user) returns to `'unknown'`
 * so a stale `'on'` never survives an account switch.
 *
 * `useBetaFeature` is this hook's boolean view (`'on'` and nothing else).
 */
export type BetaFeatureState = 'unknown' | 'on' | 'off';

export function useBetaFeatureState(feature: string): BetaFeatureState {
  const { budgetTrackerService } = useApp();
  const [state, setState] = useState<BetaFeatureState>('unknown');

  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(
      (user: User | null) => {
        setState(resolveBetaFeatureState(user, feature));
      },
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService, feature]);

  return state;
}

function resolveBetaFeatureState(
  user: User | null,
  feature: string,
): BetaFeatureState {
  if (!user) return 'unknown';
  return user.beta?.includes(feature) ? 'on' : 'off';
}
