import { useBalanceChangeToast } from './useBalanceChangeToast';

/**
 * Headless mount for {@link useBalanceChangeToast} (D9 / slice 7b-2).
 *
 * Rendered once inside the app shell as a sibling of `AppContent` (not inside
 * it) so the global before/after balance toast stays active regardless of
 * `AppContent`'s internal loading branch; it renders nothing.
 *
 * Why a component and not a bare `useBalanceChangeToast()` call in the shell:
 * `App.tsx` is a top-level container that cannot be unit-loaded, so a hook call
 * buried there is untestable. Extracting the mount into this tiny component
 * keeps the wiring independently unit-testable (its render is the only line)
 * while the hook's own behaviour is covered by `useBalanceChangeToast.test.tsx`.
 * This is the standard "headless effect component" pattern.
 */
export function BalanceChangeToastMount(): null {
  useBalanceChangeToast();
  return null;
}
