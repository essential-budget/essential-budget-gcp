/**
 * ThemeMethodSelector - Choose how to create a new theme
 *
 * Three options:
 * - Integrated AI (Premium) - One-click AI theme generation
 * - Bring Your Own AI (Free) - Copy prompt, paste response
 * - Manual (Free) - Build theme from scratch
 */

import React from 'react';
import { IonBadge, IonButton } from '@ionic/react';
import { create, time, copy } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { useHistory } from 'react-router';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { ROUTES } from '@/core/features/app/Routes';
import '@/core/components/MethodSelector/MethodSelector.scss';

export type ThemeCreationMethod = 'manual' | 'byoai' | 'integrated-ai';

interface ThemeMethodSelectorProps {
  onMethodSelected: (method: ThemeCreationMethod) => void;
  showTimeEstimates?: boolean;
  className?: string;
}

const ThemeMethodSelector: React.FC<ThemeMethodSelectorProps> = ({
  onMethodSelected,
  showTimeEstimates = true,
  className = '',
}) => {
  const history = useHistory();
  const isPremium = subscriptionService.isPremium();
  const methods = [
    {
      id: 'integrated-ai' as ThemeCreationMethod,
      title: 'Integrated AI',
      subtitle: 'Premium',
      description: 'Let our integrated AI generate a beautiful color theme',
      icon: 'bot-accent',
      timeEstimate: '2-3 minutes',
      features: [
        'Best quality AI generation',
        'One-click theme creation',
        'Premium feature',
      ],
      badge: 'Premium',
      badgeColor: 'primary',
    },
    {
      id: 'byoai' as ThemeCreationMethod,
      title: 'Bring Your Own AI',
      subtitle: 'Copy & Paste',
      description: 'Use your preferred AI assistant to generate your theme',
      icon: 'copy-accent',
      timeEstimate: '5-10 minutes',
      features: [
        'Use any AI (ChatGPT, Claude, etc.)',
        'Copy prompt, paste response',
        'Completely free',
      ],
      badge: 'Free',
      badgeColor: 'medium',
    },
    {
      id: 'manual' as ThemeCreationMethod,
      title: 'Create Manually',
      subtitle: 'Full Control',
      description: 'Design your theme from scratch with complete control',
      icon: create,
      timeEstimate: '15-30 minutes',
      features: [
        'Color picker for each value',
        'Full control over every color',
        'No AI required',
      ],
      badge: 'Free',
      badgeColor: 'medium',
    },
  ];

  const handleMethodClick = (methodId: ThemeCreationMethod) => {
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

export default ThemeMethodSelector;
