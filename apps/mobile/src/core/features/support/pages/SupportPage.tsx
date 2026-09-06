import React from 'react';
import { IonContent, IonPage } from '@ionic/react';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { SUPPORT_STRINGS } from '../supportStrings';

/**
 * `/user/support`: the caller's own messages (support modal A2, R9).
 *
 * C.1 registers the route and this shell; C.2 fills the body (the list, the
 * status chip, the empty/error states, the "Send a message" button and the
 * `?compose=` handling). The shell exists in this slice because the route,
 * its flag gate and every entry point that navigates here are C.1's, and a
 * route registered against a page that does not exist is not a testable
 * entry point.
 */
const SupportPage: React.FC = () => (
  <IonPage>
    <AppHeader featureName={SUPPORT_STRINGS.featureName} />
    <IonContent />
  </IonPage>
);

export default SupportPage;
