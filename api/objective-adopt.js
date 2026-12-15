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


/**
 * What this workbook would change. Writes nothing.
 */
async function look(text) {
  const parsed = book.parseRoles(text);
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const stored = await db.query(
    'SELECT ' + COLUMNS + ' FROM obj_task ORDER BY objective_id');
  const diff = book.compareRoles(parsed, stored);

  const roster = await db.query(
    'SELECT employee_id, full_name FROM team WHERE is_active = true');
  const known = await confirmedNames();
  const names = settle(
    roles.propose(namesInSheet(parsed.rows), roster, known.rows),
    known.notPeople);

  return {
    ok: true,
    read: parsed.rows.length,
    problems: parsed.problems,
    counts: { added: diff.added.length, changed: diff.changed.length,
              removed: diff.removed.length, same: diff.same },
    added: diff.added,
    changed: diff.changed,
    removed: diff.removed,
    names: names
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
async function adopt(text, who, expect) {
  const now = await look(text);
  if (!now.ok) return now;

  const want = expect || {};
  const same = ['added', 'changed', 'removed'].every(function (k) {
    return want[k] === undefined || Number(want[k]) === now.counts[k];
  });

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

  if (!same || !sameOnes) {
    return { ok: false, stale: true,
      error: 'The objectives have changed since you looked at that file. ' +
             'Nothing was written. Choose the file again to see what it ' +
             'would do now.',
      counts: now.counts,
      removed: now.removed };
  }

  const parsed = book.parseRoles(text);
  const rows = parsed.rows;
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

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
           by: who && who.id ? who.id : '' };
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


module.exports = { COLUMNS, values, namesInSheet, confirmedNames, settle,
                   look, adopt, nameIs, confirmMany, nameList };
