# Backend Setup Scripts

This directory contains scripts for setting up your database infrastructure.

## Available Scripts

### 🚀 setup-cloud-sql.sh
**Purpose**: Sets up Google Cloud SQL PostgreSQL instance for production

**What it does**:
- Creates Cloud SQL instance (PostgreSQL 17 Enterprise)
- Creates database and user
- Runs all migrations
- Stores passwords securely
- Configures environment files

**Usage**:
```bash
./setup-cloud-sql.sh
```

**Features**:
- ✅ Idempotent (safe to run multiple times)
- ✅ Never deletes existing data
- ✅ Saves passwords securely in `~/.my-eb-app/db-passwords`
- ✅ Interactive password prompts with confirmation

---

### 💻 setup-local-postgres.sh
**Purpose**: Sets up local PostgreSQL for development

**Prerequisites**:
- Install Postgres.app from: https://github.com/PostgresApp/PostgresApp/releases/download/v2.8.5/Postgres-2.8.5-17.dmg
- Start Postgres.app server

**What it does**:
- Verifies Postgres.app installation
- Creates local database `my_eb_app_dev`
- Runs all migrations
- Updates `.env.local` for local development
- Creates helpful database aliases

**Usage**:
```bash
./setup-local-postgres.sh
```

**Features**:
- ✅ Works with Postgres.app on macOS
- ✅ Option to reset/recreate database
- ✅ Creates helpful aliases (eb-db, eb-db-reset, etc.)
- ✅ Tests connection and shows table count

---

## Development Workflow

### Initial Setup
1. **Local Development**: Run `./setup-local-postgres.sh` after installing Postgres.app
2. **Production Database**: Run `./setup-cloud-sql.sh` once to create Cloud SQL instance

### Daily Development
1. Use local PostgreSQL for development (fastest, no network latency)
2. Backend connects to `postgresql://localhost:5432/my_eb_app_dev`
3. Make changes and test locally

### Production Debugging
1. Start Cloud SQL Proxy on different port: `cloud-sql-proxy --port 5433 [CONNECTION_NAME]`
2. Use `.env.production.local` to connect to production
3. Remember to stop proxy when done

### Database Reset
```bash
# Reset local database
./setup-local-postgres.sh
# Choose 'y' when prompted to drop and recreate

# Or use the alias (after running setup once)
eb-db-reset
```

## Security Notes

- **Never commit** `.env.local` or `.env.production.local`
- **Passwords** are stored encrypted in `~/.my-eb-app/db-passwords`
- **Cloud SQL Proxy** provides encrypted, authenticated connection
- **No public IP** on production database (private access only)

## Troubleshooting

### Postgres.app Issues
- Make sure server is running (elephant icon in menu bar should be black)
- Check PostgreSQL 17 is selected in Postgres.app preferences
- Restart Postgres.app if connection fails

### Cloud SQL Issues
- Ensure you're logged into gcloud: `gcloud auth login`
- Check project is set: `gcloud config set project your-firebase-app`
- Verify APIs are enabled: `gcloud services list --enabled`

### Migration Failures
- Check error details: `psql -U [USER] -d [DATABASE] -f [migration_file]`
- Ensure extensions are enabled (uuid-ossp, pgcrypto)
- Verify table dependencies are in correct order