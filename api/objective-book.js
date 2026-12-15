/**
 * objective-book.js - reading the objective workbook, and saying what moved.
 * ===========================================================================
 *
 * The department maintains the objectives in Excel and will go on doing
 * so: v3.4 is the fourth revision of this half-year alone. So the workbook
 * is the source for what the objectives ARE, and this system is the record
 * of how they are GOING. Those are two different things and this file only
 * touches the first.
 *
 * SHAPED LIKE THE ATTENDANCE CROSSCHECK, ON PURPOSE.
 *
 * The browser turns the chosen sheet into tab-separated text with SheetJS
 * and posts that; the server parses it. One upload mechanism in the system,
 * not two, and the server never needs a spreadsheet library. attendance.js
 * does the same thing for HR's monthly file, down to the dry run first:
 * nothing is written until somebody has read what would change.
 *
 * COLUMNS ARE FOUND BY THEIR HEADING, NEVER BY POSITION.
 *
 * v3.4 added "Closing Objectives" as the SECOND column, pushing everything
 * after it one to the right. A reader counting columns would have gone on
 * working and filed every category under the wrong heading. Headings move
 * too, but they move visibly.
 */


/*
  WHAT THE SHEET MUST HAVE, AND WHAT IS OPTIONAL.

  Only four are required: an id to key on, a name to show, a group to file
  it under and a frequency to decide how many squares a month it gets.
  Everything else may be blank in a legitimate row - plenty of RMG-only
  objectives have no MG person and no MG t-codes - and demanding them would
  reject the real file.
*/
const NEED = ['Objective ID', 'Objective name', 'Group', 'Frequency'];

const FIELD = {
  'Objective ID':             'id',
  'Closing Objectives':       'closing',
  'Category':                 'category',
  'Objective name':           'name',
  'Group':                    'group',
  'Area':                     'area',
  'KPI':                      'kpi',
  'Objective / Description':  'description',
  'Target':                   'target',
  'Measurement Method':       'method',
  'Frequency':                'frequency',
  'Responsible Person':       'owner',
  'Responsible Person [MG]':  'ownerMg',
  'Related T-codes [RMG]':    'tcodesRmg',
  'Related T-codes [MG]':     'tcodesMg',
  'Remarks / Outcome':        'remarks'
};

/* The fields compared row against row to decide whether anything changed. */
const COMPARED = ['closing', 'category', 'name', 'group', 'area', 'kpi',
                  'description', 'target', 'method', 'frequency',
                  'owner', 'ownerMg', 'tcodesRmg', 'tcodesMg', 'remarks'];


/*
  A heading matches however it was typed. Excel columns pick up trailing
  spaces from editing and non-breaking spaces from pasting, and both are
  invisible in the cell - so "Group " would simply not be found, and the
  file would be rejected for missing a column that is plainly there.
*/
function headingKey(text) {
  return String(text === null || text === undefined ? '' : text)
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const BY_HEADING = {};
Object.keys(FIELD).forEach(function (h) { BY_HEADING[headingKey(h)] = FIELD[h]; });


function cell(text) {
  return String(text === null || text === undefined ? '' : text)
    .replace(/ /g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}


/**
 * The Unique Roles sheet, as tab-separated text.
 *
 *   { ok: true, rows: [...], problems: [...] }
 *   { ok: false, error: '...' }
 *
 * problems are rows this could not use. They do not stop the import -
 * ninety-five good rows should not be thrown away over one bad one - but
 * every one of them is named on screen before anything is written.
 */
function parseRoles(text) {
  const lines = String(text || '').split(/\r\n|\r|\n/);

  /*
    THE HEADING ROW IS FOUND, NOT ASSUMED TO BE THE FIRST.

    It is row 1 in v3.4 and was row 3 in an earlier revision, under a title
    and a blank. Looking for the row that actually carries the headings
    costs a loop and survives somebody adding a title back.
  */
  let at = -1;
  let head = null;
  for (let i = 0; i < Math.min(lines.length, 12); i++) {
    const cols = lines[i].split('\t').map(headingKey);
    const hits = NEED.filter(function (n) {
      return cols.indexOf(headingKey(n)) !== -1;
    });
    if (hits.length === NEED.length) { at = i; head = cols; break; }
  }

  if (at === -1) {
    return { ok: false,
      error: 'That sheet does not have the Unique Roles headings on it. ' +
             'It needs ' + NEED.join(', ') + ' - the sheet called ' +
             '"Objective_Unique Roles" in the workbook.' };
  }

  const where = {};
  head.forEach(function (h, i) {
    const f = BY_HEADING[h];
    if (f && where[f] === undefined) where[f] = i;
  });

  const rows = [];
  const problems = [];
  const seen = {};

  for (let i = at + 1; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw || !raw.trim()) continue;
    const cols = raw.split('\t');

    const row = {};
    Object.keys(where).forEach(function (f) {
      row[f] = cell(cols[where[f]]);
    });

    if (!row.id) continue;              /* a blank or a total line */

    const line = i + 1;
    if (!row.name) {
      problems.push({ line: line, id: row.id, why: 'it has no objective name' });
      continue;
    }
    if (!row.group) {
      problems.push({ line: line, id: row.id, why: 'it has no group' });
      continue;
    }
    if (seen[row.id]) {
      problems.push({ line: line, id: row.id,
        why: 'that id is already on line ' + seen[row.id] });
      continue;
    }
    seen[row.id] = line;

    /*
      KPI BECOMES A BOOLEAN HERE AND NOWHERE ELSE.

      objProgressAll filters the EAS objectives with `!t.kpi`. The string
      "No" is truthy in JavaScript, so storing the word would exclude
      every row and both summary cards would read zero - the page would
      look like nobody had done anything all period. The ^y test is the
      same one Objective.gs used; see 06-objectives.sql.
    */
    row.kpi = /^y/i.test(row.kpi || '');
    row.frequency = row.frequency || 'Monthly';
    rows.push(row);
  }

  if (!rows.length) {
    return { ok: false,
      error: 'That sheet has the right headings but no objectives under ' +
             'them.' };
  }

  return { ok: true, rows: rows, problems: problems };
}


/**
 * What the workbook would change.
 *
 *   { added: [...], changed: [{id, name, fields:[{field, from, to}]}],
 *     removed: [...], same: n }
 *
 * WHY REMOVALS ARE LISTED AND NOT PERFORMED QUIETLY.
 *
 * An objective that disappears from the sheet takes its recorded progress
 * with it - obj_task_owner cascades, and the log rows stop being reachable.
 * That is the right thing when an objective is genuinely dropped and a
 * disaster when somebody uploaded the wrong sheet or a filtered copy, which
 * is exactly what a half-finished export looks like. So they are counted,
 * named, and adopted only once somebody has read the list.
 */
function compareRoles(parsed, stored) {
  const have = {};
  (stored || []).forEach(function (s) { have[s.objective_id] = s; });

  const added = [];
  const changed = [];
  let same = 0;

  const fromDb = function (s, field) {
    switch (field) {
      case 'closing':     return cell(s.closing_objective);
      case 'category':    return cell(s.category);
      case 'name':        return cell(s.objective_name);
      case 'group':       return cell(s.grp);
      case 'area':        return cell(s.area);
      case 'kpi':         return s.kpi === true;
      case 'description': return cell(s.description);
      case 'target':      return cell(s.target);
      case 'method':      return cell(s.method);
      case 'frequency':   return cell(s.frequency);
      case 'owner':       return cell(s.owner);
      case 'ownerMg':     return cell(s.owner_mg);
      case 'tcodesRmg':   return cell(s.tcodes_rmg);
      case 'tcodesMg':    return cell(s.tcodes_mg);
      case 'remarks':     return cell(s.remarks);
      default:            return '';
    }
  };

  (parsed.rows || []).forEach(function (r) {
    const s = have[r.id];
    if (!s) { added.push({ id: r.id, name: r.name, group: r.group }); return; }

    const fields = [];
    COMPARED.forEach(function (f) {
      const was = fromDb(s, f);
      const now = f === 'kpi' ? r.kpi === true : cell(r[f]);
      if (String(was) !== String(now)) {
        fields.push({ field: f, from: String(was), to: String(now) });
      }
    });

    if (fields.length) changed.push({ id: r.id, name: r.name, fields: fields });
    else same++;
  });

  const inFile = {};
  (parsed.rows || []).forEach(function (r) { inFile[r.id] = true; });
  const removed = (stored || [])
    .filter(function (s) { return !inFile[s.objective_id]; })
    .map(function (s) {
      return { id: s.objective_id, name: s.objective_name, group: s.grp };
    });

  return { added: added, changed: changed, removed: removed, same: same };
}


module.exports = { NEED, FIELD, COMPARED, headingKey, cell,
                   parseRoles, compareRoles };
