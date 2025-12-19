import {
  IonContent,
  IonList,
  IonItem,
  IonIcon,
  IonLabel,
  IonItemDivider,
  IonProgressBar,
} from '@ionic/react';
import {
  logOutOutline,
  settingsOutline,
  personOutline,
  informationCircleOutline,
  colorPaletteOutline,
  brushOutline,
  calculatorOutline,
  sparklesOutline,
  walletOutline,
  notificationsOutline,
  // trophyOutline,
  // receiptOutline,
  // cartOutline,
} from 'ionicons/icons';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { auth } from '@/core/config/firebase-config';
import { signOut } from 'firebase/auth';
import { ROUTES } from '@/core/features/app/Routes';
import { useNavigation } from '@/core/hooks/useNavigation';
import { useState, useEffect, useCallback } from 'react';
import { ApiClient } from '@/services/api/ApiClient';
import { ApiStateManager } from '@/services/api/ApiStateManager';
import './HamburgerMenu.scss';

interface HamburgerMenuProps {
  onDismiss?: () => void;
}

const HamburgerMenu: React.FC<HamburgerMenuProps> = ({ onDismiss }) => {
  const { user } = useAuth();
  const { navigate } = useNavigation();
  const [username, setUsername] = useState<string | null>(null);
  const [aiQuota, setAiQuota] = useState<{
    percentUsed: number;
    usedCents: number;
    limitCents: number;
  } | null>(null);

  // Fetch AI quota
  const fetchQuota = useCallback(async () => {
    if (!user) return;
    try {
      const apiClient = ApiClient.getInstance();
      const response = await apiClient.request<{
        percentUsed: number;
        usedCents: number;
        limitCents: number;
      }>('GET', '/api/generate/quota');
      setAiQuota(response);
    } catch (error) {
      // Silently fail - quota display is not critical
      console.debug('[HamburgerMenu] Failed to fetch AI quota:', error);
    }
  }, [user]);

  // Fetch AI quota when menu opens
  useEffect(() => {
    fetchQuota();
  }, [fetchQuota]);

  // Fetch username when menu opens
  useEffect(() => {
    const fetchUsername = async () => {
      if (!user) return;
      try {
        const apiClient = ApiClient.getInstance();
        const response = await apiClient.request<{ username: string | null }>(
          'GET',
          '/api/users/username',
        );
        setUsername(response.username);
      } catch (error) {
        // Silently fail - username display is not critical
        console.debug('[HamburgerMenu] Failed to fetch username:', error);
      }
    };
    fetchUsername();
  }, [user]);

  // Subscribe to AI quota refresh events (triggered after icon generation)
  useEffect(() => {
    const subscription =
      ApiStateManager.getInstance().aiQuotaRefresh$.subscribe(() => {
        fetchQuota();
      });

    return () => {
      subscription.unsubscribe();
    };
  }, [fetchQuota]);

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

  const handleBudgetTrackerClick = () => {
    closeMenuAndNavigate(ROUTES.BUDGET_TRACKER_BUDGETS);
  };

  const handleThemesClick = () => {
    closeMenuAndNavigate(ROUTES.THEMES);
  };

  const handleIconSetsClick = () => {
    closeMenuAndNavigate(ROUTES.ICON_SETS);
  };

  return (
    <IonContent className="popover-menu-content">
      <IonList className="ion-no-padding">
        {/* User Profile Header */}
        <IonItem lines="full" className="user-profile-header">
          <IonLabel className="user-info">
            {user?.email && <p className="user-email">{user?.email}</p>}
            {username && (
              <p className="username" onClick={handleProfileClick}>
                @{username}
              </p>
            )}
          </IonLabel>
        </IonItem>

        {/* AI Usage Section - always rendered to reserve space */}
        <IonItem lines="full" className="ai-usage-item">
          <IonIcon
            icon={sparklesOutline}
            slot="start"
            style={{ minWidth: '24px' }}
          />
          <IonLabel>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '4px',
              }}
            >
              <span style={{ fontSize: '0.9rem' }}>AI Usage</span>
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
                ? `Used ${Math.ceil(aiQuota.usedCents)} of ${aiQuota.limitCents} / month`
                : 'Loading...'}
            </div>
          </IonLabel>
        </IonItem>

        <IonItemDivider>
          <IonLabel>App</IonLabel>
        </IonItemDivider>

        {/* Budgets Menu */}
        <IonItem
          button
          lines="inset"
          onClick={handleBudgetTrackerClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <IonIcon
            icon={calculatorOutline}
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
          <IonIcon
            icon={colorPaletteOutline}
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
          <IonIcon
            icon={brushOutline}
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
            Icons
          </IonLabel>
        </IonItem>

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
          <IonIcon
            icon={informationCircleOutline}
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
          <IonIcon
            icon={personOutline}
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
            Profile
          </IonLabel>
        </IonItem>

        {/* Billing Menu */}
        <IonItem
          button
          onClick={handleBillingClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <IonIcon
            icon={walletOutline}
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
            Billing
          </IonLabel>
        </IonItem>

        {/* Settings Menu */}
        <IonItem
          button
          onClick={handleSettingsClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <IonIcon
            icon={settingsOutline}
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
            Settings
          </IonLabel>
        </IonItem>

        {/* Notifications Menu */}
        <IonItem
          button
          onClick={handleNotificationsClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <IonIcon
            icon={notificationsOutline}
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
          <IonIcon
            icon={logOutOutline}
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
            Sign Out
          </IonLabel>
        </IonItem>
      </IonList>
    </IonContent>
  );
};

export default HamburgerMenu;
