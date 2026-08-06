-- Migration 121: Normalize double-encoded jsonb rows (D-041, D-042)
--
-- Legacy write paths passed JSON.stringify(value) to the driver without a
-- ::jsonb cast, and postgres stored a jsonb STRING instead of an object (the
-- documented porsager footgun). Every `column->...` path returns NULL on such
-- rows.
--
-- Confirmed in production 2026-08-05 on user_themes.theme_data (public rows
-- "Blue Theme" and "Medieval": fn_get_top_themes hid them from Discover
-- entirely and fn_search_public_themes returned them without palette or font
-- previews). The same footgun was live in financial-audit writes
-- (financial_audit_log.event_data); its writer is fixed in the same change
-- that ships this migration.
--
-- Unwraps one encoding level wherever the inner text parses as a JSON
-- object, across ALL rows: private themes with the defect would break their
-- owner's previews the same way, and audit rows must stay queryable.
-- Idempotent: after unwrapping, jsonb_typeof is 'object' and the row no
-- longer matches. Rows whose inner text is not valid JSON, or is valid but
-- not an object, are left untouched and counted rather than failing the
-- migration: a data defect in one row must not block the deploy.
DO $$
DECLARE
  v_target RECORD;
  v_row RECORD;
  v_parsed jsonb;
  v_fixed integer;
  v_skipped integer;
BEGIN
  FOR v_target IN
    SELECT * FROM (VALUES
      ('user_themes', 'theme_data'),
      ('financial_audit_log', 'event_data')
    ) AS t(table_name, column_name)
  LOOP
    v_fixed := 0;
    v_skipped := 0;
    FOR v_row IN EXECUTE format(
      'SELECT id, %I AS value FROM %I WHERE jsonb_typeof(%I) = ''string''',
      v_target.column_name, v_target.table_name, v_target.column_name
    )
    LOOP
      BEGIN
        v_parsed := (v_row.value #>> '{}')::jsonb;
        IF jsonb_typeof(v_parsed) = 'object' THEN
          EXECUTE format(
            'UPDATE %I SET %I = $1 WHERE id = $2',
            v_target.table_name, v_target.column_name
          ) USING v_parsed, v_row.id;
          v_fixed := v_fixed + 1;
        ELSE
          v_skipped := v_skipped + 1;
        END IF;
      EXCEPTION WHEN others THEN
        v_skipped := v_skipped + 1;
      END;
    END LOOP;

    RAISE NOTICE 'Migration 121: %.%: unwrapped % double-encoded row(s), skipped %',
      v_target.table_name, v_target.column_name, v_fixed, v_skipped;
  END LOOP;
END $$;
