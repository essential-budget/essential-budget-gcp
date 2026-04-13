import React from 'react';
import { IonSpinner, IonText, IonCard, IonCardContent } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { getAccountColor, type ThemePalette } from '@my-eb-app/shared';

interface PlaidAccountDisplay {
  id: string;
  name: string;
  institutionName: string | null;
  budgetAccountIcon?: string;
  budgetAccountColorIndex: number;
}

interface PlaidAccountListProps {
  accounts: PlaidAccountDisplay[];
  loading: boolean;
  palette: ThemePalette;
  backgroundColor: string | undefined;
}

/** Displays linked Plaid accounts that will be used for transaction fetching. */
export const PlaidAccountList: React.FC<PlaidAccountListProps> = ({
  accounts,
  loading,
  palette,
  backgroundColor,
}) => {
  if (loading) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          padding: '1rem 0',
        }}
      >
        <IonSpinner name="crescent" />
        <IonText color="medium">Loading linked accounts...</IonText>
      </div>
    );
  }

  return (
    <IonCard style={{ margin: '0', boxShadow: 'none' }}>
      <IonCardContent style={{ padding: '12px 16px' }}>
        <IonText color="medium" style={{ fontSize: '0.85rem' }}>
          <p style={{ margin: '0 0 8px 0' }}>
            Transactions will be fetched from:
          </p>
        </IonText>
        {accounts.map((account) => (
          <div
            key={account.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '4px 0',
            }}
          >
            <Icon
              icon={account.budgetAccountIcon}
              size="1.1rem"
              color={
                backgroundColor
                  ? getAccountColor(account.budgetAccountColorIndex, {
                      palette,
                      backgroundColor,
                    })
                  : palette.pal[
                      account.budgetAccountColorIndex % palette.pal.length
                    ]
              }
            />
            <IonText>
              <span style={{ fontWeight: 500 }}>{account.name}</span>
              {account.institutionName && (
                <span
                  style={{
                    color: 'var(--ion-color-medium)',
                    fontSize: '0.85rem',
                  }}
                >{` · ${account.institutionName}`}</span>
              )}
            </IonText>
          </div>
        ))}
      </IonCardContent>
    </IonCard>
  );
};
