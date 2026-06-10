import React, { useMemo } from 'react';
import { IonButton, IonSpinner, IonText } from '@ionic/react';
import { RefreshCw, AlertCircle, Building2 } from 'lucide-react';
import {
  usePlaidSubscriptions,
  usePlaidAccounts,
} from '@/features/plaid/hooks';
import { NumberUtils, DateUtils } from '@my-eb-app/shared';
import type {
  RecurringStream,
  RecurringFrequency,
} from '@my-eb-app/shared/schemas/plaid';
import './SubscriptionsList.scss';

interface SubscriptionsListProps {
  currency: string;
  /** Header content rendered at top (for ChartLayout compatibility) */
  legendHeader?: React.ReactNode;
}

/**
 * Displays detected recurring charges (subscriptions/bills) from Plaid.
 * Groups subscriptions by frequency and shows card-based list.
 */
const SubscriptionsList: React.FC<SubscriptionsListProps> = ({
  currency,
  legendHeader,
}) => {
  const {
    subscriptions,
    loading,
    error,
    refreshing,
    lastUpdated,
    hasStaleData,
    refresh,
  } = usePlaidSubscriptions();

  const {
    items: plaidItems,
    hasConnectedAccounts,
    loading: loadingAccounts,
  } = usePlaidAccounts();

  // Build account name lookup from Plaid items
  const accountNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of plaidItems) {
      for (const account of item.accounts) {
        const label = item.institutionName
          ? `${item.institutionName} · ${account.name}`
          : account.name;
        map.set(account.id, label);
      }
    }
    return map;
  }, [plaidItems]);

  // Group subscriptions by frequency, then by account within each group
  const groupedSubscriptions = useMemo(() => {
    const groups = new Map<RecurringFrequency, RecurringStream[]>();

    // Define order: most frequent first
    const frequencyOrder: RecurringFrequency[] = [
      'WEEKLY',
      'BIWEEKLY',
      'SEMI_MONTHLY',
      'MONTHLY',
      'ANNUALLY',
      'UNKNOWN',
    ];

    for (const freq of frequencyOrder) {
      groups.set(freq, []);
    }

    for (const sub of subscriptions) {
      const list = groups.get(sub.frequency) ?? [];
      list.push(sub);
      groups.set(sub.frequency, list);
    }

    // Sort each group by account name, then predicted next date
    for (const [freq, list] of groups) {
      list.sort((a, b) => {
        const aAccount = accountNameMap.get(a.plaidAccountId) ?? '';
        const bAccount = accountNameMap.get(b.plaidAccountId) ?? '';
        if (aAccount !== bAccount) return aAccount.localeCompare(bAccount);
        if (!a.predictedNextDate && !b.predictedNextDate) return 0;
        if (!a.predictedNextDate) return 1;
        if (!b.predictedNextDate) return -1;
        return a.predictedNextDate.localeCompare(b.predictedNextDate);
      });
      groups.set(freq, list);
    }

    // Filter out empty groups
    return frequencyOrder
      .filter((freq) => (groups.get(freq)?.length ?? 0) > 0)
      .map((freq) => ({
        frequency: freq,
        subscriptions: groups.get(freq) ?? [],
      }));
  }, [subscriptions, accountNameMap]);

  // Calculate monthly equivalent for each subscription
  const getMonthlyEquivalent = (sub: RecurringStream): number => {
    const amount = Math.abs(sub.averageAmount);
    switch (sub.frequency) {
      case 'WEEKLY':
        return amount * 4.33; // ~52 weeks / 12 months
      case 'BIWEEKLY':
        return amount * 2.17; // ~26 pays / 12 months
      case 'SEMI_MONTHLY':
        return amount * 2;
      case 'MONTHLY':
        return amount;
      case 'ANNUALLY':
        return amount / 12;
      default:
        return amount;
    }
  };

  // Calculate totals
  const { totalMonthly, totalAnnual } = useMemo(() => {
    let monthly = 0;
    for (const sub of subscriptions) {
      monthly += getMonthlyEquivalent(sub);
    }
    return {
      totalMonthly: monthly,
      totalAnnual: monthly * 12,
    };
  }, [subscriptions]);

  // Format frequency for display
  const formatFrequency = (freq: RecurringFrequency): string => {
    switch (freq) {
      case 'WEEKLY':
        return 'Weekly';
      case 'BIWEEKLY':
        return 'Every 2 Weeks';
      case 'SEMI_MONTHLY':
        return 'Twice a Month';
      case 'MONTHLY':
        return 'Monthly';
      case 'ANNUALLY':
        return 'Yearly';
      default:
        return 'Other';
    }
  };

  // Format frequency suffix for amount display
  const formatFrequencySuffix = (freq: RecurringFrequency): string => {
    switch (freq) {
      case 'WEEKLY':
        return '/wk';
      case 'BIWEEKLY':
        return '/2wk';
      case 'SEMI_MONTHLY':
        return '/2mo';
      case 'MONTHLY':
        return '/mo';
      case 'ANNUALLY':
        return '/yr';
      default:
        return '';
    }
  };

  // Format date for display
  const formatNextDate = (dateStr: string | null): string => {
    if (!dateStr) return '';
    const date = DateUtils.toDateAtNoon(dateStr);
    const now = DateUtils.toDateAtNoon(new Date());

    const diffDays = Math.round(
      (date.getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
    );

    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Tomorrow';
    if (diffDays > 0 && diffDays <= 7) return `In ${diffDays} days`;

    // Format as short date
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  // Format last updated
  const formatLastUpdated = (date: Date | null): string => {
    if (!date) return 'Never';
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffDays = Math.floor(diffHours / 24);

    if (diffHours < 1) return 'Just now';
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays === 1) return 'Yesterday';
    return `${diffDays} days ago`;
  };

  // Loading state
  if (loading || loadingAccounts) {
    return (
      <div className="subscriptions-list">
        {legendHeader && (
          <div className="subscriptions-header">{legendHeader}</div>
        )}
        <div className="subscriptions-loading">
          <IonSpinner name="lines-sharp-small" />
          <p>Loading subscriptions...</p>
        </div>
      </div>
    );
  }

  // No connected accounts
  if (!hasConnectedAccounts) {
    return (
      <div className="subscriptions-list">
        {legendHeader && (
          <div className="subscriptions-header">{legendHeader}</div>
        )}
        <div className="subscriptions-empty">
          <Building2 size={48} strokeWidth={1} />
          <IonText>
            <h3>No Bank Accounts Connected</h3>
            <p>Connect a bank account to detect recurring charges</p>
          </IonText>
        </div>
      </div>
    );
  }

  // Error state
  if (error) {
    return (
      <div className="subscriptions-list">
        {legendHeader && (
          <div className="subscriptions-header">{legendHeader}</div>
        )}
        <div className="subscriptions-error">
          <AlertCircle size={32} />
          <IonText>
            <p>{error.message}</p>
          </IonText>
          <IonButton onClick={refresh} size="small">
            Try Again
          </IonButton>
        </div>
      </div>
    );
  }

  // No subscriptions detected
  if (subscriptions.length === 0) {
    return (
      <div className="subscriptions-list">
        {legendHeader && (
          <div className="subscriptions-header">{legendHeader}</div>
        )}
        <div className="subscriptions-empty">
          <RefreshCw size={48} strokeWidth={1} />
          <IonText>
            <h3>No Subscriptions Detected</h3>
            <p>
              Plaid analyzes your transaction history to detect recurring
              charges. This may take a few days after connecting your accounts.
            </p>
          </IonText>
          <IonButton onClick={refresh} disabled={refreshing} size="small">
            {refreshing ? <IonSpinner name="lines-sharp-small" /> : 'Check Now'}
          </IonButton>
        </div>
      </div>
    );
  }

  return (
    <div className="subscriptions-list">
      {legendHeader && (
        <div className="subscriptions-header">{legendHeader}</div>
      )}

      {/* Summary bar */}
      <div className="subscriptions-summary">
        <div className="summary-totals">
          <div className="summary-item">
            <span className="label">Monthly</span>
            <span className="value">
              {NumberUtils.formatCurrency(Math.round(totalMonthly), currency)}
            </span>
          </div>
          <div className="summary-item">
            <span className="label">Yearly</span>
            <span className="value">
              {NumberUtils.formatCurrency(Math.round(totalAnnual), currency)}
            </span>
          </div>
        </div>
        <div className="summary-meta">
          {hasStaleData && (
            <span className="stale-badge">Data may be outdated</span>
          )}
          <span className="last-updated">
            Updated {formatLastUpdated(lastUpdated)}
          </span>
          <IonButton
            fill="clear"
            size="small"
            onClick={refresh}
            disabled={refreshing}
            className="refresh-button"
          >
            {refreshing ? (
              <IonSpinner name="lines-sharp-small" />
            ) : (
              <RefreshCw size={16} />
            )}
          </IonButton>
        </div>
      </div>

      {/* Grouped subscriptions */}
      <div className="subscriptions-groups">
        {groupedSubscriptions.map(({ frequency, subscriptions: subs }) => (
          <div key={frequency} className="frequency-group">
            <div className="group-header">
              <span className="frequency-label">
                {formatFrequency(frequency)}
              </span>
              <span className="subscription-count">
                {subs.length} subscription{subs.length !== 1 ? 's' : ''}
              </span>
            </div>
            <div className="subscription-cards">
              {subs.map((sub, idx) => {
                // Show account label when account changes (grouped by account within frequency)
                const prevAccountId =
                  idx > 0 ? subs[idx - 1].plaidAccountId : null;
                const showAccountLabel = sub.plaidAccountId !== prevAccountId;
                const accountLabel = accountNameMap.get(sub.plaidAccountId);

                return (
                  <React.Fragment key={sub.id}>
                    {showAccountLabel &&
                      accountLabel &&
                      accountNameMap.size > 1 && (
                        <div className="account-group-label">
                          {accountLabel}
                        </div>
                      )}
                    <div className="subscription-card">
                      <div className="card-main">
                        <div className="merchant-info">
                          <span className="merchant-name">
                            {sub.merchantName || sub.description}
                          </span>
                          {sub.categoryPrimary && (
                            <span className="category-badge">
                              {sub.categoryPrimary.replace(/_/g, ' ')}
                            </span>
                          )}
                        </div>
                        <div className="amount-info">
                          <span className="amount">
                            {NumberUtils.formatCurrency(
                              Math.abs(sub.lastAmount),
                              currency,
                            )}
                          </span>
                          <span className="frequency-suffix">
                            {formatFrequencySuffix(sub.frequency)}
                          </span>
                        </div>
                      </div>
                      {sub.predictedNextDate && (
                        <div className="card-meta">
                          <span className="next-date">
                            Next: {formatNextDate(sub.predictedNextDate)}
                          </span>
                        </div>
                      )}
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default SubscriptionsList;
