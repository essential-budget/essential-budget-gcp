import React, { useState } from 'react';
import {
  IonButton,
  IonContent,
  IonIcon,
  IonText,
  IonSpinner,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  useIonToast,
} from '@ionic/react';
import {
  businessOutline,
  checkmarkCircle,
  alertCircle,
  addOutline,
  trashOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { usePlaidAccounts } from '../hooks/usePlaidAccounts';
import { usePlaidLink } from '../hooks/usePlaidLink';
import { usePlaidReauth } from '../hooks/usePlaidReauth';
import type { PlaidItem } from '@my-eb-app/shared/schemas/plaid';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import './ConnectedBanksSettings.scss';

/**
 * Settings page section for managing connected bank accounts.
 * Lists all connected Plaid items with status badges and provides
 * controls for connecting new banks, reconnecting, and disconnecting.
 */
export function ConnectedBanksSettings() {
  const { items, loading, refresh } = usePlaidAccounts();
  const [presentToast] = useIonToast();
  const [deleteConfirm, setDeleteConfirm] = useState<{
    isOpen: boolean;
    itemId: string | null;
    institutionName: string | null;
  }>({ isOpen: false, itemId: null, institutionName: null });
  const [deleting, setDeleting] = useState(false);

  const { openLink, loading: connectLoading } = usePlaidLink({
    onSuccess: () => {
      refresh();
    },
  });

  const handleDelete = async () => {
    if (!deleteConfirm.itemId) return;

    setDeleting(true);
    try {
      const response = await fetchWithAuth(
        `/api/plaid/items/${deleteConfirm.itemId}`,
        { method: 'DELETE' }
      );

      if (!response.ok) {
        throw new Error('Failed to disconnect bank');
      }

      await presentToast({
        message: `${deleteConfirm.institutionName || 'Bank'} disconnected`,
        color: 'success',
        duration: 3000,
      });

      await refresh();
    } catch {
      await presentToast({
        message: 'Failed to disconnect bank',
        color: 'danger',
        duration: 4000,
      });
    } finally {
      setDeleting(false);
      setDeleteConfirm({ isOpen: false, itemId: null, institutionName: null });
    }
  };

  if (loading) {
    return (
      <div className="connected-banks-loading">
        <IonSpinner />
        <IonText>Loading connected banks...</IonText>
      </div>
    );
  }

  return (
    <div className="connected-banks-settings">
      <div className="settings-header">
        <h3>Connected Banks</h3>
        <IonButton size="small" onClick={openLink} disabled={connectLoading}>
          <IonIcon icon={addOutline} slot="start" />
          Connect Bank
        </IonButton>
      </div>

      {items.length === 0 ? (
        <div className="empty-state">
          <IonIcon icon={businessOutline} className="empty-icon" />
          <IonText>
            <h4>No banks connected</h4>
            <p>
              Connect your bank account to automatically import transactions and
              view real-time balances.
            </p>
          </IonText>
          <IonButton onClick={openLink} disabled={connectLoading}>
            <IonIcon icon={addOutline} slot="start" />
            Connect Your First Bank
          </IonButton>
        </div>
      ) : (
        <div className="banks-list">
          {items.map((item) => (
            <PlaidItemCard
              key={item.id}
              item={item}
              onDelete={() =>
                setDeleteConfirm({
                  isOpen: true,
                  itemId: item.id,
                  institutionName: item.institutionName,
                })
              }
              onRefresh={refresh}
              disabled={deleting}
            />
          ))}
        </div>
      )}

      <StandardModalLayout
        isOpen={deleteConfirm.isOpen}
        onClose={() => setDeleteConfirm({ isOpen: false, itemId: null, institutionName: null })}
        canDismiss={!deleting}
        title="Disconnect Bank"
        useReadableFonts
      >
        <IonContent>
          <div className="ion-padding">
            <IonText>
              <p style={{ marginBottom: '1rem' }}>
                Are you sure you want to disconnect <strong>{deleteConfirm.institutionName || 'this bank'}</strong>?
              </p>
              <p>
                This will not delete your account balances or transaction history in the app. You can reconnect anytime.
              </p>
            </IonText>

            <div className="modal-action-buttons">
              <IonButton
                fill="clear"
                color="danger"
                onClick={handleDelete}
                disabled={deleting}
              >
                {deleting ? (
                  <IonSpinner slot="start" name="crescent" />
                ) : (
                  <Icon slot="start" icon="Trash" color="var(--ion-color-danger)" />
                )}
                {deleting ? 'Disconnecting...' : 'Disconnect'}
              </IonButton>
            </div>
          </div>
        </IonContent>
      </StandardModalLayout>
    </div>
  );
}

// Subcomponent for individual bank item card
interface PlaidItemCardProps {
  item: PlaidItem;
  onDelete: () => void;
  onRefresh: () => void;
  disabled?: boolean;
}

function PlaidItemCard({ item, onDelete, onRefresh, disabled }: PlaidItemCardProps) {
  const isActive = item.status === 'active';
  const needsReauth = item.status === 'requires_update';

  const { startReauth, loading: reauthLoading } = usePlaidReauth({
    itemId: item.id,
    onSuccess: onRefresh,
  });

  const formatDate = (dateString: string): string => {
    return new Date(dateString).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  return (
    <IonCard className={`plaid-item-card ${item.status}`}>
      <IonCardHeader>
        <div className="card-header-content">
          <div className="institution-info">
            <IonIcon icon={businessOutline} className="institution-icon" />
            <div>
              <IonCardTitle>{item.institutionName || 'Bank'}</IonCardTitle>
              <IonText color="medium" className="connected-date">
                Connected {formatDate(item.createdAt)}
              </IonText>
            </div>
          </div>

          <div className={`status-badge ${item.status}`}>
            <IonIcon icon={isActive ? checkmarkCircle : alertCircle} />
            <span>
              {isActive ? 'Active' : needsReauth ? 'Needs Update' : 'Disabled'}
            </span>
          </div>
        </div>
      </IonCardHeader>

      <IonCardContent>
        {needsReauth && (
          <div className="reauth-prompt">
            <IonText color="warning">Your credentials need to be updated</IonText>
            <IonButton
              size="small"
              onClick={startReauth}
              disabled={reauthLoading || disabled}
            >
              {reauthLoading ? <IonSpinner name="crescent" /> : 'Reconnect'}
            </IonButton>
          </div>
        )}

        <div className="accounts-list">
          <IonText color="medium" className="accounts-header">
            Linked Accounts
          </IonText>
          {item.accounts.map((account) => (
            <div key={account.id} className="account-row">
              <span className="account-name">
                {account.name}
                {account.mask && ` ....${account.mask}`}
              </span>
              <span className="account-type">{account.subtype || account.type}</span>
            </div>
          ))}
        </div>

        <div className="card-actions">
          <IonButton
            fill="outline"
            size="small"
            color="danger"
            onClick={onDelete}
            disabled={disabled}
          >
            <IonIcon icon={trashOutline} slot="start" />
            Disconnect
          </IonButton>
        </div>
      </IonCardContent>
    </IonCard>
  );
}
