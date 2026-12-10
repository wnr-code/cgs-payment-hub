-- Native Trakteer delivery authenticates with X-Webhook-Token; it does not
-- provide a settlement HMAC. Keep optional adapter HMAC events supported, but
-- let an authenticated native event authorize PAID after exact matching.

ALTER TABLE applications ADD COLUMN prefix TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_prefix
  ON applications(prefix COLLATE NOCASE) WHERE prefix IS NOT NULL;

CREATE TRIGGER applications_active_config_insert
BEFORE INSERT ON applications
WHEN NEW.status = 'ACTIVE' AND (NEW.prefix IS NULL OR NEW.webhook_url IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'active applications require a prefix and webhook URL');
END;

CREATE TRIGGER applications_active_config_update
BEFORE UPDATE OF status, prefix, webhook_url ON applications
WHEN NEW.status = 'ACTIVE' AND (NEW.prefix IS NULL OR NEW.webhook_url IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'active applications require a prefix and webhook URL');
END;

ALTER TABLE orders ADD COLUMN return_url TEXT;
ALTER TABLE webhook_deliveries ADD COLUMN latency_ms INTEGER
  CHECK (latency_ms IS NULL OR latency_ms >= 0);

DROP TRIGGER IF EXISTS payments_paid_requires_verified_event_insert;
DROP TRIGGER IF EXISTS payments_paid_requires_verified_event_update;
DROP TRIGGER IF EXISTS orders_paid_requires_verified_payment;

CREATE TRIGGER payments_paid_requires_verified_event_insert
BEFORE INSERT ON payments
WHEN NEW.status = 'PAID' AND NOT EXISTS (
  SELECT 1 FROM payment_events e
  WHERE e.id = NEW.paid_event_id
    AND e.payment_id = NEW.id
    AND e.provider_account_id = NEW.provider_account_id
    AND e.provider_event_id = NEW.provider_event_id
    AND e.provider_reference = NEW.provider_reference
    AND e.auth_verified = 1
    AND e.disposition = 'ACCEPTED'
    AND e.amount = NEW.amount
    AND e.currency = NEW.currency
    AND (
      (e.auth_method = 'shared-token' AND e.signature_verified = 0)
      OR (e.auth_method = 'hmac-sha256' AND e.signature_verified = 1)
    )
)
BEGIN
  SELECT RAISE(ABORT, 'PAID requires an authenticated, accepted provider event');
END;

CREATE TRIGGER payments_paid_requires_verified_event_update
BEFORE UPDATE OF status ON payments
WHEN NEW.status = 'PAID' AND OLD.status != 'PAID' AND NOT EXISTS (
  SELECT 1 FROM payment_events e
  WHERE e.id = NEW.paid_event_id
    AND e.payment_id = NEW.id
    AND e.provider_account_id = NEW.provider_account_id
    AND e.provider_event_id = NEW.provider_event_id
    AND e.provider_reference = NEW.provider_reference
    AND e.auth_verified = 1
    AND e.disposition = 'ACCEPTED'
    AND e.amount = NEW.amount
    AND e.currency = NEW.currency
    AND (
      (e.auth_method = 'shared-token' AND e.signature_verified = 0)
      OR (e.auth_method = 'hmac-sha256' AND e.signature_verified = 1)
    )
)
BEGIN
  SELECT RAISE(ABORT, 'PAID requires an authenticated, accepted provider event');
END;

CREATE TRIGGER orders_paid_requires_verified_payment
BEFORE UPDATE OF status ON orders
WHEN NEW.status = 'PAID' AND OLD.status != 'PAID' AND NOT EXISTS (
  SELECT 1 FROM payments p
  JOIN payment_events e ON e.id = p.paid_event_id
  WHERE p.order_id = NEW.id
    AND p.app_id = NEW.app_id
    AND p.status = 'PAID'
    AND p.amount = NEW.amount
    AND p.currency = NEW.currency
    AND e.payment_id = p.id
    AND e.provider_account_id = p.provider_account_id
    AND e.provider_event_id = p.provider_event_id
    AND e.provider_reference = p.provider_reference
    AND e.auth_verified = 1
    AND e.disposition = 'ACCEPTED'
    AND e.amount = p.amount
    AND e.currency = p.currency
    AND (
      (e.auth_method = 'shared-token' AND e.signature_verified = 0)
      OR (e.auth_method = 'hmac-sha256' AND e.signature_verified = 1)
    )
)
BEGIN
  SELECT RAISE(ABORT, 'PAID order requires an authenticated, accepted provider event');
END;
