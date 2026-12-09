-- ===========================================================================
--  28-leave-undo.sql - take a wrong record back without losing the record
-- ===========================================================================
--
--  Delete already existed and is the wrong tool for the ordinary mistake.
--  Somebody records seven days of casual leave against the wrong person,
--  or types 7 where they meant 1. The balance is now wrong, and the person
--  it happened to may well have seen it on their Leave status card.
--
--  Deleting the row fixes the balance and destroys the evidence: nothing
--  anywhere would say that a figure ever moved, and the person who saw the
--  wrong number has no way to find out what happened to it. On a record
--  two people keep for thirty-six, that is worse than the mistake.
--
--  So a row can be UNDONE instead. It stops counting towards every
--  balance, every bar and every month in the chart - and it stays in the
--  Leave transactions table, struck through, saying who undid it and
--  when.
--
--  ---------------------------------------------------------------------
--  TWO COLUMNS, NOT A STATUS
--  ---------------------------------------------------------------------
--
--  leave_tx.status already exists and already has three values. A fourth
--  called "Undone" would have been less work here and wrong everywhere
--  else: status is what HR decided about the leave - Approved, Pending,
--  Rejected - and being undone is what the RECORD did, not what the leave
--  did. A row can be Approved and undone, and both facts matter: the
--  first says what was agreed, the second says this entry of it was a
--  mistake.
--
--  Keeping them apart also means undo is reversible. Overwrite a status
--  and the old one is gone; null these two and the row counts again
--  exactly as it did.
--
--  ---------------------------------------------------------------------
--  WHO
--  ---------------------------------------------------------------------
--
--  undone_by is an employee id rather than a name, for the same reason
--  recorded_by is: a name is a copy of something that can change, and the
--  id is the thing the directory is keyed on.
-- ===========================================================================

ALTER TABLE leave_tx
  ADD COLUMN IF NOT EXISTS undone_at timestamptz,
  ADD COLUMN IF NOT EXISTS undone_by text;

COMMENT ON COLUMN leave_tx.undone_at IS
  'When this entry was taken back. NULL means it counts. An undone row '
  'stays in the ledger and in no balance.';

COMMENT ON COLUMN leave_tx.undone_by IS
  'The employee id of whoever undid it - an id and not a name, because a '
  'name is a copy of something that changes.';

-- The ledger reads every row; everything that COUNTS reads only these.
CREATE INDEX IF NOT EXISTS leave_tx_counting_idx
  ON leave_tx (employee_id, date_from) WHERE undone_at IS NULL;
