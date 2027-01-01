-- Track application-requested local cancellations so a verified provider
-- payment that was already completed before expiry can still be reconciled.
ALTER TABLE payments ADD COLUMN cancelled_at TEXT;
