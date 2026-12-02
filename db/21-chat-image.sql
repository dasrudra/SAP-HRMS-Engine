-- ===========================================================================
-- 21-chat-image.sql - where a screenshot sent in the messenger lives.
-- ===========================================================================
--
-- Run it once, in pgAdmin: Query Tool -> Open File -> this file -> F5.
-- Safe to run again; it creates nothing twice and deletes nothing.
--
-- ---------------------------------------------------------------------------
-- WHY THE BYTES ARE IN THE DATABASE AND NOT IN A FOLDER
-- ---------------------------------------------------------------------------
--
-- The original put them in a private Drive folder and handed them back as a
-- data URI, never as a link, because the folder is private and is staying
-- that way [getChatImage, Messenger.gs:565]. That decision was right and it
-- is kept. What changes is where the bytes sit.
--
-- Drive worked because an Apps Script can reach a private folder belonging
-- to the person who deployed it. Once this system serves the portal, that
-- script is not in the path any more, and a chat image left in Drive would
-- need this server to hold a Google credential and keep it working forever -
-- a sixth dependency, an OAuth client to rotate, and a screenshot that stops
-- loading the day somebody's token lapses.
--
-- In the database they are backed up by the same dump that backs up the
-- messages they belong to, restored by the same restore, and deleted by the
-- same delete. A screenshot that outlived the conversation it was attached
-- to would be a small privacy leak with no way to find it.
--
-- THE SIZE IS NOT A WORRY HERE. Three images a line, three megabytes each,
-- and in fourteen months of the old system nobody attached a single one -
-- the MESSAGES tab has an empty Files column on all 41 lines and the Drive
-- folder is empty. This is a feature being finished, not a store being
-- filled. If it ever does grow, bytea moves to large objects or to disk
-- without the page or the endpoint changing, because neither of them knows
-- where the bytes are.
--
-- ---------------------------------------------------------------------------

-- NO \echo IN HERE. It is a psql command, not SQL, and these files are run
-- through pgAdmin's Query Tool - which sends the whole script to the server
-- as one batch and gets "syntax error at or near \" on the first one, before
-- a single statement has run. None of the other files in db/ use it either.

CREATE TABLE IF NOT EXISTS chat_image (
  file_id     text PRIMARY KEY,
  -- ON DELETE CASCADE, so removing a conversation removes its screenshots.
  -- msg_line is itself cascaded from msg_thread, so deleting a thread takes
  -- the lines and now the pictures with it, in one statement, with no
  -- orphan left holding somebody's screen.
  message_id  text NOT NULL
                REFERENCES msg_line(message_id) ON DELETE CASCADE,
  name        text NOT NULL DEFAULT 'Screenshot',
  -- Images only, and refused here as well as in the code. The check in
  -- saveChatImages is the one that runs; this is the one that is still
  -- true after somebody writes an INSERT by hand.
  mime        text NOT NULL CHECK (mime LIKE 'image/%'),
  bytes       bytea NOT NULL,
  -- The byte count as stored, so the index on the message and the row here
  -- can be compared without reading three megabytes to count them.
  size        integer NOT NULL CHECK (size > 0 AND size <= 3 * 1024 * 1024),
  at          timestamptz NOT NULL DEFAULT now()
);

-- Every read is "the images on this message", and without this it is a
-- sequential scan over the bytes of every screenshot in the system.
CREATE INDEX IF NOT EXISTS chat_image_message ON chat_image (message_id);

GRANT SELECT, INSERT, DELETE ON chat_image TO tvl_api;

-- CHECK IT LANDED. This is what comes back in the Data Output tab, and on
-- a first run it is one row reading 0 and 0, which is correct - there is
-- nothing to put in it until somebody attaches a screenshot.
SELECT count(*) AS images,
       COALESCE(sum(size), 0) AS bytes_held
  FROM chat_image;
