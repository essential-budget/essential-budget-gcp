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
  IonCol,
} from '@ionic/react';
import { create, time, lockClosed } from 'ionicons/icons';
import { Bot } from 'lucide-react';
import { featureGates } from '@/utils/featureGates';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useEffect, useState } from 'react';
import type { User } from '@my-eb-app/shared/types/budget-tracker';

export type BudgetCreationMethod =
  | 'easy'
  | 'easier'
  | 'easiest'
  | 'premium-upgrade';

interface BudgetMethodSelectorProps {
  onMethodSelected: (method: BudgetCreationMethod) => void;
  showTimeEstimates?: boolean;
  className?: string;
}

const BudgetMethodSelector: React.FC<BudgetMethodSelectorProps> = ({
  onMethodSelected,
  showTimeEstimates = true,
  className = '',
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
      timeEstimate: '30+ minutes',
      features: [
        'Easy to use forms',
        'Full control over every item',
        'No data is read or processed by AI',
      ],
      badge: 'Free',
      badgeColor: 'medium',
      available: true,
    },
    {
      id: 'easier' as BudgetCreationMethod,
      title: 'Easier',
      subtitle: 'Bring Your Own AI',
      description: 'Use Gemini or Claude to generate your budget',
      icon: 'bot-blue',
      timeEstimate: '10+ minutes',
      features: [
        'AI-powered budget generation',
        'Upload bank transactions',
        'Copy prompt to any AI service',
      ],
      badge: 'Free',
      badgeColor: 'primary',
      available: true,
    },
    {
      id: 'easiest' as BudgetCreationMethod,
      title: 'Easiest',
      subtitle: 'Integrated AI Assistant',
      description: 'Built-in AI generates your budget',
      icon: 'bot',
      timeEstimate: '5+ minutes',
      features: [
        'Automatic AI processing',
        'Smart transaction analysis',
        'Instant budget generation',
      ],
      badge: 'Premium',
      badgeColor: 'success',
      available: isPremium,
    },
  ];

  const handleMethodClick = (
    methodId: BudgetCreationMethod,
    available: boolean,
  ) => {
    // For the Easiest option when not available, always go to premium upgrade
    if (methodId === 'easiest' && !available) {
      onMethodSelected('premium-upgrade');
    } else if (available) {
      onMethodSelected(methodId);
    } else {
      onMethodSelected('premium-upgrade');
    }
  };

  return (
    <div className={`budget-method-selector ${className}`}>
      <IonGrid>
        <IonRow>
          {methods.map((method) => (
            <IonCol size="12" sizeMd="6" sizeLg="4" key={method.id}>
              <IonCard
                className={`method-card ${!method.available && method.id !== 'easiest' ? 'locked' : ''} ${method.id === 'easiest' && !method.available ? 'premium-upsell' : ''}`}
                button
                onClick={() => handleMethodClick(method.id, method.available)}
              >
                <IonCardHeader>
                  <div className="card-header-content">
                    <div className="icon-badge-container">
                      {method.icon === 'bot' || method.icon === 'bot-blue' ? (
                        <Bot
                          size={40}
                          style={{
                            color:
                              method.icon === 'bot'
                                ? method.available || method.id === 'easiest'
                                  ? 'var(--ion-color-success)'
                                  : 'var(--ion-color-medium)'
                                : method.available
                                  ? 'var(--ion-color-primary)'
                                  : 'var(--ion-color-medium)',
                          }}
                        />
                      ) : (
                        <IonIcon
                          icon={method.icon}
                          size="large"
                          color={
                            method.id === 'easy'
                              ? 'medium'
                              : method.available || method.id === 'easiest'
                                ? 'primary'
                                : 'medium'
                          }
                        />
                      )}
                      {!method.available && method.id !== 'easiest' && (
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
                  <p className="method-description">{method.description}</p>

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
                    fill="solid"
                    color={
                      method.id === 'easiest' && !method.available
                        ? undefined
                        : method.id === 'easiest' && method.available
                          ? 'success'
                          : method.id === 'easy'
                            ? 'medium'
                            : method.available
                              ? 'primary'
                              : 'medium'
                    }
                    disabled={method.id !== 'easiest' && !method.available}
                    className={`select-method-button ${method.id === 'easiest' && !method.available ? 'premium-upgrade-btn' : ''}`}
                    style={
                      method.id === 'easiest' && !method.available
                        ? ({
                            '--background': 'var(--ion-color-success)',
                            '--background-hover':
                              'var(--ion-color-success-shade)',
                            '--background-activated':
                              'var(--ion-color-success-shade)',
                            '--background-focused':
                              'var(--ion-color-success-shade)',
                            '--color': 'white',
                            '--color-hover': 'white',
                            '--color-activated': 'white',
                            '--color-focused': 'white',
                            '--border-radius': '12px',
                            backgroundColor: 'var(--ion-color-success)',
                            color: 'white',
                            borderRadius: '12px',
                          } as React.CSSProperties)
                        : undefined
                    }
                  >
                    {method.available
                      ? `Choose ${method.title}`
                      : method.id === 'easiest'
                        ? 'Upgrade to Premium'
                        : 'Upgrade Required'}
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
