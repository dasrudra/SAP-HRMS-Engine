-- ===========================================================================
-- 37-work-others.sql - people from other departments, on an assignment
-- ===========================================================================
--
--   pgAdmin -> Query Tool -> Open File -> this file -> F5
--   signed in as postgres, on tvl_eas. Safe to run again.
--
-- A cross-functional assignment has people on it who are not in the EAS team.
-- Only their names are kept, as they were typed.

ALTER TABLE work_item ADD COLUMN IF NOT EXISTS others text NOT NULL DEFAULT '';
GRANT SELECT, INSERT, UPDATE, DELETE ON work_item TO tvl_api;


-- CHECK IT LANDED. One row: 1.
SELECT count(*) AS others_is_there
  FROM information_schema.columns
 WHERE table_name = 'work_item' AND column_name = 'others';
