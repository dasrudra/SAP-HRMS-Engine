/**
 * objective-group.js - which milestones belong to the same objective.
 * ===========================================================================
 *
 * THE WORKBOOK COUNTS OBJECTIVES AND THE TABLE HOLDS MILESTONES.
 *
 * Most lines of the SMART sheet carry as many of one as of the other, so
 * the page could draw a card per milestone and nobody noticed that it was
 * not drawing objectives. Two lines of v3.4 hold ONE objective with THREE
 * milestones under it, and those two came out as six cards: 17 on the
 * screen for a sheet of 13.
 *
 * NOTHING IS STORED FOR THIS. obj_plan keeps one row per milestone and
 * obj_log one square per milestone per month, exactly as they were, and
 * the grouping is read off the Objective cell that every milestone already
 * carries. So there is no migration, nothing recorded is touched, and a
 * workbook uploaded tomorrow groups itself.
 *
 * It is not in objectives.js because that file is a port, proved identical
 * to src/Objective.gs, and this is a rule Objective.gs never had.
 */

const obj = require('./objectives');
const book = require('./objective-book');


/**
 * The objectives written in one Objective cell, without their numbers.
 *
 *   '1. Ensure stable... 2. Identify... 3. Monitor...'   ->  three
 *   '4. Promote TVL culture, ethics...'                  ->  one
 *   "The 'Go-to-Market' strategy for EAS services."      ->  one
 *   '' or '-'                                            ->  none
 *
 * COUNTED IN SEQUENCE, FROM WHATEVER NUMBER IT OPENS WITH. The People &
 * Organization objectives are numbered 1 to 4 down four separate lines, so
 * a cell holding one objective can open with a 4 - and what makes a cell
 * hold two is finding a 5 after it, not finding any number at all. Text
 * like "99.5%", "Phase 2" or "October 2026 to March 2027" is therefore
 * never taken for the start of another one.
 */
function objectivesIn(text) {
  const said = String(text === null || text === undefined ? '' : text)
    .replace(/\s+/g, ' ')
    .trim();
  // A dash is how somebody fills in a cell they have nothing to put in.
  if (!/[\p{L}\p{N}]/u.test(said)) return [];

  const opens = /^(\d{1,2})\s*[.)](?!\d)\s*/.exec(said);
  if (!opens) return [said];

  const out = [];
  let number = Number(opens[1]);
  let rest = said.slice(opens[0].length);

  for (;;) {
    // With words after it: "from Phase 1 to Phase 2." ends on a number and
    // begins nothing.
    const next = new RegExp('\\s' + (number + 1) +
                            '\\s*[.)](?!\\d)\\s*(?=\\S)').exec(rest);
    if (!next) { out.push(rest.trim()); break; }
    out.push(rest.slice(0, next.index).trim());
    rest = rest.slice(next.index + next[0].length);
    number++;
  }
  return out.filter(Boolean);
}


/**
 * The objectives of a plan, each with the milestones under it.
 *
 *   [ { id, title, milestones: [m, ...] }, ... ]
 *
 * `milestones` is a flat list; each one needs an id, a category and the
 * text of its Objective cell. The objects are handed back as they came.
 *
 * TWO MILESTONES SHARE A LINE OF THE SHEET when their category and their
 * Objective cell are the same words. Not when their row_id matches: a
 * milestone keeps the row it was first given, through any number of
 * uploads, so the three milestones of one line can carry two row ids.
 * smartKey is what the upload matches wording with, so a curly quote or a
 * trailing full stop does not split a line in two here either.
 *
 * THEN THE LINE IS READ.
 *
 *   one objective in the cell   all of the line's milestones are its own
 *   several                     each milestone stays on its own, because
 *                               the sheet pairs them by position and the
 *                               position is not stored. Four objectives
 *                               and four milestones is four either way.
 *   none                        each on its own: an empty cell is not
 *                               something two milestones have in common.
 *
 * `title` is the objective's own words when they are known, which is
 * whenever the cell holds one objective, and '' when they are not.
 */
function objectivesOf(milestones) {
  const byLine = {};
  const lines = [];

  (milestones || []).forEach(function (m) {
    const key = book.smartKey(m.category) + '|' + book.smartKey(m.objective);
    if (!byLine[key]) {
      byLine[key] = { said: m.objective, milestones: [] };
      lines.push(byLine[key]);
    }
    byLine[key].milestones.push(m);
  });

  const out = [];
  lines.forEach(function (line) {
    const said = objectivesIn(line.said);
    const title = said.length === 1 ? said[0] : '';

    if (title) {
      // In the order they were numbered in, whatever order the rows of the
      // plan happened to be read in.
      const mine = line.milestones.slice().sort(function (a, b) {
        return String(a.id).localeCompare(String(b.id), 'en',
                                          { numeric: true });
      });
      out.push({ id: mine[0].id, title: title, milestones: mine });
      return;
    }
    line.milestones.forEach(function (m) {
      out.push({ id: m.id, title: '', milestones: [m] });
    });
  });
  return out;
}


/**
 * One objective's square for a month, from its milestones' squares.
 *
 * DONE MEANS ALL OF IT. Two milestones of three is an objective partly
 * done, which counts with the ones that are not - the same answer
 * objPlanMonthState already gives for a counted milestone that got some of
 * the way. One made up late makes the whole of it late: the objective was
 * not finished when its month was.
 *
 * With a single milestone this is that milestone's own state, whatever it
 * is, so eleven of the thirteen count exactly as they did.
 */
function monthState(states) {
  const count = function (s) {
    return states.filter(function (x) { return x === s; }).length;
  };
  const onTime = count('done');
  const late = count('late');

  if (states.length && onTime === states.length) return 'done';
  if (states.length && onTime + late === states.length) return 'late';
  if (onTime + late + count('part') > 0) return 'part';
  return count('missed') ? 'missed' : 'pending';
}


/**
 * The two SMART figures, counted over objectives.
 *
 * The same shape and the same arithmetic as the `plan` half of
 * objProgressAll - objCountState and objTallyShare do the work here too -
 * with an objective in the place of a milestone.
 *
 *   want     the month on screen
 *   elapsed  the months that have begun, which is what `overall` covers
 *
 * Every milestone needs its `months` on it: [{ period, state }].
 */
function progressOf(objectives, want, elapsed) {
  const share = function (periods) {
    const tally = obj.objTally();
    periods.forEach(function (p) {
      objectives.forEach(function (o) {
        obj.objCountState(tally, monthState(o.milestones.map(function (m) {
          const mo = (m.months || []).filter(function (x) {
            return x.period === p;
          })[0];
          return mo ? mo.state : 'pending';
        })));
      });
    });
    return obj.objTallyShare(tally);
  };

  return { base: objectives.length,
           month: share([want]), overall: share(elapsed) };
}


module.exports = { objectivesIn, objectivesOf, monthState, progressOf };
