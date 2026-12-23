/**
 * objective-group.js - one objective, one entry.
 * ===========================================================================
 *
 * THE WORKBOOK COUNTS OBJECTIVES AND THE TABLE HOLDS MILESTONES.
 *
 * Most lines of the SMART sheet carry as many of one as of the other. Two
 * lines of v3.4 hold ONE objective with THREE milestones under it, and
 * those two were six things on the screen: first six cards, then two cards
 * with three figures, three rows of months and three Save buttons each.
 *
 *   "One objective, one entry. Not 3 entries, one objective."
 *
 * So an objective has one square a month, one note on it and one figure,
 * whatever is written under it, and its milestones are the words on the
 * card. onePerObjective() makes the plan say that and foldLog() makes the
 * log say it, before anything is scored - which is why nothing that scores
 * had to change.
 *
 * NO MIGRATION. obj_plan keeps one row per milestone, because that is what
 * the workbook is matched against. The months are kept under the objective's
 * first milestone; what was already marked on the others is read together
 * with it, and moves onto it the first time that month is saved again.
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
 *   [ { id, key, title, milestones: [m, ...] }, ... ]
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
 * whenever the cell holds one objective, and '' when they are not. `id` is
 * its first milestone's, and `key` is the line of the sheet it came off.
 */
function objectivesOf(milestones) {
  const byLine = {};
  const lines = [];

  (milestones || []).forEach(function (m) {
    const key = book.smartKey(m.category) + '|' + book.smartKey(m.objective);
    if (!byLine[key]) {
      byLine[key] = { key: key, said: m.objective, milestones: [] };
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
      out.push({ id: mine[0].id, key: line.key, title: title,
                 milestones: mine });
      return;
    }
    line.milestones.forEach(function (m) {
      out.push({ id: m.id, key: line.key, title: '', milestones: [m] });
    });
  });
  return out;
}


/**
 * How an objective is counted: the way its milestones are, where they agree.
 *
 * "Hold 2 sessions", "reach 100% participation" and "keep to the policy" do
 * not, and no one figure answers all three - so between them they are done
 * or not done.
 */
function countOf(milestones) {
  const how = milestones.map(function (m) {
    return { countType: m.countType, target: Number(m.target), per: m.per,
             auto: m.auto || '' };
  });
  return how.every(function (h) {
    return JSON.stringify(h) === JSON.stringify(how[0]); })
    ? how[0] : { countType: 'DONE', target: 1, per: 'MONTH', auto: '' };
}


/**
 * How milestones about to join a plan are to be counted.
 *
 *   { 'OBJ-018': { countType, target, per, auto }, ... }
 *
 * ONE JOINING AN OBJECTIVE ALREADY ON RECORD IS COUNTED THE WAY THAT IS.
 * Somebody may have put it right by hand with "How it is counted", and
 * adding a line under an objective is not a reason to undo that. Several
 * that are new together settle it between them.
 *
 * Both are flat lists, as objectivesOf takes them, with the four fields.
 */
function countJoining(before, added) {
  const isNew = {};
  added.forEach(function (m) { isNew[m.id] = true; });

  const out = {};
  objectivesOf(before.concat(added)).forEach(function (o) {
    const known = o.milestones.filter(function (m) { return !isNew[m.id]; });
    const how = countOf(known.length ? known : o.milestones);
    o.milestones.forEach(function (m) { if (isNew[m.id]) out[m.id] = how; });
  });
  return out;
}


/**
 * The plan with one milestone per objective, in the shape it came in.
 *
 *   { rows: [ { rowId, category, weight, milestones: [...] } ], leadOf }
 *
 * Where an objective has several milestones, one stands for all of them:
 *
 *   id         the first of them, which is where the months are kept
 *   ids        all of them, itself included
 *   milestone  the objective's own words
 *   parts      the milestones' words, to be read on the card. Empty on an
 *              objective with one, whose words are `milestone` already.
 *
 * `leadOf` says which entry each of the others belongs to. A row of the
 * plan left with nothing on it goes, or its weight would count twice.
 *
 * It is counted as countOf says. "How it is counted", on the card, writes
 * one answer to every milestone of the objective, so from then on they agree.
 */
function onePerObjective(plan) {
  const every = [];
  (plan.rows || []).forEach(function (r) {
    r.milestones.forEach(function (m) { every.push(m); });
  });

  const entry = {};
  const leadOf = {};
  objectivesOf(every).forEach(function (o) {
    const lead = o.milestones[0];
    const ids = o.milestones.map(function (m) { return m.id; });
    if (ids.length === 1) {
      entry[o.id] = Object.assign({}, lead, { ids: ids, parts: [] });
      return;
    }

    ids.slice(1).forEach(function (id) { leadOf[id] = o.id; });
    // The sheet writes these once for the line, so they are usually one
    // sentence said three times.
    const said = function (k) {
      return o.milestones.map(function (m) { return m[k] || ''; })
        .filter(function (t, i, all) { return t && all.indexOf(t) === i; })
        .join('; ');
    };
    entry[o.id] = Object.assign({}, lead, {
      ids: ids,
      milestone: o.title,
      parts: o.milestones.map(function (m) { return m.milestone; }),
      details: said('details'),
      trackedBy: said('trackedBy'), source: said('source')
    }, countOf(o.milestones));
  });

  const rows = [];
  (plan.rows || []).forEach(function (r) {
    const own = r.milestones.filter(function (m) { return entry[m.id]; })
      .map(function (m) { return entry[m.id]; });
    if (own.length) rows.push(Object.assign({}, r, { milestones: own }));
  });
  return { rows: rows, leadOf: leadOf };
}


const msOf = function (when) { return when ? new Date(when).getTime() : 0; };


/**
 * What a row of the log said, as the line its timeline keeps of it.
 *
 * `slot` is the period whose note is being replaced. The timeline cannot
 * carry every note there is, so an edit leaves behind the one it replaced,
 * cut to a couple of lines: that answers "what did it say before", which is
 * the only question anybody asks of an edited note.
 */
function historyOf(row, slot) {
  const line = {
    at: msOf(row.at),
    by: row.by_name || '',
    byId: row.by_id || '',
    value: figureOf(row),
    status: row.status || '',
    note: row.note || '',
    marks: row.marks || ''
  };
  if (slot !== undefined) {
    const was = (row.notes || {})[String(slot)];
    line.noteSlot = Number(slot);
    line.noteWas = was ? String(was.t || was).slice(0, 240) : '';
  }
  return line;
}


/** A row's figure as a number, or null where none was typed. */
function figureOf(row) {
  return !row || row.value === null || row.value === undefined
    ? null : Number(row.value);
}


/**
 * Several rows for one entry, as the one row they make.
 *
 * Rows of obj_log as the database gives them: a month's, from the milestones
 * of one objective, and from all of its months where one entry covers three
 * or six. `lead` is the milestone it is kept under. One row is that row, and
 * none is null.
 *
 * WHATEVER WAS RECORDED COUNTS. A month marked on any of the milestones is
 * a month somebody recorded this objective in, and turning it red because
 * the other two were never pressed would take away a mark they made. It was
 * recorded when the first of them was, so one made in time keeps it green.
 *
 * EVERY NOTE IS KEPT, by month and then in the order of the sheet, one after
 * the other.
 *
 * THE FIGURE IS THE FIRST ONE DOWN THE SHEET. Two sessions and a hundred
 * per cent do not add up to anything, so the others are not in it. They are
 * in the timeline, with everything else each of these rows ever said.
 */
function oneRow(rows, lead) {
  if (!rows.length) return null;
  if (rows.length === 1) return Object.assign({}, rows[0], { ref_id: lead });

  const newest = rows.slice().sort(function (a, b) {
    return msOf(b.at) - msOf(a.at);
  });
  const inOrder = rows.slice().sort(function (a, b) {
    return String(a.period || '').localeCompare(String(b.period || '')) ||
           String(a.ref_id).localeCompare(String(b.ref_id), 'en',
                                          { numeric: true });
  });
  const value = figureOf(inOrder.filter(function (r) {
    return figureOf(r) !== null; })[0]);

  // A mark from before the time was kept has none, and counts as in time.
  const marked = rows.filter(function (r) {
    return obj.objMarksRead(r.marks, 1) === obj.OBJ_DONE; });
  const times = marked.map(function (r) {
    return Number((r.marked_at || {})['0']) || 0; });
  const markedAt = {};
  if (times.length && times.indexOf(0) === -1) {
    markedAt['0'] = Math.min.apply(null, times);
  }

  const noted = inOrder.map(function (r) { return (r.notes || {})['0']; })
    .filter(Boolean);
  const notes = {};
  if (noted.length) {
    const last = noted.slice().sort(function (a, b) { return b.at - a.at; })[0];
    notes['0'] = Object.assign({}, last, {
      t: noted.map(function (n) { return n.t; })
        .filter(function (t, i, all) { return all.indexOf(t) === i; })
        .join('\n'),
      made: Math.min.apply(null, noted.map(function (n) {
        return n.made || n.at; }))
    });
  }

  return Object.assign({}, newest[0], {
    ref_id: lead,
    marks: marked.length ? obj.OBJ_DONE : (newest[0].marks || ''),
    marked_at: markedAt,
    value: value,
    note: newest.map(function (r) { return r.note || ''; })
      .filter(Boolean)[0] || '',
    notes: notes,
    // The newest is the row this makes, so it is a line of the past only
    // where it said a figure that this does not.
    history: newest.reduce(function (all, r, i) {
      const past = r.at && (i > 0 || figureOf(r) !== value);
      return all.concat(past ? [historyOf(r, 0)] : [], r.history || []);
    }, []).sort(function (a, b) { return (b.at || 0) - (a.at || 0); })
  });
}


/**
 * The log with one row a month per objective.
 *
 * `leadOf` is onePerObjective's. Every row that is not a milestone's, and
 * every milestone that is an objective on its own, comes through untouched.
 *
 * `monthsOf` is objective-connect's, and says which months share one entry.
 * Whatever is recorded in any of them is that entry, so it is handed back
 * under all of them: whoever asks about November is asking about it too.
 */
function foldLog(rows, leadOf, monthsOf) {
  const lead = {};
  Object.keys(leadOf || {}).forEach(function (id) {
    lead[id] = leadOf[id];
    lead[leadOf[id]] = leadOf[id];
  });

  const out = [];
  const months = {};
  rows.forEach(function (r) {
    const plan = r.kind === obj.OBJ_KIND_PLAN;
    const to = plan && lead[r.ref_id] || r.ref_id;
    const span = plan && monthsOf ? monthsOf(to, r.period) : [r.period];
    if (!plan || (!lead[r.ref_id] && span.length === 1)) { out.push(r); return; }
    const key = span[0] + '|' + to;
    if (!months[key]) months[key] = { to: to, span: span, rows: [] };
    months[key].rows.push(r);
  });
  Object.keys(months).forEach(function (key) {
    const one = oneRow(months[key].rows, months[key].to);
    months[key].span.forEach(function (p) {
      out.push(Object.assign({}, one, { period: p })); });
  });
  return out;
}


/**
 * Whose months a new workbook would strand, and where they go instead.
 *
 *   [ { to: 'OBJ-010', from: ['OBJ-009', 'OBJ-011'] }, ... ]
 *
 * An upload matches milestones on their words, so rewording one line of an
 * objective is a milestone removed and another added, and what is recorded
 * against a removed milestone goes with it. THE OBJECTIVE DID NOT GO, and
 * its months are its own: they go to whichever milestone now stands for it.
 *
 * The same objective is one that still has any of the milestones it had, or
 * failing that has the same words in the same category. Failing both, a new
 * line that takes its place among the thirteen is that objective, said
 * another way: `places` is objective-connect's, and says which those are.
 * Where there is none of them, it was retired, and it is not in this list.
 *
 * Both are flat lists of milestones, as objectivesOf takes them.
 */
function moved(before, after, places) {
  const then = objectivesOf(before);
  const now = objectivesOf(after);
  const had = {}, kept = {};
  before.forEach(function (m) { had[m.id] = true; });
  after.forEach(function (m) { kept[m.id] = true; });
  const placed = function (list) {
    return places
      ? places(list.map(function (o) { return o.milestones[0]; })) : {}; };
  const wasAt = placed(then), nowAt = placed(now);

  const out = [];
  then.forEach(function (was) {
    const ids = was.milestones.map(function (m) { return m.id; });
    const still = now.filter(function (o) {
      return o.milestones.some(function (m) {
        return ids.indexOf(m.id) !== -1; });
    })[0] || now.filter(function (o) {
      return o.title && was.title && o.key === was.key;
    })[0] || now.filter(function (o) {
      return !had[o.id] && nowAt[o.id] !== undefined &&
             nowAt[o.id] === wasAt[was.id];
    })[0];
    if (!still) return;
    if (still.id === was.id &&
        ids.every(function (id) { return kept[id]; })) return;
    out.push({
      to: still.id,
      from: ids.concat(still.milestones.map(function (m) { return m.id; }))
        .filter(function (id, i, all) {
          return id !== still.id && all.indexOf(id) === i; })
    });
  });
  return out;
}


module.exports = { objectivesIn, objectivesOf, countOf, countJoining,
                   onePerObjective, historyOf, oneRow, foldLog, moved };
