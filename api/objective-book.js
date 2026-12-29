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
                  'owner', 'tcodesRmg', 'tcodesMg', 'remarks'];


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
    /*
      A CELL'S OWN LINE BREAK BECOMES A SPACE HERE, and is split on before
      this only where it means something - the SMART sheet, where Alt+Enter
      is the only thing separating one milestone from the next. Two rows of
      the Unique Roles sheet have a break inside the objective name, and
      storing the marker would put a control character in the name and make
      the row differ from itself on every upload.
    */
    .replace(/\u0001/g, ' ')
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
 * What each role is shown as: { 'OJT-068': 'OJT-064' }. `stored` is in order.
 */
function numbered(stored) {
  const out = {};
  const first = /^(.*?)(\d+)$/.exec(stored.length ? stored[0].objective_id : '');
  stored.forEach(function (s, i) {
    out[s.objective_id] = !first ? s.objective_id
      : first[1] + String(Number(first[2]) + i).padStart(first[2].length, '0');
  });
  return out;
}


/** How much of two names is the same words: 0 is none of it, 1 is all. */
function alike(a, b) {
  const words = function (t) {
    return headingKey(cell(t)).split(/[^a-z0-9]+/).filter(function (w, i, all) {
      return w && all.indexOf(w) === i; }); };
  const x = words(a), y = words(b);
  if (!x.length || !y.length) return 0;
  return 2 * x.filter(function (w) { return y.indexOf(w) !== -1; }).length /
         (x.length + y.length);
}


/**
 * Puts each row of the file under the id its role already has.
 *
 * A ROLE IS KNOWN BY ITS NAME AND GROUP, AND ONLY THEN BY ITS NUMBER. What
 * people have marked is filed under the id, so a workbook whose numbers were
 * closed up after a row was taken out would otherwise hand every mark after
 * the gap to the role below. In a workbook like that a number means the one
 * on the screen, and a new role gets one nothing was ever filed under.
 *
 * ONE THAT WAS REWORDED IS FOUND BY THE WORDS IT KEPT, before its number is
 * tried. With rows taken out as well, that number belongs to another role.
 *
 * `used` is every id there has been, retired ones too.
 */
function align(rows, stored, used) {
  const key = function (name, group) {
    return headingKey(cell(name)) + '|' + headingKey(cell(group)); };
  const count = function (keys) {
    const n = {};
    keys.forEach(function (k) { n[k] = (n[k] || 0) + 1; });
    return n; };
  const inFile = count(rows.map(function (r) { return key(r.name, r.group); }));
  const onRecord = count(stored.map(function (s) {
    return key(s.objective_name, s.grp); }));
  const byName = {};
  stored.forEach(function (s) {
    byName[key(s.objective_name, s.grp)] = s.objective_id; });

  const found = rows.map(function (r) {
    const k = key(r.name, r.group);
    return inFile[k] === 1 && onRecord[k] === 1 ? byName[k] : null; });
  if (rows.every(function (r, i) { return !found[i] || found[i] === r.id; })) {
    return rows;
  }

  const taken = {};
  found.forEach(function (id) { if (id) taken[id] = true; });

  const shown = numbered(stored);
  const close = [];
  rows.forEach(function (r, i) {
    if (found[i]) return;
    stored.forEach(function (s) {
      if (taken[s.objective_id]) return;
      const like = alike(r.name, s.objective_name);
      const same = headingKey(cell(r.group)) === headingKey(cell(s.grp));
      if (like >= (same ? 0.6 : 0.8)) {
        close.push({ i: i, id: s.objective_id, like: like +
          (same ? 1 : 0) + (shown[s.objective_id] === r.id ? 0.01 : 0) });
      }
    });
  });
  close.sort(function (a, b) { return b.like - a.like; }).forEach(function (c) {
    if (found[c.i] || taken[c.id]) return;
    found[c.i] = c.id;
    taken[c.id] = true;
  });

  const byShown = {};
  Object.keys(shown).forEach(function (id) { byShown[shown[id]] = id; });
  let last = 0;
  (used || []).concat(Object.keys(shown)).forEach(function (id) {
    last = Math.max(last, Number((/^OJT-(\d+)$/.exec(id) || [])[1]) || 0); });

  return rows.map(function (r, i) {
    let id = found[i];
    if (!id && byShown[r.id] && !taken[byShown[r.id]]) id = byShown[r.id];
    if (!id) id = 'OJT-' + String(++last).padStart(3, '0');
    taken[id] = true;
    return Object.assign({}, r, { id: id, no: r.id });
  });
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
  const shown = numbered(stored || []);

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
    if (!s) { added.push({ id: r.id, no: r.no || r.id, name: r.name,
                         group: r.group }); return; }

    const fields = [];
    COMPARED.forEach(function (f) {
      const was = fromDb(s, f);
      const now = f === 'kpi' ? r.kpi === true : cell(r[f]);
      if (String(was) !== String(now)) {
        fields.push({ field: f, from: String(was), to: String(now) });
      }
    });

    if (fields.length) {
      changed.push({ id: r.id, no: shown[r.id], name: r.name, fields: fields });
    }
    else same++;
  });

  const inFile = {};
  (parsed.rows || []).forEach(function (r) { inFile[r.id] = true; });
  const removed = (stored || [])
    .filter(function (s) { return !inFile[s.objective_id]; })
    .map(function (s) {
      return { id: s.objective_id, no: shown[s.objective_id],
               name: s.objective_name, group: s.grp };
    });

  return { added: added, changed: changed, removed: removed, same: same };
}


/*
  ===========================================================================
   THE SMART SHEET
  ===========================================================================

  A different shape entirely from Unique Roles, and it has to be, because
  nobody maintains it as a table. One spreadsheet row is one CATEGORY, its
  Milestones cell holds several numbered milestones in one block of text,
  and the Category cell is left blank on continuation rows because a human
  reading it down the page can see which heading it belongs under.

  So: four required headings, found wherever they are; blank Category
  inherited downward; the Milestones cell split on its own numbering.
*/
const SMART_NEED = ['Category', 'Objective', 'Milestones', 'Weightage'];

const SMART_FIELD = {
  'Category':          'category',
  'Objective':         'objective',
  'Objective details': 'details',
  'Milestones':        'milestone',
  'Weightage':         'weight',
  'Expected Outcome':  'outcome'
};

const SMART_BY_HEADING = {};
Object.keys(SMART_FIELD).forEach(function (h) {
  SMART_BY_HEADING[headingKey(h)] = SMART_FIELD[h];
});

/* The fields a sheet is allowed to correct on a milestone already on record. */
const SMART_COMPARED = ['category', 'objective', 'details', 'weight',
                        'outcome', 'trackedBy', 'source'];

/*
  The page sends a cell's own line breaks as this, because a real newline
  in the stream is the end of a row. Excel's Alt+Enter is the only thing
  that separates one milestone from the next, so it cannot be thrown away
  the way a stray tab can.
*/
const BREAK = String.fromCharCode(1);


/**
 * A cell with its line breaks kept, as real newlines.
 */
function lines(text) {
  return String(text === null || text === undefined ? '' : text)
    .split(BREAK)
    .map(function (l) { return cell(l); })
    .filter(function (l) { return l !== ''; });
}


/**
 * The key a milestone is matched on, between a sheet and the database.
 *
 * WHY NOT THE milestone_id. The sheet has no id column, and never will -
 * it is a document people read, not a table. So the text is the only thing
 * the two sides share.
 *
 * WHAT IS THROWN AWAY, AND WHY EACH ONE HAS TO BE.
 *
 *   the leading "3. "   it is the position in a cell, not part of the
 *                       milestone. Inserting one above renumbers every
 *                       one below it, and matching on the number would
 *                       report the whole block as new.
 *   letter case         "Complete" and "complete" are the same milestone.
 *   runs of space       Excel wrapping and pasting leave them everywhere.
 *   a trailing dot      present on most and absent on a few, by typing.
 *   non-ASCII marks     a sheet maintained in Word turns ' into a curly
 *                       quote and >= into a single glyph. The same
 *                       sentence typed in two places would not match
 *                       itself, and the milestone would be reported as
 *                       new every single upload.
 */
function smartKey(text) {
  return String(text === null || text === undefined ? '' : text)
    .replace(/^\s*\d+\s*[.)]\s*/, '')
    /*
      TYPOGRAPHY FIRST, AND ONLY THEN THROW THE REST AWAY.

      A sheet maintained in Word turns ' into a curly quote, - into an en
      dash and >= into a single glyph, and does it to SOME occurrences and
      not others - whichever ones somebody retyped. Stripping the glyph to
      a space makes "the 'Go-to-Market' strategy" and "the 'Go-to-Market'
      strategy" two different milestones, so the file would add a
      duplicate of one it already had, every upload, for ever.

      So each one becomes what it was typed for, and only then is anything
      unrecognised dropped. Dropping it rather than keeping it is
      deliberate: the alternative is a key that still differs on whatever
      glyph this table has not heard of.
    */
    .replace(/[\u2018\u2019\u201a\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2265/g, '>=')
    .replace(/\u2264/g, '<=')
    .replace(/[^\x20-\x7e]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[.\s]+$/, '')
    .trim()
    .toLowerCase();
}


/*
  Find the heading row of a sheet, given the headings it must carry.
  Shared by all three sheets so that none of them assumes row 1.
*/
function headingRow(lineList, need) {
  for (let i = 0; i < Math.min(lineList.length, 12); i++) {
    const cols = lineList[i].split('\t').map(headingKey);
    const hits = need.filter(function (n) {
      return cols.indexOf(headingKey(n)) !== -1;
    });
    if (hits.length === need.length) return { at: i, head: cols };
  }
  return null;
}


/**
 * The SMART sheet, as tab-separated text with BREAK inside cells.
 *
 *   { ok: true, rows: [...], problems: [...] }
 *   { ok: false, error: '...' }
 *
 * Each row out is one milestone:
 *   { key, text, n, category, objective, details, weight, outcome, line }
 */
function parseSmart(text) {
  const all = String(text || '').split(/\r\n|\r|\n/);
  const found = headingRow(all, SMART_NEED);

  if (!found) {
    return { ok: false,
      error: 'That sheet does not have the SMART objective headings on ' +
             'it. It needs ' + SMART_NEED.join(', ') + ' - the sheet ' +
             'called "Objective_Oct-26 to Mar-27" in the workbook.' };
  }

  const where = {};
  found.head.forEach(function (h, i) {
    const f = SMART_BY_HEADING[h];
    if (f && where[f] === undefined) where[f] = i;
  });

  const rows = [];
  const problems = [];
  const seen = {};
  let category = '';

  for (let i = found.at + 1; i < all.length; i++) {
    const raw = all[i];
    if (!raw || !raw.trim()) continue;
    const cols = raw.split('\t');

    const get = function (f) {
      return where[f] === undefined ? '' : cell(cols[where[f]]);
    };
    const cat = get('category');
    const block = where.milestone === undefined
      ? '' : String(cols[where.milestone] || '');
    const weight = get('weight');

    /*
      THE TOTAL ROW IS WHERE THE TABLE ENDS.

      Under the last category comes a row carrying only the weights added
      up - 100 - and under THAT, in this workbook, sits a separate "Plan
      with Objective Setup" block with its own rows. Those are a schedule
      for writing the objectives, not objectives, and reading them would
      invent four milestones nobody asked for.

      Stopping at the total is structural: any sheet that adds up its
      weights has one, and nothing below it belongs to the table. Matching
      the words "Plan with Objective Setup" would work on this one
      workbook and break the day somebody retitles that block.
    */
    if (!lines(block).length && !cat && !get('objective') && weight) break;

    if (cat) category = cat;

    const parts = [];
    lines(block).forEach(function (l) {
      /*
        A line that opens with its own number starts a milestone. One that
        does not is the continuation of the line above - row 11 of v3.4 is
        three milestones each followed by a paragraph explaining it, and
        splitting on every newline would turn three into six.
      */
      if (/^\s*\d+\s*[.)]/.test(l) || !parts.length) parts.push(l);
      else parts[parts.length - 1] += ' ' + l;
    });

    if (!parts.length) continue;      /* a spacer, or a row still being written */

    if (!category) {
      problems.push({ line: i + 1, id: parts[0].slice(0, 40),
                      why: 'it is under no category' });
      continue;
    }

    parts.forEach(function (t, n) {
      const key = smartKey(t);
      if (!key) return;
      if (seen[key]) {
        problems.push({ line: i + 1, id: t.slice(0, 40),
          why: 'the same milestone is already on line ' + seen[key] });
        return;
      }
      seen[key] = i + 1;
      rows.push({
        key: key,
        text: t,
        n: n + 1,
        category: category,
        objective: get('objective'),
        details: get('details'),
        weight: weight,
        outcome: get('outcome'),
        line: i + 1
      });
    });
  }

  if (!rows.length) {
    return { ok: false,
      error: 'That sheet has the SMART headings but no milestones under ' +
             'them.' };
  }

  return { ok: true, rows: rows, problems: problems };
}


/*
  ===========================================================================
   THE TRACKING SHEET
  ===========================================================================

  EAS_Smart_objective_tracking.xlsx: one line per milestone saying what has
  to be produced for it and where that comes from. Optional - a workbook
  without it imports perfectly well, and the two columns simply stay as
  they were.
*/
const TRACK_NEED = ['Milestones', 'Source'];

const TRACK_FIELD = {
  'Milestones':    'milestone',
  'Tracking type': 'trackedBy',
  'Tracking type.': 'trackedBy',
  'Source':        'source'
};

const TRACK_BY_HEADING = {};
Object.keys(TRACK_FIELD).forEach(function (h) {
  TRACK_BY_HEADING[headingKey(h)] = TRACK_FIELD[h];
});


/**
 * The tracking sheet, keyed the same way the SMART sheet is.
 *
 *   { ok: true, by: { key: {trackedBy, source} }, read: n }
 *   { ok: false, error: '...' }
 */
function parseTrack(text) {
  const all = String(text || '').split(/\r\n|\r|\n/);
  const found = headingRow(all, TRACK_NEED);
  if (!found) {
    return { ok: false,
      error: 'That sheet does not have the tracking headings on it. It ' +
             'needs ' + TRACK_NEED.join(', ') + '.' };
  }

  const where = {};
  found.head.forEach(function (h, i) {
    const f = TRACK_BY_HEADING[h];
    if (f && where[f] === undefined) where[f] = i;
  });

  const by = {};
  let read = 0;
  for (let i = found.at + 1; i < all.length; i++) {
    const cols = all[i].split('\t');
    const get = function (f) {
      return where[f] === undefined
        ? '' : lines(cols[where[f]]).join(' ');
    };
    const key = smartKey(get('milestone'));
    if (!key) continue;
    by[key] = { trackedBy: get('trackedBy'), source: get('source') };
    read++;
  }

  return { ok: true, by: by, read: read };
}


/**
 * What the SMART sheet would change.
 *
 *   { added: [...], changed: [{id, text, fields}], removed: [...], same: n }
 *
 * NOTHING IS EVER REMOVED, AND THIS IS THE ONE PLACE THE TWO SHEETS
 * DIFFER ON PURPOSE.
 *
 * Unique Roles is a table with an id column, so a row missing from it is
 * unambiguous: that objective has gone. The SMART sheet has neither. A
 * milestone is matched on its own words, so a reworded one looks exactly
 * like a deleted one plus a new one - and deleting it would throw away
 * every tick recorded against it, including the scoring that makes the
 * percentage on the dashboard mean anything. Twelve of the milestones on
 * record do not appear in v3.4 of the sheet at all.
 *
 * So what is on record and not in the sheet is listed as KEPT, which is
 * what actually happens to it, and the only way a milestone leaves is
 * somebody deciding to remove it.
 */
function compareSmart(parsed, stored, placed) {
  const have = {};
  (stored || []).forEach(function (s) { have[smartKey(s.milestone)] = s; });
  const note = placed || {};

  const added = [];
  const changed = [];
  let same = 0;

  /*
    WHICH CATEGORY ROW EACH LINE OF THE SHEET ALREADY BELONGS TO.

    One spreadsheet row carries one weight, and the scorer averages a
    row's milestones and then applies that row's weight - in that order.
    So a row of the sheet is a row of the plan, and neither is a category:
    "People & Organization" occupies four rows of v3.4, weighted 10, 5, 10
    and 5, and filing all of them under one row id would score thirty
    points' worth of objectives as ten and leave the plan adding up to
    eighty-five instead of a hundred.

    Where a milestone on a line is already on record, that line inherits
    the row it is on. Anything else would split a row in two the first
    time a milestone was added to it.
  */
  const lineRow = {};
  (parsed.rows || []).forEach(function (r) {
    const was = have[r.key];
    if (was && was.row_id && !lineRow[r.line]) lineRow[r.line] = was.row_id;
  });

  const fromDb = function (s, field) {
    switch (field) {
      case 'category':  return cell(s.category);
      case 'objective': return cell(s.objective);
      case 'details':   return cell(s.details);
      case 'weight':    return s.weight === null || s.weight === undefined
                                ? '' : String(Number(s.weight));
      case 'outcome':   return cell(s.expected_outcome);
      case 'trackedBy': return cell(s.tracked_by);
      case 'source':    return cell(s.source_note);
      default:          return '';
    }
  };

  (parsed.rows || []).forEach(function (r) {
    const s = have[r.key];
    const seenNote = note[r.key] || {};
    if (!s) {
      added.push({ key: r.key, text: r.text, category: r.category,
                   weight: r.weight, objective: r.objective,
                   details: r.details, outcome: r.outcome, line: r.line,
                   trackedBy: seenNote.trackedBy || '',
                   source: seenNote.source || '' });
      return;
    }

    const fields = [];
    SMART_COMPARED.forEach(function (f) {
      const was = fromDb(s, f);
      let now;
      if (f === 'weight') {
        now = r.weight === '' ? '' : String(Number(r.weight));
      } else if (f === 'trackedBy' || f === 'source') {
        now = cell(f === 'trackedBy' ? seenNote.trackedBy : seenNote.source);
      } else {
        now = cell(f === 'outcome' ? r.outcome : r[f]);
      }
      /*
        A blank cell in the sheet does not mean "clear it". Objective
        details is empty on four rows of v3.4 and the text is still on
        record from an earlier revision; treating blank as a correction
        would quietly delete it.
      */
      if (now === '') now = was;
      if (String(was) !== String(now)) {
        fields.push({ field: f, from: String(was), to: String(now) });
      }
    });

    if (fields.length) {
      changed.push({ id: s.milestone_id, text: r.text, fields: fields });
    } else { same++; }
  });

  /*
    WHAT IS ON RECORD AND NOT IN THE SHEET GOES.

    This was `kept` - listed and left alone - and that was wrong on the
    one thing the file is for. A SMART sheet is the whole plan for a
    period, not a list of additions to it: the quarter's objectives were
    shortened from thirty-three milestones to seventeen, the file said
    seventeen, and the screen went on showing thirty-three because
    sixteen retired ones had nowhere to go.

    The unique-roles half of the same workbook has always replaced. Two
    halves of one file behaving differently is not a policy, it is an
    oversight, and it leaves a number on screen that is not the plan.

    writeSmart takes the log rows with them. A milestone that is gone
    has no progress to report, and leaving the rows lets a later
    milestone inherit its ticks the day its id comes round again.
  */
  const inSheet = {};
  (parsed.rows || []).forEach(function (r) { inSheet[r.key] = true; });
  const removed = (stored || [])
    .filter(function (s) { return !inSheet[smartKey(s.milestone)]; })
    .map(function (s) {
      return { id: s.milestone_id, text: s.milestone, category: s.category };
    });

  return { added: added, changed: changed, removed: removed, same: same,
           lineRow: lineRow };
}


/**
 * Lay the tracking sheet over the SMART sheet.
 *
 *   { placed: { key: {trackedBy, source} }, unplaced: [...] }
 *
 * THE TWO SHEETS DESCRIBE THE SAME WORK IN DIFFERENT WORDS, which is the
 * whole difficulty. "Monitor 96 SAP processes, maintain >=99.5% SLA
 * achievement, resolve incidents, conduct RCA" in one is "Monitor 96 SAP
 * processes, maintain >=99.5% SLA achievement and review 4 KPI results
 * monthly" in the other - plainly the same milestone, and not the same
 * sentence. So an exact match is tried first, then the opening few words.
 *
 * AND A PREFIX MATCH HAS TO BE UNIQUE ON BOTH SIDES. Two milestones that
 * open the same way would otherwise take each other's note, and a note
 * says what evidence a person must produce. Attaching the wrong one is
 * worse than attaching none, because none is visible and wrong is not.
 *
 * WHAT IS NOT MATCHED IS REPORTED, NOT GUESSED AT. Five of the thirteen
 * lines in the tracking workbook are written against the objective rather
 * than the milestone, and no rule that places those is a rule I would
 * trust to place the next one.
 */
function trackOver(track, smart) {
  const lead = function (k) {
    return String(k || '').split(' ').slice(0, 5).join(' ');
  };

  const countBy = function (keys) {
    const n = {};
    keys.forEach(function (k) { n[lead(k)] = (n[lead(k)] || 0) + 1; });
    return n;
  };

  const sheetKeys = (smart.rows || []).map(function (r) { return r.key; });
  const trackKeys = Object.keys(track.by || {});
  const sheetLead = countBy(sheetKeys);
  const trackLead = countBy(trackKeys);

  const byLead = {};
  sheetKeys.forEach(function (k) { byLead[lead(k)] = k; });

  const placed = {};
  const unplaced = [];

  trackKeys.forEach(function (tk) {
    const note = track.by[tk];
    if (sheetKeys.indexOf(tk) !== -1) { placed[tk] = note; return; }

    const l = lead(tk);
    if (sheetLead[l] === 1 && trackLead[l] === 1 && byLead[l]) {
      placed[byLead[l]] = note;
      return;
    }
    unplaced.push({ text: tk, source: note.source });
  });

  return { placed: placed, unplaced: unplaced };
}


module.exports = { NEED, FIELD, COMPARED, headingKey, cell,
                   parseRoles, compareRoles, numbered, align,
                   SMART_NEED, SMART_FIELD, SMART_COMPARED, BREAK,
                   lines, smartKey, headingRow,
                   parseSmart, TRACK_NEED, parseTrack, trackOver,
                   compareSmart };
