import React from 'react';
import { Icon } from '@/core/components/Icon';
import { alertCircleOutline } from 'ionicons/icons';

/**
 * Warning banner shown in subscription management when user has Plaid-connected bank accounts.
 * Warns that cancelling will disconnect all linked bank accounts.
 */
export const PlaidCancellationWarning: React.FC = () => (
  <div
    style={{
      display: 'flex',
      alignItems: 'flex-start',
      gap: '8px',
      padding: '10px 12px',
      background: 'var(--ion-color-warning-tint)',
      borderRadius: '8px',
      fontSize: '0.85rem',
      lineHeight: '1.4',
      color: 'var(--ion-color-warning-shade)',
    }}
  >
    <Icon
      ionIcon={alertCircleOutline}
      size="1.1rem"
      color="var(--ion-color-warning-shade)"
    />
    <span>
      Cancelling your subscription will disconnect all linked bank accounts. To
      reconnect, you would need to create a new budget from Plaid after
      resubscribing.
    </span>
  </div>
);
