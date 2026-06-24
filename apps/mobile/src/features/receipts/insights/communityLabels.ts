/**
 * Shared geo-level labels for the community surfaces (Plan 2.5). Kept in one
 * place so the Shared Receipts panel and the product-detail Community Price
 * Check phrase the geo level identically. Generic by design: the state level
 * shows "your state" rather than the raw code, and finer levels show the real
 * city / "your area" so no internal value leaks into copy.
 */

import type {
  CommunityArea,
  CommunityGeoLevel,
} from '@my-eb-app/shared/schemas/budget-tracker';

export function levelLabel(
  level: CommunityGeoLevel,
  area: CommunityArea | null,
): string {
  switch (level) {
    case 'P':
      return 'your area';
    case 'C':
      return area?.city ?? 'your city';
    case 'S':
      return 'your state';
    default:
      return 'shoppers nationally';
  }
}

export function areaName(area: CommunityArea | null): string {
  return area?.city ?? area?.postal ?? 'your area';
}
