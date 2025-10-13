import { useCallback, useEffect, useState } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonButton,
  IonIcon,
  IonLabel,
  IonNote,
  IonSpinner,
  IonToggle,
  useIonToast,
  useIonAlert,
} from '@ionic/react';
import {
  trashOutline,
  personAddOutline,
  checkmarkCircle,
} from 'ionicons/icons';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';
import type {
  BudgetShareResponse,
  PermissionLevel,
} from '@my-eb-app/shared/schemas';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FormError from '@/core/components/FormError';
import FieldLabel from '@/core/components/FieldLabel';
import InfoPopover from '@/core/components/InfoPopover';
import { useApp } from '@/core/features/app/contexts/AppContext';
import './BudgetSharingModal.scss';

interface BudgetSharingModalProps {
  isOpen: boolean;
  budget: Budget | null;
  onClose: () => void;
}

interface NewShareForm {
  email: string;
  permission: PermissionLevel;
}

export const BudgetSharingModal: React.FC<BudgetSharingModalProps> = ({
  isOpen,
  budget,
  onClose,
}) => {
  const [shares, setShares] = useState<BudgetShareResponse[]>([]);
  const [newShare, setNewShare] = useState<NewShareForm>({
    email: '',
    permission: 'view',
  });
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [shareVisibility, setShareVisibility] = useState(false);
  const [presentToast] = useIonToast();
  const [presentAlert] = useIonAlert();
  const { budgetTrackerService } = useApp();

  // Load shares when modal opens
  const loadShares = useCallback(async () => {
    if (!budget?.id || !isOpen) return;

    setIsLoading(true);
    setError(null);

    try {
      const budgetShares = await budgetTrackerService.getBudgetShares(
        budget.id,
      );
      setShares(budgetShares);
    } catch (err) {
      console.error('Failed to load budget shares:', err);
      setError('Failed to load budget shares');
      presentToast({
        message: 'Failed to load budget shares',
        duration: 3000,
        color: 'danger',
      });
    } finally {
      setIsLoading(false);
    }
  }, [budget?.id, isOpen, budgetTrackerService, presentToast]);

  // Initialize when modal opens
  useEffect(() => {
    if (isOpen && budget) {
      loadShares();
      // Initialize shareVisibility from budget when modal opens
      const initialValue = (budget as any).shrVis || false;
      setShareVisibility(initialValue);
    } else {
      // Reset form when modal closes
      setNewShare({ email: '', permission: 'view' });
      setTouched(false);
      setError(null);
    }
  }, [isOpen, budget?.id, loadShares]);

  const validateEmail = (email: string): boolean => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  };

  const handleShareBudget = async () => {
    setTouched(true);

    if (!newShare.email.trim() || !validateEmail(newShare.email.trim())) {
      setError('Please enter a valid email address');
      return;
    }

    if (!budget?.id) return;

    setIsSaving(true);
    setError(null);

    try {
      await budgetTrackerService.shareBudget(
        budget.id,
        newShare.email.trim(),
        newShare.permission,
      );

      presentToast({
        message: `Budget shared with ${newShare.email}`,
        duration: 2000,
        color: 'success',
      });

      // Reset form
      setNewShare({ email: '', permission: 'view' });
      setTouched(false);

      // Reload shares
      await loadShares();
    } catch (err: any) {
      console.error('Failed to share budget:', err);
      const errorMessage = err?.message || 'Failed to share budget';
      setError(errorMessage);
      presentToast({
        message: errorMessage,
        duration: 3000,
        color: 'danger',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleUpdatePermission = async (
    share: BudgetShareResponse,
    newPermission: PermissionLevel,
  ) => {
    if (!budget?.id || !share.shared_with_user_id) return;

    try {
      await budgetTrackerService.updateSharePermission(
        budget.id,
        share.shared_with_user_id,
        newPermission,
      );

      presentToast({
        message: 'Permission updated',
        duration: 2000,
        color: 'success',
      });

      // Reload shares
      await loadShares();
    } catch (err: any) {
      console.error('Failed to update permission:', err);
      presentToast({
        message: err?.message || 'Failed to update permission',
        duration: 3000,
        color: 'danger',
      });
    }
  };

  const handleRevokeShare = async (share: BudgetShareResponse) => {
    if (!budget?.id || !share.shared_with_user_id) return;

    presentAlert({
      header: 'Revoke Access',
      message: `Remove access for ${share.shared_with_email}?`,
      buttons: [
        {
          text: 'Cancel',
          role: 'cancel',
        },
        {
          text: 'Revoke',
          role: 'destructive',
          handler: async () => {
            try {
              await budgetTrackerService.revokeShare(
                budget.id,
                share.shared_with_user_id!,
              );

              presentToast({
                message: 'Access revoked',
                duration: 2000,
                color: 'success',
              });

              // Reload shares
              await loadShares();
            } catch (err: any) {
              console.error('Failed to revoke share:', err);
              presentToast({
                message: err?.message || 'Failed to revoke access',
                duration: 3000,
                color: 'danger',
              });
            }
          },
        },
      ],
    });
  };

  const handleToggleShareVisibility = async (enabled: boolean) => {
    if (!budget?.id) return;

    // Optimistically update UI immediately
    setShareVisibility(enabled);

    try {
      // Update the budget with the new shrVis value
      const updatedBudget = {
        ...budget,
        shrVis: enabled,
      } as any;

      await budgetTrackerService.saveBudget(updatedBudget);

      // Reload budgets to ensure the store has the updated value
      // This is important so when the modal reopens, it shows the correct state
      await budgetTrackerService.loadBudgets();

      presentToast({
        message: enabled
          ? 'Full sharing details now visible to all'
          : 'Sharing details now limited to owners only',
        duration: 2000,
        color: 'success',
      });
    } catch (err: any) {
      console.error('Failed to update sharing visibility:', err);
      // Revert on error
      setShareVisibility(!enabled);
      presentToast({
        message: err?.message || 'Failed to update visibility setting',
        duration: 3000,
        color: 'danger',
      });
    }
  };

  const getPermissionLabel = (permission: PermissionLevel): string => {
    switch (permission) {
      case 'view':
        return 'View Only';
      case 'edit':
        return 'Can Edit';
      case 'owner':
        return 'Owner';
      default:
        return permission;
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={`Share "${budget?.nm || 'Budget'}"`}
      cancelButtonText="Cancel"
      saveButtonText="Done"
      onSave={onClose}
    >
      <IonContent className="budget-sharing-modal">
        <div className="sharing-container">
          {/* Add New Share Section */}
          <div className="add-share-section">
            <h3 className="section-title">Add People</h3>
            <IonList lines="full">
              <IonItem>
                <FieldLabel label="Email Address" />
                <IonInput
                  type="email"
                  placeholder="user@example.com"
                  value={newShare.email}
                  onIonInput={(e) => {
                    setNewShare({ ...newShare, email: e.detail.value || '' });
                    setError(null);
                  }}
                  onIonBlur={() => setTouched(true)}
                  disabled={isSaving}
                />
              </IonItem>

              <IonItem>
                <FieldLabel label="Permission" />
                <IonSelect
                  value={newShare.permission}
                  onIonChange={(e) =>
                    setNewShare({ ...newShare, permission: e.detail.value })
                  }
                  disabled={isSaving}
                >
                  <IonSelectOption value="view">View Only</IonSelectOption>
                  <IonSelectOption value="edit">Can Edit</IonSelectOption>
                  <IonSelectOption value="owner">Owner</IonSelectOption>
                </IonSelect>
              </IonItem>
            </IonList>

            {touched && error && <FormError message={error} />}

            <div className="button-container">
              <IonButton
                expand="block"
                onClick={handleShareBudget}
                disabled={isSaving || !newShare.email.trim()}
              >
                {isSaving ? (
                  <>
                    <IonSpinner name="crescent" />
                    <span style={{ marginLeft: '8px' }}>Sharing...</span>
                  </>
                ) : (
                  <>
                    <IonIcon slot="start" icon={personAddOutline} />
                    Share Budget
                  </>
                )}
              </IonButton>
            </div>
          </div>

          {/* Current Shares Section */}
          <div className="current-shares-section">
            <h3 className="section-title">
              People with Access {shares.length > 0 && `(${shares.length})`}
            </h3>

            {isLoading ? (
              <div className="loading-container">
                <IonSpinner />
                <p>Loading shares...</p>
              </div>
            ) : shares.length === 0 ? (
              <div className="empty-state">
                <IonNote>No one else has access to this budget yet.</IonNote>
              </div>
            ) : (
              <IonList lines="full">
                {shares.map((share) => (
                  <IonItem key={share.id} className="share-item">
                    <IonLabel className="share-details">
                      <div className="share-user-info">
                        <h3>{share.user_name || share.shared_with_email}</h3>
                        {share.user_name && (
                          <IonNote>{share.shared_with_email}</IonNote>
                        )}
                      </div>

                      <div className="share-status">
                        {!share.accepted_at && (
                          <IonNote color="warning" className="pending-badge">
                            PENDING
                          </IonNote>
                        )}
                        {share.accepted_at && (
                          <IonIcon
                            icon={checkmarkCircle}
                            color="success"
                            className="accepted-icon"
                          />
                        )}
                      </div>
                    </IonLabel>

                    <div className="share-actions" slot="end">
                      <IonSelect
                        value={share.permission}
                        onIonChange={(e) =>
                          handleUpdatePermission(share, e.detail.value)
                        }
                        interface="popover"
                        className="permission-select"
                      >
                        <IonSelectOption value="view">
                          View Only
                        </IonSelectOption>
                        <IonSelectOption value="edit">Can Edit</IonSelectOption>
                        <IonSelectOption value="owner">Owner</IonSelectOption>
                      </IonSelect>

                      <IonButton
                        fill="clear"
                        color="danger"
                        onClick={() => handleRevokeShare(share)}
                      >
                        <IonIcon slot="icon-only" icon={trashOutline} />
                      </IonButton>
                    </div>
                  </IonItem>
                ))}
              </IonList>
            )}
          </div>

          {/* Sharing Visibility Toggle */}
          {budget?.perm === 'owner' && (
            <div className="sharing-visibility-section">
              <IonList lines="full">
                <IonItem>
                  <IonLabel>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginRight: '16px' }}>
                      <h3>Show Full Sharing Details</h3>
                      <InfoPopover
                        content="Allow all shared users to see the complete list of who has access. When disabled (default), editors and viewers only see who shared with them."
                        triggerId="share-visibility-info"
                        iconSize={20}
                      />
                    </div>
                  </IonLabel>
                  <IonToggle
                    slot="end"
                    checked={shareVisibility}
                    onIonChange={(e) =>
                      handleToggleShareVisibility(e.detail.checked)
                    }
                  />
                </IonItem>
              </IonList>
            </div>
          )}

          {/* Permission Info */}
          <div className="permission-info">
            <IonNote>
              <strong>Permission Levels:</strong>
              <ul>
                <li>
                  <strong>View Only:</strong> Can view budget data
                </li>
                <li>
                  <strong>Can Edit:</strong> Can view and modify budget data
                </li>
                <li>
                  <strong>Owner:</strong> Can edit, delete and share the budget
                  with others
                </li>
              </ul>
            </IonNote>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};
