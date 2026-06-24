/**
 * Shared sharing-gate resolution for the community charts (Plan 2.5). Every
 * community chart shows the same account-level gate before any pooled data: not
 * sharing, no recent legit receipt, no area set, or the area still building. The
 * resolution is geo-INDEPENDENT (it keys off `availableLevels`, which the
 * backend computes across all levels), so switching the geo selector never flips
 * a chart back to a recruiting state.
 */

import {
  hasReceiptShareArea,
  type CommunityDashboard,
  type ReceiptShareSettings,
} from '@my-eb-app/shared/schemas/budget-tracker';

export type CommunityGateState =
  | 'loading'
  | 'optin' // not sharing
  | 'relock' // sharing but no legit receipt in 30 days
  | 'setarea' // sharing + recent, but no area set
  | 'buildarea' // eligible, but no published data for the user's products yet
  | 'eligible'; // show the chart

export function resolveCommunityGate(opts: {
  sharingLoading: boolean;
  settings: ReceiptShareSettings | null;
  communityLoading: boolean;
  dashboard: CommunityDashboard | null;
}): CommunityGateState {
  const { sharingLoading, settings, communityLoading, dashboard } = opts;
  if (sharingLoading || !settings) return 'loading';
  if (!settings.enabled) return 'optin';
  if (communityLoading || !dashboard) return 'loading';
  if (!dashboard.access.hasRecentReceipt) return 'relock';
  if (!hasReceiptShareArea(settings.area)) return 'setarea';
  // No published cell exists for any of the viewer's products at any level: the
  // pool for these products is still building, so recruit rather than draw.
  if (dashboard.availableLevels.length === 0) return 'buildarea';
  return 'eligible';
}
