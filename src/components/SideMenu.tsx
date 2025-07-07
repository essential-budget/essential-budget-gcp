import {
  IonMenu,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonList,
  IonItem,
  IonIcon,
  IonLabel,
  IonAvatar,
  IonNote,
  useIonRouter,
} from '@ionic/react';
import { menuController } from '@ionic/core/components';
import { personCircle, logOut, settings, statsChart } from 'ionicons/icons';
import { useAuth } from '@/contexts/AuthContext';
import { auth } from '../firebase-config';
import { signOut } from 'firebase/auth';
import { ROUTES } from '@/types/Routes';
import { useState, useEffect } from 'react';

const SideMenu: React.FC = () => {
  const { user } = useAuth();
  const ionRouter = useIonRouter();
  const [imageLoadError, setImageLoadError] = useState(false);

  // Reset image load error when user changes
  useEffect(() => {
    setImageLoadError(false);
  }, [user?.photoURL]);

  const closeMenuAndNavigate = async (route: string) => {
    await menuController.close();
    ionRouter.push(route, 'forward', 'replace');
  };

  const handleSignOut = async () => {
    await menuController.close();
    signOut(auth);
  };

  const handleSettingsClick = () => {
    closeMenuAndNavigate(ROUTES.SETTINGS);
  };

  const handleBudgetTrackerClick = () => {
    closeMenuAndNavigate(ROUTES.BUDGET_TRACKER_BUDGETS);
  };

  return (
    <IonMenu
      contentId="main-content"
      style={{
        '--width': '100%',
        '--min-width': '100%',
        '--max-width': '100%',
      }}
    >
      <IonHeader>
        <IonToolbar>
          <IonTitle
            style={{
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            Menu
          </IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <IonList
          style={{
            '--ion-item-padding-start': '8px',
            '--ion-item-padding-end': '8px',
          }}
        >
          <IonItem
            lines="none"
            style={{
              '--min-height': '60px',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
            }}
          >
            <IonAvatar
              slot="start"
              style={{ minWidth: '50px', minHeight: '50px' }}
            >
              {user?.photoURL && !imageLoadError ? (
                <img
                  src={user.photoURL}
                  alt="User Avatar"
                  referrerPolicy="no-referrer"
                  onError={() => setImageLoadError(true)}
                />
              ) : (
                <IonIcon icon={personCircle} />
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

          <IonItem
            button
            onClick={handleBudgetTrackerClick}
            style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
          >
            <IonIcon
              icon={statsChart}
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

          <IonItem
            button
            onClick={handleSettingsClick}
            style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}
          >
            <IonIcon
              icon={settings}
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

          <IonItem
            button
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
    </IonMenu>
  );
};

export default SideMenu;
