/**
 * SetupEmptyState - Engaging empty state for budget setup pages
 *
 * Provides contextual guidance to help users understand what to add
 * and why each entity type matters for their budget.
 */

import React from 'react';
import { IonButton, IonIcon } from '@ionic/react';
import { addOutline, checkmarkCircleOutline } from 'ionicons/icons';
import './SetupEmptyState.scss';

export type SetupEntityType = 'accounts' | 'categories' | 'items';

interface SetupEmptyStateProps {
  entityType: SetupEntityType;
  onAdd?: () => void;
}

const ENTITY_CONFIG: Record<
  SetupEntityType,
  {
    // icon: string;
    title: string;
    description: string;
    whyItMatters: string;
    examples: string[];
    buttonText: string;
  }
> = {
  accounts: {
    title: 'Add Your Accounts',
    description:
      'Accounts represent where your money lives. Add your bank accounts and credit cards to track your balances.',
    whyItMatters:
      'Your account balances are the foundation of your budget. They show you exactly how much money you have available after scheduled income and expenses. You must keep the balance updated if you spend money that is not budgeted.',
    examples: ['Checking Account', 'Savings Account', 'Cash'],
    buttonText: 'Add Your First Account',
  },
  categories: {
    title: 'Organize with Categories',
    description:
      'Categories help you group and organize your spending. Create categories and subcategories for income, transfers and expenses.',
    whyItMatters:
      'Categories make it easy to see where your money goes and find transactions quickly.',
    examples: [
      'Housing (Rent, Utilities)',
      'Transportation (Car, Gas)',
      'Food (Groceries, Dining)',
      'Income (Salary, Side Gigs, Tax Returns)',
    ],
    buttonText: 'Create Your First Category',
  },
  items: {
    title: 'Schedule Your Bills & Income',
    description:
      'Items are your one-time or recurring expenses (bills, groceries, gas, etc.) and income (salaray, side gigs, tax returns, etc.). Add them once and see them automatically appear on your planner as events.',
    whyItMatters:
      'This is where the magic happens! Scheduled items let you see your future balance before bills hit.',
    examples: [
      'Monthly rent on the 1st',
      'Paycheck every 2 weeks',
      'Streaming service subscription',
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
      {/* <div className="setup-empty-state__icon-wrapper">
        <IonIcon icon={config.icon} className="setup-empty-state__icon" />
      </div> */}

      <h2 className="setup-empty-state__title">{config.title}</h2>

      <p className="setup-empty-state__description">{config.description}</p>

      {onAdd && (
        <IonButton className="setup-empty-state__button" onClick={onAdd}>
          <IonIcon icon={addOutline} slot="start" />
          {config.buttonText}
        </IonButton>
      )}

      <div className="setup-empty-state__why">
        <IonIcon
          icon={checkmarkCircleOutline}
          className="setup-empty-state__why-icon"
        />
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
