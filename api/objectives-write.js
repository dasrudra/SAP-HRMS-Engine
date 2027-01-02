/**
 * objectives-write.js - who may tick what, and recording it safely.
 * ===========================================================================
 *
 * Ported from src/Objective.gs: objWhoAmI, objMayTick and objWriteLog.
 *
 * Reading was the easy half. This half decides who is allowed to change the
 * department's score, and it writes to a row other people are writing to at
 * the same time, so both rules below are copied exactly rather than
 * reasoned out afresh.
 */

const db = require('./db');
const obj = require('./objectives');
const group = require('./objective-group');

const ROLE_RANK = { USER: 1, ADMIN: 2, MASTER: 3 };
const HISTORY_KEPT = 20;          // Config.gs OBJECTIVE.HISTORY_KEPT


/**
 * Who the caller is, and which modules are theirs.   [Objective.gs:1592]
 *
 * The modules come from the Module cell of the TEAM tab, which people fill
 * in by hand as "MM", "MD/MM (Purchase)", "FI/CO" or "MM, SD". Splitting on
 * / , & + ; and the word "and" is what Objective.gs does, and the list it
 * produces is matched against the objective's Group.
 *
 * `all` is admin and above: an admin may tick for any module.
 *
 * NOTHING HERE IS ABOUT THE SMART OBJECTIVES. They belong to everybody, so
 * any login may mark one, record a figure or write a note on it, and the
 * routes ask only that somebody is signed in. Objective.gs kept that for
 * section heads and called it `planner`.
 */
async function objWhoAmI(employeeId, role) {
  const id = String(employeeId || '');
  const admin = ROLE_RANK[String(role || '').toUpperCase()] >= ROLE_RANK.ADMIN;

  const me = { id: id, name: id, admin: admin,
               groups: [], all: admin, reason: '',
               /*
                 owns     - the objectives this person is named on
                 assigned - the objectives ANYBODY is named on
               */
               owns: {}, assigned: {} };
  if (!id) return me;

  const roles = require('./objective-roles');
  me.owns = await roles.ownedBy(id);
  me.assigned = await roles.assignedObjectives();

  const rows = await db.query(
    'SELECT full_name, module FROM team WHERE employee_id = $1', [id]);

  if (!rows.length) {
    me.reason = 'Your employee ID is not in the team directory, so there is ' +
                'no module against your name.';
    return me;
  }

  const found = rows[0];
  me.name = found.full_name || id;

  const modules = String(found.module || '')
    .split(/[\/,&+;]| and /i)
    .map(function (m) { return m.trim().toUpperCase(); })
    .filter(Boolean);

  me.groups = modules;
  if (!modules.length && !admin) {
    me.reason = 'No module is set against your name in the team directory, ' +
                'so there is nothing here for you to tick yet. Ask for your ' +
                'Module cell to be filled in.';
  }
  return me;
}


/**
 * Whether this person may tick this objective.   [Objective.gs:1685]
 *
 * TAKES THE OBJECTIVE, NOT ITS GROUP NAME, so that the rules that decide
 * this live together. The first version took the group, which meant an
 * admin got true for the four KPIs: the page drew a tick button and the
 * endpoint then refused the press. A button that does nothing is worse
 * than no button.
 *
 * A KPI IS NOBODY'S TO TICK, an admin included. Its figure comes from the
 * engine, and a hand-set tick beside a measured percentage is a second,
 * quieter answer to a question that already has one.
 *
 * ---------------------------------------------------------------------
 * A UNIQUE ROLE IS NOW TICKED BY THE PERSON IT IS ASSIGNED TO.
 * ---------------------------------------------------------------------
 *
 * It used to be ticked by anybody whose module matched its Group, which
 * was right while the sheet was a departmental checklist and is wrong
 * now that it is what each person is measured on.
 *
 * THE MODULE RULE STAYS FOR AN OBJECTIVE NOBODY IS NAMED ON. Not as a
 * loophole - as the only answer that does not break the screen on the
 * day this ships. The workbook's names have to be matched to accounts
 * before anybody owns anything, and until a name is confirmed its
 * objectives belong to no one. Refusing those outright would empty most
 * of the department's screens until all of the matching was done; the
 * module rule is what they do today, so that is what they keep doing.
 *
 * It shrinks to nothing as names are confirmed, and `assigned` is what
 * makes that true: the moment ONE person is named on an objective, the
 * module rule stops applying to it for everybody else.
 */
function objMayTick(me, task) {
  if (!me || !me.id || !task) return false;
  if (task.kpi) return false;
  if (me.owns && me.owns[task.id]) return true;        /* it is theirs */
  if (me.assigned && me.assigned[task.id]) return false; /* somebody else's */
  if (me.all) return true;
  const g = String(task.group || '').trim().toUpperCase();
  return me.groups.indexOf(g) !== -1;
}


/**
 * Whose square a tick by this person goes to. '' is the shared row.
 *
 * ONE FUNCTION, BECAUSE THE SCREEN AND THE WRITE MUST NOT DISAGREE. If
 * the page decides a square is yours and the write puts the mark on the
 * shared row, the tick lands somewhere the page will never read it back
 * from, and it looks like the press did nothing.
 *
 * It is the mirror of objMayTick: owned -> your square; nobody's ->
 * the shared row, which is where it goes today and where the ticks made
 * before any of this was built already are.
 */
function objTickOwner(me, task) {
  if (!me || !task) return '';
  return (me.owns && me.owns[task.id]) ? String(me.id || '') : '';
}


/**
 * Writes one log row, keeping the timeline.   [Objective.gs:1897]
 *
 * ONE WRITER AT A TIME, per row.
 *
 * Objective.gs takes a SCRIPT-WIDE LockService lock, because its storage is
 * a spreadsheet and the operation is find-the-row-then-write-it. The page
 * fires ticks concurrently on purpose - pressing five days in a row sends
 * five calls without waiting - and two landing together both found no row,
 * both appended one, and from then on every later save went into whichever
 * duplicate the reader did not use. That is how a month of recording
 * disappears.
 *
 * pg_advisory_xact_lock is the same guarantee per KEY rather than per
 * script, so two people ticking different objectives no longer queue behind
 * each other. It is released automatically when the transaction ends, so a
 * crash mid-write cannot leave it held - which the Apps Script version
 * could not promise.
 *
 * `compute` IS A FUNCTION, NOT A SET OF FIELDS, AND THAT IS THE WHOLE
 * POINT. It receives the row as it exists INSIDE the lock and returns what
 * to write.
 *
 * The first version took plain fields, so the caller read the log, worked
 * out the new marks string, and only then called this - taking the lock
 * after the read it was supposed to protect. Five slots of one objective
 * ticked at once all read the same empty string, each produced a string
 * with its own single Y, and the last writers won:
 *
 *     expected  YYYYY      got  Y...Y      three ticks silently lost
 *
 * A lock around only the write is not a lock. The read has to be inside
 * it, which means the caller's arithmetic has to be inside it too.
 *
 * `others` is the rest of a SMART objective's milestones. An objective has
 * one row a month, under its first; what was recorded on the others before
 * that was so is read as part of it here, and goes into it with this write.
 * `months` is the same thing for one that is recorded once in several of
 * them: `period` is the one it is kept under, and the rest go into it.
 */
async function writeObjLog(period, kind, ref, compute, who, ownerId, others,
                           months) {
  /*
    WHOSE SQUARE. '' means shared, which is what a SMART milestone is and
    what every row written before 31-objective-roles.sql holds. A caller
    that passes nothing gets the shared row, so this parameter changed no
    behaviour on the day it arrived.
  */
  const owner = String(ownerId === null || ownerId === undefined ? '' : ownerId).trim();
  const refs = [ref].concat(others || []);
  const span = months || [period];

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const key = obj.objLogKey(period, kind, ref, owner);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);

    const had = group.oneRow((await client.query(
      `SELECT period, ref_id, marks, value, status, note, by_name, by_id, at,
              history, marked_at, notes
         FROM obj_log
        WHERE period = ANY($1) AND kind = $2 AND ref_id = ANY($3)
          AND owner_id = $4`,
      [span, kind, refs, owner])).rows, ref);

    /*
      The caller's arithmetic runs HERE, on the row as it is under the
      lock - not on a copy read before it.
    */
    const fields = compute(had);

    let history = had ? (had.history || []) : [];
    const marks    = had ? (had.marks  || '') : '';
    const value    = had ? had.value : null;
    const status   = had ? (had.status || '') : '';
    const note     = had ? (had.note   || '') : '';
    const markedAt = had ? (had.marked_at || {}) : {};
    const notes    = had ? (had.notes  || {}) : {};

    /*
      THE TIMELINE RECORDS WHAT THE ROW SAID BEFORE THIS WRITE, not what it
      is about to say - so the newest entry is the previous state and the
      row itself is the current one. Only when there was a previous write
      to describe: `at` is null on a row that has never been saved.
    */
    if (had && had.at) {
      history = [group.historyOf(had, fields.noteSlot)].concat(history);
    }
    history = history.slice(0, HISTORY_KEPT);

    const next = {
      marks:    fields.marks    !== undefined ? fields.marks    : marks,
      value:    fields.value    !== undefined ? fields.value    : value,
      status:   fields.status   !== undefined ? fields.status   : status,
      note:     fields.note     !== undefined ? fields.note     : note,
      markedAt: fields.markedAt !== undefined ? fields.markedAt : markedAt,
      notes:    fields.notes    !== undefined ? fields.notes    : notes
    };

    /*
      ON CONFLICT DO UPDATE - insert or update in one statement. The
      advisory lock above already serialises writers for this key; this
      makes the write itself atomic as well, so there is no window in
      which the row exists but is half-written.
    */
    await client.query(
      `INSERT INTO obj_log (period, kind, ref_id, owner_id, marks, value,
         status, note, by_name, by_id, at, history, marked_at, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now(), $11, $12, $13)
       ON CONFLICT (period, kind, ref_id, owner_id) DO UPDATE
         SET marks = EXCLUDED.marks, value = EXCLUDED.value,
             status = EXCLUDED.status, note = EXCLUDED.note,
             by_name = EXCLUDED.by_name, by_id = EXCLUDED.by_id,
             at = EXCLUDED.at, history = EXCLUDED.history,
             marked_at = EXCLUDED.marked_at, notes = EXCLUDED.notes`,
      [period, kind, ref, owner, next.marks, next.value, next.status, next.note,
       who.name, who.id,
       JSON.stringify(history), JSON.stringify(next.markedAt),
       JSON.stringify(next.notes)]);

    if (refs.length > 1 || span.length > 1) {
      await client.query(
        `DELETE FROM obj_log WHERE period = ANY($1) AND kind = $2
            AND ref_id = ANY($3) AND owner_id = $4
            AND NOT (period = $5 AND ref_id = $6)`,
        [span, kind, refs, owner, period, ref]);
    }

    await client.query('COMMIT');
    return { at: Date.now(), by: who.name, history: history };

  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}


/**
 * Puts the months of some milestones under another one, where a new workbook
 * has made that the one its objective is kept under. See moved().
 *
 * Inside the caller's transaction, because the milestones they are coming
 * from go in the same one.
 *
 * `alike` is those of them whose figures are the same kind of thing: ninety-
 * five per cent is not ninety-five sessions. Any other figure stays in the
 * timeline and out of the count.
 */
async function moveObjLog(client, to, from, alike) {
  const leadOf = {};
  from.forEach(function (id) { leadOf[id] = to; });
  const rows = (await client.query(
    `DELETE FROM obj_log WHERE kind = $1 AND ref_id = ANY($2)
     RETURNING period, kind, ref_id, owner_id, marks, value, status, note,
               by_name, by_id, at, history, marked_at, notes`,
    [obj.OBJ_KIND_PLAN, [to].concat(from)])).rows;

  rows.forEach(function (r) {
    if (r.value === null || r.ref_id === to ||
        alike.indexOf(r.ref_id) !== -1) return;
    r.history = [group.historyOf(r, 0)].concat(r.history || []);
    r.value = null;
  });

  const kept = group.foldLog(rows, leadOf);
  for (let i = 0; i < kept.length; i++) {
    const r = kept[i];
    await client.query(
      `INSERT INTO obj_log (period, kind, ref_id, owner_id, marks, value,
         status, note, by_name, by_id, at, history, marked_at, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [r.period, r.kind, r.ref_id, r.owner_id, r.marks, r.value, r.status,
       r.note, r.by_name, r.by_id, r.at,
       JSON.stringify((r.history || []).slice(0, HISTORY_KEPT)),
       JSON.stringify(r.marked_at || {}), JSON.stringify(r.notes || {})]);
  }
}


/**
 * A role that was daily is weekly now, or the like: moves what is marked to
 * the squares its days fall in. Inside the caller's transaction.
 *
 * A mark is kept by its place in the month, and the places mean something
 * else afterwards: the fifth square was the fifth working day and is the
 * fifth week. Where several land on one square it is marked from the first of
 * them and keeps all their notes. A mark that stood for a week or a month
 * goes to the day it was made on, or to the last of the days it stood for.
 *
 * `places` is only what is kept with that many places.
 */
async function refitLog(client, ref, from, to, places) {
  const kind = function (f) {
    const k = obj.objFreq(f);
    return ['DAILY', 'WEEKLY', 'BIWEEKLY'].indexOf(k) !== -1 ? k : ''; };
  const was = kind(from), is = kind(to);
  if (was === is) return;

  const rows = (await client.query(
    `SELECT period, owner_id, marks, marked_at, notes FROM obj_log
      WHERE kind = $1 AND ref_id = $2
        AND ($3::int IS NULL OR length(marks) = $3) FOR UPDATE`,
    [obj.OBJ_KIND_TASK, ref, places || null])).rows;
  for (const r of rows) {
    const times = r.marked_at || {}, said = r.notes || {};
    const work = obj.objWorkingDays(r.period);
    const end = obj.objDaysInMonth(r.period);
    const size = function (f) {
      return Math.max(1, obj.objSlotCount(r.period, f)); };

    const dayOf = function (slot) {
      if (was === 'DAILY') return work[slot] || end;
      const [first, last] = obj.objSlotDays(r.period, from, slot);
      const at = new Date(Number(times[slot]) || 0);
      const day = at.getDate();
      return obj.objPeriodOf(at) === r.period && day >= first && day <= last
        ? day : last;
    };
    const slotOf = function (day) {
      if (is === 'WEEKLY') return Math.floor((day - 1) / 7);
      if (is === 'BIWEEKLY') return day < 15 ? 0 : 1;
      if (!is) return 0;
      return Math.max(0,
        work.filter(function (d) { return d <= day; }).length - 1);
    };

    const had = obj.objMarksRead(r.marks || '', size(from));
    let marks = obj.objMarksRead('', size(to));
    const markedAt = {}, notes = {};
    for (let i = 0; i < had.length; i++) {
      const mark = had.charAt(i), note = said[i];
      if (mark === obj.OBJ_PENDING && !note) continue;
      const k = slotOf(dayOf(i)), at = Number(times[i]) || 0;
      if (mark !== obj.OBJ_PENDING && marks.charAt(k) !== obj.OBJ_DONE) {
        marks = obj.objMarksSet(marks, k, mark);
      }
      if (at) markedAt[k] = Math.min(at, markedAt[k] || at);
      if (note) {
        const old = notes[k] ? String(notes[k].t) : '';
        notes[k] = Object.assign({}, note, {
          t: !old ? note.t
            : old.split(' / ').indexOf(note.t) !== -1 ? old
            : old + ' / ' + note.t });
      }
    }
    await client.query(
      `UPDATE obj_log SET marks = $5, marked_at = $6, notes = $7
        WHERE kind = $1 AND ref_id = $2 AND period = $3 AND owner_id = $4`,
      [obj.OBJ_KIND_TASK, ref, r.period, r.owner_id, marks,
       JSON.stringify(markedAt), JSON.stringify(notes)]);
  }
}


/**
 * Bi-Weekly was one square a month until it was two. A mark made then is kept
 * with one place, so each is moved once and a second run finds none.
 */
async function refitBiWeekly() {
  const roles = (await db.query('SELECT objective_id, frequency FROM obj_task'))
    .filter(function (t) { return obj.objFreq(t.frequency) === 'BIWEEKLY'; });
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    for (const t of roles) {
      await refitLog(client, t.objective_id, 'Monthly', t.frequency, 1);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(function () {});
    throw err;
  } finally {
    client.release();
  }
}


/*
  ---------------------------------------------------------------------------
  ON BEHALF OF - one person's note, on the squares of others on the same role
  ---------------------------------------------------------------------------

  Where one of a module does the work for everybody named on it, their note is
  put on the others' squares too: the same words, the same time and so the
  same colour. It keeps the name of whoever wrote it, and says who it is for.

  It stays one note, the way the note of a period does. Changed or taken away
  by its writer it is changed or taken away on all of them. Changed by one of
  the others it becomes theirs, and the writer's no longer reaches it.

  A SQUARE SOMEBODY HAS MARKED FOR THEMSELVES IS NEVER WRITTEN OVER. One that
  was marked on behalf of them is, by the next one who chooses them: see
  freeOf. Whoever marked it before does not get it back by changing their own.
*/

/** The people asked for, as [{ id, name }], or an Error to be shown. */
async function behalfOf(me, ref, ids) {
  const asked = [].concat(ids || []).map(String).filter(function (id, i, all) {
    return id !== String(me.id) && all.indexOf(id) === i; });
  if (!asked.length) return [];
  const named = await db.query(
    `SELECT o.employee_id AS id, t.full_name AS name
       FROM obj_task_owner o JOIN team t ON t.employee_id = o.employee_id
      WHERE o.objective_id = $1 AND o.employee_id = ANY($2)
      ORDER BY t.full_name`, [ref, asked]);
  if (named.length !== asked.length || !me.owns || !me.owns[ref]) {
    const err = new Error('You can only choose people who have this same ' +
                          'role. Press Ctrl+F5 and choose again.');
    err.said = true;
    throw err;
  }
  return named;
}


/** What people have on one role, in every month: { id: { period: row } }. */
async function squaresOf(ref, ids) {
  const out = {};
  (await db.query(
    `SELECT period, owner_id, marks, notes FROM obj_log
      WHERE kind = $1 AND ref_id = $2 AND owner_id = ANY($3)`,
    [obj.OBJ_KIND_TASK, ref, ids])).forEach(function (r) {
    (out[r.owner_id] = out[r.owner_id] || {})[r.period] = r; });
  return out;
}


/**
 * Those of `slots` that nobody has marked or written on yet - and, for a
 * `writer` who is putting a note on the squares of `owner`, those that
 * somebody else had marked on the owner's behalf.
 */
function freeOf(row, slots, owner, writer) {
  return slots.filter(function (k) {
    const note = ((row && row.notes) || {})[k];
    if (note) {
      return Boolean(writer && note.id && note.id !== owner &&
                     note.id !== writer);
    }
    return !row ||
           String(row.marks || '').charAt(Number(k)) !== obj.OBJ_DONE; });
}

/** Whether `was`, a note of `me`, is for this person already. */
function wasFor(was, me, id) {
  return Boolean(was && was.id === me.id && (was.for || []).some(
    function (p) { return p.id === id; }));
}


/** The places a note is on: the ones first written by one person at once. */
function twinsOf(notes, note) {
  return Object.keys(notes || {}).filter(function (k) {
    return note && note.made && notes[k].made === note.made &&
           notes[k].id === note.id; });
}


/**
 * Puts `note` on some squares of one person's month, or takes it off them.
 * `pick` is given the row under the lock and says which. Returns how many.
 */
async function putNote(period, task, owner, who, note, pick) {
  const none = new Error('nothing to write');
  let n = 0;
  try {
    await writeObjLog(period, obj.OBJ_KIND_TASK, task.id, function (had) {
      const keys = pick(had);
      if (!keys.length) throw none;
      const notes = Object.assign({}, had && had.notes);
      const markedAt = Object.assign({}, had && had.marked_at);
      let marks = obj.objMarksRead(had ? had.marks : '',
                                   obj.objSlotCount(period, task.frequency));
      keys.forEach(function (k) {
        if (note) { notes[k] = note; markedAt[k] = note.at; }
        else { delete notes[k]; delete markedAt[k]; }
        marks = obj.objMarksSet(marks, Number(k),
                                note ? obj.OBJ_DONE : obj.OBJ_PENDING);
      });
      n = keys.length;
      return { notes: notes, markedAt: markedAt, marks: marks,
               noteSlot: Number(keys[0]) };
    }, who, owner);
  } catch (err) {
    if (err !== none) throw err;
  }
  return n;
}


/**
 * After somebody has saved or removed their own note: the same on everybody
 * it is for. `was` is the note before, `note` is it now or null, and `people`
 * is who it is for now.
 */
async function carryNote(task, me, was, note, people) {
  const who = { name: me.name, id: me.id };
  const like = { made: (note || was || {}).made, id: me.id };
  const ids = people.map(function (p) { return p.id; });
  const all = await squaresOf(task.id, (await db.query(
    'SELECT employee_id AS id FROM obj_task_owner WHERE objective_id = $1',
    [task.id])).map(function (r) { return r.id; }).concat(me.id));
  const own = all[me.id] || {};

  for (const id of Object.keys(all).concat(ids).filter(function (x, i, list) {
    return x !== me.id && list.indexOf(x) === i; })) {
    const theirs = all[id] || {};
    const on = Object.keys(theirs).filter(function (p) {
      return twinsOf(theirs[p].notes, like).length; });
    const keep = note && ids.indexOf(id) !== -1;
    for (const p of on) {
      await putNote(p, task, id, who, keep ? note : null, function (had) {
        return twinsOf(had && had.notes, like); });
    }
    if (!keep || on.length) continue;
    for (const p of Object.keys(own)) {
      const days = twinsOf(own[p].notes, like);
      if (days.length) {
        await putNote(p, task, id, who, note, function (had) {
          return wasFor(was, me, id) ? freeOf(had, days)
            : freeOf(had, days, id, me.id); });
      }
    }
  }
}


module.exports = { objWhoAmI, objMayTick, objTickOwner, writeObjLog,
                   behalfOf, squaresOf, freeOf, wasFor, twinsOf, putNote, carryNote,
                   moveObjLog, refitLog, refitBiWeekly, ROLE_RANK };
