import {
  IonHeader,
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  IonSearchbar,
  IonBadge,
  IonPopover,
} from '@ionic/react';
import {
  chevronBack,
  swapHorizontal,
  arrowForward,
  search,
  menu,
} from 'ionicons/icons';
import { ReactNode, useEffect, useState } from 'react';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { Budget } from '@/features/budget-tracker/types';
import { ThemeToggle } from '@/core/components/ThemeToggle';
import { useHistory, useLocation } from 'react-router';
import { ROUTES } from '@/core/features/app/Routes';
import HamburgerMenu from '@/core/features/app/components/HamburgerMenu';
import './AppHeader.scss';
import { useApp } from '@/core/features/app/contexts/AppContext';

interface AppHeaderProps {
  additionalToolbar?: ReactNode;
  onSearch?: (query: string) => void;
  searchQuery?: string;
  filteredCount?: number;
}

const AppHeader: React.FC<AppHeaderProps> = ({
  additionalToolbar,
  onSearch,
  searchQuery = '',
  filteredCount = 0,
}) => {
  const {
    preferences,
    preferencesActions: { toggleMenu },
    budgetTrackerService,
    isMobile,
  } = useApp();
  const { user } = useAuth();
  const history = useHistory();
  const location = useLocation();
  const [showSearch, setShowSearch] = useState(false);
  const [selectedBudget, setSelectedBudget] = useState<Budget | undefined>();
  const [showPopover, setShowPopover] = useState<any>(null);
  const isInBudgetsRoute = location.pathname === ROUTES.BUDGET_TRACKER_BUDGETS;

  // console.log('>>> filteredCount', filteredCount);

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
  }, []);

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

  const swapBudget = () => {
    if (isInBudgetsRoute) {
      history.push(ROUTES.BUDGET_TRACKER_ACCOUNTS);
    } else {
      history.push(ROUTES.BUDGET_TRACKER_BUDGETS);
    }
  };

  const handleMenuToggle = (e: React.MouseEvent) => {
    if (isMobile) {
      // On mobile, show popover using native event for proper positioning
      setShowPopover(e.nativeEvent);
    } else {
      // On desktop, toggle the split pane
      toggleMenu();
    }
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
            />
            <div className="title-container">
              <div
                className={`app-title desktop-only ${selectedBudget && 'budget-selected'}`}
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
            </div>
          </div>

          <div className="budget-container">
            {/* Empty spacer div for center column */}
          </div>

          <div className="right-buttons">
            {selectedBudget && !isInBudgetsRoute && (
              <IonButton
                onClick={swapBudget}
                aria-label={isInBudgetsRoute ? 'Open Budget' : 'Swap Budget'}
              >
                <IonIcon
                  slot="icon-only"
                  icon={isInBudgetsRoute ? arrowForward : swapHorizontal}
                />
              </IonButton>
            )}
            {onSearch && (
              <div>
                {filteredCount > 0 && (
                  <IonBadge className="search-count-badge">
                    {filteredCount}
                  </IonBadge>
                )}
                <IonButton
                  className={filteredCount ? 'filtered-search-button' : ''}
                  onClick={() => setShowSearch(!showSearch)}
                  aria-label="Show or hide search bar"
                >
                  <IonIcon slot="icon-only" icon={search} />
                </IonButton>
              </div>
            )}
            <ThemeToggle />
            {user && (
              <IonButton
                onClick={handleMenuToggle}
                aria-label={
                  preferences.isMenuOpen ? 'Collapse menu' : 'Expand menu'
                }
              >
                <IonIcon
                  slot="icon-only"
                  icon={
                    preferences.isMenuOpen && !isMobile ? chevronBack : menu
                  }
                />
              </IonButton>
            )}
          </div>
        </IonButtons>

        {/* Popover menu for mobile */}
        {isMobile && (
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
            <HamburgerMenu
              isPopover={true}
              onDismiss={() => setShowPopover(null)}
            />
          </IonPopover>
        )}
      </IonToolbar>
      {showSearch && (
        <IonToolbar>
          <IonSearchbar
            placeholder="Search"
            aria-label="Search bar"
            value={searchQuery}
            onIonInput={(e) => onSearch && onSearch(e.detail.value || '')}
            debounce={0} // We handle debouncing ourselves
            animated={true}
            autoFocus={true}
            showClearButton="always"
          />
        </IonToolbar>
      )}
      {selectedBudget && additionalToolbar}
    </IonHeader>
  );
};

export default AppHeader;
