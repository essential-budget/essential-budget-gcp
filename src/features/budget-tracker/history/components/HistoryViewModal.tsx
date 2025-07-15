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
  IonSegment,
  IonSegmentButton,
} from '@ionic/react';
import { arrowUndoOutline, repeat } from 'ionicons/icons';
import {
  HistoryItem,
  Item,
  Account,
  Category,
} from '@/features/budget-tracker/types';
import { Icon } from '@/core/components/Icon';
import { useTheme } from '@/core/features/app/App';
import { formatScheduleSummary } from '@/features/budget-tracker/utils/ScheduleUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { format } from 'date-fns';
import './HistoryViewModal.scss';

interface HistoryViewModalProps {
  isOpen: boolean;
  onClose: () => void;
  historyItem?: HistoryItem;
  parentItem?: Item; // Parent item for the second tab
  accounts: Account[]; // Current accounts for icon/color lookup
  categories: Category[]; // Current categories for icon/color lookup
  onUndoSuccess?: () => void; // Callback for when undo operation succeeds
}

const HistoryViewModal: React.FC<HistoryViewModalProps> = ({
  isOpen,
  onClose,
  historyItem,
  parentItem,
  accounts,
  categories,
  onUndoSuccess,
}) => {
  const { currency, budgetTrackerService } = useApp();
  const { isDark } = useTheme();

  const [activeTab, setActiveTab] = useState<'history' | 'item'>('history');

  // Helper functions to lookup account and category data by ID
  const getAccountById = (id?: string): Account | undefined => {
    if (!id) return undefined;
    return accounts.find((account) => account.id === id);
  };

  const getCategoryById = (id?: string): Category | undefined => {
    if (!id) return undefined;
    return categories.find((category) => category.id === id);
  };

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
      setActiveTab('history');
      setUndoValidation(null);
      setIsValidating(false);
      validateUndo();
    } else if (!isOpen) {
      // Clear state when modal closes
      setActiveTab('history');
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
      const validation =
        await budgetTrackerService.canUndoHistoryItem(historyItem);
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
      title="Event History"
      cancelButtonText="Close"
    >
      <IonContent className="history-view-modal">
        {/* Tab Navigation */}
        <IonSegment
          value={activeTab}
          onIonChange={(e) =>
            setActiveTab(e.detail.value as 'history' | 'item')
          }
          style={{ margin: '16px' }}
        >
          <IonSegmentButton value="history">
            <IonLabel>{getStatusDisplay(historyItem.sts)} Event</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="item">
            <IonLabel>Parent Item</IonLabel>
          </IonSegmentButton>
        </IonSegment>

        {/* Event History Tab */}
        {activeTab === 'history' && (
          <>
            <IonList inset={true}>
              {/* Item Name */}
              <IonItem className="item-name">
                <IonLabel>
                  <p>{historyItem.nm}</p>
                </IonLabel>
              </IonItem>

              {/* Account */}
              {historyItem.actNm && (
                <IonItem lines="full">
                  <div slot="start" className="icon-container">
                    <Icon
                      icon={
                        parentItem?.account?.icn ??
                        getAccountById(historyItem.actId)?.icn ??
                        'Landmark'
                      }
                      color={
                        parentItem?.account?.clr ??
                        getAccountById(historyItem.actId)?.clr ??
                        (isDark ? 'white' : 'black')
                      }
                      backgroundColor={
                        parentItem?.account?.bg ??
                        getAccountById(historyItem.actId)?.bg ??
                        'transparent'
                      }
                      border={
                        !!(
                          parentItem?.account?.icn ??
                          getAccountById(historyItem.actId)?.icn
                        )
                      }
                    />
                  </div>
                  <IonLabel>
                    <p>{historyItem.actNm}</p>
                  </IonLabel>
                </IonItem>
              )}

              {/* Category */}
              {historyItem.catNm && (
                <IonItem lines="full">
                  <div slot="start" className="icon-container">
                    <Icon
                      icon={
                        parentItem?.category?.icn ??
                        getCategoryById(historyItem.catId)?.icn ??
                        'FolderKanban'
                      }
                      color={
                        parentItem?.category?.clr ??
                        getCategoryById(historyItem.catId)?.clr ??
                        (isDark ? 'white' : 'black')
                      }
                      backgroundColor={
                        parentItem?.category?.bg ??
                        getCategoryById(historyItem.catId)?.bg ??
                        'transparent'
                      }
                      border={
                        !!(
                          parentItem?.category?.icn ??
                          getCategoryById(historyItem.catId)?.icn
                        )
                      }
                    />
                  </div>
                  <IonLabel>
                    <p>{historyItem.catNm}</p>
                  </IonLabel>
                </IonItem>
              )}

              <IonItem>
                <IonLabel position="stacked">Amount</IonLabel>
                <IonText>
                  {NumberUtils.formatCurrency(historyItem.amt, currency)}
                </IonText>
              </IonItem>

              {/* <IonItem>
                <IonLabel position="stacked">Status</IonLabel>
                <IonText>{getStatusDisplay(historyItem.sts)}</IonText>
              </IonItem> */}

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

            {/* Undo Section - Only in Event History tab */}
            {(isValidating || (!undoValidation && isOpen && historyItem)) && (
              <IonList inset={true}>
                <IonItem>
                  <div style={{ marginTop: '8px', width: '100%' }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                      }}
                    >
                      <IonSpinner name="crescent" />
                      <IonText color="medium">
                        Checking undo eligibility...
                      </IonText>
                    </div>
                  </div>
                </IonItem>
              </IonList>
            )}

            {!isValidating && undoValidation?.canUndo && (
              <IonList inset={true}>
                <IonItem>
                  <div
                    style={{
                      margin: '0 auto',
                      display: 'block',
                      textAlign: 'center',
                    }}
                  >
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
                          {historyItem.sts === 'D'
                            ? 'Undo Deletion'
                            : 'Undo Resolution'}
                        </>
                      )}
                    </IonButton>
                  </div>
                </IonItem>
              </IonList>
            )}

            {!isValidating && undoValidation && !undoValidation.canUndo && (
              <IonList inset={true}>
                <IonItem>
                  <div style={{ marginTop: '8px', width: '100%' }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '8px',
                      }}
                    >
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

            {!isValidating && !undoValidation && (
              <IonList inset={true}>
                <IonItem>
                  <div style={{ marginTop: '8px', width: '100%' }}>
                    <IonText color="medium">
                      Unable to check undo status
                    </IonText>
                  </div>
                </IonItem>
              </IonList>
            )}
          </>
        )}

        {/* Parent Item Tab */}
        {activeTab === 'item' && parentItem && (
          <>
            {/* Main item information */}
            <IonList inset={true}>
              {/* TODO: Create a separate component in core/components for information notes like this. */}
              <p className="info-note">
                This shows current item information. The details may differ if
                the event had changes when it was{' '}
                {historyItem.sts === 'R' ? 'resolved' : 'deleted'}, or if the
                item has been updated since then.
              </p>
              {/* Item Name */}
              <IonItem className="item-name">
                <IonLabel>
                  <p>{parentItem.nm}</p>
                </IonLabel>
              </IonItem>

              {/* Account */}
              <IonItem lines="full">
                <div slot="start" className="icon-container">
                  <Icon
                    icon={parentItem.account?.icn ?? 'Landmark'}
                    color={
                      parentItem.account?.clr ?? (isDark ? 'white' : 'black')
                    }
                    backgroundColor={parentItem.account?.bg ?? 'transparent'}
                    border={!!parentItem.account?.icn}
                  />
                </div>
                <IonLabel>
                  <p>{parentItem.account?.nm || 'Unknown'}</p>
                </IonLabel>
              </IonItem>

              {/* Category */}
              <IonItem lines="full">
                <div slot="start" className="icon-container">
                  <Icon
                    icon={parentItem.category?.icn ?? 'FolderKanban'}
                    color={
                      parentItem.category?.clr ?? (isDark ? 'white' : 'black')
                    }
                    backgroundColor={parentItem.category?.bg ?? 'transparent'}
                    border={!!parentItem.category?.icn}
                  />
                </div>
                <IonLabel>
                  <p>{parentItem.category?.nm || 'Unknown'}</p>
                </IonLabel>
              </IonItem>

              {/* Schedules */}
              {parentItem.sch && parentItem.sch.length > 0 && (
                <>
                  <IonItem lines="none">
                    <div slot="start" className="icon-container">
                      <IonIcon
                        icon={repeat}
                        style={{
                          fontSize: '20px',
                          color: 'var(--ion-color-medium)',
                        }}
                      />
                    </div>
                    <IonLabel>
                      <h3>Schedules</h3>
                    </IonLabel>
                  </IonItem>

                  {parentItem.sch.map((schedule, index) => (
                    <IonItem key={index} className="schedule-item">
                      <IonLabel>
                        <p>
                          {formatScheduleSummary(schedule, currency, index)}
                        </p>
                      </IonLabel>
                    </IonItem>
                  ))}
                </>
              )}

              {/* Notes if present */}
              {parentItem.des && (
                <IonItem lines="none">
                  <IonLabel>
                    <h3>Notes</h3>
                    <p>{parentItem.des}</p>
                  </IonLabel>
                </IonItem>
              )}
            </IonList>
          </>
        )}

        {/* No parent item found */}
        {activeTab === 'item' && !parentItem && (
          <IonList inset={true}>
            <IonItem>
              <IonLabel>
                <h2>The parent item no longer exists.</h2>
              </IonLabel>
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
