import React, { useState } from 'react';
import {
  IonButton,
  IonContent,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonText,
  IonSpinner,
} from '@ionic/react';
import { alertCircle, businessOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import { IconButton } from '@/core/components/IconButton/IconButton';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { usePlaidReauth } from '../hooks/usePlaidReauth';
import { formatPlaidAccountName } from '../utils/formatPlaidAccountName';
import type { PlaidItem } from '@my-eb-app/shared/schemas/plaid';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { useApiRequest, type ApiCallOptions } from '@/core/hooks/useApiRequest';
import './ConnectedBanksSettings.scss';

/**
 * Service-shaped wrapper around DELETE /api/plaid/items/:id so the
 * delete handler below can flow through `useApiRequest`. Bank
 * disconnect is not budget-scoped (Plaid items belong to the user,
 * not a budget), so callers pass `sseRequiresBudget: false`.
 */
async function deletePlaidItem(
  itemId: string,
  opts: ApiCallOptions,
): Promise<void> {
  const response = await fetchWithAuth(`/api/plaid/items/${itemId}`, {
    method: 'DELETE',
    correlationId: opts.correlationId,
  });
  if (!response.ok) {
    throw new Error('Failed to disconnect bank');
  }
}

interface ConnectedBanksSettingsProps {
  items: PlaidItem[];
  loading: boolean;
  refresh: () => void | Promise<void>;
  onConnect: () => void;
  connectLoading: boolean;
  /** Premium has lapsed: the connections are kept but cannot pull. */
  paused?: boolean;
}

/**
 * Settings page section for managing connected bank accounts.
 * Lists all connected Plaid items with status badges and provides
 * controls for reconnecting, and disconnecting. The "+" Connect-Bank
 * action lives in the parent card header (UserSettingsPage), which
 * also owns the data hooks and forwards items / refresh / onConnect.
 */
export function ConnectedBanksSettings({
  items,
  loading,
  refresh,
  onConnect,
  connectLoading,
  paused = false,
}: ConnectedBanksSettingsProps) {
  const [deleteConfirm, setDeleteConfirm] = useState<{
    isOpen: boolean;
    itemId: string | null;
    institutionName: string | null;
  }>({ isOpen: false, itemId: null, institutionName: null });
  const [deleting, setDeleting] = useState(false);
  const { request } = useApiRequest();

  const handleDelete = async () => {
    if (!deleteConfirm.itemId) return;
    const itemId = deleteConfirm.itemId;
    const institutionName = deleteConfirm.institutionName;

    setDeleting(true);
    await request((opts) => deletePlaidItem(itemId, opts), {
      context: 'disconnect bank',
      successMessage: `${institutionName || 'Bank'} disconnected`,
      awaitSSEConfirmation: true,
      sseRequiresBudget: false,
      onSuccess: () => {
        void refresh();
      },
      onSettled: () => {
        setDeleting(false);
        setDeleteConfirm({
          isOpen: false,
          itemId: null,
          institutionName: null,
        });
      },
    });
  };

  if (loading) {
    return (
      <div className="connected-banks-loading">
        <IonSpinner />
        <IonText>Loading linked accounts...</IonText>
      </div>
    );
  }

  return (
    <div className="connected-banks-settings">
      {paused && (
        <IonNote className="banks-paused-note">
          Your subscription has ended, so these banks are paused. Nothing has
          been deleted: renew Premium and they start pulling again, or
          disconnect any you no longer want.
        </IonNote>
      )}

      {items.length === 0 ? (
        <EmptyListMessage
          inline
          delay={0}
          listName="Banks"
          title="No banks connected"
          description="Connect a bank and its transactions can match against your budget."
          showToolbarTip={false}
          icon={businessOutline}
          action={{
            label: 'Connect your first bank',
            onClick: onConnect,
            disabled: connectLoading,
          }}
          testId="banks-empty"
        />
      ) : (
        <IonList lines="full" className="banks-list">
          {items.map((item) => (
            <PlaidItemRow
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
        </IonList>
      )}

      <StandardModalLayout
        isOpen={deleteConfirm.isOpen}
        onClose={() =>
          setDeleteConfirm({
            isOpen: false,
            itemId: null,
            institutionName: null,
          })
        }
        canDismiss={!deleting}
        title="Disconnect Bank"
        useReadableFonts
      >
        <IonContent>
          <div className="ion-padding">
            <IonText>
              <p style={{ marginBottom: '1rem' }}>
                Are you sure you want to disconnect{' '}
                <strong>{deleteConfirm.institutionName || 'this bank'}</strong>?
              </p>
              <p>
                This will not delete your account balances or transaction
                history in the app. You can reconnect anytime.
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
                  <Icon
                    slot="start"
                    icon="Trash"
                    color="var(--ion-color-danger)"
                  />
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

// Subcomponent for an individual bank row in the linked-accounts list
interface PlaidItemRowProps {
  item: PlaidItem;
  onDelete: () => void;
  onRefresh: () => void;
  disabled?: boolean;
}

function PlaidItemRow({
  item,
  onDelete,
  onRefresh,
  disabled,
}: PlaidItemRowProps) {
  // Both requires_update (bank wants the user to log in again) and disabled
  // (the user revoked permission at the bank) share the Reconnect entry
  // point. usePlaidReauth attempts Plaid's update-mode flow first; if Plaid
  // rejects update mode (the documented set of unrecoverable codes lives in
  // apps/backend/src/utils/plaid-update-mode-recovery.ts), the hook surfaces
  // an actionable disconnect-and-re-add toast instead of failing silently.
  const needsReauth =
    item.status === 'requires_update' || item.status === 'disabled';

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
    <IonItem className={`plaid-item-row ${item.status}`}>
      {item.institutionLogo ? (
        <img
          slot="start"
          src={`data:image/png;base64,${item.institutionLogo}`}
          alt=""
          aria-hidden="true"
          className="institution-logo"
        />
      ) : (
        <div
          slot="start"
          aria-hidden="true"
          className="institution-logo institution-logo--placeholder"
        />
      )}
      <IonLabel className="institution-info">
        <h2>{item.institutionName || 'Bank'}</h2>
        <p className="connected-date">Connected {formatDate(item.createdAt)}</p>
        {item.accounts.map((account) => (
          <p key={account.id} className="account-row">
            {formatPlaidAccountName(account.name, account.mask)}
          </p>
        ))}
        {needsReauth && (
          <div className="reauth-action reauth-action--narrow">
            <IonButton
              size="small"
              onClick={startReauth}
              disabled={reauthLoading || disabled}
            >
              {reauthLoading ? <IonSpinner name="crescent" /> : 'Reconnect'}
            </IonButton>
          </div>
        )}
      </IonLabel>

      <div slot="end" className="row-actions">
        {needsReauth && (
          <IonButton
            size="small"
            className="reauth-action reauth-action--wide"
            onClick={startReauth}
            disabled={reauthLoading || disabled}
          >
            {reauthLoading ? <IonSpinner name="crescent" /> : 'Reconnect'}
          </IonButton>
        )}
        {item.status === 'disabled' && (
          <div className="status-badge disabled">
            <IonIcon icon={alertCircle} />
            <span>Disabled</span>
          </div>
        )}
        <IconButton
          icon="Trash"
          onClick={onDelete}
          disabled={disabled}
          ariaLabel={`Disconnect ${item.institutionName || 'bank'}`}
          className="disconnect-button"
        />
      </div>
    </IonItem>
  );
}
