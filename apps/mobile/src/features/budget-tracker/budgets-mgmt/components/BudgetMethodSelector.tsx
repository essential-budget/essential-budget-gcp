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
import { create, time, sparkles, copy } from 'ionicons/icons';
import { Bot, Sparkles, PenTool } from 'lucide-react';

export type BudgetCreationMethod = 'manual' | 'byoai' | 'integrated-ai';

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
      id: 'integrated-ai' as BudgetCreationMethod,
      title: 'Integrated AI',
      subtitle: 'Premium',
      description: 'Let our AI automatically create your budget instantly',
      icon: 'bot-green',
      timeEstimate: '2-3 minutes',
      features: [
        'Best quality AI generation',
        'One-click setup',
        'Premium feature',
      ],
      badge: 'Premium',
      badgeColor: 'success',
    },
    {
      id: 'byoai' as BudgetCreationMethod,
      title: 'Bring Your Own AI',
      subtitle: 'Copy & Paste',
      description: 'Use your preferred AI assistant to generate your budget',
      icon: 'copy-blue',
      timeEstimate: '10-15 minutes',
      features: [
        'Use ChatGPT, Claude, or Gemini',
        'Copy AI prompt, paste response',
        'Completely free',
      ],
      badge: 'Free',
      badgeColor: 'primary',
    },
    {
      id: 'manual' as BudgetCreationMethod,
      title: 'Create Manually',
      subtitle: 'Full Control',
      description: 'Build your budget from scratch with complete control',
      icon: create,
      timeEstimate: '1-2 hours',
      features: ['Easy to use forms', 'Full control', 'No AI required'],
      badge: 'Free',
      badgeColor: 'medium',
    },
  ];

  const handleMethodClick = (methodId: BudgetCreationMethod) => {
    onMethodSelected(methodId);
  };

  return (
    <div className={`budget-method-selector ${className}`}>
      <div className="method-cards-container">
        {methods.map((method) => (
          <div
            key={method.id}
            className={`method-card-wrapper ${method.id === 'integrated-ai' ? 'premium-card' : ''}`}
            onClick={() => handleMethodClick(method.id)}
          >
            <div className="method-card">
              <IonBadge color={method.badgeColor} className="method-badge">
                {method.badge}
              </IonBadge>

              <div className="method-icon-circle">
                {method.icon === 'bot-green' ? (
                  <Bot size={48} strokeWidth={1.5} className="icon-success" />
                ) : method.icon === 'bot-blue' ? (
                  <Bot size={48} strokeWidth={1.5} className="icon-primary" />
                ) : method.icon === 'copy-blue' ? (
                  <IonIcon icon={copy} className="icon-primary" />
                ) : (
                  <IonIcon icon={method.icon} />
                )}
              </div>

              <h3 className="method-title">{method.title}</h3>
              <p className="method-subtitle">{method.subtitle}</p>
              <p className="method-description">{method.description}</p>

              {showTimeEstimates && (
                <div className="time-estimate">
                  <IonIcon icon={time} />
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
                  method.id === 'integrated-ai'
                    ? 'success'
                    : method.id === 'byoai'
                      ? 'primary'
                      : 'medium'
                }
                className="select-method-button"
                size="large"
                onClick={(e) => {
                  e.stopPropagation();
                  handleMethodClick(method.id);
                }}
              >
                {method.id === 'integrated-ai'
                  ? 'Start Premium'
                  : 'Get Started'}
              </IonButton>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default BudgetMethodSelector;
