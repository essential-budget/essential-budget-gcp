import React, { useEffect, useState } from 'react';
import {
  IonPage,
  IonContent,
  IonButton,
  IonNote,
  IonSpinner,
  IonList,
  IonItem,
  IonLabel,
  IonRadio,
  IonRadioGroup,
  useIonAlert,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { useAppToast } from '@/core/hooks/useAppToast';
import {
  addOutline,
  calendarOutline,
  checkmarkCircle,
  flagOutline,
  globeOutline,
  listOutline,
  lockClosedOutline,
  personOutline,
  sparklesOutline,
} from 'ionicons/icons';
import { useHistory, useParams } from 'react-router';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { notificationApi } from '@/services/api/entities/NotificationApiService';
import type { FlagReason } from '@my-eb-app/shared/schemas';
import { FlagReasonLabels } from '@my-eb-app/shared/schemas';
import { UGCConsentInline } from '@/core/components/UGCConsentInline';
import { ugcConsentApi } from '@/services/api/entities/UGCConsentApiService';
import { ROUTES } from '@/core/features/app/Routes';
import { BudgetIdParamSchema, PublicBudgetDetails } from '@my-eb-app/shared/schemas';
import './PublicBudgetView.scss';

/** Format a date as "Dec 15, 2025" */
function formatPublishDate(isoDate: string | null): string | null {
  if (!isoDate) return null;
  try {
    const date = new Date(isoDate);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return null;
  }
}

interface PublicBudgetViewParams {
  budgetId: string;
}

const PublicBudgetView: React.FC = () => {
  const { budgetId } = useParams<PublicBudgetViewParams>();
  const { budgetTrackerService } = useApp();
  const { user } = useAuth();
  const history = useHistory();
  const [presentAlert] = useIonAlert();
  const { present: presentToast } = useAppToast();

  const [loading, setLoading] = useState(true);
  const [budget, setBudget] = useState<PublicBudgetDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [hasAlreadyAdded, setHasAlreadyAdded] = useState(false);
  const [showReportForm, setShowReportForm] = useState(false);
  const [selectedReason, setSelectedReason] = useState<FlagReason | null>(null);
  const [submittingReport, setSubmittingReport] = useState(false);
  // UGC consent state: null = checking, true = consented, false = not consented
  const [hasUGCConsent, setHasUGCConsent] = useState<boolean | null>(null);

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

      // Check UGC consent (required for viewing public budgets)
      const hasConsent = await ugcConsentApi.checkConsent();
      setHasUGCConsent(hasConsent);

      // If user is authenticated, check if they've already added this budget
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

  const handleUGCConsentAccepted = () => {
    setHasUGCConsent(true);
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

  const handleSubmitReport = async () => {
    if (!selectedReason || !budget) return;
    setSubmittingReport(true);
    try {
      await notificationApi.flagBudget(budget.id, selectedReason);
      presentToast({
        message: 'Budget reported. The owner has been blocked.',
        duration: 4000,
        color: 'success',
      });
      history.push(ROUTES.BUDGET_TRACKER_BUDGETS);
    } catch (err) {
      console.error('[PublicBudgetView] Failed to flag budget:', err);
      presentToast({
        message: err instanceof Error ? err.message : 'Failed to report budget',
        duration: 4000,
        color: 'danger',
      });
    } finally {
      setSubmittingReport(false);
    }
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
            <Icon ionIcon={lockClosedOutline} />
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

  // Show UGC consent inline if not yet accepted
  if (hasUGCConsent === null) {
    return (
      <IonPage>
        <AppHeader />
        <IonContent className="public-budget-view">
          <div className="public-budget-loading">
            <IonSpinner />
            <p>Loading...</p>
          </div>
        </IonContent>
      </IonPage>
    );
  }

  if (hasUGCConsent === false) {
    return (
      <IonPage>
        <AppHeader />
        <IonContent className="public-budget-view">
          <UGCConsentInline onAccept={handleUGCConsentAccepted} />
        </IonContent>
      </IonPage>
    );
  }

  return (
    <IonPage>
      <AppHeader />
      <IonContent className="public-budget-view">
        <div className="public-budget-container">
          <div className="budget-card">
            {showReportForm ? (
              <div className="inline-report-form">
                <div className="report-header">
                  <Icon ionIcon={flagOutline} className="report-icon" />
                  <h2>Report Budget</h2>
                </div>
                <p className="report-prompt">
                  Why are you reporting &quot;{budget.nm}&quot;?
                </p>
                <IonList>
                  <IonRadioGroup
                    value={selectedReason}
                    onIonChange={(e) => setSelectedReason(e.detail.value)}
                  >
                    {(Object.keys(FlagReasonLabels) as FlagReason[]).map((reason) => (
                      <IonItem
                        key={reason}
                        lines="full"
                        button
                        onClick={() => !submittingReport && setSelectedReason(reason)}
                      >
                        <IonRadio slot="start" value={reason} disabled={submittingReport} />
                        <IonLabel>{FlagReasonLabels[reason]}</IonLabel>
                      </IonItem>
                    ))}
                  </IonRadioGroup>
                </IonList>
                <div className="report-actions">
                  <IonButton
                    expand="block"
                    fill="outline"
                    color="medium"
                    onClick={() => {
                      setShowReportForm(false);
                      setSelectedReason(null);
                    }}
                    disabled={submittingReport}
                  >
                    Cancel
                  </IonButton>
                  <IonButton
                    expand="block"
                    fill="solid"
                    color="danger"
                    onClick={handleSubmitReport}
                    disabled={!selectedReason || submittingReport}
                  >
                    {submittingReport ? <IonSpinner name="dots" /> : 'Report Budget'}
                  </IonButton>
                </div>
              </div>
            ) : (
              <>
                {/* Header with icon */}
                <div className="card-header">
                  <div className="budget-icon-container">
                    <Icon ionIcon={globeOutline} className="budget-icon" />
                  </div>
                  <div className="public-badge">
                    <Icon ionIcon={globeOutline} />
                    <span>Public Budget</span>
                  </div>
                </div>

                {/* Budget name */}
                <h1 className="budget-name">{budget.nm}</h1>

                {/* Metadata row: author and date */}
                <div className="budget-metadata">
                  {budget.ownerUsername && (
                    <div className="metadata-item">
                      <Icon ionIcon={personOutline} />
                      <span>@{budget.ownerUsername}</span>
                    </div>
                  )}
                  {budget.madePublicAt && (
                    <div className="metadata-item">
                      <Icon ionIcon={calendarOutline} />
                      <span>{formatPublishDate(budget.madePublicAt)}</span>
                    </div>
                  )}
                </div>

                {/* AI badge if applicable */}
                {budget.ai && (
                  <div className="ai-badge">
                    <Icon ionIcon={sparklesOutline} />
                    <span>Created with AI</span>
                  </div>
                )}

                {/* Description */}
                <p className="budget-description">
                  {budget.isOwner
                    ? 'This is your public budget. Others can view and add it to their list.'
                    : hasAlreadyAdded
                      ? 'This budget is in your list. You can view all items and categories.'
                      : 'Add this budget to your list to view it in read-only mode.'}
                </p>

                {/* Action section */}
                <div className="action-section">
                  {budget.isOwner ? (
                    <div className="owner-section">
                      <div className="owner-indicator">
                        <Icon ionIcon={checkmarkCircle} />
                        <span>You own this budget</span>
                      </div>
                      <IonButton
                        className="action-button"
                        expand="block"
                        onClick={handleViewBudgets}
                      >
                        <Icon slot="start" ionIcon={listOutline} />
                        View My Budgets
                      </IonButton>
                    </div>
                  ) : hasAlreadyAdded ? (
                    <div className="already-added-section">
                      <div className="success-indicator">
                        <Icon ionIcon={checkmarkCircle} />
                        <span>Already in your budgets</span>
                      </div>
                      <IonButton
                        className="action-button"
                        expand="block"
                        onClick={handleViewBudgets}
                      >
                        <Icon slot="start" ionIcon={listOutline} />
                        View My Budgets
                      </IonButton>
                    </div>
                  ) : (
                    <div className="add-section">
                      <IonButton
                        className="action-button primary-action"
                        expand="block"
                        color="primary"
                        onClick={handleAddBudget}
                        disabled={adding}
                      >
                        {adding ? (
                          <>
                            <IonSpinner name="crescent" />
                            <span>Adding...</span>
                          </>
                        ) : (
                          <>
                            <Icon slot="start" ionIcon={addOutline} />
                            Add to My Budgets
                          </>
                        )}
                      </IonButton>
                      <IonButton
                        className="action-button secondary-action"
                        expand="block"
                        fill="outline"
                        onClick={handleViewBudgets}
                        disabled={adding}
                      >
                        <Icon slot="start" ionIcon={listOutline} />
                        View My Budgets
                      </IonButton>
                    </div>
                  )}
                </div>

                {/* Footer note */}
                <div className="footer-note">
                  <IonNote>View-only access. You cannot edit this budget.</IonNote>
                </div>

                {/* Report button */}
                <IonButton
                  className="report-button"
                  fill="clear"
                  color="medium"
                  size="small"
                  onClick={() => setShowReportForm(true)}
                >
                  <Icon slot="start" ionIcon={flagOutline} />
                  Report
                </IonButton>
              </>
            )}
          </div>
        </div>
      </IonContent>
    </IonPage>
  );
};

export default PublicBudgetView;
