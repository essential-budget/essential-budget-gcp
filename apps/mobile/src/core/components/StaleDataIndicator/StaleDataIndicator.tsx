import { useEffect, useState } from 'react';
import { IonChip, IonIcon } from '@ionic/react';
import { cloudOfflineOutline } from 'ionicons/icons';
import { refetchRateLimiter } from '@/services/sse/RefetchRateLimiter';
import { dataSyncSSE } from '@/services/DataSyncSSEService';

import './StaleDataIndicator.scss';

/**
 * Shows a subtle indicator when data may be stale due to SSE connection issues.
 * Appears when refetch is rate-limited, disappears on successful SSE connection.
 */
export const StaleDataIndicator: React.FC = () => {
  const [isStale, setIsStale] = useState(false);

  useEffect(() => {
    // Show indicator when refetch is skipped due to rate limiting
    refetchRateLimiter.onRefetchSkipped(() => setIsStale(true));

    // Clear stale indicator after successful SSE connection
    const unsubscribe = dataSyncSSE.subscribe('system.connected', () => {
      setIsStale(false);
    });

    return () => unsubscribe();
  }, []);

  if (!isStale) return null;

  return (
    <IonChip className="stale-data-indicator" color="warning">
      <IonIcon icon={cloudOfflineOutline} />
      <span>Data may be outdated</span>
    </IonChip>
  );
};
