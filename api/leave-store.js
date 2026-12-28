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
  const [out, worked, el] = await Promise.all([
    db.query(ROSTER_SQL), workdayRows(),
    db.query('SELECT employee_id, year, days::float8 AS days FROM leave_el')]);
  const known = {};
  el.forEach(function (r) {
    (known[r.employee_id] = known[r.employee_id] || {})[r.year] = r.days;
  });
  return out.map(function (r) {
    const workdays = {};
    (worked[r.employee_id] || []).forEach(function (w) {
      const y = Number(w.to.slice(0, 4));
      workdays[y] = (workdays[y] || 0) + w.days;
    });
    return {
      workdays: workdays,              // { 2026: 261 }, for earned leave
      elKnown: known[r.employee_id] || {},   // { 2026: 1 }, set and not summed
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


/** The workday figures that stand, by employee - see leave.standing(). */
async function workdayRows() {
  const by = {};
  (await db.query(`
    SELECT id::int AS id, employee_id, days::float8 AS days,
           to_char(date_from, 'YYYY-MM-DD') AS "from",
           to_char(date_to,   'YYYY-MM-DD') AS "to"
      FROM leave_workday WHERE undone_at IS NULL`)).forEach(function (r) {
    (by[r.employee_id] = by[r.employee_id] || []).push(r);
  });
  Object.keys(by).forEach(function (id) { by[id] = leave.standing(by[id]); });
  return by;
}

/**
 * Why a file for this period cannot be taken, or ''.
 *
 * A file gives one total for its whole period. Once January to November is in
 * as one figure, a file for November alone cannot be put in place of part of
 * it, and would either be counted twice or wipe the other ten months.
 */
async function periodClash(period) {
  const by = await workdayRows();
  for (const id of Object.keys(by)) {
    const hit = by[id].filter(function (w) {
      return w.from <= period.to && w.to >= period.from &&
             !(w.from >= period.from && w.to <= period.to);
    })[0];
    if (hit) {
      return 'That file covers ' + period.from + ' to ' + period.to +
        ', and ' + hit.from + ' to ' + hit.to + ' is already recorded as ' +
        'one total. Upload a file for the whole of ' + hit.from + ' to ' +
        hit.to + ' or longer, or one for the days after it.';
    }
  }
  return '';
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
         t.undone_at,
         t.undone_by,
         m.full_name AS name,
         /*
           THE ATTACHMENT'S LABEL, NEVER ITS BYTES.

           Every list on every screen runs through this query, and one
           3 MB certificate joined into a 36-row festival batch would put
           108 MB through the JSON encoder to draw 36 paper-clips. The
           bytes are fetched one at a time, by fileBytes(), when somebody
           actually clicks one.
         */
         t.file_id,
         f.name AS file_name,
         f.mime AS file_mime,
         f.size AS file_size
    FROM leave_tx t
    LEFT JOIN team m ON m.employee_id = t.employee_id
    LEFT JOIN leave_file f ON f.file_id = t.file_id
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
    /*
      null when the row counts, an object when it does not. Same shape as
      .file above and for the same reason: every screen writes
      `if (row.undone)` and none of them has to know which columns say so.
    */
    undone: r.undone_at ? { by: r.undone_by || '', at: r.undone_at } : null,
    unit: leave.unitOf(r.leave_type),
    typeName: leave.nameOf(r.leave_type),
    /*
      null rather than an empty object when there is nothing attached, so
      every screen can write `if (row.file)` and none of them has to know
      that an absent attachment is a row of nulls from a LEFT JOIN.
    */
    file: r.file_id === null || r.file_id === undefined ? null : {
      id: Number(r.file_id),
      name: r.file_name || 'attachment',
      mime: r.file_mime || 'application/octet-stream',
      size: Number(r.file_size) || 0
    }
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
    let allowed = 0, spent = 0, known = true;
    counted.forEach(function (e) {
      const line = e.position.lines.filter(function (l) { return l.key === key; })[0];
      if (line.allowed === null) known = false;
      allowed += line.allowed;
      spent += line.spent;
    });
    return {
      key: key,
      name: leave.nameOf(key),
      allowed: known ? leave.round1(allowed) : null,
      spent: leave.round1(spent),
      left: known ? leave.round1(allowed - spent) : null,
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
    return { key: key, name: leave.nameOf(key), short: leave.shortOf(key),
             unit: leave.unitOf(key), total: leave.round1(total) };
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
      /* the same one rule the balances use - see leave.js counts() */
      if (!leave.counts(r)) return;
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
    people: everyone.map(function (e) {
      return {
        employeeId: e.person.employee_id,
        name: e.person.name,
        module: e.person.module,
        active: e.person.active,
        joined: e.person.joined,
        lines: e.position.lines,
        counted: e.position.counted,
        totals: e.position.totals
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
                        status, remarks, batch_id, recorded_by, file_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    RETURNING id`;

/*
  THE LARGEST ATTACHMENT, IN BYTES. Same number as the CHECK in
  db/27-leave-file.sql, and both are wanted: the constraint is the
  guarantee, this is the sentence somebody can read. A constraint
  violation reaching the screen says "leave_file_size_check".
*/
const MAX_FILE = 5 * 1024 * 1024;

/**
 * The attachment off an add request, checked and decoded, or a complaint.
 *
 * Returns { ok: true, file: null } when nothing was attached, because
 * not attaching anything is the ordinary case and must not read as a
 * failure anywhere up the stack.
 */
function readAttachment(att) {
  if (!att || !att.data) return { ok: true, file: null };

  const name = String(att.name || 'attachment').slice(0, 200);
  const mime = String(att.mime || 'application/octet-stream').slice(0, 120);

  let bytes;
  try {
    bytes = Buffer.from(String(att.data), 'base64');
  } catch (err) {
    return { ok: false, error: 'That file could not be read: ' + err.message };
  }

  /*
    AN EMPTY BUFFER IS A FAILED READ, NOT A FILE.

    Buffer.from throws on almost nothing - give it rubbish and it returns
    a short buffer rather than an error. So a browser that handed us an
    unreadable file, or a truncated upload, arrives here as zero bytes
    with a perfectly good name on it, and would be stored as an
    attachment that downloads as nothing.
  */
  if (!bytes.length) {
    return { ok: false, error: 'That file arrived empty - ' + name +
      '. Pick it again.' };
  }
  if (bytes.length > MAX_FILE) {
    return { ok: false, error: 'That file is ' +
      (bytes.length / 1048576).toFixed(1) + ' MB. The limit is 5 MB.' };
  }

  return { ok: true, file: { name: name, mime: mime, bytes: bytes } };
}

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

  /*
    THE ATTACHMENT IS CHECKED BEFORE THE TRANSACTION OPENS, so a 9 MB
    photograph is refused without having held a connection, a sequence
    number and 36 row locks while it was being measured.
  */
  const att = readAttachment(entry.attachment);
  if (!att.ok) return { ok: false, error: att.error };

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    let batchId = null;
    if (everybody) {
      const seq = await client.query("SELECT nextval('leave_batch_seq') AS n");
      batchId = Number(seq.rows[0].n);
    }

    /*
      THE FILE GOES IN WITH THE ROWS, IN ONE TRANSACTION.

      The first sketch of this uploaded the file on a second request after
      the rows were written. Two requests means two ways to end up half
      done: rows with a missing attachment if the upload fails, or a
      stored file nothing points at if the browser is closed between
      them. Knowledge Share lost two files to exactly that shape of bug
      last week. One statement more in a transaction that already exists
      costs nothing and cannot half-happen.
    */
    let fileId = null;
    if (att.file) {
      const put = await client.query(
        `INSERT INTO leave_file (name, mime, bytes, size, uploaded_by)
              VALUES ($1, $2, $3, $4, $5) RETURNING file_id`,
        [att.file.name, att.file.mime, att.file.bytes,
         att.file.bytes.length, String(recordedBy)]);
      fileId = Number(put.rows[0].file_id);
    }

    const ids = [];
    for (const p of targets) {
      const done = await client.query(INSERT_SQL, [
        p.employee_id, dateFrom, dateTo, key, qty, status, remarks,
        batchId, String(recordedBy), fileId
      ]);
      ids.push(Number(done.rows[0].id));
    }

    await client.query('COMMIT');

    return {
      ok: true,
      written: ids.length,
      ids: ids,
      batch: batchId,
      /* so the screen can say the file went with it rather than assuming */
      attached: att.file ? { name: att.file.name,
                             size: att.file.bytes.length } : null,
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
    await db.query('DELETE FROM leave_workday WHERE batch_id = $1',
                   [Number(what.batch)]);
    await sweepFiles();
    return { ok: true, removed: out.length, batch: Number(what.batch) };
  }

  const out = await db.query(
    'DELETE FROM leave_tx WHERE id = $1 RETURNING employee_id', [Number(what && what.id)]);
  if (!out.length) {
    return { ok: false, error: 'That row is not there any more - somebody may ' +
      'have removed it already. Reload the page.' };
  }
  console.log('  Deleted leave row ' + what.id + ' by ' + by);
  await sweepFiles();
  return { ok: true, removed: 1 };
}


/*
  ---------------------------------------------------------------------------
  THE MONTH-END CROSSCHECK
  ---------------------------------------------------------------------------

  HR exports one row per person with TOTALS for a period - see the long
  note at the top of attendance.js for why that rules out matching events
  by date, and why the file therefore wins outright where it disagrees.

  Two halves, and they are deliberately separate calls: recordedInPeriod
  reads, applyCrosscheck writes, and the screen shows the comparison
  between them so that nothing is written before somebody has looked at
  it. A month-end import that applied itself on upload would be one
  mis-clicked file away from rewriting a year.
*/

/**
 * Every year that actually has leave in it.
 *
 * The year picker used to count upwards from FIRST_YEAR, which was
 * right while nothing existed before it. The attendance files carry
 * real history - January to November 2026, with December to follow -
 * and a row in a year the picker does not offer is a row nobody can
 * open.
 *
 * Unioned with the usual range by the screen, so an empty 2027 is still
 * there to record into on the first of January.
 */
async function yearsWithRows(employeeId) {
  /*
    One person's years, or everybody's. The Leave status card on the
    portal needs the first - it takes no employee id and shows a person
    only their own record, so offering them a year that is only somebody
    else's would open an empty card with no way to tell why.
  */
  const out = employeeId
    ? await db.query(`
        SELECT DISTINCT EXTRACT(YEAR FROM date_from)::int AS y
          FROM leave_tx WHERE employee_id = $1 ORDER BY y`,
        [String(employeeId)])
    : await db.query(`
        SELECT DISTINCT EXTRACT(YEAR FROM date_from)::int AS y
          FROM leave_tx ORDER BY y`);
  return out.map(function (r) { return Number(r.y); });
}


/**
 * What the system counts inside a period, per person, per type.
 *
 * THE SAME RULE THE BALANCES USE - Approved and not undone, which is
 * leave.counts(). A pending row is not in anybody's total, so it is not
 * in this comparison either, and a row somebody already undid must not
 * come back into it.
 *
 * HALF-DAYS ARE NOT FILTERED OUT HERE, AND DO NOT NEED TO BE.
 *
 * The first version had `AND leave_type <> 'HD'` on this query, which
 * read well and could not change a thing: compare() walks the types the
 * FILE has, and the file has no half-day column, so a half-day total
 * coming back from here is never looked at. A mutation sweep removing
 * that line broke nothing, which is how it was found.
 *
 * The protection is real, it just lives somewhere else - attendance.js
 * COLUMNS has no HD entry, so no comparison and no undo can ever name
 * that type. A line here that cannot fail is worse than no line: it
 * tells the next reader the guard is in the SQL, and they will believe
 * it.
 */
async function recordedInPeriod(from, to) {
  const out = await db.query(`
    SELECT employee_id, leave_type, SUM(qty)::float8 AS total
      FROM leave_tx
     WHERE date_from >= $1::date
       AND date_from <= $2::date
       AND status = 'Approved'
       AND undone_at IS NULL
     GROUP BY employee_id, leave_type`, [String(from), String(to)]);

  const by = {};
  out.forEach(function (r) {
    const id = String(r.employee_id);
    if (!by[id]) by[id] = {};
    by[id][r.leave_type] = Number(r.total) || 0;
  });

  const worked = await workdayRows();
  Object.keys(worked).forEach(function (id) {
    worked[id].forEach(function (w) {
      if (w.from < String(from) || w.to > String(to)) return;
      by[id] = by[id] || {};
      by[id].WD = (by[id].WD || 0) + w.days;
    });
  });
  return by;
}


/**
 * Adopt the file's figures for the differences given.
 *
 * ALL OR NOTHING, in one transaction, for the same reason add() is: a
 * half-applied crosscheck leaves a ledger in which some people have been
 * corrected and some have not, with nothing on screen saying which.
 *
 * Each difference is two statements. The typed rows for that person and
 * that type inside the period are UNDONE - not deleted, so what was
 * recorded by hand stays visible beside what replaced it and either can
 * be restored. Then one row carrying the official figure is written.
 *
 * A FILE FIGURE OF ZERO WRITES NO ROW. The old rows are undone and the
 * total is zero, which is what the file said. A zero-quantity row would
 * fail the qty CHECK, and rightly - "nothing happened" is the absence of
 * a record, not a record of nothing.
 *
 * ONE BATCH FOR THE WHOLE IMPORT, so a file uploaded in error is one
 * press of Undo batch away from being taken back.
 */
async function applyCrosscheck(period, changes, by, label, attachment) {
  const list = (changes || []).filter(function (c) {
    return c && c.employeeId && c.key;
  });
  if (!list.length) {
    return { ok: false, error: 'There is nothing to adopt - every figure ' +
      'in that file already matches what is recorded.' };
  }

  const from = String(period.from);
  const to = String(period.to);
  const note = 'Attendance file ' + from + ' to ' + to +
               (label ? ' (' + String(label).slice(0, 80) + ')' : '');

  /*
    THE FILE ITSELF IS KEPT, AND IT IS THE ONE THAT WAS UPLOADED.

    The official rows name the file in their remarks - "Attendance file
    2026-01-01 to 2026-11-30 (EAS_Att_Summary_Jan-Nov-26.xlsx)" - which
    is enough to know where a figure came from and no use at all when
    somebody asks to see it. Six months on, the only copy may be in a
    mailbox.

    Checked before the transaction opens, like add() does, so a file
    that is too large is refused without having held a connection and
    thirty-six row locks while it was measured.
  */
  const att = readAttachment(attachment);
  if (!att.ok) return { ok: false, error: att.error };

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const seq = await client.query("SELECT nextval('leave_batch_seq') AS n");
    const batchId = Number(seq.rows[0].n);

    /* Kept against the leave it writes, so not when it writes none. */
    const writes = list.some(function (c) {
      return c.key !== 'WD' && Number(c.file) > 0;
    });
    let fileId = null;
    if (att.file && writes) {
      const put = await client.query(
        `INSERT INTO leave_file (name, mime, bytes, size, uploaded_by)
              VALUES ($1, $2, $3, $4, $5) RETURNING file_id`,
        [att.file.name, att.file.mime, att.file.bytes,
         att.file.bytes.length, String(by)]);
      fileId = Number(put.rows[0].file_id);
    }

    let undone = 0;
    let written = 0;
    let worked = 0;

    for (const c of list) {
      /* Nothing to undo: a newer figure stands in front of the older one. */
      if (c.key === 'WD') {
        await client.query(
          `INSERT INTO leave_workday
             (employee_id, date_from, date_to, days, batch_id, recorded_by)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [String(c.employeeId), from, to, Number(c.file) || 0, batchId,
           String(by)]);
        worked += 1;
        continue;
      }
      const gone = await client.query(`
        UPDATE leave_tx
           SET undone_at = now(), undone_by = $4
         WHERE employee_id = $1
           AND leave_type = $2
           AND date_from >= $3::date
           AND date_from <= $5::date
           AND status = 'Approved'
           AND undone_at IS NULL
        RETURNING id`,
        [String(c.employeeId), String(c.key), from, String(by), to]);
      undone += gone.rows.length;

      const qty = Number(c.file) || 0;
      if (qty > 0) {
        await client.query(INSERT_SQL, [
          String(c.employeeId), to, null, String(c.key), qty, 'Approved',
          note, batchId, String(by), fileId
        ]);
        written += 1;
      }
    }

    await client.query('COMMIT');
    console.log('  Crosscheck ' + from + '..' + to + ': undid ' + undone +
                ', wrote ' + written + ' as batch ' + batchId +
                ', by ' + by);

    return { ok: true, batch: batchId, undone: undone, written: written,
             workdays: worked,
             attached: fileId ? att.file.name : null,
             period: { from: from, to: to } };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}


/**
 * Take a record back, or put it back.
 *
 * NOT A DELETE, and that is the whole point of it. Somebody records seven
 * days against the wrong person; the balance is now wrong and the person
 * it happened to may already have seen it on their Leave status card.
 * Deleting the row fixes the balance and destroys the evidence, so the
 * one person who noticed has no way to find out what became of it.
 *
 * Undone rows stop counting everywhere - see leave.js counts() - and stay
 * in the ledger saying who took them back.
 *
 * REVERSIBLE, because undo is itself something somebody can do by
 * mistake, and a one-way button on a row of real data is a trap. Pass
 * back: true and the two columns go to null, which leaves the row
 * counting exactly as it did before.
 */
async function undo(what, by, back) {
  const on = !back;
  const sql = on
    ? `UPDATE leave_tx SET undone_at = now(), undone_by = $2`
    : `UPDATE leave_tx SET undone_at = NULL, undone_by = NULL`;
  const args = on ? [null, String(by)] : [null];

  const batch = what && what.batch !== undefined && what.batch !== null &&
                what.batch !== '';
  /*
    AND ONLY ROWS IN THE OPPOSITE STATE. Undoing an undone row would move
    undone_at forward and rewrite who did it, so pressing the button twice
    would quietly reassign somebody else's correction. The WHERE clause
    makes the second press find nothing, and the sentence below says so.
  */
  const where = (batch ? ' WHERE batch_id = $1' : ' WHERE id = $1') +
                (on ? ' AND undone_at IS NULL' : ' AND undone_at IS NOT NULL');
  args[0] = Number(batch ? what.batch : (what && what.id));

  const out = await db.query(sql + where + ' RETURNING id, employee_id', args);

  if (!out.length) {
    return { ok: false, error: on
      ? 'Nothing was undone - that entry is not there, or somebody has ' +
        'undone it already. Reload the page.'
      : 'Nothing was restored - that entry is not there, or it was not ' +
        'undone. Reload the page.' };
  }

  /* A file's workdays go and come back with the leave it brought. */
  if (batch) {
    await db.query(`UPDATE leave_workday
         SET undone_at = CASE WHEN $2::text IS NULL THEN NULL ELSE now() END,
             undone_by = $2
       WHERE batch_id = $1`, [Number(what.batch), on ? String(by) : null]);
  }

  console.log('  ' + (on ? 'Undid' : 'Restored') + ' ' + out.length +
              ' leave row(s) by ' + by);

  return { ok: true, changed: out.length, undone: on,
           batch: batch ? Number(what.batch) : null };
}


/*
  ---------------------------------------------------------------------------
  ATTACHMENTS NOBODY POINTS AT ANY MORE
  ---------------------------------------------------------------------------

  leave_tx.file_id is ON DELETE SET NULL, so deleting a FILE cannot take
  leave records with it - which is the direction that matters. The other
  direction has no foreign key that can express it: "delete the file once
  the last row referring to it has gone" is not something a constraint can
  say, because the file is the parent.

  So it is swept after every delete. Without this, removing a festival
  batch would leave its circular sitting in the backup for ever, and the
  one place anybody would notice is the backup getting slowly larger for
  no reason anybody could explain.

  NOT ON A TIMER, and not left to a weekly job: the moment after a delete
  is the only moment when it is certain which files became unreferenced
  and why.
*/
async function sweepFiles() {
  const gone = await db.query(`
    DELETE FROM leave_file f
     WHERE NOT EXISTS (SELECT 1 FROM leave_tx t WHERE t.file_id = f.file_id)
 RETURNING file_id, name`);
  if (gone.length) {
    console.log('  Removed ' + gone.length + ' leave attachment(s) ' +
                'nothing points at any more');
  }
  return gone.length;
}


/**
 * Is this attachment on one of this person's own leave rows?
 *
 * The Leave status card on the portal home shows everybody their own
 * record, attachments included, and takes no employee id - so the
 * download route cannot be gated on leave_access alone or nobody but the
 * two recorders could open their own certificate. It cannot be ungated
 * either: file ids are sequential, and a loop over them would walk the
 * whole company's sick notes.
 *
 * So: your own rows, or you are one of the two who may see everybody's.
 */
async function fileBelongsTo(fileId, employeeId) {
  /*
    AND IT HAS TO BE THEIRS ALONE.

    "One of your own rows" was the whole test, and a month-end import
    breaks it: that file is HR's export for the WHOLE COMPANY, and it is
    attached to a row for every one of the thirty-six people in it. By
    the old rule, every one of them could fetch it - and with it
    everybody else's leave, sickness and lateness.

    So a file that hangs off more than one person's rows is not personal
    data and is not reachable this way. The caller falls through to the
    leave_access check in server.js, which is the right gate for it:
    those two people are the ones HR sent the file to.
  */
  const out = await db.query(
    `SELECT COUNT(DISTINCT employee_id)::int AS people,
            COUNT(*) FILTER (WHERE employee_id = $2)::int AS mine
       FROM leave_tx WHERE file_id = $1`,
    [Number(fileId), String(employeeId)]);
  const row = out[0] || { people: 0, mine: 0 };
  return Number(row.people) === 1 && Number(row.mine) > 0;
}


/**
 * One attachment's bytes, for the download route. Null when it is not there.
 *
 * SEPARATE FROM EVERY LIST QUERY ON PURPOSE - see the note in ROWS_SQL.
 * This is the only place in the system that reads the blob column, and it
 * reads exactly one row.
 */
async function fileBytes(fileId) {
  const out = await db.query(
    'SELECT name, mime, size, bytes FROM leave_file WHERE file_id = $1',
    [Number(fileId)]);
  if (!out.length) return null;
  return { name: out[0].name, mime: out[0].mime,
           size: Number(out[0].size), bytes: out[0].bytes };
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

/*
  MAY UPLOAD, RECORD, AND READ THE LEDGER.

  The second of two levels. hasAccess above is "may open the screen at
  all" and is the one most people are given: the summary, everybody's
  figures one row each, and one person in full.

  This is the other three things, and they are a different kind of
  thing. Uploading HR's file rewrites a year in one press; the ledger
  is every row of leave, sickness and lateness for all thirty-six
  people, with the certificates attached to them. Those belong to the
  two who keep the record, not to everyone who needs to see where the
  team stands.

  SEPARATE COLUMN AND NOT A ROLE. Three of the four people holding
  leave access are admins, so the role says nothing about which of
  them keeps the record - it is a different question and it gets its
  own answer.
*/
async function canManage(employeeId) {
  const out = await db.query(
    'SELECT leave_access, leave_manage FROM account WHERE employee_id = $1',
    [String(employeeId)]);
  return !!(out[0] && out[0].leave_access && out[0].leave_manage);
}

/** Everyone who holds it, for the Accounts screen. */
async function accessList() {
  const out = await db.query(`
    SELECT a.employee_id, a.role, a.leave_access, a.leave_manage, t.full_name
      FROM account a
      LEFT JOIN team t ON t.employee_id = a.employee_id
     ORDER BY a.leave_manage DESC, a.leave_access DESC, t.full_name`);
  return out.map(function (r) {
    return { employeeId: r.employee_id, name: r.full_name || r.employee_id,
             role: r.role, leaveAccess: !!r.leave_access,
             leaveManage: !!(r.leave_access && r.leave_manage) };
  });
}

/**
 * Grant or revoke. MASTER only, guarded in server.js.
 *
 * ONE CALL SETS BOTH LEVELS, because they are not independent and
 * letting them be set apart would allow the one state that makes no
 * sense: may upload the file, may not open the screen it is uploaded
 * from. Taking away the screen takes the three actions with it; giving
 * the three actions gives the screen.
 */
async function setAccess(employeeId, on, manage) {
  const open = !!on;
  const full = open && !!manage;
  const out = await db.query(
    `UPDATE account SET leave_access = $2, leave_manage = $3
      WHERE employee_id = $1 RETURNING employee_id`,
    [String(employeeId), open, full]);
  if (!out.length) {
    return { ok: false, error: 'There is no account for ' + String(employeeId) + '.' };
  }
  return { ok: true, employeeId: String(employeeId),
           leaveAccess: open, leaveManage: full };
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
  undo: undo,
  recordedInPeriod: recordedInPeriod,
  periodClash: periodClash,
  yearsWithRows: yearsWithRows,
  applyCrosscheck: applyCrosscheck,
  fileBytes: fileBytes,
  fileBelongsTo: fileBelongsTo,
  sweepFiles: sweepFiles,
  MAX_FILE: MAX_FILE,
  hasAccess: hasAccess,
  canManage: canManage,
  accessList: accessList,
  setAccess: setAccess
};
