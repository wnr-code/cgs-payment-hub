ALTER TABLE applications ADD COLUMN webhook_verification_status TEXT NOT NULL DEFAULT 'UNVERIFIED'
  CHECK (webhook_verification_status IN ('UNVERIFIED', 'VERIFIED', 'FAILED'));
ALTER TABLE applications ADD COLUMN webhook_last_tested_at TEXT;
ALTER TABLE applications ADD COLUMN webhook_verified_at TEXT;
ALTER TABLE applications ADD COLUMN webhook_last_test_http_status INTEGER
  CHECK (webhook_last_test_http_status IS NULL OR (webhook_last_test_http_status >= 100 AND webhook_last_test_http_status <= 599));
ALTER TABLE applications ADD COLUMN webhook_last_test_latency_ms INTEGER
  CHECK (webhook_last_test_latency_ms IS NULL OR webhook_last_test_latency_ms >= 0);
ALTER TABLE applications ADD COLUMN webhook_last_test_error TEXT;

CREATE TRIGGER applications_webhook_url_change_invalidates_verification
AFTER UPDATE OF webhook_url ON applications
WHEN OLD.webhook_url IS NOT NEW.webhook_url
BEGIN
  UPDATE applications
     SET webhook_verification_status = 'UNVERIFIED',
         webhook_last_tested_at = NULL,
         webhook_verified_at = NULL,
         webhook_last_test_http_status = NULL,
         webhook_last_test_latency_ms = NULL,
         webhook_last_test_error = NULL
   WHERE id = NEW.id;
END;
