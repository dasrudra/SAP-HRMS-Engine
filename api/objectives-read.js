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
async function readObjLog(ownerId) {
  /*
    TAKEN FROM objectives.js AND NOT COPIED. These two characters are the
    marks string's whole alphabet; a second copy here would read as
    harmless and would be wrong the first time either changed.
  */
  const { objLogKey, OBJ_DONE: DONE, OBJ_PENDING: PENDING } =
    require('./objectives');
  const mine = String(ownerId === null || ownerId === undefined ? '' : ownerId).trim();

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
    AND A SECOND VIEW OF THE SAME ROWS, FOR THE DEPARTMENT.
    -----------------------------------------------------------------

    objAutoAll works out UNIQUE_ROLES, which scores a SMART milestone -
    and a SMART milestone is one shared square that everybody sees, so
    its figure has to be the department's and not whoever happens to be
    looking. Reading it off `byKey` would give every person a different
    value for one shared number.

    Reading it off the SHARED rows alone would be worse: it would be
    right today and then slowly freeze, because every tick made from
    here on goes to somebody's own square and the shared row stops
    moving. The milestone would sit at whatever it reached on the day
    this shipped, and nothing on screen would say why.

    So an objective's department figure is the AGGREGATE over the people
    named on it: a slot counts as done when EVERY one of them has marked
    it, because the objective is not done while one person's part is
    not. The time is the LAST of theirs, for the same reason.

    An objective nobody is named on keeps its shared row exactly as it
    is, which is what it does today.
  */
  const deptByKey = {};
  Object.keys(byKey).forEach(function (k) { deptByKey[k] = byKey[k]; });

  const owners = await db.query('SELECT objective_id, employee_id FROM obj_task_owner');
  const ownerCount = {};
  owners.forEach(function (o) {
    ownerCount[o.objective_id] = (ownerCount[o.objective_id] || 0) + 1;
  });

  /* every owned TASK row, gathered by objective and month */
  const gathered = {};
  rows.forEach(function (r) {
    const owner = String(r.owner_id || '');
    if (!owner) return;
    if (String(r.kind || '').toUpperCase() !== 'TASK') return;
    if (!ownerCount[r.ref_id]) return;      /* not named on it any more */
    const k = objLogKey(r.period, r.kind, r.ref_id);
    if (!gathered[k]) gathered[k] = [];
    gathered[k].push(byKey[objLogKey(r.period, r.kind, r.ref_id, owner)]);
  });

  Object.keys(gathered).forEach(function (k) {
    const mates = gathered[k];
    const ref = String(k.split('|')[2] || '');
    /*
      EVERYONE, NOT EVERYONE WHO HAS A ROW. A person who has never
      ticked has no row at all, and counting only the rows that exist
      would call an objective done because the one person who bothered
      finished it. So a short list is simply not complete.
    */
    if (mates.length < ownerCount[ref]) return deptMiss(k, mates, ownerCount[ref]);
    deptByKey[k] = combine(mates);
  });

  function deptMiss(k, mates, need) {
    /* some of them have never recorded anything: combine what there is
       against the full count, so the missing people read as not done. */
    deptByKey[k] = combine(mates, need);
  }

  function combine(mates, need) {
    const want = need === undefined ? mates.length : need;
    let marks = '';
    const markedAt = {};
    let longest = 0;
    mates.forEach(function (m) { longest = Math.max(longest, (m.marks || '').length); });

    for (let i = 0; i < longest; i++) {
      let all = mates.length >= want;
      let last = 0;
      mates.forEach(function (m) {
        if ((m.marks || '').charAt(i) !== DONE) all = false;
        const t = (m.markedAt || {})[String(i)];
        if (t > last) last = t;
      });
      marks += all ? DONE : PENDING;
      if (all && last) markedAt[String(i)] = last;
    }

    const first = mates[0] || {};
    return { period: first.period, kind: first.kind, ref: first.ref,
             marks: marks, value: null, status: '', note: '',
             by: '', byId: '', at: 0, history: [],
             markedAt: markedAt, notes: {} };
  }

  return { byKey: byKey, deptByKey: deptByKey, count: rows.length, owner: mine };
}


module.exports = { readObjPlan, readObjTasks, readObjLog };
