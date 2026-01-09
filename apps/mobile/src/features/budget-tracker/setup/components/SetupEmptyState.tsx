/**
 * SetupEmptyState - Engaging empty state for budget setup pages
 *
 * Provides contextual guidance to help users understand what to add
 * and why each entity type matters for their budget.
 */

import React from 'react';
import { IonButton, IonIcon } from '@ionic/react';
import {
  walletOutline,
  folderOutline,
  calendarOutline,
  addOutline,
  checkmarkCircleOutline,
} from 'ionicons/icons';
import './SetupEmptyState.scss';

export type SetupEntityType = 'accounts' | 'categories' | 'items';

interface SetupEmptyStateProps {
  entityType: SetupEntityType;
  onAdd?: () => void;
}

const ENTITY_CONFIG: Record<SetupEntityType, {
  icon: string;
  title: string;
  description: string;
  whyItMatters: string;
  examples: string[];
  buttonText: string;
}> = {
  accounts: {
    icon: walletOutline,
    title: 'Add Your Accounts',
    description: 'Accounts represent where your money lives. Add your bank accounts and credit cards to track your balances.',
    whyItMatters: 'Your account balances are the foundation of your budget. They show you exactly how much money you have available.',
    examples: [
      'Checking Account',
      'Savings Account',
      'Credit Card',
      'Cash',
    ],
    buttonText: 'Add Your First Account',
  },
  categories: {
    icon: folderOutline,
    title: 'Organize with Categories',
    description: 'Categories help you group and organize your spending. Create categories for different types of expenses and income.',
    whyItMatters: 'Categories make it easy to see where your money goes and find transactions quickly.',
    examples: [
      'Housing (Rent, Utilities)',
      'Transportation (Car, Gas)',
      'Food (Groceries, Dining)',
      'Income (Salary, Side Gigs)',
    ],
    buttonText: 'Create Your First Category',
  },
  items: {
    icon: calendarOutline,
    title: 'Schedule Your Bills & Income',
    description: 'Items are your recurring bills and income. Add them once and see them automatically appear on your calendar.',
    whyItMatters: 'This is where the magic happens! Scheduled items let you see your future balance before bills hit.',
    examples: [
      'Monthly rent on the 1st',
      'Paycheck every 2 weeks',
      'Netflix subscription',
      'Car insurance quarterly',
    ],
    buttonText: 'Add Your First Bill or Income',
  },
};

const SetupEmptyState: React.FC<SetupEmptyStateProps> = ({
  entityType,
  onAdd,
}) => {
  const config = ENTITY_CONFIG[entityType];

  return (
    <div className="setup-empty-state">
      <div className="setup-empty-state__icon-wrapper">
        <IonIcon icon={config.icon} className="setup-empty-state__icon" />
      </div>

      <h2 className="setup-empty-state__title">{config.title}</h2>

      <p className="setup-empty-state__description">{config.description}</p>

      {onAdd && (
        <IonButton
          className="setup-empty-state__button"
          onClick={onAdd}
        >
          <IonIcon icon={addOutline} slot="start" />
          {config.buttonText}
        </IonButton>
      )}

      <div className="setup-empty-state__why">
        <IonIcon icon={checkmarkCircleOutline} className="setup-empty-state__why-icon" />
        <p>{config.whyItMatters}</p>
      </div>

      <div className="setup-empty-state__examples">
        <p className="setup-empty-state__examples-title">Examples:</p>
        <ul>
          {config.examples.map((example, index) => (
            <li key={index}>{example}</li>
          ))}
        </ul>
      </div>
    </div>
  );
};

export default SetupEmptyState;
