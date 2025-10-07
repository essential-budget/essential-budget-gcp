import React from 'react';
import {
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonItem,
  IonLabel,
  IonButton,
  IonRow,
  IonCol,
  IonBadge,
  IonIcon,
} from '@ionic/react';
import { alertCircle } from 'ionicons/icons';
import { Item } from '@my-eb-app/shared';

interface ScheduleAlignment {
  itemId: string;
  itemName: string;
  currentSchedule: {
    amount: number;
    frequency: string;
    nextDate: string;
  };
  detectedPattern: {
    amount: number;
    frequency: string;
    suggestedDate: string;
    transactionIndices: number[];
  };
  confidence: number;
  recommendation: string;
}

interface ScheduleAlignmentAlertProps {
  alignments: ScheduleAlignment[];
  onAccept: (itemId: string, updates: Partial<Item>) => void;
  onDismiss: (itemId: string) => void;
}

const ScheduleAlignmentAlert: React.FC<ScheduleAlignmentAlertProps> = ({
  alignments,
  onAccept,
  onDismiss,
}) => {
  const formatDate = (dateStr: string): string => {
    try {
      return new Date(dateStr).toLocaleDateString();
    } catch {
      return dateStr;
    }
  };

  const formatFrequency = (freq: string): string => {
    return freq.charAt(0).toUpperCase() + freq.slice(1);
  };

  return (
    <IonCard className="schedule-alignment-alert">
      <IonCardHeader>
        <IonCardTitle
          style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
        >
          <IonIcon icon={alertCircle} color="warning" />
          Schedule Discrepancies Detected
        </IonCardTitle>
      </IonCardHeader>
      <IonCardContent>
        <p>
          We noticed some of your budget items don't match recent transactions:
        </p>

        {alignments.map((alignment) => (
          <IonCard
            key={alignment.itemId}
            className="alignment-item"
            style={{ marginTop: '16px' }}
          >
            <IonCardContent>
              <h4>{alignment.itemName}</h4>

              {/* Amount discrepancy */}
              {alignment.currentSchedule.amount !==
                alignment.detectedPattern.amount && (
                <IonItem lines="none">
                  <IonLabel>
                    <p style={{ fontWeight: 'bold' }}>
                      Amount Difference Detected
                    </p>
                    <p className="ion-text-wrap">
                      Current: ${alignment.currentSchedule.amount.toFixed(2)}
                      <br />
                      Recent transactions: $
                      {alignment.detectedPattern.amount.toFixed(2)}
                    </p>
                  </IonLabel>
                </IonItem>
              )}

              {/* Frequency discrepancy */}
              {alignment.currentSchedule.frequency !==
                alignment.detectedPattern.frequency && (
                <IonItem lines="none">
                  <IonLabel>
                    <p style={{ fontWeight: 'bold' }}>
                      Frequency Change Detected
                    </p>
                    <p className="ion-text-wrap">
                      Current:{' '}
                      {formatFrequency(alignment.currentSchedule.frequency)}
                      <br />
                      Pattern detected:{' '}
                      {formatFrequency(alignment.detectedPattern.frequency)}
                    </p>
                  </IonLabel>
                </IonItem>
              )}

              {/* Date discrepancy */}
              {alignment.currentSchedule.nextDate !==
                alignment.detectedPattern.suggestedDate && (
                <IonItem lines="none">
                  <IonLabel>
                    <p style={{ fontWeight: 'bold' }}>
                      Schedule Shift Detected
                    </p>
                    <p className="ion-text-wrap">
                      Expected: {formatDate(alignment.currentSchedule.nextDate)}
                      <br />
                      Based on recent:{' '}
                      {formatDate(alignment.detectedPattern.suggestedDate)}
                    </p>
                  </IonLabel>
                </IonItem>
              )}

              {/* Confidence indicator */}
              <IonItem lines="none">
                <IonLabel>Confidence</IonLabel>
                <IonBadge
                  color={alignment.confidence > 80 ? 'success' : 'warning'}
                >
                  {alignment.confidence}%
                </IonBadge>
              </IonItem>

              {/* Recommendation */}
              {alignment.recommendation && (
                <IonItem lines="none">
                  <IonLabel>
                    <p
                      style={{
                        fontStyle: 'italic',
                        color: 'var(--ion-color-medium)',
                      }}
                    >
                      {alignment.recommendation}
                    </p>
                  </IonLabel>
                </IonItem>
              )}

              {/* Source transactions count */}
              <IonItem lines="none">
                <IonLabel>
                  <p
                    style={{
                      fontSize: '0.9em',
                      color: 'var(--ion-color-medium)',
                    }}
                  >
                    Based on{' '}
                    {alignment.detectedPattern.transactionIndices.length} recent
                    transactions
                  </p>
                </IonLabel>
              </IonItem>

              {/* Action buttons */}
              <IonRow style={{ marginTop: '16px' }}>
                <IonCol>
                  <IonButton
                    expand="block"
                    onClick={() => {
                      const updates: any = {};

                      // Only update fields that have changed
                      if (
                        alignment.currentSchedule.amount !==
                        alignment.detectedPattern.amount
                      ) {
                        // Would need to update the schedule amount
                        updates.scheduleAmount =
                          alignment.detectedPattern.amount;
                      }

                      if (
                        alignment.currentSchedule.frequency !==
                        alignment.detectedPattern.frequency
                      ) {
                        updates.frequency = alignment.detectedPattern.frequency;
                      }

                      if (
                        alignment.currentSchedule.nextDate !==
                        alignment.detectedPattern.suggestedDate
                      ) {
                        updates.nextDate =
                          alignment.detectedPattern.suggestedDate;
                      }

                      onAccept(alignment.itemId, updates);
                    }}
                  >
                    Update Schedule
                  </IonButton>
                </IonCol>
                <IonCol>
                  <IonButton
                    expand="block"
                    fill="outline"
                    onClick={() => onDismiss(alignment.itemId)}
                  >
                    Keep Current
                  </IonButton>
                </IonCol>
              </IonRow>
            </IonCardContent>
          </IonCard>
        ))}
      </IonCardContent>
    </IonCard>
  );
};

export default ScheduleAlignmentAlert;
