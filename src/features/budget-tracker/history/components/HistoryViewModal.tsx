import React from 'react';
import {
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonText,
} from '@ionic/react';
import { HistoryItem } from '@/features/budget-tracker/types';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { format } from 'date-fns';

interface HistoryViewModalProps {
  isOpen: boolean;
  onClose: () => void;
  historyItem?: HistoryItem;
}

const HistoryViewModal: React.FC<HistoryViewModalProps> = ({
  isOpen,
  onClose,
  historyItem,
}) => {
  const { currency } = useApp();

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
            <IonLabel position="stacked">Resolved Date</IonLabel>
            <IonText>{formatDate(historyItem.dt)}</IonText>
          </IonItem>

          <IonItem>
            <IonLabel position="stacked">Notes</IonLabel>
            <div style={{ marginTop: '8px' }}>
              <IonText>{historyItem.des || ''}</IonText>
            </div>
          </IonItem>
        </IonList>
      </IonContent>
    </StandardModalLayout>
  );
};

export default HistoryViewModal;