import React from 'react';
import { IonContent, IonText, IonIcon, IonItem, IonLabel, IonList, IonNote, IonChip } from '@ionic/react';
import { warning, trash, folderOpen, pricetagsOutline, calendarOutline, timeOutline, alertCircle } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { Budget } from '@/features/budget-tracker/types';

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
      onSave={handleConfirm}
      title="Confirm Deletion"
      saveButtonText="Delete"
      saveButtonColor="danger"
      isSaving={false}
      cancelButtonText="Cancel"
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning Header with Icon */}
          <div style={{ 
            display: 'flex', 
            alignItems: 'center', 
            gap: '12px',
            marginBottom: '20px',
            padding: '16px',
            backgroundColor: 'rgba(235, 68, 90, 0.1)',
            borderRadius: '8px',
            border: '1px solid rgba(235, 68, 90, 0.2)'
          }}>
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
              <h5 style={{ marginBottom: '12px' }}>The following data will be permanently deleted:</h5>
            </IonText>
            
            <IonList lines="none" style={{ background: 'transparent' }}>
              <IonItem style={{ '--background': 'transparent', '--padding-start': '0' }}>
                <IonIcon icon={folderOpen} color="medium" slot="start" />
                <IonLabel>
                  <strong>Accounts</strong>
                  <br />
                  <IonNote>All checking, savings, and credit accounts</IonNote>
                </IonLabel>
              </IonItem>
              
              <IonItem style={{ '--background': 'transparent', '--padding-start': '0' }}>
                <IonIcon icon={pricetagsOutline} color="medium" slot="start" />
                <IonLabel>
                  <strong>Categories</strong>
                  <br />
                  <IonNote>Income and expense categories</IonNote>
                </IonLabel>
              </IonItem>
              
              <IonItem style={{ '--background': 'transparent', '--padding-start': '0' }}>
                <IonIcon icon={calendarOutline} color="medium" slot="start" />
                <IonLabel>
                  <strong>Items & Schedules</strong>
                  <br />
                  <IonNote>All income, bills, and scheduled events</IonNote>
                </IonLabel>
              </IonItem>
              
              <IonItem style={{ '--background': 'transparent', '--padding-start': '0' }}>
                <IonIcon icon={timeOutline} color="medium" slot="start" />
                <IonLabel>
                  <strong>History</strong>
                  <br />
                  <IonNote>Resolved and deleted event records</IonNote>
                </IonLabel>
              </IonItem>
            </IonList>
          </div>

          {/* Final Warning */}
          <div style={{ 
            padding: '12px',
            backgroundColor: 'rgba(255, 193, 7, 0.1)',
            borderRadius: '8px',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '8px',
            border: '1px solid rgba(255, 193, 7, 0.2)'
          }}>
            <IonIcon 
              icon={alertCircle} 
              color="warning" 
              style={{ fontSize: '20px', marginTop: '2px' }}
            />
            <div>
              <IonText color="dark">
                <strong>This action cannot be undone</strong>
              </IonText>
              <br />
              <IonText color="medium">
                <small>Once deleted, this budget and all its data cannot be recovered.</small>
              </IonText>
            </div>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default BudgetDeleteConfirmDialog;
