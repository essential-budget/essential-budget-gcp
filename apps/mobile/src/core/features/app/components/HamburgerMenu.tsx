import { useState } from 'react';
import {
  IonButton,
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonItemDivider,
} from '@ionic/react';
import {
  logOutOutline,
  personOutline,
  informationCircleOutline,
  chatbubbleEllipsesOutline,
  colorPaletteOutline,
  brushOutline,
  compassOutline,
  calculatorOutline,
  walletOutline,
  notificationsOutline,
  searchOutline,
  downloadOutline,
  speedometerOutline,
  // trophyOutline,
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
import { useBetaFeature } from '@/core/hooks/useBetaFeature';
import { SUPPORT_BETA_FEATURE } from '@/core/features/support/SupportModalContext';
import { SUPPORT_STRINGS } from '@/core/features/support/supportStrings';
import { PurchaseCreditsModal, AddAiCreditsModal } from '@/features/credits';
import { SubscribeToPremiumModal } from '@/core/features/subscription/components/SubscribeToPremiumModal';
import { CreditsDisplay } from '@/core/features/subscription/components/CreditsDisplay';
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
  const { user, username } = useAuth();
  const { navigate } = useNavigation();
  const { canShowInstall, canPromptInstall, platform, promptInstall } =
    usePWAInstall();
  // R8: the item exists only for a user the `support` flag is on for.
  const hasSupport = useBetaFeature(SUPPORT_BETA_FEATURE);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [showPurchaseModal, setShowPurchaseModal] = useState(false);
  const [showAddAiCreditsModal, setShowAddAiCreditsModal] = useState(false);
  const [showSubscribeModal, setShowSubscribeModal] = useState(false);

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

  const handleSupportClick = () => {
    closeMenuAndNavigate(ROUTES.USER_SUPPORT);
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

  const handleDiscoverClick = () => {
    closeMenuAndNavigate(ROUTES.DISCOVER);
  };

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

  const handleSubscribeClick = () => {
    setShowSubscribeModal(true);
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

        {/* Credits Display - Premium AI Credits and Icon Credits */}
        <IonItem lines="none" className="credits-display-item">
          <CreditsDisplay
            onSubscribeClick={handleSubscribeClick}
            onPurchaseCreditsClick={() => setShowPurchaseModal(true)}
            onAddAiCreditsClick={() => setShowAddAiCreditsModal(true)}
            variant="compact"
            showIcons={true}
          />
        </IonItem>

        {/* Install App CTA - prominent at top, shown on every platform until
            the app is already running installed (usePWAInstall.canShowInstall). */}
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

        <IonItem
          button
          lines="inset"
          onClick={handleDiscoverClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <Icon ionIcon={compassOutline} slot="start" />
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

        <IonItemDivider>
          <IonLabel>Company</IonLabel>
        </IonItemDivider>

        {/* Support & Feedback (A2, R8): the list, which owns "Send a message" */}
        {hasSupport && (
          <IonItem
            button
            lines="full"
            data-testid="menu-support"
            onClick={handleSupportClick}
            style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
          >
            <Icon ionIcon={chatbubbleEllipsesOutline} slot="start" />
            <IonLabel
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {SUPPORT_STRINGS.featureName}
            </IonLabel>
          </IonItem>
        )}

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

      <AddAiCreditsModal
        isOpen={showAddAiCreditsModal}
        onClose={() => setShowAddAiCreditsModal(false)}
      />

      <SubscribeToPremiumModal
        isOpen={showSubscribeModal}
        onClose={() => setShowSubscribeModal(false)}
      />
    </IonContent>
  );
};

export default HamburgerMenu;
