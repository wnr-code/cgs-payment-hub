ALTER TABLE application_credentials ADD COLUMN rotation_pending INTEGER NOT NULL DEFAULT 0 CHECK (rotation_pending IN (0, 1));
ALTER TABLE application_credentials ADD COLUMN rotation_confirmed_at TEXT;
CREATE UNIQUE INDEX idx_application_credentials_pending_rotation
  ON application_credentials(app_id)
  WHERE rotation_pending = 1 AND revoked_at IS NULL;

ALTER TABLE applications ADD COLUMN webhook_secret_pending_ciphertext TEXT;
ALTER TABLE applications ADD COLUMN webhook_secret_pending_created_at TEXT;
ALTER TABLE applications ADD COLUMN webhook_secret_pending_last_tested_at TEXT;
ALTER TABLE applications ADD COLUMN webhook_secret_pending_verified_at TEXT;
ALTER TABLE applications ADD COLUMN webhook_secret_pending_last_test_http_status INTEGER
  CHECK (webhook_secret_pending_last_test_http_status IS NULL OR
         (webhook_secret_pending_last_test_http_status >= 100 AND webhook_secret_pending_last_test_http_status <= 599));
ALTER TABLE applications ADD COLUMN webhook_secret_pending_last_test_latency_ms INTEGER
  CHECK (webhook_secret_pending_last_test_latency_ms IS NULL OR webhook_secret_pending_last_test_latency_ms >= 0);
ALTER TABLE applications ADD COLUMN webhook_secret_pending_last_test_error TEXT;

-- A staged secret must be tested again when the receiver URL changes. Keep the
-- encrypted candidate staged so administrators can retest it against the new URL.
CREATE TRIGGER applications_webhook_url_change_invalidates_pending_secret_verification
AFTER UPDATE OF webhook_url ON applications
WHEN OLD.webhook_url IS NOT NEW.webhook_url
BEGIN
  UPDATE applications
     SET webhook_secret_pending_last_tested_at = NULL,
         webhook_secret_pending_verified_at = NULL,
         webhook_secret_pending_last_test_http_status = NULL,
         webhook_secret_pending_last_test_latency_ms = NULL,
         webhook_secret_pending_last_test_error = NULL
   WHERE id = NEW.id;
END;
