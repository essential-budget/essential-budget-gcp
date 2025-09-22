import React from 'react';
import {
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonButton,
  IonIcon,
  IonItem,
  IonLabel,
  IonBadge,
  IonSpinner,
  IonText,
  IonList,
  IonSkeletonText,
  IonAlert,
} from '@ionic/react';
import {
  checkmarkCircle,
  closeCircle,
  warning,
  refresh,
  card,
  mail,
  informationCircle,
} from 'ionicons/icons';
import { useSubscription } from '@/core/features/user-account/hooks/useSubscription';
import {
  SubscriptionStatus,
  GOOGLE_PLAY_POLICY_TEXT,
} from '../../services/SubscriptionService/types';
import { format } from 'date-fns';
import './SubscriptionManagement.scss';
import { SubscriptionService } from '../../services/SubscriptionService/SubscriptionService';

interface SubscriptionManagementProps {
  compact?: boolean;
}

export const SubscriptionManagement: React.FC<SubscriptionManagementProps> = ({
  compact = false,
}) => {
  const {
    subscriptionInfo,
    products,
    isLoading,
    isPurchasing,
    isRestoring,
    hasActiveSubscription,
    canAccessPremiumFeatures,
    purchaseSubscription,
    restorePurchases,
    refreshSubscriptionStatus,
    openSubscriptionManagement,
    contactSupport,
    error,
  } = useSubscription();

  const [showPolicyAlert, setShowPolicyAlert] = React.useState(false);
  const [showCancellationInfo, setShowCancellationInfo] = React.useState(false);

  if (!SubscriptionService.shouldShowSubscriptionManagement()) {
    return (
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>
            <div className="section-header">
              <IonIcon icon={card} />
              <span>Subscription</span>
            </div>
          </IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <IonText>
            <p>
              You're using the web version of Essential Budget with free access
              to all features!
            </p>
            <p>
              Mobile apps include subscription billing to support ongoing
              development.
            </p>
          </IonText>
        </IonCardContent>
      </IonCard>
    );
  }

  const getStatusIcon = () => {
    if (isLoading) return <IonSpinner name="dots" />;

    switch (subscriptionInfo?.status) {
      case SubscriptionStatus.Active:
        return <IonIcon icon={checkmarkCircle} color="success" />;
      case SubscriptionStatus.Expired:
        return <IonIcon icon={closeCircle} color="danger" />;
      case SubscriptionStatus.Cancelled:
        return <IonIcon icon={warning} color="warning" />;
      default:
        return <IonIcon icon={informationCircle} color="medium" />;
    }
  };

  const getStatusColor = () => {
    switch (subscriptionInfo?.status) {
      case SubscriptionStatus.Active:
        return 'success';
      case SubscriptionStatus.Expired:
        return 'danger';
      case SubscriptionStatus.Cancelled:
        return 'warning';
      case SubscriptionStatus.PendingVerification:
        return 'tertiary';
      default:
        return 'medium';
    }
  };

  const getStatusText = () => {
    switch (subscriptionInfo?.status) {
      case SubscriptionStatus.Active:
        return 'Active';
      case SubscriptionStatus.Expired:
        return 'Expired';
      case SubscriptionStatus.Cancelled:
        return 'Cancelled';
      case SubscriptionStatus.PendingVerification:
        return 'Pending Verification';
      default:
        return 'No Subscription';
    }
  };

  const formatDate = (timestamp: any) => {
    if (!timestamp) return 'N/A';
    const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return format(date, 'MMM dd, yyyy');
  };

  const handlePurchase = async (productId: string) => {
    await purchaseSubscription(productId);
  };

  if (isLoading) {
    return (
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>
            <IonSkeletonText animated style={{ width: '60%' }} />
          </IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <IonSkeletonText animated style={{ width: '80%' }} />
          <IonSkeletonText animated style={{ width: '60%' }} />
        </IonCardContent>
      </IonCard>
    );
  }

  if (compact) {
    return (
      <IonItem>
        <IonLabel>
          <h3>Subscription Status</h3>
          <p>{getStatusText()}</p>
        </IonLabel>
        <IonBadge color={getStatusColor()} slot="end">
          {getStatusText()}
        </IonBadge>
      </IonItem>
    );
  }

  return (
    <div className="subscription-management">
      {/* Status Card */}
      <IonCard className="status-card">
        <IonCardHeader>
          <IonCardTitle>
            <div className="section-header">
              {getStatusIcon()}
              <span>Subscription Status</span>
            </div>
          </IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <IonList>
            <IonItem>
              <IonLabel>
                <h3>Status</h3>
                <p>{getStatusText()}</p>
              </IonLabel>
              <IonBadge color={getStatusColor()} slot="end">
                {getStatusText()}
              </IonBadge>
            </IonItem>

            {subscriptionInfo?.expiryDate && (
              <IonItem>
                <IonLabel>
                  <h3>Expires</h3>
                  <p>{formatDate(subscriptionInfo.expiryDate)}</p>
                </IonLabel>
              </IonItem>
            )}

            {subscriptionInfo?.startDate && (
              <IonItem>
                <IonLabel>
                  <h3>Started</h3>
                  <p>{formatDate(subscriptionInfo.startDate)}</p>
                </IonLabel>
              </IonItem>
            )}

            {subscriptionInfo?.autoRenewing !== undefined && (
              <IonItem lines="none">
                <IonLabel>
                  <h3>Auto-Renewal</h3>
                  <p>
                    {subscriptionInfo.autoRenewing ? 'Enabled' : 'Disabled'}
                  </p>
                </IonLabel>
              </IonItem>
            )}
          </IonList>

          {error && (
            <IonText color="danger">
              <p>
                <strong>Error:</strong> {error.userMessage}
              </p>
            </IonText>
          )}
        </IonCardContent>
      </IonCard>

      {/* Purchase Card */}
      {!hasActiveSubscription && (
        <IonCard className="purchase-card">
          <IonCardHeader>
            <IonCardTitle>Essential Budget Premium</IonCardTitle>
          </IonCardHeader>
          <IonCardContent>
            <IonText>
              <p>Unlock all features with a monthly subscription</p>
            </IonText>

            {products.length > 0 ? (
              products.map((product) => (
                <IonButton
                  key={product.productId}
                  expand="block"
                  color="primary"
                  disabled={isPurchasing || isRestoring}
                  onClick={() => handlePurchase(product.productId)}
                  className={
                    isPurchasing || isRestoring ? 'button-disabled' : ''
                  }
                >
                  {isPurchasing ? (
                    <>
                      <IonSpinner name="dots" /> Purchasing...
                    </>
                  ) : (
                    `Subscribe for ${product.price}/month`
                  )}
                </IonButton>
              ))
            ) : (
              <IonButton
                expand="block"
                color="primary"
                disabled={isPurchasing || isRestoring}
                onClick={() => handlePurchase('easiest_budget_monthly')}
                className={isPurchasing || isRestoring ? 'button-disabled' : ''}
              >
                {isPurchasing ? (
                  <>
                    <IonSpinner name="dots" /> Purchasing...
                  </>
                ) : (
                  'Subscribe for $5.99/month'
                )}
              </IonButton>
            )}
          </IonCardContent>
        </IonCard>
      )}

      {/* Actions Card */}
      <IonCard className="actions-card">
        <IonCardHeader>
          <IonCardTitle>Manage Subscription</IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <div className="management-actions">
            <div className="restore-section">
              <IonText color="medium">
                <p>
                  <strong>Restore Purchases</strong>
                </p>
                <p>
                  If you previously purchased a subscription on this device or
                  another device with the same Google account, use this button
                  to restore your access.
                </p>
              </IonText>
              <IonButton
                fill="outline"
                expand="block"
                disabled={isRestoring}
                onClick={restorePurchases}
                className={isRestoring ? 'button-disabled' : ''}
              >
                {isRestoring ? (
                  <>
                    <IonSpinner name="dots" /> Restoring...
                  </>
                ) : (
                  <>
                    <IonIcon icon={refresh} slot="start" />
                    Restore Purchases
                  </>
                )}
              </IonButton>
            </div>

            <IonButton
              fill="outline"
              expand="block"
              onClick={refreshSubscriptionStatus}
              disabled={isRestoring}
            >
              <IonIcon icon={refresh} slot="start" />
              Refresh Status
            </IonButton>

            {hasActiveSubscription && (
              <IonButton
                fill="outline"
                expand="block"
                onClick={openSubscriptionManagement}
                disabled={isRestoring}
              >
                <IonIcon icon={card} slot="start" />
                Manage Subscription
              </IonButton>
            )}

            <IonItem>
              <IonIcon icon={mail} slot="start" />
              <IonLabel>
                <h3>Contact Support</h3>
                <p>team@eb.app</p>
              </IonLabel>
            </IonItem>

            <div className="policy-section">
              <IonButton
                fill="clear"
                size="small"
                onClick={() => setShowPolicyAlert(true)}
              >
                <IonIcon icon={informationCircle} slot="start" />
                Cancellation Policy
              </IonButton>

              <IonButton
                fill="clear"
                size="small"
                onClick={() => setShowCancellationInfo(true)}
              >
                <IonIcon icon={informationCircle} slot="start" />
                How do I cancel my subscription?
              </IonButton>
            </div>
          </div>
        </IonCardContent>
      </IonCard>

      <IonAlert
        isOpen={showPolicyAlert}
        onDidDismiss={() => setShowPolicyAlert(false)}
        header="Cancellation Policy"
        message={GOOGLE_PLAY_POLICY_TEXT}
        buttons={['OK']}
      />

      <IonAlert
        isOpen={showCancellationInfo}
        onDidDismiss={() => setShowCancellationInfo(false)}
        header="How to Cancel Your Subscription"
        subHeader="Follow these steps to cancel:"
        message="1. Tap 'Manage Subscription' below (or go to Google Play Store)<br/>2. Select 'Essential Budget' subscription<br/>3. Tap 'Cancel subscription'<br/><br/>Your subscription will remain active until the end of your current billing period."
        buttons={[
          {
            text: 'OK',
            role: 'cancel',
          },
          {
            text: 'Manage Subscription',
            handler: () => {
              openSubscriptionManagement();
            },
          },
        ]}
      />
    </div>
  );
};
