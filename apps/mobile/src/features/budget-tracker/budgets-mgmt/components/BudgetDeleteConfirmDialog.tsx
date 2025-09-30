import React from 'react';
import {
  IonContent,
  IonText,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonChip,
  IonButton,
} from '@ionic/react';
import {
  warning,
  trash,
  folderOpen,
  pricetagsOutline,
  calendarOutline,
  timeOutline,
  alertCircle,
  cloudDownloadOutline,
} from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

interface BudgetDeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  budget: Budget;
}

const BudgetDeleteConfirmDialog: React.FC<BudgetDeleteConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  budget,
}) => {
  const handleConfirm = () => {
    onConfirm();
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Confirm Deletion"
      cancelButtonText="Cancel"
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning Header with Icon */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              marginBottom: '20px',
              padding: '16px',
              backgroundColor: 'rgba(235, 68, 90, 0.1)',
              borderRadius: '8px',
              border: '1px solid rgba(235, 68, 90, 0.2)',
            }}
          >
            <IonIcon
              icon={warning}
              color="danger"
              style={{ fontSize: '32px' }}
            />
            <div style={{ flex: 1 }}>
              <IonText color="danger">
                <h4 style={{ margin: 0, fontWeight: 600 }}>Delete Budget</h4>
              </IonText>
              <IonText color="medium">
                <p style={{ margin: '4px 0 0 0', fontSize: '14px' }}>
                  You are about to delete budget "{budget.nm}"
                </p>
              </IonText>
            </div>
          </div>

          {/* What will be deleted */}
          <div style={{ marginBottom: '20px' }}>
            <IonText color="dark">
              <h5 style={{ marginBottom: '12px' }}>
                The following data will be permanently deleted:
              </h5>
            </IonText>

            <IonList lines="none" style={{ background: 'transparent' }}>
              <IonItem
                style={{
                  '--background': 'transparent',
                  '--padding-start': '0',
                }}
              >
                <IonIcon icon={folderOpen} color="medium" slot="start" />
                <IonLabel>
                  <strong>Accounts</strong>
                  <br />
                  <IonNote>All checking, savings, and credit accounts</IonNote>
                </IonLabel>
              </IonItem>

              <IonItem
                style={{
                  '--background': 'transparent',
                  '--padding-start': '0',
                }}
              >
                <IonIcon icon={pricetagsOutline} color="medium" slot="start" />
                <IonLabel>
                  <strong>Categories</strong>
                  <br />
                  <IonNote>Income and expense categories</IonNote>
                </IonLabel>
              </IonItem>

              <IonItem
                style={{
                  '--background': 'transparent',
                  '--padding-start': '0',
                }}
              >
                <IonIcon icon={calendarOutline} color="medium" slot="start" />
                <IonLabel>
                  <strong>Items & Schedules</strong>
                  <br />
                  <IonNote>All income, bills, and scheduled events</IonNote>
                </IonLabel>
              </IonItem>

              <IonItem
                style={{
                  '--background': 'transparent',
                  '--padding-start': '0',
                }}
              >
                <IonIcon icon={timeOutline} color="medium" slot="start" />
                <IonLabel>
                  <strong>History</strong>
                  <br />
                  <IonNote>Resolved and deleted event records</IonNote>
                </IonLabel>
              </IonItem>
            </IonList>
          </div>

          {/* Backup Reminder */}
          <div
            style={{
              padding: '12px',
              backgroundColor: 'rgba(33, 150, 243, 0.1)',
              borderRadius: '8px',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '8px',
              border: '1px solid rgba(33, 150, 243, 0.2)',
              marginBottom: '20px',
            }}
          >
            <IonIcon
              icon={cloudDownloadOutline}
              color="primary"
              style={{ fontSize: '20px', marginTop: '2px' }}
            />
            <div>
              <IonText color="dark">
                <strong>Want to save this budget?</strong>
              </IonText>
              <br />
              <IonText color="medium">
                <small>
                  You can create a backup before deleting by using the Backup
                  icon in the toolbar.
                </small>
              </IonText>
            </div>
          </div>

          {/* Confirm Delete Button */}
          <IonButton
            expand="block"
            color="danger"
            onClick={handleConfirm}
            style={{ marginTop: '10px' }}
          >
            <IonIcon icon={trash} slot="start" />
            Confirm Delete
          </IonButton>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default BudgetDeleteConfirmDialog;
