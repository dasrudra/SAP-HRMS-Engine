-- ===========================================================================
-- 30-knowledge-preview.sql - a presentation you can actually look at
-- ===========================================================================
--
-- WHAT WAS LOST IN THE MOVE OFF DRIVE.
--
-- The Apps Script version kept attachments in Google Drive and framed
-- drive.google.com/file/d/<id>/preview. Drive renders the file on its own
-- servers and hands back a page-by-page viewer, so a .pptx opened in the
-- portal and you read it there.
--
-- This version keeps the bytes here, which is the whole point of the move -
-- no internet, no Google account, nothing leaves the building. But nothing
-- here renders a presentation, and no browser does either: Chrome draws
-- PDFs, images, video and text, and for .pptx, .docx and .xlsx there is
-- simply no viewer to point at.
--
-- So the file is converted once, to PDF, and the PDF is what the frame
-- gets. Chrome's own PDF viewer then gives back exactly what Drive gave -
-- pages, a page number, zoom - from a file that never left this machine.
--
-- CONVERTED ONCE, ON THE FIRST LOOK, AND NOT AT UPLOAD.
--
-- Most shares are never opened by most people, and converting at upload
-- would make every upload wait on it. Lazily also means the attachments
-- already stored get previews with no backfill: the first person to open
-- one pays the second, and nobody after that does.
--
-- WHY A STATE AND NOT JUST "ARE THE BYTES THERE".
--
-- Some files cannot be converted - a corrupt .pptx, a format LibreOffice
-- does not know, a .zip somebody renamed. Without somewhere to record
-- that, every single viewer would start a fresh conversion of a file that
-- has already failed, and wait for it. The state is the difference between
-- "not tried yet" and "tried, and it cannot be done".
-- ===========================================================================

ALTER TABLE knowledge_file
  ADD COLUMN IF NOT EXISTS preview_bytes bytea,

  -- NULL      - not tried yet
  -- 'ready'   - preview_bytes holds a PDF of this file
  -- 'cannot'  - tried and failed; do not try again, show the card instead
  -- 'off'     - no converter installed on the server when this was asked
  --
  -- 'off' is separate from 'cannot' on purpose. 'cannot' is about the
  -- file and is final; 'off' is about the machine and stops being true
  -- the moment LibreOffice is installed, so it must not be remembered as
  -- a permanent verdict on a file that would convert perfectly well.
  ADD COLUMN IF NOT EXISTS preview_state text,

  ADD COLUMN IF NOT EXISTS preview_at timestamptz,

  -- Why it could not be done, for the log and for deploy-check. Short:
  -- this is a note, not a stack trace, and the stack is in eas.log.
  ADD COLUMN IF NOT EXISTS preview_note text;

ALTER TABLE knowledge_file
  DROP CONSTRAINT IF EXISTS knowledge_file_preview_state_check;

ALTER TABLE knowledge_file
  ADD CONSTRAINT knowledge_file_preview_state_check
  CHECK (preview_state IS NULL
         OR preview_state IN ('ready', 'cannot', 'off'));

-- A preview that says 'ready' and holds nothing would be framed as an
-- empty PDF, which draws as a grey nothing and reads as a broken page.
ALTER TABLE knowledge_file
  DROP CONSTRAINT IF EXISTS knowledge_file_preview_ready_check;

ALTER TABLE knowledge_file
  ADD CONSTRAINT knowledge_file_preview_ready_check
  CHECK (preview_state <> 'ready'
         OR (preview_bytes IS NOT NULL AND octet_length(preview_bytes) > 0));

-- The sweep that retries 'off' rows once a converter appears reads only
-- those, which is normally none of them.
CREATE INDEX IF NOT EXISTS knowledge_file_preview_off
  ON knowledge_file (preview_at)
  WHERE preview_state = 'off';

COMMENT ON COLUMN knowledge_file.preview_bytes IS
  'A PDF of this attachment, made once by LibreOffice so the portal can '
  'frame a .pptx, .docx or .xlsx the way Drive used to. NULL until the '
  'first person opens it.';

COMMENT ON COLUMN knowledge_file.preview_state IS
  'NULL not tried, ready, cannot (final, about the file), off (no '
  'converter installed - retried once one is).';
