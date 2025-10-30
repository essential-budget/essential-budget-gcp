import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonModal,
  IonTitle,
  IonToolbar,
} from '@ionic/react';
import { warningOutline } from 'ionicons/icons';
import { useHistory } from 'react-router-dom';
import styles from './HistoryLimitWarningModal.module.scss';

interface HistoryLimitWarningModalProps {
  isOpen: boolean;
  historyCount: number;
  historyLimit: number;
  onDismiss: () => void;
  onDismissForever: () => void;
}

export const HistoryLimitWarningModal: React.FC<HistoryLimitWarningModalProps> = ({
  isOpen,
  historyCount,
  historyLimit,
  onDismiss,
  onDismissForever,
}) => {
  const history = useHistory();

  const handleUpgrade = () => {
    onDismiss();
    history.push('/account');
  };

  return (
    <IonModal isOpen={isOpen} onDidDismiss={onDismiss} className={styles.modal}>
      <IonHeader>
        <IonToolbar>
          <IonTitle>History Storage Limit</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={onDismiss}>Close</IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className={styles.content}>
        <div className={styles.container}>
          <div className={styles.iconContainer}>
            <IonIcon icon={warningOutline} className={styles.warningIcon} />
          </div>

          <h2 className={styles.title}>History Storage Limit Approaching</h2>

          <p className={styles.message}>
            You're approaching your free tier history limit of {historyLimit.toLocaleString()} records.
          </p>

          <div className={styles.infoBox}>
            <h3>What happens when you reach the limit:</h3>
            <ul>
              <li>Your oldest history records will be automatically deleted</li>
              <li>New resolved/deleted items will still be added to history</li>
              <li>You'll always keep your most recent {historyLimit.toLocaleString()} history records</li>
            </ul>
          </div>

          <div className={styles.currentCount}>
            Current history count: <strong>{historyCount.toLocaleString()}/{historyLimit.toLocaleString()}</strong>
          </div>

          <div className={styles.premiumBox}>
            <h3>Upgrade to Premium for:</h3>
            <ul>
              <li>5 years of history storage</li>
              <li>Advanced features &amp; priority support</li>
            </ul>
          </div>

          <div className={styles.actions}>
            <IonButton expand="block" color="primary" onClick={handleUpgrade}>
              Upgrade to Premium
            </IonButton>
            <IonButton expand="block" fill="outline" onClick={onDismissForever}>
              Don't Show Again
            </IonButton>
          </div>
        </div>
      </IonContent>
    </IonModal>
  );
};
