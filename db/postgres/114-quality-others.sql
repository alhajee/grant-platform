-- UBEC291 (client, 11 December 2026): Quality Assurance "Others (specify)" (activity 12) is offered again as an optional
-- activity. It has no share of its own and takes from the QA allocation, so it may be in the chosen activities.
ALTER TABLE action_plans DROP CONSTRAINT IF EXISTS action_plans_quality_activities_check;
ALTER TABLE action_plans ADD CONSTRAINT action_plans_quality_activities_check CHECK (
  quality_activities IS NULL OR (array_position(quality_activities, NULL) IS NULL AND quality_activities <@ ARRAY[0, 1, 4, 11, 12]::SMALLINT[] AND cardinality(quality_activities) <= 5)
);
