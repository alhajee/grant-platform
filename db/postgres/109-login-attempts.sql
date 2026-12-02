-- Security audit, 1 December 2026: sign-in had no brute-force protection. Failed sign-ins are recorded here and
-- counted over a short window per account + address, per address and per account (lib/login-throttle.ts).
-- Rows are transient: a successful sign-in clears its account's failures and rows older than a day are deleted.
CREATE TABLE IF NOT EXISTS login_attempts (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL CHECK (length(email) <= 254),
  ip TEXT NOT NULL DEFAULT '' CHECK (length(ip) <= 64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS login_attempts_email ON login_attempts(email, created_at DESC);
CREATE INDEX IF NOT EXISTS login_attempts_ip ON login_attempts(ip, created_at DESC);
CREATE INDEX IF NOT EXISTS login_attempts_created ON login_attempts(created_at);
