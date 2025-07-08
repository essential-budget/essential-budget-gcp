# Core Infrastructure

The core infrastructure provides reusable components, utilities, and services that can be shared across multiple applications. This layer is designed to be application-agnostic and contains no domain-specific business logic.

## Overview

The core infrastructure is organized into several key areas:

- **Components** - Reusable UI components built with Ionic Framework
- **Configuration** - Firebase and other service configurations
- **Features** - Core application features like authentication and routing
- **Hooks** - Custom React hooks for common functionality
- **Repositories** - Data access layer with Firestore integration
- **Route Guards** - Authentication and authorization protection
- **Types** - Core TypeScript interfaces and types
- **Utils** - Utility functions and helpers

## Structure

```
src/core/
├── components/              # Reusable UI components
│   ├── AppHeader/          # Application header with navigation
│   ├── ColorPicker/        # Color selection component
│   ├── CurrencyInput/      # Currency input with formatting
│   ├── DataGrid/           # AG Grid integration with theming
│   ├── DelayedSpinner.tsx  # Loading spinner with delay
│   ├── EmptyListMessage/   # Empty state messaging
│   ├── FormError/          # Form validation error display
│   ├── Icon/               # Icon component with Lucide integration
│   ├── IconPicker/         # Icon selection component
│   ├── Popover/            # Popover component
│   ├── RadioSelector/      # Radio button group
│   ├── SortableTree/       # Drag-and-drop tree component
│   ├── StandardModalLayout.tsx # Modal layout wrapper
│   └── ThemeToggle.tsx     # Dark/light theme toggle
├── config/                 # Configuration files
│   └── firebase-config.ts  # Firebase initialization
├── features/               # Core features
│   ├── about/             # About page feature
│   ├── app/               # Main app structure and routing
│   ├── error-logging/     # Error tracking system
│   ├── icons/             # Icon management with generation
│   ├── platform/          # Platform-specific services
│   ├── user-account/      # Authentication and user management
│   └── user-settings/     # User preferences
├── hooks/                 # Custom React hooks
│   ├── useSearch.ts       # Search functionality
│   └── useWindowSize.ts   # Window size tracking
├── repositories/          # Data access layer
│   ├── FirestoreRepository.ts  # Base Firestore repository
│   └── Repository.ts      # Repository interface
├── route-guards/          # Route protection
│   └── PrivateRoute.tsx   # Authentication guard
├── types.ts              # Core type definitions
└── utils/                # Utility functions
    ├── DateUtils.ts       # Date manipulation
    ├── FullTextIndexingUtils.ts  # Search indexing
    ├── IntlUtils.ts       # Internationalization
    ├── ItemEventCalculator.ts    # Event calculation
    ├── NumberUtils.ts     # Number formatting
    ├── ObjectUtils.ts     # Object manipulation
    ├── SearchUtils.ts     # Search helpers
    ├── SortUtils.ts       # Sorting utilities
    ├── StorageUtils.ts    # Local storage helpers
    └── WindowUtils.ts     # Window utilities
```

## Key Components

### UI Components

All UI components are built with Ionic Framework 8 and follow these patterns:

- **TypeScript interfaces** for props and state
- **Functional components** with React hooks
- **SASS styling** (no Tailwind)
- **Accessibility support** built-in
- **Mobile-first design** approach

#### Notable Components:

- **DataGrid** - Advanced grid component with AG Grid integration, theming support, and custom renderers
- **SortableTree** - Drag-and-drop tree component with keyboard navigation
- **Icon** - Unified icon component supporting Lucide icons
- **CurrencyInput** - Formatted currency input with validation
- **ColorPicker** - Color selection with predefined palettes

### Repository Pattern

The repository layer provides a clean abstraction for data access:

```typescript
// Base repository interface
interface Repository<T extends { id: string }> {
  generateId(): string;
  getAll(): Promise<T[]>;
  getById(id: string): Promise<T | null>;
  create(item: T, batch?: WriteBatch): Promise<void>;
  update(item: Partial<T> & { id: string }, batch?: WriteBatch): Promise<void>;
  delete(id: string, batch?: WriteBatch): Promise<void>;
  dispose(): void;
}
```

**FirestoreRepository** provides a base implementation with:
- Automatic ID generation
- Serialization/deserialization
- Batch operation support
- Type safety with TypeScript generics

### Custom Hooks

Reusable React hooks for common functionality:

- **useSearch** - Text search with debouncing
- **useWindowSize** - Responsive window size tracking

### Utilities

Comprehensive utility functions covering:

- **Date manipulation** - Formatting, parsing, calculations
- **Number formatting** - Currency, percentages, localization
- **Search indexing** - Full-text search support
- **Object manipulation** - Deep cloning, merging, validation
- **Storage helpers** - Local storage abstraction
- **Sorting utilities** - Multi-field sorting, custom comparators

## Configuration

### Firebase Configuration

Located in `config/firebase-config.ts`, provides:
- Firebase app initialization
- Firestore database connection
- Authentication setup
- Environment-specific configuration

## Type System

### Core Types

Base interfaces and types used throughout the application:

```typescript
// Core entity interfaces
interface EntityWithId {
  id: string;
}

interface OrderedEntityWithId {
  id: string;
  index: number;
}
```

## Design Patterns

### Component Patterns

1. **Composition over Inheritance** - Components compose smaller parts
2. **Props Interface** - All components have strongly typed props
3. **Event Handlers** - Consistent event handling patterns
4. **Loading States** - Built-in loading and error states

### Data Patterns

1. **Repository Pattern** - Abstracted data access
2. **Observable Streams** - RxJS for reactive data
3. **Batch Operations** - Efficient bulk operations
4. **Type Safety** - Full TypeScript coverage

### Styling Patterns

1. **SASS Modules** - Scoped styling
2. **Ionic Theming** - CSS custom properties
3. **Responsive Design** - Mobile-first approach
4. **Dark Mode** - Built-in theme switching

## Usage Guidelines

### When to Use Core Components

- Building new applications that need proven UI components
- Requiring consistent user experience across apps
- Needing Firebase integration with TypeScript
- Wanting mobile-first responsive design

### Extension Points

- **Custom Components** - Extend base components for specific needs
- **Repository Implementations** - Create new data sources
- **Utility Functions** - Add domain-specific helpers
- **Hooks** - Create application-specific hooks

### Integration Requirements

- **React 19+** - Modern React features
- **TypeScript** - Full type safety
- **Ionic Framework 8** - Mobile UI components
- **Firebase** - Backend services
- **SASS** - Styling preprocessor

## Testing

Core components should be tested with:
- **Unit Tests** - Component behavior testing
- **Integration Tests** - Service integration testing
- **Type Tests** - TypeScript interface validation
- **Accessibility Tests** - A11y compliance

## Performance Considerations

### Component Performance
- **Lazy Loading** - Components load on demand
- **Memoization** - React.memo for expensive components
- **Virtual Scrolling** - For large data sets
- **Bundle Optimization** - Tree-shaking friendly exports

### Financial Data Performance Patterns

**Critical Pattern for Financial Applications**: When working with RxJS observables in React components for financial data, follow these performance patterns to ensure data integrity and optimal UI updates:

```typescript
useEffect(() => {
  const subscription = dataService.stream$.subscribe({
    next: (data) => {
      requestAnimationFrame(() => {
        setData(data);
        setIsLoading(false);
      });
    },
    error: (error) => {
      console.error('Error:', error);
      setIsLoading(false);
    },
  });
  return () => subscription.unsubscribe();
}, [dataService]);
```

#### Key Principles for Financial Data

1. **Process All Financial Data**
   - No debouncing or coalescing for financial streams
   - Maintain complete data integrity
   - Process every financial event to prevent calculation errors

2. **Optimize UI Updates**
   - Use `requestAnimationFrame` for state changes
   - Align state updates with browser paint cycles
   - Prevent layout thrashing during rapid updates

3. **Error Handling**
   - Proper error state management for financial operations
   - Maintain loading states throughout async operations
   - Log errors comprehensively for debugging financial calculations

#### AG Grid Performance

For financial data grids, use these optimized settings:

```typescript
const gridOptions = {
  rowBuffer: 10,
  suppressRowVirtualisation: false,
  suppressColumnVirtualisation: false,
  // Financial-specific optimizations
  enableRangeSelection: true,
  suppressAggFuncInHeader: true,
  rowGroupPanelShow: 'never',
};
```

#### Memory Management for Financial Data

- **Clean Subscription Management** - Always unsubscribe from financial data streams
- **Proper Error Handling** - Handle financial calculation errors gracefully  
- **Resource Cleanup** - Dispose of expensive financial calculation resources
- **Data Integrity** - Process all events without data loss

## Contributing

When adding to the core infrastructure:

1. **Keep it Generic** - Avoid domain-specific logic
2. **Document Thoroughly** - Include usage examples
3. **Test Comprehensively** - Unit and integration tests
4. **Follow Patterns** - Consistent with existing code
5. **Type Everything** - Full TypeScript coverage

## Migration Guide

For migrating existing applications to use the core infrastructure:

1. **Identify Common Components** - Extract reusable parts
2. **Abstract Data Access** - Implement repository pattern
3. **Standardize Styling** - Use SASS and Ionic theming
4. **Add Type Safety** - Implement TypeScript interfaces
5. **Test Integration** - Verify all functionality works

## Development Best Practices

### Monitoring & Debugging
- **React DevTools Profiler** - Monitor component performance
- **Memory Usage Tracking** - Watch for memory leaks in long-running sessions
- **Error Logs** - Comprehensive logging for debugging issues
- **Loading State Management** - Proper handling of async operations

### Code Quality Standards
- **Clean Subscription Management** - Proper RxJS subscription lifecycle
- **Proper Error Handling** - Graceful degradation and user feedback
- **Resource Cleanup** - Memory and subscription cleanup in useEffect
- **Type Safety** - Full TypeScript coverage with strict mode

### Financial Data Integrity
- **Process All Events** - Never skip or debounce financial data updates
- **Maintain Consistency** - Ensure financial calculations remain accurate
- **Verify Calculations** - Test financial algorithms comprehensively
- **Audit Trail** - Log all financial data modifications for debugging