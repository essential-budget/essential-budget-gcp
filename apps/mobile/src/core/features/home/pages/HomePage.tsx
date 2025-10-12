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
  IonButton,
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
  const { budgets } = useApp();

  const handleBudgetClick = (budget: Budget) => {
    // Navigate to accounts page - BudgetRequiredRoute will load the budget from URL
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
              <IonCardHeader
                onClick={handleBudgetsHeaderClick}
                style={{ cursor: 'pointer' }}
              >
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
