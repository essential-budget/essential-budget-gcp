import React, { useEffect, useState } from 'react';
import { Redirect, RouteComponentProps } from 'react-router-dom';
import { ROUTES } from '@/core/features/app/Routes';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import PrivateRoute, {
  PrivateRouteProps,
} from '../../../../core/route-guards/PrivateRoute';
import { useApp } from '../../../../core/features/app/contexts/AppContext';

const BudgetRequiredRoute: React.FC<PrivateRouteProps> = ({
  component: Component,
  render,
  ...rest
}) => {
  const { budgetTrackerService } = useApp();
  const [selectedBudget, setSelectedBudget] = useState<Budget | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const subscription = budgetTrackerService.selectedBudget$.subscribe({
      next: (budget) => {
        setSelectedBudget(budget);
        setIsLoading(false);
      },
      error: (error) => {
        console.error('Selected budget subscription error:', error);
        setIsLoading(false);
      },
    });

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Create a render function that handles budget guards
  const budgetGuardedRender = (routeProps: RouteComponentProps) => {
    if (isLoading) {
      return null; // Or a loading spinner
    }

    if (!selectedBudget) {
      return <Redirect to={ROUTES.BUDGET_TRACKER_BUDGETS} />;
    }

    // Use render prop if provided, otherwise use component
    return render ? (
      render(routeProps)
    ) : Component ? (
      <Component {...routeProps} />
    ) : null;
  };

  // Use PrivateRoute to handle auth, and pass our render function
  return <PrivateRoute {...rest} render={budgetGuardedRender} />;
};

export default BudgetRequiredRoute;
