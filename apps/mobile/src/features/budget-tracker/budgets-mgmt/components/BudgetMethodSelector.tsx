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
import { create, time } from 'ionicons/icons';
import { Bot } from 'lucide-react';

export type BudgetCreationMethod = 'manual' | 'ai';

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
  const methods = [
    {
      id: 'manual' as BudgetCreationMethod,
      title: 'Create Manually',
      subtitle: 'Manual Entry',
      description: 'Create your budget by adding items one by one',
      icon: create,
      timeEstimate: '30+ minutes',
      features: [
        'Easy to use forms',
        'Full control over every item',
        'No AI required',
      ],
      badge: 'Free',
      badgeColor: 'medium',
    },
    {
      id: 'ai' as BudgetCreationMethod,
      title: 'Create with AI',
      subtitle: 'AI-Assisted Creation',
      description: 'Use AI to generate your budget from bank transactions',
      icon: 'bot-blue',
      timeEstimate: '5-10 minutes',
      features: [
        'AI-powered budget generation',
        'Upload bank transactions',
        'Free and Premium options',
      ],
      badge: 'Free & Premium',
      badgeColor: 'primary',
    },
  ];

  const handleMethodClick = (methodId: BudgetCreationMethod) => {
    onMethodSelected(methodId);
  };

  return (
    <div className={`budget-method-selector ${className}`}>
      <IonGrid>
        <IonRow>
          {methods.map((method) => (
            <IonCol size="12" sizeMd="6" key={method.id}>
              <IonCard
                className="method-card"
                button
                onClick={() => handleMethodClick(method.id)}
              >
                <IonCardHeader>
                  <div className="card-header-content">
                    <div className="icon-badge-container">
                      {method.icon === 'bot-blue' ? (
                        <Bot
                          size={40}
                          style={{
                            color: 'var(--ion-color-primary)',
                          }}
                        />
                      ) : (
                        <IonIcon
                          icon={method.icon}
                          size="large"
                          color={method.id === 'manual' ? 'medium' : 'primary'}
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
                    color={method.id === 'manual' ? 'medium' : 'primary'}
                    className="select-method-button"
                  >
                    {method.title}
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
