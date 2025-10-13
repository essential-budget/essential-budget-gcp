import React, { useEffect, useState, useRef } from 'react';
import { Redirect, RouteComponentProps, useParams } from 'react-router-dom';
import { IonPage, IonContent } from '@ionic/react';
import { ROUTES } from '@/core/features/app/Routes';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import PrivateRoute, {
  PrivateRouteProps,
} from '../../../../core/route-guards/PrivateRoute';
import { useApp } from '../../../../core/features/app/contexts/AppContext';
import DelayedSpinner from '@/core/components/DelayedSpinner';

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
  const [accountsReceived, setAccountsReceived] = useState(false);
  const [categoriesReceived, setCategoriesReceived] = useState(false);
  const [itemsReceived, setItemsReceived] = useState(false);
  const loadingBudgetIdRef = useRef<string | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);
  const loadingStartedRef = useRef<boolean>(false);
  const loadingStartTimeRef = useRef<number | null>(null);
  const minDisplayTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      if (minDisplayTimeoutRef.current) {
        clearTimeout(minDisplayTimeoutRef.current);
        minDisplayTimeoutRef.current = null;
      }
    };
  }, []);

  // Subscribe to selected budget changes
  useEffect(() => {
    const subscription = budgetTrackerService.selectedBudget$.subscribe({
      next: (budget) => {
        if (!isMountedRef.current) return;
        setSelectedBudget(budget);
      },
      error: (error) => {
        if (!isMountedRef.current) return;

        console.error('[BudgetGuard] Selected budget subscription error:', error);
        setIsLoadingFromUrl(false);

        // Reset loading started flag on error
        loadingStartedRef.current = false;

        // Clear all timeouts on error
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
          timeoutRef.current = null;
        }
        if (minDisplayTimeoutRef.current) {
          clearTimeout(minDisplayTimeoutRef.current);
          minDisplayTimeoutRef.current = null;
        }
      },
    });

    return () => subscription.unsubscribe();
  }, [budgetTrackerService, budgetId, isLoadingFromUrl]);

  // Subscribe to accounts to track when they load
  useEffect(() => {
    const subscription = budgetTrackerService.accounts$.subscribe({
      next: (accounts) => {
        if (!isMountedRef.current) return;

        // Only count as "received" if we've started loading and data is not null
        if (loadingStartedRef.current && accounts !== null) {
          setAccountsReceived(true);
        }
      },
      error: (error) => {
        console.error('[BudgetGuard] Accounts subscription error:', error);
      },
    });

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Subscribe to categories to track when they load
  useEffect(() => {
    const subscription = budgetTrackerService.categories$.subscribe({
      next: (categories) => {
        if (!isMountedRef.current) return;

        // Only count as "received" if we've started loading and data is not null
        if (loadingStartedRef.current && categories !== null) {
          setCategoriesReceived(true);
        }
      },
      error: (error) => {
        console.error('[BudgetGuard] Categories subscription error:', error);
      },
    });

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Subscribe to items to track when they load
  useEffect(() => {
    const subscription = budgetTrackerService.items$.subscribe({
      next: (items) => {
        if (!isMountedRef.current) return;

        // Only count as "received" if we've started loading and data is not null
        if (loadingStartedRef.current && items !== null) {
          setItemsReceived(true);
        }
      },
      error: (error) => {
        console.error('[BudgetGuard] Items subscription error:', error);
      },
    });

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Clear loading state when all data is ready
  useEffect(() => {
    if (!isLoadingFromUrl) return; // Only check if we're currently loading

    const hasStartedLoading = loadingBudgetIdRef.current !== null;
    const budgetMatchesExpected = selectedBudget?.id === loadingBudgetIdRef.current;
    const budgetNotFound = selectedBudget === null && hasStartedLoading;
    const allDataReceived = accountsReceived && categoriesReceived && itemsReceived;

    if (hasStartedLoading && (budgetMatchesExpected || budgetNotFound) && allDataReceived) {
      // Enforce minimum display time to cover page rendering (1800ms total)
      const MIN_DISPLAY_TIME = 1800;
      const now = Date.now();
      const loadStartTime = loadingStartTimeRef.current || now;
      const elapsed = now - loadStartTime;
      const remainingTime = Math.max(0, MIN_DISPLAY_TIME - elapsed);

      if (minDisplayTimeoutRef.current) {
        clearTimeout(minDisplayTimeoutRef.current);
      }

      minDisplayTimeoutRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          setIsLoadingFromUrl(false);

          // Reset loading started flag
          loadingStartedRef.current = false;

          // Clear timeout since loading completed
          if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
            timeoutRef.current = null;
          }

          minDisplayTimeoutRef.current = null;
        }
      }, remainingTime);
    }
  }, [selectedBudget, isLoadingFromUrl, accountsReceived, categoriesReceived, itemsReceived]);

  // Load budget when budgetId from URL changes
  useEffect(() => {
    if (budgetId && budgetId !== loadingBudgetIdRef.current) {
      const now = Date.now();
      loadingBudgetIdRef.current = budgetId;
      loadingStartTimeRef.current = now;
      setIsLoadingFromUrl(true);

      // Mark that we've started loading and reset all received flags
      loadingStartedRef.current = true;
      setAccountsReceived(false);
      setCategoriesReceived(false);
      setItemsReceived(false);

      // Set a timeout to ensure loading never gets stuck (10 seconds)
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }

      timeoutRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          console.warn(`[BudgetGuard] Budget loading timed out after 10 seconds for budgetId: ${budgetId}`);
          setIsLoadingFromUrl(false);
          loadingStartedRef.current = false;

          // Clear min display timeout on error
          if (minDisplayTimeoutRef.current) {
            clearTimeout(minDisplayTimeoutRef.current);
            minDisplayTimeoutRef.current = null;
          }
        }
      }, 10000);

      budgetTrackerService.selectBudget(budgetId).catch((error) => {
        if (!isMountedRef.current) return;

        console.error('[BudgetGuard] Failed to load budget from URL:', error);
        setIsLoadingFromUrl(false);

        // Reset loading started flag on error
        loadingStartedRef.current = false;

        // Clear all timeouts on error
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
          timeoutRef.current = null;
        }
        if (minDisplayTimeoutRef.current) {
          clearTimeout(minDisplayTimeoutRef.current);
          minDisplayTimeoutRef.current = null;
        }
      });
    }
  }, [budgetId, budgetTrackerService]);

  // If we're loading from URL, show loading spinner
  if (isLoadingFromUrl) {
    return (
      <IonPage>
        <IonContent>
          <DelayedSpinner delay={0} />
        </IonContent>
      </IonPage>
    );
  }

  // If no budget ID in URL or no selected budget, redirect to budgets page
  if (!budgetId || !selectedBudget) {
    return <Redirect to={ROUTES.BUDGET_TRACKER_BUDGETS} />;
  }

  // Verify the selected budget matches the URL
  if (selectedBudget.id !== budgetId) {
    // Budget mismatch - still loading the correct one
    return (
      <IonPage>
        <IonContent>
          <DelayedSpinner delay={0} />
        </IonContent>
      </IonPage>
    );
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
