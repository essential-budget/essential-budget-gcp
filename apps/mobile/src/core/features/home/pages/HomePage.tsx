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
  IonIcon,
} from '@ionic/react';
import {
  trophyOutline,
  receiptOutline,
  cartOutline,
  layersOutline,
} from 'ionicons/icons';
import { useHistory } from 'react-router-dom';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { ROUTES } from '@/core/features/app/Routes';
import './HomePage.scss';

const HomePage: React.FC = () => {
  const history = useHistory();
  const { budgetTrackerService, budgets } = useApp();

  const handleBudgetClick = (budget: Budget) => {
    budgetTrackerService.selectBudget(budget.id);
    history.push(ROUTES.BUDGET_TRACKER_SETUP);
  };

  if (!budgets) {
    return (
      <IonPage>
        <AppHeader />
        <IonContent>
          <DelayedSpinner delay={500} />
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
              <IonCardHeader>
                <IonCardTitle>
                  <IonIcon icon={layersOutline} className="card-header-icon" />
                  Budgets
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                {budgets.length === 0 ? (
                  <div className="coming-soon-message">
                    <IonText color="medium">
                      <p>No budgets yet. Create one to get started!</p>
                    </IonText>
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

            {/* Goals Card */}
            <IonCard className="home-card">
              <IonCardHeader>
                <IonCardTitle>
                  <IonIcon icon={trophyOutline} className="card-header-icon" />
                  Goals
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <div className="coming-soon-message">
                  <IonIcon icon={trophyOutline} className="coming-soon-icon" />
                  <IonText color="medium">
                    <p>Coming Soon</p>
                  </IonText>
                </div>
              </IonCardContent>
            </IonCard>

            {/* Receipts Card */}
            <IonCard className="home-card">
              <IonCardHeader>
                <IonCardTitle>
                  <IonIcon icon={receiptOutline} className="card-header-icon" />
                  Receipts
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <div className="coming-soon-message">
                  <IonIcon icon={receiptOutline} className="coming-soon-icon" />
                  <IonText color="medium">
                    <p>Coming Soon</p>
                  </IonText>
                </div>
              </IonCardContent>
            </IonCard>

            {/* Shopping Lists Card */}
            <IonCard className="home-card">
              <IonCardHeader>
                <IonCardTitle>
                  <IonIcon icon={cartOutline} className="card-header-icon" />
                  Shopping Lists
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <div className="coming-soon-message">
                  <IonIcon icon={cartOutline} className="coming-soon-icon" />
                  <IonText color="medium">
                    <p>Coming Soon</p>
                  </IonText>
                </div>
              </IonCardContent>
            </IonCard>
          </div>
        </div>
      </IonContent>
    </IonPage>
  );
};

export default HomePage;
