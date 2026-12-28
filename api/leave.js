/**
 * leave.js - the annual leave arithmetic, and nothing else.
 * ===========================================================================
 *
 * NO DATABASE, NO EXPRESS, NO DOM. Every function here takes plain data and
 * returns plain data, which is the only reason leave-test.js can check the
 * rules without a server running. server.js reads rows and hands them over;
 * this file decides what they mean.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT REPLACES
 * ---------------------------------------------------------------------------
 *
 * TVL-EAS_Annual_Leave_Dashboard.xlsx, Annual Summary, columns E / H / K -
 * the same SUMIFS written out 108 times:
 *
 *     =SUMIFS('Leave Transactions'!$E$2:$E$301,
 *             'Leave Transactions'!$A$2:$A$301, $A2,
 *             'Leave Transactions'!$D$2:$D$301, "Earned Leave",
 *             'Leave Transactions'!$F$2:$F$301, "Approved",
 *             'Leave Transactions'!$C$2:$C$301, ">="&DATE(Dashboard!$C$3,1,1),
 *             'Leave Transactions'!$C$2:$C$301, "<"&DATE(Dashboard!$C$3+1,1,1))
 *
 * Read it back and it says: this person, this type, approved only, inside
 * the chosen year. usage() below is that sentence, once, for all seven
 * types at a time.
 *
 * ---------------------------------------------------------------------------
 * WHY THE TYPES CANNOT BE CALCULATED SEPARATELY
 * ---------------------------------------------------------------------------
 *
 * A half-day leave spends half a day of CASUAL leave, and once casual is
 * finished it spends EARNED leave instead. So "how much earned leave has
 * this person used" cannot be answered without first knowing how much
 * casual leave was left, which is why usage() returns every figure in one
 * object rather than offering a spentOn(type) function. A per-type function
 * would have to recompute the other types internally, and the first caller
 * to use it in a loop would get the arithmetic right and the performance
 * wrong.
 *
 * ---------------------------------------------------------------------------
 * ONLY "Approved" COUNTS
 * ---------------------------------------------------------------------------
 *
 * Pending and Rejected rows are stored, listed and shown with their pill,
 * and change no balance. That is the workbook's rule - its Read Me sheet
 * says "only Approved counts" - and it is kept because the Status column
 * here is a field somebody sets, not a request anybody has to act on.
 */

'use strict';

/*
  THE THREE ALLOWANCES, AND THE ONLY PLACE THEY ARE WRITTEN.

  Not a database table, and db/25-leave.sql carries the note explaining
  why: there is one set of figures, it applies to everybody, and a
  leave_entitlement table would put a join in front of every balance for
  flexibility nobody has asked for. When a second set is genuinely needed,
  the table is the right answer. Until then, changing a policy is changing
  a number here.
*/
const LIMIT = { EL: 16, CL: 10, SL: 14 };

/*
  EARNED LEAVE IS EARNED THE YEAR BEFORE IT IS TAKEN.

      a year's workdays / 18  =  the earned leave of the year after

  A part of a day up to a half counts as a half and a part over a half as a
  whole one: 14.44 is 14.5 and 14.65 is 15. The workdays are the Present
  column of HR's attendance file, added up over the files of the year, so the
  figure for next year grows with every upload until December is in.

  A figure somebody knows, in person.elKnown, wins over the sum. And 2025's
  workdays are not to be had, so what anybody else had for 2026 is NOT KNOWN,
  and null says so: what they took is shown, and no balance. 2026's own
  workdays are 2027's leave and nothing to do with it. From 2027, no workdays
  the year before is no earned leave.

  Casual and sick leave are the same for everybody, with no pro-rata. A
  joining date still decides who a bulk entry reaches, and one that is not
  known is treated as "was here".
*/
const EARN_DAYS = 18;

function earnedFrom(days) {
  return Math.ceil(Math.round((Number(days) || 0) * 100) * 2 /
                   (EARN_DAYS * 100)) / 2;
}

/** The workdays a year's earned leave comes from, or null. */
function workdaysBehind(person, year) {
  const worked = person && person.workdays || {};
  if ((person && person.elKnown || {})[year] !== undefined) return null;
  return worked[year - 1] === undefined ? null
    : { days: worked[year - 1], year: year - 1 };
}

/**
 * Which workday rows stand, out of one person's. The newest first: one that
 * covers days a newer one already covers has been replaced by it.
 */
function standing(rows) {
  const kept = [];
  (rows || []).slice().sort(function (a, b) { return b.id - a.id; })
    .forEach(function (r) {
      if (!kept.some(function (k) {
        return r.from <= k.to && k.from <= r.to;
      })) kept.push(r);
    });
  return kept;
}

/*
  THE RECORD STARTS HERE, AND IT STARTS EARLIER THAN IT USED TO.

  This was 2027, on the rule written at the time: "No 2026 data here.
  Will be maintained from January 2027." That stopped being true the
  day HR's attendance export went in - January to November 2026 is
  real, recorded, and December follows at the end of this month.

  It was not only the picker's lower bound. The year a screen OPENS on
  is max(this, the current year), so through the whole of 2026 the
  Annual Leave screen opened on an empty 2027 while the year that
  actually held the data sat one choice away. Picking 2026 worked and
  refreshing threw it away again, which reads as the data vanishing.

  Still the reason there is no carry-over and no opening balance: there
  is no earlier year to carry anything from. And still a floor, so that
  nobody records leave into 2024 by mistyping a date and then cannot
  find it again.
*/
const FIRST_YEAR = 2026;

/*
  THE SEVEN TYPES.

  `unit` is not decoration: it is what the quantity column means for that
  type, and getting it wrong is how three late arrivals become three days
  of leave. db/25-leave.sql explains why the column is called qty rather
  than days.

  `limit` null means there is no allowance to run out of. Those four are
  COUNTED - they appear on the screen as totals, never as balances, because
  a number with no limit behind it is not a balance and should not be drawn
  like one.
*/
/*
  `short` is for the small tiles, where the full name does not fit. It is a
  field and not a string operation, because the obvious operation -
  stripping " Leave" and shortening what is left - turned "Late Arrival"
  into "Late Late" on the portal card. A name is data.
*/
const TYPES = [
  { key: 'EL',  name: 'Earned Leave',   short: 'Earned',   unit: 'days',      limit: LIMIT.EL },
  { key: 'CL',  name: 'Casual Leave',   short: 'Casual',   unit: 'days',      limit: LIMIT.CL },
  { key: 'SL',  name: 'Sick Leave',     short: 'Sick',     unit: 'days',      limit: LIMIT.SL },
  { key: 'HD',  name: 'Half-day Leave', short: 'Half-day', unit: 'half-days', limit: null },
  { key: 'LA',  name: 'Late Arrival',   short: 'Late',     unit: 'times',     limit: null },
  { key: 'EE',  name: 'Early Leave',    short: 'Early',    unit: 'times',     limit: null },
  { key: 'LWP', name: 'LWP',            short: 'LWP',      unit: 'days',      limit: null }
];

/** The three with an allowance, in the order every screen shows them. */
const ALLOWANCE_TYPES = ['EL', 'CL', 'SL'];

/** The four that are counted and spend nothing. HD is the exception that
    spends something anyway, which is why it is in both lists. */
const COUNTED_TYPES = ['HD', 'LA', 'EE', 'LWP'];

const BY_KEY = {};
TYPES.forEach(function (t) { BY_KEY[t.key] = t; });


/*
  ONE DECIMAL PLACE, ON EVERY SUM.

  qty is numeric(5,1), so a tenth of a day is a legal quantity, and adding
  tenths in binary floating point does not give a tenth: 0.1 + 0.2 is
  0.30000000000000004. Left alone that reaches the screen as 2.9000000000001
  days of casual leave, and reaches a test as an assertion that will not
  compare equal.

  Applied to the accumulated totals rather than to each addition, so the
  rounding happens once per figure instead of compounding.
*/
function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

/** The calendar year a row belongs to, taken from its start date. */
function yearOf(row) {
  return Number(String(row && (row.date_from || row.from) || '').slice(0, 4)) || 0;
}

/** The unit a type counts in, for a label. */
function unitOf(key) {
  return BY_KEY[key] ? BY_KEY[key].unit : 'days';
}

/** The name a person reads, for a label. */
function nameOf(key) {
  return BY_KEY[key] ? BY_KEY[key].name : String(key || '');
}

/** The same name cut down for a tile that cannot hold the full one. */
function shortOf(key) {
  return BY_KEY[key] ? BY_KEY[key].short : String(key || '');
}

/** True for the four that have no allowance behind them. */
function isCounted(key) {
  return COUNTED_TYPES.indexOf(key) !== -1;
}

/** True when the directory row carries a joining date that is a date. */
function hasJoinDate(person) {
  return /^\d{4}-\d{2}-\d{2}$/.test(joinDate(person));
}

/** The joining date as yyyy-mm-dd, whatever shape it arrived in. */
function joinDate(person) {
  const raw = person && (person.joining_date || person.joined);
  if (!raw) return '';
  if (raw instanceof Date) {
    return raw.toISOString().slice(0, 10);
  }
  return String(raw).slice(0, 10);
}


/**
 * This person's allowance of one type in one year.
 *
 * Casual and sick leave in full, for anybody employed in that year. Earned
 * leave from `person.workdays`, which is { year: days } - see EARN_DAYS.
 *
 * A KNOWN JOINING DATE IN A LATER YEAR is the one thing that takes an
 * allowance away, because somebody who starts in 2028 has no 2027 leave to
 * show. An UNKNOWN joining date is not evidence of anything and must not
 * be read as one: the directory has carried no joining dates at all until
 * now, and treating blank as "not employed" would show every one of the 36
 * a screen full of zeroes.
 */
function entitlement(person, key, year) {
  const joinYear = Number(joinDate(person).slice(0, 4));
  if (joinYear && joinYear > year) return 0;

  if (key === 'EL') {
    const known = (person && person.elKnown || {})[year];
    if (known !== undefined) return known;
    const from = workdaysBehind(person, year);
    if (from) return earnedFrom(from.days);
    return year <= FIRST_YEAR ? null : 0;      // null: nobody knows it
  }
  if (key === 'CL') return LIMIT.CL;
  if (key === 'SL') return LIMIT.SL;

  // The counted types have no allowance to be entitled to.
  return 0;
}


/**
 * Everything one person spent in one year, from their own rows.
 *
 * `rows` may be that person's rows or every row in the table - anything
 * belonging to somebody else is ignored only if `employeeId` is given, so
 * callers that have already filtered can leave it out.
 *
 * `extra` is a row that has not been saved yet. It is what lets the screen
 * show the balance the entry form is about to produce, before the button
 * is pressed, and it goes through exactly the same arithmetic as a stored
 * row rather than through a second copy of the rules that would drift.
 */
/**
 * Does this row move a balance?
 *
 * ONE ANSWER, IN ONE PLACE, because there were about to be three. The
 * balances ask it here, the month chart asks it in leave-store.js and the
 * counted-type strips ask it in the browser, and all three used to spell
 * it out as `status !== 'Approved'`. Undone rows made that a rule with two
 * halves, and a rule with two halves copied into three files is a rule
 * that will shortly disagree with itself.
 *
 * Approved AND NOT UNDONE. A rejected row is a decision; an undone row is
 * a typing mistake somebody took back. Neither spends anything, and both
 * stay on the screen.
 */
function counts(row) {
  return !!row && String(row.status) === 'Approved' && !row.undone;
}


function usage(rows, year, employeeId, extra) {
  const typed = { EL: 0, CL: 0, SL: 0, HD: 0, LA: 0, EE: 0, LWP: 0 };

  function take(row) {
    if (!row) return;
    if (!counts(row)) return;
    if (yearOf(row) !== year) return;
    if (employeeId && String(row.employee_id || row.emp) !== String(employeeId)) return;
    const key = String(row.leave_type || row.k || '');
    if (!(key in typed)) return;        // an unknown type spends nothing
    typed[key] += Number(row.qty) || 0;
  }

  (rows || []).forEach(take);
  take(extra);

  Object.keys(typed).forEach(function (k) { typed[k] = round1(typed[k]); });

  /*
    THE HALF-DAY RULE, which is the only part of this that is not a sum.

        0.5 day per half-day leave, out of CASUAL leave.
        Once casual leave is finished, out of EARNED leave.

    Note what does NOT happen: an ordinary casual row that takes somebody
    past 10 days stays where it is and shows negative, the way the workbook
    allows. Only the half-day portion moves across. That distinction is
    deliberate - it was given as a rule about half-days, not as a rule
    about casual leave overflowing - and it is the one thing in this file
    most likely to be misremembered later, so: an overdrawn casual balance
    is not a bug.
  */
  const halfDays = round1(typed.HD * 0.5);
  const casualRoom = Math.max(0, round1(LIMIT.CL - typed.CL));
  const halfFromCasual = round1(Math.min(halfDays, casualRoom));
  const halfFromEarned = round1(halfDays - halfFromCasual);

  return {
    // what the rows literally said, per type, before any rule was applied
    typed: typed,

    // the half-day rule, shown rather than hidden, because a person
    // looking at their earned leave is owed an explanation of why it moved
    halfDays: halfDays,
    halfFromCasual: halfFromCasual,
    halfFromEarned: halfFromEarned,

    // what each allowance actually cost
    spent: {
      EL: round1(typed.EL + halfFromEarned),
      CL: round1(typed.CL + halfFromCasual),
      SL: typed.SL
    },

    // the four with no limit, counted
    counted: {
      HD: typed.HD, LA: typed.LA, EE: typed.EE, LWP: typed.LWP
    }
  };
}


/**
 * One person's whole position in one year: the shape every screen wants.
 */
function position(person, rows, year, extra) {
  const use = usage(rows, year, person && (person.employee_id || person.id), extra);

  const lines = ALLOWANCE_TYPES.map(function (key) {
    const allowed = entitlement(person, key, year);
    const spent = use.spent[key];
    return {
      key: key,
      name: nameOf(key),
      allowed: allowed,
      /* what an earned figure was worked out from, for the screens to say */
      earned: key === 'EL' ? workdaysBehind(person, year) : null,
      taken: use.typed[key],
      fromHalfDays: key === 'CL' ? use.halfFromCasual
                  : (key === 'EL' ? use.halfFromEarned : 0),
      spent: spent,
      left: allowed === null ? null : round1(allowed - spent),
      negative: allowed !== null && round1(allowed - spent) < 0
    };
  });

  /* Everything taken; and what is left of the allowances that are known. */
  const sum = function (f) {
    return round1(lines.reduce(function (s, l) { return s + (l[f] || 0); }, 0)); };

  return {
    employeeId: person && (person.employee_id || person.id) || '',
    year: year,
    lines: lines,
    counted: COUNTED_TYPES.map(function (key) {
      return { key: key, name: nameOf(key), short: shortOf(key),
               unit: unitOf(key), total: use.counted[key] };
    }),
    totals: { allowed: sum('allowed'), spent: sum('spent'), left: sum('left'),
              partial: lines.some(function (l) { return l.allowed === null; }) },

    /*
      No earnedNotYet and no joiningDateMissing. Both existed to explain a
      zero that a missing or recent joining date had caused, and no
      allowance depends on a joining date any more - so there is no zero
      left to explain, and a warning about a blank column would be telling
      somebody about a problem they do not have.
    */
    usage: use
  };
}


/*
  ---------------------------------------------------------------------------
  RECORDING FOR EVERYBODY AT ONCE
  ---------------------------------------------------------------------------

  Choosing All employees writes one row per person. Two kinds of person
  must not get one, and the screen says so before the button is pressed
  rather than afterwards:

    * anybody who had not joined by the start date. Seven casual days
      dated May should not land on somebody who starts in September, and
      it is the sort of thing nobody notices until the person asks why
      their casual leave is already gone.

    * anybody marked inactive. They have left; their history stays, and
      nothing new is added to it.
*/
function isActive(person) {
  // The directory's column is `is_active` in some shapes and `active` in
  // others. Absent means active - the team table's rows are current staff
  // unless something says otherwise.
  if (!person) return false;
  if (typeof person.active === 'boolean') return person.active;
  if (typeof person.is_active === 'boolean') return person.is_active;
  return true;
}

function bulkTargets(people, fromDate, year) {
  const from = String(fromDate || '').slice(0, 10);
  return (people || []).filter(function (p) {
    if (!isActive(p)) return false;

    /*
      NO JOINING DATE MEANS INCLUDED. The directory has carried none at all
      until now, so reading blank as "was not here" would make every bulk
      entry quietly reach nobody - which looks exactly like a working
      screen that saved nothing. A date is a reason to EXCLUDE somebody;
      its absence is not a reason to.
    */
    const j = joinDate(p);
    if (!j) return true;

    if (Number(j.slice(0, 4)) > year) return false;
    return !from || j <= from;
  });
}

/** The same list inverted, each with the reason - which is what the
    preview shows, because "6 of 8" without the two names is a worry
    rather than a reassurance. */
function bulkSkipped(people, fromDate, year) {
  const from = String(fromDate || '').slice(0, 10);
  const out = [];
  (people || []).forEach(function (p) {
    if (!isActive(p)) { out.push({ person: p, why: 'marked inactive' }); return; }
    const j = joinDate(p);
    if (!j) return;                 /* included above, so not skipped here */
    if (Number(j.slice(0, 4)) > year || (from && j > from)) {
      out.push({ person: p, why: 'had not joined on ' + from + ' (joined ' + j + ')' });
    }
  });
  return out;
}


/*
  ---------------------------------------------------------------------------
  CHECKING A ROW BEFORE IT IS WRITTEN
  ---------------------------------------------------------------------------

  Returns a string saying what is wrong, or '' when the row is fine. A
  string rather than a thrown error because every caller wants to show it
  to somebody.
*/
function problemWith(row) {
  if (!row) return 'nothing to save';
  if (!String(row.employee_id || '').trim()) return 'no employee';
  if (!BY_KEY[String(row.leave_type || '')]) {
    return 'unknown leave type: ' + String(row.leave_type || '(blank)');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(row.date_from || ''))) {
    return 'the date must be a real date, as yyyy-mm-dd';
  }
  if (row.date_to && !/^\d{4}-\d{2}-\d{2}$/.test(String(row.date_to))) {
    return 'the end date must be a real date, as yyyy-mm-dd';
  }
  if (row.date_to && String(row.date_to) < String(row.date_from)) {
    return 'the leave cannot end before it starts';
  }
  const qty = Number(row.qty);
  if (!(qty > 0)) return 'the quantity must be more than nothing';
  if (qty > 366) return 'the quantity is too large to be a year of leave';
  if (Math.round(qty * 10) !== qty * 10) {
    return 'the quantity may go to one decimal place, no finer';
  }
  if (['Approved', 'Pending', 'Rejected'].indexOf(String(row.status)) === -1) {
    return 'status must be Approved, Pending or Rejected';
  }
  return '';
}

/** How many calendar days a date range covers, both ends included. */
function spanDays(from, to) {
  if (!to || to === from) return 1;
  const a = Date.parse(String(from) + 'T00:00:00Z');
  const b = Date.parse(String(to) + 'T00:00:00Z');
  if (isNaN(a) || isNaN(b) || b < a) return 0;
  return Math.round((b - a) / 86400000) + 1;
}


module.exports = {
  LIMIT: LIMIT,
  TYPES: TYPES,
  ALLOWANCE_TYPES: ALLOWANCE_TYPES,
  COUNTED_TYPES: COUNTED_TYPES,
  FIRST_YEAR: FIRST_YEAR,
  earnedFrom: earnedFrom,
  standing: standing,
  round1: round1,
  yearOf: yearOf,
  unitOf: unitOf,
  nameOf: nameOf,
  shortOf: shortOf,
  isCounted: isCounted,
  counts: counts,
  joinDate: joinDate,
  hasJoinDate: hasJoinDate,
  isActive: isActive,
  entitlement: entitlement,
  usage: usage,
  position: position,
  bulkTargets: bulkTargets,
  bulkSkipped: bulkSkipped,
  problemWith: problemWith,
  spanDays: spanDays
};
