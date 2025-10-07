import React, { useState, useEffect } from 'react';
import {
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonRadio,
  IonRadioGroup,
  IonNote,
  IonIcon,
  IonButton,
  IonAlert,
  IonToggle,
} from '@ionic/react';
import { lockClosedOutline, sparklesOutline } from 'ionicons/icons';
import { User, Settings } from '@my-eb-app/shared/types/budget-tracker';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';
import { stripeService } from '@/core/features/subscription/services/StripeService';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import './AISettings.scss';

interface AISettingsProps {
  user: User | null;
  settings: Settings | null;
  onUpdate?: () => void;
}

const AISettings: React.FC<AISettingsProps> = ({ user, settings, onUpdate }) => {
  const [aiEnabled, setAiEnabled] = useState<boolean>(true); // Default to enabled
  const [reasoningLevel, setReasoningLevel] = useState<
    'minimal' | 'low' | 'medium' | 'high'
  >('low');
  const [showUpgradeAlert, setShowUpgradeAlert] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const userRepository = new ApiUserRepository();

  const subscriptionStatus = subscriptionService.getCurrentStatus();
  const isPremium = subscriptionStatus?.tier === 'premium';

  useEffect(() => {
    if (settings) {
      // Default to enabled if not explicitly set
      setAiEnabled(settings.aiEnabled !== false);
      setReasoningLevel(settings.aiReasoningLevel || 'low');
    }
  }, [settings]);

  const handleAiToggle = async (checked: boolean) => {
    if (!isPremium) {
      setShowUpgradeAlert(true);
      return;
    }

    setAiEnabled(checked);
    await savePreferences({ aiEnabled: checked, reasoningLevel });
  };

  const handleReasoningLevelChange = async (
    value: 'minimal' | 'low' | 'medium' | 'high',
  ) => {
    if (!isPremium) {
      setShowUpgradeAlert(true);
      return;
    }

    setReasoningLevel(value);
    await savePreferences({ aiEnabled, reasoningLevel: value });
  };

  const savePreferences = async (preferences: {
    aiEnabled: boolean;
    reasoningLevel: 'minimal' | 'low' | 'medium' | 'high';
  }) => {
    if (!user || !settings) return;

    setIsSaving(true);
    try {
      await userRepository.updateSettings({
        id: user.id,
        aiEnabled: preferences.aiEnabled,
        aiReasoningLevel: preferences.reasoningLevel,
      });

      if (onUpdate) {
        onUpdate();
      }
    } catch (error) {
      console.error('Error saving AI preferences:', error);
    } finally {
      setIsSaving(false);
    }
  };

  const getReasoningLevelDescription = (level: string) => {
    switch (level) {
      case 'minimal':
        return 'Fast responses, basic analysis';
      case 'low':
        return 'Good balance of speed and detail';
      case 'medium':
        return 'More detailed analysis, slower';
      case 'high':
        return 'Most thorough analysis, slowest';
      default:
        return '';
    }
  };

  return (
    <>
      <IonList className="ai-settings">
        <IonListHeader>
          <IonLabel>
            <h2>
              <IonIcon icon={sparklesOutline} /> AI Budget Creation
              {!isPremium && <span className="premium-tag"> (Premium)</span>}
            </h2>
          </IonLabel>
        </IonListHeader>

        <div className="settings-section">
          <IonItem>
            <IonLabel>
              <h2>AI Budget Creation</h2>
              <p>Powered by Google Gemini AI (Enabled by default)</p>
            </IonLabel>
            <IonToggle
              checked={aiEnabled}
              disabled={!isPremium || isSaving}
              onIonChange={(e) => handleAiToggle(e.detail.checked)}
            />
            {!isPremium && (
              <IonIcon icon={lockClosedOutline} slot="end" color="medium" />
            )}
          </IonItem>
        </div>

        {aiEnabled && (
          <div className="settings-section">
            <IonItem lines="none">
              <IonLabel>
                <h3>Analysis Depth</h3>
                <p>Balance between response speed and analysis detail</p>
              </IonLabel>
            </IonItem>

            <IonRadioGroup
              value={reasoningLevel}
              onIonChange={(e) => handleReasoningLevelChange(e.detail.value)}
            >
              <IonItem disabled={!isPremium || !aiEnabled || isSaving}>
                <IonLabel>
                  <h3>Minimal</h3>
                  <IonNote>{getReasoningLevelDescription('minimal')}</IonNote>
                </IonLabel>
                <IonRadio
                  slot="end"
                  value="minimal"
                  disabled={!isPremium || !aiEnabled || isSaving}
                />
              </IonItem>

              <IonItem disabled={!isPremium || !aiEnabled || isSaving}>
                <IonLabel>
                  <h3>Low</h3>
                  <IonNote>{getReasoningLevelDescription('low')}</IonNote>
                </IonLabel>
                <IonRadio
                  slot="end"
                  value="low"
                  disabled={!isPremium || !aiEnabled || isSaving}
                />
              </IonItem>

              <IonItem disabled={!isPremium || !aiEnabled || isSaving}>
                <IonLabel>
                  <h3>Medium</h3>
                  <IonNote>{getReasoningLevelDescription('medium')}</IonNote>
                </IonLabel>
                <IonRadio
                  slot="end"
                  value="medium"
                  disabled={!isPremium || !aiEnabled || isSaving}
                />
              </IonItem>

              <IonItem disabled={!isPremium || !aiEnabled || isSaving}>
                <IonLabel>
                  <h3>High</h3>
                  <IonNote>{getReasoningLevelDescription('high')}</IonNote>
                </IonLabel>
                <IonRadio
                  slot="end"
                  value="high"
                  disabled={!isPremium || !aiEnabled || isSaving}
                />
              </IonItem>
            </IonRadioGroup>
          </div>
        )}

        {!isPremium && (
          <div className="upgrade-prompt">
            <IonItem lines="none">
              <IonLabel className="ion-text-wrap">
                <h3>Unlock AI Budget Creation</h3>
                <p>
                  Create budgets instantly with advanced AI analysis of your
                  spending patterns.
                </p>
              </IonLabel>
            </IonItem>
            <IonButton
              expand="block"
              className="ion-margin"
              onClick={() => setShowUpgradeAlert(true)}
            >
              Upgrade to Premium
            </IonButton>
          </div>
        )}
      </IonList>

      <IonAlert
        isOpen={showUpgradeAlert}
        onDidDismiss={() => setShowUpgradeAlert(false)}
        header="Premium Feature"
        message="AI Budget Creation is available to premium subscribers. Create budgets instantly with advanced AI analysis."
        buttons={[
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: 'Upgrade - $9.99/month',
            handler: async () => {
              const priceId = import.meta.env.VITE_STRIPE_PRICE_ID;
              if (priceId) {
                await stripeService.redirectToCheckout(priceId);
              }
            },
          },
        ]}
      />
    </>
  );
};

export default AISettings;
