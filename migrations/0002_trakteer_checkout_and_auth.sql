-- Checkout sessions created through @fomnn/trakteer@0.0.3.
ALTER TABLE provider_accounts ADD COLUMN creator_user_id TEXT;
ALTER TABLE payments ADD COLUMN requested_amount INTEGER;

-- Record both authentication and signature verification explicitly. A native
-- shared token authenticates webhook delivery only; settlement requires a
-- signature-verified HMAC event with an exact accepted payment match.
ALTER TABLE payment_events ADD COLUMN auth_verified INTEGER NOT NULL DEFAULT 0 CHECK (auth_verified IN (0, 1));
ALTER TABLE payment_events ADD COLUMN auth_method TEXT NOT NULL DEFAULT 'hmac-sha256'
  CHECK (auth_method IN ('hmac-sha256', 'shared-token'));

DROP TRIGGER IF EXISTS payments_paid_requires_verified_event_insert;
DROP TRIGGER IF EXISTS payments_paid_requires_verified_event_update;
DROP TRIGGER IF EXISTS orders_paid_requires_verified_payment;

CREATE TRIGGER payments_paid_requires_verified_event_insert
BEFORE INSERT ON payments
WHEN NEW.status = 'PAID' AND NOT EXISTS (
  SELECT 1 FROM payment_events e
  WHERE e.id = NEW.paid_event_id AND e.payment_id = NEW.id
    AND e.signature_verified = 1 AND e.auth_verified = 1
    AND e.auth_method = 'hmac-sha256' AND e.disposition = 'ACCEPTED'
    AND e.amount = NEW.amount AND e.currency = NEW.currency
)
BEGIN
  SELECT RAISE(ABORT, 'PAID requires a signature-verified provider event');
END;

CREATE TRIGGER payments_paid_requires_verified_event_update
BEFORE UPDATE OF status ON payments
WHEN NEW.status = 'PAID' AND OLD.status != 'PAID' AND NOT EXISTS (
  SELECT 1 FROM payment_events e
  WHERE e.id = NEW.paid_event_id AND e.payment_id = NEW.id
    AND e.signature_verified = 1 AND e.auth_verified = 1
    AND e.auth_method = 'hmac-sha256' AND e.disposition = 'ACCEPTED'
    AND e.amount = NEW.amount AND e.currency = NEW.currency
)
BEGIN
  SELECT RAISE(ABORT, 'PAID requires a signature-verified provider event');
END;

CREATE TRIGGER orders_paid_requires_verified_payment
BEFORE UPDATE OF status ON orders
WHEN NEW.status = 'PAID' AND OLD.status != 'PAID' AND NOT EXISTS (
  SELECT 1 FROM payments p
  JOIN payment_events e ON e.id = p.paid_event_id
  WHERE p.order_id = NEW.id AND p.status = 'PAID'
    AND e.signature_verified = 1 AND e.auth_verified = 1
    AND e.auth_method = 'hmac-sha256' AND e.disposition = 'ACCEPTED'
    AND e.amount = p.amount AND e.currency = p.currency
)
BEGIN
  SELECT RAISE(ABORT, 'PAID order requires a signature-verified provider event');
END;
