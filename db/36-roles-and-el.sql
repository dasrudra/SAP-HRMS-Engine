-- ===========================================================================
-- 36-roles-and-el.sql - six unique roles retired, one made weekly, 2026's EL
-- ===========================================================================
--
--   pgAdmin -> Query Tool -> Open File -> this file -> F5
--   signed in as postgres, on tvl_eas. Safe to run again.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. SIX UNIQUE ROLES ARE RETIRED.
--
-- By number and by name, so a workbook that has since given a number to
-- something else does not lose it. Who had them goes with them; the marks
-- already made stay in obj_log, as they do when a workbook drops a role.
-- ---------------------------------------------------------------------------
DELETE FROM obj_task t
 USING (VALUES ('OJT-064', 'fulfill auditor%'),
               ('OJT-065', 'prepare manual%'),
               ('OJT-066', 'request to modify%'),
               ('OJT-067', 'project work%'),
               ('OJT-095', 'report creation%'),
               ('OJT-096', 'profitability analysis%')) AS g (id, called)
 WHERE t.objective_id = g.id
   AND lower(trim(t.objective_name)) LIKE g.called;

-- ---------------------------------------------------------------------------
-- 2. OJT-098 IS WEEKLY.
--
-- A mark is kept by its place in the month, and the places mean something
-- else now: the fifth square was the fifth working day and is the fifth
-- week. So each mark is moved to the week its day falls in first. A mark
-- that stood for a whole month goes to the week it was made in. Skipped
-- once the role is weekly, so running this again moves nothing.
-- ---------------------------------------------------------------------------
WITH was AS (
  SELECT upper(trim(frequency)) = 'DAILY' AS daily
    FROM obj_task
   WHERE objective_id = 'OJT-098' AND upper(trim(frequency)) <> 'WEEKLY'
), logs AS (
  SELECT l.*, was.daily, (l.period || '-01')::date AS first
    FROM obj_log l CROSS JOIN was
   WHERE l.kind = 'TASK' AND l.ref_id = 'OJT-098'
     AND l.period ~ '^\d{4}-\d{2}$'
), days AS (
  -- the working days of each month, numbered the way the squares are
  SELECT m.first, d::date AS day,
         row_number() OVER (PARTITION BY m.first ORDER BY d) - 1 AS slot
    FROM (SELECT DISTINCT first FROM logs) m
   CROSS JOIN LATERAL generate_series(m.first,
         m.first + interval '1 month - 1 day', interval '1 day') AS d
   WHERE extract(dow FROM d) IN (0, 1, 2, 3, 4, 6)   -- Friday is off
), squares AS (
  SELECT l.period, l.owner_id, l.first, s.slot,
         substr(l.marks, s.slot + 1, 1) AS mark,
         (l.marked_at ->> s.slot::text)::numeric AS at,
         l.notes -> s.slot::text AS note,
         CASE WHEN l.daily THEN d.day
              WHEN to_char(to_timestamp((l.marked_at ->> s.slot::text)::numeric
                     / 1000) AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM') = l.period
              THEN (to_timestamp((l.marked_at ->> s.slot::text)::numeric
                     / 1000) AT TIME ZONE 'Asia/Dhaka')::date
              ELSE (l.first + interval '1 month - 1 day')::date END AS day
    FROM logs l
   CROSS JOIN LATERAL generate_series(0, CASE WHEN l.daily THEN 30 ELSE 0 END)
         AS s (slot)
    LEFT JOIN days d ON d.first = l.first AND d.slot = s.slot
), weeks AS (
  SELECT period, owner_id, first, (extract(day FROM day)::int - 1) / 7 AS week,
         bool_or(mark = 'Y') AS done,
         min(at) FILTER (WHERE mark = 'Y') AS at,
         (array_agg(note ORDER BY slot DESC) FILTER (WHERE note IS NOT NULL))[1]
           || jsonb_build_object('t',
                string_agg(note ->> 't', ' / ' ORDER BY slot)) AS note
    FROM squares
   WHERE day IS NOT NULL
   GROUP BY 1, 2, 3, 4
), whole AS (
  SELECT m.period, m.owner_id,
         string_agg(CASE WHEN w.done THEN 'Y' ELSE '.' END, '' ORDER BY n) AS marks,
         coalesce(jsonb_object_agg(n::text, w.at)
                    FILTER (WHERE w.at IS NOT NULL), '{}') AS marked_at,
         coalesce(jsonb_object_agg(n::text, w.note)
                    FILTER (WHERE w.note IS NOT NULL), '{}') AS notes
    FROM (SELECT DISTINCT period, owner_id, first FROM logs) m
   CROSS JOIN LATERAL generate_series(0, ceil(extract(day FROM m.first
         + interval '1 month - 1 day') / 7)::int - 1) AS n
    LEFT JOIN weeks w ON w.period = m.period AND w.owner_id = m.owner_id
                     AND w.week = n
   GROUP BY 1, 2
)
UPDATE obj_log l
   SET marks = w.marks, marked_at = w.marked_at, notes = w.notes
  FROM whole w
 WHERE l.kind = 'TASK' AND l.ref_id = 'OJT-098'
   AND l.period = w.period AND l.owner_id = w.owner_id;

UPDATE obj_task SET frequency = 'Weekly'
 WHERE objective_id = 'OJT-098' AND upper(trim(frequency)) <> 'WEEKLY';

-- ---------------------------------------------------------------------------
-- 3. EARNED LEAVE THAT IS KNOWN, AND NOT WORKED OUT.
--
-- One row is one person's earned leave for one year, and it wins over the
-- sum in api/leave.js. The master's own 2026 figure is the first: by role
-- and not by ID, for the reason 29-leave-manage.sql gives.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS leave_el (
  employee_id  text NOT NULL REFERENCES team (employee_id) ON DELETE CASCADE,
  year         int  NOT NULL,
  days         numeric(4,1) NOT NULL CHECK (days >= 0),
  PRIMARY KEY (employee_id, year)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON leave_el TO tvl_api;

INSERT INTO leave_el (employee_id, year, days)
SELECT a.employee_id, 2026, 1
  FROM account a JOIN team t ON t.employee_id = a.employee_id
 WHERE a.role = 'MASTER'
ON CONFLICT (employee_id, year) DO NOTHING;

COMMIT;


-- CHECK IT LANDED. One row: 0, Weekly, 1.
SELECT (SELECT count(*) FROM obj_task WHERE objective_id IN
          ('OJT-064','OJT-065','OJT-066','OJT-067','OJT-095','OJT-096'))
                                                        AS retired_still_there,
       (SELECT frequency FROM obj_task WHERE objective_id = 'OJT-098')
                                                        AS ojt_098,
       (SELECT string_agg(days::float8::text, ', ') FROM leave_el
         WHERE year = 2026)                             AS master_el_2026;
