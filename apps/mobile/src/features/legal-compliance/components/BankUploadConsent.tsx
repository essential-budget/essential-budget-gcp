import { useState, useEffect, useMemo } from 'react';
import {
  IonModal,
  IonContent,
  IonButton,
  IonItem,
  IonLabel,
  IonText,
} from '@ionic/react';
import { closeOutline } from 'ionicons/icons';
import { EBCheckbox } from '@/core/components/EBCheckbox';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { LegalText } from '@/core/components/LegalText';
import { auth } from '@/core/config/firebase-config';
import { ConsentManager } from '../services/ConsentManager';
import { StorageUtils } from '@/core/utils/StorageUtils';

interface BankUploadConsentProps {
  isOpen: boolean;
  onAccept: () => void;
  onDecline: () => void;
}

export const BankUploadConsent: React.FC<BankUploadConsentProps> = ({
  isOpen,
  onAccept,
  onDecline,
}) => {
  const [agreed, setAgreed] = useState(false);
  const [loading, setLoading] = useState(false);

  // Check if user has already consented
  useEffect(() => {
    const checkExistingConsent = async () => {
      if (auth.currentUser) {
        const hasConsent = await ConsentManager.hasBankUploadConsent();
        if (hasConsent) {
          onAccept();
        }
      }
    };

    if (isOpen) {
      checkExistingConsent();
    }
  }, [isOpen, onAccept]);

  const handleAccept = async () => {
    if (!auth.currentUser) {
      return;
    }

    setLoading(true);
    try {
      // Record consent
      await ConsentManager.recordBankUploadConsent();

      // Also store in Capacitor Preferences for quick checks
      await StorageUtils.set('bankUploadConsent', 'true');
      await StorageUtils.set('bankUploadConsentDate', Date.now().toString());

      onAccept();
    } catch (error) {
      console.error('Error recording bank upload consent:', error);
    } finally {
      setLoading(false);
    }
  };

  const rightItems = useMemo(
    (): EBToolbarItem[] => [
      {
        id: 'cancel',
        icon: closeOutline,
        label: 'Cancel',
        onClick: onDecline,
      },
    ],
    [onDecline],
  );

  return (
    <IonModal isOpen={isOpen}>
      <EBToolbar title="Bank Data Upload Agreement" rightItems={rightItems} />

      <IonContent className="ion-padding">
        <div className="ion-padding-bottom">
          <IonText>
            <h3>Important Information</h3>
            <p>
              Before uploading bank statements or transaction data, please
              review and accept the following:
            </p>
          </IonText>
        </div>

        <IonItem lines="none">
          <IonLabel className="ion-text-wrap">
            <LegalText>
              <ul style={{ paddingLeft: '20px' }}>
                <li style={{ marginBottom: '10px' }}>
                  <strong>AI Analysis:</strong> Your data will be analyzed using
                  AI technology which may contain errors. Always verify
                  AI-generated suggestions before making financial decisions.
                </li>
                <li style={{ marginBottom: '10px' }}>
                  <strong>Data Processing:</strong> Your uploaded data is
                  processed temporarily for analysis and is immediately deleted
                  after processing. We do not store your bank statements or raw
                  transaction data.
                </li>
                <li style={{ marginBottom: '10px' }}>
                  <strong>Data Ownership:</strong> You confirm that you are
                  uploading your own financial data and have the right to use it
                  in this application.
                </li>
                <li style={{ marginBottom: '10px' }}>
                  <strong>Not Financial Advice:</strong> The analysis and
                  suggestions provided are for informational purposes only and
                  should not be considered as financial, investment, or
                  professional advice.
                </li>
                <li style={{ marginBottom: '10px' }}>
                  <strong>Security:</strong> While we use industry-standard
                  security measures, you acknowledge the inherent risks of
                  uploading financial data online.
                </li>
              </ul>
            </LegalText>
          </IonLabel>
        </IonItem>

        <div className="ion-padding-vertical">
          <IonItem lines="none">
            <EBCheckbox
              slot="start"
              checked={agreed}
              onIonChange={(e) => setAgreed(e.detail.checked)}
            />
            <IonLabel className="ion-text-wrap">
              <LegalText>
                <strong>
                  I understand and accept these terms. I confirm that I am
                  uploading my own financial data and understand that AI
                  analysis may contain errors.
                </strong>
              </LegalText>
            </IonLabel>
          </IonItem>
        </div>

        <div className="ion-padding">
          <IonButton
            expand="block"
            disabled={!agreed || loading}
            onClick={handleAccept}
          >
            {loading ? 'Recording Consent...' : 'Continue with Upload'}
          </IonButton>

          <IonButton
            expand="block"
            fill="clear"
            onClick={onDecline}
            disabled={loading}
          >
            Cancel
          </IonButton>
        </div>

        <div className="ion-padding-horizontal">
          <IonText color="medium">
            <small>
              This consent will be recorded in your account. You can review your
              consent history in your account settings.
            </small>
          </IonText>
        </div>
      </IonContent>
    </IonModal>
  );
};
