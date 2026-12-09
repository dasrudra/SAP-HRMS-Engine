-- ===========================================================================
--  27-leave-file.sql - one optional attachment per leave record
-- ===========================================================================
--
--  A leave record often has a piece of paper behind it: a medical
--  certificate, a signed application, a festival circular. In the workbook
--  that paper lived in somebody's mailbox and the row said nothing about
--  it, so six months later the row could not be defended.
--
--  ---------------------------------------------------------------------
--  WHY THE BYTES ARE HERE AND NOT BESIDE THE FILE SYSTEM
--  ---------------------------------------------------------------------
--
--  Same reasoning as knowledge_file in 26-knowledge-file.sql. A folder of
--  attachments is a second thing to back up, a second thing to move when
--  the machine is replaced, and a second thing to get the permissions
--  wrong on. backup.js already copies this database; putting the bytes in
--  it means an attachment cannot be separated from the row it belongs to.
--
--  ---------------------------------------------------------------------
--  WHY leave_tx POINTS AT THE FILE, AND NOT THE OTHER WAY ROUND
--  ---------------------------------------------------------------------
--
--  "All employees" writes one row per person - 36 of them for a festival.
--  A file hanging off each row would store the same circular 36 times. So
--  the file is stored ONCE and every row in the batch points at it.
--
--  ON DELETE SET NULL, not CASCADE: deleting the attachment must never
--  take leave records with it. The reverse - deleting the last row that
--  pointed at a file - is swept up in leave-store.js remove(), because a
--  foreign key cannot express "delete the parent when the last child
--  goes".
--
--  ---------------------------------------------------------------------
--  THE SIZE LIMIT IS IN THE DATABASE AS WELL AS THE SERVER
--  ---------------------------------------------------------------------
--
--  5 MB. A phone photograph of a certificate is one to three. The server
--  checks it first so the person gets a sentence instead of a constraint
--  name, and the CHECK is here so that a route added later, or a hand
--  written INSERT, cannot put a 400 MB video in the backup.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS leave_file (
  file_id      bigserial PRIMARY KEY,
  name         text        NOT NULL,
  mime         text        NOT NULL,
  bytes        bytea       NOT NULL,
  -- The declared length, kept beside the bytes so a list of attachments
  -- can show a size without reading every blob out of the table.
  size         integer     NOT NULL
                           CHECK (size > 0 AND size <= 5242880),
  uploaded_by  text,
  at           timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE leave_file IS
  'Optional attachment for a leave record. One row per file, however many '
  'leave_tx rows point at it - a festival recorded for 36 people stores '
  'its circular once.';

ALTER TABLE leave_tx
  ADD COLUMN IF NOT EXISTS file_id bigint
    REFERENCES leave_file(file_id) ON DELETE SET NULL;

COMMENT ON COLUMN leave_tx.file_id IS
  'The attachment, or NULL. SET NULL on delete: removing a file must not '
  'remove leave records.';

CREATE INDEX IF NOT EXISTS leave_tx_file_idx
  ON leave_tx (file_id) WHERE file_id IS NOT NULL;

-- The API user reads and writes these the same way it does leave_tx.
GRANT SELECT, INSERT, UPDATE, DELETE ON leave_file TO tvl_api;
GRANT USAGE, SELECT ON SEQUENCE leave_file_file_id_seq TO tvl_api;
