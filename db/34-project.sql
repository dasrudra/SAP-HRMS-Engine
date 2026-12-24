-- ===========================================================================
-- 34-project.sql - projects, events and assignments
-- ===========================================================================
--
-- RUN THIS IN pgAdmin, signed in as postgres, on the database tvl_eas:
--
--     Query Tool -> Open File -> 34-project.sql -> F5
--
-- It may be run again. It creates what is not there and changes nothing that
-- is.
--
-- ONE TABLE FOR ALL FOUR. A project, an event and the two sorts of assignment
-- are asked the same things: what is it, who is on it, when is it due and
-- what has happened. `kind` says which it is, and two columns are only used
-- by one of them.
--
-- THE FILES ARE IN learn_file, with the library's. That is the store that
-- takes a file in pieces and makes the preview of it; work_file says which
-- of them belong to an update here.
-- ===========================================================================

CREATE TABLE IF NOT EXISTS work_item (
  item_id     integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN
                ('project', 'event', 'departmental', 'cross')),
  title       text NOT NULL CHECK (btrim(title) <> ''),
  about       text NOT NULL DEFAULT '',
  lead_id     text NOT NULL DEFAULT '',

  -- Not read on an event, which is over when its date is.
  status      text NOT NULL DEFAULT 'planned' CHECK (status IN
                ('planned', 'active', 'hold', 'done')),
  starts      date,
  due         date,
  done_at     timestamptz,

  place       text NOT NULL DEFAULT '',     -- of an event
  departments text NOT NULL DEFAULT '',     -- the others, on a cross-functional

  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (due >= starts)
);

CREATE TABLE IF NOT EXISTS work_person (
  item_id     integer NOT NULL REFERENCES work_item (item_id) ON DELETE CASCADE,
  employee_id text NOT NULL REFERENCES team (employee_id) ON DELETE CASCADE,
  PRIMARY KEY (item_id, employee_id)
);

CREATE TABLE IF NOT EXISTS work_step (
  step_id     integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id     integer NOT NULL REFERENCES work_item (item_id) ON DELETE CASCADE,
  title       text NOT NULL CHECK (btrim(title) <> ''),
  due         date,
  done_at     timestamptz,
  done_by     text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS work_step_item ON work_step (item_id);

-- What people wrote, and, with is_log, what the system noted beside it: that
-- the status was changed, by whom and when.
CREATE TABLE IF NOT EXISTS work_note (
  note_id     integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id     integer NOT NULL REFERENCES work_item (item_id) ON DELETE CASCADE,
  is_log      boolean NOT NULL DEFAULT false,
  body        text NOT NULL DEFAULT '',
  by_id       text NOT NULL,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS work_note_item ON work_note (item_id);

CREATE TABLE IF NOT EXISTS work_file (
  file_id     text PRIMARY KEY REFERENCES learn_file (file_id) ON DELETE CASCADE,
  note_id     integer NOT NULL REFERENCES work_note (note_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS work_file_note ON work_file (note_id);

GRANT SELECT, INSERT, UPDATE, DELETE
   ON work_item, work_person, work_step, work_note, work_file TO tvl_api;


-- CHECK IT LANDED. One row, reading 0 the first time.
SELECT count(*) AS projects_events_assignments FROM work_item;
