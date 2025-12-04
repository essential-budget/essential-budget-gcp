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
