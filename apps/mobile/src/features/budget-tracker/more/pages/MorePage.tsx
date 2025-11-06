import React, { useEffect } from 'react';
import {
  IonContent,
  IonText,
} from '@ionic/react';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import './MorePage.scss';

const MorePage: React.FC = () => {
  const { setConfig } = useAppHeaderConfig();

  // Configure the shared AppHeader (no search on more page)
  useEffect(() => {
    setConfig({});
  }, [setConfig]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  return (
    <IonContent className="ion-padding">
      <IonText color="medium">
        <p style={{ textAlign: 'center', marginTop: '40px' }}>
          More features coming soon!
        </p>
      </IonText>
    </IonContent>
  );
};

export default MorePage;
