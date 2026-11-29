-- ===========================================================================
-- 19-learn-archive.sql - the Previous Version shelf for the Learnings library
-- ===========================================================================
--
-- HOW TO RUN: all of it, in one go. Press F5.
-- IN pgAdmin, SIGNED IN AS postgres.
--
-- ---------------------------------------------------------------------------
-- WHAT THIS IS FOR
-- ---------------------------------------------------------------------------
--
-- An SOP gets replaced. Today the old one is deleted or quietly moved and
-- there is no way to read what the process used to say - which matters when
-- somebody asks why a step changed, or when a plant is still working to last
-- quarter's version.
--
-- So replaced documents go on a shelf instead of into the bin, and the
-- Learnings page grows a Previous Version tab that reads it.
--
-- ---------------------------------------------------------------------------
-- ARCHIVED IS A FACT THIS SYSTEM KEEPS, NOT ONE IT READS BACK OFF DRIVE
-- ---------------------------------------------------------------------------
--
-- The first version of this file made `archived` derived: the scanner was to
-- read two Drive folders and record which one a file was found under, so the
-- folder stayed the authority exactly as Learn.gs has it.
--
-- That is a defensible design and it was the wrong one, because of what it
-- costs. For the page to move a file in Drive, this system needs its own
-- Google credential - a Cloud project, a service account, a key file to
-- protect, and two-step verification turned on for the account that makes
-- it. All of that to express one bit per document.
--
-- So the bit lives here. The Archive button sets it, the Previous Version
-- tab reads it, and nothing has to hold a Google key.
--
-- WHAT IS GIVEN UP, SAID PLAINLY. Drive no longer knows. Somebody browsing
-- the Drive folder sees a superseded SOP sitting where it always was, and
-- only this system knows it has been replaced. That is a real loss and it is
-- worth less than the setup it saves - the Drive folder is where the team
-- PUTS documents, and the page is where the team READS them.
--
-- ---------------------------------------------------------------------------
-- AND IT SURVIVES EVERY RE-IMPORT
-- ---------------------------------------------------------------------------
--
-- `learn` is a cache of the LEARN tab, reloaded whole by import-learn.js in
-- the way import-objectives.js reloads the objectives. A reload that dropped
-- these three columns would un-archive every document the next time somebody
-- refreshed the index - so the importer carries them across BY FILE ID, which
-- is the primary key and is Drive's own id for the file. Rename the document,
-- move it, change its contents: the id does not change, and neither does what
-- this system knows about it.
--
-- A FILE DELETED FROM DRIVE DOES LEAVE. It drops out of the export, so its
-- row goes and the Previous Version tab loses it. That is correct rather than
-- unfortunate: the tab exists so somebody can READ the old version, and a row
-- pointing at a document nobody can open is worse than no row.
--
-- ---------------------------------------------------------------------------
-- THE TWO COLUMNS BESIDE IT
-- ---------------------------------------------------------------------------
--
-- `archived_at` and `archived_by` are written by the endpoint that sets the
-- flag. They can be empty on an archived row, which is a real state and not a
-- fault: it means the row was archived before these were recorded, or by
-- something other than the button. The page says "archived" either way and
-- only names a person when it knows one. Inventing "unknown" would read as a
-- person.
-- ---------------------------------------------------------------------------

BEGIN;

ALTER TABLE learn
  ADD COLUMN IF NOT EXISTS archived     boolean      NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS archived_at  timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by  text         NOT NULL DEFAULT '';

/*
  THE LIBRARY READS THIS ON EVERY PAGE LOAD and asks for one side or the
  other every time, so the shelf never has to be stepped over to find a
  current document. Small table, but it is read on every open of the
  Learnings page by everybody.
*/
CREATE INDEX IF NOT EXISTS learn_archived_idx ON learn (archived, module, title);

/*
  WHO PUT IT THERE IS NOT A FOREIGN KEY TO account, on purpose, and for the
  same reason auth_log has none: an employee ID whose login is later removed
  must not take the history of what they archived with it. The row is a
  record of something that happened. See db/18-accounts.sql.
*/

COMMENT ON COLUMN learn.archived IS
  'Superseded: shown on the Previous Version tab instead of in the library. '
  'Set by the Archive button, ADMIN and above, and carried across every '
  're-import of the index by file id.';
COMMENT ON COLUMN learn.archived_at IS
  'When it was archived. May be empty on an archived row, which is a real '
  'state and not a fault - see the header.';
COMMENT ON COLUMN learn.archived_by IS
  'Employee ID of whoever pressed Archive. Empty for a file moved by hand. '
  'Not a foreign key: removing somebody''s login must not erase what they did.';

COMMIT;


-- ---------------------------------------------------------------------------
-- WHAT YOU SHOULD SEE
-- ---------------------------------------------------------------------------
--
--   ALTER TABLE
--   CREATE INDEX
--   COMMENT  x3
--   COMMIT
--
-- Run this to check, and expect every row to read false until somebody
-- presses Archive:
--
--   SELECT archived, count(*) FROM learn GROUP BY archived;
-- ---------------------------------------------------------------------------
