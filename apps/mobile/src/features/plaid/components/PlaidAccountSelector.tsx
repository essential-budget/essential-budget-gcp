import React, { useCallback } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonCheckbox,
  IonIcon,
  IonText,
} from '@ionic/react';
import {
  businessOutline,
  walletOutline,
  cardOutline,
  addOutline,
} from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
import type { PlaidAccount } from '@my-eb-app/shared/schemas/plaid';
import {
  PLAID_ACCOUNT_LIMIT_MESSAGE,
  PLAID_MAX_CONNECTED_ACCOUNTS,
} from '@my-eb-app/shared';
import './PlaidAccountSelector.scss';

interface PlaidAccountSelectorProps {
  accounts: (PlaidAccount & { institutionName?: string | null })[];
  selectedIds: string[];
  onSelectionChange: (selectedIds: string[]) => void;
  maxSelections?: number;
  disabled?: boolean;
  /** Callback to connect another bank — renders a + icon next to the header */
  onAddBank?: () => void;
  addBankLoading?: boolean;
  /** Hide/disable Connect another bank when the user is at the account cap. */
  disableAddBank?: boolean;
}

/**
 * Account selector for choosing which Plaid accounts to sync.
 * Maximum is the product connection cap unless the caller passes more
 * (grandfathered connections already over the cap).
 */
export function PlaidAccountSelector({
  accounts,
  selectedIds,
  onSelectionChange,
  maxSelections = PLAID_MAX_CONNECTED_ACCOUNTS,
  disabled = false,
  onAddBank,
  addBankLoading = false,
  disableAddBank = false,
}: PlaidAccountSelectorProps) {
  const handleToggle = useCallback(
    (accountId: string) => {
      const isSelected = selectedIds.includes(accountId);

      if (isSelected) {
        onSelectionChange(selectedIds.filter((id) => id !== accountId));
      } else {
        if (selectedIds.length < maxSelections) {
          onSelectionChange([...selectedIds, accountId]);
        }
      }
    },
    [selectedIds, onSelectionChange, maxSelections],
  );

  const getAccountIcon = (type: string) => {
    switch (type.toLowerCase()) {
      case 'depository':
        return walletOutline;
      case 'credit':
        return cardOutline;
      default:
        return businessOutline;
    }
  };

  const formatAccountType = (type: string, subtype: string | null) => {
    if (subtype) {
      return `${subtype.charAt(0).toUpperCase()}${subtype.slice(1)}`;
    }
    return type.charAt(0).toUpperCase() + type.slice(1);
  };

  return (
    <div className="plaid-account-selector">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <IonText color="medium" className="selector-hint">
          <p>
            Select up to {maxSelections} accounts to sync ({selectedIds.length}/
            {maxSelections})
          </p>
        </IonText>
        {onAddBank && (
          <IconButton
            ionIcon={addOutline}
            ariaLabel={
              disableAddBank
                ? PLAID_ACCOUNT_LIMIT_MESSAGE
                : 'Connect another bank'
            }
            title={disableAddBank ? PLAID_ACCOUNT_LIMIT_MESSAGE : undefined}
            onClick={onAddBank}
            disabled={addBankLoading || disableAddBank}
            style={{ color: 'var(--ion-color-primary)', marginRight: '1rem' }}
          />
        )}
      </div>

      <IonList>
        {accounts.map((account) => {
          const isSelected = selectedIds.includes(account.id);
          const isDisabled =
            disabled || (!isSelected && selectedIds.length >= maxSelections);

          return (
            <IonItem
              key={account.id}
              button
              onClick={() => !isDisabled && handleToggle(account.id)}
              className={`account-item ${isDisabled ? 'disabled' : ''}`}
              disabled={isDisabled}
            >
              <IonIcon
                icon={getAccountIcon(account.type)}
                slot="start"
                className="account-icon"
              />

              <IonLabel>
                <h2>{account.name}</h2>
                <p>
                  {account.institutionName && `${account.institutionName} · `}
                  {formatAccountType(account.type, account.subtype)}
                  {account.mask && ` ••••${account.mask}`}
                </p>
              </IonLabel>

              <IonCheckbox
                slot="end"
                checked={isSelected}
                disabled={isDisabled}
                onIonChange={(e) => {
                  e.stopPropagation();
                  if (!isDisabled) handleToggle(account.id);
                }}
              />
            </IonItem>
          );
        })}
      </IonList>

      {accounts.length === 0 && (
        <IonText color="medium" className="no-accounts">
          <p>No accounts available</p>
        </IonText>
      )}
    </div>
  );
}
