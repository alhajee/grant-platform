-- UBEC275 (bug sheet 24, 2 December 2026): a UBEC State Coordinator is UBEC's person in one state, with read-only
-- access to that state's plans sent to UBEC. `coordinator_state` is the state code (e.g. 'KN'), set exactly when the
-- role is UBEC State Coordinator; the admin API checks it is one of the 37 codes (lib/state-names.ts). Several
-- coordinators per state are allowed. The account itself stays in the UBEC workspace (state_code 'UBEC').
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN (
  'Data Entry Staff', 'Director', 'Executive Chairman', 'Super Admin',
  'UBEC Executive Secretary', 'UBEC BEAP Chair', 'UBEC Director', 'UBEC Oversight Director', 'UBEC Assessment Officer',
  'UBEC State Coordinator',
  'UBEC Department Reviewer'
));
ALTER TABLE users ADD COLUMN IF NOT EXISTS coordinator_state TEXT;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_coordinator_state_check;
ALTER TABLE users ADD CONSTRAINT users_coordinator_state_check CHECK (
  (role = 'UBEC State Coordinator') = (coordinator_state IS NOT NULL)
  AND (coordinator_state IS NULL OR coordinator_state ~ '^[A-Z0-9]{2,16}$')
);
CREATE INDEX IF NOT EXISTS users_coordinator_state_idx ON users(coordinator_state) WHERE coordinator_state IS NOT NULL;
