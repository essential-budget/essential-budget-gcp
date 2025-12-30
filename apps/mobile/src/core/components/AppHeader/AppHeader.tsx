import {
  IonHeader,
  IonSearchbar,
  IonModal,
  IonPopover,
} from '@ionic/react';
import { search, menu, close } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { ReactNode, useEffect, useRef, useState, useCallback } from 'react';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { ThemeToggle } from '@/core/components/ThemeToggle';
import { useHistory } from 'react-router';
import { ROUTES } from '@/core/features/app/Routes';
import HamburgerMenu from '@/core/features/app/components/HamburgerMenu';
import NotificationBadge, {
  NOTIFICATION_TRIGGER_ID,
} from '@/core/features/notifications/components/NotificationBadge';
import NotificationPanel from '@/core/features/notifications/components/NotificationPanel';
import './AppHeader.scss';

// Approximate icon button width in pixels (scales with font size via rem)
const ICON_BUTTON_WIDTH = 44;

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
  const [menuOpen, setMenuOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.innerWidth < 768,
  );
  // Visibility states for icons - controlled by JS based on available space
  const [showThemeToggle, setShowThemeToggle] = useState(true);
  const [showSearchButton, setShowSearchButton] = useState(true);
  // Refs for measuring available space
  const headerButtonsRef = useRef<HTMLDivElement>(null);
  const leftSectionRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line no-undef
  const popoverRef = useRef<HTMLIonPopoverElement>(null);
  // eslint-disable-next-line no-undef
  const searchbarRef = useRef<HTMLIonSearchbarElement>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [localSearchValue, setLocalSearchValue] = useState(searchQuery);

  // Track screen size for menu type
  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile((prev) => {
        if (prev === mobile) return prev;
        // Close popover on resize to mobile
        if (mobile) {
          popoverRef.current?.dismiss();
        }
        return mobile;
      });
    };
    // Debounce resize handler
    let rafId: number;
    const debouncedResize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(handleResize);
    };
    window.addEventListener('resize', debouncedResize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', debouncedResize);
    };
  }, []);

  // Calculate icon visibility based on actual available space
  // Priority (always shown → hide first): hamburger, notification, search, theme toggle
  useEffect(() => {
    const updateIconVisibility = () => {
      if (!headerButtonsRef.current || !leftSectionRef.current) return;

      const containerWidth = headerButtonsRef.current.offsetWidth;
      const leftSectionWidth = leftSectionRef.current.offsetWidth;

      // Get font scale factor to scale icon button width
      const fontScaleFactor = parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--user-font-scale-factor') ||
          '1',
      );
      const scaledIconWidth = ICON_BUTTON_WIDTH * fontScaleFactor;

      // Calculate space needed for always-visible icons (hamburger + notification when logged in)
      // These are always shown, so we need space for them
      const alwaysVisibleCount = user ? 2 : 0; // hamburger + notification
      const alwaysVisibleWidth = alwaysVisibleCount * scaledIconWidth;

      // Available space for optional icons (search + theme toggle)
      const availableSpace = containerWidth - leftSectionWidth - alwaysVisibleWidth;

      // Show icons if there's enough space (with small buffer for padding)
      const buffer = 8;
      setShowSearchButton(onSearch ? availableSpace >= scaledIconWidth + buffer : false);
      setShowThemeToggle(availableSpace >= scaledIconWidth * 2 + buffer);
    };

    // Run after layout settles
    const timeoutId = setTimeout(updateIconVisibility, 50);

    // Use ResizeObserver for accurate size tracking
    const resizeObserver = new ResizeObserver(() => {
      requestAnimationFrame(updateIconVisibility);
    });

    if (headerButtonsRef.current) {
      resizeObserver.observe(headerButtonsRef.current);
    }
    if (leftSectionRef.current) {
      resizeObserver.observe(leftSectionRef.current);
    }

    // Also watch for font size changes
    const mutationObserver = new MutationObserver(() => {
      requestAnimationFrame(updateIconVisibility);
    });
    mutationObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style'],
    });

    return () => {
      clearTimeout(timeoutId);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, [user, onSearch]);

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

  const goToHome = () => {
    history.push(ROUTES.HOME);
  };

  const closeMenu = () => {
    setMenuOpen(false);
    popoverRef.current?.dismiss();
  };

  const handleMenuClick = () => {
    if (isMobile) {
      setMenuOpen(true);
    }
    // Desktop: popover opens via trigger
  };

  const menuCloseItems: EBToolbarItem[] = [
    {
      id: 'close-menu',
      icon: close,
      label: 'Close',
      onClick: closeMenu,
    },
  ];

  return (
    <IonHeader>
      <EBToolbar className="app-header-toolbar">
        <div className="header-buttons" ref={headerButtonsRef}>
          <div className="left-section" ref={leftSectionRef}>
            <div className="logo-title-row">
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
              <div className="title-area">
                <div className="title-wrapper">
                  <div className={`app-title ${contextName && 'budget-selected'}`}>
                    {featureName || 'Essential Budget'}
                  </div>
                  {contextActionButton}
                </div>
                {/* Desktop: budget chip under title */}
                {contextName && (
                  <div className="budget-name desktop-only" title={contextName}>
                    <span className="budget-chip">{contextName}</span>
                  </div>
                )}
              </div>
            </div>
            {/* Mobile: budget chip on its own row, left-aligned */}
            {contextName && (
              <div className="budget-name mobile-only" title={contextName}>
                <span className="budget-chip">{contextName}</span>
              </div>
            )}
          </div>

          <div className="right-buttons">
            {extraButtons}
            {onSearch && showSearchButton && (
              <div className="search-button-wrapper">
                <IconButton
                  ionIcon={search}
                  onClick={() => setShowSearch(!showSearch)}
                  ariaLabel="Search"
                  badgeCount={filteredCount}
                  showBadgeWhenZero={!!localSearchValue.trim()}
                />
              </div>
            )}
            {showThemeToggle && (
              <div className="theme-toggle-wrapper">
                <ThemeToggle />
              </div>
            )}
            {user && (
              <div className="notification-badge-wrapper">
                <NotificationBadge />
                <NotificationPanel triggerId={NOTIFICATION_TRIGGER_ID} />
              </div>
            )}
            {user && (
              <>
                <IconButton
                  id="main-menu-button"
                  ionIcon={menu}
                  onClick={handleMenuClick}
                  ariaLabel="Menu"
                />
                {/* Desktop: Popover menu */}
                <IonPopover
                  ref={popoverRef}
                  trigger="main-menu-button"
                  triggerAction="click"
                  className="main-menu-popover"
                  dismissOnSelect
                >
                  <HamburgerMenu
                    onDismiss={closeMenu}
                    onSearchClick={onSearch ? () => setShowSearch(!showSearch) : undefined}
                  />
                </IonPopover>
                {/* Mobile: Full-screen modal */}
                <IonModal
                  isOpen={menuOpen && isMobile}
                  onDidDismiss={closeMenu}
                  className="main-menu-modal"
                >
                  <EBToolbar title="Menu" titleAlign="left" rightItems={menuCloseItems} />
                  <HamburgerMenu
                    onDismiss={closeMenu}
                    onSearchClick={onSearch ? () => setShowSearch(!showSearch) : undefined}
                  />
                </IonModal>
              </>
            )}
          </div>
        </div>
      </EBToolbar>
      {showSearch && (
        <EBToolbar
          expandCenterContent
          centerContent={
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
              style={{ padding: 0, margin: 0 }}
            />
          }
        />
      )}
      {additionalToolbar}
    </IonHeader>
  );
};

export default AppHeader;
