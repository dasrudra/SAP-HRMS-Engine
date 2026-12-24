-- ===========================================================================
-- 33-learn-file.sql - the library's documents, held here and not in Drive
-- ===========================================================================
--
-- RUN THIS IN pgAdmin, signed in as postgres, on the database tvl_eas:
--
--     Query Tool -> Open File -> 33-learn-file.sql -> F5
--
-- It may be run again. It creates what is not there and changes nothing that
-- is.
--
-- A FILE GOES UNDER THE ID OF ITS DOCUMENT. learn.file_id was the Drive id
-- of the file, and still is for one that has not been moved here: such a
-- document has no row in this table, and the page shows it from Drive.
--
-- NO FOREIGN KEY TO learn, and that is deliberate. A file arrives before its
-- document is written, and an import empties learn and fills it again inside
-- one transaction, which a cascade would take every file with. `used` says
-- that a document has it. What is not used a day later was never finished.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS learn_file (
  file_id       text PRIMARY KEY,
  name          text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 260),

  -- What the browser said it would be. `complete` is set when that is what
  -- arrived, and nothing is shown without it.
  size          bigint NOT NULL CHECK (size > 0),
  complete      boolean NOT NULL DEFAULT false,
  used          boolean NOT NULL DEFAULT false,

  uploaded_by   text NOT NULL DEFAULT '',
  at            timestamptz NOT NULL DEFAULT now(),

  -- The PDF a Word, Excel or PowerPoint file is shown as. The same three
  -- answers as knowledge_file: see 30-knowledge-preview.sql.
  preview_bytes bytea,
  preview_state text CHECK (preview_state IN ('ready', 'cannot', 'off')),
  preview_note  text,

  CHECK (preview_state IS DISTINCT FROM 'ready' OR preview_bytes IS NOT NULL)
);

-- IN PIECES, AS THEY ARRIVE. Appending to one value writes all of it again
-- for every piece, and it could only be read by holding all of it.
CREATE TABLE IF NOT EXISTS learn_file_part (
  file_id  text NOT NULL REFERENCES learn_file(file_id) ON DELETE CASCADE,
  n        integer NOT NULL CHECK (n >= 0),
  bytes    bytea NOT NULL,
  PRIMARY KEY (file_id, n)
);

-- A PDF, a .docx and a picture are compressed already.
ALTER TABLE learn_file      ALTER COLUMN preview_bytes SET STORAGE EXTERNAL;
ALTER TABLE learn_file_part ALTER COLUMN bytes         SET STORAGE EXTERNAL;

GRANT SELECT, INSERT, UPDATE, DELETE ON learn_file, learn_file_part TO tvl_api;

COMMENT ON TABLE learn_file IS
  'The file of a Learnings document, under the id of the document. A '
  'document with no row here is still in Google Drive.';


-- CHECK IT LANDED. One row, reading 0 the first time.
SELECT count(*) AS documents_held_here FROM learn_file WHERE used;
