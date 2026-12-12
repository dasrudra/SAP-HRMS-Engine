-- ---------------------------------------------------------------------------
-- 29. TWO LEVELS OF ANNUAL LEAVE ACCESS
-- ---------------------------------------------------------------------------
-- There was one tick: you could open the Annual Leave screen, or you could
-- not. Everybody who could open it could also upload HR's attendance file,
-- record a row by hand, and read the whole ledger with its attachments.
--
-- That is too much for most of the people who need the screen. The usual
-- request is "let them see where the team stands" - the summary, the
-- everybody table, one person's figures. Uploading a file that rewrites a
-- year, and reading every row of leave and sickness for all thirty-six
-- people, belong to the two who keep the record.
--
-- So: leave_access still means "may open the screen". leave_manage is new
-- and means "may upload, record, and read the ledger". Nobody has it by
-- default, INCLUDING the people who already hold leave_access - which is
-- the point. They keep exactly the screen they have minus the three things
-- they were never meant to have, and nothing has to be taken away and
-- given back.
--
-- The one exception is the master, below, so that the system is not left
-- with nobody able to upload the moment this runs.
-- ---------------------------------------------------------------------------

ALTER TABLE account
  ADD COLUMN IF NOT EXISTS leave_manage boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- SO THAT SOMEBODY CAN STILL UPLOAD AFTER THIS RUNS.
--
-- By role and not by employee ID: there is one master, this file is in a
-- public repository, and nobody's ID belongs in it. Anyone else who needs
-- it - the second person who keeps the record - is given it from the
-- Accounts screen, which is one choice and one press.
-- ---------------------------------------------------------------------------
UPDATE account
   SET leave_manage = true, leave_access = true
 WHERE role = 'MASTER';

CREATE INDEX IF NOT EXISTS account_leave_manage_idx
    ON account (employee_id) WHERE leave_manage;

GRANT SELECT, UPDATE ON account TO tvl_api;
