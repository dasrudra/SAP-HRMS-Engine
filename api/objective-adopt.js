/**
 * objective-adopt.js - taking a workbook as the record of the unique roles.
 * ===========================================================================
 *
 * The Unique Roles sheet is maintained in Excel and changes often. This
 * takes a copy of that sheet and makes the system agree with it: what is
 * new is added, what differs is corrected, and what has gone is removed.
 *
 * TWO STEPS, NOT ONE, AND THE SAME SHAPE AS THE LEAVE CROSSCHECK.
 *
 *   look()   reads the file and says what WOULD change. Writes nothing.
 *   adopt()  does it, in one transaction.
 *
 * WHY look() CANNOT JUST BE PART OF adopt(). A workbook can be a filtered
 * copy, a half-finished export, or last quarter's file picked by mistake,
 * and all three look exactly like a legitimate file with a lot of removals
 * in it. There is no test that tells them apart. A person reading the list
 * is the test, so the list has to exist before anything is written.
 *
 * AND WHY adopt() RE-READS THE FILE AND CHECKS THE FIGURES AGAIN.
 *
 * The page could have been sitting open since yesterday. Somebody else may
 * have adopted a different workbook in between, or added an objective by
 * hand. The preview on screen would then describe a database that no longer
 * exists - and the one number that matters, how many objectives are about
 * to disappear, would be the stale one. So the client sends back the
 * figures it showed, and a mismatch is refused rather than applied.
 */

const db = require('./db');
const book = require('./objective-book');
const roles = require('./objective-roles');
const group = require('./objective-group');
const connect = require('./objective-connect');
const write = require('./objectives-write');


/*
  Every column the sheet owns. created_at is not here: it is when this
  system first saw the objective, which no workbook knows or should set.
*/
const COLUMNS =
  'objective_id, closing_objective, category, objective_name, grp, area, ' +
  'kpi, description, target, method, frequency, owner, owner_mg, ' +
  'tcodes_rmg, tcodes_mg, remarks';


/**
 * One parsed row as the sixteen values obj_task holds, in COLUMNS order.
 */
function values(r) {
  return [r.id, r.closing || '', r.category || '', r.name,
          r.group, r.area || '', r.kpi === true, r.description || '',
          r.target || '', r.method || '', r.frequency,
          r.owner || '', r.ownerMg || '', r.tcodesRmg || '',
          r.tcodesMg || '', r.remarks || ''];
}


/*
  namesInTasks reads the database's spelling - owner, owner_mg - because
  that is what it is normally handed. A parsed row calls the second one
  ownerMg, so the sheet's rows are lent the other spelling to be read.
*/
function namesInSheet(rows) {
  return roles.namesInTasks((rows || []).map(function (r) {
    return { owner: r.owner, owner_mg: r.ownerMg };
  }));
}


/**
 * What obj_person currently says, split into the two different answers.
 *
 *   rows       every row, as roles.propose() wants them
 *   notPeople  { shortName: note } - names somebody has decided are not
 *              an account at all
 *
 * A ROW WITH NO EMPLOYEE AND NO confirmed_at IS NEITHER. It is a name the
 * importer found and nobody has looked at yet, which is the to-do list.
 * Counting it as "not a person" would turn "we have not decided" into
 * "this is nobody", silently and permanently - and the name would drop
 * off the list that exists to get it decided.
 */
async function confirmedNames() {
  const rows = await db.query(
    'SELECT short_name, employee_id, confirmed_at, note FROM obj_person');
  const notPeople = {};
  rows.forEach(function (p) {
    if (!p.employee_id && p.confirmed_at) {
      notPeople[p.short_name] = p.note || '';
    }
  });
  return { rows: rows, notPeople: notPeople };
}


/*
  propose() answers about every name it is given, and a name somebody has
  already called a team is not a question any more. Moved out of
  `unresolved` and reported as what it is, so that what is left on the
  list is genuinely outstanding.
*/
function settle(p, notPeople) {
  const out = [];
  const unresolved = [];
  (p.unresolved || []).forEach(function (u) {
    if (Object.prototype.hasOwnProperty.call(notPeople, u.shortName)) {
      out.push({ shortName: u.shortName, note: notPeople[u.shortName] });
    } else {
      unresolved.push(u);
    }
  });
  return { resolved: p.resolved, unresolved: unresolved, notPeople: out };
}


/*
  Every column of obj_plan the SMART sheet has anything to say about.
  count_type, target, per, auto_source and owner are NOT here: see below.
*/
const PLAN_COLUMNS =
  'milestone_id, row_id, category, weight, objective, milestone, ' +
  'expected_outcome, count_type, target, per, owner, auto_source, ' +
  'details, tracked_by, source_note';


/**
 * How a milestone new to the system should be counted, read off its words.
 *
 * ONLY EVER APPLIED TO A MILESTONE BEING ADDED. One already on record
 * keeps the count type, target and per it has, whatever the sheet says,
 * because the sheet has no column for any of them - there is nothing to
 * disagree with, and overwriting them from prose would quietly change
 * every percentage on the dashboard.
 *
 * It is a reading of English, so it is shown on screen for every new
 * milestone before anything is written, and it can be corrected afterwards.
 */
function score(text, source) {
  const t = String(text || '');
  const src = String(source || '');

  let countType = 'NUMBER';
  let target = 1;
  let auto = '';

  /*
    A SOURCE THAT NAMES A NUMBER OF OBJECTIVES IS THE ONE THING HERE THAT
    IS NOT A GUESS. "96 Objective" against the first Operation milestone
    says in as many words that it is counted off the Unique Roles sheet,
    which is what auto_source UNIQUE_ROLES does and the only auto source
    the scorer has.

    "Selected Unique role" deliberately does NOT match. UNIQUE_ROLES counts
    every objective on the sheet; that milestone is about a chosen few, and
    scoring it off all ninety-six would read as done when it is not.
  */
  const objs = src.match(/\b(\d+)\s+objectives?\b/i);
  if (objs) {
    auto = 'UNIQUE_ROLES';
    target = Number(objs[1]);
  } else {
    /*
      A PERCENTAGE ANYWHERE IN THE SENTENCE, not only 100. "achieve at
      least 90% closure of inter-departmental action items" read as a
      count gives a target of ninety separate things to do, which is not
      the milestone and is not reachable.
    */
    const pc = t.match(/(\d+(?:\.\d+)?)\s*%/);
    if (pc) {
      countType = 'PERCENT';
      target = Number(pc[1]);
    } else {
      const m = t.match(/\bat least\s+(\d+)\b/i) ||
                t.match(/\b(?:conduct|complete|achieve|deliver|hold)\s+(\d+)\b/i) ||
                t.match(/\b(\d+)\s+(?:rca|document|session|meeting|review|initiative|report)/i);
      if (m) target = Number(m[1]);
    }
  }

  /*
    MONTHLY WINS OVER THE DATE RANGE WHERE BOTH ARE PRESENT. "Complete one
    team initiative each month from October 2026 to March 2027" names the
    period it runs over and is still one a month; reading it as one for the
    whole six months would score six times too generously.
  */
  let per = 'MONTH';
  if (/\b(?:every|each|per)\s+month\b|\bmonthly\b/i.test(t)) per = 'MONTH';
  else if (/\bquarter|\b(?:every|per|\/)\s*3\s*month/i.test(t)) per = 'QUARTER';
  else if (/\b\d\s*month\b|\boct-?\s*26\b|\bto\s+march\s+2027\b|\bperiod\b/i
             .test(t)) per = 'PERIOD';

  return { countType: countType, target: target, per: per, auto: auto };
}


/**
 * The next milestone id, and the row a category is filed under.
 *
 * The ids are OBJ-001 upward, which is what the Add milestone form mints,
 * so the two ways of adding one cannot collide.
 */
function nextIds(stored, added, lineRow) {
  let high = 0;
  let rowHigh = 0;
  (stored || []).forEach(function (s) {
    const n = Number(String(s.milestone_id).replace(/\D+/g, ''));
    if (n > high) high = n;
    const r = Number(String(s.row_id || '').replace(/\D+/g, ''));
    if (r > rowHigh) rowHigh = r;
  });

  const pad = function (n, w) {
    let out = String(n);
    while (out.length < w) out = '0' + out;
    return out;
  };

  /*
    ONE ROW OF THE SHEET IS ONE ROW OF THE PLAN, keyed on the line it came
    from and not on its category - see compareSmart for why that
    distinction is the difference between a plan that adds up to a hundred
    and one that adds up to eighty-five.

    A line with a milestone already on record joins that row. A line that
    is new throughout gets a new row, once, however many milestones are
    on it.
  */
  const rowOf = Object.assign({}, lineRow || {});

  return (added || []).map(function (a) {
    const line = String(a.line);
    if (!rowOf[line]) { rowHigh++; rowOf[line] = 'OBJ-R' + pad(rowHigh, 2); }
    high++;
    return Object.assign({}, a, score(a.text, a.source),
      { id: 'OBJ-' + pad(high, 3), rowId: rowOf[line] });
  });
}


/** What is on record and stays, as this workbook would leave it. */
function staying(stored, diff) {
  const gone = {};
  diff.removed.forEach(function (r) { gone[r.id] = true; });
  const now = {};
  diff.changed.forEach(function (c) {
    now[c.id] = {};
    c.fields.forEach(function (f) { now[c.id][f.field] = f.to; });
  });
  return stored.filter(function (s) { return !gone[s.milestone_id]; })
    .map(function (s) {
      return Object.assign({
        id: s.milestone_id, category: s.category, objective: s.objective,
        milestone: s.milestone,
        countType: s.count_type, target: s.target, per: s.per,
        auto: s.auto_source
      }, now[s.milestone_id]);
    });
}


/**
 * What the SMART half of the workbook would change. Writes nothing.
 * Returns null when the workbook has no SMART sheet in it.
 */
async function smartLook(smartText, trackText) {
  if (!smartText) return null;

  const parsed = book.parseSmart(smartText);
  if (!parsed.ok) return { ok: false, error: parsed.error };

  let track = { placed: {}, unplaced: [] };
  if (trackText) {
    const t = book.parseTrack(trackText);
    if (t.ok) track = book.trackOver(t, parsed);
  }

  const stored = await db.query(
    'SELECT ' + PLAN_COLUMNS + ' FROM obj_plan ORDER BY milestone_id');
  const diff = book.compareSmart(parsed, stored, track.placed);
  const stay = staying(stored, diff);
  let added = nextIds(stored, diff.added, diff.lineRow);
  const counted = group.countJoining(stay, added);
  added = added.map(function (a) {
    return Object.assign({}, a, counted[a.id]); });

  /*
    A MILESTONE GOES AND ITS OBJECTIVE STAYS. The months belong to the
    objective, so they stay with it: worked out here, once, because the
    preview says which ones and writeSmart does it from the same list.
  */
  const moves = group.moved(
    stored.map(function (s) {
      return { id: s.milestone_id, category: s.category,
               objective: s.objective, milestone: s.milestone };
    }), stay.concat(added.map(function (a) {
      return Object.assign({ milestone: a.text }, a); })), connect.places);
  const type = {};
  stored.forEach(function (s) { type[s.milestone_id] = s.count_type; });
  added.forEach(function (a) { type[a.id] = a.countType; });
  const moving = {};
  moves.forEach(function (m) {
    m.from.forEach(function (id) { moving[id] = true; });
    m.alike = m.from.filter(function (id) { return type[id] === type[m.to]; });
  });

  return {
    ok: true,
    read: parsed.rows.length,
    /* how many objectives those milestones make, counted the way the
       screen counts them, so the preview and the tab say one number */
    objectives: group.objectivesOf(parsed.rows.map(function (r) {
      return { id: r.key, category: r.category, objective: r.objective };
    })).length,
    problems: parsed.problems,
    counts: { added: diff.added.length, changed: diff.changed.length,
              removed: diff.removed.length, same: diff.same },
    added: added,
    changed: diff.changed,
    removed: diff.removed.map(function (r) {
      return Object.assign({ monthsStay: Boolean(moving[r.id]) }, r);
    }),
    moves: moves,
    track: { placed: Object.keys(track.placed).length,
             unplaced: track.unplaced }
  };
}


/** The rows under the ids their roles already have. See align(). */
async function aligned(rows, stored) {
  const used = await db.query(
    "SELECT DISTINCT ref_id FROM obj_log WHERE kind = 'TASK'");
  return book.align(rows, stored, used.map(function (r) { return r.ref_id; }));
}


/**
 * What this workbook would change. Writes nothing.
 *
 * `sheets` is { roles, smart, track }; a bare string is the roles sheet,
 * which is what the page sent before the SMART sheet was read as well.
 */
async function look(sheets) {
  const given = typeof sheets === 'string' ? { roles: sheets } : (sheets || {});
  const text = given.roles;
  const smart = await smartLook(given.smart, given.track);
  if (!text) {
    if (smart && smart.ok) return { ok: true, rolesOnly: false, smart: smart };
    if (smart) return smart;
    return { ok: false,
      error: 'There is no sheet in that workbook this can read.' };
  }
  const parsed = book.parseRoles(text);
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const stored = await db.query(
    'SELECT ' + COLUMNS + ' FROM obj_task ORDER BY objective_id');
  parsed.rows = await aligned(parsed.rows, stored);
  const diff = book.compareRoles(parsed, stored);

  const roster = await db.query(
    'SELECT employee_id, full_name FROM team WHERE is_active = true');
  const known = await confirmedNames();
  const names = settle(
    roles.propose(namesInSheet(parsed.rows), roster, known.rows),
    known.notPeople);

  /*
    AND WHO THERE IS TO CHOOSE FROM.

    A name the matcher cannot place is not always a name nobody has.
    "Mamun" is a whole word of "Md. Abdullah Al Mamun" and only the start
    of "Mohammad Mamunur Rashid", so it matches the first and the second
    is invisible to it - and the first is already taken by "Al Mamun". A
    matcher that reached for the second on a prefix would also make
    "Marsh" into "Marshal", which is somebody else's objectives.

    So the matcher stays strict and the directory comes with the answer,
    for a person to pick from. The card is admin-only and the list is
    already in hand here, so this costs nothing and saves a screen that
    can only say no.
  */
  names.directory = roster.map(function (p) {
    return { employeeId: p.employee_id, fullName: p.full_name };
  }).sort(function (a, b) {
    return a.fullName < b.fullName ? -1 : a.fullName > b.fullName ? 1 : 0;
  });

  /*
    AND WHETHER A MILESTONE IS STILL COUNTING TO THE OLD NUMBER.

    One SMART milestone is scored UNIQUE_ROLES: its target is how many
    unique roles the department has, and it was read off the tracking
    sheet's "96 objectives" when the milestone was first added. Shorten
    the roles sheet to sixty and that milestone keeps asking for
    ninety-six - so a department that has done all sixty reads 62%, on a
    dashboard, with nothing anywhere saying why.

    IT IS NOT CHANGED HERE. An upload never touches how a milestone
    already on record is counted - that rule is what makes it safe to
    upload a corrected sheet at all. It is reported, and the card's own
    "How it is counted" button changes it in one press.

    Not for one of the thirteen. That is measured as a percentage of the
    roles there are, however many, and has no such number to go stale.
  */
  const after = stored.length + diff.added.length - diff.removed.length;
  const auto = await db.query(
    "SELECT milestone_id, target, milestone FROM obj_plan " +
    "WHERE auto_source = 'UNIQUE_ROLES' ORDER BY milestone_id");
  const retarget = auto
    .filter(function (m) {
      return Number(m.target) !== after && !connect.isCounted(m); })
    .map(function (m) {
      return { id: m.milestone_id, was: Number(m.target), now: after,
               text: m.milestone };
    });

  return {
    ok: true,
    read: parsed.rows.length,
    problems: parsed.problems,
    counts: { added: diff.added.length, changed: diff.changed.length,
              removed: diff.removed.length, same: diff.same },
    added: diff.added,
    changed: diff.changed,
    removed: diff.removed,
    names: names,
    retarget: retarget,
    smart: smart
  };
}


/**
 * Make the system agree with the workbook.
 *
 * `expect` is what look() showed the person: { added, changed, removed }.
 * Every one has to still be true or nothing happens.
 *
 * WHAT HAPPENS TO AN OBJECTIVE THAT HAS GONE FROM THE SHEET.
 *
 * The obj_task row is deleted, and obj_task_owner follows it - that table
 * is a derived join and is rebuilt from scratch at the end of this anyway.
 *
 * ITS obj_log ROWS ARE LEFT WHERE THEY ARE. They are the record of work
 * that was actually done, which did not stop having happened because the
 * objective was retired, and nothing points at obj_task to drag them out.
 * If the objective comes back in a later workbook - renamed, moved between
 * groups, restored after being dropped by mistake - its history is still
 * under the same id and comes back with it. Deleting them would make an
 * accidental upload unrecoverable, which is the one outcome worth ruling
 * out completely.
 */
async function adopt(sheets, who, expect) {
  const given = typeof sheets === 'string' ? { roles: sheets } : (sheets || {});
  const now = await look(given);
  if (!now.ok) return now;

  const want = expect || {};
  const same = now.counts === undefined ||
    ['added', 'changed', 'removed'].every(function (k) {
      return want[k] === undefined || Number(want[k]) === now.counts[k];
    });

  /*
    AND THE SMART HALF IS CHECKED THE SAME WAY, for the same reason: the
    page may have been open since yesterday. A milestone added by hand in
    between would change what "4 new" means, and nothing on screen would
    say so.
  */
  const wantSmart = want.smart || {};
  const haveSmart = (now.smart && now.smart.ok) ? now.smart.counts : null;
  const sameSmart = !haveSmart ||
    ['added', 'changed', 'removed'].every(function (k) {
      return wantSmart[k] === undefined || Number(wantSmart[k]) === haveSmart[k];
    });

  /*
    AND WHICH MILESTONES GO, BY NAME, for the reason given above: a
    removal is the one difference here that uploading the file again
    cannot put back. The SMART half deletes now, so it earns the same
    check the unique-roles half has.
  */
  const smartOnes = !Array.isArray(wantSmart.removedIds) || !haveSmart ||
    (wantSmart.removedIds.length === now.smart.removed.length &&
     wantSmart.removedIds.slice().sort().join(',') ===
       now.smart.removed.map(function (r) { return r.id; }).sort().join(','));

  /*
    AND WHICH ONES GO, NOT ONLY HOW MANY.

    Counts alone let one removal be swapped for another: the preview
    said OJT-042 would go, somebody else adopted a different workbook in
    between, and now it is OJT-077 that is about to - one removal either
    way, so the figures agree and the list the person actually read was
    about something else. Every other difference here can be put back by
    uploading the file again; this one cannot, so it is the one worth
    checking by name.

    Only when the client sends the list. An older page sends counts
    alone and still gets the count check, which is what it was given.
  */
  const sameOnes = !Array.isArray(want.removedIds) ||
    (want.removedIds.length === now.removed.length &&
     want.removedIds.slice().sort().join(',') ===
       now.removed.map(function (r) { return r.id; }).sort().join(','));

  if (!same || !sameOnes || !sameSmart || !smartOnes) {
    return { ok: false, stale: true,
      error: 'The objectives have changed since you looked at that file. ' +
             'Nothing was written. Choose the file again to see what it ' +
             'would do now.',
      counts: now.counts,
      removed: now.removed };
  }

  const text = given.roles;
  const parsed = text ? book.parseRoles(text) : { rows: [] };
  const rows = !parsed.rows.length ? [] : await aligned(parsed.rows,
    await db.query('SELECT ' + COLUMNS + ' FROM obj_task ORDER BY objective_id'));
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    await writeSmart(client, now.smart);

    /*
      A workbook with a SMART sheet and no Unique Roles sheet in it is a
      legitimate thing to upload, and there is nothing after this for it
      to do. `finally` releases the client; releasing it here as well
      throws on the second call and loses the reply to a write that has
      already been committed.
    */
    if (!rows.length) {
      await client.query('COMMIT');
      return { ok: true, counts: now.counts, written: 0, removed: [],
               owners: 0, problems: now.problems, names: now.names,
               smart: now.smart, by: who && who.id ? who.id : '' };
    }

    /*
      ONE STATEMENT FOR ALL OF THEM, added AND changed TOGETHER.

      Which of the two a row is was decided by look(), and is worth
      reporting; it is not worth two code paths. ON CONFLICT DO UPDATE
      writes the row that is there and inserts the one that is not, and
      an unchanged row is rewritten with what it already holds.
    */
    const cols = COLUMNS.split(', ');
    const sets = cols.slice(1).map(function (c) {
      return c + ' = EXCLUDED.' + c;
    }).join(', ');
    const holes = [];
    const flat = [];
    rows.forEach(function (r, i) {
      const base = i * cols.length;
      holes.push('(' + cols.map(function (_, j) {
        return '$' + (base + j + 1);
      }).join(', ') + ')');
      values(r).forEach(function (v) { flat.push(v); });
    });

    await client.query(
      'INSERT INTO obj_task (' + COLUMNS + ') VALUES ' + holes.join(', ') +
      ' ON CONFLICT (objective_id) DO UPDATE SET ' + sets, flat);

    const gone = now.removed.map(function (r) { return r.id; });
    if (gone.length) {
      await client.query(
        'DELETE FROM obj_task WHERE objective_id = ANY($1)', [gone]);
    }

    /*
      NAMES THE SHEET CARRIES THAT NOBODY HAS PLACED YET GET A ROW WITH NO
      EMPLOYEE ON IT, so they appear on the to-do list rather than having
      to be noticed. An existing row is never touched: it may be somebody's
      confirmed answer, and ON CONFLICT DO NOTHING is the difference
      between adding to that list and overwriting it.
    */
    const seen = namesInSheet(rows);
    if (seen.length) {
      await client.query(
        'INSERT INTO obj_person (short_name) ' +
        'SELECT * FROM unnest($1::text[]) ON CONFLICT (short_name) DO NOTHING',
        [seen]);
    }

    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  /*
    AND THE JOIN IS REBUILT AFTERWARDS, OUTSIDE THE TRANSACTION. The
    responsible columns have just changed, so who is named on what has
    changed with them. rebuildOwners empties the table and fills it again
    from obj_task and obj_person, which is the only way it is ever written.
  */
  const built = await roles.rebuildOwners();

  return { ok: true, counts: now.counts, written: rows.length,
           removed: now.removed, owners: built,
           problems: now.problems, names: now.names,
           smart: now.smart,
           by: who && who.id ? who.id : '' };
}


/**
 * The SMART half, inside the caller's transaction.
 *
 * TWO STATEMENTS, NOT ONE, BECAUSE THE TWO HALVES ARE NOT THE SAME WRITE.
 *
 * An added milestone is a whole row, scoring and all. A changed one is a
 * correction to the five or seven things the sheet knows about - and
 * nothing else, which is the whole point. Doing both with one upsert
 * would mean naming count_type, target and per in the UPDATE, and the
 * value named would be the one derived from prose. Every percentage on
 * the dashboard would then move, every upload, without being mentioned.
 */
async function writeSmart(client, smart) {
  if (!smart || !smart.ok) return;

  for (let i = 0; i < smart.added.length; i++) {
    const a = smart.added[i];
    await client.query(
      'INSERT INTO obj_plan (milestone_id, row_id, category, weight, ' +
      'objective, milestone, expected_outcome, count_type, target, per, ' +
      'owner, auto_source, details, tracked_by, source_note) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ' +
      'ON CONFLICT (milestone_id) DO NOTHING',
      [a.id, a.rowId, a.category, a.weight === '' ? null : Number(a.weight),
       a.objective || '', a.text, a.outcome || '',
       a.countType, a.target, a.per, '', a.auto || '',
       a.details || '', a.trackedBy || '', a.source || '']);
  }

  for (let i = 0; i < smart.changed.length; i++) {
    const c = smart.changed[i];
    const col = { category: 'category', objective: 'objective',
                  details: 'details', weight: 'weight',
                  outcome: 'expected_outcome', trackedBy: 'tracked_by',
                  source: 'source_note' };
    const sets = [];
    const vals = [c.id];
    c.fields.forEach(function (f) {
      if (!col[f.field]) return;
      vals.push(f.field === 'weight' ? (f.to === '' ? null : Number(f.to))
                                     : f.to);
      sets.push(col[f.field] + ' = $' + vals.length);
    });
    if (!sets.length) continue;
    await client.query(
      'UPDATE obj_plan SET ' + sets.join(', ') + ' WHERE milestone_id = $1',
      vals);
  }

  /*
    AND WHAT IS NOT IN THE SHEET ANY MORE GOES, with its progress.

    The sheet is the whole plan for the period, not a list of additions
    to it. Shortening the quarter from thirty-three milestones to
    seventeen left the other sixteen on screen with no way to retire
    them, because this half of the file only ever added and corrected
    while the unique-roles half replaced.

    THE LOG ROWS GO WITH THEM, and that is not tidying. Milestone ids
    are handed out by counting up from the highest one on record, so
    deleting OBJ-030..033 lowers the ceiling and the next milestone
    added becomes OBJ-030 - which would silently inherit the ticks of a
    milestone retired a quarter ago. A deleted milestone has no
    progress to keep, and keeping it is how a figure goes quietly
    wrong.
  */
  const gone = (smart.removed || []).map(function (r) { return r.id; });
  /*
    EXCEPT THE MONTHS OF AN OBJECTIVE THAT IS STILL IN THE FILE. One of its
    milestones was reworded or dropped, and the months are kept under the
    first of them - so without this, putting a comma right in that one line
    would empty six months of the objective it belongs to.
  */
  for (let i = 0; i < smart.moves.length; i++) {
    const m = smart.moves[i];
    await write.moveObjLog(client, m.to, m.from, m.alike);
  }
  if (gone.length) {
    await client.query(
      "DELETE FROM obj_log WHERE kind = 'PLAN' AND ref_id = ANY($1)", [gone]);
    await client.query(
      'DELETE FROM obj_plan WHERE milestone_id = ANY($1)', [gone]);
  }
}


/**
 * Say who a short name is, or say it is not a person at all.
 *
 * employeeId null, with somebody's name against it, is the second answer:
 * the sheet's Responsible Person column holds team names on some rows -
 * "SAP Support Team", "ITSM Support Team" - and those are not accounts and
 * never will be. Recorded rather than left on the list forever, so that
 * what is left on the list is genuinely outstanding.
 */
async function nameIs(shortName, employeeId, who, note) {
  const name = String(shortName === undefined ? '' : shortName).trim();
  if (!name) return { ok: false, error: 'No name was given.' };

  const id = employeeId ? String(employeeId).trim() : null;

  if (id) {
    const known = await db.query(
      'SELECT employee_id FROM team WHERE employee_id = $1', [id]);
    if (!known.length) {
      return { ok: false, error: 'There is nobody with the id ' + id + '.' };
    }
    /*
      TWO NAMES MUST NEVER POINT AT ONE PERSON. The partial unique index in
      31-objective-roles.sql refuses it, but a constraint violation reaches
      the screen as a sentence nobody can act on. Asked plainly instead, so
      the answer can name the other one.
    */
    const taken = await db.query(
      'SELECT short_name FROM obj_person WHERE employee_id = $1 ' +
      'AND short_name <> $2', [id, name]);
    if (taken.length) {
      return { ok: false,
        error: 'That person is already "' + taken[0].short_name +
               '". One person, one name in the sheet - change that one ' +
               'first if this is the right one.' };
    }
  }

  await db.query(
    'INSERT INTO obj_person (short_name, employee_id, confirmed_by, ' +
    '                        confirmed_at, note) ' +
    'VALUES ($1, $2, $3, now(), $4) ' +
    'ON CONFLICT (short_name) DO UPDATE SET employee_id = EXCLUDED.employee_id, ' +
    '  confirmed_by = EXCLUDED.confirmed_by, confirmed_at = now(), ' +
    '  note = EXCLUDED.note',
    [name, id, who && who.id ? who.id : '', note || null]);

  const built = await roles.rebuildOwners();
  return { ok: true, shortName: name, employeeId: id, owners: built };
}


/**
 * Confirm a list of matches in one go.
 *
 * WHY THIS EXISTS AND IS NOT JUST nameIs() CALLED THIRTY-SEVEN TIMES BY
 * THE PAGE.
 *
 * Adopting a workbook names nobody: a proposal is not a confirmation,
 * and who may read whose objectives is not a thing to guess at. But the
 * first workbook carries thirty-seven names, and a screen that answers
 * "nobody can see anything yet, press this button thirty-seven times"
 * is one somebody abandons halfway - leaving a system where most
 * objectives are admin-only and nothing says why.
 *
 * So the matches are listed and taken together. A person still reads
 * them and still says yes; they say it once. Each one goes through the
 * same checks nameIs makes, and one that fails is REPORTED rather than
 * taking the rest down with it - a single disagreement in a list of
 * thirty-seven must not mean none of them are placed.
 */
async function confirmMany(pairs, who) {
  const done = [];
  const refused = [];

  for (let i = 0; i < (pairs || []).length; i++) {
    const one = pairs[i] || {};
    const r = await nameIs(one.short_name, one.employee_id, who, one.note);
    if (r.ok) done.push({ shortName: r.shortName, employeeId: r.employeeId });
    else refused.push({ shortName: one.short_name, why: r.error });
  }

  /*
    REBUILT ONCE AT THE END, NOT AFTER EACH ONE. nameIs rebuilds the
    whole join every time it is called, which is right when somebody
    answers one question and wasteful thirty-seven times over. The last
    one leaves it correct either way; this is only about not doing it
    thirty-six times for nothing.
  */
  const built = await roles.rebuildOwners();
  return { ok: true, done: done, refused: refused, owners: built };
}


/**
 * The to-do list: every name the sheet carries, and where it stands.
 */
async function nameList() {
  const tasks = await db.query('SELECT owner, owner_mg FROM obj_task');
  const seen = roles.namesInTasks(tasks);
  const roster = await db.query(
    'SELECT employee_id, full_name FROM team WHERE is_active = true');
  const known = await confirmedNames();
  const p = settle(roles.propose(seen, roster, known.rows), known.notPeople);

  return { resolved: p.resolved, unresolved: p.unresolved,
           notPeople: p.notPeople, roster: roster };
}


module.exports = { COLUMNS, PLAN_COLUMNS, score, nextIds, smartLook,
                   writeSmart,
                   values, namesInSheet, confirmedNames, settle,
                   look, adopt, nameIs, confirmMany, nameList };
