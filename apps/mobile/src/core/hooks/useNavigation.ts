import { useCallback, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useIonRouter } from '@ionic/react';

/**
 * Navigation event types for centralized tracking
 */
export type NavigationEventType = 'push' | 'replace' | 'pop';

export interface NavigationEvent {
  type: NavigationEventType;
  from: string;
  to: string;
  timestamp: number;
}

/**
 * Global navigation event listeners
 * Components can subscribe to navigation events for analytics, debugging, etc.
 */
type NavigationListener = (event: NavigationEvent) => void;
const navigationListeners = new Set<NavigationListener>();

/**
 * Subscribe to navigation events globally
 */
export const subscribeToNavigation = (
  listener: NavigationListener,
): (() => void) => {
  navigationListeners.add(listener);
  return () => navigationListeners.delete(listener);
};

/**
 * Emit navigation event to all listeners
 */
const emitNavigationEvent = (event: NavigationEvent): void => {
  navigationListeners.forEach((listener) => {
    try {
      listener(event);
    } catch (error) {
      console.error('[Navigation] Listener error:', error);
    }
  });
};

/**
 * Normalize a path for comparison (handles trailing slashes)
 */
const normalizePath = (path: string): string => {
  // Remove trailing slash unless it's the root path
  if (path.length > 1 && path.endsWith('/')) {
    return path.slice(0, -1);
  }
  return path;
};

/**
 * Centralized navigation hook using Ionic's router for cross-platform compatibility.
 *
 * Uses useIonRouter which properly handles:
 * - Browser history (web)
 * - Android hardware back button
 * - iOS swipe-to-go-back gesture
 * - Page transition animations
 *
 * @example
 * ```tsx
 * const { navigate, replace, goBack, location } = useNavigation();
 *
 * // Navigate forward (adds to history - back button will return here)
 * navigate('/charts/account-balance');
 *
 * // Replace current entry (no history entry - use sparingly)
 * replace('/login'); // After logout, don't want back button to return
 *
 * // Go back
 * goBack();
 * ```
 */
export const useNavigation = () => {
  const ionRouter = useIonRouter();
  const location = useLocation();

  /**
   * Navigate to a route using push (default behavior).
   * This adds an entry to the history stack, so the back button returns here.
   */
  const navigate = useCallback(
    (to: string) => {
      const from =
        location.pathname + (location.search || '') + (location.hash || '');

      // Don't navigate if already on the same route (normalize to handle trailing slashes)
      if (normalizePath(to) === normalizePath(from)) {
        return;
      }

      emitNavigationEvent({
        type: 'push',
        from,
        to,
        timestamp: Date.now(),
      });

      // Use Ionic router: direction='forward' for animation, action='push' for history
      ionRouter.push(to, 'forward', 'push');
    },
    [ionRouter, location],
  );

  /**
   * Replace the current history entry.
   * Use only when you explicitly don't want back button to return to current page:
   * - Auth redirects (after login/logout)
   * - URL normalization (fixing a malformed URL)
   * - Tab/segment changes within the same conceptual page
   */
  const replace = useCallback(
    (to: string) => {
      const from =
        location.pathname + (location.search || '') + (location.hash || '');

      // Skip if already on the same route (normalize to handle trailing slashes)
      if (normalizePath(to) === normalizePath(from)) {
        return;
      }

      emitNavigationEvent({
        type: 'replace',
        from,
        to,
        timestamp: Date.now(),
      });

      // Use Ionic router: direction='none' for no animation, action='replace' for history
      ionRouter.push(to, 'none', 'replace');
    },
    [ionRouter, location],
  );

  /**
   * Go back in history
   */
  const goBack = useCallback(() => {
    const from =
      location.pathname + (location.search || '') + (location.hash || '');

    emitNavigationEvent({
      type: 'pop',
      from,
      to: '(back)',
      timestamp: Date.now(),
    });

    ionRouter.goBack();
  }, [ionRouter, location]);

  return {
    navigate,
    replace,
    goBack,
    canGoBack: ionRouter.canGoBack(),
    location,
    /** Ionic router for advanced use cases */
    ionRouter,
  };
};

/**
 * Hook to listen for navigation events within a component.
 * Automatically unsubscribes on unmount.
 */
export const useNavigationListener = (listener: NavigationListener): void => {
  useEffect(() => {
    return subscribeToNavigation(listener);
  }, [listener]);
};
