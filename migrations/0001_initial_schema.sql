PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  webhook_url TEXT,
  webhook_secret_ciphertext TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS application_credentials (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  key_prefix TEXT NOT NULL,
  secret_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_application_credentials_app ON application_credentials(app_id, revoked_at);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES applications(id),
  external_reference TEXT,
  reference_code TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  description TEXT,
  metadata_json TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'EXPIRED', 'CANCELLED', 'FAILED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  paid_at TEXT,
  UNIQUE(app_id, external_reference)
);
CREATE INDEX IF NOT EXISTS idx_orders_app_created ON orders(app_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC);

CREATE TABLE IF NOT EXISTS provider_accounts (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  account_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  secret_ciphertext TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(provider, account_key)
);
CREATE INDEX IF NOT EXISTS idx_provider_accounts_provider_active ON provider_accounts(provider, is_active);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  app_id TEXT NOT NULL REFERENCES applications(id),
  reference_code TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'EXPIRED', 'CANCELLED', 'FAILED')),
  checkout_token_hash TEXT NOT NULL UNIQUE,
  provider_account_id TEXT REFERENCES provider_accounts(id),
  provider_reference TEXT,
  provider_event_id TEXT,
  paid_event_id TEXT,
  instructions_json TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_payments_app_created ON payments(app_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_status_expires ON payments(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_payments_provider_reference ON payments(provider_reference);

CREATE TABLE IF NOT EXISTS payment_events (
  id TEXT PRIMARY KEY,
  provider_account_id TEXT NOT NULL REFERENCES provider_accounts(id),
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payment_id TEXT REFERENCES payments(id),
  body_hash TEXT NOT NULL,
  signature_verified INTEGER NOT NULL CHECK (signature_verified IN (0, 1)),
  amount INTEGER,
  currency TEXT,
  provider_reference TEXT,
  disposition TEXT NOT NULL CHECK (disposition IN ('ACCEPTED', 'AMOUNT_MISMATCH', 'CURRENCY_MISMATCH', 'PAYMENT_NOT_FOUND', 'PAYMENT_NOT_PENDING', 'DUPLICATE')),
  payload_summary_json TEXT NOT NULL,
  received_at TEXT NOT NULL,
  processed_at TEXT,
  UNIQUE(provider_account_id, provider_event_id)
);
CREATE INDEX IF NOT EXISTS idx_payment_events_payment_received ON payment_events(payment_id, received_at DESC);

-- Database-level guard: a payment can only become PAID when its linked provider event
-- is signature-verified, accepted, and matches the payment amount/currency.
CREATE TRIGGER IF NOT EXISTS payments_paid_requires_verified_event_insert
BEFORE INSERT ON payments
WHEN NEW.status = 'PAID' AND NOT EXISTS (
  SELECT 1 FROM payment_events e
  WHERE e.id = NEW.paid_event_id AND e.payment_id = NEW.id
    AND e.signature_verified = 1 AND e.disposition = 'ACCEPTED'
    AND e.amount = NEW.amount AND e.currency = NEW.currency
)
BEGIN
  SELECT RAISE(ABORT, 'PAID requires a verified provider event');
END;

CREATE TRIGGER IF NOT EXISTS payments_paid_requires_verified_event_update
BEFORE UPDATE OF status ON payments
WHEN NEW.status = 'PAID' AND OLD.status != 'PAID' AND NOT EXISTS (
  SELECT 1 FROM payment_events e
  WHERE e.id = NEW.paid_event_id AND e.payment_id = NEW.id
    AND e.signature_verified = 1 AND e.disposition = 'ACCEPTED'
    AND e.amount = NEW.amount AND e.currency = NEW.currency
)
BEGIN
  SELECT RAISE(ABORT, 'PAID requires a verified provider event');
END;

CREATE TRIGGER IF NOT EXISTS orders_paid_requires_verified_payment
BEFORE UPDATE OF status ON orders
WHEN NEW.status = 'PAID' AND OLD.status != 'PAID' AND NOT EXISTS (
  SELECT 1 FROM payments p
  JOIN payment_events e ON e.id = p.paid_event_id
  WHERE p.order_id = NEW.id AND p.status = 'PAID'
    AND e.signature_verified = 1 AND e.disposition = 'ACCEPTED'
    AND e.amount = p.amount AND e.currency = p.currency
)
BEGIN
  SELECT RAISE(ABORT, 'PAID order requires a verified provider event');
END;

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES applications(id),
  payment_id TEXT NOT NULL REFERENCES payments(id),
  payment_event_id TEXT NOT NULL REFERENCES payment_events(id),
  target_url TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'IN_FLIGHT', 'DELIVERED', 'DEAD')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 10 CHECK (max_attempts > 0),
  next_attempt_at TEXT NOT NULL,
  lease_token TEXT,
  lease_until TEXT,
  last_http_status INTEGER,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  delivered_at TEXT,
  UNIQUE(payment_event_id, app_id)
);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_due ON webhook_deliveries(status, next_attempt_at, lease_until);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_app_created ON webhook_deliveries(app_id, created_at DESC);

CREATE TABLE IF NOT EXISTS idempotency_records (
  app_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  order_id TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY(app_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_idempotency_expiry ON idempotency_records(expires_at);

CREATE TABLE IF NOT EXISTS admin_users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  api_key_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
  created_at TEXT NOT NULL,
  last_seen_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_admin_id TEXT REFERENCES admin_users(id),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('ADMIN', 'SYSTEM', 'PROVIDER')),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  request_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_target ON audit_logs(target_type, target_id, created_at DESC);

CREATE TRIGGER IF NOT EXISTS audit_logs_no_update
BEFORE UPDATE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit logs are append-only');
END;

CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete
BEFORE DELETE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit logs are append-only');
END;

CREATE TRIGGER IF NOT EXISTS payment_events_no_update
BEFORE UPDATE ON payment_events
BEGIN
  SELECT RAISE(ABORT, 'payment events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS payment_events_no_delete
BEFORE DELETE ON payment_events
BEGIN
  SELECT RAISE(ABORT, 'payment events are append-only');
END;

CREATE TRIGGER IF NOT EXISTS payments_paid_status_is_terminal
BEFORE UPDATE OF status ON payments
WHEN OLD.status = 'PAID' AND NEW.status != 'PAID'
BEGIN
  SELECT RAISE(ABORT, 'PAID payment status is terminal');
END;

CREATE TRIGGER IF NOT EXISTS orders_paid_status_is_terminal
BEFORE UPDATE OF status ON orders
WHEN OLD.status = 'PAID' AND NEW.status != 'PAID'
BEGIN
  SELECT RAISE(ABORT, 'PAID order status is terminal');
END;
