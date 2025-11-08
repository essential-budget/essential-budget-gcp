# Migration Guidelines for Claude Code

## ❌ NEVER Hard-Code Database Names

**Bad:**
```sql
GRANT CONNECT ON DATABASE "my-eb-app" TO "your-firebase-app@appspot";
```

**Good:**
```sql
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I',
    current_database(),
    'your-firebase-app@appspot'
  );
END
$$;
```

## Why?

Hard-coding database names breaks local development environments, which use different database names (e.g., `my_eb_app_dev` vs `my-eb-app`).

**We want local to match production behavior as closely as possible.**

## Best Practices

### 1. Use `current_database()` for Database-Level Operations

When you need to reference the current database name in a migration:

```sql
-- Dynamic database name
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I',
    current_database(),
    'iam-user-name'
  );
END
$$;
```

The `%I` format specifier in `format()` safely quotes identifiers (prevents SQL injection).

### 2. Avoid Database-Specific Logic

Don't write migrations that behave differently based on which database they're running in:

**Bad:**
```sql
IF current_database() = 'my-eb-app' THEN
  -- Production-only logic
ELSE
  -- Local-only logic
END IF;
```

**Good:**
```sql
-- Same logic for all environments
CREATE TABLE foo (...);
```

### 3. Use Schema-Level Grants (No Database Name Needed)

Most grants don't need the database name at all:

```sql
-- These work in any database
GRANT USAGE ON SCHEMA public TO "iam-user";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "iam-user";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "iam-user";
```

### 4. Test Migrations Locally Before Production

Always run migrations on your local database first:

```bash
./scripts/database/local/migrate-local-db.sh
```

If the migration works locally (with database name `my_eb_app_dev`), it will work in production (with database name `my-eb-app`).

## Common Mistakes to Avoid

1. ❌ Hardcoding `"my-eb-app"` in GRANT statements
2. ❌ Hardcoding `"my_eb_app_dev"` in GRANT statements
3. ❌ Writing different logic for prod vs local
4. ❌ Using database name in WHERE clauses (use `current_database()` if needed)

## All Migrations Are Clean

All migrations now use `current_database()` for database-level operations. Migration 004 uses the dynamic approach shown above, ensuring it works in both production (`my-eb-app`) and local development (`my_eb_app_dev`) databases.

## Questions?

If you're unsure whether your migration hard-codes database names, search for quoted strings:

```bash
grep -n '"my-eb-app"' apps/backend/migrations/*.sql
grep -n '"my_eb_app_dev"' apps/backend/migrations/*.sql
```

If either command returns results (other than comments), you've hard-coded a database name.
