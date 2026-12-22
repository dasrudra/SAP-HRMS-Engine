/**
 * objective-everyone.js - everybody's unique roles, person by person.
 * ===========================================================================
 *
 * The Unique Roles screen shows one person their own roles, and nobody
 * else's. That is the point of it. But whether the department is keeping up
 * is everybody's to see, and that is this: one row per person, with how many
 * roles they hold and how many of their squares are ticked.
 *
 * WHICH roles they are, and what was written against them, stays with the
 * admins: that is the Overall Unique Roles tab, and month() below is its
 * share of this.
 *
 * IT COUNTS THE SAME THING THE DEPARTMENT CARD COUNTS, FROM THE SAME ROWS.
 *
 * Both are handed the expanded pair list and the pair-keyed log, and both
 * score each pair with objTaskState - the function proved line for line
 * against src/Objective.gs. Totalling this table has to give the figure on
 * the card above it, or one of the two is lying and there is no way to
 * tell which. The test asserts exactly that.
 *
 * WHY IT TAKES A LOG RATHER THAN READING ONE. readObjLog answers as the
 * person who asked, laying their own squares over the shared keys. This
 * must not be answered as anybody: it is about everybody. So the caller
 * passes the pair keying, which belongs to nobody, and this reads that.
 */

const obj = require('./objectives');


/**
 * One row per person named on a unique role.
 *
 *   tasks   the expanded pair list - expandByOwner(tasks, owners)
 *   byKey   the pair keying - readObjLog().pairByKey
 *   periods every month of the objective period
 *   now     today, which decides how much of the period has happened
 *
 * Returns rows sorted by who is furthest behind, because that is the
 * question the table is opened to answer. A person with no roles is not
 * in it at all - they are not behind, they are not involved.
 */
function tally(tasks, byKey, periods, now) {
  /*
    EVERY MONTH UP TO THIS ONE, AND NOT UP TO THE MONTH ON SCREEN.

    objProgressAll computes the card above this table over exactly this
    span - `periods.filter(p <= current)` - and the two have to agree or
    there is no way to tell from the screen which of them is wrong. An
    earlier version of this counted up to the month being looked at, so
    paging back to October to record something made every figure in the
    table shrink while the card above it stayed put.

    It is also the honest reading on its own terms: who is behind is a
    question about now, not about whichever month somebody is typing into.
  */
  const current = obj.objPeriodOf(obj.objDate(now) || new Date());
  const months = (periods || []).filter(function (p) { return p <= current; });

  const by = {};
  const order = [];

  (tasks || []).forEach(function (t) {
    /*
      THE FOUR KPI OBJECTIVES ARE NOT ANYBODY'S UNIQUE ROLE. The KPI
      engine scores them and nobody ticks them, so a person named on one
      would show as permanently behind on work they cannot do.
    */
    if (t.kpi) return;

    const who = t.ownerId || '';
    if (!who) return;          /* nobody named on it: not one person's work */

    if (!by[who]) {
      by[who] = { id: who, name: '', roles: 0, slots: 0, done: 0,
                  due: 0, onTime: 0, missed: 0, late: 0 };
      order.push(who);
    }
    const p = by[who];
    p.roles++;

    months.forEach(function (period) {
      const e = byKey[obj.objLogKey(period, obj.OBJ_KIND_TASK, t.id)];
      const st = obj.objTaskState(t, e ? e.marks : '', period, now,
                                  e ? e.markedAt : {});
      p.slots += st.slots;
      p.due += st.elapsed;
      /*
        marked, NOT done. A monthly objective has one square and it is not
        elapsed until the month is over, so `done` reads zero all month
        over a square that is plainly ticked. `done` is kept separately as
        onTime, which is the question "was it ticked before its month ran
        out" and the only one `due` is a fair denominator for.
      */
      p.done += st.marked;
      p.onTime += st.done;
      p.missed += st.missed;
      p.late += st.late;
    });
  });

  const rows = order.map(function (id) {
    const p = by[id];
    p.pct = p.slots ? Math.round((p.done / p.slots) * 100) : 0;
    /* Squares whose month has not arrived yet - nobody is late for these. */
    p.ahead = Math.max(0, p.slots - p.due);
    /* Elapsed, and nobody said either way. */
    p.silent = Math.max(0, p.due - p.onTime - p.missed);

    /*
      =====================================================================
      THE THREE THE TABLE SHOWS, WHICH ADD UP TO `slots` AND ALWAYS WILL
      =====================================================================

      It used to print done / silent / ahead, and those three do NOT add
      up: a square somebody marked as missed is in none of them. On a
      row reading 41 roles, 895 checks, 0 done, 742, 153 it happens to
      look right only because nobody has marked one missed yet. The day
      anybody does, the row quietly stops adding up and the screen says
      nothing about where the difference went.

        notDone   elapsed and not ticked - marked missed or left silent.
                  One column, because the reading a person acts on is
                  "this came round and did not happen", and whether
                  somebody typed N or said nothing does not change it.

        upcoming  has not come round AND is not already ticked. Without
                  that second half, a square ticked early would be
                  counted twice - once as done, once as still to come.

      done + notDone + upcoming === slots, for every row, always. The
      total line adds the same three, so the table foots.
    */
    p.notDone = Math.max(0, p.due - p.onTime);
    p.upcoming = Math.max(0, p.slots - p.due - (p.done - p.onTime));
    return p;
  });

  /*
    ---- WORST FIRST MEANS MOST OUTSTANDING FIRST ----

    notDone leads, not pct. The screen reads this list by its one large
    figure, and a list whose headline figure jumps - 742, 452, 385, 639 -
    is not a ranking, it is a table in a surprising order. Sorting on the
    figure that is drawn large is what makes the order legible.

    It is also the more useful of the two. pct answers "who is keeping up
    with their own workload", which is a fair question and the wrong one
    for a tab that exists to decide who to chase: 742 checks outstanding
    needs somebody today, and 90 per cent of ten checks does not.

    pct is still the tie-break under it, and still drawn on every row, so
    the proportional reading is never lost - only moved off the top.
  */
  rows.sort(function (a, b) {
    if (a.pct !== b.pct) return a.pct - b.pct;
    if (a.roles !== b.roles) return b.roles - a.roles;
    return a.id < b.id ? -1 : 1;
  });

  return rows;
}


/**
 * One month of everybody's roles, in the colours of their squares: what the
 * Overall Unique Roles tab draws round each face.
 *
 *   tasks   the expanded pair list, or one person's own
 *   rowFor  (task) -> that person's row for the month, or null
 *
 * onTime + late + notDone + upcoming is every square of the month, the way
 * the table's three add up to its checks. `at` is the last thing saved.
 */
function month(tasks, rowFor, period, now) {
  const by = {};
  const order = [];

  (tasks || []).forEach(function (t) {
    const who = t.ownerId || '';
    if (t.kpi || !who) return;            /* neither is anybody's to tick */

    if (!by[who]) {
      by[who] = { id: who, name: '', roles: 0, slots: 0,
                  onTime: 0, late: 0, notDone: 0, upcoming: 0, at: 0 };
      order.push(who);
    }
    const p = by[who];
    const e = rowFor(t);
    const st = obj.objTaskState(t, e ? e.marks : '', period, now,
                                e ? e.markedAt : {});
    p.roles++;
    p.slots += st.slots;
    p.onTime += st.marked - st.late;
    p.late += st.late;
    p.notDone += st.elapsed - st.done;
    p.upcoming += st.slots - st.elapsed - (st.marked - st.done);
    if (e && e.at > p.at) p.at = e.at;
  });

  return order.map(function (id) { return by[id]; });
}


/**
 * The same figures for the department as a whole.
 *
 * Added up from the rows rather than computed again, so the total and the
 * table cannot disagree. A second walk over the same tasks would be a
 * second chance to filter them differently.
 */
function total(rows) {
  const sum = { people: (rows || []).length, roles: 0, slots: 0, done: 0,
                due: 0, onTime: 0, missed: 0, late: 0, ahead: 0, silent: 0,
                notDone: 0, upcoming: 0 };
  (rows || []).forEach(function (p) {
    ['roles', 'slots', 'done', 'due', 'onTime', 'missed', 'late', 'ahead',
     'notDone', 'upcoming',
     'silent'].forEach(function (k) { sum[k] += p[k]; });
  });
  sum.pct = sum.slots ? Math.round((sum.done / sum.slots) * 100) : 0;
  return sum;
}


/**
 * Put the directory's names on the rows.
 *
 * A row whose id is not in the directory keeps an empty name and is still
 * returned. Somebody who has left still holds the roles nobody has taken
 * over, and dropping them would make that invisible - which is the one
 * thing this table exists to prevent.
 */
function named(rows, roster) {
  const name = {};
  (roster || []).forEach(function (r) { name[r.employee_id] = r.full_name; });
  (rows || []).forEach(function (p) { p.name = name[p.id] || ''; });
  return rows;
}


module.exports = { tally, month, total, named };
