-- 32-objective-track.sql - what a SMART milestone says about itself.
-- ===========================================================================
--
-- The workbook carries three things about a milestone that this system had
-- nowhere to put:
--
--   details      the "Objective details" column - the paragraph that says
--                how the objective is meant to be pursued. Separate from
--                `objective`, which is the one-line statement, and from
--                `milestone`, which is the thing being counted.
--
--   tracked_by   the "Tracking type" column of EAS_Smart_objective_tracking:
--                "2 RCA documents per month", "ITSM Report Summary",
--                "Cross module session (Scenario test File)". What a person
--                has to produce for the milestone to be met.
--
--   source_note  the "Source" column of the same sheet: where the evidence
--                comes from - "96 Objective", "KPI Engine", "Learnings Tab",
--                "Manual entry Attachment.", "SAP user hub".
--
-- THESE ARE DESCRIPTION, NOT SCORING. count_type, target, per and
-- auto_source decide the arithmetic and are not touched by any of this.
-- A sheet of prose cannot be trusted to set the arithmetic - it has no
-- column for it - so it says what it knows and leaves the rest alone.
--
-- Safe to run more than once.

ALTER TABLE obj_plan ADD COLUMN IF NOT EXISTS details     text NOT NULL DEFAULT '';
ALTER TABLE obj_plan ADD COLUMN IF NOT EXISTS tracked_by  text NOT NULL DEFAULT '';
ALTER TABLE obj_plan ADD COLUMN IF NOT EXISTS source_note text NOT NULL DEFAULT '';

GRANT SELECT, INSERT, UPDATE, DELETE ON obj_plan TO tvl_api;
