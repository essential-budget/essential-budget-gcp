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
} from '@ionic/react';
import { lockClosedOutline, sparklesOutline } from 'ionicons/icons';
import { User } from '@/features/budget-tracker/types';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '@/core/config/firebase-config';
import './AISettings.scss';

interface AISettingsProps {
  user: User | null;
  onUpdate?: () => void;
}

const AISettings: React.FC<AISettingsProps> = ({ user, onUpdate }) => {
  const [provider, setProvider] = useState<'openai' | 'gemini'>('gemini');
  const [reasoningLevel, setReasoningLevel] = useState<'minimal' | 'low' | 'medium' | 'high'>('low');
  const [showUpgradeAlert, setShowUpgradeAlert] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const isPremium = user?.subscription?.status === 'premium';

  useEffect(() => {
    if (user?.aiPreferences) {
      setProvider(user.aiPreferences.provider || 'gemini');
      setReasoningLevel(user.aiPreferences.reasoningLevel || 'low');
    }
  }, [user]);

  const handleProviderChange = async (value: 'openai' | 'gemini') => {
    if (!isPremium) {
      setShowUpgradeAlert(true);
      return;
    }

    setProvider(value);
    await savePreferences({ provider: value, reasoningLevel });
  };

  const handleReasoningLevelChange = async (value: 'minimal' | 'low' | 'medium' | 'high') => {
    if (!isPremium) {
      setShowUpgradeAlert(true);
      return;
    }

    setReasoningLevel(value);
    await savePreferences({ provider, reasoningLevel: value });
  };

  const savePreferences = async (preferences: { provider: 'openai' | 'gemini'; reasoningLevel: 'minimal' | 'low' | 'medium' | 'high' }) => {
    if (!user) return;
    
    setIsSaving(true);
    try {
      const userRef = doc(db, 'users', user.id);
      await updateDoc(userRef, {
        aiPreferences: preferences,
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

  const getProviderDescription = (prov: string) => {
    switch (prov) {
      case 'gemini':
        return 'Google\'s Gemini AI models';
      case 'openai':
        return 'OpenAI\'s GPT models';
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
              <IonIcon icon={sparklesOutline} /> AI Assistant Settings
              {!isPremium && <span className="premium-tag"> (Premium)</span>}
            </h2>
          </IonLabel>
        </IonListHeader>

        <div className="settings-section">
          <IonItem lines="none">
            <IonLabel>
              <h3>AI Provider</h3>
              <p>Choose your preferred AI model provider</p>
            </IonLabel>
          </IonItem>

          <IonRadioGroup 
            value={provider} 
            onIonChange={(e) => handleProviderChange(e.detail.value)}
          >
            <IonItem disabled={!isPremium || isSaving}>
              <IonLabel>
                <h3>Gemini</h3>
                <IonNote>{getProviderDescription('gemini')}</IonNote>
              </IonLabel>
              <IonRadio slot="end" value="gemini" disabled={!isPremium || isSaving} />
              {!isPremium && <IonIcon icon={lockClosedOutline} slot="end" color="medium" />}
            </IonItem>
            
            <IonItem disabled={!isPremium || isSaving}>
              <IonLabel>
                <h3>OpenAI</h3>
                <IonNote>{getProviderDescription('openai')}</IonNote>
              </IonLabel>
              <IonRadio slot="end" value="openai" disabled={!isPremium || isSaving} />
              {!isPremium && <IonIcon icon={lockClosedOutline} slot="end" color="medium" />}
            </IonItem>
          </IonRadioGroup>
        </div>

        <div className="settings-section">
          <IonItem lines="none">
            <IonLabel>
              <h3>Reasoning Level</h3>
              <p>Balance between response speed and analysis depth</p>
            </IonLabel>
          </IonItem>

          <IonRadioGroup 
            value={reasoningLevel} 
            onIonChange={(e) => handleReasoningLevelChange(e.detail.value)}
          >
            <IonItem disabled={!isPremium || isSaving}>
              <IonLabel>
                <h3>Minimal</h3>
                <IonNote>{getReasoningLevelDescription('minimal')}</IonNote>
              </IonLabel>
              <IonRadio slot="end" value="minimal" disabled={!isPremium || isSaving} />
              {!isPremium && <IonIcon icon={lockClosedOutline} slot="end" color="medium" />}
            </IonItem>
            
            <IonItem disabled={!isPremium || isSaving}>
              <IonLabel>
                <h3>Low</h3>
                <IonNote>{getReasoningLevelDescription('low')}</IonNote>
              </IonLabel>
              <IonRadio slot="end" value="low" disabled={!isPremium || isSaving} />
              {!isPremium && <IonIcon icon={lockClosedOutline} slot="end" color="medium" />}
            </IonItem>
            
            <IonItem disabled={!isPremium || isSaving}>
              <IonLabel>
                <h3>Medium</h3>
                <IonNote>{getReasoningLevelDescription('medium')}</IonNote>
              </IonLabel>
              <IonRadio slot="end" value="medium" disabled={!isPremium || isSaving} />
              {!isPremium && <IonIcon icon={lockClosedOutline} slot="end" color="medium" />}
            </IonItem>
            
            <IonItem disabled={!isPremium || isSaving}>
              <IonLabel>
                <h3>High</h3>
                <IonNote>{getReasoningLevelDescription('high')}</IonNote>
              </IonLabel>
              <IonRadio slot="end" value="high" disabled={!isPremium || isSaving} />
              {!isPremium && <IonIcon icon={lockClosedOutline} slot="end" color="medium" />}
            </IonItem>
          </IonRadioGroup>
        </div>

        {!isPremium && (
          <div className="upgrade-prompt">
            <IonItem lines="none">
              <IonLabel className="ion-text-wrap">
                <h3>Unlock AI Assistant</h3>
                <p>Get personalized budget insights and recommendations with our AI assistant.</p>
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
        message="AI Assistant settings are available to premium subscribers. Upgrade to unlock personalized budget insights and recommendations."
        buttons={[
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: 'Upgrade',
            handler: () => {
              // Navigate to subscription page
              window.location.href = '/account/subscription';
            },
          },
        ]}
      />
    </>
  );
};

export default AISettings;