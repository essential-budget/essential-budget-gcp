import React from 'react';
import {
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonCardSubtitle,
  IonItem,
  IonLabel,
  IonButtons,
  IonButton,
  IonIcon,
  IonNote,
  IonAccordion,
  IonAccordionGroup,
} from '@ionic/react';
import { 
  alertCircle, 
  warning, 
  informationCircle,
  notifications 
} from 'ionicons/icons';

interface DiscrepancyNotification {
  itemId: string;
  itemName: string;
  severity: 'low' | 'medium' | 'high';
  type: 'amount' | 'date' | 'frequency' | 'multiple';
  message: string;
  actionRequired: string;
  affectedTransactions?: number[];
}

interface DiscrepancyNotificationsProps {
  notifications: DiscrepancyNotification[];
  onUpdateBudget: (itemId: string) => void;
  onDismiss: (itemId: string) => void;
  onDismissAll: () => void;
}

const DiscrepancyNotifications: React.FC<DiscrepancyNotificationsProps> = ({
  notifications,
  onUpdateBudget,
  onDismiss,
  onDismissAll
}) => {
  // Group notifications by severity
  const highSeverity = notifications.filter(n => n.severity === 'high');
  const mediumSeverity = notifications.filter(n => n.severity === 'medium');
  const lowSeverity = notifications.filter(n => n.severity === 'low');

  return (
    <IonCard className="discrepancy-notifications">
      <IonCardHeader>
        <IonCardTitle>
          <IonIcon icon={alertCircle} color="warning" />
          {' '}Budget Accuracy Alerts ({notifications.length})
        </IonCardTitle>
        <IonCardSubtitle>
          AI detected differences between your budget and actual transactions
        </IonCardSubtitle>
      </IonCardHeader>

      <IonCardContent>
        {/* High severity alerts - shown prominently */}
        {highSeverity.length > 0 && (
          <div className="severity-group high" style={{ marginBottom: '16px' }}>
            <h3 style={{ color: 'var(--ion-color-danger)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <IonIcon icon={alertCircle} color="danger" />
              Immediate Attention Required
            </h3>
            {highSeverity.map(notification => (
              <IonItem key={notification.itemId} className="notification-item">
                <IonLabel>
                  <h2>{notification.itemName}</h2>
                  <p className="notification-message">{notification.message}</p>
                  <p className="action-required">
                    <strong>Action: </strong>{notification.actionRequired}
                  </p>
                </IonLabel>
                <IonButtons slot="end">
                  <IonButton
                    color="primary"
                    onClick={() => onUpdateBudget(notification.itemId)}
                  >
                    Update
                  </IonButton>
                  <IonButton
                    color="medium"
                    fill="clear"
                    onClick={() => onDismiss(notification.itemId)}
                  >
                    Dismiss
                  </IonButton>
                </IonButtons>
              </IonItem>
            ))}
          </div>
        )}

        {/* Medium severity alerts */}
        {mediumSeverity.length > 0 && (
          <div className="severity-group medium" style={{ marginBottom: '16px' }}>
            <h3 style={{ color: 'var(--ion-color-warning)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <IonIcon icon={warning} color="warning" />
              Recommended Updates
            </h3>
            {mediumSeverity.map(notification => (
              <IonItem key={notification.itemId} className="notification-item">
                <IonLabel>
                  <h3>{notification.itemName}</h3>
                  <p>{notification.message}</p>
                  <IonNote>{notification.actionRequired}</IonNote>
                </IonLabel>
                <IonButtons slot="end">
                  <IonButton
                    size="small"
                    onClick={() => onUpdateBudget(notification.itemId)}
                  >
                    Update
                  </IonButton>
                  <IonButton
                    size="small"
                    fill="clear"
                    color="medium"
                    onClick={() => onDismiss(notification.itemId)}
                  >
                    Dismiss
                  </IonButton>
                </IonButtons>
              </IonItem>
            ))}
          </div>
        )}

        {/* Low severity alerts - collapsible */}
        {lowSeverity.length > 0 && (
          <IonAccordionGroup>
            <IonAccordion value="low-severity">
              <IonItem slot="header">
                <IonLabel>
                  <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <IonIcon icon={informationCircle} color="medium" />
                    Minor Adjustments ({lowSeverity.length})
                  </h3>
                </IonLabel>
              </IonItem>
              <div slot="content" className="ion-padding">
                {lowSeverity.map(notification => (
                  <IonItem key={notification.itemId}>
                    <IonLabel>
                      <p><strong>{notification.itemName}</strong></p>
                      <p>{notification.message}</p>
                    </IonLabel>
                    <IonButton
                      slot="end"
                      size="small"
                      fill="clear"
                      onClick={() => onUpdateBudget(notification.itemId)}
                    >
                      Review
                    </IonButton>
                  </IonItem>
                ))}
              </div>
            </IonAccordion>
          </IonAccordionGroup>
        )}

        {/* Summary and bulk actions */}
        <IonItem lines="none" className="summary-actions">
          <IonLabel>
            <p>
              {highSeverity.length} critical, {mediumSeverity.length} recommended, {lowSeverity.length} minor
            </p>
          </IonLabel>
          <IonButtons slot="end">
            {notifications.length > 3 && (
              <IonButton fill="clear" onClick={onDismissAll}>
                Dismiss All
              </IonButton>
            )}
          </IonButtons>
        </IonItem>
      </IonCardContent>
    </IonCard>
  );
};

export default DiscrepancyNotifications;