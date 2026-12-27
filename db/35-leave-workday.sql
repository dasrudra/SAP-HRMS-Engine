-- ===========================================================================
-- 35-leave-workday.sql - the workdays that earn next year's leave
-- ===========================================================================
--
--   pgAdmin -> Query Tool -> Open File -> this file -> F5
--   signed in as postgres, on tvl_eas. Safe to run again.
--
-- HR's attendance file carries each person's workdays (its Present column).
-- A year's workdays divided by 18 is the EARNED LEAVE OF THE YEAR AFTER; the
-- sum itself is in api/leave.js. One row here is one person's figure from one
-- file. A later file that covers the same days stands in front of an earlier
-- one, which is kept, so undoing the later one brings the earlier one back.

CREATE TABLE IF NOT EXISTS leave_workday (
  id           bigserial PRIMARY KEY,
  employee_id  text NOT NULL REFERENCES team (employee_id) ON DELETE CASCADE,
  date_from    date NOT NULL,
  date_to      date NOT NULL,
  days         numeric(6,2) NOT NULL CHECK (days >= 0),
  batch_id     bigint,          -- the same number as the leave it came with
  recorded_by  text NOT NULL,
  recorded_at  timestamptz NOT NULL DEFAULT now(),
  undone_at    timestamptz,
  undone_by    text,
  CHECK (date_to >= date_from)
);

CREATE INDEX IF NOT EXISTS leave_workday_batch_idx ON leave_workday (batch_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON leave_workday TO tvl_api;
GRANT USAGE, SELECT ON SEQUENCE leave_workday_id_seq TO tvl_api;


-- CHECK IT LANDED. One row, reading 0 the first time.
SELECT count(*) AS workday_rows FROM leave_workday;
