import React from 'react';
import {
  IonPage,
  IonContent,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonText,
  IonList,
  IonItem,
  IonLabel,
  IonButton,
} from '@ionic/react';
import { layersOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { useHistory } from 'react-router-dom';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import OfflineMessage from '@/core/components/OfflineMessage';
import { useOnlineStatus } from '@/core/hooks/useOnlineStatus';
import { ROUTES } from '@/core/features/app/Routes';
import MysteryFeatureCard from '../components/MysteryFeatureCard';
import './HomePage.scss';

const HomePage: React.FC = () => {
  const history = useHistory();
  const { budgets } = useApp();
  const isOnline = useOnlineStatus();

  const handleBudgetClick = (budget: Budget) => {
    // Navigate to accounts page - TabsContainer will load the budget data
    history.push(
      ROUTES.BUDGET_TRACKER_ACCOUNTS.replace(':budgetId', budget.id),
    );
  };

  const handleBudgetsHeaderClick = () => {
    history.push(ROUTES.BUDGET_TRACKER_BUDGETS);
  };

  if (!budgets) {
    return (
      <IonPage>
        <AppHeader />
        <IonContent>
          {!isOnline ? (
            <OfflineMessage onRetry={() => window.location.reload()} />
          ) : (
            <DelayedSpinner delay={500} />
          )}
        </IonContent>
      </IonPage>
    );
  }

  return (
    <IonPage>
      <AppHeader />
      <IonContent scrollY={true}>
        <div className="home-page">
          <div className="home-cards-grid">
            {/* Budgets Card */}
            <IonCard className="home-card budgets-card">
              <IonCardHeader
                onClick={handleBudgetsHeaderClick}
                style={{ cursor: 'pointer' }}
              >
                <IonCardTitle>
                  <Icon ionIcon={layersOutline} className="card-header-icon" />
                  Budgets
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                {budgets.length === 0 ? (
                  <div className="coming-soon-message">
                    <IonText color="medium">
                      <p>No budgets yet. Create one to get started!</p>
                    </IonText>
                    <IonButton
                      expand="block"
                      onClick={handleBudgetsHeaderClick}
                      style={{ marginTop: '1rem' }}
                    >
                      Create Budget
                    </IonButton>
                  </div>
                ) : (
                  <IonList>
                    {budgets.map((budget) => (
                      <IonItem
                        key={budget.id}
                        button
                        onClick={() => handleBudgetClick(budget)}
                      >
                        <IonLabel>{budget.nm}</IonLabel>
                      </IonItem>
                    ))}
                  </IonList>
                )}
              </IonCardContent>
            </IonCard>

            {/* Mystery Feature 1 - Top Right */}
            <MysteryFeatureCard progress={0.1} stage="development" />

            {/* Mystery Feature 2 - Bottom Left */}
            <MysteryFeatureCard progress={0} stage="testing" />

            {/* Mystery Feature 3 - Bottom Right */}
            <MysteryFeatureCard progress={0} stage="finalizing" />
          </div>
        </div>
      </IonContent>
    </IonPage>
  );
};

export default HomePage;
