import React, { useState } from 'react';
import {
  IonPage,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonButtons,
  IonBackButton,
  IonModal,
  IonButton
} from '@ionic/react';
import { useHistory } from 'react-router-dom';
import BudgetMethodSelector, { BudgetCreationMethod } from '../components/BudgetMethodSelector';
import '../components/BudgetMethodSelector.scss';
import { ROUTES } from '@/core/features/app/Routes';

const BudgetCreatePage: React.FC = () => {
  const [showPremiumModal, setShowPremiumModal] = useState(false);
  const history = useHistory();

  const handleMethodSelection = (method: BudgetCreationMethod) => {
    if (method === 'premium-upgrade') {
      setShowPremiumModal(true);
      return;
    }

    switch (method) {
      case 'easy':
        // Go to budgets page and set flag to open modal
        localStorage.setItem('openBudgetModal', 'true');
        history.push(ROUTES.BUDGET_TRACKER_BUDGETS);
        break;
      case 'easier':
        history.push(`${ROUTES.BUDGET_TRACKER_CREATE_WITH_AI}?method=easier`);
        break;
      case 'easiest':
        history.push(`${ROUTES.BUDGET_TRACKER_CREATE_WITH_AI}?method=easiest`);
        break;
    }
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref={ROUTES.BUDGET_TRACKER_BUDGETS} />
          </IonButtons>
          <IonTitle>Create Budget</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <div className="budget-create-selector">
          <div className="page-header ion-padding">
            <h1>Create a New Budget</h1>
            <p>Choose how you'd like to create your budget:</p>
          </div>

          <BudgetMethodSelector
            onMethodSelected={handleMethodSelection}
            showTimeEstimates={true}
            className="create-page-selector"
          />
        </div>

        <IonModal isOpen={showPremiumModal} onDidDismiss={() => setShowPremiumModal(false)}>
          <IonHeader>
            <IonToolbar>
              <IonTitle>Premium Feature</IonTitle>
              <IonButtons slot="end">
                <IonButton onClick={() => setShowPremiumModal(false)}>Close</IonButton>
              </IonButtons>
            </IonToolbar>
          </IonHeader>
          <IonContent className="ion-padding">
            <div className="premium-upgrade-modal">
              <h2>Integrated AI Assistant</h2>
              <p>The integrated AI assistant is available with a Premium subscription.</p>
              <p>Get personalized budget recommendations and smart transaction analysis in real-time.</p>
              <IonButton 
                expand="block" 
                onClick={() => {
                  setShowPremiumModal(false);
                  history.push(ROUTES.USER_SUBSCRIPTION);
                }}
              >
                Upgrade to Premium
              </IonButton>
              <IonButton 
                expand="block" 
                fill="clear" 
                onClick={() => setShowPremiumModal(false)}
              >
                Maybe Later
              </IonButton>
            </div>
          </IonContent>
        </IonModal>
      </IonContent>
    </IonPage>
  );
};

export default BudgetCreatePage;