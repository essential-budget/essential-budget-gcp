import {
  IonContent,
  IonList,
  IonItem,
  IonIcon,
  IonLabel,
  IonAvatar,
  IonNote,
  IonItemDivider,
  useIonRouter,
} from '@ionic/react';
import {
  personCircleOutline,
  logOutOutline,
  settingsOutline,
  personOutline,
  informationCircleOutline,
  layersOutline,
  // trophyOutline,
  // receiptOutline,
  // cartOutline,
} from 'ionicons/icons';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { auth } from '@/core/config/firebase-config';
import { signOut } from 'firebase/auth';
import { ROUTES } from '@/core/features/app/Routes';
import { useState, useEffect } from 'react';
import './HamburgerMenu.scss';

interface HamburgerMenuProps {
  onDismiss?: () => void;
}

const HamburgerMenu: React.FC<HamburgerMenuProps> = ({ onDismiss }) => {
  const { user } = useAuth();
  const ionRouter = useIonRouter();
  const [imageLoadError, setImageLoadError] = useState(false);

  // Reset image load error when user changes
  useEffect(() => {
    setImageLoadError(false);
  }, [user?.photoURL]);

  const closeMenuAndNavigate = async (route: string) => {
    if (onDismiss) {
      onDismiss();
    }
    ionRouter.push(route, 'forward', 'replace');
  };

  const handleSignOut = async () => {
    if (onDismiss) {
      onDismiss();
    }
    signOut(auth);
  };

  const handleAccountClick = () => {
    closeMenuAndNavigate(ROUTES.USER_ACCOUNT);
  };

  const handleSettingsClick = () => {
    closeMenuAndNavigate(ROUTES.USER_SETTINGS);
  };

  const handleAboutClick = () => {
    closeMenuAndNavigate(ROUTES.ABOUT);
  };

  const handleBudgetTrackerClick = () => {
    closeMenuAndNavigate(ROUTES.BUDGET_TRACKER_BUDGETS);
  };

  return (
    <IonContent className="popover-menu-content">
      <IonList className="ion-no-padding">
        <IonItem
          lines="full"
          style={{
            '--min-height': '60px',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
          }}
        >
          <IonAvatar
            slot="start"
            style={{
              minWidth: '50px',
              minHeight: '50px',
              margin: '8px 12px 8px 0',
            }}
          >
            {user?.photoURL && !imageLoadError ? (
              <img
                src={user.photoURL}
                style={{ minWidth: '50px', minHeight: '50px' }}
                alt="User Avatar"
                referrerPolicy="no-referrer"
                onError={() => setImageLoadError(true)}
              />
            ) : (
              <IonIcon
                icon={personCircleOutline}
                style={{ minWidth: '50px', minHeight: '50px' }}
              />
            )}
          </IonAvatar>
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            <h2
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                margin: 0,
              }}
            >
              {user?.displayName || 'User'}
            </h2>
            <IonNote
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {user?.email}
            </IonNote>
          </IonLabel>
        </IonItem>

        <IonItemDivider>
          <IonLabel>App</IonLabel>
        </IonItemDivider>

        {/* Budgets Menu */}
        <IonItem
          button
          lines="full"
          onClick={handleBudgetTrackerClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <IonIcon
            icon={layersOutline}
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

        {/* Account Menu */}
        <IonItem
          button
          onClick={handleAccountClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <IonIcon icon={personOutline} slot="start" style={{ minWidth: '24px' }} />
          <IonLabel
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            Account
          </IonLabel>
        </IonItem>

        {/* Settings Menu */}
        <IonItem
          button
          onClick={handleSettingsClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <IonIcon icon={settingsOutline} slot="start" style={{ minWidth: '24px' }} />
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

        {/* Sign Out Menu */}
        <IonItem
          button
          lines="full"
          onClick={handleSignOut}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <IonIcon icon={logOutOutline} slot="start" style={{ minWidth: '24px' }} />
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
