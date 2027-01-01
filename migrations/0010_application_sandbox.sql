-- Test applications are separate app records so their keys, payment history,
-- references, idempotency records, webhook secrets, and deliveries never mix
-- with the corresponding live application.
ALTER TABLE applications ADD COLUMN environment TEXT NOT NULL DEFAULT 'live'
  CHECK (environment IN ('live', 'sandbox'));
ALTER TABLE applications ADD COLUMN parent_application_id TEXT REFERENCES applications(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_applications_environment ON applications(environment, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_sandbox_parent
  ON applications(parent_application_id)
  WHERE environment = 'sandbox' AND parent_application_id IS NOT NULL;

DROP TRIGGER IF EXISTS applications_active_config_insert;
CREATE TRIGGER applications_active_config_insert
BEFORE INSERT ON applications
WHEN NEW.status = 'ACTIVE' AND (
  NEW.prefix IS NULL OR
  (NEW.environment = 'live' AND NEW.webhook_url IS NULL AND NEW.id <> 'app_support_developers') OR
  (NEW.environment = 'sandbox' AND NEW.parent_application_id IS NULL)
)
BEGIN
  SELECT RAISE(ABORT, 'active applications require a prefix, and live applications require a webhook URL');
END;

DROP TRIGGER IF EXISTS applications_active_config_update;
CREATE TRIGGER applications_active_config_update
BEFORE UPDATE OF status, prefix, webhook_url, environment, parent_application_id ON applications
WHEN NEW.status = 'ACTIVE' AND (
  NEW.prefix IS NULL OR
  (NEW.environment = 'live' AND NEW.webhook_url IS NULL AND NEW.id <> 'app_support_developers') OR
  (NEW.environment = 'sandbox' AND NEW.parent_application_id IS NULL)
)
BEGIN
  SELECT RAISE(ABORT, 'active applications require a prefix, and live applications require a webhook URL');
END;

CREATE TRIGGER applications_sandbox_parent_insert
BEFORE INSERT ON applications
WHEN (NEW.environment = 'sandbox' AND NOT EXISTS (
        SELECT 1 FROM applications parent
        WHERE parent.id = NEW.parent_application_id AND parent.environment = 'live'
          AND parent.parent_application_id IS NULL
      )) OR (NEW.environment = 'live' AND NEW.parent_application_id IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'sandbox applications must reference a root live parent application');
END;

CREATE TRIGGER applications_sandbox_parent_update
BEFORE UPDATE OF environment, parent_application_id ON applications
WHEN (NEW.environment = 'sandbox' AND NOT EXISTS (
        SELECT 1 FROM applications parent
        WHERE parent.id = NEW.parent_application_id AND parent.environment = 'live'
          AND parent.parent_application_id IS NULL
      )) OR (NEW.environment = 'live' AND NEW.parent_application_id IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'sandbox applications must reference a root live parent application');
END;

-- The simulator's internal settlement events use the same verified-event guard
-- as authenticated provider events, but they are tied to this non-Trakteer
-- account and a distinct sandbox application record.
INSERT OR IGNORE INTO provider_accounts (
  id, provider, account_key, display_name, secret_ciphertext, is_active, created_at, updated_at
) VALUES (
  'prv_cgs_sandbox', 'sandbox', 'default', 'CGS Sandbox Simulator', '', 1,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);
