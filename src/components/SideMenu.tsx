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

const SideMenu: React.FC = () => {
  const { user } = useAuth();
  const ionRouter = useIonRouter();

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
    <IonMenu contentId="main-content">
      <IonHeader>
        <IonToolbar>
          <IonTitle>Menu</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <IonList>
          <IonItem lines="none">
            <IonAvatar slot="start">
              <IonIcon icon={personCircle} />
            </IonAvatar>
            <IonLabel>
              <h2>{user?.displayName || 'User'}</h2>
              <IonNote>{user?.email}</IonNote>
            </IonLabel>
          </IonItem>

          <IonItem button onClick={handleBudgetTrackerClick}>
            <IonIcon icon={statsChart} slot="start" />
            <IonLabel>Budget Tracker</IonLabel>
          </IonItem>

          <IonItem button onClick={handleSettingsClick}>
            <IonIcon icon={settings} slot="start" />
            <IonLabel>Settings</IonLabel>
          </IonItem>

          <IonItem button onClick={handleSignOut}>
            <IonIcon icon={logOut} slot="start" />
            <IonLabel>Sign Out</IonLabel>
          </IonItem>
        </IonList>
      </IonContent>
    </IonMenu>
  );
};

export default SideMenu;
