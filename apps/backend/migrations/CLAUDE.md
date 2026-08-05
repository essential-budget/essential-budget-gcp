# Migration Guidelines

## Permission Model

This project uses a two-role permission model:

| Role | Purpose | Members |
|------|---------|---------|
| `db_owner` | Owns all objects, can CREATE/DROP/ALTER | Cloud Build, developers |
| `db_app` | Runtime CRUD permissions | `your-firebase-app@appspot` |

### Why Two Roles?

- **Security**: Service account can't DROP tables or ALTER schema
- **Flexibility**: Easy to add new service accounts (`GRANT db_app TO "new-service@..."`)
- **Clarity**: Role names are self-documenting

---

## Creating New Objects

When creating tables, views, functions, or sequences:

```sql
-- 1. Create the object
CREATE TABLE my_table (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL
);

-- 2. Set ownership to db_owner
ALTER TABLE my_table OWNER TO db_owner;

-- 3. Grant permissions to db_app
GRANT SELECT, INSERT, UPDATE, DELETE ON my_table TO db_app;
```

### Permission Grants by Object Type

| Object | Command |
|--------|---------|
| Tables | `GRANT SELECT, INSERT, UPDATE, DELETE ON my_table TO db_app;` |
| Views | `GRANT SELECT ON my_view TO db_app;` |
| Sequences | `GRANT USAGE, SELECT ON my_sequence TO db_app;` |
| Functions | `GRANT EXECUTE ON FUNCTION my_function(...) TO db_app;` |

### Complete Example

```sql
-- Table with sequence
CREATE TABLE widgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE widgets OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON widgets TO db_app;

-- View
CREATE VIEW v_widgets AS
SELECT id, name, created_at FROM widgets;

ALTER VIEW v_widgets OWNER TO db_owner;
GRANT SELECT ON v_widgets TO db_app;

-- Function
CREATE FUNCTION fn_count_widgets()
RETURNS INTEGER AS $$
  SELECT COUNT(*)::INTEGER FROM widgets;
$$ LANGUAGE sql STABLE;

ALTER FUNCTION fn_count_widgets() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_count_widgets() TO db_app;
```

---

## Dropping Objects

Objects owned by `db_owner` can be dropped by any user with `db_owner` membership:

```sql
DROP TABLE IF EXISTS my_table CASCADE;
DROP VIEW IF EXISTS my_view;
DROP FUNCTION IF EXISTS my_function(...);
```

If you get "must be owner" errors, the object wasn't properly owned by `db_owner`. Use CASCADE to drop dependent objects.

---

## Never Hard-Code Database Names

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
END $$;
```

Hard-coding breaks local development (`my_eb_app_dev` vs `my-eb-app`).

---

## Conditional Role Operations

Always check if roles exist before granting:

```sql
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'your-firebase-app@appspot') THEN
    EXECUTE 'GRANT db_app TO "your-firebase-app@appspot"';
  END IF;
END $$;
```

---

## Common Mistakes

1. ❌ Creating objects without `ALTER ... OWNER TO db_owner`
2. ❌ Granting directly to service account instead of `db_app`
3. ❌ Hard-coding database names
4. ❌ Forgetting to grant permissions to `db_app`
5. ❌ Using `GRANT ALL` when only CRUD is needed

---

## Testing Migrations

Always test locally before production:

```bash
./scripts/database/local/migrate-local-db.sh
```

---

## Schema Provenance Warning (D-021)

**The local dev database can be a SUPERSET of production.** Prototype
branches (notably `feature/receipt-based-budgeting`) carry their own
migration series; running them locally leaves objects behind that no
migration on `main` creates (`plaid_unlink_tombstones` and its user-delete
trigger, `premium_access_cleanup_*`, `paddle_customer_owners`,
`economic_occurrences`, `card_settlement_preferences`,
`receipt_budget_builder_*`, the `clear_inactive_warning_on_login` trigger,
and more).

**Never verify production behavior from a live local query** (FK rules,
triggers, `\d table`). Verify against the migration FILES in this
directory; if an object has no migration here, production does not have
it.

`types.generated.ts` is immune to this since the D-021 fix: it is
generated from a scratch database (`my_eb_app_schema_types`) rebuilt from
this directory on every run
(`scripts/database/local/generate-types-from-migrations.sh`, called by
`bun run migrate-local`), never from the dev database. On a prototype
branch checkout, that branch's own migrations are correctly included.

---

## Quick Reference

```sql
-- After CREATE TABLE:
ALTER TABLE my_table OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON my_table TO db_app;

-- After CREATE VIEW:
ALTER VIEW my_view OWNER TO db_owner;
GRANT SELECT ON my_view TO db_app;

-- After CREATE FUNCTION:
ALTER FUNCTION my_func(...) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION my_func(...) TO db_app;

-- After CREATE SEQUENCE (if explicit):
ALTER SEQUENCE my_seq OWNER TO db_owner;
GRANT USAGE, SELECT ON my_seq TO db_app;
```
