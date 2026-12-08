-- ===========================================================================
-- 25-leave.sql - the annual leave record
-- ===========================================================================
--
-- HOW TO RUN: all of it, in one go. Press F5.
-- IN pgAdmin, SIGNED IN AS postgres.
--
-- Running it twice is safe: every statement is IF NOT EXISTS or an
-- idempotent UPDATE.
--
-- ---------------------------------------------------------------------------
-- WHERE THIS CAME FROM
-- ---------------------------------------------------------------------------
--
-- TVL-EAS_Annual_Leave_Dashboard.xlsx: five sheets, 229 formulas on the
-- dashboard alone, and one SUMIFS repeated 108 times across Annual Summary
-- to answer "how many approved days of this type did this person take this
-- year". That workbook is what this table replaces.
--
-- The workbook's own rules are kept: one row per leave request, only
-- Approved counts, half days are legal, and a balance may go negative.
--
-- These rules are NOT the workbook's, and were given afterwards:
--
--   * No pro-rata on casual or sick leave. Whoever joins gets the whole
--     year's allowance from their first day.
--   * Earned leave only after a year of service, so a 2027 joiner has none
--     in 2027. The workbook hard-codes 16 for all 36 people with no
--     formula behind it.
--   * No carry-over. The workbook had none either, and none is wanted.
--     There is no opening balance and no 2026 history: the record starts
--     at January 2027.
--   * Four more types that the workbook does not have at all - late
--     arrival, early leave, half-day leave and leave without pay.
--
-- ---------------------------------------------------------------------------
-- ONE ROW PER REQUEST, NOT ONE ROW PER DAY
-- ---------------------------------------------------------------------------
--
-- Seven casual days over Eid is one row with date_from and date_to, not
-- seven rows. The alternative was tried on paper and is worse in every
-- direction: 36 people x 7 days is 252 rows for one festival, a correction
-- means finding all seven, and the screen has to re-assemble the range to
-- show anything a person would recognise.
--
-- date_to is NULL for a single day, which is the common case. Reading it
-- as "date_to, or date_from when it is null" is one COALESCE, and it keeps
-- the table honest: a one-day leave genuinely has no end date.
--
-- ---------------------------------------------------------------------------
-- WHY qty IS NOT CALLED days
-- ---------------------------------------------------------------------------
--
-- It is not always days. The unit depends on leave_type:
--
--     EL, CL, SL, LWP   days          3    = three days
--     HD                half-days     6    = six half-days = 3 days
--     LA, EE            occurrences   3    = late three times
--
-- A column called days holding "3" that means "three times late" is the
-- kind of thing that reads fine for a year and then gets summed into a
-- total of days. The name says what it is: a quantity, in whatever unit
-- that type counts in. api/leave.js is the single place that knows which.
--
-- ---------------------------------------------------------------------------
-- THE ENTITLEMENTS ARE NOT IN HERE
-- ---------------------------------------------------------------------------
--
-- 16 earned, 10 casual, 14 sick live in api/leave.js as named constants,
-- not as a table. A leave_entitlement(year, type, days) table was the first
-- draft and it buys nothing today: there is one set of figures, they apply
-- to everybody, and every balance query would have to join to it. When a
-- second set is genuinely needed - a different grade, a changed policy for
-- 2029 - the table is the right answer and this comment is the note saying
-- so. Until then the figures are three lines in one file.
--
-- ---------------------------------------------------------------------------
-- FIRST: TWO COLUMNS THE DIRECTORY HAS NEVER HAD
-- ---------------------------------------------------------------------------
--
-- The workbook's Employees sheet has eleven columns. Nine of them are
-- already on team - id, name, module, sub-department, designation, office,
-- email, mobile, photo. The other two are Joining Date and Active?, and
-- the reason they were never ported is that NO FORMULA IN THE WORKBOOK
-- USES EITHER OF THEM. They sit there being typed in and read by people.
--
-- Both are load-bearing now:
--
--   joining_date  decides earned leave entirely. "Earned leave is
--                 calculated after 1 year of joining" cannot be answered
--                 without it, and a row without one produces zero earned
--                 days - which on screen is indistinguishable from
--                 somebody who correctly has none. leave.js reports that
--                 case separately so the screen can say "joining date
--                 missing" instead of printing a confident 0 of 16.
--
--   is_active     decides who a bulk entry reaches. Seven casual days for
--                 the whole team must not land on somebody who has left,
--                 and their history must stay where it is rather than be
--                 deleted with them.
--
-- NULLABLE joining_date, deliberately. The alternative is a NOT NULL with
-- a made-up default, and a made-up joining date silently grants or denies
-- sixteen days of leave. Missing and visible beats present and wrong.
--
-- NOT NULL DEFAULT true for is_active, because every one of the 36 rows
-- already in the directory is current staff. A leaver is marked, not
-- assumed.
ALTER TABLE team
  ADD COLUMN IF NOT EXISTS joining_date date;

ALTER TABLE team
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN team.joining_date IS
  'From the Employees sheet of TVL-EAS_Annual_Leave_Dashboard.xlsx. Earned '
  'leave depends on it: a year of service is needed before any is given. '
  'NULL means HR has not supplied one, which the leave screen reports as '
  'missing rather than calculating around.';

COMMENT ON COLUMN team.is_active IS
  'False for somebody who has left. Their leave history stays; a bulk '
  'entry skips them. From the Active? column of the Employees sheet.';


-- ---------------------------------------------------------------------------
-- TABLE: leave_tx
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS leave_tx (
  id            bigserial PRIMARY KEY,

  -- REFERENCES team, like account does, and for the same reason: leave
  -- cannot be recorded against an employee id that is not in the
  -- directory, and PostgreSQL refuses rather than warns. A typo in an id
  -- is the single most likely mistake when entering 36 rows at once.
  employee_id   text NOT NULL
                  REFERENCES team(employee_id) ON DELETE CASCADE,

  date_from     date NOT NULL,
  date_to       date,

  -- The seven types, spelled exactly once. 'EarlyLeave' and 'early_leave'
  -- are the near misses a CHECK exists to stop, and a type that is not on
  -- this list has no rule in api/leave.js to calculate it with.
  leave_type    text NOT NULL
                  CHECK (leave_type IN ('EL', 'CL', 'SL', 'HD',
                                        'LA', 'EE', 'LWP')),

  -- numeric, not integer: half days are legal and always were. The
  -- workbook's Days column validates as "decimal greater than 0", which
  -- is where the 0.5 comes from.
  qty           numeric(5,1) NOT NULL CHECK (qty > 0),

  status        text NOT NULL DEFAULT 'Approved'
                  CHECK (status IN ('Approved', 'Pending', 'Rejected')),

  remarks       text NOT NULL DEFAULT '',

  -- WHAT MAKES A BULK ENTRY UNDOABLE. Recording Eid for the whole team
  -- writes one row per person carrying the same batch_id, so the screen
  -- can show them as one line and delete them as one action. 36 rows must
  -- never take 36 clicks to undo, and a half-deleted festival is worse
  -- than either state.
  --
  -- NULL for a row entered on its own. Not 0: 0 is a batch number, and a
  -- "batch" of one row that cannot be told from a single entry is exactly
  -- the ambiguity this column exists to avoid.
  batch_id      bigint,

  -- Who typed it. The workbook could not answer this; two people now
  -- record leave for 36, and "when did this appear and who put it there"
  -- is the first question asked about a figure somebody disputes.
  recorded_by   text NOT NULL,
  recorded_at   timestamptz NOT NULL DEFAULT now(),

  -- A range that ends before it starts is not a correction waiting to
  -- happen, it is a row that breaks every date filter it meets.
  CONSTRAINT leave_tx_span CHECK (date_to IS NULL OR date_to >= date_from)
);

-- Every balance on the screen is "this person, this year", so this is the
-- index that serves the whole feature.
CREATE INDEX IF NOT EXISTS leave_tx_person_idx
  ON leave_tx (employee_id, date_from);

-- And the summary graph asks the same question for everybody at once.
CREATE INDEX IF NOT EXISTS leave_tx_date_idx
  ON leave_tx (date_from);

-- Partial, because almost every row is entered on its own and carries no
-- batch at all. The index exists for "delete this batch" and for drawing
-- the ledger's grouped lines.
CREATE INDEX IF NOT EXISTS leave_tx_batch_idx
  ON leave_tx (batch_id)
  WHERE batch_id IS NOT NULL;

-- WHERE A BATCH NUMBER COMES FROM.
--
-- The obvious line is SELECT MAX(batch_id) + 1, and it is wrong for the
-- same reason it is always wrong: two people recording a festival in the
-- same second both read the same maximum, both add one, and the two
-- festivals become one batch that deletes together. There are only two
-- people using this screen, which makes it unlikely rather than
-- impossible, and a sequence costs one line.
CREATE SEQUENCE IF NOT EXISTS leave_batch_seq AS bigint;

COMMENT ON SEQUENCE leave_batch_seq IS
  'Batch numbers for All employees entries. Only ever read with nextval, '
  'so two simultaneous bulk entries cannot be given the same number and '
  'be deleted together.';

COMMENT ON TABLE leave_tx IS
  'One row per leave request, replacing the Leave Transactions sheet of '
  'TVL-EAS_Annual_Leave_Dashboard.xlsx. Only status Approved affects a '
  'balance; see api/leave.js for the arithmetic, including the half-day '
  'rule that spends casual leave first and earned leave after.';

COMMENT ON COLUMN leave_tx.qty IS
  'Quantity in the unit that leave_type counts in: days for EL/CL/SL/LWP, '
  'half-days for HD, occurrences for LA/EE.';

COMMENT ON COLUMN leave_tx.batch_id IS
  'Groups the rows written by one All employees entry so the screen can '
  'show and delete them together. NULL for a row entered on its own.';


-- ---------------------------------------------------------------------------
-- WHO MAY OPEN THE SCREEN
-- ---------------------------------------------------------------------------
--
-- NOT A ROLE. The first draft added a fourth role above MASTER and it was
-- wrong twice over: leave is not more privileged than account creation,
-- and an ADMIN who should see leave would have had to be promoted past
-- every other guard in the system to get it.
--
-- So it is a flag of its own, orthogonal to role. An ADMIN without it does
-- not see the tab; a USER with it does. Two people have it today. It is
-- granted from the Accounts screen, beside the role dropdown that is
-- already there, because that is where somebody looking to give access
-- will go.
--
-- NOT IN THE TOKEN, deliberately. requireLeave reads this column on every
-- request instead of trusting a claim signed up to eight hours ago, so
-- that unticking the box takes effect on the next page load rather than
-- at the next sign-in. Leave carries names, dates and sickness; revoking
-- a sight of it should not wait.
ALTER TABLE account
  ADD COLUMN IF NOT EXISTS leave_access boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN account.leave_access IS
  'True for the few accounts that may open the Annual Leave screen and '
  'record leave for anybody. Everyone else sees only their own figures, '
  'through the Leave status card on the portal home. Checked per request '
  'by requireLeave in server.js, never carried in the token.';


-- ---------------------------------------------------------------------------
-- AND THE TWO ACCOUNTS THAT HAVE IT
-- ---------------------------------------------------------------------------
--
-- Written as an UPDATE against a list rather than two statements, so
-- adding a third person later is one edit in one place.
--
-- It is safe to run again: an account already holding the flag is set to
-- the value it already has, and an id with no account row matches nothing
-- instead of failing. Nobody is ever un-granted here - taking access away
-- is done on the Accounts screen, and a migration that quietly reset it on
-- every F5 would undo that.
UPDATE account
   SET leave_access = true
 WHERE employee_id IN ('20536723', '20217473')
   AND leave_access = false;
