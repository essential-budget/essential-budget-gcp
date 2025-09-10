import React from 'react';
import {
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardSubtitle,
  IonCardTitle,
  IonIcon,
  IonBadge,
  IonButton,
  IonGrid,
  IonRow,
  IonCol
} from '@ionic/react';
import {
  create,
  chatbubbles,
  sparkles,
  time,
  lockClosed
} from 'ionicons/icons';
import { featureGates } from '@/utils/featureGates';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useEffect, useState } from 'react';
import type { User } from '@/features/budget-tracker/types';

export type BudgetCreationMethod = 'easy' | 'easier' | 'easiest' | 'premium-upgrade';

interface BudgetMethodSelectorProps {
  onMethodSelected: (method: BudgetCreationMethod) => void;
  showTimeEstimates?: boolean;
  className?: string;
}

const BudgetMethodSelector: React.FC<BudgetMethodSelectorProps> = ({
  onMethodSelected,
  showTimeEstimates = true,
  className = ''
}) => {
  const { budgetTrackerService } = useApp();
  const [user, setUser] = useState<User | null>(null);
  
  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(setUser);
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);
  
  const isPremium = user?.subscription?.status === 'premium';

  const methods = [
    {
      id: 'easy' as BudgetCreationMethod,
      title: 'Easy',
      subtitle: 'Manual Entry',
      description: 'Create your budget by adding items one by one',
      icon: create,
      timeEstimate: '10-15 minutes',
      features: [
        'Full control over every item',
        'No AI assistance required',
        'Works offline'
      ],
      badge: 'Free',
      badgeColor: 'success',
      available: true
    },
    {
      id: 'easier' as BudgetCreationMethod,
      title: 'Easier',
      subtitle: 'Bring Your Own AI',
      description: 'Use ChatGPT, Claude, or Gemini to generate your budget',
      icon: chatbubbles,
      timeEstimate: '5-8 minutes',
      features: [
        'AI-powered budget generation',
        'Upload bank transactions',
        'Copy prompt to any AI service'
      ],
      badge: 'Free',
      badgeColor: 'success',
      available: true
    },
    {
      id: 'easiest' as BudgetCreationMethod,
      title: 'Easiest',
      subtitle: 'Integrated AI Assistant',
      description: 'Chat directly with our AI for personalized budgets',
      icon: sparkles,
      timeEstimate: '2-5 minutes',
      features: [
        'Integrated AI chat',
        'Smart transaction analysis',
        'Real-time suggestions'
      ],
      badge: 'Premium',
      badgeColor: 'warning',
      available: isPremium
    }
  ];

  const handleMethodClick = (method: BudgetCreationMethod, available: boolean) => {
    if (available) {
      onMethodSelected(method);
    } else {
      onMethodSelected('premium-upgrade');
    }
  };

  return (
    <div className={`budget-method-selector ${className}`}>
      <IonGrid>
        <IonRow>
          {methods.map((method) => (
            <IonCol size="12" sizeMd="4" key={method.id}>
              <IonCard 
                className={`method-card ${!method.available ? 'locked' : ''}`}
                button
                onClick={() => handleMethodClick(method.id, method.available)}
              >
                <IonCardHeader>
                  <div className="card-header-content">
                    <div className="icon-badge-container">
                      <IonIcon 
                        icon={method.icon} 
                        size="large" 
                        color={method.available ? 'primary' : 'medium'}
                      />
                      {!method.available && (
                        <IonIcon 
                          icon={lockClosed} 
                          className="lock-overlay"
                          color="medium"
                        />
                      )}
                    </div>
                    <IonBadge 
                      color={method.badgeColor}
                      className="method-badge"
                    >
                      {method.badge}
                    </IonBadge>
                  </div>
                  <IonCardTitle>{method.title}</IonCardTitle>
                  <IonCardSubtitle>{method.subtitle}</IonCardSubtitle>
                </IonCardHeader>

                <IonCardContent>
                  <p className="method-description">
                    {method.description}
                  </p>

                  {showTimeEstimates && (
                    <div className="time-estimate">
                      <IonIcon icon={time} size="small" />
                      <span>{method.timeEstimate}</span>
                    </div>
                  )}

                  <ul className="feature-list">
                    {method.features.map((feature, index) => (
                      <li key={index}>{feature}</li>
                    ))}
                  </ul>

                  <IonButton
                    expand="block"
                    fill={method.available ? 'solid' : 'outline'}
                    color={method.available ? 'primary' : 'medium'}
                    disabled={!method.available}
                    className="select-method-button"
                  >
                    {method.available ? `Choose ${method.title}` : 'Upgrade Required'}
                  </IonButton>
                </IonCardContent>
              </IonCard>
            </IonCol>
          ))}
        </IonRow>
      </IonGrid>
    </div>
  );
};

export default BudgetMethodSelector;