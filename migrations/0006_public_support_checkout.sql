-- Public Support Developers checkout is a first-party CGS app with no external
-- webhook relay. Payment creation is server-side and restricted to QRIS inline.
DROP TRIGGER IF EXISTS applications_active_config_insert;
CREATE TRIGGER applications_active_config_insert
BEFORE INSERT ON applications
WHEN NEW.status = 'ACTIVE'
  AND (NEW.prefix IS NULL OR (NEW.webhook_url IS NULL AND NEW.id <> 'app_support_developers'))
BEGIN
  SELECT RAISE(ABORT, 'active applications require a prefix and webhook URL');
END;

DROP TRIGGER IF EXISTS applications_active_config_update;
CREATE TRIGGER applications_active_config_update
BEFORE UPDATE OF status, prefix, webhook_url ON applications
WHEN NEW.status = 'ACTIVE'
  AND (NEW.prefix IS NULL OR (NEW.webhook_url IS NULL AND NEW.id <> 'app_support_developers'))
BEGIN
  SELECT RAISE(ABORT, 'active applications require a prefix and webhook URL');
END;

WITH candidate_prefixes(prefix) AS (
  VALUES ('SUP'), ('SDV'), ('SDP'), ('SPT'), ('SDEV'), ('SD1'), ('SD2'), ('SD3'), ('SD4'), ('SD5'), ('SD6')
), chosen_prefix AS (
  SELECT candidate_prefixes.prefix
  FROM candidate_prefixes
  WHERE NOT EXISTS (
    SELECT 1 FROM applications
    WHERE applications.prefix = candidate_prefixes.prefix COLLATE NOCASE
  )
  ORDER BY candidate_prefixes.prefix
  LIMIT 1
)
INSERT OR IGNORE INTO applications (
  id, slug, name, description, webhook_url, webhook_secret_ciphertext,
  status, created_at, updated_at, prefix
)
SELECT
  'app_support_developers',
  'support-developers',
  'Support Developers',
  'Public QRIS support checkout hosted by CGS Pay; no external app webhook relay.',
  NULL,
  '',
  'ACTIVE',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  (SELECT prefix FROM chosen_prefix)
WHERE NOT EXISTS (
  SELECT 1 FROM applications WHERE slug = 'support-developers'
);

CREATE TABLE IF NOT EXISTS public_support_rate_limits (
  ip_hash TEXT NOT NULL,
  window_start TEXT NOT NULL,
  hit_count INTEGER NOT NULL CHECK (hit_count > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (ip_hash, window_start)
);
CREATE INDEX IF NOT EXISTS idx_public_support_rate_limits_window
  ON public_support_rate_limits(window_start);
