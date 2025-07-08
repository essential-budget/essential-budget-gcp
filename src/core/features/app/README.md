# App Feature

The app feature provides the core application structure, routing, and global state management. It serves as the foundation for the entire application and manages the integration of all other features.

## Overview

This feature is responsible for:
- **Application Structure** - Main app component with theme management
- **Routing Configuration** - Route definitions and navigation
- **Global State Management** - Application-wide context and state
- **Layout Management** - Split pane layout with resizable panels
- **Platform Detection** - Mobile/desktop and orientation detection
- **Theme Management** - Dark/light theme switching
- **Subscription Management** - Premium feature access

## Structure

```
src/core/features/app/
├── App.tsx                    # Main application component
├── Routes.ts                  # Route definitions
├── components/
│   ├── DraggableSplitPane.tsx # Resizable split pane layout
│   └── SideMenu.tsx          # Application side menu
└── contexts/
    └── AppContext.tsx        # Global application context
```

## Key Components

### App.tsx
Main application component that provides:
- **Theme Management** - Dark/light mode with persistent preferences
- **Status Bar Configuration** - Mobile platform status bar theming
- **Authentication State** - User authentication state management
- **Route Configuration** - Application routing setup
- **Layout Structure** - Split pane layout with side menu

```typescript
// Theme management with preferences
const [isDark, setIsDark] = useState<boolean | null>(null);
const toggleTheme = async () => {
  const newTheme = !isDark;
  setIsDark(newTheme);
  await configureStatusBarImmediate(newTheme);
};

// Application structure
return (
  <IonApp className={darkClasses.join(' ')}>
    <ThemeContext.Provider value={{ isDark, toggleTheme }}>
      <PlatformIconProvider>
        <AuthProvider>
          <AppProvider>
            <IonReactRouter>
              <AppContent />
            </IonReactRouter>
          </AppProvider>
        </AuthProvider>
      </PlatformIconProvider>
    </ThemeContext.Provider>
  </IonApp>
);
```

### Routes.ts
Centralized route definitions for the application:

```typescript
export const ROUTES = {
  LOGIN: '/login',
  BUDGET_TRACKER: '/tracker',
  BUDGET_TRACKER_BUDGETS: '/tracker/budgets',
  BUDGET_TRACKER_TABS: '/tracker/budget',
  BUDGET_TRACKER_ACCOUNTS: '/tracker/budget/accounts',
  BUDGET_TRACKER_CATEGORIES: '/tracker/budget/categories',
  BUDGET_TRACKER_ITEMS: '/tracker/budget/items',
  BUDGET_TRACKER_PLANNER: '/tracker/budget/planner',
  BUDGET_TRACKER_HISTORY: '/tracker/budget/history',
  ABOUT: '/about',
  USER_ACCOUNT: '/user/account',
  USER_SETTINGS: '/user/settings',
};
```

### AppContext.tsx
Global application context providing:
- **BudgetTrackerService** - Main service instance
- **Preferences Management** - Theme and menu preferences
- **Platform Detection** - Device and orientation detection
- **Subscription Management** - Premium feature access
- **State Management** - Global application state

```typescript
interface AppContextType {
  budgetTrackerService: BudgetTrackerService;
  preferences: PreferencesState;
  preferencesActions: PreferencesActions;
  isMobile: boolean;
  isIPhone: boolean;
  isPortrait: boolean;
  selectedBudget: Budget | undefined;
  currency: string;
  budgets: Budget[] | null;
  subscriptionInfo: SubscriptionInfo | null;
  hasActiveSubscription: boolean;
  canAccessPremiumFeatures: boolean;
}
```

### DraggableSplitPane.tsx
Resizable split pane component with:
- **Drag Resizing** - Mouse and keyboard-based resizing
- **Responsive Behavior** - Adapts to mobile/desktop layouts
- **Accessibility** - ARIA attributes and keyboard navigation
- **Persistent Width** - Maintains panel width across sessions

```typescript
// Configurable width constraints
const MAX_MENU_WIDTH = 350;
const DEFAULT_MENU_WIDTH = 250;
const MIN_MENU_WIDTH = 10;

// Draggable resize handle
const handleMouseDown = (e: React.MouseEvent) => {
  setIsDragging(true);
  startXRef.current = e.clientX;
  startWidthRef.current = menuWidth;
  document.body.style.cursor = 'col-resize';
};
```

## Data Flow

### Service Integration
The app feature integrates all repository services:

```typescript
// Repository instances
const userRepository = new FirestoreUserRepository(db);
const budgetRepository = new FirestoreBudgetRepository(db);
const accountRepository = new FirestoreAccountRepository(db);
const categoryRepository = new FirestoreCategoryRepository(db);
const itemRepository = new FirestoreItemRepository(db, accountRepository, categoryRepository);
const itemChangeRepository = new FirestoreItemChangeRepository(db);
const historyRepository = new FirestoreHistoryRepository(db);
const errorRepository = new FirestoreErrorRepository(db);

// Service singleton
const budgetTrackerService = BudgetTrackerService.getInstance({
  userRepository,
  budgetRepository,
  accountRepository,
  categoryRepository,
  itemRepository,
  itemChangeRepository,
  historyRepository,
  errorRepository,
  firestore: db,
});
```

### State Management
Global state is managed through React Context:

```typescript
// Budget state subscription
useEffect(() => {
  const subscriptions = [
    budgetTrackerService.budgets$.subscribe({
      next: (newBudgets) => {
        if (newBudgets === null) {
          setBudgets(null); // Loading state
        } else {
          const sortedBudgets = [...newBudgets].sort((a, b) => a.sort - b.sort);
          setBudgets(sortedBudgets);
        }
      },
      error: (error) => {
        console.error('Budget subscription error:', error);
        setBudgets(null);
      },
    }),
  ];

  return () => subscriptions.forEach(sub => sub.unsubscribe());
}, [budgetTrackerService]);
```

## Features

### Theme Management
- **Dark/Light Mode** - System preference detection
- **Persistent Preferences** - Capacitor preferences storage
- **Status Bar Integration** - Mobile platform status bar theming
- **CSS Custom Properties** - Ionic theming system

### Layout Management
- **Split Pane Layout** - Resizable sidebar with main content
- **Responsive Design** - Adapts to mobile/desktop layouts
- **Menu State Management** - Persistent menu open/closed state
- **Keyboard Navigation** - Accessibility support

### Platform Detection
- **Mobile Detection** - Ionic platform detection
- **iOS Detection** - Platform-specific behavior
- **Orientation Detection** - Portrait/landscape handling
- **Responsive Behavior** - Layout adaptation

### Subscription Management
- **Premium Features** - Feature access control
- **Subscription Status** - Real-time subscription monitoring
- **Platform Support** - iOS/Android/Web subscription handling
- **Delegate Pattern** - Event-driven subscription updates

## Integration Points

### External Dependencies
- **Ionic Framework** - UI components and platform detection
- **React Router** - Navigation and routing
- **Capacitor** - Native platform integration
- **Firebase** - Authentication and data persistence

### Internal Dependencies
- **Auth Context** - User authentication state
- **Budget Tracker Service** - Main application service
- **Subscription Service** - Premium feature management
- **Platform Icon Context** - Icon theming

## Configuration

### Theme Configuration
```typescript
const THEME_PREFERENCE_KEY = 'budgetAppTheme';
const MENU_PREFERENCE_KEY = 'budgetAppMenuOpen';

// Theme initialization
const getInitialTheme = async (): Promise<boolean> => {
  try {
    const { value } = await Preferences.get({ key: THEME_PREFERENCE_KEY });
    return value ? JSON.parse(value) : false;
  } catch (error) {
    console.error('Error reading theme preference:', error);
    return false;
  }
};
```

### Status Bar Configuration
```typescript
// Enhanced status bar configuration for mobile platforms
const configureStatusBar = async (isDark: boolean) => {
  if (isPlatform('android')) {
    await EdgeToEdge.enable();
    await EdgeToEdge.setBackgroundColor({
      color: isDark ? '#1a1a1a' : '#ffffff',
    });
  }
  
  await StatusBar.setStyle({
    style: isDark ? Style.Dark : Style.Light,
  });
};
```

## Usage

### Using the App Context
```typescript
import { useApp } from '@/core/features/app/contexts/AppContext';

const Component = () => {
  const {
    budgetTrackerService,
    preferences,
    preferencesActions,
    isMobile,
    selectedBudget,
    canAccessPremiumFeatures
  } = useApp();

  // Access global state and services
  const toggleTheme = () => preferencesActions.toggleTheme();
  const budget = selectedBudget?.nm;
  const isPremium = canAccessPremiumFeatures;
};
```

### Route Navigation
```typescript
import { ROUTES } from '@/core/features/app/Routes';
import { useHistory } from 'react-router-dom';

const Navigation = () => {
  const history = useHistory();
  
  const navigateToBudgets = () => {
    history.push(ROUTES.BUDGET_TRACKER_BUDGETS);
  };
};
```

## Technical Implementation

### Context Provider Pattern
The app uses the React Context pattern for global state management with:
- **Provider Hierarchy** - Nested context providers
- **State Isolation** - Separate contexts for different concerns
- **Performance Optimization** - Memoized context values

### Observable Pattern
Integration with RxJS observables for reactive data:
- **Service Subscriptions** - Real-time data updates
- **Error Handling** - Graceful error recovery
- **Memory Management** - Proper subscription cleanup

### Responsive Design
Mobile-first responsive design with:
- **Breakpoint Detection** - CSS and JavaScript breakpoints
- **Layout Adaptation** - Dynamic layout changes
- **Touch Interactions** - Mobile-optimized interactions

## Performance Considerations

### State Management
- **Memoized Contexts** - Prevent unnecessary re-renders
- **Subscription Cleanup** - Proper resource management
- **Loading States** - Optimistic UI updates

### Layout Performance
- **CSS Transforms** - Hardware-accelerated animations
- **Debounced Events** - Throttled resize events
- **Lazy Loading** - Component lazy loading

## Testing

### Unit Tests
```typescript
describe('AppContext', () => {
  it('should provide budget tracker service', () => {
    const { result } = renderHook(() => useApp(), {
      wrapper: AppProvider
    });
    
    expect(result.current.budgetTrackerService).toBeDefined();
  });
});
```

### Integration Tests
```typescript
describe('Theme Management', () => {
  it('should toggle theme and persist preference', async () => {
    const { result } = renderHook(() => useApp(), {
      wrapper: AppProvider
    });
    
    await act(async () => {
      await result.current.preferencesActions.toggleTheme();
    });
    
    expect(result.current.preferences.isDark).toBe(true);
  });
});
```

## Migration Guide

### From Other React Apps
1. **Replace Router** - Use Ionic React Router
2. **Add Context Providers** - Wrap app with providers
3. **Update Navigation** - Use route constants
4. **Add Theme Support** - Implement theme context

### Adding New Features
1. **Create Feature Context** - If global state needed
2. **Add Routes** - Update Routes.ts
3. **Integrate Services** - Add to AppContext
4. **Update Navigation** - Add menu items