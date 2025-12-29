import React from 'react';
import { IonBadge, IonButton } from '@ionic/react';
import { create, time, copy } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { useHistory } from 'react-router';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { ROUTES } from '@/core/features/app/Routes';
import '@/core/components/MethodSelector/MethodSelector.scss';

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
  const history = useHistory();
  const isPremium = subscriptionService.isPremium();
  const methods = [
    {
      id: 'integrated-ai' as BudgetCreationMethod,
      title: 'Integrated AI',
      subtitle: 'Premium',
      description: 'Let our integrated AI automatically create your budget',
      icon: 'bot-accent',
      timeEstimate: '2-3 minutes',
      features: [
        'Best quality AI generation',
        'One-click setup',
        'Premium feature',
      ],
      badge: 'Premium',
      badgeColor: 'primary',
    },
    {
      id: 'byoai' as BudgetCreationMethod,
      title: 'Bring Your Own AI',
      subtitle: 'Copy & Paste',
      description: 'Use your preferred AI assistant to generate your budget',
      icon: 'copy-accent',
      timeEstimate: '10-15 minutes',
      features: [
        'Use any AI',
        'Copy AI prompt, paste response',
        'Completely free',
      ],
      badge: 'Free',
      badgeColor: 'medium',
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
    // If non-premium user clicks integrated AI, navigate to account page
    if (methodId === 'integrated-ai' && !isPremium) {
      history.push(ROUTES.USER_ACCOUNT);
      return;
    }
    onMethodSelected(methodId);
  };

  return (
    <div className={`method-selector ${className}`}>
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
                {method.icon === 'bot-accent' ? (
                  <Icon
                    src="/eb-pig.svg?v=1"
                    className="icon-primary"
                    style={{ fontSize: '96px', margin: '20px' }}
                  />
                ) : method.icon === 'copy-accent' ? (
                  <Icon ionIcon={copy} className="icon-primary" />
                ) : (
                  <Icon ionIcon={method.icon} />
                )}
              </div>

              <h3 className="method-title">{method.title}</h3>
              <p className="method-subtitle">{method.subtitle}</p>
              <p className="method-description">{method.description}</p>

              {showTimeEstimates && (
                <div className="time-estimate">
                  <Icon ionIcon={time} />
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
                fill={method.id === 'manual' ? 'outline' : 'solid'}
                color="primary"
                className="select-method-button"
                size="large"
                onClick={(e) => {
                  e.stopPropagation();
                  handleMethodClick(method.id);
                }}
              >
                {method.id === 'integrated-ai' && !isPremium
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
