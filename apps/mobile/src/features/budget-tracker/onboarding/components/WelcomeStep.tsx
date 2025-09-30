import React, { useEffect, useState } from 'react';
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
  IonBadge,
} from '@ionic/react';
import {
  sparkles,
  copy,
  create,
  checkmark,
  chatbubbles,
  lockClosed,
} from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useHistory } from 'react-router-dom';
import { ROUTES } from '@/core/features/app/Routes';
import type { User } from '@my-eb-app/shared/types/budget-tracker';

interface WelcomeStepProps {
  onContinue: () => void;
  onSkip: () => void;
}

const WelcomeStep: React.FC<WelcomeStepProps> = ({ onContinue, onSkip }) => {
  const history = useHistory();
  const { budgetTrackerService } = useApp();
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(setUser);
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  const isPremium = user?.subscription?.status === 'premium';

  const handleUpgrade = () => {
    history.push(ROUTES.USER_SUBSCRIPTION);
  };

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
            Get started with your budget in minutes! Use AI to generate a
            personalized budget plan based on your income and expenses.
          </p>

          <h3>How it works:</h3>
          <IonList>
            {isPremium ? (
              <>
                <IonItem lines="none">
                  <IonIcon icon={chatbubbles} slot="start" color="primary" />
                  <IonLabel>
                    <h3>1. Chat with integrated AI</h3>
                    <p>
                      Our AI will ask about your finances and help create your
                      budget
                    </p>
                    <IonBadge color="warning">Premium</IonBadge>
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonIcon icon={checkmark} slot="start" color="primary" />
                  <IonLabel>
                    <h3>2. Review and save</h3>
                    <p>Review the AI-generated budget and save it</p>
                  </IonLabel>
                </IonItem>
              </>
            ) : (
              <>
                <IonItem lines="none">
                  <IonIcon icon={copy} slot="start" color="primary" />
                  <IonLabel>
                    <h3>1. Copy our AI prompt</h3>
                    <p>
                      Get a prompt that tells the AI to ask about your finances
                    </p>
                    <IonBadge color="success">Free</IonBadge>
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonIcon icon={chatbubbles} slot="start" color="primary" />
                  <IonLabel>
                    <h3>2. Chat with your AI</h3>
                    <p>
                      Paste into Gemini 2.5 Pro (recommended) or Claude Opus 4.1
                      and answer its questions
                    </p>
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonIcon icon={checkmark} slot="start" color="primary" />
                  <IonLabel>
                    <h3>3. Import your budget</h3>
                    <p>
                      Copy the AI's response and paste it here to create your
                      budget
                    </p>
                  </IonLabel>
                </IonItem>
              </>
            )}
          </IonList>

          {isPremium ? (
            <div className="benefits">
              <h3>Benefits:</h3>
              <ul>
                <li>
                  <strong>Integrated AI</strong> - No copy/paste needed
                </li>
                <li>
                  <strong>Instant</strong> - Get results in seconds
                </li>
                <li>
                  <strong>Smart analysis</strong> - Advanced transaction
                  categorization
                </li>
                <li>
                  <strong>Private</strong> - Your data stays secure
                </li>
                <li>
                  <strong>Premium support</strong> - Priority assistance
                </li>
              </ul>
            </div>
          ) : (
            <IonCard
              className="upgrade-card"
              style={{
                marginTop: '1rem',
                backgroundColor: 'var(--ion-color-light)',
              }}
            >
              <IonCardContent>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    marginBottom: '0.5rem',
                  }}
                >
                  <IonIcon icon={sparkles} color="warning" />
                  <strong>Want integrated AI?</strong>
                </div>
                <p style={{ fontSize: '0.9rem', margin: '0.5rem 0' }}>
                  Upgrade to Premium for instant AI budget creation without
                  copy/paste
                </p>
                <IonButton size="small" color="warning" onClick={handleUpgrade}>
                  <IonIcon icon={lockClosed} slot="start" />
                  Upgrade to Premium
                </IonButton>
              </IonCardContent>
            </IonCard>
          )}

          <div className="button-group">
            <IonButton expand="block" onClick={onContinue} color="primary">
              Get Started {isPremium && '(Premium)'}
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
