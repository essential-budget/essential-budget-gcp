-- Migration 087: Electronic receipt ingestion (Plan 4 Phase 1 / Milestone A).
--
-- Importing emailed/electronic receipts via the in-app file picker and the OS
-- share sheet, alongside camera/library scans. Two columns on receipts:
--
-- 1. capture_method - how the receipt entered the app (analytics + dedup
--    tuning). Default 'camera' covers every existing row; the CHECK mirrors
--    the Zod enum.
-- 2. is_pdf - the parse source is an original PDF document (stored at
--    receipts/{budget}/{id}.pdf and sent to Gemini as a document for lossless
--    text extraction). The displayed image_path/thumbnail stay a rendered
--    JPEG, so the review screen is unchanged. Lets the retry and stuck-parse
--    paths rebuild the parse job without probing storage.
--
-- ADD COLUMN on an existing table inherits ownership and grants, so no
-- OWNER TO / GRANT is needed (see migration 075).

ALTER TABLE receipts
  ADD COLUMN IF NOT EXISTS capture_method text NOT NULL DEFAULT 'camera';
ALTER TABLE receipts
  ADD COLUMN IF NOT EXISTS is_pdf boolean NOT NULL DEFAULT false;

ALTER TABLE receipts DROP CONSTRAINT IF EXISTS receipts_capture_method_check;
ALTER TABLE receipts
  ADD CONSTRAINT receipts_capture_method_check
  CHECK (capture_method IN ('camera', 'library', 'file', 'share'));
