/**
 * Navigation requests from outside the router tree.
 *
 * Some code runs above IonReactRouter in the component tree (for example
 * NotificationContext, which presents arrival toasts) and therefore cannot
 * call useNavigation directly. Such code emits a navigation REQUEST here;
 * the NavigationBridge component, mounted inside the router, subscribes
 * and performs the actual navigation through useNavigation, so navigation
 * event tracking still fires.
 *
 * Distinct from the navigation EVENT listeners in useNavigation.ts, which
 * observe navigations after they happen.
 */

type NavigationRequestHandler = (path: string) => void;

const handlers = new Set<NavigationRequestHandler>();

/** Ask the app to navigate. No-op when no bridge is mounted. */
export function requestNavigation(path: string): void {
  for (const handler of handlers) {
    handler(path);
  }
}

/** Used by NavigationBridge. Returns an unsubscribe function. */
export function subscribeToNavigationRequests(
  handler: NavigationRequestHandler,
): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}
