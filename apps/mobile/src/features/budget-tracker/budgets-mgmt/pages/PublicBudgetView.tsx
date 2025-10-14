import React, { useEffect, useState } from 'react';
import {
  IonPage,
  IonContent,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonButton,
  IonIcon,
  IonNote,
  IonSpinner,
  useIonAlert,
  useIonToast,
} from '@ionic/react';
import { checkmarkCircle, globeOutline, lockClosedOutline } from 'ionicons/icons';
import { useHistory, useParams } from 'react-router';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { ROUTES } from '@/core/features/app/Routes';
import { BudgetIdParamSchema } from '@my-eb-app/shared/schemas';
import './PublicBudgetView.scss';

interface PublicBudgetViewParams {
  budgetId: string;
}

const PublicBudgetView: React.FC = () => {
  const { budgetId } = useParams<PublicBudgetViewParams>();
  const { budgetTrackerService } = useApp();
  const { user } = useAuth();
  const history = useHistory();
  const [presentAlert] = useIonAlert();
  const [presentToast] = useIonToast();

  const [loading, setLoading] = useState(true);
  const [budget, setBudget] = useState<Budget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [hasAlreadyAdded, setHasAlreadyAdded] = useState(false);

  useEffect(() => {
    // Validate budget ID before making API call
    const validation = BudgetIdParamSchema.safeParse({ budgetId });
    if (!validation.success) {
      setError('Invalid budget ID format');
      setLoading(false);
      return;
    }

    loadPublicBudget();
  }, [budgetId]);

  const loadPublicBudget = async () => {
    try {
      setLoading(true);
      setError(null);

      // Validate budget ID (double validation - defense in depth)
      const validation = BudgetIdParamSchema.safeParse({ budgetId });
      if (!validation.success) {
        setError('Invalid budget ID format');
        return;
      }

      // Fetch public budget details (no auth required)
      const budgetData = await budgetTrackerService.getPublicBudget(validation.data.budgetId);

      if (!budgetData) {
        setError('This budget is not available or is not public.');
        return;
      }

      setBudget(budgetData);

      // If user is authenticated, check if they've already added it
      if (user) {
        const hasAdded = await budgetTrackerService.hasAddedPublicBudget(validation.data.budgetId);
        setHasAlreadyAdded(hasAdded);
      }
    } catch (err) {
      console.error('Error loading public budget:', err);
      setError('Failed to load budget. It may not exist or is not public.');
    } finally {
      setLoading(false);
    }
  };

  const handleAddBudget = async () => {
    if (!user) {
      // User not authenticated - prompt them to login
      presentAlert({
        header: 'Login Required',
        message: 'Please login or create an account to add this public budget to your list.',
        buttons: [
          { text: 'Cancel', role: 'cancel' },
          {
            text: 'Login',
            handler: () => {
              // Redirect to login with return URL
              history.push(`/login?returnUrl=${encodeURIComponent(window.location.pathname)}`);
            }
          }
        ]
      });
      return;
    }

    // User is authenticated - add the budget
    presentAlert({
      header: 'Add Public Budget',
      message: `Add "${budget?.nm}" to your budget list? You'll be able to view this budget (read-only).`,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Add Budget',
          handler: async () => {
            try {
              setAdding(true);

              // Validate budget ID before sending to backend
              const validation = BudgetIdParamSchema.safeParse({ budgetId });
              if (!validation.success) {
                presentToast({
                  message: 'Invalid budget ID. Please try again.',
                  duration: 3000,
                  color: 'danger',
                });
                setAdding(false);
                return;
              }

              await budgetTrackerService.addPublicBudget(validation.data.budgetId);

              // Reload budgets to include the newly added one
              await budgetTrackerService.loadBudgets();

              presentToast({
                message: 'Budget added to your list!',
                duration: 3000,
                color: 'success',
                icon: checkmarkCircle,
              });

              // Redirect to budgets page
              history.push(ROUTES.BUDGET_TRACKER_BUDGETS);
            } catch (err) {
              console.error('Error adding public budget:', err);
              presentToast({
                message: 'Failed to add budget. Please try again.',
                duration: 3000,
                color: 'danger',
              });
            } finally {
              setAdding(false);
            }
          }
        }
      ]
    });
  };

  const handleViewBudgets = () => {
    history.push(ROUTES.BUDGET_TRACKER_BUDGETS);
  };

  if (loading) {
    return (
      <IonPage>
        <AppHeader />
        <IonContent>
          <div className="public-budget-loading">
            <IonSpinner />
            <p>Loading public budget...</p>
          </div>
        </IonContent>
      </IonPage>
    );
  }

  if (error || !budget) {
    return (
      <IonPage>
        <AppHeader />
        <IonContent>
          <div className="public-budget-error">
            <IonIcon icon={lockClosedOutline} />
            <h2>Budget Not Available</h2>
            <p>{error || 'This budget could not be loaded.'}</p>
            <IonButton onClick={() => history.push(ROUTES.BUDGET_TRACKER_BUDGETS)}>
              Go to My Budgets
            </IonButton>
          </div>
        </IonContent>
      </IonPage>
    );
  }

  return (
    <IonPage>
      <AppHeader />
      <IonContent className="public-budget-view">
        <div className="public-budget-container">
          <IonCard className="budget-info-card">
            <IonCardHeader>
              <div className="public-badge">
                <IonIcon icon={globeOutline} />
                <span>Public Budget</span>
              </div>
              <IonCardTitle>{budget.nm}</IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              {budget.ai && (
                <div className="budget-details">
                  <div className="detail-row">
                    <IonNote>This budget was created with AI assistance</IonNote>
                  </div>
                </div>
              )}

              <div className="action-section">
                {hasAlreadyAdded ? (
                  <>
                    <div className="already-added">
                      <IonIcon icon={checkmarkCircle} />
                      <p>You've already added this budget to your list.</p>
                    </div>
                    <IonButton expand="block" onClick={handleViewBudgets}>
                      View My Budgets
                    </IonButton>
                  </>
                ) : (
                  <div className="add-prompt">
                    <p>
                      Would you like to add this public budget to your list?
                      You'll be able to view all the budget items and categories (read-only).
                    </p>
                    <IonButton
                      expand="block"
                      color="primary"
                      onClick={handleAddBudget}
                      disabled={adding}
                    >
                      {adding ? (
                        <>
                          <IonSpinner name="crescent" style={{ marginRight: '8px' }} />
                          Adding...
                        </>
                      ) : (
                        'Add to My Budgets'
                      )}
                    </IonButton>
                    <IonButton
                      expand="block"
                      fill="outline"
                      onClick={handleViewBudgets}
                      disabled={adding}
                    >
                      View My Budgets
                    </IonButton>
                  </div>
                )}
              </div>

              <div className="info-note">
                <IonNote>
                  <strong>Note:</strong> Public budgets are view-only.
                  You won't be able to make changes to this budget.
                </IonNote>
              </div>
            </IonCardContent>
          </IonCard>
        </div>
      </IonContent>
    </IonPage>
  );
};

export default PublicBudgetView;
