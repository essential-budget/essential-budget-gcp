# Budget Tracker Feature

The budget tracker is the core domain feature of the application, providing comprehensive personal budgeting functionality that embodies the "mindful budgeting" philosophy. It enables users to create unlimited budgets, track income and expenses, manage accounts, and plan financial activities with intelligent forecasting capabilities.

## Overview

The budget tracker feature provides:
- **Budget Management** - Create and organize multiple budgets with independent currencies
- **Account Tracking** - Monitor checking and savings accounts with real-time balance calculations
- **Category Organization** - Hierarchical categorization of income and expenses
- **Item Management** - Manage recurring income and expense items with complex scheduling
- **Financial Planning** - Advanced 2-year forecasting with drag-and-drop planning interface
- **Transaction History** - Comprehensive audit trail with advanced search capabilities
- **Real-time Updates** - Synchronized data across devices with offline support

## Key Features & User Experience

### Progressive Disclosure
The Budget Tracker follows a progressive disclosure pattern that aligns with the product philosophy of "simplicity over features":

1. **Start Simple**: Begin with basic account and category setup
2. **Add Complexity**: Gradually introduce advanced features like complex scheduling
3. **Scale Naturally**: System grows with user needs without overwhelming beginners
4. **Maintain Simplicity**: Core operations remain straightforward throughout

### Tab-Based Navigation
- **Logical Flow**: Each tab builds on previous setup (Budgets → Accounts → Categories → Items → Planner → History)
- **Conditional Enablement**: Tabs unlock as prerequisites are met
- **Persistent State**: Navigation state preserved across sessions
- **Quick Access**: Jump between any enabled tab for experienced users

### Mobile-First Design
- **Touch Optimization**: Large touch targets and intuitive gestures
- **Responsive Layout**: Adapts seamlessly to all screen sizes
- **Native Feel**: Platform-specific UI patterns for iOS and Android
- **Performance Focus**: Optimized rendering for mobile devices

## Advanced Features

### 1. Intelligent Scheduling System
- **Recurring Patterns**: Weekly, monthly, and custom frequencies with complex rules
- **One-Time Events**: Specific date transactions for irregular expenses
- **Complex Schedules**: Multiple schedules per item (e.g., bi-weekly pay + monthly bonus)
- **Event Modification**: Override individual occurrences without affecting base patterns
- **Smart Adjustments**: Automatic handling of weekend/holiday adjustments

### 2. Advanced 2-Year Forecasting
- **Automatic Projection**: Generate future events up to 2 years ahead
- **Running Balances**: Real-time calculation of account balance predictions
- **Scenario Planning**: Visual "what-if" analysis for financial decisions
- **Smart Calculations**: Handles leap years, varying month lengths, and complex patterns
- **Confidence Indicators**: Visual cues for prediction reliability

### 3. Visual Planning Interface
- **Drag-and-Drop Reordering**: Rearrange transactions within payment dates
- **Grouping Headers**: Organize by pay periods, weeks, or months for easier visualization
- **Color-Coded Balances**: Immediate visual feedback on positive/negative balances
- **Interactive Status Management**: Mark transactions as paid, resolved, or deleted
- **Account Balance Tracking**: Running totals across all accounts in real-time

### 4. Multi-Budget Architecture
- **Unlimited Budgets**: Create separate financial scenarios (personal, business, vacation planning)
- **Independent Currencies**: Each budget supports its own currency with proper formatting
- **Quick Switching**: Seamless transition between budgets with preserved state
- **Data Isolation**: Complete separation ensures privacy and organization

## Architecture

The budget tracker follows a feature-based architecture with clearly separated sub-features:

```
src/features/budget-tracker/
├── README.md                      # This overview
├── accounts-mgmt/                 # Account management
├── budgets-mgmt/                  # Budget management
├── categories-mgmt/               # Category organization
├── history/                       # Transaction history
├── items-mgmt/                    # Item management
├── planner/                       # Financial planning
├── services/                      # Core services
│   ├── BudgetTrackerService.ts    # Main service implementation
│   └── IBudgetTrackerService.ts   # Service interface
└── types.ts                       # Domain type definitions
```

## Sub-Features

### [Accounts Management](accounts-mgmt/README.md)
Manages user's checking and savings accounts:
- Create and edit account details
- Track account balances
- Organize accounts with icons and colors
- Account selection and switching

### [Budgets Management](budgets-mgmt/README.md)
Handles budget creation and organization:
- Create multiple budgets
- Budget selection and switching
- Budget settings and preferences
- Budget sharing and collaboration

### [Categories Management](categories-mgmt/README.md)
Organizes income and expense categories:
- Hierarchical category structure
- Income vs. expense categorization
- Custom icons and colors
- Category templates and suggestions

### [Items Management](items-mgmt/README.md)
Manages recurring income and expense items:
- Create scheduled transactions
- Complex scheduling patterns
- Item templates and duplication
- Automatic transaction generation

### [Financial Planning](planner/README.md)
Provides financial planning and forecasting:
- Cash flow forecasting
- Budget vs. actual analysis
- Future balance projections
- Payment scheduling optimization

### [Transaction History](history/README.md)
Tracks and searches transaction records:
- Comprehensive transaction history
- Advanced search and filtering
- Export and reporting capabilities
- Audit trail and reconciliation

## Core Service

### BudgetTrackerService
The main service that coordinates all budget tracker functionality:

```typescript
export interface IBudgetTrackerService {
  // Observable streams
  readonly user$: Observable<User | null>;
  readonly budgets$: Observable<Budget[] | null>;
  readonly selectedBudget$: Observable<Budget | null>;
  readonly accounts$: Observable<Account[] | null>;
  readonly categories$: Observable<Category[] | null>;
  readonly items$: Observable<Item[] | null>;
  readonly itemEvents$: Observable<GridItemEvent[]>;
  readonly historyItems$: Observable<HistoryItem[] | null>;

  // User Operations
  setUser(fbUser: FirebaseUser): Promise<void>;
  updateUserProfile(user: User): Promise<void>;

  // Budget Operations
  selectBudget(budgetId: string): Promise<void>;
  saveBudget(budget: Budget, select?: boolean): Promise<void>;
  deleteBudget(budgetId: string): Promise<void>;
  reorderBudgets(budgetId: string, newPosition: number): Promise<void>;

  // Account Operations
  selectAccount(accountId: string): void;
  saveAccount(account: Account, select?: boolean): Promise<void>;
  deleteAccount(accountId: string, replacementAccountId?: string): Promise<void>;
  
  // Category Operations
  selectCategory(categoryId: string): void;
  saveCategory(category: Category, select?: boolean): Promise<void>;
  deleteCategory(categoryId: string, replacementCategoryId?: string): Promise<void>;
  
  // Item Operations
  selectItem(itemId: string | null): void;
  saveItem(item: Item, select?: boolean): Promise<void>;
  deleteItem(itemId: string): Promise<void>;
  
  // Planning Operations
  recalculateItemEvents(headerType?: PlannerHeaderType, forecastYears?: number): Promise<void>;
  setHeaderType(headerType: PlannerHeaderType): Promise<void>;
  
  // History Operations
  searchHistory(searchText: string, options?: HistoryOptions): Promise<void>;
  loadMoreHistory(options?: HistoryOptions): Promise<void>;
  
  // Service Lifecycle
  dispose(): void;
}
```

## Data Models

### Core Domain Types

```typescript
// Budget
export interface Budget {
  id: string;
  usr: string;        // User ID
  nm: string;         // Name
  cur: string;        // Currency
  sort: number;       // Sort order
  x: boolean;         // Soft deleted
  ddt?: string;       // Deletion date
}

// Account
export interface Account {
  id: string;
  bgt: string;        // Budget ID
  nm: string;         // Name
  des: string;        // Description
  bal: number;        // Balance
  clr?: string;       // Foreground color
  bg?: string;        // Background color
  icn?: string;       // Icon name
  sort: number;       // Sort order
}

// Category
export interface Category {
  id: string;
  bgt: string;        // Budget ID
  typ: 'I' | 'E';     // Income or Expense
  nm: string;         // Name
  des?: string;       // Description
  icn?: string;       // Icon name
  clr?: string;       // Foreground color
  bg?: string;        // Background color
  sort?: number;      // Sort order
  par?: string;       // Parent category ID
  children?: Category[]; // Child categories (runtime only)
}

// Item
export interface Item {
  id: string;
  bgt: string;        // Budget ID
  nm: string;         // Name
  des?: string;       // Description
  act: string;        // Account ID
  cat: string;        // Category ID
  auto: boolean;      // Auto-pay indicator
  sort: number;       // Sort order
  del?: number[];     // Deleted event positions
  res?: number[];     // Resolved event positions
  sch: Schedule[];    // Schedules (runtime only)
  category: Category; // Category (runtime only)
  account: Account;   // Account (runtime only)
}

// Schedule
export interface Schedule {
  amt: number;        // Amount
  rep?: boolean;      // Repeats
  weekly?: boolean;   // Weekly (false = monthly)
  evy?: number;       // Every N intervals
  on?: Timestamp;     // One-time date
  dts?: Array<number>; // Monthly dates
  beg?: Timestamp;    // Start date
  hasEnd?: boolean;   // Has end date
  end?: Timestamp;    // End date
  dys?: Array<number>; // Weekdays
}

// Item Event
export interface ItemEvent {
  id: string;
  index: number;
  pos: number;        // Position in schedule
  nm: string;         // Name
  displayName: string;
  des?: string;       // Description
  sort: number;       // Sort order
  amt: number;        // Amount
  sts: ItemEventStatus; // Status
  dueOn: Timestamp;   // Due date
  payOn: Timestamp;   // Pay date
  adj: number;        // Adjustment days
  pdOn?: Timestamp;   // Paid date
  totals: { nm: string; bal: number }[]; // Running totals
  item: Item;         // Source item
  schedule: Schedule; // Source schedule
  change?: ItemEventChange; // User changes
}
```

## Data Flow

### Service Architecture
The budget tracker uses a centralized service architecture:

1. **Repository Layer** - Data access abstraction
2. **Service Layer** - Business logic and coordination
3. **Observable Streams** - Reactive data flow
4. **Context Integration** - Global state management

### Reactive Data Flow
```typescript
// Service manages reactive streams
class BudgetTrackerService {
  private budgetsSubject = new BehaviorSubject<Budget[] | null>(null);
  private selectedBudgetSubject = new BehaviorSubject<Budget | null>(null);
  private accountsSubject = new BehaviorSubject<Account[] | null>(null);
  private categoriesSubject = new BehaviorSubject<Category[] | null>(null);
  private itemsSubject = new BehaviorSubject<Item[] | null>(null);
  
  public readonly budgets$ = this.budgetsSubject.asObservable();
  public readonly selectedBudget$ = this.selectedBudgetSubject.asObservable();
  public readonly accounts$ = this.accountsSubject.asObservable();
  public readonly categories$ = this.categoriesSubject.asObservable();
  public readonly items$ = this.itemsSubject.asObservable();
}
```

### Data Synchronization
- **Real-time Updates** - Firestore real-time listeners
- **Optimistic Updates** - Immediate UI updates
- **Conflict Resolution** - Server-side conflict handling
- **Offline Support** - Local data caching

## Business Rules

### Budget Rules
- Users can create unlimited budgets
- Each budget has its own accounts, categories, and items
- Budget deletion is soft delete for data integrity
- Budget switching preserves user context

### Account Rules
- Multiple checking and savings accounts per budget
- Account balances are calculated from transactions
- Account deletion requires replacement account selection
- Account reordering maintains user preferences

### Category Rules
- Hierarchical category structure (parent-child)
- Income vs. expense categorization
- Category deletion requires replacement category selection
- Default categories provided for new budgets

### Item Rules
- Items represent recurring income or expenses
- Complex scheduling patterns supported
- Item events generated from schedules
- User changes override generated events

### Transaction Rules
- Transactions generated from scheduled items
- Three states: Scheduled, Paid, Resolved
- Historical record maintained for audit
- User modifications tracked separately

## Integration Points

### Core Infrastructure
- **Firebase Integration** - Real-time data synchronization
- **Repository Pattern** - Data access abstraction
- **Observable Pattern** - Reactive data streams
- **Context Management** - Global state coordination

### External Services
- **Authentication** - User account integration
- **Subscription** - Premium feature access
- **Error Logging** - Comprehensive error tracking
- **Analytics** - Usage tracking and insights

### UI Components
- **Ionic Framework** - Mobile-first UI components
- **AG Grid** - Advanced data grid functionality
- **React Context** - State management
- **SASS Styling** - Consistent visual design

## Performance Considerations

### Data Loading
- **Lazy Loading** - Load data on demand
- **Pagination** - Large dataset handling
- **Caching** - Intelligent data caching
- **Prefetching** - Anticipate user needs

### Memory Management
- **Subscription Cleanup** - Proper resource disposal
- **Object Pooling** - Reuse expensive objects
- **Garbage Collection** - Minimize memory leaks
- **State Optimization** - Efficient state updates

### Network Optimization
- **Batch Operations** - Group related operations
- **Compression** - Reduce data transfer
- **Caching** - Cache frequently accessed data
- **Offline Mode** - Work without connectivity

## Security Considerations

### Data Security
- **User Isolation** - Users can only access their data
- **Field-Level Security** - Firestore security rules
- **Encryption** - Data encrypted in transit and at rest
- **Audit Logging** - Track all data modifications

### Business Logic Security
- **Server-Side Validation** - Validate all operations
- **Rate Limiting** - Prevent abuse
- **Input Sanitization** - Prevent injection attacks
- **Error Handling** - Secure error responses

## Testing Strategy

### Unit Testing
- **Service Layer** - Business logic testing
- **Repository Layer** - Data access testing
- **Component Testing** - UI component testing
- **Utility Testing** - Helper function testing

### Integration Testing
- **Service Integration** - Cross-service testing
- **Database Integration** - Repository testing
- **API Integration** - External service testing
- **End-to-End Testing** - User workflow testing

### Performance Testing
- **Load Testing** - High-volume data testing
- **Stress Testing** - System limits testing
- **Memory Testing** - Memory usage monitoring
- **Network Testing** - Connectivity testing

## Migration and Deployment

### Data Migration
- **Schema Evolution** - Handle data structure changes
- **Batch Processing** - Migrate large datasets
- **Rollback Support** - Handle migration failures
- **Validation** - Verify migration success

### Deployment Strategy
- **Blue-Green Deployment** - Zero-downtime deployment
- **Feature Flags** - Gradual feature rollout
- **Monitoring** - Real-time system monitoring
- **Alerting** - Automated issue detection

## Usage Examples

### Service Integration
```typescript
// Get service instance from context
const { budgetTrackerService } = useApp();

// Subscribe to budget changes
useEffect(() => {
  const subscription = budgetTrackerService.budgets$.subscribe(
    budgets => setBudgets(budgets || [])
  );
  
  return () => subscription.unsubscribe();
}, [budgetTrackerService]);

// Create new budget
const createBudget = async (budget: Budget) => {
  await budgetTrackerService.saveBudget(budget, true);
};
```

### Data Operations
```typescript
// Load user data
await budgetTrackerService.setUser(firebaseUser);

// Select budget
await budgetTrackerService.selectBudget(budgetId);

// Create account
await budgetTrackerService.saveAccount(account);

// Create category
await budgetTrackerService.saveCategory(category);

// Create item with schedule
await budgetTrackerService.saveItem(item);
```

## Philosophical Alignment

### Mindful Budgeting Principles

The Budget Tracker embodies the core philosophy of "mindful budgeting":

- **Manual Input Focus**: Intentional data entry builds financial awareness rather than passive automation
- **Future-Oriented**: Emphasis on planning ahead rather than analyzing past spending
- **Judgment-Free Design**: No financial advice, shaming, or methodology enforcement
- **Privacy-First**: Complete user control over financial data with no external sharing
- **Simplicity with Power**: Advanced capabilities hidden behind progressive disclosure

### User Empowerment

- **Autonomous Decision Making**: Tools provide information, users make choices
- **Respectful Interface**: No dark patterns or manipulative design elements
- **Educational Discovery**: Features revealed naturally as users become ready
- **Transparent Operations**: Clear understanding of what the system does and doesn't do

## Technical Innovation

### Advanced Scheduling Algorithms

The Budget Tracker includes sophisticated scheduling algorithms that handle:

- **Complex Recurring Patterns**: Every N weeks/months with multiple days/dates
- **Date Boundary Handling**: Month-end dates, leap years, and calendar edge cases
- **Timezone Considerations**: Proper handling of user timezone for accurate scheduling
- **Performance Optimization**: Efficient generation of 2-year forecasts without lag

### Financial Calculation Engine

- **Precision Arithmetic**: Decimal.js for accurate financial calculations
- **Multi-Currency Support**: Proper formatting and display for international users
- **Running Balance Algorithms**: Efficient calculation across multiple accounts
- **Event Modification Logic**: Complex handling of user overrides while preserving base patterns

### Real-Time Synchronization

- **Firestore Integration**: Real-time listeners for instant updates across devices
- **Conflict Resolution**: Intelligent handling of concurrent modifications
- **Offline Resilience**: Full functionality without internet connectivity
- **Optimistic Updates**: Immediate UI feedback with eventual consistency

This comprehensive budget tracker feature provides a solid foundation for personal financial management while embodying the privacy-first, judgment-free philosophy that differentiates Easiest Budget from other financial applications.