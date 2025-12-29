/**
 * RevokeConfirmationModal - Confirm revoke permissions on a theme/icon set
 *
 * Explains that:
 * - Revoke makes the resource read-only for the creator
 * - Shared users can still view it
 * - This action cannot be undone
 */

import React, { useState } from 'react';
import {
  IonButton,
  IonList,
  IonItem,
  IonLabel,
  IonNote,
  IonContent,
  IonSpinner,
} from '@ionic/react';
import { alertCircleOutline, globeOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { UsageData } from '@/core/components/UsageWarningModal';

interface RevokeConfirmationModalProps {
  isOpen: boolean;
  onDismiss: () => void;
  resourceType: 'theme' | 'icon set';
  resourceName: string;
  usage?: UsageData;
  onRevoke: () => Promise<void>;
}

export const RevokeConfirmationModal: React.FC<
  RevokeConfirmationModalProps
> = ({ isOpen, onDismiss, resourceType, resourceName, usage, onRevoke }) => {
  const [isRevoking, setIsRevoking] = useState(false);

  const handleRevoke = async () => {
    setIsRevoking(true);
    try {
      await onRevoke();
      onDismiss();
    } finally {
      setIsRevoking(false);
    }
  };

  const capitalizedType =
    resourceType.charAt(0).toUpperCase() + resourceType.slice(1);

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onDismiss}
      title={`Revoke ${capitalizedType}`}
      hideSave
    >
      <IonContent>
        <div style={{ padding: '16px' }}>
          {/* Warning Header */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              marginBottom: '16px',
            }}
          >
            <Icon
              ionIcon={alertCircleOutline}
              style={{ fontSize: '32px', color: 'var(--ion-color-warning)' }}
            />
            <div>
              <h3 style={{ margin: 0, color: 'var(--ion-color-warning)' }}>
                This Cannot Be Undone
              </h3>
              <p
                style={{ margin: '4px 0 0 0', color: 'var(--ion-text-color)' }}
              >
                Revoking <strong>{resourceName}</strong> is permanent.
              </p>
            </div>
          </div>

          {/* What happens */}
          <h4 style={{ marginBottom: '12px' }}>
            What happens when you revoke:
          </h4>
          <IonList>
            <IonItem lines="none">
              <Icon
                src="/assets/icons/user-lock.svg"
                slot="start"
                color="var(--ion-color-medium)"
              />
              <IonLabel className="ion-text-wrap">
                <p>
                  <strong>You lose edit access</strong> - You will no longer be
                  able to edit or delete this {resourceType}.
                </p>
              </IonLabel>
            </IonItem>
            <IonItem lines="none">
              <Icon
                src="/assets/icons/share-2.svg"
                slot="start"
                color="var(--ion-color-medium)"
              />
              <IonLabel className="ion-text-wrap">
                <p>
                  <strong>Shared access continues</strong> - Users who have
                  access to budgets using this {resourceType} can still see it.
                </p>
              </IonLabel>
            </IonItem>
            <IonItem lines="none">
              <Icon ionIcon={globeOutline} slot="start" color="var(--ion-color-medium)" />
              <IonLabel className="ion-text-wrap">
                <p>
                  <strong>You can still publish</strong> - You can change the
                  visibility of this {resourceType} even after revoking.
                </p>
              </IonLabel>
            </IonItem>
          </IonList>

          {/* Current usage */}
          {usage && usage.totalBudgets > 0 && (
            <div style={{ marginTop: '16px' }}>
              <IonNote>
                This {resourceType} is currently used by {usage.totalBudgets}{' '}
                budget
                {usage.totalBudgets !== 1 ? 's' : ''}. They will continue to use
                it after you revoke.
              </IonNote>
            </div>
          )}

          {/* Actions */}
          <div className="modal-action-buttons" style={{ marginTop: '24px' }}>
            <IonButton onClick={handleRevoke} disabled={isRevoking}>
              {isRevoking ? (
                <IonSpinner name="crescent" style={{ marginRight: '8px' }} />
              ) : (
                <Icon src="/assets/icons/user-lock.svg" slot="start" />
              )}
              Revoke {capitalizedType}
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default RevokeConfirmationModal;
