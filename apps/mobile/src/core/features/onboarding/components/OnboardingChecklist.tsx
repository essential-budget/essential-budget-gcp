/**
 * Onboarding Checklist Component
 *
 * Shows users their progress through the key onboarding steps.
 * This helps motivate users to complete setup and shows them what's next.
 */

import React, { useMemo } from 'react';
import {
  IonIcon,
  IonProgressBar,
} from '@ionic/react';
import {
  checkmarkCircle,
  ellipseOutline,
  walletOutline,
  folderOutline,
  receiptOutline,
  calendarOutline,
} from 'ionicons/icons';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import type { OnboardingChecklist as OnboardingChecklistType } from '@my-eb-app/shared/schemas';
import './OnboardingChecklist.scss';

const ROUTE_MAP: Record<string, string> = {
  accounts: ROUTES.BUDGET_TRACKER_ACCOUNTS,
  categories: ROUTES.BUDGET_TRACKER_CATEGORIES,
  items: ROUTES.BUDGET_TRACKER_ITEMS,
  planner: ROUTES.BUDGET_TRACKER_PLANNER,
};

interface OnboardingChecklistProps {
  checklist: OnboardingChecklistType | undefined;
  budgetId?: string;
  /** Compact mode for embedding in cards */
  compact?: boolean;
  /** Called when a checklist item is clicked */
  onItemClick?: (item: string) => void;
}

interface ChecklistItem {
  id: keyof OnboardingChecklistType;
  label: string;
  description: string;
  icon: string;
  route?: string;
}

const CHECKLIST_ITEMS: ChecklistItem[] = [
  {
    id: 'createdBudget',
    label: 'Create a budget',
    description: 'Set up your first budget to start tracking',
    icon: walletOutline,
  },
  {
    id: 'addedAccount',
    label: 'Add an account',
    description: 'Add your checking, savings, or credit card',
    icon: walletOutline,
    route: 'accounts',
  },
  {
    id: 'addedCategory',
    label: 'Add a category',
    description: 'Organize your spending with categories',
    icon: folderOutline,
    route: 'categories',
  },
  {
    id: 'addedItem',
    label: 'Schedule a bill or income',
    description: 'Add your recurring bills and paychecks',
    icon: receiptOutline,
    route: 'items',
  },
  {
    id: 'viewedPlanner',
    label: 'View the planner',
    description: 'See your future cash flow',
    icon: calendarOutline,
    route: 'planner',
  },
];

const OnboardingChecklist: React.FC<OnboardingChecklistProps> = ({
  checklist,
  budgetId,
  compact = false,
  onItemClick,
}) => {
  const { navigate } = useNavigation();

  const completedCount = useMemo(() => {
    if (!checklist) return 0;
    return CHECKLIST_ITEMS.filter((item) => checklist[item.id]).length;
  }, [checklist]);

  const progress = completedCount / CHECKLIST_ITEMS.length;
  const isComplete = completedCount === CHECKLIST_ITEMS.length;

  const handleItemClick = (item: ChecklistItem) => {
    if (onItemClick) {
      onItemClick(item.id);
    }

    // Navigate to the appropriate route if budget is selected
    if (item.route && budgetId) {
      const routeTemplate = ROUTE_MAP[item.route];
      if (routeTemplate) {
        navigate(routeTemplate.replace(':budgetId', budgetId));
      }
    }
  };

  // Don't show if complete
  if (isComplete) {
    return null;
  }

  if (compact) {
    return (
      <div className="onboarding-checklist onboarding-checklist--compact">
        <div className="onboarding-checklist__header">
          <span className="onboarding-checklist__title">Setup Progress</span>
          <span className="onboarding-checklist__count">
            {completedCount}/{CHECKLIST_ITEMS.length}
          </span>
        </div>
        <IonProgressBar
          value={progress}
          className="onboarding-checklist__progress"
        />
        <div className="onboarding-checklist__next">
          {CHECKLIST_ITEMS.filter((item) => !checklist?.[item.id]).slice(0, 1).map((item) => (
            <button
              key={item.id}
              className="onboarding-checklist__next-item"
              onClick={() => handleItemClick(item)}
            >
              <IonIcon icon={item.icon} />
              <span>Next: {item.label}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="onboarding-checklist">
      <div className="onboarding-checklist__header">
        <h3 className="onboarding-checklist__title">Complete Your Setup</h3>
        <span className="onboarding-checklist__count">
          {completedCount} of {CHECKLIST_ITEMS.length} complete
        </span>
      </div>

      <IonProgressBar
        value={progress}
        className="onboarding-checklist__progress"
      />

      <ul className="onboarding-checklist__list">
        {CHECKLIST_ITEMS.map((item) => {
          const isItemComplete = checklist?.[item.id] ?? false;
          return (
            <li
              key={item.id}
              className={`onboarding-checklist__item ${
                isItemComplete ? 'onboarding-checklist__item--complete' : ''
              }`}
            >
              <button
                className="onboarding-checklist__item-btn"
                onClick={() => !isItemComplete && handleItemClick(item)}
                disabled={isItemComplete}
              >
                <IonIcon
                  icon={isItemComplete ? checkmarkCircle : ellipseOutline}
                  className="onboarding-checklist__item-status"
                />
                <div className="onboarding-checklist__item-content">
                  <span className="onboarding-checklist__item-label">
                    {item.label}
                  </span>
                  {!isItemComplete && (
                    <span className="onboarding-checklist__item-desc">
                      {item.description}
                    </span>
                  )}
                </div>
                {!isItemComplete && (
                  <IonIcon
                    icon={item.icon}
                    className="onboarding-checklist__item-icon"
                  />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default OnboardingChecklist;
