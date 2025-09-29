import React from 'react';
import {
  IonContent,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonMenu,
  IonMenuToggle,
  IonNote,
  IonToggle,
} from '@ionic/react';
import { useLocation } from 'react-router-dom';
import {
  homeOutline,
  home,
  peopleOutline,
  people,
  statsChartOutline,
  statsChart,
  chatbubbleEllipsesOutline,
  chatbubbleEllipses,
  bulbOutline,
  bulb,
  cogOutline,
  cog,
  settingsOutline,
  settings,
  logOutOutline,
  moonOutline,
  sunnyOutline,
} from 'ionicons/icons';
import { useAuth } from '../../auth/contexts/AuthContext';
import { ROUTES } from '../Routes';

interface AppPage {
  url: string;
  iosIcon: string;
  mdIcon: string;
  title: string;
}

const appPages: AppPage[] = [
  {
    title: 'Dashboard',
    url: ROUTES.DASHBOARD,
    iosIcon: homeOutline,
    mdIcon: home,
  },
  {
    title: 'AI Analytics',
    url: ROUTES.AI_ANALYTICS,
    iosIcon: statsChartOutline,
    mdIcon: statsChart,
  },
  {
    title: 'Users',
    url: ROUTES.USERS,
    iosIcon: peopleOutline,
    mdIcon: people,
  },
  {
    title: 'Feedback',
    url: ROUTES.FEEDBACK,
    iosIcon: chatbubbleEllipsesOutline,
    mdIcon: chatbubbleEllipses,
  },
  {
    title: 'Market Intelligence',
    url: ROUTES.MARKET_INTELLIGENCE,
    iosIcon: bulbOutline,
    mdIcon: bulb,
  },
  {
    title: 'System',
    url: ROUTES.SYSTEM,
    iosIcon: cogOutline,
    mdIcon: cog,
  },
];

interface AdminMenuProps {
  isDark: boolean;
  toggleTheme: () => void;
}

const AdminMenu: React.FC<AdminMenuProps> = ({ isDark, toggleTheme }) => {
  const location = useLocation();
  const { user, logout } = useAuth();

  if (!user) {
    return null;
  }

  return (
    <IonMenu contentId="main" type="overlay">
      <IonContent>
        <IonList id="inbox-list">
          <IonListHeader>Admin Dashboard</IonListHeader>
          <IonNote>{user.email}</IonNote>
          {appPages.map((appPage, index) => {
            return (
              <IonMenuToggle key={index} autoHide={false}>
                <IonItem
                  className={
                    location.pathname === appPage.url ? 'selected' : ''
                  }
                  routerLink={appPage.url}
                  routerDirection="none"
                  lines="none"
                  detail={false}
                >
                  <IonIcon
                    aria-hidden="true"
                    slot="start"
                    ios={appPage.iosIcon}
                    md={appPage.mdIcon}
                  />
                  <IonLabel>{appPage.title}</IonLabel>
                </IonItem>
              </IonMenuToggle>
            );
          })}
        </IonList>

        <IonList id="settings-list">
          <IonListHeader>Settings</IonListHeader>
          <IonItem lines="none">
            <IonIcon
              slot="start"
              icon={isDark ? moonOutline : sunnyOutline}
              aria-hidden="true"
            />
            <IonLabel>Dark Mode</IonLabel>
            <IonToggle
              checked={isDark}
              onIonChange={() => toggleTheme()}
              slot="end"
            />
          </IonItem>
          <IonMenuToggle autoHide={false}>
            <IonItem
              routerLink={ROUTES.SETTINGS}
              routerDirection="none"
              lines="none"
              detail={false}
            >
              <IonIcon
                slot="start"
                ios={settingsOutline}
                md={settings}
                aria-hidden="true"
              />
              <IonLabel>Settings</IonLabel>
            </IonItem>
          </IonMenuToggle>
          <IonItem button onClick={logout} lines="none" detail={false}>
            <IonIcon
              slot="start"
              icon={logOutOutline}
              aria-hidden="true"
            />
            <IonLabel>Sign Out</IonLabel>
          </IonItem>
        </IonList>
      </IonContent>
    </IonMenu>
  );
};

export default AdminMenu;