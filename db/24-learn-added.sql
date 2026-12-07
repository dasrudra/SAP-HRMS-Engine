-- ===========================================================================
-- 24-learn-added.sql - documents put into the library by hand
-- ===========================================================================
--
-- HOW TO RUN: all of it, in one go. Press F5.
-- IN pgAdmin, SIGNED IN AS postgres.
--
-- ---------------------------------------------------------------------------
-- WHAT THIS IS FOR
-- ---------------------------------------------------------------------------
--
-- The Learnings library has never been typed into. Learn.gs is emphatic
-- about why, and it is right:
--
--     "The obvious build is a tab with a row per document - title, type,
--      module, business, link - that somebody maintains. That tab would be
--      wrong within a month. Every document added is a row somebody has to
--      remember to add, and the person adding documents is not the person
--      who built the page.
--
--      So the classification is not entered anywhere. It is READ OFF THE
--      FILE ITSELF, because the team's naming convention already carries
--      all of it."
--
-- A document appeared in the library by being dropped into a Drive folder
-- with the right name. An hourly Apps Script scan noticed it. Nobody filled
-- in a form, and `learn` is a cache of that folder: learn-scan.js empties
-- the table and rewrites it from the scan every time.
--
-- THAT IS WHY THERE IS NO ADD BUTTON, and it was a good design while the
-- scan ran. It does not run here. The scan is Apps Script talking to Drive,
-- and this port has not replaced it - so today a new SOP reaches the new
-- system only by going into Drive, waiting for the old system's hourly
-- scan, re-exporting the tab and re-importing it. After cutover, when Apps
-- Script is gone, it does not reach it at all.
--
-- So the library grows a second way in: an admin can add one document from
-- the screen, naming the Drive file and its classification.
--
-- ---------------------------------------------------------------------------
-- AND THE IMPORTER MUST NOT EAT IT, WHICH IS THE WHOLE POINT OF THIS FILE
-- ---------------------------------------------------------------------------
--
-- loadRows() in learn-scan.js does `DELETE FROM learn` and reinserts the
-- scan. A row added by hand is not in the scan, so without this column the
-- next `node import-learn.js` would delete it - silently, with the document
-- simply gone from the library and nothing anywhere saying why.
--
-- added_by is how a row says it did not come from the scan. loadRows keeps
-- those rows across a reload exactly as it already carries `archived`
-- across by file id, and for the same reason: they are facts this system
-- owns and the export does not hold.
--
-- WHEN THE SCAN AND THE HAND DISAGREE, THE SCAN WINS. If a document added
-- by hand later turns up in the export under the same Drive file id - the
-- usual case, because it was put in the folder too - the scanned row
-- replaces it. The folder is the authority; this is a way in, not a second
-- source of truth.
--
-- ---------------------------------------------------------------------------
-- RUNNING IT TWICE IS SAFE
-- ---------------------------------------------------------------------------
--
-- IF NOT EXISTS on both columns, so a second F5 changes nothing.
-- ===========================================================================

ALTER TABLE learn
  ADD COLUMN IF NOT EXISTS added_by text NOT NULL DEFAULT '';

ALTER TABLE learn
  ADD COLUMN IF NOT EXISTS added_at timestamptz;

-- The library asks "which of these did not come from the scan" on every
-- reload, over a table that will hold a few thousand rows at most. The
-- index is partial because the answer is almost always "none of them".
CREATE INDEX IF NOT EXISTS learn_added_by_idx
  ON learn (added_by)
  WHERE added_by <> '';

COMMENT ON COLUMN learn.added_by IS
  'Employee id of whoever added this document from the screen, or empty '
  'when it came from the Drive scan. learn-scan.js keeps a row with a '
  'value here across a reload instead of deleting it.';

COMMENT ON COLUMN learn.added_at IS
  'When it was added by hand. Null for a scanned row.';
