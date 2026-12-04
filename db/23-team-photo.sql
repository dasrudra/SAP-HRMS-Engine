-- ===========================================================================
-- 23-team-photo.sql - the directory photographs, kept here instead of Drive.
-- ===========================================================================
--
-- pgAdmin: Query Tool -> Open File -> this file -> F5, signed in as postgres.
-- Safe to run again; it creates nothing twice and deletes nothing.
--
-- NO BACKSLASH COMMANDS IN HERE - see db/21-chat-image.sql.
--
-- ---------------------------------------------------------------------------
-- WHY THIS CHANGED ITS MIND
-- ---------------------------------------------------------------------------
--
-- api/team-directory.js argued the other way, and said so plainly:
--
--     "AND THE PHOTOGRAPHS STAY IN DRIVE. One of the few things that does.
--      They could be bytes in a column - PostgreSQL has bytea and would hold
--      them happily - and they are not ... Drive is already serving them,
--      already resizing them per request through that CDN, and already
--      caching them in every browser on the floor. Moving them in would mean
--      this server resizing images, which is work it does not do today and a
--      dependency it does not have."
--
-- Two things it also said turned out to be the ones that mattered:
--
--     "WHAT THAT COSTS, stated rather than discovered later: the faces go
--      blank for anybody outside the domain."
--
-- They went blank INSIDE it. The EAS Team page draws thirty-seven cards and
-- asks lh3.googleusercontent.com for thirty-seven images in one go; four
-- arrive and the rest come back as something that is not an image, which the
-- browser reports as an ORB block and the page turns into initials. Four
-- faces out of thirty-seven is not a photograph policy, it is a broken page.
--
-- And the resizing objection is answered by doing it ONCE rather than never.
-- Drive will hand back a w600 thumbnail of a file if asked; the importer asks
-- once, at import time, and keeps what comes back. No image library, no new
-- dependency, and no work per request - the opposite of what the comment was
-- guarding against.
--
-- THE SIZE IS THE OTHER HALF OF IT. The originals are full-size PNGs - one
-- of them is 1.5 MB - for a face the page draws at 56 pixels. Thirty-seven
-- of those is fifty-five megabytes nobody should be moving. The thumbnails
-- are tens of kilobytes each, so the whole directory is a megabyte or two.
-- A cap is enforced below so a full-size original cannot be stored by
-- accident.
--
-- ---------------------------------------------------------------------------
-- WHAT STAYS THE SAME
-- ---------------------------------------------------------------------------
--
-- The TEAM tab still holds the Drive file id, and it is still the place a
-- photograph is changed. This table is a copy of what that id pointed at on
-- the day it was imported, which is why drive_id is stored beside the bytes:
-- change the id in the sheet, re-import the team, re-run the photo import,
-- and the stale copy is replaced. A person with no row here falls back to
-- the Drive addresses exactly as before, so a half-finished import leaves a
-- working page rather than a page of initials.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS team_photo (
  -- One per person, and gone when they are. A photograph of somebody who
  -- has left is not something to keep after their directory row goes.
  employee_id text PRIMARY KEY
                REFERENCES team(employee_id) ON DELETE CASCADE,
  -- WHICH Drive file this came from. Without it there is no way to tell a
  -- stored copy from a stale one after somebody changes the photo in the
  -- TEAM tab, and the directory would show last month's face forever.
  drive_id    text NOT NULL,
  mime        text NOT NULL CHECK (mime LIKE 'image/%'),
  bytes       bytea NOT NULL,
  -- Two megabytes. A w600 thumbnail is tens of kilobytes; this is here to
  -- stop a full-size original being stored by accident, not to be reached.
  size        integer NOT NULL CHECK (size > 0 AND size <= 2 * 1024 * 1024),
  fetched_at  timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON team_photo TO tvl_api;

-- CHECK IT LANDED. Nought on a first run, until import-photos.js has run.
SELECT count(*)                       AS photos,
       COALESCE(sum(size), 0)         AS bytes_held,
       (SELECT count(*) FROM team
         WHERE COALESCE(photo_file_id, '') <> '') AS people_with_a_photo_id
  FROM team_photo;
