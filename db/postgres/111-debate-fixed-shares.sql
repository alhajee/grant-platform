-- UBEC284 (bug sheet 24, 2 December 2026): the Debate programme components have fixed shares (30/40/20/10% of the Debate
-- amount) and two new names. Lines saved under the earlier names take the new ones (lib/sports.ts
-- `renamedDebateSubActivities`); UBEC round snapshots keep what was submitted.
UPDATE sports_budget_lines SET activity_type = 'Basic Education School Literacy Program Resources and Materials'
  WHERE section = 'debate' AND activity_type = 'BESLP Resources and Materials';
UPDATE sports_budget_lines SET activity_type = 'Verification and Assessment'
  WHERE section = 'debate' AND activity_type = 'Verification, Assessment, Reporting and Administration';
