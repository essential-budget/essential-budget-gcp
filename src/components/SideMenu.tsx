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
} from '@ionic/react';
import { personCircle, logOut } from 'ionicons/icons';
import { useAuth } from '@/contexts/AuthContext';
import { auth } from '../firebase-config';
import { signOut } from 'firebase/auth';

const SideMenu: React.FC = () => {
  const { user } = useAuth();

  const handleSignOut = () => {
    const menu = document.querySelector('ion-menu');
    menu?.close();
    signOut(auth);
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
