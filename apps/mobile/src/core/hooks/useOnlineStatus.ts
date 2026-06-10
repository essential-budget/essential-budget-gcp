import { useState, useEffect } from 'react';

/**
 * Hook to track the browser's online/offline status.
 *
 * Uses the Navigator.onLine API and listens for online/offline events.
 * Note: This detects network connectivity, not necessarily API reachability.
 *
 * @returns {boolean} True if the browser reports being online
 */
export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
