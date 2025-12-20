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
import { ReactNode, useEffect, useRef, useState, useCallback, useId } from 'react';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { ThemeToggle } from '@/core/components/ThemeToggle';
import { useHistory } from 'react-router';
import { ROUTES } from '@/core/features/app/Routes';
import HamburgerMenu from '@/core/features/app/components/HamburgerMenu';
import { ScalableBadge } from '@/core/components/ScalableBadge';
import NotificationBadge, {
  NOTIFICATION_TRIGGER_ID,
} from '@/core/features/notifications/components/NotificationBadge';
import NotificationPanel from '@/core/features/notifications/components/NotificationPanel';
import './AppHeader.scss';

interface AppHeaderProps {
  additionalToolbar?: ReactNode;
  onSearch?: (query: string) => void;
  searchQuery?: string;
  filteredCount?: number;
  /** Feature name to show as main title (e.g., 'Budgets', 'Themes', 'Icon Sets') */
  featureName?: string;
  /** Context name to show below title (e.g., budget name, icon set name, theme name) */
  contextName?: string;
  /** Action button to render next to the context name (e.g., edit button) */
  contextActionButton?: ReactNode;
  /** Extra buttons to render in the header toolbar */
  extraButtons?: ReactNode;
}

const AppHeader: React.FC<AppHeaderProps> = ({
  additionalToolbar,
  onSearch,
  searchQuery = '',
  filteredCount = 0,
  featureName,
  contextName,
  contextActionButton,
  extraButtons,
}) => {
  const { user } = useAuth();
  const history = useHistory();
  const [showSearch, setShowSearch] = useState(false);
  // eslint-disable-next-line no-undef
  const popoverRef = useRef<HTMLIonPopoverElement>(null);
  // eslint-disable-next-line no-undef
  const searchbarRef = useRef<HTMLIonSearchbarElement>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [localSearchValue, setLocalSearchValue] = useState(searchQuery);

  // Generate a unique ID for this instance of the menu button
  const uniqueMenuId = useId();
  const menuButtonId = `main-menu-button-${uniqueMenuId.replace(/:/g, '')}`;

  // Sync local value when parent search query changes (e.g., on clear)
  useEffect(() => {
    setLocalSearchValue(searchQuery);
  }, [searchQuery]);

  // Reset search bar visibility when navigating between pages
  useEffect(() => {
    setShowSearch(false);
  }, [onSearch]);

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
      popoverRef.current?.dismiss();
    };

    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  const goToHome = () => {
    history.push(ROUTES.HOME);
  };

  const dismissPopover = () => {
    popoverRef.current?.dismiss();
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
            <div className="title-wrapper">
              <div className="title-container">
                <div className={`app-title ${contextName && 'budget-selected'}`}>
                  {featureName || 'Essential Budget'}
                </div>
                {contextName && (
                  <div className="budget-name" title={contextName}>
                    <span className="budget-chip">{contextName}</span>
                  </div>
                )}
              </div>
              {contextActionButton}
            </div>
          </div>

          <div className="budget-container">
            {/* Empty spacer div for center column */}
          </div>

          <div className="right-buttons">
            {extraButtons}
            {user && (
              <>
                <NotificationBadge />
                <NotificationPanel triggerId={NOTIFICATION_TRIGGER_ID} />
              </>
            )}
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
              <>
                <IonButton id={menuButtonId} aria-label="Menu" title="Menu">
                  <IonIcon slot="icon-only" icon={menu} />
                </IonButton>
                {/* Popover menu - only render when trigger button exists */}
                <IonPopover
                  ref={popoverRef}
                  className="main-menu-popover"
                  trigger={menuButtonId}
                  triggerAction="click"
                  showBackdrop={true}
                  dismissOnSelect={true}
                >
                  <HamburgerMenu onDismiss={dismissPopover} />
                </IonPopover>
              </>
            )}
          </div>
        </IonButtons>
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
      {additionalToolbar}
    </IonHeader>
  );
};

export default AppHeader;
