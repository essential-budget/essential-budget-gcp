import React from 'react';
import {
  IonPage,
  IonContent,
  IonList,
  IonItem,
  IonIcon,
  IonLabel,
} from '@ionic/react';
import { time, barChart, chevronForward } from 'ionicons/icons';
import { useHistory } from 'react-router-dom';
import { ROUTES } from '@/core/features/app/Routes';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import './MorePage.scss';

const MorePage: React.FC = () => {
  const history = useHistory();

  const menuItems = [
    {
      icon: time,
      label: 'History',
      description: 'View transaction history',
      route: ROUTES.BUDGET_TRACKER_HISTORY,
    },
    {
      icon: barChart,
      label: 'Charts',
      description: 'View budget analytics',
      route: ROUTES.BUDGET_TRACKER_CHARTS,
    },
  ];

  const handleItemClick = (route: string) => {
    history.push(route);
  };

  return (
    <IonPage>
      <AppHeader />
      <IonContent>
        <IonList>
          {menuItems.map((item) => (
            <IonItem
              key={item.route}
              button
              detail={false}
              onClick={() => handleItemClick(item.route)}
            >
              <IonIcon icon={item.icon} slot="start" />
              <IonLabel>
                <h2>{item.label}</h2>
                <p>{item.description}</p>
              </IonLabel>
              <IonIcon icon={chevronForward} slot="end" />
            </IonItem>
          ))}
        </IonList>
      </IonContent>
    </IonPage>
  );
};

export default MorePage;