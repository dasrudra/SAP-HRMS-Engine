/**
 * objectives-read.js - the three tables, in the shapes Objective.gs uses.
 * ===========================================================================
 *
 * The arithmetic in objectives.js is a line-for-line port and is proved
 * identical over 23,000 comparisons. It expects its input in the exact
 * shapes readObjPlan(), readObjTasks() and objReadLog() produce from the
 * spreadsheet. This file produces those same shapes from PostgreSQL.
 *
 * KEEPING THE SHAPES IS THE WHOLE POINT. Tidying them on the way through -
 * renaming `byKey`, flattening plan.rows, dropping a field nothing reads
 * yet - would mean the ported functions had to change too, and then they
 * would no longer be the functions that were proved equivalent.
 */

const db = require('./db');
const group = require('./objective-group');
const book = require('./objective-book');


/**
 * The SMART sheet: milestones grouped into rows.
 *
 *   { rows: [ { id, rowId, category, weight, milestones: [ {...} ] } ] }
 *
 * objPlanSquares walks plan.rows then row.milestones, and objProgressAll
 * counts `base` as the total of row.milestones.length - so the grouping is
 * not presentation, it is what the arithmetic reads.
 */
async function readObjPlan() {
  const rows = await db.query(`
    SELECT milestone_id, row_id, category, weight, objective, milestone,
           expected_outcome, count_type, target, per, owner, auto_source,
           details, tracked_by, source_note
      FROM obj_plan
     ORDER BY milestone_id`);

  const byRow = {};
  const order = [];

  rows.forEach(function (r) {
    const rowId = r.row_id || 'Unassigned';
    if (!byRow[rowId]) {
      /*
        rowId AS WELL AS id, AND rowId IS THE NAME THAT MATTERS.

        This returned `id` alone, and everything that looks a category up
        calls it rowId - readObjPlan in Objective.gs, objScore, the
        payload /api/objectives sends, and the category picker on the
        Objective screen. All four were reading `row.rowId` off an object
        that did not have one, so all four got undefined: the score's rows
        were unlabelled, the picker's options had empty values, and adding
        a milestone answered "There is no category with the id OBJ-R03"
        about a category that was sitting right there.

        Nothing read `id`, so it could simply have been renamed. It is
        kept because this reader's own header documents it, and a field
        nobody reads costs a word.
      */
      byRow[rowId] = { id: rowId, rowId: rowId, category: r.category || '',
                       weight: r.weight === null ? null : Number(r.weight),
                       milestones: [] };
      order.push(rowId);
    }
    byRow[rowId].milestones.push({
      id: r.milestone_id,
      // Which category row this one belongs to. The payload sends it on
      // every milestone, because a milestone opened on its own still has
      // to say what it is part of.
      rowId: rowId,
      category: r.category || '',
      weight: r.weight === null ? null : Number(r.weight),
      objective: r.objective || '',
      milestone: r.milestone || '',
      outcome: r.expected_outcome || '',
      /*
        What the workbook says about the milestone, as opposed to what the
        scorer does with it. `details` is the Objective details column;
        trackedBy and source are the tracking sheet's two columns - what
        has to be produced, and where the evidence comes from. Shown on the
        screen; read by nothing that counts.
      */
      details: r.details || '',
      trackedBy: r.tracked_by || '',
      source: r.source_note || '',
      // countType, per and auto are read by objMilestoneScore and
      // objPlanMonthState under exactly these names.
      countType: r.count_type || '',
      target: r.target === null ? null : Number(r.target),
      per: r.per || '',
      owner: r.owner || '',
      auto: r.auto_source || ''
    });
  });

  return { rows: order.map(function (id) { return byRow[id]; }) };
}


/**
 * The Unique Roles sheet: a flat list of 90.
 *
 * kpi is already a boolean in the table - see the long note in
 * 06-objectives.sql. objProgressAll filters with `!t.kpi`, and storing the
 * words "Yes"/"No" instead would exclude all ninety.
 *
 * `no` is the number people are shown: the roles in order, counted on from
 * the first, with no gap where one was retired. `id` is what everything
 * recorded is filed under, and that never changes.
 */
async function readObjTasks() {
  const rows = await db.query(`
    SELECT objective_id, category, objective_name, grp, area, kpi,
           description, target, method, frequency, owner, remarks,
           closing_objective
      FROM obj_task
     ORDER BY objective_id`);

  const groups = [];
  const no = book.numbered(rows);
  const tasks = rows.map(function (r) {
    if (groups.indexOf(r.grp) === -1) groups.push(r.grp);
    return {
      id: r.objective_id,
      no: no[r.objective_id],
      category: r.category || '',
      name: r.objective_name,
      group: r.grp,
      area: r.area || '',
      kpi: r.kpi === true,
      description: r.description || '',
      target: r.target === null ? '' : String(r.target),
      method: r.method || '',
      frequency: r.frequency,
      owner: r.owner || '',
      remarks: r.remarks || '',
      // Which SMART objective it is part of, as the workbook says it.
      closing: r.closing_objective || ''
    };
  });

  return { tasks: tasks, count: tasks.length, groups: groups,
           filled: tasks.length > 0 };
}


/**
 * When each square was marked, as objTaskState reads it.
 *
 * `covered` is the ones somebody else marked on behalf of this owner. The work
 * was done, and not by them, so on theirs it is yellow. One they have since
 * written on themselves is their own again.
 */
function timesOf(markedAt, notes, owner) {
  const out = {};
  Object.keys(markedAt || {}).forEach(function (k) {
    const n = Number(markedAt[k]);
    if (n > 0) out[String(Number(k))] = n;
  });
  const covered = {};
  Object.keys(notes || {}).forEach(function (k) {
    const n = notes[k];
    if (owner && n && String(n.id) !== String(owner) &&
        (n.for || []).some(function (p) {
          return String(p.id) === String(owner); })) covered[k] = true;
  });
  if (Object.keys(covered).length) out.covered = covered;
  return out;
}


/**
 * The log, keyed the way every caller looks it up.
 *
 *   { byKey: { '2026-11|TASK|OJT-005': { marks, markedAt, value, ... } } }
 *
 * objLogKey() builds that key, and it is the same function on both sides,
 * so the two cannot drift apart.
 *
 * markedAt KEYS ARE STRINGS. objTaskState reads `when[String(i)]`, and
 * jsonb hands back an object whose keys are already strings - but the
 * VALUES arrive as JSON numbers and must stay numbers, because they are
 * compared against objSlotEnd's millisecond timestamp.
 *
 * `leadOf` is objective-group's, for whoever has folded the plan with
 * onePerObjective: the months recorded against any milestone of an
 * objective then come back as that objective's, under its first. `monthsOf`
 * is objective-connect's, for the ones with one entry in several months.
 */
async function readObjLog(ownerId, leadOf, monthsOf) {
  /*
    TAKEN FROM objectives.js AND NOT COPIED. These two characters are the
    marks string's whole alphabet; a second copy here would read as
    harmless and would be wrong the first time either changed.
  */
  const { objLogKey, OBJ_DONE: DONE, OBJ_PENDING: PENDING } =
    require('./objectives');
  const mine = String(ownerId === null || ownerId === undefined ? '' : ownerId).trim();

  const rows = group.foldLog(await db.query(`
    SELECT period, kind, ref_id, owner_id, marks, value, status, note,
           by_name, by_id, at, history, marked_at, notes
      FROM obj_log`), leadOf, monthsOf);

  const owners = {};
  (await db.query(
    `SELECT o.objective_id, o.employee_id
       FROM obj_task_owner o ORDER BY o.objective_id, o.employee_id`))
    .forEach(function (o) {
      if (!owners[o.objective_id]) owners[o.objective_id] = [];
      owners[o.objective_id].push(o.employee_id);
    });

  const byKey = {};
  rows.forEach(function (r) {
    byKey[objLogKey(r.period, r.kind, r.ref_id, r.owner_id)] = {
      period: r.period,
      kind: r.kind,
      ref: r.ref_id,
      marks: r.marks || '',
      value: r.value === null ? null : Number(r.value),
      status: String(r.status || '').trim().toUpperCase(),
      note: r.note || '',
      by: r.by_name || '',
      byId: r.by_id || '',
      at: r.at ? new Date(r.at).getTime() : 0,
      history: r.history || [],
      markedAt: timesOf(r.marked_at, r.notes, r.owner_id),
      notes: r.notes || {}
    };
  });

  /*
    -----------------------------------------------------------------
    AND THEN ONE PERSON'S SQUARES ARE LAID OVER THE SHARED ONES.
    -----------------------------------------------------------------

    Every function that reads this log - objTaskState, objProgressAll,
    objAutoAll, objMilestoneScore - looks a row up by the THREE segment
    key, and all of them were proved line for line against
    src/Objective.gs. Teaching each of them whose square to ask for would
    mean changing the arithmetic that equivalence-test exists to protect.

    So the arithmetic is left alone and the log is answered to the
    question being asked. For this person, their own TASK row IS the
    row: it is written at the shared key as well as its own, and from
    there everything downstream computes their progress, their squares,
    their month - unchanged, and still equivalent.

    WHERE THEY HAVE NO ROW OF THEIR OWN, THE SHARED ONE STAYS. That is
    not a loophole either: every tick made before owner_id existed is on
    the shared row, and there is no way to work out which of six people
    made each one. `by_id` says who pressed the button, which is one of
    them and not the other five. So the shared row is what everybody
    named on that objective sees until they record one of their own,
    and then theirs takes over.

    Both keys are kept, so the tab that totals everybody can still read
    each person's row individually. And `kept` is the rows as they were
    recorded, before any of this, for asking about somebody other than
    whoever is looking - see rowOf.

    ONLY ON AN OBJECTIVE THEY ARE NAMED ON NOW, which is where their marks
    go - see objTickOwner. Somebody taken off one still has a row on it,
    and laid over the shared one it changed the department's figure for
    them and for nobody else.
  */
  const kept = Object.assign({}, byKey);
  if (mine) {
    rows.forEach(function (r) {
      if (String(r.owner_id || '') !== mine) return;
      if ((owners[r.ref_id] || []).indexOf(mine) === -1) return;
      const own = objLogKey(r.period, r.kind, r.ref_id, mine);
      const shared = objLogKey(r.period, r.kind, r.ref_id);
      if (byKey[own]) byKey[shared] = byKey[own];
    });
  }

  /*
    -----------------------------------------------------------------
    AND A SECOND KEYING OF THE SAME ROWS: ONE PER PERSON PER OBJECTIVE.
    -----------------------------------------------------------------

    A unique role is individual. Six people named on one monthly check
    are six pieces of work, and the department has done five of them when
    five of them have ticked - not none, and not all.

    So there is no single verdict on an objective to aggregate towards.
    The department's figure counts PAIRS: every person on every objective
    they are named on, each scored on its own. 96 objectives and 453
    names between them is 453 things to count, which is what the sheet
    actually describes.

    An earlier version of this combined the six into one square that was
    done only when all six were. It read as strict and it threw away the
    individuality that is the whole point of the sheet: five people
    finishing and one not scored exactly the same as nobody starting.

    objUniqueRolesScore and objProgressAll both walk a list of tasks and
    read one log row for each, and both were proved line for line against
    src/Objective.gs. Neither needs to learn what an owner is: they are
    handed the expanded list and a log keyed to match, and they count
    pairs without knowing it. expandByOwner below builds that list.

    An objective nobody is named on stays as one entry on its shared row,
    which is what it is today.
  */
  const pairByKey = {};
  rows.forEach(function (r) {
    const owner = String(r.owner_id || '');
    const isTask = String(r.kind || '').toUpperCase() === 'TASK';

    /*
      A MILESTONE IS SHARED, so it keeps the key it has: expandByOwner
      does not touch the plan, and objPlanSquares still looks its rows up
      by the three segment key.
    */
    if (!isTask) {
      pairByKey[objLogKey(r.period, r.kind, r.ref_id)] =
        byKey[objLogKey(r.period, r.kind, r.ref_id)];
      return;
    }

    if (!owner) {
      /*
        A SHARED TASK ROW. It is the only row an objective nobody is
        named on will ever have, and expandByOwner leaves such an
        objective under its own id - so this is the row it reads.

        On an objective that DOES have owners it is the history from
        before owner_id existed, and the expanded list has no entry
        under the plain id for it to be read from. Carried anyway: it
        costs one key, and dropping rows on the way through a reader is
        how a figure goes quietly wrong.
      */
      pairByKey[objLogKey(r.period, r.kind, r.ref_id)] =
        byKey[objLogKey(r.period, r.kind, r.ref_id)];
      return;
    }

    if (!owners[r.ref_id]) return;            /* not named on it any more */
    pairByKey[objLogKey(r.period, r.kind, pairId(r.ref_id, owner))] =
      byKey[objLogKey(r.period, r.kind, r.ref_id, owner)];
  });

  return { byKey: byKey, pairByKey: pairByKey, kept: kept, owners: owners,
           count: rows.length, owner: mine };
}


/**
 * One person's row on one of their objectives: their own, or the shared one
 * until they have one.
 *
 * It is what laying their squares over the shared ones comes to, asked about
 * anybody. So what an admin is shown of somebody is what that person sees on
 * their own Unique Roles tab.
 */
function rowOf(log, period, objectiveId, employeeId) {
  const { objLogKey, OBJ_KIND_TASK: TASK } = require('./objectives');
  return log.kept[objLogKey(period, TASK, objectiveId, employeeId)] ||
         log.kept[objLogKey(period, TASK, objectiveId)] || null;
}


/**
 * How the record stands, as one string. The same string twice is nothing
 * recorded in between, so a page that keeps itself up to date asks for this
 * and reads the rest only when it has moved.
 *
 * WHAT THE PORTAL COUNTS IS IN IT TOO: the RCAs, the documents and the day
 * the tickets were last uploaded.
 *
 * THE DAY IS IN IT, because a square turns red on its own at midnight with
 * nobody saving anything. Not through db.query, which prints every question
 * it is asked: this one is asked every few seconds, and eas.log is where a
 * fault has to be found.
 */
async function objStamp() {
  const r = (await db.pool.query(
    `SELECT count(*) AS n, coalesce(extract(epoch from max(at)), 0) AS at,
            (SELECT count(*) FROM obj_task_owner) AS named,
            (SELECT count(*) || '/' ||
                    coalesce(extract(epoch from max(created)), 0)
               FROM knowledge WHERE share_id LIKE 'R%') AS rcas,
            (SELECT count(*) || '/' || coalesce(extract(epoch from
                    greatest(max(updated), max(added_at))), 0)
               FROM learn) AS documents,
            (SELECT md5(string_agg(concat_ws('/', item_id, status, starts,
                                             due, done_at), ',' ORDER BY item_id))
               FROM work_item) AS work,
            (SELECT max(uploaded_at) FROM upload_run) AS tickets
       FROM obj_log`)).rows[0];
  const d = new Date();
  return [d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(),
          r.n, r.at, r.named, r.rcas, r.documents, r.work,
          r.tickets ? r.tickets.getTime() : 0].join('|');
}


/*
  ONE OBJECTIVE AND ONE PERSON, AS A SINGLE ID.

  objLogKey takes a ref and nothing else, so a pair has to arrive as one
  string. '#' because an objective id is letters, digits and hyphens -
  OJT-005 - and a '#' in one would be a different kind of problem.
*/
const PAIR = '#';

function pairId(objectiveId, employeeId) {
  return String(objectiveId) + PAIR + String(employeeId);
}

function splitPairId(id) {
  const at = String(id).indexOf(PAIR);
  return at === -1
    ? { objectiveId: String(id), employeeId: '' }
    : { objectiveId: String(id).slice(0, at),
        employeeId: String(id).slice(at + 1) };
}


/**
 * The department's task list: one entry per person per objective.
 *
 * Handed to objUniqueRolesScore and objProgressAll in place of the
 * ninety, so that each one counts 453 pieces of work rather than 96 -
 * without either of them being changed, and so still equivalent.
 *
 * An objective nobody is named on comes through once, under its own id,
 * exactly as it does today. A KPI is nobody's and comes through once too,
 * which matters because objUniqueRolesScore counts the KPIs separately.
 */
function expandByOwner(tasks, owners) {
  const out = [];
  (tasks || []).forEach(function (t) {
    const named = (owners || {})[t.id];
    if (!named || !named.length) { out.push(t); return; }
    named.forEach(function (who) {
      const copy = {};
      Object.keys(t).forEach(function (k) { copy[k] = t[k]; });
      copy.id = pairId(t.id, who);
      copy.ownerId = who;
      copy.objectiveId = t.id;
      out.push(copy);
    });
  });
  return out;
}


module.exports = { readObjPlan, readObjTasks, readObjLog, rowOf, objStamp,
                   timesOf, expandByOwner, pairId, splitPairId, PAIR };
