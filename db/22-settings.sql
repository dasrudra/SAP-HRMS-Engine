-- ===========================================================================
-- 22-settings.sql - the handful of switches that used to be script properties.
-- ===========================================================================
--
-- pgAdmin: Query Tool -> Open File -> this file -> F5, signed in as postgres.
-- Safe to run again; it creates nothing twice and changes nothing that is
-- already set.
--
-- NO BACKSLASH COMMANDS IN HERE. See the note at the top of
-- db/21-chat-image.sql: \echo and friends are psql, not SQL, and pgAdmin
-- sends the whole file to the server as one batch.
--
-- ---------------------------------------------------------------------------
-- WHY THIS TABLE EXISTS
-- ---------------------------------------------------------------------------
--
-- Apps Script had PropertiesService: a key/value store belonging to the
-- script, which is where the original kept the things that are neither code
-- nor data - whether sign-ups are open, which Drive folder chat images go
-- in, which extra addresses get alerted. api/accounts.js says plainly that
-- "there is no properties store here", and has been working around it.
--
-- This is that store. One row per switch, so a switch can be read, changed
-- and - the part a script property never gave us - audited: who changed it
-- and when.
--
-- IT IS NOT A DUMPING GROUND. Anything with structure gets a table of its
-- own, as chat_image did. This is for single values that a person flips.
--
-- ---------------------------------------------------------------------------
-- THE FIRST SWITCH: signups
-- ---------------------------------------------------------------------------
--
-- Whether somebody with no login may create one for themselves, from the
-- sign-in page, without anybody adding their employee ID first.
--
-- SEEDED CLOSED, AND THE ORIGINAL DEFAULTS TO OPEN. That difference is
-- deliberate and it is the one judgement call in this file.
--
-- signupsOpen() in Auth.gs returns true unless the property says CLOSED,
-- and gives its reason: "a control that defaults to closed would stop a
-- rollout dead on the day it ships, with thirty-one people unable to sign
-- up and nothing on screen saying why." That was right on the day it was
-- written. It is not right now: the rollout already happened, 28 of 37
-- people have logins, and the Accounts screen has been reading "New logins:
-- Closed" for weeks because nothing was ported. Shipping a default of OPEN
-- would silently turn self-registration ON for a live system whose own
-- screen says it is off.
--
-- So the row is written explicitly rather than left absent, and the code
-- keeps the original's default for the absent case. Nothing is silently
-- flipped, and the switch on the Accounts screen is what decides from here.
--
-- WHO CAN GET IN WHEN IT IS OPEN. Only somebody already on the EAS roster.
-- account.employee_id is a foreign key to team.employee_id [01-schema.sql],
-- so an employee ID that is not in the directory cannot have an account at
-- all - the database refuses it. The original had no such check; this port
-- gets it for nothing, and it is what makes opening the door safe. A
-- stranger who finds the address still cannot make themselves an account.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS app_setting (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  -- Who and when. A script property had neither, so "when did sign-ups get
  -- opened, and by whom" was a question nobody could answer. The auth log
  -- records the change too; this records the current state of it.
  changed_at timestamptz NOT NULL DEFAULT now(),
  changed_by text NOT NULL DEFAULT ''
);

-- ON CONFLICT DO NOTHING, so running this again never re-closes a door
-- somebody has deliberately opened.
INSERT INTO app_setting (key, value, changed_by)
VALUES ('signups', 'CLOSED', 'db/22-settings.sql')
ON CONFLICT (key) DO NOTHING;

GRANT SELECT, INSERT, UPDATE ON app_setting TO tvl_api;

-- CHECK IT LANDED. One row, reading CLOSED on a first run.
SELECT key, value, changed_by, changed_at
  FROM app_setting
 ORDER BY key;
