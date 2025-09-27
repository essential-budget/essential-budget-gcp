# EB App Backend

## Overview

This backend service is a **direct replacement for Firebase/Firestore**, providing the exact same data structures to the frontend while using PostgreSQL. The backend maintains 100% API compatibility with the existing Firestore-based frontend.

### Architecture Philosophy

We use a **pragmatic, simplified architecture** that prioritizes security, maintainability, and developer productivity over enterprise patterns. Our approach provides enterprise-grade security without unnecessary complexity.

**Key Principles:**

- **Simpler is Better** - Less code = fewer bugs = more secure
- **Security First** - All queries parameterized, all access verified
- **Direct & Traceable** - Easy to follow data flow
- **Production Ready** - Battle-tested patterns that work

### Quick Architecture Overview

```
Routes → Repositories → Database
```

- **Routes**: HTTP handling, auth, validation (no separate controllers)
- **Repositories**: Data access, transformations (no separate service layer)
- **Database**: PostgreSQL with stored procedures for complex logic

This simplified pattern is **equally secure** as complex enterprise architectures while being easier to understand, test, and maintain.

### Documentation

- 📐 [ARCHITECTURE.md](./docs/ARCHITECTURE.md) - Detailed architecture explanation and patterns
- 🔒 [SECURITY.md](./docs/SECURITY.md) - Security implementation and best practices
- 🛠️ [DEVELOPMENT.md](./docs/DEVELOPMENT.md) - Developer guide for adding features
- 🧪 [TESTING.md](./docs/TESTING.md) - Testing strategy and examples

### Key Architecture Decisions

1. **Direct Firestore Replacement**: Returns EXACT same data structures that Firestore returned
2. **PostgreSQL Only**: ALL data storage uses our Cloud SQL PostgreSQL instance
3. **No Firestore Dependencies**: The running application has ZERO Firestore dependencies
4. **Firebase Auth Only**: Firebase Admin SDK is used ONLY for JWT token verification
5. **Simplified Architecture**: Routes + Repositories only (no unnecessary layers)

**Critical Requirements**:

- Backend returns data in Firestore format for compatibility
- Backend NEVER accesses Firestore for data (PostgreSQL only)
- Firebase Admin SDK is used ONLY for authentication, not data access
- Security through correct implementation, not architectural complexity

## Quickstart

Copy .env.local and .env.production files from KeePass database "eb-app-james.kdbx", items "\_backend .env.local" and "\_frontend .env.local and .env.production".

### PostgreSQL Setup (macOS)

1. **Install PostgreSQL 17**

   Download PostgreSQL 17 from:
   https://github.com/PostgresApp/PostgresApp/releases/download/v2.8.5/Postgres-2.8.5-17.dmg
   (That link is from this download page: https://postgresapp.com/downloads.html)
   - Double click the dmg file
   - Drag the icon into the Applications folder
   - Open the app and click "Initialize"
   - The PostgreSQL server will now auto-start when you log in

2. **Install pgAdmin (Optional - GUI for database management)**

   Download the pgAdmin UI from:
   https://www.pgadmin.org/download/pgadmin-4-macos/
   - Double click the dmg file
   - Drag the icon into the Applications folder
   - Connect to server "localhost" (no password needed for local development)

3. **Install bun**

   ```bash
   # Install Bun runtime
   curl -fsSL https://bun.sh/install | bash
   echo 'export PATH="$HOME/.bun/bin:$PATH"' >> ~/.zshrc
   source ~/.zshrc
   ```

   Open new terminal.

   ```bash
   bun install
   ```

4. **Create Local Database**

   ```bash
   # Set up local PostgreSQL database
   npm run db:setup:local
   ```

5. **Run the App**

   ```bash
   # Start development server
   bun run dev
   ```

### PostgreSQL Integration Tests

```bash
# Run integration tests (creates test database)
npm run test:integration
```

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                         Frontend (Ionic/React)                   │
│                    (Expects Firestore data format)               │
└────────────────────────┬────────────────────────────────────────┘
                         │ HTTPS/SSE
┌────────────────────────┴────────────────────────────────────────┐
│                      Hono API (Cloud Run)                        │
│              Returns exact Firestore data structures             │
└────────────────────────┬────────────────────────────────────────┘
                         │
┌────────────────────────┴────────────────────────────────────────┐
│                     Repository Layer                             │
│   • Queries normalized PostgreSQL tables                         │
│   • Assembles data into JSON                                     │
│   • Transforms to Firestore format (abbreviated field names)     │
└────────────────────────┬────────────────────────────────────────┘
                         │
┌────────────────────────┴────────────────────────────────────────┐
│                PostgreSQL (Cloud SQL)                            │
│        Fully normalized relational database                      │
│              NO JSON/JSONB columns                               │
└─────────────────────────────────────────────────────────────────┘
```

## Core Architectural Decisions

### 1. Repository Pattern Implementation

**Decision**: All database access is encapsulated within repository classes. There are no separate "query-helpers" or "database utilities".

**Why**:

- Maintains clean separation of concerns
- Each repository owns its data access logic
- Easier to test and maintain
- Follows established enterprise patterns

**Implementation**:

```typescript
// Each repository contains ALL its SQL queries
export class BudgetRepository {
  async findByUserId(userId: string): Promise<Budget[]> {
    // SQL query directly in repository
    const budgets = await sql`SELECT * FROM budgets WHERE user_id = ${userId}`;
    // Transform to frontend format
    return this.transformToFrontend(budgets);
  }
}
```

### 2. Data Format Transformation

**Decision**: The repository layer transforms between two formats:

- **Database Format**: Snake_case, descriptive names (e.g., `user_id`, `is_deleted`, `created_at`)
- **Frontend Format**: Abbreviated names matching Firestore (e.g., `usr`, `x`, `up`)

**Why**:

- Frontend expects Firestore's abbreviated format (reduces bandwidth/storage)
- Database uses clear, self-documenting column names
- Transformation happens in one place (repository layer)

**Example Transformation**:

```typescript
// Database returns:
{
  id: "123",
  user_id: "user456",
  name: "Monthly Budget",
  currency: "USD",
  sort_order: 1,
  is_deleted: false,
  is_ai_generated: true
}

// Repository transforms to:
{
  id: "123",
  usr: "user456",
  nm: "Monthly Budget",
  cur: "USD",
  sort: 1,
  x: false,
  ai: true
}
```

### 3. Fully Normalized Database

**Decision**: PostgreSQL database is fully normalized with NO JSON/JSONB columns anywhere.

**Why**:

- Better query performance
- Referential integrity
- Easier migrations
- Proper indexing capabilities
- Type safety at database level

**Structure Example**:

```sql
-- Instead of storing schedules as JSON in items table
-- We have a separate normalized schedules table
CREATE TABLE schedules (
  id UUID PRIMARY KEY,
  item_id UUID REFERENCES items(id),
  amount DECIMAL(12,2),
  is_repeating BOOLEAN,
  start_date DATE,
  -- etc...
);
```

### 4. Direct SQL Queries

**Decision**: Repositories use direct SQL queries via the `postgres` library, not an ORM.

**Why**:

- Full control over query optimization
- Predictable performance
- No ORM overhead or magic
- Easier to debug and profile
- Type-safe with TypeScript generics

**Example**:

```typescript
const budgets = await sql<BudgetRow[]>`
  SELECT * FROM budgets
  WHERE user_id = ${userId}
  ORDER BY sort_order
`;
```

### 5. Exact Firestore Compatibility

**Decision**: The API returns the EXACT same data structures as Firestore, including:

- Same field names (abbreviated)
- Same data types
- Same nested structures
- Same optional fields behavior

**Why**:

- Zero frontend changes required
- Can switch between Firestore and PostgreSQL seamlessly
- Reduces migration risk

## Technology Stack

- **Runtime**: Bun (faster than Node.js)
- **API Framework**: Hono (lightweight, fast, built for edge)
- **Database**: PostgreSQL (Google Cloud SQL) - NO Firestore
- **Database Client**: postgres.js (lightweight, fast, type-safe)
- **Real-time**: Server-Sent Events (SSE)
- **Authentication**: Firebase Auth via firebase-admin (JWT verification ONLY)
- **Deployment**: Google Cloud Run
- **DDoS Protection**: Google Cloud Armor + Load Balancer

### Important Architecture Notes

- **NO Firestore**: This backend does NOT use Firestore for data storage
- **PostgreSQL Only**: All data is stored in our own Cloud SQL PostgreSQL instance
- **Firebase Admin SDK**: Used ONLY for JWT token verification, not for data access
- **No Firebase Client SDK**: Backend has no `firebase` package, only `firebase-admin` for auth

## Project Structure

```
apps/backend/
├── src/
│   ├── repositories/          # Data access layer
│   │   ├── budget.repository.ts    # Budget data access
│   │   ├── item.repository.ts      # Item data access
│   │   ├── user.repository.ts      # User data access
│   │   └── subscription.repository.ts
│   │
│   ├── routes/                # API endpoints
│   │   ├── budgets.ts         # Budget endpoints
│   │   ├── items.ts           # Item endpoints
│   │   └── auth.ts            # Authentication
│   │
│   ├── services/              # Business logic
│   │   ├── auth.service.ts    # Auth verification
│   │   └── sse.service.ts     # Real-time updates
│   │
│   ├── utils/                 # Utilities
│   │   └── field-mappers.ts   # Frontend ↔ Backend field mapping
│   │
│   ├── db/                    # Database configuration
│   │   ├── config.ts          # Connection setup
│   │   └── migrations/        # SQL migrations
│   │
│   └── index.ts              # Application entry point
│
├── scripts/                   # Utility scripts
│   └── migrate-firestore-to-pg.ts  # Migration script
│
└── package.json
```

## Repository Pattern Details

### Core Principles

1. **Each repository owns its data access**: No shared query helpers or utilities
2. **Repositories return frontend format**: All transformation happens here
3. **SQL queries are inline**: No separate SQL files or query builders
4. **Type safety throughout**: TypeScript generics for query results

### Repository Responsibilities

Each repository handles:

- Direct SQL queries to normalized tables
- Data transformation (database ↔ frontend format)
- Relationship assembly (joining normalized data)
- Observable streams for real-time updates
- Caching and optimization

### Example: Budget Repository

```typescript
export class BudgetRepository {
  private budgets$ = new BehaviorSubject<Budget[]>(null);

  async findByUserId(userId: string): Promise<Budget[]> {
    // 1. Query normalized PostgreSQL table
    const budgets = await sql<DatabaseBudget[]>`
      SELECT * FROM budgets
      WHERE user_id = ${userId}
      AND is_deleted = false
      ORDER BY sort_order
    `;

    // 2. Transform to frontend format (Firestore structure)
    const frontendBudgets = budgets.map((b) => ({
      id: b.id,
      usr: b.user_id, // user_id → usr
      nm: b.name, // name → nm
      cur: b.currency, // currency → cur
      sort: b.sort_order, // sort_order → sort
      ...(b.is_deleted && { x: true }), // Conditional fields
      ...(b.is_ai_generated && { ai: true }),
    }));

    // 3. Update observable stream
    this.budgets$.next(frontendBudgets);

    return frontendBudgets;
  }
}
```

## Data Transformation

### Field Mapping Strategy

The `field-mappers.ts` utility defines the bidirectional mapping between database and frontend formats:

```typescript
// Budget field mappings
export const budgetFieldMap = {
  toBackend: {
    usr: 'user_id',
    nm: 'name',
    cur: 'currency',
    sort: 'sort_order',
    x: 'is_deleted',
    ai: 'is_ai_generated',
    int: 'is_integrated_ai',
  },
  toFrontend: {
    user_id: 'usr',
    name: 'nm',
    currency: 'cur',
    sort_order: 'sort',
    is_deleted: 'x',
    is_ai_generated: 'ai',
    is_integrated_ai: 'int',
  },
};
```

### Why Abbreviated Names?

Firestore uses abbreviated field names to:

- Reduce document size (billing is based on document size)
- Reduce bandwidth usage
- Minimize storage costs

We maintain this convention for compatibility.

## Database Schema

### Design Principles

1. **Full normalization**: No JSON/JSONB columns
2. **Clear naming**: Descriptive snake_case column names
3. **Referential integrity**: Proper foreign keys and constraints
4. **Soft deletes**: `is_deleted` and `deleted_at` columns
5. **Audit fields**: `created_at` and `updated_at` timestamps

### Example: Budgets Table

```sql
CREATE TABLE budgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id VARCHAR(128) NOT NULL REFERENCES users(firebase_uid),
  name VARCHAR(255) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_deleted BOOLEAN DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  is_ai_generated BOOLEAN DEFAULT FALSE,
  is_integrated_ai BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for performance
CREATE INDEX idx_budgets_user_id ON budgets(user_id);
CREATE INDEX idx_budgets_sort ON budgets(user_id, sort_order);
```

## API Design

### RESTful Endpoints

All endpoints return data in Firestore format:

```typescript
// GET /api/budgets
// Returns: Budget[] with Firestore field names
[
  {
    id: '123',
    usr: 'user456',
    nm: 'Monthly Budget',
    cur: 'USD',
    sort: 1,
  },
];
```

### Server-Sent Events (SSE)

Real-time updates use SSE instead of WebSockets:

```typescript
// GET /api/sse/budgets
// Streams updates in Firestore format
data: {"type":"budget:updated","data":{"id":"123","nm":"Updated Budget"}}
```

## Migration from Firestore

### One-Time Data Migration

The `migrate-firestore-to-pg.ts` script is for **one-time migration only**:

- Reads from Firestore collections
- Transforms to normalized structure
- Inserts into PostgreSQL tables
- Preserves all relationships
- Maintains data integrity

**Note**: This is the ONLY place where Firestore is accessed. The running application has no Firestore dependencies.

### No Dual-Write Strategy

This backend does NOT implement dual-write or gradual migration:

- **Clean cutover**: When deployed, this backend uses PostgreSQL exclusively
- **No Firestore fallback**: The application has no ability to read from or write to Firestore
- **Migration is one-way**: Use the migration script to move data, then switch frontends to use this API

## Performance Optimizations

### Database Level

- Proper indexes on all foreign keys and query fields
- Prepared statements for all queries
- Connection pooling (25 connections for Cloud Run)
- Query result caching where appropriate

### Repository Level

- Observable streams prevent unnecessary queries
- Batch operations for bulk updates
- Lazy loading of relationships
- Efficient pagination

### API Level

- Response compression
- HTTP/2 support
- Edge caching for read-heavy endpoints
- SSE for real-time updates (more efficient than polling)

## Security

### Authentication

- Firebase Auth JWT tokens verified via `firebase-admin`
- Token verification on every request
- User context injection into repositories
- **Important**: Only authentication uses Firebase, NOT data storage

### Authorization

- Row-level security via user_id checks
- Budget sharing permissions system
- Prepared statements prevent SQL injection

### DDoS Protection

- Google Cloud Armor rules
- Rate limiting per user
- Request validation

## Development

### Prerequisites

#### Bun Runtime (macOS)

Bun is a fast JavaScript runtime and package manager that replaces Node.js and npm.

```bash
# Install Bun
curl -fsSL https://bun.sh/install | bash

# Add Bun to your PATH in ~/.zshrc (default macOS shell)
echo 'export PATH="$HOME/.bun/bin:$PATH"' >> ~/.zshrc

# Add Bun completions for autocomplete (optional but recommended)
echo '[ -s "$HOME/.bun/_bun" ] && source "$HOME/.bun/_bun"' >> ~/.zshrc

# If you also use bash, add to ~/.bashrc
echo 'export PATH="$HOME/.bun/bin:$PATH"' >> ~/.bashrc

# Reload your shell configuration
source ~/.zshrc  # or source ~/.bashrc

# Verify installation
bun --version
```

Note: The installer may have already added these lines. Check your shell configuration files to avoid duplicates.

### Environment Setup

```bash
# Install dependencies
bun install

# Set up local PostgreSQL database
npm run db:setup:local

# Set up environment variables
cp .env.example .env.local
# Edit .env.local with your configuration

# Start development server
bun run dev
```

### Testing

The backend uses a **separated testing strategy** for fast development cycles:

- **Unit Tests** (`npm run test`): Fast tests that run without database connection
- **Integration Tests** (`npm run test:integration`): Comprehensive tests against real PostgreSQL

```bash
# Quick testing during development
npm run test              # Unit tests only (fast)
npm run lint              # Check code style
npm run type-check        # TypeScript type checking

# Full integration testing (creates test database)
npm run test:integration  # Complete test suite with database setup/teardown
```

The integration test script:

- Creates a fresh test database (`my_eb_app_test`)
- Runs all migrations
- Starts a test server on port 3456
- Executes all tests
- Preserves the test database for debugging
- Cleans up on next run

See [TESTING.md](./docs/TESTING.md) for complete testing documentation.

### Environment Variables

```env
# Database (Our Cloud SQL PostgreSQL)
DATABASE_URL=postgresql://user:pass@host/dbname
DB_HOST=your-cloud-sql-host
DB_USER=your-db-user
DB_PASSWORD=your-db-password
DB_NAME=your-db-name

# Firebase (for authentication ONLY - not data storage)
FIREBASE_PROJECT_ID=your-project
FIREBASE_SERVICE_ACCOUNT_KEY={"type":"service_account",...}  # Optional for local dev

# Server
PORT=8080
NODE_ENV=development
```

### Testing

```bash
# Run unit tests
bun test

# Run integration tests
bun test:integration

# Type checking
bun run type-check

# Linting
bun run lint
```

## Deployment

### Google Cloud Run

```bash
# Build container
docker build -t gcr.io/PROJECT_ID/eb-backend .

# Push to registry
docker push gcr.io/PROJECT_ID/eb-backend

# Deploy to Cloud Run
gcloud run deploy eb-backend \
  --image gcr.io/PROJECT_ID/eb-backend \
  --platform managed \
  --region us-central1
```

### Cloud SQL Production Setup

#### Prerequisites

- Google Cloud project with billing enabled
- gcloud CLI installed and authenticated
- Appropriate IAM permissions (Cloud SQL Admin)

#### Option 1: Automated Setup (Recommended)

Use the provided script for automated Cloud SQL setup:

```bash
# Run the automated setup script
npm run db:setup:cloud

# Or run directly
./scripts/setup-cloud-sql.sh
```

The script will:

1. Create a Cloud SQL PostgreSQL 17 instance
2. Configure connection settings
3. Run all database migrations
4. Set up Cloud Run connection
5. Configure environment variables

#### Option 2: Manual Setup via Console

1. **Navigate to Cloud SQL**

   ```
   https://console.cloud.google.com/sql/instances?project=your-firebase-app
   ```

2. **Create Instance**
   - Click "CREATE INSTANCE"
   - Choose PostgreSQL
   - Select PostgreSQL 17
   - Instance ID: `my-eb-app-db`
   - Password: Set a strong root password
   - Region: us-central1
   - Zone: Single zone (us-central1-a)

3. **Configure Instance**
   - Machine type: Lightweight (1 vCPU, 3.75 GB)
   - Storage: 10GB SSD
   - Connections: Private IP (VPC)
   - Backups: Daily at 3:00 AM

4. **Create Database**

   ```sql
   CREATE DATABASE my_eb_app_production;
   ```

5. **Run Migrations**

   ```bash
   # Connect to instance
   gcloud sql connect my-eb-app-db --user=postgres

   # Run migrations
   for file in migrations/*.sql; do
     psql -U postgres -d my_eb_app_production -f "$file"
   done
   ```

6. **Configure Cloud Run Connection**

   ```bash
   # Add Cloud SQL connection to Cloud Run service
   gcloud run services update eb-backend \
     --add-cloudsql-instances=your-firebase-app:us-central1:my-eb-app-db \
     --region=us-central1
   ```

7. **Set Environment Variables**
   ```bash
   # Set production database URL
   gcloud run services update eb-backend \
     --set-env-vars="DATABASE_URL=postgresql://postgres:PASSWORD@/my_eb_app_production?host=/cloudsql/your-firebase-app:us-central1:my-eb-app-db" \
     --region=us-central1
   ```

#### Maintenance Commands

```bash
# Connect to production database
gcloud sql connect my-eb-app-db --user=postgres --database=my_eb_app_production

# Backup database
gcloud sql backups create --instance=my-eb-app-db

# View recent backups
gcloud sql backups list --instance=my-eb-app-db

# Monitor instance
gcloud sql operations list --instance=my-eb-app-db
```

#### Security Best Practices

1. **Never expose public IP** - Use Private IP or Cloud SQL Proxy
2. **Use SSL connections** - Enforce SSL for all connections
3. **Rotate passwords regularly** - Use Secret Manager for credentials
4. **Enable automated backups** - Configure point-in-time recovery
5. **Monitor slow queries** - Enable Query Insights

### Production Configuration

- Minimum instances: 1 (avoid cold starts)
- Maximum instances: 100 (auto-scale)
- Memory: 512MB
- CPU: 1
- Concurrency: 1000
- Request timeout: 60s

## Monitoring

### Metrics

- Request latency (p50, p95, p99)
- Database query time
- Error rates
- Active SSE connections
- Memory usage

### Logging

- Structured JSON logging
- Request/response logging
- Error stack traces
- Query execution times

### Alerts

- High error rate (> 1%)
- Slow queries (> 1s)
- Memory usage (> 80%)
- Failed authentication attempts

## Future Enhancements

### Planned Features

1. **Budget sharing**: Share budgets with other users
2. **Offline support**: IndexedDB + sync
3. **GraphQL API**: Alternative to REST
4. **Data export**: CSV/Excel export
5. **Audit logging**: Complete change history

### Performance Improvements

1. **Query optimization**: Analyze and optimize slow queries
2. **Caching layer**: Redis for frequently accessed data
3. **CDN**: Static asset delivery
4. **Database sharding**: Horizontal scaling

## Troubleshooting

### Common Issues

#### Frontend not receiving updates

- Check SSE connection is established
- Verify user authentication
- Check Cloud Run logs for errors

#### Data format mismatches

- Verify field mappings in repositories
- Check transformation logic
- Compare with Firestore format

#### Performance issues

- Check database indexes
- Analyze slow query log
- Verify connection pool settings
- Check Cloud Run scaling settings

## Contributing

### Code Style

- TypeScript strict mode
- ESLint configuration
- Prettier formatting
- Conventional commits

### Pull Request Process

1. Create feature branch
2. Write tests
3. Update documentation
4. Run `bun verify`
5. Submit PR with description

## License

Proprietary - All rights reserved

---

## Appendix: Field Name Reference

This comprehensive reference shows the mapping between frontend (Firestore) field names and backend (PostgreSQL) column names. Frontend uses abbreviated names to reduce bandwidth/storage costs, while the database uses descriptive names for clarity.

### User Fields

| Frontend (Firestore) | Backend (PostgreSQL) | Description                                   |
| -------------------- | -------------------- | --------------------------------------------- |
| id                   | id                   | User ID                                       |
| eml                  | email                | Email address                                 |
| nm                   | display_name         | Display name                                  |
| prv                  | provider             | Auth provider (google, apple, etc.)           |
| loc                  | locale               | User locale (en-US, etc.)                     |
| in                   | last_login           | Last login timestamp                          |
| up                   | created_at           | Sign up timestamp                             |
| x                    | is_deleted           | Soft delete flag                              |
| ddt                  | deleted_at           | Deletion timestamp                            |
| emlPref              | email_preferences    | Email preferences object                      |
| aiPreferences        | ai_preferences       | AI preferences object                         |
| subscription         | -                    | Subscription object (see Subscription Fields) |

### Budget Fields

| Frontend (Firestore) | Backend (PostgreSQL) | Description                    |
| -------------------- | -------------------- | ------------------------------ |
| id                   | id                   | Budget ID                      |
| usr                  | user_id              | Owner user ID                  |
| nm                   | name                 | Budget name                    |
| cur                  | currency             | Currency code (USD, EUR, etc.) |
| sort                 | sort_order           | Display order                  |
| x                    | is_deleted           | Soft delete flag               |
| ddt                  | deleted_at           | Deletion timestamp             |
| ai                   | is_ai_generated      | AI-generated flag              |
| int                  | is_integrated_ai     | Integrated AI flag             |

### Account Fields

| Frontend (Firestore) | Backend (PostgreSQL) | Description                            |
| -------------------- | -------------------- | -------------------------------------- |
| id                   | id                   | Account ID                             |
| usr                  | user_id              | Owner user ID                          |
| bgt                  | budget_id            | Parent budget ID                       |
| nm                   | name                 | Account name                           |
| tp                   | type                 | Account type (checking, savings, etc.) |
| des                  | description          | Account description                    |
| bal                  | balance              | Current balance                        |
| clr                  | foreground_color     | Icon foreground color (hex)            |
| bg                   | background_color     | Icon background color (hex)            |
| icn                  | icon_name            | Icon name                              |
| x                    | is_deleted           | Soft delete flag                       |
| ddt                  | deleted_at           | Deletion timestamp                     |

### Category Fields

| Frontend (Firestore) | Backend (PostgreSQL) | Description                                     |
| -------------------- | -------------------- | ----------------------------------------------- |
| id                   | id                   | Category ID                                     |
| usr                  | user_id              | Owner user ID                                   |
| bgt                  | budget_id            | Parent budget ID                                |
| nm                   | name                 | Category name                                   |
| typ                  | type                 | Category type ('I' for income, 'E' for expense) |
| des                  | description          | Category description                            |
| clr                  | color                | Icon foreground color                           |
| bg                   | background_color     | Icon background color                           |
| icn                  | icon                 | Icon name                                       |
| x                    | is_deleted           | Soft delete flag                                |

### Item Fields

| Frontend (Firestore) | Backend (PostgreSQL) | Description                          |
| -------------------- | -------------------- | ------------------------------------ |
| id                   | id                   | Item ID                              |
| usr                  | user_id              | Owner user ID                        |
| bgt                  | budget_id            | Parent budget ID                     |
| act                  | account_id           | Associated account ID                |
| cat                  | category_id          | Category ID                          |
| nm                   | name                 | Item name                            |
| des                  | description          | Item description                     |
| am                   | amount               | Amount                               |
| tp                   | type                 | Item type                            |
| dt                   | date                 | Date                                 |
| auto                 | auto_pay             | Auto-pay flag                        |
| sort                 | sort_order           | Display order                        |
| bnk                  | bank_description     | Bank transaction description         |
| trk                  | track_actuals        | Track actuals flag                   |
| nts                  | notes                | Notes                                |
| st                   | status               | Status                               |
| sch                  | schedules            | Schedule array (see Schedule Fields) |
| del                  | deleted_positions    | Deleted positions array              |
| res                  | resolved_positions   | Resolved positions array             |
| txHsh                | transaction_hashes   | Transaction hashes array             |
| tg                   | tags                 | Tags array                           |
| att                  | attachments          | Attachments array                    |

### Schedule Fields (sub-object of Item)

| Frontend (Firestore) | Backend (PostgreSQL) | Description                                          |
| -------------------- | -------------------- | ---------------------------------------------------- |
| amt                  | amount               | Schedule amount                                      |
| rep                  | is_repeating         | Repeating flag                                       |
| weekly               | is_weekly            | Weekly flag (false = monthly)                        |
| evy                  | interval_every       | Repeat interval                                      |
| on                   | one_time_date        | One-time occurrence date                             |
| dts                  | monthly_dates        | Monthly dates array (e.g., [1, 15] for 1st and 15th) |
| beg                  | start_date           | Start date                                           |
| hasEnd               | has_end              | Has end date flag                                    |
| end                  | end_date             | End date                                             |
| dys                  | week_days            | Week days array (0-6, Sunday-Saturday)               |

### Subscription Fields

| Frontend (Firestore) | Backend (PostgreSQL)   | Description                                     |
| -------------------- | ---------------------- | ----------------------------------------------- |
| id                   | id                     | Subscription ID                                 |
| userId               | user_id                | User ID                                         |
| stripeCustomerId     | stripe_customer_id     | Stripe customer ID                              |
| stripeSubscriptionId | stripe_subscription_id | Stripe subscription ID                          |
| status               | status                 | Subscription status (free, premium, etc.)       |
| tier                 | tier                   | Subscription tier                               |
| source               | source                 | Payment source (stripe, google_play, app_store) |
| currentPeriodStart   | current_period_start   | Current billing period start                    |
| currentPeriodEnd     | current_period_end     | Current billing period end                      |
| cancelAt             | cancel_at              | Scheduled cancellation date                     |
| canceledAt           | canceled_at            | Actual cancellation date                        |
| trialStart           | trial_start            | Trial start date                                |
| trialEnd             | trial_end              | Trial end date                                  |

### Transaction Hash Fields (sub-object of Item)

| Frontend (Firestore) | Backend (PostgreSQL) | Description                |
| -------------------- | -------------------- | -------------------------- |
| h                    | hash                 | SHA256 hash of transaction |
| d                    | processed_date       | Date processed             |
| s                    | source               | Import source              |

### Item Position Fields (sub-object of Item)

| Frontend (Firestore) | Backend (PostgreSQL) | Description                        |
| -------------------- | -------------------- | ---------------------------------- |
| del                  | deleted_positions    | Array of deleted position numbers  |
| res                  | resolved_positions   | Array of resolved position numbers |

### Common Fields Across Multiple Objects

| Frontend (Firestore) | Backend (PostgreSQL) | Description              |
| -------------------- | -------------------- | ------------------------ |
| id                   | id                   | Unique identifier (UUID) |
| x                    | is_deleted           | Soft delete flag         |
| ddt                  | deleted_at           | Deletion timestamp       |
| sort                 | sort_order           | Display order            |
| nm                   | name                 | Object name              |
| des                  | description          | Object description       |

### Special Considerations

1. **Timestamps**: Frontend uses Firestore `Timestamp` objects, backend uses ISO 8601 strings
2. **Arrays**: Frontend uses arrays directly, backend uses normalized tables with foreign keys
3. **Nested Objects**: Frontend nests objects, backend uses related tables
4. **Optional Fields**: Frontend omits null/undefined fields, backend returns null
5. **Field Presence**: Frontend only includes fields with values (sparse), backend includes all fields

This mapping ensures 100% compatibility with the existing Firestore-based frontend while maintaining a properly normalized PostgreSQL database.
