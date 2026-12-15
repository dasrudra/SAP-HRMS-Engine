-- ===========================================================================
-- 31-objective-roles.sql - a unique role belongs to a PERSON, and they tick
--                          their own square.
-- ===========================================================================
--
--   pgAdmin -> Query Tool -> Open File -> this file -> F5, as postgres,
--   on tvl_eas. Re-runnable: every statement checks first.
--
-- WHAT CHANGES, AND WHY IT IS FOUR THINGS AND NOT ONE.
--
-- Until now a unique role was visible to everybody and tickable by anybody
-- whose team.module matched its Group. That was right while the sheet was a
-- departmental checklist. It is wrong now: these are the objectives each
-- person is measured on, and the rule is that nobody sees anybody else's
-- except the admins and the master.
--
-- Four things have to exist for that to be true, and leaving any one of
-- them out leaves the rule half-enforced, which is worse than not having it:
--
--   1. the workbook's extra columns, so the MG side is not lost
--   2. a NAME -> ACCOUNT map, because the sheet says a first name, not an
--      employee ID
--   3. the resolved assignment, one row per person per objective
--   4. a person on the log row, so two people ticking the same objective
--      are two separate records and not one shared square
--
-- ---------------------------------------------------------------------------
-- 1. obj_task - the columns v3.4 of the workbook has and the table did not.
-- ---------------------------------------------------------------------------
--
-- `owner` already holds 'Responsible Person'. 'Responsible Person [MG]' is a
-- SECOND set of people, not a continuation of the first, so appending them
-- to `owner` would read as one list and lose the distinction the workbook
-- draws. They are kept apart because the screen shows both columns.
--
-- WHICH COLUMN A NAME SITS IN IS NOT WHICH BUSINESS UNIT IT IS. obj_task.area
-- already says that, and in v3.4 the two do not agree: three MG objectives
-- name their person in the plain column, forty-six RMG/MG objectives leave
-- the MG column empty, and six MG objectives repeat the same names in both.
-- So `area` is the authority on the unit, and these two columns are only a
-- faithful copy of where the workbook wrote each name.

ALTER TABLE obj_task ADD COLUMN IF NOT EXISTS closing_objective text;
ALTER TABLE obj_task ADD COLUMN IF NOT EXISTS owner_mg          text;
ALTER TABLE obj_task ADD COLUMN IF NOT EXISTS tcodes_rmg        text;
ALTER TABLE obj_task ADD COLUMN IF NOT EXISTS tcodes_mg         text;

COMMENT ON COLUMN obj_task.closing_objective IS
  'Closing Objectives - which SMART objective this one rolls up into.';
COMMENT ON COLUMN obj_task.owner_mg IS
  'Responsible Person [MG] - the MG side. obj_task.owner is the RMG side.';


-- ---------------------------------------------------------------------------
-- 2. obj_person - what name in the sheet means which account.
-- ---------------------------------------------------------------------------
--
-- THIS TABLE EXISTS BECAUSE GUESSING IT WOULD BE UNSAFE.
--
-- The workbook names people the way the department talks about them - one
-- word, usually - and the directory holds full names against employee IDs. Something has to join the two, and that something
-- decides who can read whose objectives. A substring match would be wrong
-- in both directions on this very file:
--
--     a short name can sit inside a longer one, as a whole word
--     two people can share the first name the sheet writes
--
-- So the match is proposed by the importer and CONFIRMED by a person, and
-- an unconfirmed name resolves to nobody rather than to a guess. An
-- objective whose names are all unresolved is then visible to the admins
-- and the master only - which is the safe failure, and visible on the
-- screen rather than silent.
--
-- employee_id IS NULLABLE ON PURPOSE. A row with a NULL id is a name the
-- importer found and could not place; it is the to-do list, and deleting
-- it would only mean finding it again on the next import.

CREATE TABLE IF NOT EXISTS obj_person (
  short_name   text PRIMARY KEY,         -- exactly as the workbook writes it
  employee_id  text REFERENCES team (employee_id) ON DELETE SET NULL,
  confirmed_by text,                     -- who said so
  confirmed_at timestamptz,
  note         text                      -- why, when it is not obvious
);

COMMENT ON TABLE obj_person IS
  'Workbook short name -> employee. NULL employee_id = found, not yet placed.';

-- Two names must never point at one person: that would give somebody else's
-- objectives to them twice over and make the Sum tab double-count. A partial
-- index, because any number of names may be waiting with no id at all.
CREATE UNIQUE INDEX IF NOT EXISTS obj_person_one_each
  ON obj_person (employee_id) WHERE employee_id IS NOT NULL;


-- ---------------------------------------------------------------------------
-- 3. obj_task_owner - the resolved assignment.
-- ---------------------------------------------------------------------------
--
-- Rebuilt from obj_task + obj_person on every import, so it is never a
-- second place the truth is kept - only the join, written down so the page
-- can ask "whose is this" without re-parsing six names out of a cell on
-- every request.
--
-- ONE ROW PER PERSON PER OBJECTIVE, NOT PER COLUMN. Three of the six people
-- on OJT-005 are named in BOTH of its columns, and a key that included the
-- column would give each of them two sets of squares for one piece of work.
--
-- in_rmg / in_mg SAY WHERE THE WORKBOOK NAMED THEM AND NOTHING MORE. They
-- are not a claim about which business unit the person works for -
-- obj_task.area is, and the two disagree on 55 of the 96 rows. They exist so
-- the screen can show the two columns the way the workbook has them, which
-- it could not do from a single list. At least one must be true, or the row
-- came from nowhere.

CREATE TABLE IF NOT EXISTS obj_task_owner (
  objective_id text NOT NULL REFERENCES obj_task (objective_id) ON DELETE CASCADE,
  employee_id  text NOT NULL REFERENCES team (employee_id) ON DELETE CASCADE,
  in_rmg       boolean NOT NULL DEFAULT false,  -- named in 'Responsible Person'
  in_mg        boolean NOT NULL DEFAULT false,  -- named in 'Responsible Person [MG]'
  PRIMARY KEY (objective_id, employee_id)
);

-- Written as separate statements so the file re-runs on a database that
-- still has the first draft of this table, which carried a single `sides`
-- column. That column said 'RMG' for a person the workbook had placed on an
-- MG objective, which is the mistake the two booleans exist to not make.
ALTER TABLE obj_task_owner ADD COLUMN IF NOT EXISTS in_rmg boolean NOT NULL DEFAULT false;
ALTER TABLE obj_task_owner ADD COLUMN IF NOT EXISTS in_mg  boolean NOT NULL DEFAULT false;
ALTER TABLE obj_task_owner DROP COLUMN IF EXISTS sides;

-- A row left over from the `sides` draft says nothing about which column
-- named the person, so it cannot be converted and is dropped. Safe because
-- this table is a join and nothing else: the next import rebuilds it whole
-- from obj_task and obj_person, so nothing recorded is lost - a tick lives
-- in obj_log, which this does not touch. Deletes nothing on a fresh install.
DELETE FROM obj_task_owner WHERE NOT in_rmg AND NOT in_mg;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'obj_task_owner_somewhere'
                    AND conrelid = 'obj_task_owner'::regclass) THEN
    ALTER TABLE obj_task_owner ADD CONSTRAINT obj_task_owner_somewhere
      CHECK (in_rmg OR in_mg);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS obj_task_owner_person
  ON obj_task_owner (employee_id);


-- ---------------------------------------------------------------------------
-- 4. obj_log - a square belongs to one person.
-- ---------------------------------------------------------------------------
--
-- The key was (period, kind, ref_id): one row per objective per month,
-- shared by everybody named on it. With six people on one monthly check
-- that meant the first of them to tick settled it for the other five.
--
-- owner_id makes the person part of the key. It is '' and not NULL for the
-- SMART milestones, which stay shared on purpose - everybody may record
-- against those, and that has not changed - and '' rather than NULL because
-- NULL is not equal to anything in a primary key, including itself, so a
-- nullable column here would let the same milestone be written twice.
--
-- EXISTING ROWS BECOME '' AND THAT IS RIGHT FOR THE MILESTONES AND WRONG
-- FOR THE TASKS. A task square already ticked has no person against it -
-- the information was never recorded, and it cannot be invented here.
-- obj_log.by_id says who made the mark, so the importer can offer those
-- rows to their maker; what must not happen is this file quietly deciding.

ALTER TABLE obj_log ADD COLUMN IF NOT EXISTS owner_id text NOT NULL DEFAULT '';

DO $$
BEGIN
  IF EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = 'obj_log_pkey'
         AND conrelid = 'obj_log'::regclass
         AND array_length(conkey, 1) = 3) THEN
    ALTER TABLE obj_log DROP CONSTRAINT obj_log_pkey;
    ALTER TABLE obj_log ADD CONSTRAINT obj_log_pkey
      PRIMARY KEY (period, kind, ref_id, owner_id);
  END IF;
END $$;

COMMENT ON COLUMN obj_log.owner_id IS
  'Whose square this is. Empty for SMART milestones, which stay shared.';


-- ---------------------------------------------------------------------------
-- The server reads and writes as tvl_api, not as the account running this.
-- ---------------------------------------------------------------------------

GRANT SELECT, INSERT, UPDATE, DELETE ON obj_person     TO tvl_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON obj_task_owner TO tvl_api;
