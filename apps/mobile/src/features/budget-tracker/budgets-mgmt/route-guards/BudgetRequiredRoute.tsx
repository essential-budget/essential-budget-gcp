import React, { useEffect, useState, useRef } from 'react';
import { Redirect, RouteComponentProps, useParams } from 'react-router-dom';
import { ROUTES } from '@/core/features/app/Routes';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import PrivateRoute, {
  PrivateRouteProps,
} from '../../../../core/route-guards/PrivateRoute';
import { useApp } from '../../../../core/features/app/contexts/AppContext';

interface RouteParams {
  budgetId?: string;
}

// Inner component that properly uses hooks
const BudgetGuard: React.FC<{
  budgetId: string | undefined;
  component: React.ComponentType<any> | undefined;
  render: ((props: RouteComponentProps<any>) => React.ReactNode) | undefined;
  routeProps: RouteComponentProps<RouteParams>;
}> = ({ budgetId, component: Component, render, routeProps }) => {
  const { budgetTrackerService } = useApp();
  const [selectedBudget, setSelectedBudget] = useState<Budget | null>(null);
  // Initialize loading state to true if we have a budgetId - this prevents redirect before useEffect runs
  const [isLoadingFromUrl, setIsLoadingFromUrl] = useState(!!budgetId);
  const loadingBudgetIdRef = useRef<string | null>(null);

  // Subscribe to selected budget changes
  useEffect(() => {
    const subscription = budgetTrackerService.selectedBudget$.subscribe({
      next: (budget) => {
        setSelectedBudget(budget);
        // Always set loading to false, even if budget is null (deleted)
        // This allows the redirect to trigger at line 63
        setIsLoadingFromUrl(false);
      },
      error: (error) => {
        console.error('Selected budget subscription error:', error);
        setIsLoadingFromUrl(false);
      },
    });

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Load budget when budgetId from URL changes
  useEffect(() => {
    if (budgetId && budgetId !== loadingBudgetIdRef.current) {
      loadingBudgetIdRef.current = budgetId;
      setIsLoadingFromUrl(true);
      budgetTrackerService.selectBudget(budgetId).catch((error) => {
        console.error('Failed to load budget from URL:', error);
        setIsLoadingFromUrl(false);
      });
    }
  }, [budgetId, budgetTrackerService]);

  // If we're loading from URL, show loading state
  if (isLoadingFromUrl) {
    return null;
  }

  // If no budget ID in URL or no selected budget, redirect to budgets page
  if (!budgetId || !selectedBudget) {
    return <Redirect to={ROUTES.BUDGET_TRACKER_BUDGETS} />;
  }

  // Verify the selected budget matches the URL
  if (selectedBudget.id !== budgetId) {
    return null; // Budget is still loading
  }

  // Use render prop if provided, otherwise use component
  return render ? (
    render(routeProps)
  ) : Component ? (
    <Component {...routeProps} />
  ) : null;
};

const BudgetRequiredRoute: React.FC<PrivateRouteProps> = ({
  component: Component,
  render,
  ...rest
}) => {
  // Create a render function that extracts params and passes to BudgetGuard
  const budgetGuardedRender = (routeProps: RouteComponentProps<RouteParams>) => {
    const budgetId = routeProps.match.params.budgetId;
    return (
      <BudgetGuard
        budgetId={budgetId}
        component={Component}
        render={render}
        routeProps={routeProps}
      />
    );
  };

  // Use PrivateRoute to handle auth, and pass our render function
  return <PrivateRoute {...rest} render={budgetGuardedRender} />;
};

export default BudgetRequiredRoute;
