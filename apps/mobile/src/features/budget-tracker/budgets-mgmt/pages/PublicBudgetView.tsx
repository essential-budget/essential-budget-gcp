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
  IonTextarea,
  useIonAlert,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useApiRequest } from '@/core/hooks/useApiRequest';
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
import { UGCConsentBoundary } from '@/core/components/UGCConsentBoundary';
import { useUGCConsent } from '@/core/hooks/useUGCConsent';
import { ROUTES } from '@/core/features/app/Routes';
import {
  BudgetIdParamSchema,
  PublicBudgetDetails,
} from '@my-eb-app/shared/schemas';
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
  const { status: ugcConsentStatus, retry: retryUGCConsent } = useUGCConsent();
  const history = useHistory();
  const [presentAlert] = useIonAlert();
  const { presentError } = useAppToast();
  const { request } = useApiRequest();

  const [loading, setLoading] = useState(true);
  const [budget, setBudget] = useState<PublicBudgetDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [hasAlreadyAdded, setHasAlreadyAdded] = useState(false);
  const [showReportForm, setShowReportForm] = useState(false);
  const [selectedReason, setSelectedReason] = useState<FlagReason | null>(null);
  const [reportComment, setReportComment] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);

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

  useEffect(() => {
    if (!user || !budget) return;
    let cancelled = false;
    void budgetTrackerService
      .hasAddedPublicBudget(budget.id)
      .then((hasAdded) => {
        if (!cancelled) setHasAlreadyAdded(hasAdded);
      })
      .catch(() => {
        if (!cancelled) setHasAlreadyAdded(false);
      });
    return () => {
      cancelled = true;
    };
  }, [budget, budgetTrackerService, user]);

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
      const budgetData = await budgetTrackerService.getPublicBudget(
        validation.data.budgetId,
      );

      if (!budgetData) {
        setError('This budget is not available or is not public.');
        return;
      }

      setBudget(budgetData);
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
        message:
          'Please login or create an account to add this public budget to your list.',
        buttons: [
          { text: 'Cancel', role: 'cancel' },
          {
            text: 'Login',
            handler: () => {
              // The login page reads `redirect` and returns here after sign-in.
              history.push(
                `${ROUTES.LOGIN}?redirect=${encodeURIComponent(window.location.pathname)}`,
              );
            },
          },
        ],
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
          handler: () => {
            // Validate budget ID before sending to backend
            const validation = BudgetIdParamSchema.safeParse({ budgetId });
            if (!validation.success) {
              presentError('Invalid budget ID', 'add budget');
              return;
            }

            setAdding(true);
            request(
              async () => {
                await budgetTrackerService.addPublicBudget(
                  validation.data.budgetId,
                );
                await budgetTrackerService.loadBudgets();
              },
              {
                context: 'add budget',
                successMessage: 'Budget added to your list!',
                onSuccess: () => history.push(ROUTES.BUDGET_TRACKER_BUDGETS),
                onSettled: () => setAdding(false),
              },
            );
          },
        },
      ],
    });
  };

  const handleViewBudgets = () => {
    history.push(ROUTES.BUDGET_TRACKER_BUDGETS);
  };

  const handleSubmitReport = async () => {
    if (!selectedReason || !budget) return;
    // The backend requires a comment when the reason is Other.
    const comment =
      selectedReason === 'other'
        ? reportComment.trim() || undefined
        : undefined;
    if (selectedReason === 'other' && !comment) return;
    setSubmittingReport(true);
    await request(
      (opts) =>
        notificationApi.flagBudget(budget.id, selectedReason, comment, opts),
      {
        context: 'report budget',
        successMessage: 'Budget reported. The owner has been blocked.',
        onSuccess: () => history.push(ROUTES.BUDGET_TRACKER_BUDGETS),
        onSettled: () => setSubmittingReport(false),
      },
    );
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
            <IonButton
              onClick={() => history.push(ROUTES.BUDGET_TRACKER_BUDGETS)}
            >
              Go to My Budgets
            </IonButton>
          </div>
        </IonContent>
      </IonPage>
    );
  }

  if (!user) {
    return (
      <IonPage>
        <AppHeader />
        <IonContent className="public-budget-view">
          <div className="public-budget-error">
            <Icon ionIcon={lockClosedOutline} />
            <h2>Sign In Required</h2>
            <p>
              Sign in to review community content and view this public budget.
            </p>
            <IonButton
              onClick={() =>
                history.push(
                  `${ROUTES.LOGIN}?redirect=${encodeURIComponent(window.location.pathname)}`,
                )
              }
            >
              Sign In
            </IonButton>
          </div>
        </IonContent>
      </IonPage>
    );
  }

  if (ugcConsentStatus !== 'accepted') {
    return (
      <IonPage>
        <AppHeader />
        <IonContent className="public-budget-view">
          <UGCConsentBoundary
            status={ugcConsentStatus}
            onRetry={retryUGCConsent}
          />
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
                    {(Object.keys(FlagReasonLabels) as FlagReason[]).map(
                      (reason) => (
                        <IonItem
                          key={reason}
                          lines="full"
                          button
                          onClick={() =>
                            !submittingReport && setSelectedReason(reason)
                          }
                        >
                          <IonRadio
                            slot="start"
                            value={reason}
                            disabled={submittingReport}
                          />
                          <IonLabel>{FlagReasonLabels[reason]}</IonLabel>
                        </IonItem>
                      ),
                    )}
                  </IonRadioGroup>
                </IonList>
                {selectedReason === 'other' && (
                  <IonItem lines="full">
                    <IonTextarea
                      label="Tell us what's wrong"
                      labelPlacement="stacked"
                      placeholder="Describe the problem"
                      value={reportComment}
                      autoGrow
                      maxlength={1000}
                      disabled={submittingReport}
                      onIonInput={(e) => setReportComment(e.detail.value ?? '')}
                    />
                  </IonItem>
                )}
                <div className="report-actions">
                  <IonButton
                    expand="block"
                    fill="outline"
                    color="medium"
                    onClick={() => {
                      setShowReportForm(false);
                      setSelectedReason(null);
                      setReportComment('');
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
                    disabled={
                      !selectedReason ||
                      submittingReport ||
                      (selectedReason === 'other' && !reportComment.trim())
                    }
                  >
                    {submittingReport ? (
                      <IonSpinner name="dots" />
                    ) : (
                      'Report Budget'
                    )}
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
                      ? 'This budget is in your list. You can view all flows and categories.'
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
                  <IonNote>
                    View-only access. You cannot edit this budget.
                  </IonNote>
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
