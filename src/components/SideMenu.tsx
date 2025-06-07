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
import { personCircle, logOut, key } from 'ionicons/icons';
import { useAuth } from '@/contexts/AuthContext';
import { auth } from '../firebase-config';
import { signOut } from 'firebase/auth';

const SideMenu: React.FC = () => {
  const { user } = useAuth();

  // Check if user signed in with Google
  const isGoogleUser = user?.providerData[0]?.providerId === 'google.com';

  const handleSignOut = () => {
    const menu = document.querySelector('ion-menu');
    menu?.close();
    signOut(auth).catch((error) => {
      console.error('Error signing out:', error);
    });
  };

  return (
    <IonMenu
      contentId="main-content"
      type="overlay"
      style={{ minWidth: 0, overflow: 'hidden' }}
    >
      <IonHeader style={{ minWidth: '90px', whiteSpace: 'nowrap' }}>
        <IonToolbar>
          <IonTitle>Menu</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent style={{ minWidth: '90px', whiteSpace: 'nowrap' }}>
        <IonList>
          {/* User Profile Section */}
          <IonItem lines="full">
            <IonAvatar slot="start">
              <IonIcon size="large" icon={personCircle} />
            </IonAvatar>
            <IonLabel className="ion-margin-bottom">
              <h2>{user?.displayName || 'User'}</h2>
              <IonNote>{user?.email}</IonNote>
            </IonLabel>
          </IonItem>

          {/* <IonItem lines="full" /> */}

          {/* Navigation Items */}
          {/* <IonItem button routerLink="/home">
            <IonIcon slot="start" icon={home} />
            <IonLabel>Home</IonLabel>
          </IonItem>

          <IonItem button routerLink="/settings">
            <IonIcon slot="start" icon={settings} />
            <IonLabel>Settings</IonLabel>
          </IonItem>

          <IonItem button routerLink="/help">
            <IonIcon slot="start" icon={helpCircle} />
            <IonLabel>Help</IonLabel>
          </IonItem> */}

          {/* Only show Change Password for non-Google users */}
          {!isGoogleUser && (
            <IonItem button routerLink="/change-password">
              <IonIcon slot="start" icon={key} />
              <IonLabel>Change Password</IonLabel>
            </IonItem>
          )}

          <IonItem lines="none" button onClick={handleSignOut}>
            <IonIcon slot="start" icon={logOut} />
            <IonLabel>Sign Out</IonLabel>
          </IonItem>
        </IonList>
      </IonContent>
    </IonMenu>
  );
};

export default SideMenu;
