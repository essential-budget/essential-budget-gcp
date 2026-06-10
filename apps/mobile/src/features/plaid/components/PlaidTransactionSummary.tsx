import React from 'react';
import {
  IonCard,
  IonCardContent,
  IonIcon,
  IonText,
  IonList,
  IonItem,
  IonLabel,
} from '@ionic/react';
import {
  checkmarkCircleOutline,
  alertCircleOutline,
  syncOutline,
} from 'ionicons/icons';
import type { TransactionSyncResponse } from '@my-eb-app/shared/schemas/plaid';
import './PlaidTransactionSummary.scss';

interface PlaidTransactionSummaryProps {
  response: TransactionSyncResponse;
}

/**
 * Displays a summary of fetched Plaid transactions.
 */
export function PlaidTransactionSummary({
  response,
}: PlaidTransactionSummaryProps) {
  const { accounts, summary } = response;

  const hasNewTransactions = summary.newCount > 0;

  return (
    <div className="plaid-transaction-summary">
      <IonCard
        className={`summary-card ${hasNewTransactions ? 'has-new' : ''}`}
      >
        <IonCardContent>
          <div className="summary-header">
            <IonIcon
              icon={
                hasNewTransactions ? checkmarkCircleOutline : alertCircleOutline
              }
              className={`summary-icon ${hasNewTransactions ? 'success' : 'neutral'}`}
            />
            <div className="summary-text">
              <h2>
                {hasNewTransactions
                  ? `${summary.newCount} new transaction${summary.newCount === 1 ? '' : 's'} found`
                  : 'No new transactions'}
              </h2>
              {summary.duplicateCount > 0 && (
                <p>{summary.duplicateCount} already matched</p>
              )}
            </div>
          </div>
        </IonCardContent>
      </IonCard>

      {accounts.length > 0 && (
        <div className="account-breakdown">
          <IonText color="medium" className="breakdown-title">
            <p>By Account</p>
          </IonText>

          <IonList>
            {accounts.map((account) => (
              <IonItem key={account.accountId} lines="none">
                <IonIcon icon={syncOutline} slot="start" />
                <IonLabel>
                  <h3>{account.accountName}</h3>
                  <p>
                    {account.newTransactions} new
                    {account.alreadyMatched > 0 &&
                      ` / ${account.alreadyMatched} matched`}
                  </p>
                </IonLabel>
              </IonItem>
            ))}
          </IonList>
        </div>
      )}
    </div>
  );
}
