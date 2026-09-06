import { useBetaFeatureState } from './useBetaFeatureState';

/**
 * Hook to check if the current user has access to a beta feature.
 * Beta features are stored in the user's `beta` array in the database.
 *
 * The boolean view of `useBetaFeatureState`: `true` only once the user has
 * hydrated with the flag; `false` both before hydration and without the
 * flag. A surface that must tell those two apart (a route that redirects)
 * reads the tri-state hook directly.
 *
 * @param feature - The feature identifier (e.g., 'new-charts')
 * @returns true if the user has the beta feature enabled
 */
export function useBetaFeature(feature: string): boolean {
  return useBetaFeatureState(feature) === 'on';
}
