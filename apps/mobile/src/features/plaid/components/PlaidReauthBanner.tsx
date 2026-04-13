import React from 'react';
import { IonButton, IonIcon, IonText, IonSpinner } from '@ionic/react';
import { alertCircleOutline, closeOutline } from 'ionicons/icons';
import { usePlaidReauth } from '../hooks/usePlaidReauth';
import './PlaidReauthBanner.scss';

interface PlaidReauthBannerProps {
  itemId: string;
  institutionName: string | null;
  onDismiss?: () => void;
  onSuccess?: () => void;
}

/**
 * Warning banner displayed when a Plaid item requires re-authentication.
 * Shows institution name and provides a "Reconnect Now" button.
 */
export function PlaidReauthBanner({
  itemId,
  institutionName,
  onDismiss,
  onSuccess,
}: PlaidReauthBannerProps) {
  const { startReauth, loading } = usePlaidReauth({
    itemId,
    onSuccess,
  });

  return (
    <div className="plaid-reauth-banner">
      <div className="banner-content">
        <IonIcon icon={alertCircleOutline} className="banner-icon" />
        <div className="banner-text">
          <IonText>
            <strong>
              {institutionName || 'Your bank'} connection needs to be updated
            </strong>
          </IonText>
          <IonText color="medium">
            Please reconnect to continue syncing transactions
          </IonText>
        </div>
      </div>

      <div className="banner-actions">
        <IonButton size="small" onClick={startReauth} disabled={loading}>
          {loading ? <IonSpinner name="crescent" /> : 'Reconnect Now'}
        </IonButton>

        {onDismiss && (
          <button
            className="dismiss-btn"
            onClick={onDismiss}
            aria-label="Dismiss"
            type="button"
          >
            <IonIcon icon={closeOutline} />
          </button>
        )}
      </div>
    </div>
  );
}
