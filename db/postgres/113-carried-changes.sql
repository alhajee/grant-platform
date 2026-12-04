-- Client, 4 December 2026 (Katsina's resubmission): an item UBEC accepted whose only change since is its implementation
-- strategy (or a field that became required and was filled in) keeps its acceptance on the next submission, marked with
-- what changed so the officer can see it. '' = accepted and unchanged (or decided in this round).
ALTER TABLE ubec_item_decisions ADD COLUMN IF NOT EXISTS changed_since TEXT NOT NULL DEFAULT '';
