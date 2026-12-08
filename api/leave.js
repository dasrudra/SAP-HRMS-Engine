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
  EARNED LEAVE IS NOT GIVEN ON DAY ONE. A person must complete a year of
  service first, so somebody joining in 2027 has none in 2027.

  THE READING, which is a decision and not a fact: they get the FULL 16 in
  the first calendar year in which that year of service completes. Joining
  15 April 2027 means 0 in 2027 and 16 in 2028 - not a part-year from the
  anniversary. Changing to the stricter reading is changing the comparison
  below from the year's last day to its first.

  It makes no difference to 2027, where every current member of the team
  joined years ago and has the full 16.
*/
const SERVICE_YEARS_FOR_EARNED = 1;

/*
  THE RECORD STARTS HERE. "No 2026 data here. Will be maintained from
  January 2027."

  Which is why there is no carry-over and no opening balance: there is no
  earlier year to carry anything from. The year picker offers this year
  onwards, so that nobody records leave into 2024 by mistyping a date and
  then cannot find it again.
*/
const FIRST_YEAR = 2027;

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
const TYPES = [
  { key: 'EL',  name: 'Earned Leave',   unit: 'days',      limit: LIMIT.EL },
  { key: 'CL',  name: 'Casual Leave',   unit: 'days',      limit: LIMIT.CL },
  { key: 'SL',  name: 'Sick Leave',     unit: 'days',      limit: LIMIT.SL },
  { key: 'HD',  name: 'Half-day Leave', unit: 'half-days', limit: null },
  { key: 'LA',  name: 'Late Arrival',   unit: 'times',     limit: null },
  { key: 'EE',  name: 'Early Leave',    unit: 'times',     limit: null },
  { key: 'LWP', name: 'LWP',            unit: 'days',      limit: null }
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
 * How much earned leave this person has in this year: all of it, or none.
 *
 * Compared as strings, which is safe for yyyy-mm-dd and avoids a timezone
 * ever shifting a joining date across a year boundary - the bug that cost
 * five importers a month of wrong dates earlier in this project.
 */
function earnedEntitlement(person, year) {
  const j = joinDate(person);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(j)) return 0;

  const anniversary =
    (Number(j.slice(0, 4)) + SERVICE_YEARS_FOR_EARNED) + j.slice(4);

  // "by the last day of the year", which is the generous reading. See the
  // note on SERVICE_YEARS_FOR_EARNED.
  return anniversary <= (year + '-12-31') ? LIMIT.EL : 0;
}


/**
 * This person's allowance of one type in one year.
 *
 * CASUAL AND SICK ARE NOT PRO-RATED. Whoever joins gets the whole year's
 * allowance from their first day - 10 casual and 14 sick, in September as
 * much as in January. The workbook does the same thing by hard-coding
 * them, which looked like an oversight until it turned out to be the
 * policy.
 */
function entitlement(person, key, year) {
  const j = joinDate(person);
  const joinYear = Number(j.slice(0, 4));

  // Not employed yet: no allowance of anything.
  if (!joinYear || joinYear > year) return 0;

  if (key === 'EL') return earnedEntitlement(person, year);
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
function usage(rows, year, employeeId, extra) {
  const typed = { EL: 0, CL: 0, SL: 0, HD: 0, LA: 0, EE: 0, LWP: 0 };

  function take(row) {
    if (!row) return;
    if (String(row.status) !== 'Approved') return;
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
      taken: use.typed[key],
      fromHalfDays: key === 'CL' ? use.halfFromCasual
                  : (key === 'EL' ? use.halfFromEarned : 0),
      spent: spent,
      left: round1(allowed - spent),
      negative: round1(allowed - spent) < 0
    };
  });

  const allowed = round1(lines.reduce(function (s, l) { return s + l.allowed; }, 0));
  const spent = round1(lines.reduce(function (s, l) { return s + l.spent; }, 0));

  return {
    employeeId: person && (person.employee_id || person.id) || '',
    year: year,
    lines: lines,
    counted: COUNTED_TYPES.map(function (key) {
      return { key: key, name: nameOf(key), unit: unitOf(key), total: use.counted[key] };
    }),
    totals: { allowed: allowed, spent: spent, left: round1(allowed - spent) },
    earnedNotYet: entitlement(person, 'EL', year) === 0 &&
                  Number(joinDate(person).slice(0, 4)) <= year &&
                  hasJoinDate(person),

    /*
      A MISSING JOINING DATE MUST NOT LOOK LIKE A FINISHED CALCULATION.

      Earned leave depends entirely on length of service, so a directory
      row with no joining date produces 0 earned days - which is
      indistinguishable, on screen, from somebody who correctly has none.
      Thirty-six people showing 0 earned leave because a column was never
      filled in is the kind of wrong figure that gets believed.

      So it is reported separately, and the screen says "joining date
      missing" instead of printing a zero and hoping.
    */
    joiningDateMissing: !hasJoinDate(person),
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
    const j = joinDate(p);
    if (!j) return false;
    if (!isActive(p)) return false;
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
    const j = joinDate(p);
    if (!j) { out.push({ person: p, why: 'no joining date on the directory row' }); return; }
    if (!isActive(p)) { out.push({ person: p, why: 'marked inactive' }); return; }
    if (Number(j.slice(0, 4)) > year || (from && j > from)) {
      out.push({ person: p, why: 'had not joined on ' + from + ' (joined ' + j + ')' });
      return;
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
  SERVICE_YEARS_FOR_EARNED: SERVICE_YEARS_FOR_EARNED,
  FIRST_YEAR: FIRST_YEAR,
  round1: round1,
  yearOf: yearOf,
  unitOf: unitOf,
  nameOf: nameOf,
  isCounted: isCounted,
  joinDate: joinDate,
  hasJoinDate: hasJoinDate,
  isActive: isActive,
  earnedEntitlement: earnedEntitlement,
  entitlement: entitlement,
  usage: usage,
  position: position,
  bulkTargets: bulkTargets,
  bulkSkipped: bulkSkipped,
  problemWith: problemWith,
  spanDays: spanDays
};
