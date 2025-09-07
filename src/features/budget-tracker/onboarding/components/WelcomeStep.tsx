import React from 'react';
import {
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonButton,
  IonIcon,
  IonList,
  IonItem,
  IonLabel,
} from '@ionic/react';
import { sparkles, copy, create, checkmark } from 'ionicons/icons';

interface WelcomeStepProps {
  onContinue: () => void;
  onSkip: () => void;
}

const WelcomeStep: React.FC<WelcomeStepProps> = ({ onContinue, onSkip }) => {
  return (
    <div className="welcome-step">
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>
            <IonIcon icon={sparkles} color="primary" /> AI-Powered Budget Setup
          </IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <p className="intro-text">
            Get started with your budget in minutes! Use AI to generate a personalized budget plan
            based on your income and expenses.
          </p>

          <h3>How it works:</h3>
          <IonList>
            <IonItem lines="none">
              <IonIcon icon={create} slot="start" color="primary" />
              <IonLabel>
                <h3>1. Tell us about your finances</h3>
                <p>Share your income, expenses, and goals</p>
              </IonLabel>
            </IonItem>
            <IonItem lines="none">
              <IonIcon icon={copy} slot="start" color="primary" />
              <IonLabel>
                <h3>2. Copy the AI prompt</h3>
                <p>We'll generate a prompt for ChatGPT, Claude, or Gemini</p>
              </IonLabel>
            </IonItem>
            <IonItem lines="none">
              <IonIcon icon={checkmark} slot="start" color="primary" />
              <IonLabel>
                <h3>3. Import your budget</h3>
                <p>Paste the AI response and we'll create your budget</p>
              </IonLabel>
            </IonItem>
          </IonList>

          <div className="benefits">
            <h3>Benefits:</h3>
            <ul>
              <li>Free - use your own AI assistant</li>
              <li>Private - your data stays with you</li>
              <li>Customized - tailored to your needs</li>
              <li>Quick - setup in under 5 minutes</li>
            </ul>
          </div>

          <div className="button-group">
            <IonButton expand="block" onClick={onContinue} color="primary">
              Get Started
            </IonButton>
            <IonButton expand="block" fill="clear" onClick={onSkip}>
              Set up manually instead
            </IonButton>
          </div>
        </IonCardContent>
      </IonCard>
    </div>
  );
};

export default WelcomeStep;