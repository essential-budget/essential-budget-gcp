import {
  IonHeader,
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  IonSearchbar,
  IonPopover,
} from '@ionic/react';
import { search, menu } from 'ionicons/icons';
import { ReactNode, useEffect, useRef, useState, useCallback } from 'react';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { ThemeToggle } from '@/core/components/ThemeToggle';
import { useHistory, useLocation } from 'react-router';
import { ROUTES } from '@/core/features/app/Routes';
import HamburgerMenu from '@/core/features/app/components/HamburgerMenu';
import { ScalableBadge } from '@/core/components/ScalableBadge';
import './AppHeader.scss';
import { useApp } from '@/core/features/app/contexts/AppContext';

interface AppHeaderProps {
  additionalToolbar?: ReactNode;
  onSearch?: (query: string) => void;
  searchQuery?: string;
  filteredCount?: number;
  /** Subtitle to show in header (e.g., icon set name) */
  subtitle?: string;
}

const AppHeader: React.FC<AppHeaderProps> = ({
  additionalToolbar,
  onSearch,
  searchQuery = '',
  filteredCount = 0,
  subtitle,
}) => {
  const { budgetTrackerService } = useApp();
  const { user } = useAuth();
  const history = useHistory();
  const location = useLocation();
  const [showSearch, setShowSearch] = useState(false);
  // Initialize with current value from observable to prevent flicker during tab navigation
  const [selectedBudget, setSelectedBudget] = useState<Budget | undefined>(
    () => {
      let currentBudget: Budget | null = null;
      budgetTrackerService.selectedBudget$
        .subscribe((b) => (currentBudget = b))
        .unsubscribe();
      return currentBudget ?? undefined;
    },
  );
  const [showPopover, setShowPopover] = useState<any>(null);
  const isInHomeRoute = location.pathname === ROUTES.HOME;
  // eslint-disable-next-line no-undef
  const searchbarRef = useRef<HTMLIonSearchbarElement>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [localSearchValue, setLocalSearchValue] = useState(searchQuery);

  // Sync local value when parent search query changes (e.g., on clear)
  useEffect(() => {
    setLocalSearchValue(searchQuery);
  }, [searchQuery]);

  // Debounced search handler (500ms)
  const handleSearchInput = useCallback(
    (value: string) => {
      // Update local state immediately for responsive UI
      setLocalSearchValue(value);

      // Debounce the callback to parent
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }

      debounceTimerRef.current = setTimeout(() => {
        if (onSearch) {
          onSearch(value);
        }
      }, 500);
    },
    [onSearch],
  );

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const subscriptions = [
      budgetTrackerService.selectedBudget$.subscribe({
        next: (b) => setSelectedBudget(b ?? undefined),
        error: (error) =>
          console.error('Selected budget subscription error:', error),
      }),
    ];

    return () => {
      subscriptions.forEach((subscription) => subscription.unsubscribe());
    };
  }, [budgetTrackerService]);

  // Focus search input when shown
  useEffect(() => {
    if (showSearch && searchbarRef.current) {
      setTimeout(() => {
        searchbarRef.current?.setFocus();
      }, 100);
    }
  }, [showSearch]);

  // Close popover on window resize
  useEffect(() => {
    const handleResize = () => {
      if (showPopover) {
        setShowPopover(null);
      }
    };

    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, [showPopover]);

  const goToBudgets = () => {
    history.push(ROUTES.BUDGET_TRACKER_BUDGETS);
  };

  const goToHome = () => {
    history.push(ROUTES.HOME);
  };

  const handleMenuToggle = (e: React.MouseEvent) => {
    // Always show popover using native event for proper positioning
    setShowPopover(e.nativeEvent);
  };

  return (
    <IonHeader>
      <IonToolbar>
        <IonButtons slot="start" className="header-buttons">
          <div className="left-section">
            <img
              src="/logo.png"
              alt="Logo"
              className={`logo ${user && 'authenticated'}`}
              onClick={goToHome}
              style={{ cursor: 'pointer' }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  goToHome();
                }
              }}
              aria-label="Go to home"
            />
            <div className="title-container">
              <div
                className={`app-title desktop-only ${(selectedBudget || subtitle) && 'budget-selected'}`}
              >
                Essential Budget
              </div>
              {selectedBudget && (
                <div className="budget-name" title={selectedBudget.nm}>
                  <span className="budget-chip desktop-only">
                    {selectedBudget.nm}
                  </span>
                  <span className="budget-text mobile-only">
                    {selectedBudget.nm}
                  </span>
                </div>
              )}
              {!selectedBudget && subtitle && (
                <div className="budget-name" title={subtitle}>
                  <span className="budget-chip desktop-only">{subtitle}</span>
                  <span className="budget-text mobile-only">{subtitle}</span>
                </div>
              )}
            </div>
          </div>

          <div className="budget-container">
            {/* Empty spacer div for center column */}
          </div>

          <div className="right-buttons">
            {/* {!isInHomeRoute && (
              <IonButton
                onClick={goToBudgets}
                aria-label="All Budgets"
                title="All Budgets"
              >
                <IonIcon slot="icon-only" src="/icons/home.svg" />
              </IonButton>
            )} */}

            {onSearch && (
              <div>
                {filteredCount > 0 && (
                  <ScalableBadge className="search-count-badge">
                    {filteredCount}
                  </ScalableBadge>
                )}
                <IonButton
                  className={filteredCount ? 'filtered-search-button' : ''}
                  onClick={() => setShowSearch(!showSearch)}
                  aria-label="Search"
                  title="Search"
                >
                  <IonIcon slot="icon-only" icon={search} />
                </IonButton>
              </div>
            )}
            <ThemeToggle />
            {user && (
              <IonButton
                onClick={handleMenuToggle}
                aria-label="Menu"
                title="Menu"
              >
                <IonIcon slot="icon-only" icon={menu} />
              </IonButton>
            )}
          </div>
        </IonButtons>

        {/* Popover menu */}
        <IonPopover
          isOpen={!!showPopover}
          event={showPopover}
          onDidDismiss={() => setShowPopover(null)}
          showBackdrop={true}
          dismissOnSelect={true}
          keepContentsMounted={true}
          side="bottom"
          alignment="end"
        >
          <HamburgerMenu onDismiss={() => setShowPopover(null)} />
        </IonPopover>
      </IonToolbar>
      {showSearch && (
        <IonToolbar>
          <IonSearchbar
            ref={searchbarRef}
            placeholder="Search"
            aria-label="Search bar"
            value={localSearchValue}
            onIonInput={(e) => handleSearchInput(e.detail.value || '')}
            debounce={0} // We handle debouncing ourselves with 500ms delay
            animated={true}
            autoFocus={true}
            showClearButton="always"
          />
        </IonToolbar>
      )}
      {(selectedBudget || subtitle) && additionalToolbar}
    </IonHeader>
  );
};

export default AppHeader;
