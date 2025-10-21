import React from 'react';
import {
  IonPage,
  IonContent,
  IonText,
} from '@ionic/react';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import './MorePage.scss';

const MorePage: React.FC = () => {
  return (
    <IonPage>
      <AppHeader />
      <IonContent className="ion-padding">
        <IonText color="medium">
          <p style={{ textAlign: 'center', marginTop: '40px' }}>
            More features coming soon!
          </p>
        </IonText>
      </IonContent>
    </IonPage>
  );
};

export default MorePage;
