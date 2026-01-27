import { useState } from 'react';
import {
  IonButton,
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonItemDivider,
  IonProgressBar,
  IonSpinner,
} from '@ionic/react';
import {
  logOutOutline,
  personOutline,
  informationCircleOutline,
  colorPaletteOutline,
  brushOutline,
  calculatorOutline,
  sparklesOutline,
  walletOutline,
  notificationsOutline,
  searchOutline,
  downloadOutline,
  speedometerOutline,
  // trophyOutline,
  // receiptOutline,
  // cartOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { InstallAppModal } from '@/core/components/InstallAppModal';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { auth } from '@/core/config/firebase-config';
import { signOut } from 'firebase/auth';
import { ROUTES } from '@/core/features/app/Routes';
import { useNavigation } from '@/core/hooks/useNavigation';
import { usePWAInstall } from '@/core/hooks/usePWAInstall';
import { getCurrentVersion } from '@/core/utils/VersionUtils';
import { useCreditBalance, PurchaseCreditsModal } from '@/features/credits';
import { useSubscription } from '@/core/features/user-account/hooks/useSubscription';
import { SubscribeToPremiumModal } from '@/core/features/subscription/components/SubscribeToPremiumModal';
import { PlatformService } from '@/core/features/platform/services/PlatformService';
import './HamburgerMenu.scss';

interface HamburgerMenuProps {
  onDismiss?: () => void;
  /** Search click handler - shown on small screens where search button is hidden */
  onSearchClick?: () => void;
}

const HamburgerMenu: React.FC<HamburgerMenuProps> = ({
  onDismiss,
  onSearchClick,
}) => {
  // Use cached values from AuthContext (fetched once on login, refreshed on demand)
  const { user, username, aiQuota } = useAuth();
  const { navigate } = useNavigation();
  const { canShowInstall, canPromptInstall, platform, promptInstall } =
    usePWAInstall();
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [showPurchaseModal, setShowPurchaseModal] = useState(false);
  const [showSubscribeModal, setShowSubscribeModal] = useState(false);

  // Subscription status
  const { hasActiveSubscription, purchaseSubscription, products, isPurchasing } = useSubscription();

  // Icon generation credits
  const { balance: creditBalance, isLoading: creditsLoading, isLowBalance, isExpiringSoon, daysUntilExpiration } = useCreditBalance();

  const closeMenuAndNavigate = (route: string) => {
    if (onDismiss) {
      onDismiss();
    }
    navigate(route);
  };

  const handleSignOut = async () => {
    if (onDismiss) {
      onDismiss();
    }
    signOut(auth);
  };

  const handleProfileClick = () => {
    closeMenuAndNavigate(ROUTES.USER_PROFILE);
  };

  const handleBillingClick = () => {
    closeMenuAndNavigate(ROUTES.USER_BILLING);
  };

  const handleSettingsClick = () => {
    closeMenuAndNavigate(ROUTES.USER_SETTINGS);
  };

  const handleNotificationsClick = () => {
    closeMenuAndNavigate(ROUTES.USER_NOTIFICATIONS);
  };

  const handleAboutClick = () => {
    closeMenuAndNavigate(ROUTES.ABOUT);
  };

  const handleHomeClick = () => {
    closeMenuAndNavigate(ROUTES.HOME);
  };

  const handleBudgetTrackerClick = () => {
    closeMenuAndNavigate(ROUTES.BUDGET_TRACKER_BUDGETS);
  };

  const handleThemesClick = () => {
    closeMenuAndNavigate(ROUTES.THEMES);
  };

  const handleIconSetsClick = () => {
    closeMenuAndNavigate(ROUTES.ICON_SETS);
  };

  // const handleDiscoverClick = () => {
  //   closeMenuAndNavigate(ROUTES.DISCOVER);
  // };

  const handleSearchClick = () => {
    if (onDismiss) {
      onDismiss();
    }
    if (onSearchClick) {
      onSearchClick();
    }
  };

  const handleInstallClick = () => {
    // Don't dismiss the menu - the modal is rendered inside it
    // User can close menu after dismissing the modal
    setShowInstallModal(true);
  };

  const handleSubscribeClick = async () => {
    if (PlatformService.isNative()) {
      // Native: Use native IAP (Google Play / App Store)
      const productId = products[0]?.productId || 'easiest_budget_monthly';
      await purchaseSubscription(productId);
    } else {
      // Web/PWA: Show Paddle checkout modal
      setShowSubscribeModal(true);
    }
  };

  return (
    <IonContent className="popover-menu-content">
      <IonList inset={true}>
        {/* User Profile Header */}
        <IonItem lines="none" className="user-profile-header">
          <IonLabel className="user-info">
            {user?.email && <p className="user-email">{user?.email}</p>}
            {username && (
              <p className="username" onClick={handleProfileClick}>
                @{username}
              </p>
            )}
          </IonLabel>
        </IonItem>

        {/* AI Usage Section - shows progress bar for premium, subscribe button for free users */}
        <IonItem lines="none" className="ai-usage-item">
          <Icon ionIcon={sparklesOutline} slot="start" />
          <IonLabel>
            {hasActiveSubscription ? (
              <>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: '4px',
                  }}
                >
                  <span style={{ fontSize: '0.9rem' }}>Premium Subscriber Credits</span>
                  <span style={{ fontSize: '0.85rem', opacity: 0.7 }}>
                    {aiQuota ? `${aiQuota.percentUsed}%` : '—'}
                  </span>
                </div>
                <IonProgressBar
                  value={aiQuota ? aiQuota.percentUsed / 100 : 0}
                  color={
                    aiQuota && aiQuota.percentUsed >= 90
                      ? 'danger'
                      : aiQuota && aiQuota.percentUsed >= 70
                        ? 'warning'
                        : 'primary'
                  }
                  style={{ height: '6px', borderRadius: '3px' }}
                />
                <div
                  style={{ fontSize: '0.75rem', opacity: 0.6, marginTop: '4px' }}
                >
                  {aiQuota
                    ? `${Math.ceil(aiQuota.usedCents)} of ${aiQuota.limitCents} / month`
                    : 'Loading...'}
                </div>
              </>
            ) : (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <span style={{ fontSize: '0.9rem' }}>Premium Subscriber Credits</span>
                <IonButton
                  size="small"
                  fill="outline"
                  onClick={handleSubscribeClick}
                  disabled={isPurchasing}
                >
                  {isPurchasing ? <IonSpinner name="dots" /> : 'Subscribe'}
                </IonButton>
              </div>
            )}
          </IonLabel>
        </IonItem>

        {/* Icon Generation Credits */}
        <IonItem lines="none" className="ai-usage-item">
          <Icon ionIcon={brushOutline} slot="start" />
          <IonLabel>
            {(() => {
              // Calculate totals from active packs
              const totalPurchased = creditBalance?.packs.reduce((sum, p) => sum + p.creditsPurchased, 0) ?? 0;
              const totalRemaining = creditBalance?.total ?? 0;
              const totalUsed = totalPurchased - totalRemaining;
              const percentUsed = totalPurchased > 0 ? (totalUsed / totalPurchased) * 100 : 0;

              // No credits - show only buy button
              if (!creditsLoading && totalPurchased === 0) {
                return (
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <span style={{ fontSize: '0.9rem' }}>Icon Credits</span>
                    <IonButton
                      size="small"
                      fill="outline"
                      onClick={() => setShowPurchaseModal(true)}
                    >
                      Buy
                    </IonButton>
                  </div>
                );
              }

              // Has credits - show progress bar with refill button
              return (
                <>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: '4px',
                    }}
                  >
                    <span style={{ fontSize: '0.9rem' }}>Icon Credits</span>
                    <IonButton
                      size="small"
                      fill="outline"
                      onClick={() => setShowPurchaseModal(true)}
                    >
                      Refill
                    </IonButton>
                  </div>
                  <IonProgressBar
                    value={percentUsed / 100}
                    color={
                      isLowBalance
                        ? 'warning'
                        : percentUsed >= 90
                          ? 'danger'
                          : 'primary'
                    }
                    style={{ height: '6px', borderRadius: '3px' }}
                  />
                  <div
                    style={{ fontSize: '0.75rem', opacity: 0.6, marginTop: '4px' }}
                  >
                    {creditsLoading
                      ? 'Loading...'
                      : `${totalUsed.toLocaleString()} of ${totalPurchased.toLocaleString()} used`}
                    {isExpiringSoon && daysUntilExpiration !== null && ` · Exp ${daysUntilExpiration}d`}
                  </div>
                </>
              );
            })()}
          </IonLabel>
        </IonItem>

        {/* Install App CTA - prominent at top, only shown on mobile browsers */}
        {canShowInstall && (
          <div className="install-app-cta">
            <IonButton expand="block" onClick={handleInstallClick}>
              <Icon ionIcon={downloadOutline} slot="start" />
              Install App
            </IonButton>
          </div>
        )}

        <IonItemDivider>
          <IonLabel>App</IonLabel>
        </IonItemDivider>

        {/* Dashboard Menu */}
        <IonItem
          button
          lines="inset"
          onClick={handleHomeClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <Icon ionIcon={speedometerOutline} slot="start" />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Dashboard
          </IonLabel>
        </IonItem>

        {/* Budgets Menu */}
        <IonItem
          button
          lines="inset"
          onClick={handleBudgetTrackerClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <Icon ionIcon={calculatorOutline} slot="start" />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Budgets
          </IonLabel>
        </IonItem>

        {/* Themes Menu */}
        <IonItem
          button
          lines="inset"
          onClick={handleThemesClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <Icon ionIcon={colorPaletteOutline} slot="start" />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Themes
          </IonLabel>
        </IonItem>

        {/* Icon Sets Menu */}
        <IonItem
          button
          lines="inset"
          onClick={handleIconSetsClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <Icon ionIcon={brushOutline} slot="start" />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Icons
          </IonLabel>
        </IonItem>

        {/* Discover Menu - hidden for now
        <IonItem
          button
          lines="inset"
          onClick={handleDiscoverClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <Icon ionIcon={sparklesOutline} slot="start" />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Discover
          </IonLabel>
        </IonItem>
        */}

        {/* Search Menu - only visible on small phones where search button is hidden */}
        {onSearchClick && (
          <IonItem
            button
            lines="inset"
            onClick={handleSearchClick}
            className="small-phone-only"
            style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
          >
            <Icon ionIcon={searchOutline} slot="start" />
            <IonLabel
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              Search
            </IonLabel>
          </IonItem>
        )}

        {/* Goals Menu */}
        {/* <IonItem
          lines="inset"
          disabled
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <IonIcon
            icon={trophyOutline}
            slot="start"
            style={{ minWidth: '24px' }}
          />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Goals
          </IonLabel>
        </IonItem> */}

        {/* Receipts Menu */}
        {/* <IonItem
          lines="inset"
          disabled
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <IonIcon
            icon={receiptOutline}
            slot="start"
            style={{ minWidth: '24px' }}
          />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Receipts
          </IonLabel>
        </IonItem> */}

        {/* Shopping Menu */}
        {/* <IonItem
          lines="full"
          disabled
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <IonIcon
            icon={cartOutline}
            slot="start"
            style={{ minWidth: '24px' }}
          />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Shopping
          </IonLabel>
        </IonItem> */}

        {/* About Menu */}
        <IonItem
          button
          lines="full"
          onClick={handleAboutClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <Icon ionIcon={informationCircleOutline} slot="start" />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            About
          </IonLabel>
        </IonItem>

        <IonItemDivider>
          <IonLabel>User</IonLabel>
        </IonItemDivider>

        {/* Profile Menu */}
        <IonItem
          button
          onClick={handleProfileClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <Icon ionIcon={personOutline} slot="start" />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Profile
          </IonLabel>
        </IonItem>

        {/* Billing Menu */}
        <IonItem
          button
          onClick={handleBillingClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <Icon ionIcon={walletOutline} slot="start" />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Billing
          </IonLabel>
        </IonItem>

        {/* Settings Menu */}
        <IonItem
          button
          onClick={handleSettingsClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <Icon icon="Settings2" slot="start" />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Settings
          </IonLabel>
        </IonItem>

        {/* Notifications Menu */}
        <IonItem
          button
          onClick={handleNotificationsClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <Icon ionIcon={notificationsOutline} slot="start" />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Notifications
          </IonLabel>
        </IonItem>

        {/* Sign Out Menu */}
        <IonItem
          button
          lines="full"
          onClick={handleSignOut}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <Icon ionIcon={logOutOutline} slot="start" />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Sign Out
          </IonLabel>
        </IonItem>

        {/* Version Display */}
        <IonItem lines="none" className="version-item">
          <IonLabel className="version-label">v{getCurrentVersion()}</IonLabel>
        </IonItem>
      </IonList>

      <InstallAppModal
        isOpen={showInstallModal}
        onClose={() => setShowInstallModal(false)}
        platform={platform}
        canPromptInstall={canPromptInstall}
        onInstallClick={promptInstall}
      />

      <PurchaseCreditsModal
        isOpen={showPurchaseModal}
        onClose={() => setShowPurchaseModal(false)}
      />

      <SubscribeToPremiumModal
        isOpen={showSubscribeModal}
        onClose={() => setShowSubscribeModal(false)}
      />
    </IonContent>
  );
};

export default HamburgerMenu;
