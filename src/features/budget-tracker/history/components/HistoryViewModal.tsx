import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonText,
  IonButton,
  IonIcon,
  IonAlert,
  IonSpinner,
} from '@ionic/react';
import { arrowUndoOutline, informationCircleOutline } from 'ionicons/icons';
import { HistoryItem } from '@/features/budget-tracker/types';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { format } from 'date-fns';

interface HistoryViewModalProps {
  isOpen: boolean;
  onClose: () => void;
  historyItem?: HistoryItem;
  onUndoSuccess?: () => void; // Callback for when undo operation succeeds
}

const HistoryViewModal: React.FC<HistoryViewModalProps> = ({
  isOpen,
  onClose,
  historyItem,
  onUndoSuccess,
}) => {
  const { currency, budgetTrackerService } = useApp();
  
  const [undoValidation, setUndoValidation] = useState<{
    canUndo: boolean;
    reason?: string;
  } | null>(null);
  const [isValidating, setIsValidating] = useState(false);
  const [isUndoing, setIsUndoing] = useState(false);
  const [showUndoAlert, setShowUndoAlert] = useState(false);

  // Validate undo eligibility when modal opens or history item changes
  useEffect(() => {
    if (isOpen && historyItem) {
      // Reset state when modal opens
      setUndoValidation(null);
      setIsValidating(false);
      validateUndo();
    } else if (!isOpen) {
      // Clear state when modal closes
      setUndoValidation(null);
      setIsValidating(false);
      setIsUndoing(false);
      setShowUndoAlert(false);
    }
  }, [isOpen, historyItem]);

  const validateUndo = async () => {
    if (!historyItem) return;
    
    setIsValidating(true);
    try {
      const validation = await budgetTrackerService.canUndoHistoryItem(historyItem);
      setUndoValidation(validation);
    } catch (error) {
      setUndoValidation({
        canUndo: false,
        reason: 'Error checking undo eligibility',
      });
    } finally {
      setIsValidating(false);
    }
  };

  const handleUndoConfirm = async () => {
    if (!historyItem) return;
    
    setIsUndoing(true);
    try {
      await budgetTrackerService.undoHistoryItem(historyItem);
      onUndoSuccess?.(); // Notify parent of successful undo
      onClose(); // Close modal after successful undo
    } catch (error) {
      // Error is handled by the service
      console.error('Undo failed:', error);
    } finally {
      setIsUndoing(false);
      setShowUndoAlert(false);
    }
  };

  if (!historyItem) {
    return null;
  }

  const formatDate = (timestamp: any) => {
    if (!timestamp) return 'N/A';
    try {
      const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
      return format(date, 'MMM dd, yyyy');
    } catch (error) {
      return 'Invalid Date';
    }
  };

  const getStatusDisplay = (status: string) => {
    switch (status) {
      case 'paid':
      case 'P':
        return 'Paid';
      case 'resolved':
      case 'R':
        return 'Resolved';
      case 'deleted':
      case 'D':
        return 'Deleted';
      case 'pending':
        return 'Pending';
      case 'overdue':
        return 'Overdue';
      default:
        return status || 'Unknown';
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="View History Item"
    >
      <IonContent>
        <IonList inset={true}>
          <IonItem>
            <IonLabel position="stacked">Item Name</IonLabel>
            <IonText>{historyItem.nm}</IonText>
          </IonItem>

          {historyItem.catNm && (
            <IonItem>
              <IonLabel position="stacked">Category</IonLabel>
              <IonText>{historyItem.catNm}</IonText>
            </IonItem>
          )}

          {historyItem.actNm && (
            <IonItem>
              <IonLabel position="stacked">Account</IonLabel>
              <IonText>{historyItem.actNm}</IonText>
            </IonItem>
          )}

          <IonItem>
            <IonLabel position="stacked">Amount</IonLabel>
            <IonText>
              {NumberUtils.formatCurrency(historyItem.amt, currency)}
            </IonText>
          </IonItem>

          <IonItem>
            <IonLabel position="stacked">Status</IonLabel>
            <IonText>{getStatusDisplay(historyItem.sts)}</IonText>
          </IonItem>

          <IonItem>
            <IonLabel position="stacked">Due Date</IonLabel>
            <IonText>{formatDate(historyItem.due)}</IonText>
          </IonItem>

          {historyItem.pd && (
            <IonItem>
              <IonLabel position="stacked">Paid Date</IonLabel>
              <IonText>{formatDate(historyItem.pd)}</IonText>
            </IonItem>
          )}

          <IonItem>
            <IonLabel position="stacked">
              {historyItem.sts === 'D' ? 'Deleted Date' : 'Resolved Date'}
            </IonLabel>
            <IonText>{formatDate(historyItem.dt)}</IonText>
          </IonItem>

          <IonItem>
            <IonLabel position="stacked">Notes</IonLabel>
            <div style={{ marginTop: '8px' }}>
              <IonText>{historyItem.des || ''}</IonText>
            </div>
          </IonItem>
        </IonList>

        {/* Undo Section - Show loading state immediately */}
        {(isValidating || (!undoValidation && isOpen && historyItem)) && (
          <IonList inset={true}>
            <IonItem>
              <IonLabel position="stacked">Undo Action</IonLabel>
              <div style={{ marginTop: '8px', width: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <IonSpinner name="crescent" />
                  <IonText color="medium">Checking undo eligibility...</IonText>
                </div>
              </div>
            </IonItem>
          </IonList>
        )}

        {/* Show button when undo is available */}
        {!isValidating && undoValidation?.canUndo && (
          <IonList inset={true}>
            <IonItem>
              <div style={{ margin: '0 auto', display: 'block', textAlign: 'center' }}>
                <IonButton
                  fill="clear"
                  color="danger"
                  size="default"
                  disabled={isUndoing}
                  onClick={() => setShowUndoAlert(true)}
                >
                  {isUndoing ? (
                    <>
                      <IonSpinner name="crescent" slot="start" />
                      Undoing...
                    </>
                  ) : (
                    <>
                      <IonIcon icon={arrowUndoOutline} slot="start" />
                      {historyItem.sts === 'D' ? 'Undo Deletion' : 'Undo Resolution'}
                    </>
                  )}
                </IonButton>
              </div>
            </IonItem>
          </IonList>
        )}

        {/* Show informational message only when undo is NOT available */}
        {!isValidating && undoValidation && !undoValidation.canUndo && (
          <IonList inset={true}>
            <IonItem>
              <IonLabel position="stacked">Undo Action</IonLabel>
              <div style={{ marginTop: '8px', width: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                  <IonIcon
                    icon={informationCircleOutline}
                    color="medium"
                    style={{ marginTop: '2px', flexShrink: 0 }}
                  />
                  <div>
                    <IonText color="medium">
                      <strong>Cannot undo:</strong> {undoValidation.reason}
                    </IonText>
                  </div>
                </div>
              </div>
            </IonItem>
          </IonList>
        )}

        {/* Fallback for unknown state */}
        {!isValidating && !undoValidation && (
          <IonList inset={true}>
            <IonItem>
              <IonLabel position="stacked">Undo Action</IonLabel>
              <div style={{ marginTop: '8px', width: '100%' }}>
                <IonText color="medium">Unable to check undo status</IonText>
              </div>
            </IonItem>
          </IonList>
        )}
      </IonContent>

      {/* Undo Confirmation Alert */}
      <IonAlert
        isOpen={showUndoAlert}
        onDidDismiss={() => setShowUndoAlert(false)}
        header="Confirm Undo"
        message={
          historyItem.sts === 'D'
            ? `Are you sure you want to undo the deletion of "${historyItem.nm}"? This will restore the item to the planner.`
            : `Are you sure you want to undo the resolution of "${historyItem.nm}"? This will reverse the account balance change and restore the item to the planner.`
        }
        buttons={[
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: 'Undo',
            role: 'confirm',
            handler: handleUndoConfirm,
          },
        ]}
      />
    </StandardModalLayout>
  );
};

export default HistoryViewModal;