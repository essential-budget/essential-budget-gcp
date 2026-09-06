import React from 'react';
import { IonContent, IonPage } from '@ionic/react';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { SUPPORT_STRINGS } from '../supportStrings';

/**
 * `/user/support/:ticketId`: one conversation (support modal A2, R10).
 *
 * C.1 registers the route and this shell; C.2 fills the body (the message
 * bubbles, the attachment images, the composer, the closed notice and the
 * 409/404 states). The `support_reply` notification deep-links here, which
 * is why the route and its flag gate land with the entry points rather than
 * with the thread itself.
 */
const SupportTicketPage: React.FC = () => (
  <IonPage>
    <AppHeader featureName={SUPPORT_STRINGS.featureName} />
    <IonContent />
  </IonPage>
);

export default SupportTicketPage;
