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
           expected_outcome, count_type, target, per, owner, auto_source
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
 */
async function readObjTasks() {
  const rows = await db.query(`
    SELECT objective_id, category, objective_name, grp, area, kpi,
           description, target, method, frequency, owner, remarks
      FROM obj_task
     ORDER BY objective_id`);

  const groups = [];
  const tasks = rows.map(function (r) {
    if (groups.indexOf(r.grp) === -1) groups.push(r.grp);
    return {
      id: r.objective_id,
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
      remarks: r.remarks || ''
    };
  });

  return { tasks: tasks, count: tasks.length, groups: groups,
           filled: tasks.length > 0 };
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
 */
async function readObjLog(ownerId, coverFor) {
  /*
    TAKEN FROM objectives.js AND NOT COPIED. These two characters are the
    marks string's whole alphabet; a second copy here would read as
    harmless and would be wrong the first time either changed.
  */
  const { objLogKey, OBJ_DONE: DONE, OBJ_PENDING: PENDING } =
    require('./objectives');
  const mine = String(ownerId === null || ownerId === undefined ? '' : ownerId).trim();
  const held = (coverFor || []).map(function (x) { return String(x || '').trim(); })
                               .filter(function (x) { return x && x !== mine; });

  const rows = await db.query(`
    SELECT period, kind, ref_id, owner_id, marks, value, status, note,
           by_name, by_id, at, history, marked_at, notes
      FROM obj_log`);

  const byKey = {};
  rows.forEach(function (r) {
    const markedAt = {};
    Object.keys(r.marked_at || {}).forEach(function (k) {
      const n = Number(r.marked_at[k]);
      if (n > 0) markedAt[String(Number(k))] = n;
    });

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
      markedAt: markedAt,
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
    each person's row individually.
  */
  /*
    AND AN ABSENT PERSON'S SQUARES COME FIRST, SO THEIR OWN WIN.

    Somebody holding another person's roles has to SEE the square their
    press lands in. On an objective only the absent person is named on
    they have no row of their own, so without this they would be shown
    the shared row - blank - press it, and watch the mark appear
    nowhere. The press would be recorded correctly and the screen would
    say it had not been.

    Laid down before their own, so that on an objective BOTH are named on
    - which is the common case, OJT-005 among them - what they see is
    their own square and not the one they are also marking. Theirs is the
    one the page is drawing.
  */
  if (held.length) {
    const want = {};
    held.forEach(function (h) { want[h] = true; });
    rows.forEach(function (r) {
      if (!want[String(r.owner_id || '')]) return;
      const theirs = objLogKey(r.period, r.kind, r.ref_id, String(r.owner_id));
      const shared = objLogKey(r.period, r.kind, r.ref_id);
      if (byKey[theirs]) byKey[shared] = byKey[theirs];
    });
  }

  if (mine) {
    rows.forEach(function (r) {
      if (String(r.owner_id || '') !== mine) return;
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
  const owners = {};
  (await db.query(
    `SELECT o.objective_id, o.employee_id
       FROM obj_task_owner o ORDER BY o.objective_id, o.employee_id`))
    .forEach(function (o) {
      if (!owners[o.objective_id]) owners[o.objective_id] = [];
      owners[o.objective_id].push(o.employee_id);
    });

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

  return { byKey: byKey, pairByKey: pairByKey, owners: owners,
           count: rows.length, owner: mine };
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


module.exports = { readObjPlan, readObjTasks, readObjLog,
                   expandByOwner, pairId, splitPairId, PAIR };
