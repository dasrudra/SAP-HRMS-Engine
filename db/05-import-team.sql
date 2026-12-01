-- ===========================================================================
-- 05-import-team.sql - your real TEAM tab, from the Google Sheet into
--                      PostgreSQL.
-- ===========================================================================
--
-- READ THE EXPORT STEPS IN THE CHAT FIRST. This file assumes you already
-- have TEAM.csv saved somewhere on your PC.
--
-- RUN IT IN FOUR PARTS, in order, each one separately (highlight, F5).
-- PART 2 is not SQL you can run from this file - it is a pgAdmin dialog.
--
-- *** DO NOT PRESS F5 WITH NOTHING SELECTED. *** That runs the whole file,
-- which recreates the staging table EMPTY, cannot perform PART 2 because a
-- dialog is not SQL, and then arrives at PART 4 with nothing to import.
--
-- Until 2026-12-01 that emptied the directory and, through
-- account's ON DELETE CASCADE, every login in the system with it. PART 4
-- now refuses to run when the staging table is empty and says so, and it
-- updates people in place rather than replacing them - so a re-import no
-- longer logs anybody out. The warning stays because the right way to run
-- this file is still one part at a time, and because the person reading it
-- deserves to know what the guard is there for.
--
--   PART 1  make the staging table
--   PART 2  load TEAM.csv into it          (pgAdmin Import dialog)
--   PART 3  look at what arrived           (before changing anything)
--   PART 4  clean it and move it into team
--
--
-- WHY A STAGING TABLE INSTEAD OF IMPORTING STRAIGHT INTO team
--
-- The CSV has sixteen columns with the sheet's own names, numbers stored as
-- text, "Yes" where a boolean belongs, stray spaces, blank rows and at least
-- one duplicate. team has rules - NOT NULL, UNIQUE, CHECK - and it is
-- supposed to reject all of that.
--
-- Import straight into team and the first bad row stops everything, with no
-- record of what else was wrong. Import into a table with NO rules at all,
-- and every row arrives; then you can LOOK at it, decide, and move the good
-- rows across in one controlled step. That is what staging means, and it is
-- how data migration is done everywhere.
--
--
-- THE CSV ITSELF HAS REAL NAMES, IDS, EMAILS AND PHONE NUMBERS IN IT.
-- Keep it out of the repository. Put it in your OLD data folder, or in a
-- folder called data\ inside the project - .gitignore blocks *.csv and
-- data\ already. Never commit it. This file is safe to commit; the CSV is
-- not.
-- ===========================================================================


-- ===========================================================================
-- PART 1 - the staging table. Run this block.
-- ===========================================================================
-- EVERY COLUMN IS text AND NOTHING IS REQUIRED. That is deliberate. Staging
-- exists to accept whatever the sheet actually contains, not to judge it.
-- The judging happens in PART 4.
--
-- The column order must match the CSV's column order exactly, because that
-- is how the importer lines them up.

DROP TABLE IF EXISTS team_import;

CREATE TABLE team_import (
  sl               text,   -- SL#
  employee_name    text,   -- Employee Name
  employee_id      text,   -- Employee ID
  designation      text,   -- Designation
  module           text,   -- Module
  department       text,   -- Department
  sub_department   text,   -- Sub-Department
  blood_group      text,   -- Blood Group
  computer_name    text,   -- Computer Name
  office_location  text,   -- Office Location
  ext              text,   -- Ext#
  cell             text,   -- WhatApp/Cell No.
  mail             text,   -- Mail Address
  head             text,   -- Head
  photo            text,   -- Photo
  note             text    -- Note
);


-- ===========================================================================
-- PART 2 - load the CSV. NOT SQL. Do this in pgAdmin:
-- ===========================================================================
--   1. Left panel: tvl_eas -> Schemas -> public -> Tables
--   2. Right-click team_import -> Import/Export Data...
--   3. Set Import/Export to  Import
--   4. Filename: browse to your TEAM.csv
--   5. Format: csv      Encoding: UTF8
--   6. Click the Options tab:  Header = ON    Delimiter = ,
--   7. OK
--
-- It should say "Import successful". Then come back here for PART 3.


-- ===========================================================================
-- PART 3 - LOOK BEFORE YOU TOUCH. Run each query separately.
-- ===========================================================================

-- 3a. How many rows arrived? Compare against the sheet with your own eyes.
SELECT count(*) AS rows_in_staging FROM team_import;


-- 3b. THE PROBLEM REPORT. This is the important one.
--     It tells you what the sheet actually contains before anything is
--     cleaned, so nothing is "fixed" behind your back.
SELECT 'blank name (row will be SKIPPED)'      AS problem,
       count(*) AS how_many
  FROM team_import WHERE coalesce(trim(employee_name), '') = ''
UNION ALL
SELECT 'no employee ID (kept, ID left empty)',
       count(*)
  FROM team_import
 WHERE coalesce(trim(employee_name), '') <> ''
   AND coalesce(trim(employee_id),   '') = ''
UNION ALL
SELECT 'ID stored as a number, e.g. 20990021.0',
       count(*)
  FROM team_import WHERE employee_id LIKE '%.0'
UNION ALL
SELECT 'duplicate employee ID (only FIRST kept)',
       count(*)
  FROM (SELECT regexp_replace(trim(employee_id), '\.0$', '') AS id
          FROM team_import
         WHERE coalesce(trim(employee_id), '') <> ''
         GROUP BY 1 HAVING count(*) > 1) d;


-- 3c. Name the duplicates, so you can fix the sheet afterwards.
SELECT regexp_replace(trim(employee_id), '\.0$', '') AS employee_id,
       string_agg(trim(employee_name), '  |  ')      AS people_sharing_it
  FROM team_import
 WHERE coalesce(trim(employee_id), '') <> ''
 GROUP BY 1
HAVING count(*) > 1;


-- 3d. Name the people with no employee ID. These are KEPT - they belong in
--     the directory - but they cannot have a login until HR issues an ID.
SELECT trim(employee_name) AS person, trim(sub_department) AS section
  FROM team_import
 WHERE coalesce(trim(employee_name), '') <> ''
   AND coalesce(trim(employee_id),   '') = '';


-- ===========================================================================
-- PART 4 - clean it and move it into team. Run this whole block at once.
-- ===========================================================================
-- Nothing here touches team_import. If the result is wrong you can run
-- PART 4 again without re-importing the CSV.
--
-- ---------------------------------------------------------------------------
-- THIS PART USED TO START WITH `DELETE FROM team;` AND THAT WAS A TRAP.
-- ---------------------------------------------------------------------------
--
-- Two separate things were wrong with it, and the first one cost a working
-- system an hour.
--
-- IT EMPTIED THE DIRECTORY BEFORE CHECKING THERE WAS ANYTHING TO PUT BACK.
-- PART 2 is a pgAdmin dialog rather than SQL, so pressing F5 on this whole
-- file runs PART 1 (which recreates team_import EMPTY), skips PART 2
-- silently because there is nothing there to run, and arrives here. The
-- DELETE then emptied the real directory and the INSERT put nothing back.
-- No error, no warning: thirty-seven people gone and a green "Query
-- returned successfully".
--
-- AND IT LOGGED EVERYBODY OUT, which is the half nobody would predict.
-- db/01-schema.sql:
--
--     account.employee_id  text PRIMARY KEY
--                          REFERENCES team(employee_id) ON DELETE CASCADE
--
-- The cascade is right - somebody who leaves the directory should not keep
-- a login - but it means EVERY row of account went with the directory, and
-- password hashes are the one thing in this database that no spreadsheet
-- can give back. Even a correct re-import, run to fix one extension, would
-- have done it.
--
-- So the rule has changed from REPLACE THE DIRECTORY to MATCH THE
-- DIRECTORY TO THE SHEET, which is what the import was always for:
--
--   a. refuse to run at all if PART 2 has not been done
--   b. remove people the sheet no longer names - they have left, and the
--      cascade taking their login with them is correct
--   c. remove rows with no employee ID, which cannot be matched by one and
--      cannot own a login either, so they are rebuilt from the sheet
--   d. insert or update everybody the sheet does name, BY employee_id
--
-- Somebody still in the sheet keeps their row, and therefore keeps their
-- password. Re-importing is now a thing you can do on a Tuesday afternoon.


-- 4a. REFUSE IF THE STAGING TABLE IS EMPTY.
--
-- Loud, because silence is what made this dangerous. When pgAdmin is given
-- several statements at once it runs them as one transaction, so this
-- error also rolls back anything above it in the same run.
DO $$
DECLARE loaded integer;
BEGIN
  SELECT count(*) INTO loaded
    FROM team_import
   WHERE coalesce(btrim(employee_name), '') <> '';

  IF loaded = 0 THEN
    RAISE EXCEPTION
      'PART 2 has not been run: team_import holds no people. Import '
      'data\TEAM.csv into team_import with the pgAdmin Import dialog '
      '(right-click team_import -> Import/Export Data), then run PART 4 '
      'again. Nothing has been changed.';
  END IF;

  RAISE NOTICE '% people in the staging table.', loaded;
END $$;


-- 4b. PEOPLE THE SHEET NO LONGER NAMES.
--
-- The EXISTS is belt and braces: 4a has already stopped an empty run, but
-- this clause means that even somebody who highlights these lines alone
-- and presses F5 cannot empty the directory with them.
DELETE FROM team
 WHERE employee_id IS NOT NULL
   AND employee_id NOT IN (
         SELECT nullif(regexp_replace(trim(employee_id), '\.0$', ''), '')
           FROM team_import
          WHERE coalesce(trim(employee_name), '') <> ''
            AND nullif(regexp_replace(trim(employee_id), '\.0$', ''), '')
                IS NOT NULL)
   AND EXISTS (SELECT 1 FROM team_import
                WHERE coalesce(btrim(employee_name), '') <> '');


-- 4c. ROWS WITH NO EMPLOYEE ID.
--
-- They cannot be matched to a sheet row - there is nothing to match ON -
-- so they are rebuilt below rather than updated. Safe to delete: account's
-- key IS employee_id, so a row without one has never had a login.
DELETE FROM team
 WHERE employee_id IS NULL
   AND EXISTS (SELECT 1 FROM team_import
                WHERE coalesce(btrim(employee_name), '') <> '');


-- 4d. EVERYBODY THE SHEET NAMES.
INSERT INTO team (
  employee_id, full_name, designation, module, department, sub_department,
  blood_group, computer_name, office, extension, mobile, email,
  is_head, heads_section, photo_file_id, note)
SELECT
  -- EVERY FIELD GETS trim(). Spreadsheet cells collect spaces nobody can
  -- see, and ' 20990002' never matches '20990002'.
  --
  -- regexp_replace strips a trailing '.0'. Sheets stores an employee ID as
  -- a number, and exporting it gives 20990002.0 about half the time.
  --
  -- nullif(..., '') turns an empty cell into NULL. Without it the column
  -- holds '' - and since employee_id is UNIQUE, a second empty one would be
  -- rejected as a duplicate of the first.
  nullif(regexp_replace(trim(employee_id), '\.0$', ''), ''),
  trim(employee_name),
  nullif(trim(designation),      ''),
  nullif(trim(module),           ''),
  nullif(trim(department),       ''),
  nullif(trim(sub_department),   ''),
  nullif(trim(blood_group),      ''),
  nullif(trim(computer_name),    ''),
  nullif(trim(office_location),  ''),
  nullif(trim(ext),              ''),
  nullif(trim(cell),             ''),
  nullif(trim(mail),             ''),

  -- 'Yes', 'yes', 'YES' and 'Y' all mean the same thing to a person and
  -- four different things to a computer. lower() settles it here, once,
  -- and the column is boolean from then on.
  lower(coalesce(trim(head), '')) IN ('yes', 'y', 'true', '1'),

  -- THE THIRD THING THE HEAD CELL CAN SAY, which the line above throws away.
  -- A cell holding a section name means "heads THAT section", not theirs -
  -- the interim arrangement - and reduced to the boolean above it comes out
  -- false, quietly un-heading somebody. db/20-team-head.sql is the whole
  -- argument; run it before this.
  --
  -- Anything that is not one of the yes-words is kept verbatim, 'ALL'
  -- included. Deciding here that 'ALL' means the department would put one
  -- more rule in one more place; api/team-directory.js already knows what
  -- the department section is called and applies it to this column and to
  -- sub_department with the same test.
  CASE WHEN lower(coalesce(trim(head), '')) IN ('yes', 'y', 'true', '1')
       THEN ''
       ELSE coalesce(trim(head), '') END,

  nullif(trim(photo), ''),
  nullif(trim(note),  '')

FROM (
  SELECT *,
         -- Numbers the rows that share an employee ID, so only the first of
         -- each set is taken. Without this the whole INSERT fails on the
         -- first duplicate and nothing at all is imported.
         row_number() OVER (
           PARTITION BY nullif(regexp_replace(trim(employee_id), '\.0$', ''), '')
           ORDER BY sl::int NULLS LAST
         ) AS dup_rank
    FROM team_import
   -- Rows with no name are dropped. A directory entry with no name is not a
   -- person, it is a leftover blank row from the bottom of the sheet.
   WHERE coalesce(trim(employee_name), '') <> ''
) ranked
-- Keep the first of each duplicated ID, and keep EVERY row that has no ID
-- at all (they are all dup_rank 1 within their own NULL partition, but the
-- condition is spelled out so the intent is readable).
WHERE dup_rank = 1
   OR nullif(regexp_replace(trim(employee_id), '\.0$', ''), '') IS NULL

/*
  AND SOMEBODY ALREADY IN THE DIRECTORY IS UPDATED, NOT REJECTED.

  This is what keeps the logins. employee_id is UNIQUE, so before this
  clause the only way to re-import was to empty the table first - which is
  exactly what cascaded account away. Now the row stays, the columns are
  brought up to date from the sheet, and account keeps pointing at a row
  that never went anywhere.

  updated_at IS SET BY HAND here because nothing else sets it. The column
  has DEFAULT now(), which fires on INSERT and never again - there is no
  trigger on this table and this file is not the place to add one. Left
  out, a person's row would claim to have last changed on the day they
  were first imported, which is worse than no answer.

  WHAT IS DELIBERATELY NOT IN THE SET LIST: created_at, which is when this
  system first heard of somebody and is not the sheet's to change, and id,
  which is the row's own identity and is GENERATED ALWAYS - see the long
  note in db/01-schema.sql about why those two are separate from
  employee_id in the first place.
*/
ON CONFLICT (employee_id) DO UPDATE SET
  full_name      = EXCLUDED.full_name,
  designation    = EXCLUDED.designation,
  module         = EXCLUDED.module,
  department     = EXCLUDED.department,
  sub_department = EXCLUDED.sub_department,
  blood_group    = EXCLUDED.blood_group,
  computer_name  = EXCLUDED.computer_name,
  office         = EXCLUDED.office,
  extension      = EXCLUDED.extension,
  mobile         = EXCLUDED.mobile,
  email          = EXCLUDED.email,
  is_head        = EXCLUDED.is_head,
  heads_section  = EXCLUDED.heads_section,
  photo_file_id  = EXCLUDED.photo_file_id,
  note           = EXCLUDED.note,
  updated_at     = now();


-- ===========================================================================
-- PART 5 - check it, then throw the staging table away.
-- ===========================================================================

-- 5a. How many people made it, and how many still need an employee ID.
SELECT count(*)                                        AS people,
       count(employee_id)                              AS with_id,
       count(*) - count(employee_id)                   AS without_id,
       count(*) FILTER (WHERE is_head)                 AS heads,
       count(*) FILTER (WHERE heads_section <> '')     AS covering
  FROM team;

-- `covering` is people whose Head cell names a section that is not their
-- own - interim heads. Normally 0 or 1. See db/20-team-head.sql.

-- 5b. Eyeball the result. Does it look like your team?
SELECT employee_id, full_name, designation, sub_department, extension, is_head
  FROM team
 ORDER BY sub_department NULLS LAST, full_name;

-- 5c. Anybody whose section is blank - worth fixing in the sheet.
SELECT employee_id, full_name
  FROM team WHERE sub_department IS NULL;

-- 5d. ONLY when 5a and 5b look right:
-- DROP TABLE team_import;
--
-- Left commented on purpose. Keep staging until you are satisfied; it is
-- the only copy of exactly what the sheet said on import day, and it costs
-- nothing to keep for a week.
-- ===========================================================================
