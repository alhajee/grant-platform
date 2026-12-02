-- UBEC289 (bug sheet 24, 2 December 2026): a deleted plan goes to a recycle bin for 30 days. Its rows (the plan and every
-- table that refers to it, found from the foreign keys; lib/plan-recycle-bin.ts) are kept as JSON, so the Super Admin can
-- restore the plan exactly as it was; after 30 days the bin entry is purged. No foreign keys: the plan is gone meanwhile.
CREATE TABLE IF NOT EXISTS plan_recycle_bin (
  id BIGSERIAL PRIMARY KEY,
  plan_id INTEGER NOT NULL,
  state_code TEXT NOT NULL,
  start_year INTEGER,
  status TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  row_count INTEGER NOT NULL DEFAULT 0,
  deleted_by_name TEXT NOT NULL DEFAULT '',
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '30 days'
);
CREATE INDEX IF NOT EXISTS plan_recycle_bin_expires ON plan_recycle_bin(expires_at);
CREATE TABLE IF NOT EXISTS plan_recycle_rows (
  id BIGSERIAL PRIMARY KEY,
  bin_id BIGINT NOT NULL REFERENCES plan_recycle_bin(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  table_name TEXT NOT NULL,
  row JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS plan_recycle_rows_bin ON plan_recycle_rows(bin_id, position, id);
