-- Migration: Geo-blocking and GDPR Compliance
-- Purpose: Add geolocation tracking and attestation logging for US-only signup enforcement
-- Date: 2025-10-21

-- ============================================================================
-- PART 1: Update users table with geolocation fields
-- ============================================================================

-- Add signup location tracking to users table
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_country CHAR(2);
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_ip_address INET;
ALTER TABLE users ADD COLUMN IF NOT EXISTS attested_us_resident BOOLEAN DEFAULT false;

-- Create index for querying users by signup country
CREATE INDEX IF NOT EXISTS idx_users_signup_country ON users(signup_country);

-- Backfill existing users as US residents (they signed up before geo-blocking)
UPDATE users
SET signup_country = 'US',
    attested_us_resident = true
WHERE signup_country IS NULL;

-- ============================================================================
-- PART 2: Create attestations table for legal compliance
-- ============================================================================

-- Attestations table stores records of users attesting to US residency
-- This provides legal protection for GDPR compliance by proving users
-- claimed US residency before we processed their data
CREATE TABLE IF NOT EXISTS attestations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attestation_id UUID NOT NULL UNIQUE, -- Client-generated ID from localStorage
  ip_address INET NOT NULL,
  ip_country CHAR(2) NOT NULL,
  ip_region TEXT,
  ip_city TEXT,
  checkbox_text TEXT NOT NULL, -- Exact text of attestation for legal record
  created_at TIMESTAMP DEFAULT NOW(),

  -- Fields filled in after authentication attempt
  resulted_in_signup BOOLEAN DEFAULT NULL, -- NULL = pending, true/false after auth
  firebase_uid TEXT, -- Filled in after auth attempt
  user_id UUID REFERENCES users(id) ON DELETE SET NULL, -- Filled in if signup succeeded
  existing_user BOOLEAN, -- Was this user already in database?
  rejection_reason TEXT, -- If rejected, why?

  -- Metadata
  user_agent TEXT,

  CONSTRAINT valid_result CHECK (
    resulted_in_signup IS NULL OR
    (resulted_in_signup = true AND user_id IS NOT NULL) OR
    (resulted_in_signup = false AND rejection_reason IS NOT NULL)
  )
);

-- Indexes for attestations table
CREATE INDEX IF NOT EXISTS idx_attestations_id ON attestations(attestation_id);
CREATE INDEX IF NOT EXISTS idx_attestations_firebase_uid ON attestations(firebase_uid);
CREATE INDEX IF NOT EXISTS idx_attestations_user_id ON attestations(user_id);
CREATE INDEX IF NOT EXISTS idx_attestations_created_at ON attestations(created_at);
CREATE INDEX IF NOT EXISTS idx_attestations_ip_country ON attestations(ip_country);

-- ============================================================================
-- PART 3: Add comments for documentation
-- ============================================================================

COMMENT ON COLUMN users.signup_country IS 'ISO 3166-1 alpha-2 country code where user signed up (e.g., US, DE). Used to allow US residents to access app while traveling.';
COMMENT ON COLUMN users.signup_ip_address IS 'IP address at signup time. Stored for audit/security purposes.';
COMMENT ON COLUMN users.attested_us_resident IS 'Whether user explicitly attested to being a US resident during signup.';

COMMENT ON TABLE attestations IS 'Records of users attesting to US residency. Provides legal protection for GDPR compliance by proving users claimed US residency before data processing.';
COMMENT ON COLUMN attestations.attestation_id IS 'Client-generated UUID stored in localStorage before authentication. Used to match attestation to user after Google Auth.';
COMMENT ON COLUMN attestations.checkbox_text IS 'Exact text of the attestation checkbox. Stored for legal evidence in case of regulatory inquiry.';
COMMENT ON COLUMN attestations.resulted_in_signup IS 'NULL=pending (attestation made but auth not attempted yet), true=signup succeeded, false=signup rejected.';
COMMENT ON COLUMN attestations.rejection_reason IS 'Why signup was rejected (e.g., "Non-US IP for new signup", "Missing attestation").';

-- ============================================================================
-- PART 4: Update v_users view to include geo-blocking fields
-- ============================================================================

-- Update v_users view to include signup_country for geo-blocking enforcement
CREATE OR REPLACE VIEW v_users AS
SELECT
  u.id AS id,
  u.firebase_uid AS firebase_uid,
  u.email AS eml,
  u.display_name AS nm,
  u.provider AS prv,
  u.locale AS loc,
  u.last_login AS "in",
  u.created_at AS up,
  u.signup_country AS signup_country,
  u.signup_ip_address AS signup_ip_address,
  u.attested_us_resident AS attested_us_resident
FROM users u;

-- ============================================================================
-- PART 5: Update fn_create_user to accept geo-blocking parameters
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_create_user(
  p_firebase_uid TEXT,
  p_email TEXT,
  p_display_name TEXT,
  p_provider TEXT,
  p_locale TEXT,
  p_timezone TEXT,
  p_photo_url TEXT,
  p_email_preferences TEXT,
  p_ai_preferences TEXT,
  -- New geo-blocking parameters (optional for backward compatibility)
  p_signup_country CHAR(2) DEFAULT 'US',
  p_signup_ip_address INET DEFAULT NULL,
  p_attested_us_resident BOOLEAN DEFAULT true
)
RETURNS TABLE(p_user_id UUID) AS $$
DECLARE
  v_user_id UUID;
  v_email_prefs JSONB;
BEGIN
  -- Generate new user ID
  v_user_id := uuid_generate_v4();

  -- Insert user with geo-blocking fields
  INSERT INTO users (
    id, firebase_uid, email, display_name, provider, locale, photo_url,
    signup_country, signup_ip_address, attested_us_resident
  ) VALUES (
    v_user_id, p_firebase_uid, p_email, p_display_name, p_provider, p_locale, p_photo_url,
    p_signup_country, p_signup_ip_address, p_attested_us_resident
  );

  -- Create user settings (with timezone and defaults)
  INSERT INTO user_settings (user_id, timezone)
  VALUES (v_user_id, COALESCE(p_timezone, 'UTC'));

  -- Create email preferences if provided
  IF p_email_preferences IS NOT NULL THEN
    v_email_prefs := p_email_preferences::JSONB;
    INSERT INTO email_preferences (
      user_id, opt_out_all, opt_out_service_updates, opt_out_features
    ) VALUES (
      v_user_id,
      COALESCE((v_email_prefs->>'optOut')::BOOLEAN, false),
      COALESCE((v_email_prefs->>'svcUpdates')::BOOLEAN, false),
      COALESCE((v_email_prefs->>'features')::BOOLEAN, false)
    );
  END IF;

  -- Return the user ID
  RETURN QUERY SELECT v_user_id;
END;
$$ LANGUAGE plpgsql;
