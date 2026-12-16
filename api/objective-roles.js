/**
 * objective-roles.js - whose unique role is this?
 * ===========================================================================
 *
 * The workbook names people the way the department says them - one word,
 * usually - six to a cell, separated by slashes. The directory holds full
 * names against employee IDs. Everything about who may read whose
 * objectives hangs off joining those two, so this file does it once,
 * carefully, and writes the answer down.
 *
 * THE EXAMPLES BELOW USE INVENTED NAMES. This repository is public and no
 * colleague's name belongs in it; the shapes are the ones that actually
 * occur in the workbook, which is what matters. objective-test.js builds
 * its people the same way.
 *
 * WHY A MATCH IS PROPOSED AND NEVER APPLIED.
 *
 * The obvious implementation - does the full name contain the short one -
 * is wrong on the real workbook, in both directions:
 *
 *     "Marsh"    is inside  Marshal Pike  as well as  Quillon Marsh
 *     "Trellis"  is the surname of  Fenwick Trellis  and  Ovid Trellis
 *
 * Either mistake hands one person another person's objectives, which is
 * the single thing the feature exists to prevent. So a name that does not
 * land on exactly one person in the directory lands on NOBODY, is listed as
 * unresolved, and waits for somebody to say which. Being slow about this is
 * free; being wrong about it is not.
 *
 * WHAT "EXACTLY ONE" MEANS HERE.
 *
 * Every word of the short name has to appear as a whole word of the full
 * name. Whole word, not substring: "Marsh" must not match "Marshal", and a
 * two letter name on its own must not match every full name containing
 * those letters. On the real v3.4 names that rule leaves one short name
 * ambiguous and resolves the longer one it sits inside - which is the
 * correct outcome for both.
 */

const db = require('./db');


/*
  THE SEPARATORS THE WORKBOOK ACTUALLY USES.

  Slash throughout, comma in a few cells, and one row where somebody typed
  a newline. Ampersand and the word "and" are deliberately NOT separators:
  no cell in v3.4 uses them, and a name containing either would be cut in
  half by a rule added on spec.
*/
function splitNames(cell) {
  return String(cell === null || cell === undefined ? '' : cell)
    .split(/[\/,\n;]+/)
    .map(function (s) { return s.trim().replace(/\s+/g, ' '); })
    .filter(Boolean);
}


/*
  COMPARING NAMES WITHOUT COMPARING SPELLING.

  Case and spacing differ freely between the sheet and the directory, and
  full names carry dots and hyphens the short ones do not ("Dr. Ovid
  Quill-Marsh" against "Quill"). Punctuation becomes a space so it separates
  words rather than joining them, and the result is a list of words.
*/
function words(name) {
  return String(name === null || name === undefined ? '' : name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}


/**
 * Which people in the directory could this short name mean?
 *
 * Returns every candidate, not the best one. Picking a best one is exactly
 * the judgement this file refuses to make on its own - see the header.
 */
function candidatesFor(shortName, roster) {
  const want = words(shortName);
  if (!want.length) return [];

  return roster.filter(function (p) {
    const have = words(p.full_name);
    /*
      EVERY word of the short name, as a WHOLE word of the full name.
      indexOf on the joined string would make "Marsh" match "Marshal" and
      a two letter name match half the directory, and both of those are
      somebody else's objectives.
    */
    return want.every(function (w) { return have.indexOf(w) !== -1; });
  });
}


/**
 * Work out, for a list of short names, what is settled and what is not.
 *
 *   { resolved: [ {shortName, employeeId, fullName} ],
 *     unresolved: [ {shortName, why, candidates:[{employeeId, fullName}]} ] }
 *
 * Names already confirmed in obj_person are taken as given and are not
 * re-matched: somebody said so, and a later import must not quietly
 * overrule them because the directory gained a similar name.
 */
function propose(shortNames, roster, confirmed) {
  const already = {};
  (confirmed || []).forEach(function (c) {
    if (c.employee_id) already[c.short_name] = c.employee_id;
  });

  const byId = {};
  roster.forEach(function (p) { byId[p.employee_id] = p.full_name; });

  const taken = {};
  Object.keys(already).forEach(function (n) { taken[already[n]] = n; });

  const resolved = [];
  const unresolved = [];
  const seen = {};

  /*
    THE MOST SPECIFIC NAME CLAIMS A PERSON FIRST.

    "Quill" and "Ovid Quill" both land on Ovid Quill, and only one of them
    may have him. Left in sheet order, which of the two wins depends on
    which row happens to come first - so the same workbook could resolve
    differently after a row was moved, and nothing on screen would say
    why. Sorted by how much of the name was written, the longer one always
    wins and the shorter is the one reported as a question. Ties keep
    sheet order so the result is stable either way.
  */
  const ordered = shortNames.slice().map(function (n, i) {
    return { name: n, at: i, size: words(n).length };
  }).sort(function (a, b) {
    return b.size - a.size || a.at - b.at;
  }).map(function (x) { return x.name; });

  ordered.forEach(function (raw) {
    const name = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!name || seen[name]) return;
    seen[name] = true;

    if (already[name]) {
      resolved.push({ shortName: name, employeeId: already[name],
                      fullName: byId[already[name]] || already[name],
                      confirmed: true });
      return;
    }

    const hits = candidatesFor(name, roster);

    if (hits.length === 1) {
      /*
        ONE CANDIDATE IS STILL NOT ENOUGH IF SOMEBODY ELSE HAS IT.

        Two different short names resolving to one person would give that
        person both sets of objectives and make the Sum tab count them
        twice. The index in 31-objective-roles.sql refuses it at the
        database; refusing it here as well means it is reported as a
        question rather than as a constraint violation.
      */
      const id = hits[0].employee_id;
      if (taken[id] && taken[id] !== name) {
        unresolved.push({ shortName: name,
          why: 'that is the same person as "' + taken[id] + '"',
          candidates: [{ employeeId: id, fullName: hits[0].full_name }] });
        return;
      }
      resolved.push({ shortName: name, employeeId: id,
                      fullName: hits[0].full_name, confirmed: false });
      taken[id] = name;
      return;
    }

    unresolved.push({
      shortName: name,
      why: hits.length === 0
        ? 'no one in the team directory has that name'
        : hits.length + ' people in the directory could be this',
      candidates: hits.slice(0, 8).map(function (p) {
        return { employeeId: p.employee_id, fullName: p.full_name };
      })
    });
  });

  return { resolved: resolved, unresolved: unresolved };
}


/** Every short name the workbook's two responsible columns mention. */
function namesInTasks(tasks) {
  const out = [];
  const seen = {};
  (tasks || []).forEach(function (t) {
    splitNames(t.owner).concat(splitNames(t.owner_mg)).forEach(function (n) {
      if (!seen[n]) { seen[n] = true; out.push(n); }
    });
  });
  return out;
}


/**
 * Rebuild obj_task_owner from obj_task and obj_person.
 *
 * REBUILT AND NOT PATCHED. The two responsible columns are the truth; this
 * table is a join of them with the name map, kept only so the page can ask
 * "whose is this" without parsing six names out of a cell on every
 * request. Patching it would make it a second place the truth lives, and
 * the two would drift the first time a name changed in the sheet.
 *
 * Returns what it wrote, so the importer can report it rather than claim it.
 */
async function rebuildOwners() {
  const tasks = await db.query(
    'SELECT objective_id, area, owner, owner_mg FROM obj_task ORDER BY objective_id');
  const map = await db.query(
    'SELECT short_name, employee_id FROM obj_person WHERE employee_id IS NOT NULL');

  const idOf = {};
  map.forEach(function (m) { idOf[m.short_name] = m.employee_id; });

  /*
    objective -> employee -> WHICH SIDE OF THE BUSINESS THEY DO IT FOR.

    Area decides, and the MG column divides. Take OJT-005: area RMG/MG,
    Responsible Person "Osman / Lincoln / Mosharraf / Muhib / Jafar /
    Mahfuzur", Responsible Person [MG] "Muhib / Jafar / Mahfuzur". Those
    three are the MG side and the other three are the RMG side - they are
    not six people doing both.

      area MG            everyone named is MG
      area RMG           everyone named is RMG
      area RMG/MG
        MG column empty  everyone in Responsible Person does both sides
        MG column named  those names are MG; the rest of Responsible
                         Person is RMG

    THIS REPLACES "WHERE THE NAME WAS WRITTEN", which was wrong. It
    flagged Muhib as both RMG and MG on OJT-005 because he appears in
    both columns - and the whole point of the MG column is to say he is
    only one of them. On the 46 RMG/MG rows that leave the MG column
    empty it also said RMG when both sides are meant.

    A row whose area says neither keeps the old reading, so an area
    nobody has thought of yet loses nothing.
  */
  const pairs = [];
  const missing = {};

  tasks.forEach(function (t) {
    const flags = {};
    const area = String(t.area || '').toUpperCase();
    const onMG = /\bMG\b/.test(area);
    const onRMG = /\bRMG\b/.test(area);

    const note = function (cell, rmg, mg) {
      splitNames(cell).forEach(function (n) {
        const id = idOf[n];
        if (!id) { missing[n] = (missing[n] || 0) + 1; return; }
        if (!flags[id]) flags[id] = { rmg: false, mg: false };
        if (rmg) flags[id].rmg = true;
        if (mg) flags[id].mg = true;
      });
    };

    const mgNames = splitNames(t.owner_mg);

    if (onRMG && onMG) {
      if (mgNames.length) {
        /*
          The MG column is the dividing line. Written first, so that a
          name in both columns ends up MG and not both: the plain column
          is then read as "everyone else", which is what it means on a
          row that bothers to name an MG side.
        */
        note(t.owner_mg, false, true);
        splitNames(t.owner).forEach(function (n) {
          if (mgNames.indexOf(n) >= 0) return;
          note(n, true, false);
        });
      } else {
        note(t.owner, true, true);
      }
    } else if (onMG) {
      note(t.owner, false, true);
      note(t.owner_mg, false, true);
    } else if (onRMG) {
      note(t.owner, true, false);
      note(t.owner_mg, true, false);
    } else {
      note(t.owner, true, false);
      note(t.owner_mg, false, true);
    }
    Object.keys(flags).forEach(function (id) {
      pairs.push([t.objective_id, id, flags[id].rmg, flags[id].mg]);
    });
  });

  /*
    One statement rather than a few hundred round trips, and NO ON CONFLICT:
    `tasks` is keyed by objective and `flags` by employee, so a duplicate
    pair cannot be built. If one ever is, that is a bug worth a loud primary
    key violation, not a silent update that hides it.
  */
  await db.query('DELETE FROM obj_task_owner');
  if (pairs.length) {
    await db.query(
      `INSERT INTO obj_task_owner (objective_id, employee_id, in_rmg, in_mg)
       SELECT * FROM unnest($1::text[], $2::text[], $3::boolean[], $4::boolean[])`,
      [pairs.map(function (p) { return p[0]; }),
       pairs.map(function (p) { return p[1]; }),
       pairs.map(function (p) { return p[2]; }),
       pairs.map(function (p) { return p[3]; })]);
  }

  return {
    written: pairs.length,
    objectives: tasks.length,
    /*
      Objectives nobody owns. Not an error - a name may be waiting to be
      placed, and an objective may genuinely have no one against it - but
      it IS the number that says how much of the sheet is invisible to
      everybody except the admins, so it is counted rather than skipped.
    */
    unowned: tasks.length -
      Object.keys(pairs.reduce(function (a, p) { a[p[0]] = 1; return a; }, {}))
        .length,
    unplaced: Object.keys(missing).sort()
  };
}


/**
 * Whose objectives may this person see?
 *
 * Returns objective_id -> { in_rmg, in_mg }, which is where the workbook
 * named them. An objective is theirs if it is a key here at all; the two
 * flags are only for showing the workbook's two columns back.
 */
async function ownedBy(employeeId) {
  const rows = await db.query(
    'SELECT objective_id, in_rmg, in_mg FROM obj_task_owner WHERE employee_id = $1',
    [String(employeeId || '')]);
  const out = {};
  rows.forEach(function (r) {
    out[r.objective_id] = { in_rmg: r.in_rmg, in_mg: r.in_mg };
  });
  return out;
}


/**
 * Every objective that ANYBODY is named on, as a set.
 *
 * This is what lets the module fallback in objMayTick shrink rather than
 * linger: the moment one person is matched to an objective, it stops
 * being nobody's, and the people whose module merely happens to match
 * stop being offered it.
 */
async function assignedObjectives() {
  const rows = await db.query(
    'SELECT DISTINCT objective_id FROM obj_task_owner');
  const out = {};
  rows.forEach(function (r) { out[r.objective_id] = true; });
  return out;
}


/**
 * Who is named on each objective, for the screen that shows everybody.
 *
 *   { objective_id: [ { employeeId, fullName, in_rmg, in_mg } ] }
 */
async function ownersOf() {
  const rows = await db.query(
    `SELECT o.objective_id, o.employee_id, o.in_rmg, o.in_mg, t.full_name
       FROM obj_task_owner o
       JOIN team t ON t.employee_id = o.employee_id
      ORDER BY o.objective_id, t.full_name`);
  const out = {};
  rows.forEach(function (r) {
    if (!out[r.objective_id]) out[r.objective_id] = [];
    out[r.objective_id].push({ employeeId: r.employee_id,
      fullName: r.full_name, in_rmg: r.in_rmg, in_mg: r.in_mg });
  });
  return out;
}


/**
 * Whose roles is this person holding, and which objectives does that cover?
 *
 * Returns { for: [absentId], covering: { objectiveId: [absentId] } }.
 *
 * `covering` is keyed by objective rather than by person because that is
 * the question every caller asks - may this press go ahead, and whose
 * square does it land in. Working it out per request would mean parsing
 * the owner table on every tick.
 *
 * ONE HOP. The absent person's own covers are not followed; see the note
 * in db/32-objective-cover.sql.
 */
async function coversFor(employeeId) {
  const id = String(employeeId || '').trim();
  const out = { for: [], covering: {} };
  if (!id) return out;

  const rows = await db.query(
    'SELECT absent_id FROM obj_cover WHERE cover_id = $1 ORDER BY absent_id',
    [id]);
  if (!rows.length) return out;

  out.for = rows.map(function (r) { return r.absent_id; });

  const owned = await db.query(
    'SELECT objective_id, employee_id FROM obj_task_owner' +
    ' WHERE employee_id = ANY($1) ORDER BY objective_id, employee_id',
    [out.for]);
  owned.forEach(function (o) {
    if (!out.covering[o.objective_id]) out.covering[o.objective_id] = [];
    out.covering[o.objective_id].push(o.employee_id);
  });
  return out;
}


/**
 * Everybody the cover card can choose between, with how many roles each
 * holds.
 *
 * THE COUNT IS THE POINT. "Mahfuzur Rahman - 12 roles" tells somebody
 * they are handing over twelve pieces of work; a bare list of names does
 * not, and the first they would know is the other person's screen
 * filling up. Inactive people are included, because the person whose
 * roles need covering is precisely the one who has left.
 */
async function coverRoster() {
  return await db.query(`
    SELECT t.employee_id, t.full_name, t.is_active,
           (SELECT count(*)::int FROM obj_task_owner o
             WHERE o.employee_id = t.employee_id) AS roles
      FROM team t
     ORDER BY t.full_name, t.employee_id`);
}


/**
 * Every cover there is, for the admin screen, with both names spelled out.
 */
async function coverList() {
  return await db.query(`
    SELECT c.absent_id, c.cover_id, c.since, c.set_by, c.note,
           a.full_name AS absent_name, b.full_name AS cover_name,
           (SELECT count(*)::int FROM obj_task_owner o
             WHERE o.employee_id = c.absent_id) AS roles
      FROM obj_cover c
      LEFT JOIN team a ON a.employee_id = c.absent_id
      LEFT JOIN team b ON b.employee_id = c.cover_id
     ORDER BY a.full_name, c.absent_id`);
}


/**
 * Hand one person's roles to another, or hand them back.
 *
 * REFUSES A CHAIN IN BOTH DIRECTIONS, and says which row is in the way.
 * Without that, "Mosharraf covers Mahfuzur" plus "Mahfuzur covers X"
 * reads as a sensible pair of rows and silently does nothing for X,
 * because covers are resolved one hop. A rule the screen does not enforce
 * is a rule somebody finds out about by being wrong.
 */
async function setCover(absentId, coverId, by, note) {
  const absent = String(absentId || '').trim();
  const cover = String(coverId || '').trim();
  if (!absent || !cover) {
    return { ok: false, error: 'Both the person who is away and the person ' +
                               'holding their roles are needed.' };
  }
  if (absent === cover) {
    return { ok: false, error: 'Somebody cannot cover their own roles.' };
  }

  const who = await db.query(
    'SELECT employee_id, full_name FROM team WHERE employee_id = ANY($1)',
    [[absent, cover]]);
  const nameOf = {};
  who.forEach(function (w) { nameOf[w.employee_id] = w.full_name || w.employee_id; });
  if (!nameOf[absent]) {
    return { ok: false, error: absent + ' is not in the team directory.' };
  }
  if (!nameOf[cover]) {
    return { ok: false, error: cover + ' is not in the team directory.' };
  }

  const chain = await db.query(
    'SELECT absent_id, cover_id FROM obj_cover' +
    ' WHERE absent_id = $1 OR cover_id = $2', [cover, absent]);
  for (let i = 0; i < chain.length; i++) {
    const c = chain[i];
    if (c.absent_id === cover) {
      return { ok: false, error: nameOf[cover] + ' is away themselves - their ' +
        'own roles are already being held by somebody else - so they are not ' +
        'there to take anybody else\u0027s on.' };
    }
    if (c.cover_id === absent) {
      return { ok: false, error: nameOf[absent] + ' is currently covering ' +
        'somebody else. Hand that back before putting their own roles ' +
        'into somebody else\u0027s hands.' };
    }
  }

  await db.query(`
    INSERT INTO obj_cover (absent_id, cover_id, set_by, note)
         VALUES ($1, $2, $3, $4)
    ON CONFLICT (absent_id) DO UPDATE
       SET cover_id = EXCLUDED.cover_id,
           since    = current_date,
           set_by   = EXCLUDED.set_by,
           note     = EXCLUDED.note`,
    [absent, cover, String(by || ''), String(note || '').trim()]);

  const roles = await db.query(
    'SELECT count(*)::int AS n FROM obj_task_owner WHERE employee_id = $1',
    [absent]);
  return { ok: true, absent: absent, cover: cover,
           absentName: nameOf[absent], coverName: nameOf[cover],
           roles: roles[0].n };
}


async function clearCover(absentId) {
  const absent = String(absentId || '').trim();
  const gone = await db.query(
    'DELETE FROM obj_cover WHERE absent_id = $1 RETURNING cover_id', [absent]);
  if (!gone.length) {
    return { ok: false, error: 'Nobody is covering that person\u0027s roles.' };
  }
  return { ok: true, absent: absent, was: gone[0].cover_id };
}


module.exports = {
  splitNames, words, candidatesFor, propose, namesInTasks,
  rebuildOwners, ownedBy, assignedObjectives, ownersOf,
  coversFor, coverList, coverRoster, setCover, clearCover
};
