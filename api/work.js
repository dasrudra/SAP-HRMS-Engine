/**
 * work.js - projects, events and assignments.
 * ===========================================================================
 *
 * db/34-project.sql says how they are kept. All four kinds are one thing here
 * and differ in a word or two on the page.
 *
 * WHO MAY DO WHAT
 *
 *   anybody signed in    all of it but one thing: see, add, change, mark a
 *                        milestone, post an update
 *   an admin             also remove: the whole of one, a milestone, an update
 *
 * Every change is written down on it with the name of whoever made it.
 */

const db = require('./db');
const files = require('./learn-file');
const { rankOf, ROLE_RANK } = require('./auth');

const KINDS = ['project', 'event', 'departmental', 'cross'];
const CALLED = { project: 'project', event: 'event',
                 departmental: 'assignment', cross: 'assignment' };
const STATUS = { planned: 'Planned', active: 'In progress',
                 hold: 'On hold', done: 'Completed' };

const no = function (error) { return { ok: false, error: error }; };
const text = function (v) { return String(v == null ? '' : v).trim(); };

/** A day as 2026-12-24, on this machine's calendar. */
function dayIs(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
         '-' + String(d.getDate()).padStart(2, '0');
}

/** A date that is one: 30 February is not. Null for none, false for neither. */
function dateOf(v) {
  const s = text(v);
  if (!s) return null;
  if (!/^20\d\d-\d\d-\d\d$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s ? s : false;
}

function saidDate(s) {
  if (!s) return 'none';
  const d = new Date(s + 'T00:00:00Z');
  return d.getUTCDate() + ' ' + d.toLocaleString('en-GB',
    { month: 'short', timeZone: 'UTC' }) + ' ' + d.getUTCFullYear();
}


/**
 * How it stands: { state, overdue }.
 *
 * AN EVENT IS NOT MARKED. It is upcoming, then on, then over, and its dates
 * say which. Something on hold is not late: that is what putting it on hold
 * says.
 */
function standing(r, now) {
  if (r.kind === 'event') {
    const state = now < r.starts ? 'planned'
      : now <= (r.due || r.starts) ? 'active' : 'done';
    return { state: state, overdue: false };
  }
  return { state: r.status,
           overdue: Boolean(r.due) && r.due < now &&
                    (r.status === 'planned' || r.status === 'active') };
}

const isAdmin = function (user) {
  return rankOf(user.role) >= ROLE_RANK.ADMIN; };

const ADMINS = 'Only an admin can remove it.';

/** The day something happened, on this machine's calendar. */
function dayOf(at) {
  return dayIs(new Date(at));
}

/** Whether it was finished, and after the day it was due. */
function finishedLate(r) {
  return r.status === 'done' && Boolean(r.due) && Boolean(r.done_at) &&
         dayOf(r.done_at) > r.due;
}


const ITEM = `SELECT item_id, kind, title, about, lead_id, status,
    starts::text AS starts, due::text AS due, place, departments,
    others, created_by, created_at, done_at FROM work_item`;

/** All of them, or the one, the way the page draws them. */
async function read(user, id) {
  const only = id === undefined ? null : Number(id) || 0;
  const [items, people, steps, notes] = await Promise.all([
    db.query(ITEM + ' WHERE $1::int IS NULL OR item_id = $1 ORDER BY item_id',
             [only]),
    db.query('SELECT item_id, employee_id FROM work_person ' +
             'JOIN team USING (employee_id) ' +
             'WHERE $1::int IS NULL OR item_id = $1 ORDER BY full_name', [only]),
    db.query('SELECT step_id, item_id, title, due::text AS due, done_at, ' +
             'done_by FROM work_step WHERE $1::int IS NULL OR item_id = $1 ' +
             'ORDER BY due NULLS LAST, step_id', [only]),
    db.query(`SELECT n.item_id, max(n.at) AS at,
                     count(DISTINCT n.note_id) FILTER (WHERE NOT is_log)::int AS n,
                     count(f.file_id)::int AS files
                FROM work_note n LEFT JOIN work_file f USING (note_id)
               WHERE $1::int IS NULL OR n.item_id = $1
               GROUP BY n.item_id`, [only])
  ]);
  const now = dayIs(new Date());
  return items.map(function (r) {
    const of = function (x) { return x.item_id === r.item_id; };
    const on = people.filter(of).map(function (p) { return p.employee_id; });
    const said = notes.filter(of)[0] || { n: 0, files: 0, at: r.created_at };
    return Object.assign({
      id: r.item_id, kind: r.kind, title: r.title, about: r.about,
      lead: r.lead_id, people: on, starts: r.starts, due: r.due,
      place: r.place, departments: r.departments, others: r.others,
      by: r.created_by,
      doneAt: r.done_at, updates: said.n, files: said.files, at: said.at,
      steps: steps.filter(of).map(function (s) {
        return { id: s.step_id, title: s.title, due: s.due,
                 doneAt: s.done_at, by: s.done_by,
                 overdue: !s.done_at && Boolean(s.due) && s.due < now };
      }),
      late: r.kind !== 'event' && finishedLate(r),
      canRemove: isAdmin(user)
    }, standing(r, now));
  });
}


/** Everything the page opens with. */
async function board(user) {
  const [items, people] = await Promise.all([
    read(user),
    db.query('SELECT employee_id AS id, full_name AS name, module, is_active ' +
             'FROM team ORDER BY full_name')
  ]);
  return { items: items, people: people, me: user.employeeId,
           chunk: files.CHUNK,
           accept: Object.keys(files.TYPES).map(function (e) { return '.' + e; }) };
}


/** One of them, with everything that was written on it, newest first. */
async function one(user, id) {
  const item = (await read(user, id))[0];
  if (!item) return no('That one is not here any more.');
  const [notes, held] = await Promise.all([
    db.query('SELECT note_id, is_log, body, by_id, at FROM work_note ' +
             'WHERE item_id = $1 ORDER BY note_id DESC', [item.id]),
    db.query('SELECT w.note_id, f.file_id, f.name, f.size FROM work_file w ' +
             'JOIN learn_file f USING (file_id) JOIN work_note n USING (note_id) ' +
             'WHERE n.item_id = $1 ORDER BY f.at, f.name', [item.id])
  ]);
  const { learnSize, learnKind } = require('./content');
  item.notes = notes.map(function (n) {
    return {
      id: n.note_id, log: n.is_log, body: n.body, by: n.by_id, at: n.at,
      canRemove: !n.is_log && isAdmin(user),
      files: held.filter(function (f) { return f.note_id === n.note_id; })
        .map(function (f) {
          return { id: f.file_id, name: f.name, size: learnSize(Number(f.size)),
                   kind: learnKind('', f.name), show: files.shownAs(f.name) }; })
    };
  });
  return { ok: true, item: item };
}


// ---------------------------------------------------------------------------
// Changing it
// ---------------------------------------------------------------------------

/** Runs `work` in one transaction. An answer of { ok: false } undoes it. */
async function together(work) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const out = await work(client);
    await client.query(out.ok ? 'COMMIT' : 'ROLLBACK');
    return out;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Writes on it, with the files that were uploaded for it. */
async function write(client, id, by, body, log, uploaded) {
  const note = (await client.query(
    'INSERT INTO work_note (item_id, body, by_id, is_log) ' +
    'VALUES ($1, $2, $3, $4) RETURNING note_id', [id, body, by, log])).rows[0];
  for (const f of uploaded || []) {
    if (!(await files.take(client, String(f), by))) {
      return no('A file did not arrive. Choose it again.');
    }
    await client.query('INSERT INTO work_file VALUES ($1, $2)',
                       [String(f), note.note_id]);
  }
  return { ok: true, id: id };
}

/** It, locked; or null. */
async function hold(client, id) {
  const r = (await client.query(ITEM + ' WHERE item_id = $1 FOR UPDATE',
                                [Number(id) || 0])).rows[0];
  if (!r) return null;
  const on = (await client.query(
    'SELECT employee_id FROM work_person WHERE item_id = $1',
    [r.item_id])).rows.map(function (p) { return p.employee_id; });
  return Object.assign(r, { people: on });
}

const GONE = 'That one is not here any more.';
const list = function (v) { return Array.isArray(v) ? v.slice(0, 200) : []; };


/**
 * Adds one, or changes the one named by `f.id`. What is left out of a change
 * stays as it was, so that a new status is a change of one field.
 */
async function save(f, user) {
  return together(async function (client) {
    const was = f.id ? await hold(client, f.id) : null;
    if (f.id && !was) return no(GONE);
    const pick = function (key, old) {
      return f[key] === undefined ? old : f[key]; };
    const w = was || {};
    const kind = was ? was.kind : text(f.kind);
    if (KINDS.indexOf(kind) === -1) return no('Say what it is.');

    const title = text(pick('title', w.title));
    const about = text(pick('about', w.about));
    const lead = text(pick('lead', w.lead_id));
    const status = text(pick('status', w.status)) || 'planned';
    const starts = dateOf(pick('starts', w.starts));
    const due = dateOf(pick('due', w.due));
    const place = text(pick('place', w.place));
    const departments = text(pick('departments', w.departments));
    // The names of whoever is on it from outside EAS, as they were typed.
    const others = text(pick('others', w.others));
    const people = list(pick('people', w.people)).map(text)
      .filter(function (p, i, all) {
        return p && p !== lead && all.indexOf(p) === i; });

    if (!title) return no('Give it a title.');
    if (title.length > 200) return no('Keep the title under 200 letters.');
    if (about.length > 10000 || place.length > 300 ||
        departments.length > 300 || others.length > 1000) {
      return no('That is too long to keep.');
    }
    if (!STATUS[status]) return no('That is not a status.');
    if (starts === false || due === false) return no('That is not a date.');
    if (kind === 'event' && !starts) return no('Choose the date of the event.');
    if (starts && due && due < starts) return no('It ends before it starts.');

    const known = (await client.query(
      'SELECT employee_id FROM team WHERE employee_id = ANY($1)',
      [people.concat(lead)])).rows.length;
    if (known !== people.length + (lead ? 1 : 0)) {
      return no('Somebody on it is not in the EAS team.');
    }

    const row = [title, about, lead, status, starts, due, place, departments,
                 others];
    let id = was && was.item_id;
    const said = [];
    if (!was) {
      id = (await client.query(
        `INSERT INTO work_item (title, about, lead_id, status, starts, due,
           place, departments, others, kind, created_by, done_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
                 CASE WHEN $4 = 'done' THEN now() END) RETURNING item_id`,
        row.concat([kind, user.employeeId]))).rows[0].item_id;
      said.push('Added this ' + CALLED[kind]);
    } else {
      await client.query(
        `UPDATE work_item SET title = $1, about = $2, lead_id = $3,
           done_at = CASE WHEN $4 <> 'done' THEN NULL
                          ELSE coalesce(done_at, now()) END,
           status = $4, starts = $5, due = $6, place = $7, departments = $8,
           others = $9
         WHERE item_id = $10`, row.concat([id]));
      if (status !== was.status) {
        said.push('Status changed from ' + STATUS[was.status] + ' to ' +
                  STATUS[status]);
      }
      if (due !== was.due) {
        said.push((kind === 'event' ? 'End date' : 'Due date') +
                  ' changed from ' + saidDate(was.due) + ' to ' + saidDate(due));
      }
      const same = [was.title, was.about, was.lead_id, was.starts, was.place,
                    was.departments, was.others, was.people.filter(function (p) {
                      return p !== lead; }).sort()];
      if (JSON.stringify(same) !== JSON.stringify(
            [title, about, lead, starts, place, departments, others,
             people.slice().sort()])) {
        said.push('Details changed');
      }
    }
    await client.query('DELETE FROM work_person WHERE item_id = $1', [id]);
    await client.query('INSERT INTO work_person SELECT $1, unnest($2::text[])',
                       [id, people]);

    const uploaded = list(f.files);
    if (!said.length && uploaded.length) said.push('Files added');
    if (!said.length) return { ok: true, id: id };
    return write(client, id, user.employeeId, said.join('. '), true, uploaded);
  });
}


/** Posts an update. Anybody signed in may, and their name is on it. */
async function post(f, user) {
  const body = text(f.body);
  const uploaded = list(f.files);
  if (!body && !uploaded.length) return no('Write the update first.');
  if (body.length > 10000) return no('That is too long to keep.');
  return together(async function (client) {
    if (!(await hold(client, f.id))) return no(GONE);
    return write(client, Number(f.id), user.employeeId, body, false, uploaded);
  });
}


/** Adds a milestone, marks one done or not done, or removes one. */
async function step(f, user) {
  if (f.remove && !isAdmin(user)) return no(ADMINS);
  return together(async function (client) {
    const it = await hold(client, f.id);
    if (!it) return no(GONE);
    const by = user.employeeId;
    if (!f.step) {
      const title = text(f.title), due = dateOf(f.due);
      if (!title) return no('Say what the milestone is.');
      if (title.length > 300) return no('That is too long to keep.');
      if (due === false) return no('That is not a date.');
      await client.query('INSERT INTO work_step (item_id, title, due) ' +
                         'VALUES ($1, $2, $3)', [it.item_id, title, due]);
      return write(client, it.item_id, by,
                   'Milestone added: ' + title, true);
    }
    const s = (await client.query(
      'SELECT title, done_at FROM work_step WHERE step_id = $1 AND item_id = $2',
      [Number(f.step) || 0, it.item_id])).rows[0];
    if (!s) return no('That milestone is not here any more.');
    if (f.remove) {
      await client.query('DELETE FROM work_step WHERE step_id = $1', [f.step]);
      return write(client, it.item_id, by, 'Milestone removed: ' + s.title, true);
    }
    // Two people pressing it at once both meant done.
    if (Boolean(f.done) === Boolean(s.done_at)) return { ok: true, id: it.item_id };
    await client.query(
      `UPDATE work_step SET done_at = CASE WHEN $2 THEN now() END,
              done_by = CASE WHEN $2 THEN $3 ELSE '' END
        WHERE step_id = $1`, [f.step, Boolean(f.done), by]);
    return write(client, it.item_id, by, (f.done ? 'Milestone completed: '
      : 'Milestone reopened: ') + s.title, true);
  });
}


/** Removes an update, or the whole of it, and the files that were on it. */
async function remove(f, user) {
  if (!isAdmin(user)) return no(ADMINS);
  return together(async function (client) {
    const it = await hold(client, f.id);
    if (!it) return no(GONE);
    const note = f.note === undefined ? null : Number(f.note) || 0;
    if (note !== null) {
      const n = (await client.query(
        'SELECT is_log FROM work_note WHERE note_id = $1 AND item_id = $2',
        [note, it.item_id])).rows[0];
      if (!n) return no('That update is not here any more.');
      if (n.is_log) return no('What the system noted stays.');
    }
    // The files first: which they are is written on what is about to go.
    await client.query(
      `DELETE FROM learn_file WHERE file_id IN
         (SELECT file_id FROM work_file JOIN work_note USING (note_id)
           WHERE item_id = $1 AND ($2::int IS NULL OR note_id = $2))`,
      [it.item_id, note]);
    if (note === null) {
      await client.query('DELETE FROM work_item WHERE item_id = $1', [it.item_id]);
    } else {
      await client.query('DELETE FROM work_note WHERE note_id = $1', [note]);
    }
    return { ok: true, id: it.item_id };
  });
}


/**
 * How each one stands, for the SMART objectives: { kind, at, due, done, late },
 * where `at` is when it was entered and `late` is when it was finished, if
 * that was after the day it was due. An event is finished once it is over.
 */
async function finished() {
  const now = dayIs(new Date());
  return (await db.query(
    `SELECT kind, status, starts::text AS starts, due::text AS due, created_at,
            done_at FROM work_item`)).map(function (r) {
    const event = r.kind === 'event';
    return { kind: r.kind, at: r.created_at.getTime(),
             due: r.due || (event && r.starts) || '',
             done: standing(r, now).state === 'done',
             late: !event && finishedLate(r) ? r.done_at.getTime() : 0 };
  });
}


module.exports = { finishedLate, finished, KINDS, STATUS, standing, dateOf, board, one, save, post,
                   step, remove };
