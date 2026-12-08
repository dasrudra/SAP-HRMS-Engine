/**
 * leave-store.js - reading and writing leave_tx.
 * ===========================================================================
 *
 * Everything that touches the database on behalf of the leave screen.
 * api/leave.js holds the arithmetic and knows nothing about PostgreSQL;
 * this file fetches rows, hands them to those rules, and writes what the
 * screen asks for. server.js is left with routes and status codes.
 *
 * WHY THE SPLIT IS WORTH A THIRD FILE: leave.js is 95 assertions' worth of
 * rules that can be tested in a quarter of a second with no server. The
 * moment a balance is worked out inside a SQL string, that stops being
 * true - and a SUM done in SQL and a SUM done in JavaScript are two places
 * for the half-day rule to disagree.
 *
 * So no aggregate arithmetic happens in SQL here. The queries fetch rows.
 */

'use strict';

const db = require('./db');
const leave = require('./leave');

/*
  db.query RETURNS THE ROWS, not the result object node-postgres hands back.
  So it is `out[0]` and `out.map(...)`, never `out.rows[0]` - which looks
  right, passes review, and throws "cannot read properties of undefined" on
  the first request.

  A client taken from the pool is the other way round: client.query() is
  node-postgres's own, so inside the transaction in add() it IS
  `done.rows[0].id`. Both appear in this file, a few lines apart, and that
  is the reason this note is here.
*/


/*
  ---------------------------------------------------------------------------
  THE ROSTER
  ---------------------------------------------------------------------------

  joining_date comes back as a Date from node-postgres, and leave.js reads
  either shape - but it is sliced to yyyy-mm-dd here, once, rather than in
  every caller. A Date carries a timezone and a date does not: the one bug
  this project has already paid for twice is a date moving a day when
  something treats it as a moment.
*/
const ROSTER_SQL = `
  SELECT employee_id,
         full_name,
         module,
         sub_department,
         designation,
         to_char(joining_date, 'YYYY-MM-DD') AS joined,
         is_active,
         photo_file_id
    FROM team
   WHERE employee_id IS NOT NULL
   ORDER BY full_name`;

async function people() {
  const out = await db.query(ROSTER_SQL);
  return out.map(function (r) {
    return {
      employee_id: r.employee_id,
      name: r.full_name,
      module: r.module || '',
      subDepartment: r.sub_department || '',
      designation: r.designation || '',
      joined: r.joined || '',          // '' when HR has not supplied one
      active: r.is_active !== false,
      photoFileId: r.photo_file_id || ''
    };
  });
}


/*
  ---------------------------------------------------------------------------
  THE ROWS
  ---------------------------------------------------------------------------

  A year is selected on date_from, which is the same column the workbook's
  SUMIFS filtered on:

      'Leave Transactions'!$C$2:$C$301, ">="&DATE(Dashboard!$C$3,1,1)
      'Leave Transactions'!$C$2:$C$301, "<"&DATE(Dashboard!$C$3+1,1,1)

  A range that starts in December and ends in January therefore belongs to
  December's year, whole. Splitting it across two years would be more
  precise and would mean no row could be shown, corrected or deleted as the
  single thing somebody asked for - and leave.yearOf() would stop agreeing
  with the database. The workbook made the same choice.
*/
const ROWS_SQL = `
  SELECT t.id,
         t.employee_id,
         to_char(t.date_from, 'YYYY-MM-DD') AS date_from,
         to_char(t.date_to,   'YYYY-MM-DD') AS date_to,
         t.leave_type,
         t.qty::float8 AS qty,
         t.status,
         t.remarks,
         t.batch_id,
         t.recorded_by,
         t.recorded_at,
         m.full_name AS name
    FROM leave_tx t
    LEFT JOIN team m ON m.employee_id = t.employee_id
   WHERE t.date_from >= make_date($1, 1, 1)
     AND t.date_from <  make_date($1 + 1, 1, 1)`;

/** Every row in a year, newest first - the ledger's order. */
async function rows(year) {
  const out = await db.query(
    ROWS_SQL + ' ORDER BY t.date_from DESC, t.id DESC', [Number(year)]);
  return out.map(shape);
}

/** One person's rows in a year, oldest first - a history reads forwards. */
async function rowsFor(employeeId, year) {
  const out = await db.query(
    ROWS_SQL + ' AND t.employee_id = $2 ORDER BY t.date_from, t.id',
    [Number(year), String(employeeId)]);
  return out.map(shape);
}

function shape(r) {
  return {
    id: Number(r.id),
    employee_id: r.employee_id,
    name: r.name || r.employee_id,
    date_from: r.date_from,
    date_to: r.date_to,                      // null for a single day
    leave_type: r.leave_type,
    qty: Number(r.qty),
    status: r.status,
    remarks: r.remarks || '',
    // bigint arrives as a string. Batch numbers are small, so Number is
    // safe, and null stays null rather than becoming 0 - see the column
    // comment in db/25-leave.sql for why that distinction matters.
    batch: r.batch_id === null ? null : Number(r.batch_id),
    recordedBy: r.recorded_by,
    recordedAt: r.recorded_at,
    unit: leave.unitOf(r.leave_type),
    typeName: leave.nameOf(r.leave_type)
  };
}


/*
  ---------------------------------------------------------------------------
  WHAT THE SCREENS ASK FOR
  ---------------------------------------------------------------------------
*/

/** One person's whole position, for the panel and for the popup. */
async function position(employeeId, year, extra) {
  const all = await people();
  const me = all.filter(function (p) {
    return String(p.employee_id) === String(employeeId);
  })[0];
  if (!me) return null;

  const mine = await rowsFor(employeeId, year);
  const pos = leave.position(me, mine, year, extra);

  return {
    person: {
      employeeId: me.employee_id,
      name: me.name,
      module: me.module,
      designation: me.designation,
      joined: me.joined,
      active: me.active,
      photoFileId: me.photoFileId
    },
    position: pos,
    rows: mine
  };
}

/**
 * The whole team's position in a year: what the summary graph is drawn
 * from, and the only place that loops over everybody.
 *
 * INACTIVE PEOPLE ARE LEFT OUT OF THE TOTALS and kept in `everyone`. Their
 * history is real and stays readable; counting a leaver's unused 16 days
 * in "days still available to the team" would be a figure that means
 * nothing. The workbook counts them, because its tiles are a COUNTA over
 * the whole Employees sheet - which is the one place its arithmetic is
 * arguably wrong rather than just different.
 */
async function summary(year) {
  const roster = await people();
  const all = await rows(year);

  const byPerson = {};
  all.forEach(function (r) {
    (byPerson[r.employee_id] = byPerson[r.employee_id] || []).push(r);
  });

  const everyone = roster
    .filter(function (p) { return Number(String(p.joined).slice(0, 4)) <= year || !p.joined; })
    .map(function (p) {
      return { person: p, position: leave.position(p, byPerson[p.employee_id] || [], year) };
    });

  const counted = everyone.filter(function (e) { return e.person.active; });

  /* the three allowances, team-wide */
  const allowances = leave.ALLOWANCE_TYPES.map(function (key) {
    let allowed = 0, spent = 0;
    counted.forEach(function (e) {
      const line = e.position.lines.filter(function (l) { return l.key === key; })[0];
      allowed += line.allowed;
      spent += line.spent;
    });
    return {
      key: key,
      name: leave.nameOf(key),
      allowed: leave.round1(allowed),
      spent: leave.round1(spent),
      left: leave.round1(allowed - spent),
      perPerson: leave.LIMIT[key]
    };
  });

  /* the four counted types, team-wide */
  const counters = leave.COUNTED_TYPES.map(function (key) {
    let total = 0;
    counted.forEach(function (e) {
      const c = e.position.counted.filter(function (x) { return x.key === key; })[0];
      total += c.total;
    });
    return { key: key, name: leave.nameOf(key), unit: leave.unitOf(key),
             total: leave.round1(total) };
  });

  /*
    MONTH BY MONTH, and a half-day is plotted WHERE IT IS CHARGED rather
    than where it was typed. Six half-days entered in June that spill into
    earned leave are earned-leave days in June, and drawing them as a
    fourth colour would be drawing a quantity that no balance on the page
    agrees with.

    Spread across that person's half-day rows in proportion to their size,
    because the spill is a property of the year and not of any one row -
    there is no honest way to say which particular half-day was the one
    that crossed the line.
  */
  const months = [];
  for (let m = 0; m < 12; m++) months.push({ EL: 0, CL: 0, SL: 0 });

  everyone.forEach(function (e) {
    if (!e.person.active) return;
    const use = e.position.usage;
    const mine = byPerson[e.person.employee_id] || [];
    mine.forEach(function (r) {
      if (r.status !== 'Approved') return;
      const mi = Number(String(r.date_from).slice(5, 7)) - 1;
      if (mi < 0 || mi > 11) return;
      if (r.leave_type === 'EL' || r.leave_type === 'CL' || r.leave_type === 'SL') {
        months[mi][r.leave_type] += r.qty;
      } else if (r.leave_type === 'HD' && use.halfDays > 0) {
        const share = (r.qty * 0.5) / use.halfDays;
        months[mi].CL += use.halfFromCasual * share;
        months[mi].EL += use.halfFromEarned * share;
      }
    });
  });

  months.forEach(function (m) {
    m.EL = leave.round1(m.EL); m.CL = leave.round1(m.CL); m.SL = leave.round1(m.SL);
    m.total = leave.round1(m.EL + m.CL + m.SL);
  });

  return {
    year: year,
    headcount: counted.length,
    inactive: everyone.length - counted.length,
    allowances: allowances,
    counters: counters,
    months: months,
    missingJoiningDate: everyone
      .filter(function (e) { return e.position.joiningDateMissing; })
      .map(function (e) { return { employeeId: e.person.employee_id, name: e.person.name }; }),
    people: everyone.map(function (e) {
      return {
        employeeId: e.person.employee_id,
        name: e.person.name,
        module: e.person.module,
        active: e.person.active,
        joined: e.person.joined,
        lines: e.position.lines,
        counted: e.position.counted,
        totals: e.position.totals,
        earnedNotYet: e.position.earnedNotYet,
        joiningDateMissing: e.position.joiningDateMissing
      };
    })
  };
}


/*
  ---------------------------------------------------------------------------
  WHAT THE BULK ENTRY WILL DO, BEFORE IT DOES IT
  ---------------------------------------------------------------------------

  The screen draws this while the form is being filled in. It is the same
  function the write uses to decide who to write for, so the preview cannot
  promise one thing and the write do another - which it did, in an earlier
  draft, for a directory row with no joining date.
*/
async function preview(entry) {
  const year = Number(String(entry.dateFrom || '').slice(0, 4));
  const roster = await people();

  /*
    ONE PERSON GOES THROUGH THE SAME FUNCTION, which is the point of it.
    The panel's "after this row" figure and the bulk preview's warnings are
    the same arithmetic over a list of one or a list of 36 - so the page
    never needs its own copy of the half-day rule to say what is about to
    happen, and the figure shown before the button is pressed cannot
    disagree with the figure shown after it.
  */
  const everybody = String(entry.employeeId || '*') === '*';
  const targets = everybody
    ? leave.bulkTargets(roster, entry.dateFrom, year)
    : roster.filter(function (p) {
        return String(p.employee_id) === String(entry.employeeId);
      });
  const skipped = everybody
    ? leave.bulkSkipped(roster, entry.dateFrom, year)
    : [];

  const qty = Number(entry.qty) || 0;
  const key = String(entry.leaveType || '');
  const approved = String(entry.status) === 'Approved';
  const after = {};

  /* who this pushes into earned leave, or past zero */
  const all = await rows(year);
  const byPerson = {};
  all.forEach(function (r) {
    (byPerson[r.employee_id] = byPerson[r.employee_id] || []).push(r);
  });

  const spills = [], negatives = [];
  if (approved && qty > 0) {
    targets.forEach(function (p) {
      const mine = byPerson[p.employee_id] || [];
      const was = leave.position(p, mine, year);
      const will = leave.position(p, mine, year, {
        employee_id: p.employee_id, date_from: entry.dateFrom,
        leave_type: key, qty: qty, status: 'Approved'
      });

      /*
        Kept for one person, dropped for 36. The panel wants the resulting
        figures; the bulk preview wants the two warnings and would be
        shipping thirty-six copies of a position nothing draws.
      */
      if (!everybody) {
        after[p.employee_id] = {
          lines: will.lines, counted: will.counted, totals: will.totals,
          usage: will.usage
        };
      }

      if (will.usage.halfFromEarned > was.usage.halfFromEarned) {
        spills.push({ employeeId: p.employee_id, name: p.name,
                      days: leave.round1(will.usage.halfFromEarned -
                                         was.usage.halfFromEarned) });
      }
      const wentUnder = will.lines.some(function (l, i) {
        return l.negative && !was.lines[i].negative;
      });
      if (wentUnder) negatives.push({ employeeId: p.employee_id, name: p.name });
    });
  }

  return {
    year: year,
    unit: leave.unitOf(key),
    typeName: leave.nameOf(key),
    qtyEach: qty,
    qtyTotal: leave.round1(qty * targets.length),
    targets: targets.map(function (p) {
      return { employeeId: p.employee_id, name: p.name, module: p.module };
    }),
    skipped: skipped.map(function (s) {
      return { employeeId: s.person.employee_id,
               name: s.person.name || s.person.employee_id, why: s.why };
    }),
    spills: spills,
    negatives: negatives,

    /* Keyed by employee id, and only ever holding one. See the note above. */
    after: after,
    forEverybody: everybody
  };
}


/*
  ---------------------------------------------------------------------------
  WRITING
  ---------------------------------------------------------------------------
*/
const INSERT_SQL = `
  INSERT INTO leave_tx (employee_id, date_from, date_to, leave_type, qty,
                        status, remarks, batch_id, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    RETURNING id`;

/**
 * One row, or one row per person when employeeId is '*'.
 *
 * ALL OR NOTHING. Thirty-six inserts in one transaction, because a
 * half-written festival is worse than either a written one or an unwritten
 * one: the ledger would show a batch, the batch would be short, and
 * nothing would say which eleven people were missed.
 */
async function add(entry, recordedBy) {
  const dateFrom = String(entry.dateFrom || '').slice(0, 10);
  const dateTo = entry.dateTo ? String(entry.dateTo).slice(0, 10) : null;
  const year = Number(dateFrom.slice(0, 4));
  const key = String(entry.leaveType || '');
  const qty = Number(entry.qty);
  const status = String(entry.status || 'Approved');
  const remarks = String(entry.remarks || '').slice(0, 500);
  const everybody = String(entry.employeeId) === '*';

  let targets;
  let skipped = [];

  if (everybody) {
    const roster = await people();
    targets = leave.bulkTargets(roster, dateFrom, year);
    skipped = leave.bulkSkipped(roster, dateFrom, year);
    if (!targets.length) {
      return { ok: false, error: 'Nobody on the directory was employed on ' +
        dateFrom + ', so there is nothing to record.' };
    }
  } else {
    const roster = await people();
    const one = roster.filter(function (p) {
      return String(p.employee_id) === String(entry.employeeId);
    })[0];
    if (!one) {
      return { ok: false, error: 'There is no directory entry for ' +
        String(entry.employeeId) + '.' };
    }
    targets = [one];
  }

  /*
    CHECKED HERE AS WELL AS IN THE DATABASE, and both are wanted. The CHECK
    constraints are the guarantee; problemWith() is the sentence somebody
    can read. A constraint violation reaching the screen says
    "leave_tx_qty_check", which is true and useless.
  */
  const problem = leave.problemWith({
    employee_id: targets[0].employee_id, date_from: dateFrom, date_to: dateTo,
    leave_type: key, qty: qty, status: status
  });
  if (problem) return { ok: false, error: problem };

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    let batchId = null;
    if (everybody) {
      const seq = await client.query("SELECT nextval('leave_batch_seq') AS n");
      batchId = Number(seq.rows[0].n);
    }

    const ids = [];
    for (const p of targets) {
      const done = await client.query(INSERT_SQL, [
        p.employee_id, dateFrom, dateTo, key, qty, status, remarks,
        batchId, String(recordedBy)
      ]);
      ids.push(Number(done.rows[0].id));
    }

    await client.query('COMMIT');

    return {
      ok: true,
      written: ids.length,
      ids: ids,
      batch: batchId,
      skipped: skipped.map(function (s) {
        return { employeeId: s.person.employee_id,
                 name: s.person.name || s.person.employee_id, why: s.why };
      })
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}


/**
 * One row, or a whole batch.
 *
 * Returns what was removed so the screen can say so. A delete that matched
 * nothing is reported as such rather than as a success, because the usual
 * cause is a stale page and the useful answer is "it was already gone".
 */
async function remove(what, by) {
  if (what && what.batch !== undefined && what.batch !== null && what.batch !== '') {
    const out = await db.query(
      'DELETE FROM leave_tx WHERE batch_id = $1 RETURNING id',
      [Number(what.batch)]);
    if (!out.length) {
      return { ok: false, error: 'That batch is not there any more - somebody ' +
        'may have removed it already. Reload the page.' };
    }
    console.log('  Deleted leave batch ' + what.batch + ' (' + out.length +
                ' rows) by ' + by);
    return { ok: true, removed: out.length, batch: Number(what.batch) };
  }

  const out = await db.query(
    'DELETE FROM leave_tx WHERE id = $1 RETURNING employee_id', [Number(what && what.id)]);
  if (!out.length) {
    return { ok: false, error: 'That row is not there any more - somebody may ' +
      'have removed it already. Reload the page.' };
  }
  console.log('  Deleted leave row ' + what.id + ' by ' + by);
  return { ok: true, removed: 1 };
}


/*
  ---------------------------------------------------------------------------
  WHO MAY OPEN THE SCREEN
  ---------------------------------------------------------------------------

  READ EVERY TIME, not carried in the token. db/25-leave.sql has the long
  note: leave carries names, dates and sickness, and unticking the box
  should take effect on the next page load rather than in eight hours when
  the token expires.
*/
async function hasAccess(employeeId) {
  const out = await db.query(
    'SELECT leave_access FROM account WHERE employee_id = $1',
    [String(employeeId)]);
  return !!(out[0] && out[0].leave_access);
}

/** Everyone who holds it, for the Accounts screen. */
async function accessList() {
  const out = await db.query(`
    SELECT a.employee_id, a.role, a.leave_access, t.full_name
      FROM account a
      LEFT JOIN team t ON t.employee_id = a.employee_id
     ORDER BY a.leave_access DESC, t.full_name`);
  return out.map(function (r) {
    return { employeeId: r.employee_id, name: r.full_name || r.employee_id,
             role: r.role, leaveAccess: !!r.leave_access };
  });
}

/** Grant or revoke. MASTER only, guarded in server.js. */
async function setAccess(employeeId, on) {
  const out = await db.query(
    'UPDATE account SET leave_access = $2 WHERE employee_id = $1 RETURNING employee_id',
    [String(employeeId), !!on]);
  if (!out.length) {
    return { ok: false, error: 'There is no account for ' + String(employeeId) + '.' };
  }
  return { ok: true, employeeId: String(employeeId), leaveAccess: !!on };
}


module.exports = {
  people: people,
  rows: rows,
  rowsFor: rowsFor,
  position: position,
  summary: summary,
  preview: preview,
  add: add,
  remove: remove,
  hasAccess: hasAccess,
  accessList: accessList,
  setAccess: setAccess
};
