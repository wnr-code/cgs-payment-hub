-- Rate-limit unauthenticated bug-report submissions before proxying to the
-- WNR Central Report Relay. Only an HMAC of the client IP is stored.
CREATE TABLE IF NOT EXISTS public_report_rate_limits (
  ip_hash TEXT NOT NULL,
  window_start TEXT NOT NULL,
  hit_count INTEGER NOT NULL CHECK (hit_count > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (ip_hash, window_start)
);
CREATE INDEX IF NOT EXISTS idx_public_report_rate_limits_window
  ON public_report_rate_limits(window_start);
