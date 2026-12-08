-- ===========================================================================
-- 26-knowledge-file.sql - attachments on a Knowledge Share
-- ===========================================================================
--
-- HOW TO RUN: all of it, in one go. Press F5.
-- IN pgAdmin, SIGNED IN AS postgres.
--
-- Running it twice is safe.
--
-- ---------------------------------------------------------------------------
-- WHAT WAS MISSING
-- ---------------------------------------------------------------------------
--
-- The original's Share what you know dialog has an ATTACHMENTS row -
-- "up to 10 files, 20 MB each" - and the port's does not. The field is in
-- portal.html with `hidden` on it and the note above it says why: on Apps
-- Script a file went to Drive in four-megabyte pieces through
-- addKnowledgeChunk, there is no Drive client in this port, and
-- knowledge.files is a jsonb column that createKnowledge never writes to.
--
-- That note ends "the day there is somewhere to put a file, deleting the
-- `hidden` below is the whole change". This is that somewhere.
--
-- ---------------------------------------------------------------------------
-- WHY NOT DRIVE
-- ---------------------------------------------------------------------------
--
-- Because the team photographs are the only thing in this system that
-- stayed in Drive, and api/team-directory.js explains why: they were
-- already there, they are public-ish, and nothing writes them. An
-- attachment is the opposite on all three counts - it arrives from a
-- browser, it is internal, and it is written every time somebody shares
-- something. Putting it in Drive would mean an OAuth client, a service
-- account, a refresh token in .env and a second place for the data to
-- live and be backed up from.
--
-- The messenger already answered this question. db/21-chat-image.sql holds
-- screenshots as bytea in PostgreSQL and serves them through one route,
-- and it has been working since it was built. This is the same shape with
-- the limits the Knowledge Share dialog advertises.
--
-- ---------------------------------------------------------------------------
-- THE DATABASE DOES THE ASSEMBLY, NOT THE SERVER
-- ---------------------------------------------------------------------------
--
-- The browser sends a file in four-megabyte pieces, because that is what
-- knUpload in portal.html already does and the client side of this was
-- written whole. Something has to join them back together.
--
-- The obvious way is a Map in server.js keyed by upload id, holding the
-- pieces until the last one arrives. It works, and it means a twenty
-- megabyte file sits in the Node process, a browser closed mid-upload
-- leaks it until something sweeps, and a restart loses an upload that was
-- nearly done.
--
-- So the row is created by the FIRST chunk and every later chunk is
--
--     UPDATE knowledge_file SET bytes = bytes || $1 WHERE file_id = $2
--
-- PostgreSQL appends, in a transaction, on disk. The server holds one
-- chunk at a time, a stalled upload is a visible incomplete row rather
-- than invisible memory, and a restart loses nothing that arrived.
--
-- `complete` is what says the pieces are all in. Nothing lists or serves a
-- row without it, so a half-uploaded file is never offered to anybody.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS knowledge_file (
  file_id     text PRIMARY KEY,

  -- ON DELETE CASCADE: removing a share removes what was attached to it.
  -- The same reasoning as chat_image on msg_line - an attachment with no
  -- share is bytes nobody can reach and nobody knows to delete.
  share_id    text NOT NULL
                REFERENCES knowledge(share_id) ON DELETE CASCADE,

  name        text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 260),

  -- ANY TYPE, unlike chat_image's CHECK (mime LIKE 'image/%'). A screenshot
  -- is a screenshot; a Knowledge Share carries whatever the thing being
  -- explained needs - the one in the original right now is a .docx.
  mime        text NOT NULL DEFAULT 'application/octet-stream',

  bytes       bytea NOT NULL,

  -- What the browser said the whole file would be, before any of it
  -- arrived. `complete` is set when what is stored matches it, which is
  -- also the check that the pieces all turned up and none arrived twice.
  declared    integer NOT NULL
                CHECK (declared > 0 AND declared <= 20 * 1024 * 1024),
  complete    boolean NOT NULL DEFAULT false,

  uploaded_by text NOT NULL DEFAULT '',
  at          timestamptz NOT NULL DEFAULT now()
);

-- Every read is "the files on this share". Without it, listing one share's
-- attachments is a sequential scan over the bytes of every attachment in
-- the system.
CREATE INDEX IF NOT EXISTS knowledge_file_share
  ON knowledge_file (share_id);

-- And the sweep for abandoned uploads reads only the unfinished ones,
-- which is almost never any of them.
CREATE INDEX IF NOT EXISTS knowledge_file_incomplete
  ON knowledge_file (at)
  WHERE NOT complete;

GRANT SELECT, INSERT, UPDATE, DELETE ON knowledge_file TO tvl_api;

COMMENT ON TABLE knowledge_file IS
  'Attachments on a Knowledge Share, held as bytea the way chat_image '
  'holds screenshots. Written in four-megabyte pieces by appending to '
  'bytes, so the server never holds a whole file; complete says the '
  'pieces are all in and nothing is listed or served without it.';

COMMENT ON COLUMN knowledge_file.declared IS
  'The size the browser said the file would be. complete is set when '
  'octet_length(bytes) reaches it.';


-- CHECK IT LANDED. On a first run this is one row reading 0 and 0, which
-- is right - there is nothing in it until somebody attaches something.
SELECT count(*) AS files,
       COALESCE(sum(octet_length(bytes)), 0) AS bytes_held
  FROM knowledge_file;
