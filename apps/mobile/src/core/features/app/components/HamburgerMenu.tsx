import {
  IonMenu,
  IonPopover,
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
import { menuController } from '@ionic/core/components';
import {
  personCircle,
  logOut,
  settings,
  person,
  informationCircle,
  calculator,
} from 'ionicons/icons';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { auth } from '@/core/config/firebase-config';
import { signOut } from 'firebase/auth';
import { ROUTES } from '@/core/features/app/Routes';
import { useState, useEffect } from 'react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import './HamburgerMenu.scss';

interface HamburgerMenuProps {
  isPopover?: boolean;
  onDismiss?: () => void;
}

const HamburgerMenu: React.FC<HamburgerMenuProps> = ({
  isPopover = false,
  onDismiss,
}) => {
  const { user } = useAuth();
  const { isMobile } = useApp();
  const ionRouter = useIonRouter();
  const [imageLoadError, setImageLoadError] = useState(false);

  // Reset image load error when user changes
  useEffect(() => {
    setImageLoadError(false);
  }, [user?.photoURL]);

  const closeMenuAndNavigate = async (route: string) => {
    if (isPopover && onDismiss) {
      onDismiss();
    } else {
      await menuController.close();
    }
    ionRouter.push(route, 'forward', 'replace');
  };

  const handleSignOut = async () => {
    if (isPopover && onDismiss) {
      onDismiss();
    } else {
      await menuController.close();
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

  const menuContent = (
    <IonContent className={isPopover ? 'popover-menu-content' : ''}>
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
                icon={personCircle}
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

        {/* Budget Tracker Menu */}
        <IonItem
          button
          lines="inset"
          onClick={handleBudgetTrackerClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <IonIcon
            icon={calculator}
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
            Budget Tracker
          </IonLabel>
        </IonItem>

        {/* About Menu */}
        <IonItem
          button
          lines="full"
          onClick={handleAboutClick}
          style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
        >
          <IonIcon
            icon={informationCircle}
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
          <IonIcon icon={person} slot="start" style={{ minWidth: '24px' }} />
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
          <IonIcon icon={settings} slot="start" style={{ minWidth: '24px' }} />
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
          <IonIcon icon={logOut} slot="start" style={{ minWidth: '24px' }} />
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

  // If used as popover content, return just the content
  if (isPopover) {
    return menuContent;
  }

  // Otherwise, wrap in IonMenu for desktop
  return (
    <IonMenu
      contentId="main-content"
      type={isMobile ? 'overlay' : 'push'}
      style={
        isMobile
          ? {
              '--width': '280px',
              '--max-width': '280px',
            }
          : {
              '--width': '100%',
              '--min-width': '100%',
              '--max-width': '100%',
            }
      }
    >
      {menuContent}
    </IonMenu>
  );
};

export default HamburgerMenu;
