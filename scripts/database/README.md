# Database Scripts

Database operations for Essential Budget application.

## Directory Structure

```
database/
├── local/                    # Local development database
├── prod/                     # Production database
├── migrations/               # Migration utilities
├── check-premium-setup.sh   # Verify premium configuration
├── list-premium.sh          # List premium users
└── setup-cloud-sql-iam.sh   # Configure Cloud SQL IAM
```

## Local Development Scripts

### Migrations
```bash
./scripts/database/local/migrate-local-db.sh
```
Applies SQL migrations to local PostgreSQL database.

### Database Reset
```bash
./scripts/database/local/reset-local-db.sh
```
⚠️ **WARNING**: Drops and recreates local database. All data will be lost.

### Premium Access Management
```bash
# Grant premium access
./scripts/database/local/grant-premium-local.sh user@example.com "Testing" admin@example.com

# Revoke premium access
./scripts/database/local/revoke-premium-local.sh user@example.com
```

## Production Scripts

### Migrations
```bash
./scripts/database/prod/migrate-prod-db.sh
```
⚠️ **PRODUCTION**: Applies migrations to production Cloud SQL database.
- Requires authentication
- Requires confirmation
- Uses Cloud SQL Proxy

### Premium Access Management
```bash
# Grant premium access
./scripts/database/prod/grant-premium.sh user@example.com "Support ticket #123" admin@example.com

# Revoke premium access
./scripts/database/prod/revoke-premium.sh user@example.com
```

## Shared Scripts

### List Premium Users
```bash
./scripts/database/list-premium.sh
```
Lists all users with manual premium access (both local and prod).

### Check Premium Setup
```bash
./scripts/database/check-premium-setup.sh
```
Verifies database functions and tables for premium functionality.

### Setup Cloud SQL IAM
```bash
./scripts/database/setup-cloud-sql-iam.sh
```
Configures IAM permissions for Cloud SQL access.

## Safety Features

All production scripts include:
- ✅ Authentication verification
- ✅ User confirmation prompts
- ✅ Detailed operation logging
- ✅ Rollback guidance on failure

## Environment Variables

Local scripts read from `.env.local`:
- `DATABASE_URL` - PostgreSQL connection string

Production scripts use:
- Cloud SQL Proxy for secure connections
- Secret Manager for database credentials
- IAM authentication

## Common Tasks

### Adding a User to Premium (Local)
```bash
./scripts/database/local/grant-premium-local.sh test@example.com "Local testing"
```

### Running Migrations (Production)
```bash
./scripts/database/prod/migrate-prod-db.sh
```

### Checking Who Has Premium
```bash
./scripts/database/list-premium.sh
```
