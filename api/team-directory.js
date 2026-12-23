/**
 * team-directory.js - the directory, grouped by section, heads first.
 * ===========================================================================
 *
 * Ported from readTeam() in src/Team.gs, which is 180 lines of spreadsheet
 * reading wrapped around about 60 lines of real decisions. The reading is
 * gone - the rows come out of PostgreSQL already typed and already trimmed -
 * and what is left here is those decisions, unchanged, proved identical to
 * the original by team-equivalence-test.js.
 *
 * ---------------------------------------------------------------------------
 * THE ONE QUESTION THIS FILE ANSWERS
 * ---------------------------------------------------------------------------
 *
 * WHO LEADS EACH SECTION - and it is harder than reading a column, because
 * the answer is not always written down. Three steps, in order:
 *
 *     1  somebody's Head cell names this section by name
 *     2  somebody IN this section says Yes
 *     3  nobody does, so it falls to the department head
 *
 * Step 3 is the one that matters, and Team.gs explains why at length:
 *
 *     "Supply Chain has no head of its own; the head of EAS covers it.
 *      That is not a fact somebody has to remember to record - it is what
 *      an unled section MEANS when there is a department head above it,
 *      and the day somebody is appointed to it their Yes takes over at
 *      step 2 without anybody having to come back and undo anything here."
 *
 * AND WHAT IS DELIBERATELY NOT DONE: picking by seniority. Financial
 * Applications has two Managers. Rank would choose between them,
 * confidently, and might choose wrong. An unled section says so, or says who
 * is covering it.
 *
 * ---------------------------------------------------------------------------
 * WHY THE ORDER IS NOT ORDER BY
 * ---------------------------------------------------------------------------
 *
 * Sections come out in the organogram's order, which is a list in
 * CONFIG.PORTAL_SECTION_ORDER - supply chain, sales, manufacturing,
 * financial - and NOT alphabetical, because the chart has an order and a
 * page that disagrees with the chart beside it is a page somebody has to
 * reconcile by hand.
 *
 * Matched by a lower-cased CONTAINS rather than equality, for a reason
 * Team.gs is explicit about: the TEAM tab says 'Sales and Customer
 * Applications' where the roster says 'Sales Applications'. Both contain
 * 'sales'. A section the list does not name is not dropped - it sorts after
 * the ones it does, so a new section appears on the page the day it appears
 * in the sheet rather than the day somebody remembers to add it here.
 *
 * People inside a section come out in the roster's order, through
 * rosterOrderFor() in roster.js, and somebody the roster does not name keeps
 * their place at the end rather than being dropped or sorted to the front.
 * The drift report says who those people are.
 *
 * ---------------------------------------------------------------------------
 * NO NAMES IN THIS FILE
 * ---------------------------------------------------------------------------
 *
 * Nor any designation, extension, mobile number or email address. This
 * repository is public and the directory holds thirty-seven people's
 * personal contact details. Everything here is shape; every value comes from
 * the team table at run time, and team-equivalence-test.js generates its own
 * people under the reserved 2099 employee IDs and deletes them afterwards.
 */

const db = require('./db');
const roster = require('./roster');
const photos = require('./photos');


/**
 * The section name that means "the whole department".       [Config.gs:1035]
 *
 * The department head's row says ALL in its Sub-Department cell, because he
 * is above the sections rather than in one of them. Left in the grouping,
 * the page reads "five sections" and one of them is a heading called ALL
 * with a single person under it.
 */
const DEPARTMENT_SECTION = 'ALL';


/** The organogram's order.                                   [Config.gs:660] */
const SECTION_ORDER = ['supply chain', 'sales', 'manufacturing', 'financial'];


/*
  THE MODULES IN THAT SAME ORDER, and the last one each of those sections
  has. MD is beside MM because the people who hold it hold both.
*/
const MODULE_ORDER = ['MM', 'MD', 'SD', 'PP', 'FI', 'TR', 'CO'];
const SECTION_LAST = ['MD', 'SD', 'PP', 'CO'];


/** Where a section stands on the organogram, anything unnamed after it. */
function sectionRank(name) {
  const flat = String(name).toLowerCase();
  for (let i = 0; i < SECTION_ORDER.length; i++) {
    if (flat.indexOf(SECTION_ORDER[i]) !== -1) return i;
  }
  return SECTION_ORDER.length;
}


/** The Head cell's yes-words.                                [Team.gs:857] */
function yes(value) {
  return /^(y|yes|true|1|head)$/i.test(String(value === null ||
                                              value === undefined ?
                                              '' : value).trim());
}


/** Whether a section name is the whole department.           [Team.gs:853] */
function isWholeDepartment(section) {
  return String(section === null || section === undefined ? '' : section)
           .trim().toUpperCase() === DEPARTMENT_SECTION.trim().toUpperCase();
}


/**
 * A Drive file id out of whatever is in the Photo cell.       [Team.gs:118]
 *
 * The cell has held all of these over the years - a share link, an open
 * link, a thumbnail URL, a bare id - and each of them is the same
 * photograph. One function, so the page never has to care which was pasted.
 */
function photoId(raw) {
  const value = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!value) return '';
  const drive = /drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?id=|thumbnail\?id=)([A-Za-z0-9_-]{20,})/.exec(value) ||
                /lh3\.googleusercontent\.com\/d\/([A-Za-z0-9_-]{20,})/.exec(value);
  if (drive) return drive[1];
  return /^[A-Za-z0-9_-]{25,}$/.test(value) ? value : '';
}


/**
 * Something an <img> can load.                               [Team.gs:146]
 *
 * NOT drive.google.com/thumbnail, WHICH IS WHY THE FACES WERE SOFT. Team.gs:
 *
 *     "That endpoint takes an sz= hint and is free to ignore it: for a file
 *      whose thumbnail Drive generated once and cached, it hands back that
 *      cached thumbnail whatever you ask for, and some of them are 128px.
 *      Raising sz= from 320 to 512 changed the address and not one pixel of
 *      what came back, which is exactly what it looked like."
 *
 * lh3.googleusercontent.com/d/<id>=w600 is Google's image CDN resizing the
 * actual file, and it honours the width given.
 *
 * ---------------------------------------------------------------------------
 * AND THE PHOTOGRAPHS STAY IN DRIVE. One of the few things that does.
 * ---------------------------------------------------------------------------
 *
 * They could be bytes in a column - PostgreSQL has bytea and would hold them
 * happily - and they are not, for the same reason the Learnings documents
 * are not: Drive is already serving them, already resizing them per request
 * through that CDN, and already caching them in every browser on the floor.
 * Moving them in would mean this server resizing images, which is work it
 * does not do today and a dependency it does not have.
 *
 * WHAT THAT COSTS, stated rather than discovered later: the faces go blank
 * for anybody outside the domain, and a photograph deleted in Drive leaves a
 * broken image rather than a missing column. Both are visibly wrong rather
 * than quietly wrong, which is the trade being made.
 */
function photoUrl(raw) {
  const id = photoId(raw);
  if (id) return 'https://lh3.googleusercontent.com/d/' + id + '=w600';
  const value = String(raw === null || raw === undefined ? '' : raw).trim();
  return /^https?:\/\//.test(value) ? value : '';
}


/**
 * The same picture by the older route, for an <img> whose src did not load.
 *                                                            [Team.gs:168]
 * ONE CDN, ONE POINT OF FAILURE. lh3 is the sharper address and also the
 * less documented one: if Google ever changes it, every face on the page
 * becomes a broken icon at once. drive.google.com/thumbnail is the address
 * that has been working all along, so it is kept as the thing to fall back
 * to rather than deleted for tidiness.
 *
 * Empty when there is nothing to fall back to - a photograph hosted
 * somewhere that is not Drive has no second address, and pretending
 * otherwise would just be a second broken request.
 */
function photoAltUrl(raw) {
  const id = photoId(raw);
  return id ? 'https://drive.google.com/thumbnail?id=' + id + '&sz=w600' : '';
}


/**
 * One team row as the page wants it.
 *
 * The column names change and nothing else does. `section` falls back to
 * 'Unassigned' rather than '' because a section with no name cannot be
 * grouped, headed or counted, and a card under a blank heading looks like a
 * rendering fault rather than a row that needs a cell filled in.
 */
function person(row, stored) {
  const text = function (value) {
    return String(value === null || value === undefined ? '' : value).trim();
  };

  /*
    A PHOTOGRAPH THIS SYSTEM HOLDS BEATS ONE DRIVE MIGHT SERVE.

    `stored` maps employee id to the Drive id the stored copy came from.
    A match means our own endpoint can serve it - no request to Google,
    and no page where four faces out of thirty-seven arrive.

    A MISMATCH FALLS BACK rather than serving the old picture: somebody
    who changes their photograph in the TEAM tab and re-imports the team
    would otherwise keep the previous face until the photo import is run
    again, and the stale one is the worse of the two wrong answers.

    Nobody stored at all - a system where import-photos.js has never been
    run - gets exactly what it got before, which is why this is additive.
  */
  const driveId = photoId(row.photo_file_id);
  const here = stored && driveId && stored[text(row.employee_id)] === driveId;

  return {
    name: text(row.full_name),
    // 20990021 or 20990021.0, depending on how the cell was filled.
    id: text(row.employee_id).replace(/\.0$/, ''),
    title: text(row.designation),
    module: text(row.module),
    section: text(row.sub_department) || 'Unassigned',
    dept: text(row.department),
    office: text(row.office),
    ext: text(row.extension),
    phone: text(row.mobile),
    email: text(row.email),
    blood: text(row.blood_group),
    photo: here ? '/api/team/photo/' + encodeURIComponent(text(row.employee_id))
                : photoUrl(row.photo_file_id),
    /*
      The Drive address stays as the second try even for a stored one.
      If this system ever serves a broken row, the page lands where it
      used to rather than on initials.
    */
    photoAlt: here ? photoUrl(row.photo_file_id)
                   : photoAltUrl(row.photo_file_id),
    note: text(row.note),

    // WHAT TO PRINT BESIDE A DESIGNATION: everybody's module, the
    // department head included. Team.gs tried overriding his to the
    // department, and "on the page that came out as 'Senior Manager -
    // Enterprise Application Service' sitting in a row of section heads
    // reading 'Manager - SD', 'Manager - PP', 'Manager - FI/CO': the one
    // card in four that did not answer the question the line is there to
    // answer."
    moduleLabel: text(row.module),

    /*
      THE HEAD CELL, BACK IN ONE FIELD. The sheet had one column saying
      three things; the database has two columns saying the same three
      without a spelling to get wrong - see db/20-team-head.sql - and here
      they fold back into the single value the rest of this file reads,
      because the three-way test below is the thing being ported and
      rewriting it to ask two columns would be rewriting it.
    */
    leads: text(row.heads_section) || (row.is_head ? 'Yes' : ''),

    // Presence comes from the same query, keyed as the dots ask for it.
    presence: text(row.presence) || 'OFFLINE',
    role: text(row.role) || '-'
  };
}


/**
 * The directory.
 *
 * @param  {Array}  rows      team rows, joined to account and presence
 * @param  {Object} sections  roster sections, person_key lists by section
 * @param  {Array}  names     roster display names, for the drift report
 * @return {Object} { sections, lead, count, filled, drift }
 */
function shape(rows, sections, names, stored) {
  const all = (rows || []).filter(function (row) {
    return String(row.full_name === null || row.full_name === undefined ?
                  '' : row.full_name).trim() !== '';
  /*
    NOT .map(person). Array.map hands the callback (element, index, array),
    so person would have received the row's INDEX as `stored` - a number,
    which reads as "nothing is stored" by accident rather than on purpose.
  */
  }).map(function (row) { return person(row, stored); });

  /*
    AN EMPTY DIRECTORY IS AN ANSWER, NOT AN ERROR. Team.gs returns an empty
    team rather than throwing "because a page that says 'nobody has filled
    this in' is useful, and a page that fails to load is not." filled is how
    the page tells those apart: no sections and filled true would mean
    thirty-seven people vanished, and that is worth a different message than
    an import that has not been run yet.

    AND THERE ARE TWO WAYS TO BE EMPTY, which Team.gs distinguishes and the
    first draft of this file did not. It returns filled false only when the
    tab has no data rows at all; rows that exist but carry no name fall
    through to the bottom and come back filled true with a count of nought.
    The distinction is nearly unreachable here - 05-import-team.sql drops
    nameless rows on the way in - but "nearly unreachable" is not a reason
    to answer a different thing than the system being replaced, so the row
    count decides it, exactly as getLastRow() did.
  */
  if (!(rows || []).length) {
    return { sections: [], lead: null, count: 0, filled: false,
             drift: { missing: [], unknown: [] } };
  }

  /*
    AND NOTHING ELSE RETURNS EARLY. A directory of rows that all turned out
    to be nameless falls through everything below, which produces no
    sections and a drift report naming every single person in the roster as
    missing - because they are. That is Team.gs's answer and it is the
    useful one: an import that loaded nothing says so loudly, rather than
    coming back as a tidy empty page with nothing wrong on it.
  */

  const lead = all.filter(function (p) {
    return isWholeDepartment(p.section);
  })[0] || null;

  const inSections = all.filter(function (p) {
    return !isWholeDepartment(p.section);
  });

  // ---- grouped, in the order the rows arrived ----
  const order = [];
  const byName = {};
  inSections.forEach(function (p) {
    if (!byName[p.section]) { byName[p.section] = []; order.push(p.section); }
    byName[p.section].push(p);
  });

  /*
    SOMEBODY MAY LEAD A SECTION THEY ARE NOT IN - that is what interim means
    here - so the sections they name have to exist even before anyone is
    grouped under them. Without this, a section whose only mention is in one
    person's Head cell is missing from the page entirely, and the symptom is
    not an error: it is a chart with three columns where there should be
    four.
  */
  all.forEach(function (p) {
    const named = p.leads;
    if (!named || yes(named) || isWholeDepartment(named)) return;
    if (!byName[named]) { byName[named] = []; order.push(named); }
  });

  // ---- in the organogram's order, with anything unnamed after it ----
  order.sort(function (a, b) {
    const ra = sectionRank(a), rb = sectionRank(b);
    return ra === rb ? order.indexOf(a) - order.indexOf(b) : ra - rb;
  });

  const grouped = order.map(function (name) {
    const members = (byName[name] || []).slice();

    // The three steps from the header, in order.
    const claimed = all.filter(function (p) {
      if (!p.leads) return false;
      if (yes(p.leads)) return p.section === name;
      return String(p.leads).trim().toLowerCase() ===
             String(name).trim().toLowerCase();
    })[0] || null;

    const head = claimed || lead || null;
    const under = members.filter(function (p) {
      return !head || p.name !== head.name;
    });

    /*
      IN THE ORDER THE CHART PUTS THEM IN, not the order the rows happen to
      come back in. sort() is stable in this runtime, so somebody the roster
      does not name keeps their place among the others rather than being
      shuffled by a tie.
    */
    const want = roster.rosterOrderFor(sections || {}, name);
    if (want.length) {
      const at = function (p) {
        const i = want.indexOf(roster.matchPerson(p.name));
        return i === -1 ? want.length : i;
      };
      under.sort(function (a, b) { return at(a) - at(b); });
    }

    return {
      name: name,
      /*
        EVERYBODY THE SECTION SHOWS WHEN IT IS OPENED, THE HEAD INCLUDED. It
        has to equal what the grid draws or the card is lying: Team.gs calls
        "'1 member' above a panel containing two people the kind of small
        wrongness that makes somebody distrust the rest of the page."

        The head is counted even when they sit in no section themselves -
        the interim lead of Supply Chain is one of the people you find under
        Supply Chain, which is the question the number answers.
      */
      count: under.length + (head ? 1 : 0),
      head: head,
      // Leading a section you are not in. The organogram calls it
      // "Section Head (Interim)" and so does the page.
      interim: Boolean(head && head.section !== name),
      members: under
    };
  });

  /*
    ---- where the directory and the roster disagree ----

    REPORTED, NOT RESOLVED. The roster decides whose tickets count towards
    which section, so a name in one list and not the other is either
    somebody who has joined and will not appear in the figures, or somebody
    who has left and still does. Both are worth knowing and neither is this
    function's to decide.

    matchPerson() rather than a squash of our own, because it already knows
    that md / md. / mohammad / muhammad / mohd are one honorific - which is
    exactly the difference between these two lists. Comparing the raw
    strings reports a spelling as two missing people and sends somebody
    looking for a problem that is not there.

    It is the same function the ingest matches a ticket's owner with, so a
    name this agrees about is a name the figures agree about too.
  */
  const here = all.map(function (p) { return p.name; });
  const there = names || [];
  const hereFlat = here.map(roster.matchPerson);
  const thereFlat = there.map(roster.matchPerson);

  return {
    sections: grouped,
    lead: lead,
    count: all.length,
    filled: true,
    drift: {
      missing: there.filter(function (n, i) {
        return hereFlat.indexOf(thereFlat[i]) === -1;
      }),
      unknown: here.filter(function (n, i) {
        return thereFlat.indexOf(hereFlat[i]) === -1;
      })
    }
  };
}


/**
 * Everybody's employee ID, the people of one module side by side.
 *
 * THE MODULE CELL IS TYPED BY HAND - 'MM', 'MD/MM (Purchase)', 'FI/CO' - so
 * somebody stands with the first module theirs names, and inside that with
 * whoever has it written the same way. One that names none of them stands at
 * the end of their section's, and the head of the department before everybody.
 *
 * All the rest is the chart's own order, with the heads of the sections
 * first. Anybody it does not draw is after the ones it does.
 */
function byModule(rows, sections) {
  // Somebody who has not been given an ID yet cannot be named by one.
  const known = rows.filter(function (row) { return row.employee_id; });
  const team = shape(known, sections);
  const lead = team.lead ? team.lead.id : '';
  const people = known.map(function (row) { return person(row); });
  const chart = [team.lead].concat(
    team.sections.map(function (section) { return section.head; }),
    ...team.sections.map(function (section) { return section.members; }),
    people).map(function (p) { return p ? p.id : ''; });
  people.sort(function (a, b) {
    return chart.indexOf(a.id) - chart.indexOf(b.id);
  });

  const written = people.map(function (p) {
    return p.module.toUpperCase().replace(/\s+/g, '');
  });
  const rank = people.map(function (p, i) {
    const code = p.module.toUpperCase().split(/[^A-Z]+/).filter(function (c) {
      return MODULE_ORDER.indexOf(c) !== -1;
    })[0];
    if (code) return MODULE_ORDER.indexOf(code);

    // One that is not listed is still one module, in one place: that of the
    // first person to have it.
    const first = written[i] ? people[written.indexOf(written[i])] : p;
    if (first.id === lead) return -1;
    const last = SECTION_LAST[sectionRank(first.section)];
    return last ? MODULE_ORDER.indexOf(last) + 0.5 : MODULE_ORDER.length;
  });

  return people.map(function (p, i) { return i; }).sort(function (a, b) {
    return rank[a] - rank[b] ||
           written.indexOf(written[a]) - written.indexOf(written[b]) ||
           a - b;
  }).map(function (i) { return people[i].id; });
}


/** The same, read from the tables. */
async function moduleOrder() {
  const rows = await db.query(
    `SELECT employee_id, full_name, module, sub_department, is_head,
            heads_section
       FROM team
      ORDER BY sub_department, full_name`);
  return byModule(rows, await roster.loadSections());
}


/** Roster display names, for the drift report. */
async function rosterNames() {
  const rows = await db.query(
    'SELECT display_name FROM roster WHERE NOT is_former ORDER BY section, display_name');
  return rows.map(function (r) { return r.display_name; });
}


/**
 * The directory, read and shaped.
 *
 * @param {string} minutes  presence staleness window
 */
async function read(minutes) {
  const rows = await db.query(DIRECTORY_SQL, [String(minutes || 8)]);
  const sections = await roster.loadSections();
  const names = await rosterNames();
  /*
    WHICH PHOTOGRAPHS THIS SYSTEM HOLDS, as one small query rather than a
    join - team_photo carries a megabyte or two of image data and this
    wants one boolean per person. Wrapped, because a directory that will
    not draw because the photo table is missing would be a worse failure
    than a directory of initials; a system that has not run
    db/23-team-photo.sql yet gets exactly what it got before.
  */
  let stored = null;
  try { stored = await photos.storedIds(); }
  catch (err) { console.error('  team_photo: ' + err.message); }
  return shape(rows, sections, names, stored);
}


/*
  EVERY COLUMN THE CARDS PRINT, which /api/team does not select.

  That endpoint answers the Master screen's table - employee id, name,
  designation, module, section, office, extension, role, presence - and
  adding five more columns to it would send thirty-seven mobile numbers to a
  screen that has no field to put them in. So this is its own query, and the
  endpoint that runs it is the one the directory page calls.

  Same join and same staleness rule as TEAM_SQL in server.js, which is QUERY
  4 from db/02-queries.sql: a presence row older than the window means
  offline, worked out here rather than in the browser. That split is where
  the grey-dot bug came from on Apps Script.

  ORDER BY sub_department, full_name is a starting order and not the final
  one - shape() re-sorts by the organogram and the roster. It is here so
  that two runs over unchanged data come back in the same order, which is
  what makes the sort below it stable and the page's order repeatable.
*/
const DIRECTORY_SQL = `
  SELECT t.employee_id,
         t.full_name,
         t.designation,
         t.module,
         t.department,
         t.sub_department,
         t.office,
         t.extension,
         t.mobile,
         t.email,
         t.blood_group,
         t.photo_file_id,
         t.note,
         t.is_head,
         t.heads_section,
         COALESCE(a.role, '-') AS role,
         CASE
           WHEN p.seen_at IS NULL                                THEN 'OFFLINE'
           WHEN p.seen_at > now() - ($1 || ' minutes')::interval  THEN p.state
           ELSE                                                       'OFFLINE'
         END AS presence
  FROM       team     t
  LEFT JOIN  account  a ON a.employee_id = t.employee_id
  LEFT JOIN  presence p ON p.employee_id = t.employee_id
  ORDER BY   t.sub_department, t.full_name
`;


module.exports = {
  DEPARTMENT_SECTION, SECTION_ORDER, DIRECTORY_SQL,
  yes, isWholeDepartment, photoId, photoUrl, photoAltUrl,
  person, shape, byModule, moduleOrder, read, rosterNames
};
