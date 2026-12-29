/**
 * objective-connect.js - where each SMART objective gets its figure from.
 * ===========================================================================
 *
 * The workbook says what the thirteen are. It does not say what order the
 * department reads them in, which of them the portal can count for itself, or
 * how many months one entry covers. That is the table below.
 *
 *   counted   from Unique Roles, the roles of the monthly closing among
 *             them, the RCA portal, the KPI Engine, the Learnings library, and
 *             the projects, events and assignments. Nobody types these.
 *   written   by hand, with a note: once a month, or once in three or six.
 *
 * NOTHING OF IT IS STORED. It is laid over the plan each time the plan is
 * read, so a new workbook cannot undo it. What somebody typed for a month
 * before the portal counted it is still in the log, and is not read.
 *
 * A line of the sheet this table does not know comes after the thirteen and
 * is counted the way it always was. That is what keeps "Add objective" and
 * "How it is counted" working.
 *
 * It is not in objectives.js because that file is a port, proved identical to
 * src/Objective.gs, and these are rules Objective.gs never had.
 */

const obj = require('./objectives');
const kpi = require('./kpi');
const kpiRead = require('./kpi-read');
const content = require('./content');
const learnWrite = require('./learn-write');
const objRead = require('./objectives-read');
const group = require('./objective-group');
const book = require('./objective-book');
const work = require('./work');


/*
  THE THIRTEEN, IN THE ORDER THEY ARE NUMBERED.

  `is` finds a line of the sheet by its own words, because its words are all
  that an upload keeps: the sheet starts its numbering again in every
  category, and a reworded line is given a new id. They are read the way
  smartKey leaves them - lower case, no number in front, plain quotes.

    from    where the portal counts it
    every   how many months one entry covers. One that is written is done or
            not done, and the note is the whole of the entry.
    say     what it is called now, while the sheet still says it as in `was`

  An objective with none of them is recorded every month, as the sheet has it.
*/
const SMART = [
  { is: /^monitor .*sap process/, from: 'UNIQUE_ROLES' },
  { is: /\d rca\b|preventive action/, from: 'RCA' },
  { is: /monthly closing/, from: 'CLOSING' },
  { is: /service performance review/, from: 'KPI' },
  { is: /project milestone/, from: 'PROJECT', every: 6 },
  { is: /knowledge[- ]sharing session/, every: 6 },
  { is: /documents? per month/, from: 'LEARN' },
  { is: /assignment milestone|team initiative/, from: 'ASSIGNMENT', every: 6,
    was: /team initiative/,
    say: 'Complete 100% of Assignment milestones on time (If any).' },
  { is: /tvl culture/, every: 3 },
  { is: /go-to-market/, every: 6 },
  { is: /governance requirement/ },
  { is: /critical issue/, every: 6 },
  { is: /coordination meeting/, from: 'CROSS', every: 6,
    was: /^conduct monthly coordination/,
    say: 'Establish regular coordination meetings with other TVL ' +
         'departments as needed.' }
];

/*
  THE STANDARD THE TEAM HOLDS ITSELF TO, which is the EAS KPI and not the
  company's: the first objective asks for 99.5% in so many words. 'COMPANY'
  here is the whole of the change, if it is ever to be the other one.
*/
const KPI_STANDARD = 'EAS';


/**
 * The figure an objective asks for in its own words: the 99.5 of "maintain
 * >=99.5% SLA", the 2 of "at least 2 documents per month".
 *
 * Its words are on the card, so the target beside them is the same number.
 */
function asked(m, percent) {
  const found = (percent ? /([\d.]+) ?%/ : /(\d+)/)
    .exec(book.smartKey(m.milestone));
  return (found && Number(found[1])) || (percent ? 100 : 2);
}


/** Which of the thirteen an objective is, or -1. */
function placeOf(m) {
  const find = function (text) {
    const said = book.smartKey(text);
    return SMART.findIndex(function (s) { return s.is.test(said); });
  };
  const at = find(m.milestone);
  if (at !== -1) return at;
  // A cell with several objectives in it does not say which one this is.
  const cell = group.objectivesIn(m.objective);
  return cell.length === 1 ? find(cell[0]) : -1;
}


/**
 * Which of the thirteen each one of a list is: { 'OBJ-008': 7 }.
 *
 * THE FIRST LINE OF THE SHEET THAT SAYS IT IS THE ONE. Somebody adding a
 * second objective with "coordination meeting" in it is adding another, and
 * not taking the place of the one that was there.
 */
function places(all) {
  const out = {}, taken = {};
  all.forEach(function (m) {
    const at = placeOf(m);
    if (at === -1 || taken[at]) return;
    taken[at] = true;
    out[m.id] = at;
  });
  return out;
}


/**
 * Lays one line of the table over the objective it is about.
 *
 * `settled` is that the table says how it is counted, so there is nothing for
 * "How it is counted" to change.
 */
function lay(m, s) {
  if (s.say && s.was.test(book.smartKey(m.milestone))) m.milestone = s.say;
  if (!s.from && !s.every) return;

  m.settled = true;
  m.per = 'MONTH';
  m.auto = s.from || '';
  if (s.every) m.every = s.every;
  if (!s.from) {
    Object.assign(m, { countType: 'DONE', target: 1 });
    return;
  }
  const percent = s.from !== 'RCA' && s.from !== 'LEARN';
  m.countType = percent ? 'PERCENT' : 'NUMBER';
  m.target = s.from === 'KPI'
    ? kpi.resolutionStandard(KPI_STANDARD).target : asked(m, percent);
}


/**
 * The plan with all of that on it, and `no`, which is what each objective is
 * numbered on the screen.
 *
 * It takes what onePerObjective returns and hands back the same shape. The
 * rows stay the rows of the sheet, because a weight belongs to a row; it is
 * the objectives that carry their number, wherever they are.
 */
function connect(plan) {
  const all = [];
  const rows = plan.rows.map(function (r) {
    return Object.assign({}, r, { milestones: r.milestones.map(function (m) {
      const copy = Object.assign({}, m, {
        every: 1, settled: false,
        // Anything else in that column is a source nobody reads: it is typed.
        auto: isRead(m.auto) ? m.auto : '',
        // The sheet's number is where it is in its cell. It has its own now.
        milestone: m.milestone.replace(/^\s*\d{1,2}\s*[.)](?!\d)\s*/, '')
      });
      all.push(copy);
      return copy;
    }) });
  });

  const at = places(all);
  const turn = function (m) {
    return at[m.id] === undefined ? SMART.length : at[m.id]; };
  all.forEach(function (m) { if (SMART[turn(m)]) lay(m, SMART[turn(m)]); });
  all.sort(function (a, b) { return turn(a) - turn(b); })
    .forEach(function (m, i) { m.no = i + 1; });
  return { rows: rows, leadOf: plan.leadOf };
}


/** Whether there is anything behind the name of a source. */
function isRead(from) {
  return from === 'UNIQUE_ROLES' || from === 'CLOSING' ||
         Object.keys(READ).indexOf(from) !== -1;
}


/** Whether the portal counts what a line of the sheet says. */
function isCounted(m) {
  const at = placeOf(m);
  return at !== -1 && Boolean(SMART[at].from);
}


// ---------------------------------------------------------------------------
// One entry, and the months it covers
// ---------------------------------------------------------------------------

/**
 * The entries of an objective, as the months in each.
 *
 *   every month       [ ['2026-10'], ['2026-11'], ... ]
 *   every three       [ ['2026-10', '2026-11', '2026-12'], [...] ]
 *
 * AN ENTRY IS KEPT UNDER THE LAST OF ITS MONTHS, which is when it is due. So
 * everything that already decides green, yellow and red goes on deciding it:
 * a mark made before that month is over is in time, one made after is late,
 * and there is nothing red about it until then.
 */
function spans(m, periods) {
  const out = [];
  for (let i = 0; i < periods.length; i += m.every || 1) {
    out.push(periods.slice(i, i + (m.every || 1)));
  }
  return out;
}


/** The one of them a month belongs to. */
function spanAt(m, period, periods) {
  return spans(m, periods).filter(function (span) {
    return span.indexOf(period) !== -1; })[0] || [period];
}


/** Those months, asked about by id, for whoever is reading the log. */
function monthsOf(plan, periods) {
  const long = {};
  plan.rows.forEach(function (r) {
    r.milestones.forEach(function (m) { if (m.every > 1) long[m.id] = m; });
  });
  return function (id, period) {
    return long[id] ? spanAt(long[id], period, periods) : [period];
  };
}


// ---------------------------------------------------------------------------
// What the portal counts
// ---------------------------------------------------------------------------

/**
 * The projects or the assignments that were ENTERED in the six months:
 *
 *   { '2027-03': { all: 3, done: 2, lateN: 0, late: 0, next: 1 } }
 *
 * All six are one entry, there from its first day and under its last month
 * like every entry of six. `late` is when the last one was finished that was
 * finished after it was due.
 *
 * ONE THAT IS DUE AFTER THE SIX MONTHS IS THE NEXT SIX MONTHS' TO FINISH. It
 * is `next` and not one of `all`, unless it is finished already.
 */
function entered(kinds) {
  return async function (months, periods) {
    if (!months.length) return {};          // they have not begun
    const end = periods[periods.length - 1] + '-31';
    const on = (await work.finished()).filter(function (w) {
      return kinds.indexOf(w.kind) !== -1 &&
             periods.indexOf(obj.objPeriodOf(new Date(w.at))) !== -1; });
    const of = on.filter(function (w) { return w.done || !(w.due > end); });
    return { [periods[periods.length - 1]]: {
      all: of.length, next: on.length - of.length,
      done: of.filter(function (w) { return w.done; }).length,
      lateN: of.filter(function (w) { return w.late; }).length,
      late: Math.max.apply(null, [0].concat(of.map(function (w) {
        return w.late; })))
    } };
  };
}

/*
  Each answers with the months it was asked for: { '2026-11': { value: 2 } }.
  A month left out is one it knows nothing about, which is not the same as
  nothing done. `fraction` is how much of the target that is, from the one
  that has its own way of deciding it.
*/
const READ = {
  PROJECT: entered(['project', 'event']),
  ASSIGNMENT: entered(['departmental']),
  CROSS: entered(['cross']),

  /** The RCAs written for each month, and when the last one needed was. */
  RCA: async function (months) {
    const all = await content.rcaByMonth();
    const out = {};
    months.forEach(function (p) {
      out[p] = { value: (all[p] || []).length, times: all[p] || [] };
    });
    return out;
  },

  /** The documents added to the library or updated in each month. */
  LEARN: async function (months) {
    const all = await learnWrite.byMonth();
    const out = {};
    months.forEach(function (p) { out[p] = { value: all[p] || 0 }; });
    return out;
  },

  /** The department's success rate, as the KPI Engine has it. */
  KPI: async function (months) {
    const all = (await kpiRead.kpiComparison(months, KPI_STANDARD)).totals;
    const out = {};
    months.forEach(function (p) {
      if (all[p] && all[p].completed) {
        // Whether it is met is the KPI page's to say, and it asks the rate
        // itself: 99.496 is 99.50 on the screen and is not 99.5.
        out[p] = { value: Math.round(all[p].rate * 100) / 100,
                   band: all[p].band,
                   fraction: all[p].band === 'GREEN' ? 1
                     : Math.min(0.999, all[p].achievement / 100) };
      }
    });
    return out;
  }
};


/**
 * What the portal counted, up to the month it is, for the objectives that ask:
 *
 *   { '2026-11': { RCA: { value: 2 }, KPI: { value: 99.66, band: 'GREEN' } } }
 *
 * ONE THAT CANNOT BE READ IS ONE CARD WITHOUT A FIGURE. The other twelve have
 * nothing to do with it and are drawn all the same.
 */
async function counts(plan, periods, now) {
  const months = periods.filter(function (p) {
    return p <= obj.objPeriodOf(now); });
  const out = {};
  periods.forEach(function (p) { out[p] = {}; });

  const asked = {};
  plan.rows.forEach(function (r) {
    r.milestones.forEach(function (m) { if (READ[m.auto]) asked[m.auto] = 1; });
  });
  await Promise.all(Object.keys(asked).map(async function (from) {
    try {
      const got = await READ[from](months, periods);
      Object.keys(got).forEach(function (p) { out[p][from] = got[p]; });
    } catch (err) {
      console.error('[objectives] ' + from + ' could not be counted: ' +
                    err.message);
    }
  }));
  return out;
}


/*
  WHICH UNIQUE ROLES ARE THE MONTHLY CLOSING. The workbook says it, in the
  Closing Objectives column: "Smart objective 3".
*/
const CLOSING = /smart objective\s*3\b/i;

/**
 * The monthly closing, out of the marks on those roles:
 *
 *   { '2026-11': { fraction: 0.75, late: 0, says: 'MM 100% ... FI 50%' } }
 *
 * EVERY PERSON'S ROLE WEIGHS THE SAME, and is as far on as the share of its
 * marks for the month that are there. Counted by the mark, the one daily role
 * among them would be worth more than all the monthly ones together.
 *
 * THE WHOLE MONTH IS WHAT IT IS OUT OF, from its first day. Most of these
 * close with the month, and one marked today is on the card today.
 *
 * `late` is when the last mark was made that was made after its time. One made
 * on behalf of somebody is yellow for them and not for the closing, which was
 * done in time whoever did it.
 */
function closing(tasks, log, periods, now) {
  const out = {};
  const roles = tasks.filter(function (t) { return CLOSING.test(t.closing); });

  periods.forEach(function (p) {
    if (p > obj.objPeriodOf(now)) return;
    const all = { sum: 0, n: 0 }, by = {};
    let late = 0;
    roles.forEach(function (t) {
      const row = objRead.rowOf(log, p, t.objectiveId || t.id, t.ownerId || '');
      const st = obj.objTaskState(t, row ? row.marks : '', p, now,
                                  row ? row.markedAt : null);
      if (!st.slots) return;
      const mod = by[t.group] = by[t.group] || { sum: 0, n: 0 };
      [all, mod].forEach(function (x) {
        x.sum += st.marked / st.slots;
        x.n++;
      });
      st.cells.forEach(function (c) {
        if (c.state === 'late' &&
            c.at > obj.objSlotDue(p, t.frequency, c.slot)) {
          late = Math.max(late, c.at);
        }
      });
    });
    if (!all.n) return;
    // Rounded down, so that nothing reads 100% with a mark missing. The
    // hair is for thirds, which do not add up to one.
    const share = function (x) {
      return x.sum && Math.min(1, x.sum / x.n + 1e-9); };
    out[p] = {
      fraction: share(all) > 1 - 1e-6 ? 1 : share(all), late: late,
      says: Object.keys(by).map(function (g) {
        return g + ' ' + Math.floor(100 * share(by[g])) + '%';
      }).join(' \u00b7 ')
    };
  });
  return out;
}


/* The ones that are to be finished, and what there is none of. */
const FINISH = { PROJECT: 'projects or events', ASSIGNMENT: 'assignments',
                 CROSS: 'assignments' };

/**
 * The projects or the assignments of the six months.
 *
 * RED UNTIL EVERY ONE OF THEM IS FINISHED, while the six months run as well
 * as after them, with how many are as the percentage. Then it is green, or
 * yellow when any was finished after it was due. None entered is red too:
 * the objective is to finish them. When all there is runs into the next six
 * months, nothing is owed in these, and that is green.
 */
function finishing(m, got) {
  const out = { value: 0, target: 100, fraction: 0, state: 'pending', at: 0,
                says: '' };
  if (!got) return out;
  const next = got.next ? got.next + ' for the next quarter' : '';
  if (!got.all) {
    return Object.assign(out, next
      ? { state: 'done', fraction: 1, value: 100, says: next }
      : { state: 'missed', says: 'no ' + FINISH[m.auto] + ' added yet' });
  }
  out.fraction = got.done / got.all;
  out.value = Math.floor(1000 * out.fraction) / 10;
  out.state = got.done < got.all ? 'missed' : got.lateN ? 'late' : 'done';
  out.at = out.state === 'late' ? got.late : 0;
  out.says = got.done + ' of ' + got.all + ' finished' +
             (got.lateN ? ', ' + got.lateN + ' late' : '') +
             (next && ', ' + next);
  return out;
}


/**
 * One month of an objective the portal counts: its figure and its colour.
 *
 * NOTHING IS RED WHILE ITS MONTH IS STILL RUNNING. It has no colour until
 * there is something to count, yellow on the way, and green as soon as it is
 * there. Once the month has closed, nothing at all is red.
 */
function counted(m, period, now, auto) {
  const current = obj.objPeriodOf(now);
  const target = Number(m.target) || 1;
  const got = (auto || {})[m.auto];
  if (FINISH[m.auto]) return finishing(m, got);
  const roles = m.auto === 'UNIQUE_ROLES';
  // Nothing of the roles has come round yet, on the first of a month.
  if (period > current || !got || (roles && !got.due)) {
    return { value: 0, target: target, fraction: 0, state: 'pending', at: 0,
             says: '' };
  }

  let value = got.value;
  let fraction = got.fraction;
  if (roles && m.countType === 'PERCENT') {
    // Rounded down: 445 of 446 is not 100%.
    value = Math.floor(1000 * got.on / got.due) / 10;
    fraction = 100 * got.on / got.due / target;
  } else if (roles) {
    // As a number, which is how one that is not among the thirteen can be
    // asked for, it is its own share of whatever the target is.
    value = got.fraction * target;
  } else if (m.auto === 'CLOSING') {
    value = Math.floor(1000 * got.fraction) / 10;
    fraction = 100 * got.fraction / target;
  } else if (fraction === undefined) {
    fraction = value / target;
  }
  fraction = Math.max(0, Math.min(1, fraction));

  const out = {
    value: value, target: target, fraction: fraction, state: '', at: 0,
    says: roles ? obj.objCountedSays(m, auto)
      : m.auto === 'KPI' ? value.toFixed(2) + '%, the target is ' +
                           target.toFixed(2) + '%'
      : m.auto === 'CLOSING' ? got.says
      : value + ' of ' + target
  };

  if (fraction >= 1) {
    // In time when the last one that was needed is.
    out.at = got.late || (got.times || [])[target - 1] || 0;
    out.state = got.late || out.at > obj.objSlotEnd(period, 'Monthly', 0)
      ? 'late' : 'done';
    return out;
  }

  const missed = !fraction || got.band === 'RED';
  // Its roles can still be marked in time for some days after the month.
  const over = m.auto === 'CLOSING'
    ? now.getTime() > obj.objSlotDue(period, 'Monthly', 0) : period < current;
  out.state = missed && over ? 'missed'
    : fraction ? 'part' : 'pending';
  return out;
}


/**
 * Every entry of an objective, first to last, as the page draws them.
 *
 * `period` is the month an entry is kept under and `from` the first one it
 * covers, which are the same month on everything recorded monthly. `value` is
 * what was typed for it, and `total` what it comes to: an objective counted
 * over the whole period adds its months up, so in December the total is
 * October, November and December together, and a box asking "how many this
 * month?" must not open on that.
 */
function entriesOf(m, log, periods, now, autoAll) {
  return spans(m, periods).map(function (span) {
    const kept = span[span.length - 1];
    // Two typed for October are not two RCAs in the portal.
    const entry = m.auto ? null
      : log.byKey[obj.objLogKey(kept, obj.OBJ_KIND_PLAN, m.id)] || null;
    const s = m.auto ? counted(m, kept, now, autoAll[kept])
                     : obj.objMilestoneScore(m, log, kept, {});
    const st = m.auto ? s : obj.objPlanMonthState(m, entry, kept, now);
    return {
      period: kept, from: span[0], state: st.state, at: st.at,
      says: s.says || '',
      note: (entry && entry.notes && entry.notes['0']) || null,
      value: entry ? entry.value : null,
      total: s.value, target: s.target, fraction: s.fraction, entry: entry
    };
  });
}


/**
 * The two figures over the SMART sheet: this month, and the period so far.
 *
 * ONE SQUARE FOR EVERY ENTRY THAT HAS COME ROUND. An objective recorded once
 * in six months is one square and not six, or it would be counted as not done
 * in October, November and December for want of an entry nobody owes until
 * March. In the month's figure it stands as it is now, so there are always as
 * many squares there as there are objectives.
 */
function progress(rows, want, now) {
  const current = obj.objPeriodOf(now);
  const month = obj.objTally();
  const whole = obj.objTally();
  let base = 0;
  rows.forEach(function (r) {
    r.milestones.forEach(function (m) {
      base++;
      m.months.forEach(function (mo) {
        if (mo.from <= want && want <= mo.period) {
          obj.objCountState(month, mo.state);
        }
        if (mo.from <= current) obj.objCountState(whole, mo.state);
      });
    });
  });
  return { base: base, month: obj.objTallyShare(month),
           overall: obj.objTallyShare(whole) };
}


module.exports = { SMART, KPI_STANDARD, connect, places, isCounted, spans,
                   spanAt, monthsOf, counts, closing, counted, entriesOf, progress };
