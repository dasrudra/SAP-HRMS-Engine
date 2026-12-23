/**
 * team-equivalence-test.js - the directory must come out shaped like Team.gs.
 * ===========================================================================
 *
 *     cd api
 *     node team-equivalence-test.js
 *
 * Needs nothing switched on - no server, no database, no Google. Both halves
 * are given the same people in memory and their answers are compared.
 *
 * ---------------------------------------------------------------------------
 * WHAT IS AT STAKE
 * ---------------------------------------------------------------------------
 *
 * Who leads each section, and it is not written down anywhere in full. The
 * sheet says "Yes" against some people and a section name against one, and
 * everything else is worked out: an unled section falls to the department
 * head, a head who sits in no section is interim, a section whose only
 * mention is in somebody's Head cell still has to appear on the chart.
 *
 * Get that wrong and nobody sees a stack trace. They see a column missing
 * from the organogram, or a section labelled unled that has a lead, or "1
 * member" above a panel holding two people. Every one of those is the kind
 * of small wrongness that makes somebody stop believing the rest of the
 * page.
 *
 * So the port is not trusted to agree with Team.gs. It is made to prove it,
 * over every combination of head cell, section spelling, roster order and
 * missing field that can be built.
 *
 * ---------------------------------------------------------------------------
 * NOTHING IS RETYPED, AND NOBODY IS NAMED
 * ---------------------------------------------------------------------------
 *
 * readTeam and its helpers are lifted out of src/Team.gs at run time, and
 * matchPerson and rosterOrderFor out of src/Config.gs, so this file carries
 * no copy of either to drift from. The spreadsheet underneath readTeam is
 * replaced with a fake sheet over generated rows - that is the only thing
 * stubbed, because a spreadsheet read is not what is being proved.
 *
 * THE PEOPLE ARE INVENTED. Reserved employee IDs in the 2099 block, names
 * that are obviously not names, and a roster of this file's own rather than
 * CONFIG.ROSTER - which holds colleagues' names, in a public repository.
 * Both sides get that same invented roster, which is what makes the
 * comparison fair as well as safe.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const port = require('./team-directory');
const roster = require('./roster');

const TEAM_GS = path.join(__dirname, '..', 'src', 'Team.gs');
const CONFIG_GS = path.join(__dirname, '..', 'src', 'Config.gs');

let pass = 0;
let fail = 0;
const failures = [];

function ok(what, condition, detail) {
  if (condition) { pass++; return true; }
  fail++;
  failures.push(what + (detail ? '  [' + detail + ']' : ''));
  return false;
}


// ---------------------------------------------------------------------------
// THE INVENTED WORLD
// ---------------------------------------------------------------------------

/*
  FOUR SECTIONS SPELLED AS THE TEAM TAB SPELLS THEM, which is not how the
  roster spells them. That difference is deliberate and is half of what is
  being tested: PORTAL_SECTION_ORDER matches on a lower-cased CONTAINS
  precisely so that 'Sales and Customer Applications' here and 'Sales
  Applications' in the roster are one section rather than two.

  The fifth is in neither list, to prove an unknown section sorts after the
  known ones instead of being dropped.
*/
const SECTIONS = [
  'Supply Chain Applications',
  'Sales and Customer Applications',
  'Manufacturing Applications',
  'Financial Applications',
  'Infrastructure and Basis'
];

/* The roster's own spelling of the same four, plus the order within each. */
const ROSTER = {
  'Supply Chain Applications': ['Test Person Alpha', 'Test Person Bravo'],
  'Sales Applications': ['Test Person Delta', 'Test Person Charlie'],
  'Manufacturing Applications': ['Test Person Echo'],
  'Financial Applications': ['Test Person Golf', 'Test Person Foxtrot']
};

/*
  EVERY HEAD CELL THE SHEET HAS EVER HELD, and two it has not.

  The yes-words matter because Team.gs accepts six spellings and
  05-import-team.sql only accepts four - see the note on leadsMeans() below
  for why that is not a divergence. 'ALL' matters because the department
  section in a Head cell has to be ignored rather than treated as a section
  somebody leads. The empty string is most of the team.
*/
const HEAD_CELLS = ['', 'Yes', 'yes', 'YES', 'Y', 'true', '1', 'head',
                    'ALL', 'Supply Chain Applications',
                    'Financial Applications', 'Infrastructure and Basis',
                    'Not A Section At All'];

/*
  THE PHOTO CELL, in every form it has been pasted in. All six of the first
  seven are the same photograph by a different address, and the port has to
  reduce them to one URL or the page fetches the same face several ways.
*/
const PHOTO_CELLS = [
  '',
  '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456',
  'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456/view',
  'https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz0123456',
  'https://drive.google.com/uc?id=1AbCdEfGhIjKlMnOpQrStUvWxYz0123456',
  'https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMnOpQrStUvWxYz0123456&sz=w200',
  'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456=w600',
  'https://example.test/faces/somebody.jpg',
  'not a photo',
  '   '
];

/* Everybody this file can invent. Thirty-one people, none of them real. */
const POOL = (function () {
  const first = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot',
                 'Golf', 'Hotel', 'India', 'Juliet', 'Kilo', 'Lima', 'Mike',
                 'November', 'Oscar', 'Papa', 'Quebec', 'Romeo', 'Sierra',
                 'Tango', 'Uniform', 'Victor', 'Whiskey', 'Xray', 'Yankee',
                 'Zulu', 'Zero', 'One', 'Two', 'Three', 'Four'];
  return first.map(function (word, i) {
    return {
      sl: i + 1,
      name: 'Test Person ' + word,
      /*
        A TRAILING .0 ON SOME OF THEM. Sheets stores an employee ID as a
        number and exports it as 20990021.0 about half the time, and both
        sides have to strip it or the dots key presence by a number nobody
        has.
      */
      id: '2099' + String(1000 + i) + (i % 3 === 0 ? '.0' : ''),
      title: i % 4 === 0 ? 'Manager' : 'Officer',
      module: ['MM', 'SD', 'PP', 'FI', 'ABAP', ''][i % 6],
      dept: 'EAS',
      office: i % 2 ? 'Office One' : 'Office Two',
      ext: String(9000 + i),
      phone: '017000000' + String(10 + (i % 90)),
      email: 'person' + i + '@example.test',
      blood: ['A+', 'B+', 'O+', 'AB+', ''][i % 5],
      photo: PHOTO_CELLS[i % PHOTO_CELLS.length],
      note: i % 7 === 0 ? 'A note about nothing' : ''
    };
  });
}());


/** Deterministic, so a failure can be run again and seen again. */
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}


// ---------------------------------------------------------------------------
// THE ORIGINAL, LIFTED
// ---------------------------------------------------------------------------

/** One named value out of Config.gs, by the line it is written on. */
function liftValue(source, key) {
  const re = new RegExp('\\n  ' + key + ':\\s*([^\\n]+?),?\\s*\\n');
  const found = source.match(re);
  if (!found) {
    console.error('\n  Could not find CONFIG.' + key + ' in src/Config.gs\n');
    process.exit(1);
  }
  const sandbox = {};
  vm.createContext(sandbox);
  return vm.runInContext('(' + found[1].replace(/,\s*$/, '') + ')', sandbox);
}


/** A function, by name, out of either file. */
function liftFunction(source, name, where) {
  const re = new RegExp('\\nfunction ' + name +
                        '\\s*\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\}', 'm');
  const found = source.match(re);
  if (!found) {
    console.error('\n  Could not find ' + name + ' in ' + where + '\n');
    process.exit(1);
  }
  return found[0];
}


/**
 * readTeam and everything under it, over a fake sheet.
 *
 * ONLY THE SPREADSHEET IS STUBBED. teamTab() is a one-line wrapper around
 * sheetWithHeaders and there is nothing in it to prove, so it is replaced by
 * a sheet that answers getLastRow, getLastColumn and getRange over rows this
 * file built. Everything else - the grouping, the three-step head test, the
 * ordering, the drift report, the photo URLs, matchPerson, rosterOrderFor -
 * is the code src/Team.gs and src/Config.gs actually carry.
 */
function liftOriginal(config) {
  const team = fs.readFileSync(TEAM_GS, 'utf8');
  const conf = fs.readFileSync(CONFIG_GS, 'utf8');

  let code = 'const CONFIG = ' + JSON.stringify(config) + ';\n';
  code += 'let ROSTER_INDEX = null;\n';
  code += 'let SHEET = { headers: [], rows: [] };\n';
  code += 'function setSheet(headers, rows) { SHEET = { headers: headers, rows: rows }; }\n';

  /*
    getRange(row, col, rows, cols) the way Apps Script hands it back: a
    two-dimensional array, one-based, and padded to the width asked for.
    readTeam asks for the header row and then every row under it.
  */
  code += 'function teamTab() {\n' +
          '  return {\n' +
          '    getLastRow: function () { return SHEET.rows.length + 1; },\n' +
          '    getLastColumn: function () { return SHEET.headers.length; },\n' +
          '    getRange: function (row, col, rows, cols) {\n' +
          '      const out = [];\n' +
          '      for (let r = 0; r < rows; r++) {\n' +
          '        const from = (row + r) === 1 ? SHEET.headers : (SHEET.rows[row + r - 2] || []);\n' +
          '        const line = [];\n' +
          '        for (let c = 0; c < cols; c++) {\n' +
          '          const v = from[col + c - 1];\n' +
          '          line.push(v === undefined ? "" : v);\n' +
          '        }\n' +
          '        out.push(line);\n' +
          '      }\n' +
          '      return { getValues: function () { return out; } };\n' +
          '    }\n' +
          '  };\n' +
          '}\n';

  ['teamColumnIndex', 'teamPhotoId', 'teamPhotoUrl', 'teamPhotoAltUrl',
   'rosterNames', 'readTeam'].forEach(function (name) {
    code += liftFunction(team, name, 'src/Team.gs') + '\n';
  });

  ['matchPerson', 'rosterOrderFor'].forEach(function (name) {
    code += liftFunction(conf, name, 'src/Config.gs') + '\n';
  });

  // TEAM_COLUMNS, for the width readTeam pads its read to.
  const cols = team.match(/\nconst TEAM_COLUMNS = \[[\s\S]*?\];/);
  if (!cols) {
    console.error('\n  Could not find TEAM_COLUMNS in src/Team.gs\n');
    process.exit(1);
  }
  code += cols[0] + '\n';

  code += 'module.exports = { readTeam: readTeam, setSheet: setSheet, ' +
          'teamPhotoUrl: teamPhotoUrl, matchPerson: matchPerson };';

  const sandbox = { module: { exports: {} }, Object: Object, String: String,
                    Array: Array, Number: Number, JSON: JSON, RegExp: RegExp,
                    Boolean: Boolean, console: console };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox.module.exports;
}


// ---------------------------------------------------------------------------
// THE TWO INPUT SHAPES, FROM ONE PERSON
// ---------------------------------------------------------------------------

const HEADERS = ['SL#', 'Employee Name', 'Employee ID', 'Designation',
                 'Module', 'Department', 'Sub-Department', 'Blood Group',
                 'Computer Name', 'Office Location', 'Ext#',
                 'WhatApp/Cell No.', 'Mail Address', 'Head', 'Photo', 'Note'];

/** A TEAM tab row. */
function sheetRow(p) {
  return [p.sl, p.name, p.id, p.title, p.module, p.dept, p.section, p.blood,
          'PC-' + p.sl, p.office, p.ext, p.phone, p.email, p.head, p.photo,
          p.note];
}

/**
 * A team table row, converted the way 05-import-team.sql converts it.
 *
 * THIS IS THE IMPORT'S RULE, NOT A CONVENIENCE. If that CASE expression and
 * this function ever disagree, the test is proving the wrong thing - so the
 * four yes-words are spelled here exactly as the SQL spells them, including
 * the fact that 'head' is NOT among them.
 */
function dbRow(p) {
  const head = String(p.head || '').trim();
  const isYes = ['yes', 'y', 'true', '1'].indexOf(head.toLowerCase()) !== -1;
  return {
    employee_id: p.id,
    full_name: p.name,
    designation: p.title,
    module: p.module,
    department: p.dept,
    sub_department: p.section,
    office: p.office,
    extension: p.ext,
    mobile: p.phone,
    email: p.email,
    blood_group: p.blood,
    photo_file_id: p.photo,
    note: p.note,
    is_head: isYes,
    heads_section: isYes ? '' : head,
    role: '-',
    presence: 'OFFLINE'
  };
}


// ---------------------------------------------------------------------------
// COMPARING TWO ANSWERS
// ---------------------------------------------------------------------------

/*
  WHAT A HEAD CELL MEANS, which is what has to match rather than the cell.

  The database cannot tell 'true' from 'Yes' and it is not supposed to -
  db/01-schema.sql's whole argument is that storing the word leaves every
  reader knowing that "'Yes', 'yes' and 'YES' all mean the same thing and
  anything else means no". So the sheet's 'true' arrives as is_head true and
  comes back out of team-directory.js as 'Yes', and the raw strings differ
  while the meaning is identical.

  This reduces both to the three things the sheet can actually say, which is
  the information the grouping uses and the only part any page reads.
*/
function leadsMeans(leads) {
  const text = String(leads === null || leads === undefined ? '' : leads).trim();
  if (!text) return '';
  if (/^(y|yes|true|1|head)$/i.test(text)) return '(own section)';
  return text.toLowerCase();
}

/**
 * Every field Team.gs puts on a person, READ OFF ITS ANSWER.
 *
 * Not a list copied into this file, which would stop comparing a field the
 * day Team.gs gained one and say nothing about it. The original is asked
 * what it produced and that is the set both sides are reduced to - so the
 * test covers whatever Team.gs carries today, including anything added to
 * it tomorrow.
 */
function personKeys(answer) {
  const seen = {};
  const add = function (p) {
    if (p) Object.keys(p).forEach(function (k) { seen[k] = true; });
  };
  add(answer.lead);
  (answer.sections || []).forEach(function (s) {
    add(s.head);
    (s.members || []).forEach(add);
  });
  return Object.keys(seen).sort();
}


/**
 * One person, reduced to those fields, in a fixed order, leads folded.
 *
 * ONLY THE KEYS THE ORIGINAL HAS. team-directory.js adds presence and role,
 * which Team.gs never had because the sheet never held them - they come off
 * the join. Comparing those would fail the test for carrying MORE
 * information, which is not a regression.
 *
 * A KEY THE ORIGINAL HAS AND THE PORT DOES NOT comes out undefined, which
 * JSON.stringify drops from an object - so the two texts differ and the
 * check fails, which is the behaviour wanted. It is worth saying because the
 * opposite would be the dangerous one: a missing field silently matching.
 */
function canonPerson(p, keys) {
  if (!p) return null;
  const out = {};
  keys.forEach(function (key) {
    if (key === 'leads') { out.leads = leadsMeans(p.leads); return; }
    // null rather than undefined, so an absent field survives stringify and
    // shows up as a difference instead of vanishing from both sides.
    out[key] = p[key] === undefined ? null : p[key];
  });
  return out;
}


/** The whole answer as one string, comparable with the other side's. */
function canon(answer, keys) {
  const want = keys || personKeys(answer);
  const person = function (p) { return canonPerson(p, want); };

  return JSON.stringify({
    filled: answer.filled,
    count: answer.count,
    lead: person(answer.lead),
    sections: (answer.sections || []).map(function (s) {
      return {
        name: s.name,
        count: s.count,
        interim: s.interim,
        head: person(s.head),
        members: (s.members || []).map(person)
      };
    }),
    drift: {
      missing: (answer.drift.missing || []).slice().sort(),
      unknown: (answer.drift.unknown || []).slice().sort()
    }
  });
}


/**
 * Whether the two answers are the same answer.
 *
 * THE ORIGINAL DECIDES WHAT GETS COMPARED. Both sides are reduced using the
 * fields Team.gs produced for this particular team, so the port is measured
 * against the original rather than against itself.
 */
function agree(a, b) {
  const keys = personKeys(a);
  return canon(a, keys) === canon(b, keys);
}


/** Both texts, for a failure message. */
function both(a, b) {
  const keys = personKeys(a);
  return 'Team.gs ' + canon(a, keys) + '\n      port    ' + canon(b, keys);
}


// ---------------------------------------------------------------------------
// THE RUN
// ---------------------------------------------------------------------------

function main() {
  console.log('');
  console.log('  THE DIRECTORY, AGAINST Team.gs');
  console.log('  ' + '='.repeat(68));
  console.log('');

  const conf = fs.readFileSync(CONFIG_GS, 'utf8');
  const sectionOrder = liftValue(conf, 'PORTAL_SECTION_ORDER');
  const departmentSection = liftValue(conf, 'DEPARTMENT_SECTION');

  /*
    THE TWO CONSTANTS, CHECKED RATHER THAN ASSUMED. They are copied into
    team-directory.js - a four-word list and one word - and a copy is a
    thing that goes stale. If somebody adds a fifth section to the
    organogram's order in Config.gs and not here, the page orders four
    sections and puts the fifth last, silently, and this is what says so.
  */
  ok('PORTAL_SECTION_ORDER matches Config.gs',
     JSON.stringify(port.SECTION_ORDER) === JSON.stringify(sectionOrder),
     'ported ' + JSON.stringify(port.SECTION_ORDER) +
     ' vs Config.gs ' + JSON.stringify(sectionOrder));

  ok('DEPARTMENT_SECTION matches Config.gs',
     port.DEPARTMENT_SECTION === departmentSection,
     'ported ' + port.DEPARTMENT_SECTION + ' vs Config.gs ' + departmentSection);

  /*
    THE YES-WORDS, CHECKED DIRECTLY, and this one needs explaining because
    the rest of the file cannot reach it.

    Team.gs accepts six spellings in a Head cell. db/05-import-team.sql
    accepts four, folding them into is_head, so by the time a value reaches
    team-directory.js's yes() the only things it can ever see are 'Yes' -
    which the port writes itself from that boolean - and whatever
    heads_section holds. Three of the six are therefore unreachable through
    the database, and a port that quietly dropped one of them would pass
    every other check in this file.

    That is exactly the kind of hole that shows up years later, when the
    schema changes and the dead branch comes back to life wrong. So the
    predicate is compared with the original's own word list, lifted from the
    line it is written on rather than retyped here.
  */
  const yesLine = /const yes = function[^\n]*?\/\^\(([^)]+)\)\$\/i/
                    .exec(fs.readFileSync(TEAM_GS, 'utf8'));
  if (!yesLine) {
    console.error('\n  Could not find the yes-word test in src/Team.gs\n');
    process.exit(1);
  }
  const yesWords = yesLine[1].split('|');
  ok('Team.gs still has a yes-word list to compare with', yesWords.length > 1,
     yesLine[1]);

  yesWords.forEach(function (word) {
    [word, word.toUpperCase(), word.toLowerCase(), ' ' + word + ' '].forEach(
      function (written) {
        ok('yes("' + written + '") is a head', port.yes(written) === true);
      });
  });

  ['', '   ', 'no', 'No', '0', 'false', 'yess', 'ye', 'ALL', 'Head of X',
   'Supply Chain Applications'].forEach(function (written) {
    ok('yes("' + written + '") is not a head', port.yes(written) === false);
  });

  ok('yes(null) is not a head', port.yes(null) === false);
  ok('yes(undefined) is not a head', port.yes(undefined) === false);

  const config = {
    ROSTER: ROSTER,
    PORTAL_SECTION_ORDER: sectionOrder,
    DEPARTMENT_SECTION: departmentSection,
    SHEETS: { TEAM: 'TEAM' }
  };

  const old = liftOriginal(config);

  /*
    THE ROSTER, AS BOTH SIDES SEE IT. The original reads CONFIG.ROSTER;
    team-directory.js is handed what roster.loadSections() returns out of
    the database, which is person keys rather than names. Building the
    second from the first is the only way the comparison is of the shaping
    and not of two different rosters.
  */
  const sections = {};
  const names = [];
  Object.keys(ROSTER).forEach(function (name) {
    sections[name] = ROSTER[name].map(roster.matchPerson);
    ROSTER[name].forEach(function (n) { names.push(n); });
  });

  // ---- 1. the empty cases ----
  const emptyBoth = (function () {
    old.setSheet(HEADERS, []);
    return old.readTeam();
  }());
  ok('no rows at all: not filled',
     agree(emptyBoth, port.shape([], sections, names)),
     both(emptyBoth, port.shape([], sections, names)));

  const blankRows = [{ sl: 1, name: '', id: '', title: '', module: '',
                       dept: '', section: 'Supply Chain Applications',
                       blood: '', office: '', ext: '', phone: '', email: '',
                       head: '', photo: '', note: '' }];
  old.setSheet(HEADERS, blankRows.map(sheetRow));
  const blankOld = old.readTeam();
  const blankNew = port.shape(blankRows.map(dbRow), sections, names);
  ok('rows with no name: filled, nobody in them',
     agree(blankOld, blankNew),
     both(blankOld, blankNew));

  // ---- 2. every head cell, on its own ----
  let cases = 0;
  HEAD_CELLS.forEach(function (head) {
    SECTIONS.forEach(function (section) {
      const people = [
        Object.assign({}, POOL[0], { section: section, head: head }),
        Object.assign({}, POOL[1], { section: section, head: '' }),
        Object.assign({}, POOL[2], { section: SECTIONS[0], head: '' })
      ];
      old.setSheet(HEADERS, people.map(sheetRow));
      const a = old.readTeam();
      const b = port.shape(people.map(dbRow), sections, names);
      cases++;
      if (!agree(a, b)) {
        ok('head cell "' + head + '" in ' + section, false,
           both(a, b));
      }
    });
  });
  ok(cases + ' head-cell and section combinations agree', fail === 0 ||
     failures.filter(function (f) { return f.indexOf('head cell') === 0; }).length === 0);

  // ---- 3. with and without a department head ----
  [true, false].forEach(function (withLead) {
    SECTIONS.forEach(function (section) {
      const people = [
        Object.assign({}, POOL[3], { section: section, head: '' }),
        Object.assign({}, POOL[4], { section: section, head: '' })
      ];
      if (withLead) {
        people.unshift(Object.assign({}, POOL[5],
          { section: departmentSection, head: 'Yes' }));
      }
      old.setSheet(HEADERS, people.map(sheetRow));
      const a = old.readTeam();
      const b = port.shape(people.map(dbRow), sections, names);
      ok('department head ' + (withLead ? 'present' : 'absent') +
         ', ' + section, agree(a, b),
         both(a, b));
    });
  });

  // ---- 4. the interim case, in both directions ----
  (function () {
    const people = [
      // Heads the department, sits in no section, covers Supply Chain.
      Object.assign({}, POOL[6], { section: departmentSection,
                                   head: 'Supply Chain Applications' }),
      Object.assign({}, POOL[7], { section: 'Supply Chain Applications',
                                   head: '' }),
      Object.assign({}, POOL[8], { section: 'Financial Applications',
                                   head: 'Yes' }),
      Object.assign({}, POOL[9], { section: 'Financial Applications',
                                   head: '' })
    ];
    old.setSheet(HEADERS, people.map(sheetRow));
    const a = old.readTeam();
    const b = port.shape(people.map(dbRow), sections, names);
    ok('interim head of one section, real head of another',
       agree(a, b), both(a, b));

    const s = b.sections.filter(function (x) {
      return x.name === 'Supply Chain Applications';
    })[0];
    ok('the covered section is marked interim', s && s.interim === true);
    ok('and counts its head among its members', s && s.count === 2,
       s ? 'count ' + s.count : 'no section');
  }());

  // ---- 5. a section named only by a head cell ----
  (function () {
    const people = [
      Object.assign({}, POOL[10], { section: 'Financial Applications',
                                    head: 'Infrastructure and Basis' }),
      Object.assign({}, POOL[11], { section: 'Financial Applications',
                                    head: '' })
    ];
    old.setSheet(HEADERS, people.map(sheetRow));
    const a = old.readTeam();
    const b = port.shape(people.map(dbRow), sections, names);
    ok('a section nobody is in but somebody leads still appears',
       agree(a, b), both(a, b));
    ok('and it is one of the sections returned',
       b.sections.some(function (s) {
         return s.name === 'Infrastructure and Basis';
       }));
  }());

  // ---- 6. two people claiming one section ----
  (function () {
    const people = [
      Object.assign({}, POOL[12], { section: 'Manufacturing Applications',
                                    head: 'Yes' }),
      Object.assign({}, POOL[13], { section: 'Manufacturing Applications',
                                    head: 'Yes' }),
      Object.assign({}, POOL[14], { section: 'Manufacturing Applications',
                                    head: '' })
    ];
    old.setSheet(HEADERS, people.map(sheetRow));
    const a = old.readTeam();
    const b = port.shape(people.map(dbRow), sections, names);
    ok('two heads in one section: the same one wins',
       agree(a, b), both(a, b));
  }());

  // ---- 7. the roster's order, and people the roster does not name ----
  (function () {
    /*
      ROSTER lists Delta before Charlie for Sales on purpose. Sorted by the
      sheet's own order they come back Charlie first, so a port that
      forgot rosterOrderFor would pass every other check in this file and
      fail this one.
    */
    const people = [
      Object.assign({}, POOL[2], { name: 'Test Person Charlie',
                                   section: 'Sales and Customer Applications',
                                   head: '' }),
      Object.assign({}, POOL[3], { name: 'Test Person Delta',
                                   section: 'Sales and Customer Applications',
                                   head: '' }),
      Object.assign({}, POOL[4], { name: 'Test Person Nobody',
                                   section: 'Sales and Customer Applications',
                                   head: '' })
    ];
    old.setSheet(HEADERS, people.map(sheetRow));
    const a = old.readTeam();
    const b = port.shape(people.map(dbRow), sections, names);
    ok('members come out in the roster order',
       agree(a, b), both(a, b));

    const got = b.sections[0].members.map(function (p) { return p.name; });
    ok('Delta before Charlie, as the roster has it',
       got.indexOf('Test Person Delta') < got.indexOf('Test Person Charlie'),
       got.join(' | '));
    ok('and somebody the roster does not name keeps the end',
       got[got.length - 1] === 'Test Person Nobody', got.join(' | '));
  }());

  // ---- 8. section order ----
  (function () {
    // Deliberately backwards, with the unknown section first.
    const people = SECTIONS.slice().reverse().map(function (section, i) {
      return Object.assign({}, POOL[15 + i], { section: section, head: '' });
    });
    old.setSheet(HEADERS, people.map(sheetRow));
    const a = old.readTeam();
    const b = port.shape(people.map(dbRow), sections, names);
    ok('sections come out in the organogram order',
       agree(a, b), both(a, b));
    ok('the section in neither list sorts last',
       b.sections[b.sections.length - 1].name === 'Infrastructure and Basis',
       b.sections.map(function (s) { return s.name; }).join(' | '));
  }());

  // ---- 9. a blank section becomes Unassigned ----
  (function () {
    const people = [
      Object.assign({}, POOL[20], { section: '', head: '' }),
      Object.assign({}, POOL[21], { section: '   ', head: '' })
    ];
    old.setSheet(HEADERS, people.map(sheetRow));
    const a = old.readTeam();
    const b = port.shape(people.map(dbRow), sections, names);
    ok('a blank Sub-Department becomes Unassigned',
       agree(a, b), both(a, b));
    ok('and it is called Unassigned',
       b.sections.length === 1 && b.sections[0].name === 'Unassigned',
       b.sections.map(function (s) { return s.name; }).join(' | '));
  }());

  // ---- 10. the photo cell, every form ----
  PHOTO_CELLS.forEach(function (cell) {
    ok('photo cell ' + JSON.stringify(cell.slice(0, 44)),
       port.photoUrl(cell) === old.teamPhotoUrl(cell),
       'port ' + port.photoUrl(cell) + ' vs Team.gs ' + old.teamPhotoUrl(cell));
  });

  // ---- 11. the drift report ----
  (function () {
    const people = [
      Object.assign({}, POOL[0], { name: 'Test Person Alpha',
                                   section: 'Supply Chain Applications',
                                   head: '' }),
      Object.assign({}, POOL[1], { name: 'Test Person Stranger',
                                   section: 'Supply Chain Applications',
                                   head: '' })
    ];
    old.setSheet(HEADERS, people.map(sheetRow));
    const a = old.readTeam();
    const b = port.shape(people.map(dbRow), sections, names);
    ok('the drift report agrees',
       agree(a, b), both(a, b));
    ok('somebody in the directory and not the roster is unknown',
       b.drift.unknown.indexOf('Test Person Stranger') !== -1,
       b.drift.unknown.join(' | '));
    ok('somebody in the roster and not the directory is missing',
       b.drift.missing.indexOf('Test Person Bravo') !== -1,
       b.drift.missing.join(' | '));
    ok('and somebody in both is in neither list',
       b.drift.unknown.indexOf('Test Person Alpha') === -1 &&
       b.drift.missing.indexOf('Test Person Alpha') === -1);
  }());

  /*
    ---- 12. the honorific, which is the reason matchPerson exists ----

    The directory writes the honorific one way and the roster another. These
    are the four spellings Config.gs names, against a roster entry written
    the long way: all four have to resolve, or the drift report accuses a
    spelling of being two missing people.
  */
  (function () {
    const spellings = ['Md. Test Person Hotel', 'Md Test Person Hotel',
                       'Mohammad Test Person Hotel', 'Muhammad Test Person Hotel',
                       'Mohd Test Person Hotel'];
    const rosterNames = ['Muhammad Test Person Hotel'];
    const rosterSections = { 'Supply Chain Applications':
                             rosterNames.map(roster.matchPerson) };

    /*
      THE ORIGINAL HAS TO BE GIVEN THE SAME ROSTER, and it reads CONFIG
      rather than taking an argument - so it is lifted again around this
      one. Without that, readTeam compares against the roster at the top of
      this file and the port against the one-name roster here, and the drift
      report differs for a reason that has nothing to do with honorifics.
    */
    const one = liftOriginal({ ROSTER: { 'Supply Chain Applications':
                                         rosterNames },
                               PORTAL_SECTION_ORDER: sectionOrder,
                               DEPARTMENT_SECTION: departmentSection,
                               SHEETS: { TEAM: 'TEAM' } });

    spellings.forEach(function (written) {
      const people = [Object.assign({}, POOL[7], { name: written,
                        section: 'Supply Chain Applications', head: '' })];
      one.setSheet(HEADERS, people.map(sheetRow));
      const a = one.readTeam();
      const b = port.shape(people.map(dbRow), rosterSections, rosterNames);
      ok('"' + written + '" resolves to the roster spelling',
         agree(a, b) && b.drift.unknown.length === 0 &&
         b.drift.missing.length === 0,
         'unknown ' + b.drift.unknown.join(',') +
         ' missing ' + b.drift.missing.join(','));
    });
  }());

  // ---- 13. generated teams ----
  /*
    THE PART THAT FINDS WHAT THE CASES ABOVE DID NOT THINK OF. Two hundred
    teams, each a different size with a different mix of sections and head
    cells, built from a fixed seed so a failure can be reproduced by running
    this again.
  */
  const next = rng(20991130);
  let built = 0;
  let same = 0;
  const wrong = [];

  for (let run = 0; run < 200; run++) {
    const size = 1 + Math.floor(next() * POOL.length);
    const people = [];
    for (let i = 0; i < size; i++) {
      const base = POOL[i];
      const section = next() < 0.06 ? departmentSection
                    : SECTIONS[Math.floor(next() * SECTIONS.length)];
      people.push(Object.assign({}, base, {
        section: section,
        head: next() < 0.22
                ? HEAD_CELLS[Math.floor(next() * HEAD_CELLS.length)] : '',
        // A name the roster has, most of the time, so ordering is exercised.
        name: next() < 0.75 ? base.name : base.name + ' The Second'
      }));
    }

    old.setSheet(HEADERS, people.map(sheetRow));
    const a = old.readTeam();
    const b = port.shape(people.map(dbRow), sections, names);
    built++;
    if (agree(a, b)) same++;
    else if (wrong.length < 3) {
      wrong.push('seed run ' + run + ' (' + size + ' people)\n      ' +
                 both(a, b));
    }
  }

  ok(built + ' generated teams come out identical', same === built,
     same + ' of ' + built + ' agreed' +
     (wrong.length ? '\n    ' + wrong.join('\n    ') : ''));

  // ---- 14. everybody, with one module's people side by side ----
  /*
    NOT IN Team.gs. It is the order of the faces on the Overall tab of the
    Objective page, made from the same chart - with the module cells written
    as people write them.
  */
  (function () {
    const SC = SECTIONS[0], SA = SECTIONS[1], MA = SECTIONS[2],
          FA = SECTIONS[3], IB = SECTIONS[4];
    const row = function (id, module, section, head) {
      return dbRow({ id: id, name: 'Somebody ' + id, module: module,
                     section: section, head: head || '' });
    };
    const asked = [
      row('tax', 'Tax', FA),             row('plant', '', MA),
      row('co', 'CO', FA),               row('basis', 'BASIS', IB),
      row('fi-only', 'FI', FA),          row('fi-head', 'FI/CO', FA, 'Yes'),
      row('fi', 'FI / CO', FA),          row('pp', 'PP', MA),
      row('pp-head', 'PP', MA, 'Yes'),
      row('pp-supply', 'PP', SC),        row('sales', '', SA),
      row('sd', 'SD', SA),               row('sd-head', 'sd', SA, 'Yes'),
      row('mm-sales', 'MM, SD', SA),     row('md', 'MD/MM (Purchase)', SC),
      row('itsm-fi', 'ITSM', FA),        row('itsm', 'ITSM', SC),
      row('pur', 'MM-PUR', SC),          row('mm', 'MM', SC),
      row('pur-b', 'MM - PUR', SC),      row('mm-b', ' mm', SC),
      row('lead', 'MM', departmentSection, 'Yes'),
      row('sd-all', 'SD', departmentSection)
    ];
    const got = port.byModule(asked, {}).join(' ');
    ok('one module side by side, in the order of the chart',
       got === 'lead mm mm-b pur pur-b mm-sales md itsm itsm-fi ' +
               'sd-head sd sd-all sales pp-head pp-supply pp plant ' +
               'fi-head fi fi-only co tax basis', got);
    const printed = {};
    printed[SC] = ['mm-b', 'mm'].map(function (id) {
      return roster.matchPerson('Somebody ' + id); });
    ok('and inside one module as the printed chart lists them',
       port.byModule(asked, printed).join(' ')
         .indexOf('lead mm-b mm pur pur-b ') === 0,
       port.byModule(asked, printed).join(' '));

    const unlisted = function (module) {
      return port.byModule([row('sd', 'SD', SA), row('mm', 'MM', SC),
        row('itsm', 'ITSM', FA),
        row('lead', module, departmentSection, 'Yes')], {}).join(' ');
    };
    ok('a head with no module, or one of their own, is before everybody',
       unlisted('') === 'lead mm sd itsm' &&
       unlisted('ITSM') === 'lead itsm mm sd',
       unlisted('') + ' and ' + unlisted('ITSM'));
    ok('nobody at all is an empty list, and so is nobody with an ID',
       port.byModule([], {}).length === 0 &&
       port.byModule([row(null, 'ITSM', FA), row('itsm', 'ITSM', FA),
                      row('mm', 'MM', SC)], {}).join(' ') === 'mm itsm',
       port.byModule([row(null, 'ITSM', FA), row('itsm', 'ITSM', FA),
                      row('mm', 'MM', SC)], {}).join(' '));

    const IS = { 'MM': 'MM', 'mm': 'MM', 'MM-PUR': 'MM', 'MM, SD': 'MM',
                 'MD/MM (Purchase)': 'MD', 'SD': 'SD', 'PP': 'PP',
                 'FI/CO': 'FI', 'FI / CO': 'FI', 'TR': 'TR', 'CO': 'CO',
                 'SD (Export)': 'SD', 'CO, PCA': 'CO', 'PP/QM': 'PP',
                 'ITSM': 'ITSM', 'BASIS': 'BASIS', '': '' };
    const cells = Object.keys(IS);
    const places = SECTIONS.concat(departmentSection, '');
    const apart = [];
    for (let run = 0; run < 300; run++) {
      const team = [];
      for (let i = 1 + Math.floor(next() * 40); i; i--) {
        team.push(row('id' + i, cells[Math.floor(next() * cells.length)],
                      places[Math.floor(next() * places.length)],
                      next() < 0.15 ? 'Yes' : ''));
      }
      const order = port.byModule(team, sections);
      const each = {};
      order.forEach(function (id, at) {
        const module = IS[team.filter(function (r) {
          return r.employee_id === id; })[0].module];
        if (module) (each[module] = each[module] || []).push(at);
      });
      const split = Object.keys(each).filter(function (m) {
        return each[m][each[m].length - 1] - each[m][0] !== each[m].length - 1;
      });
      const first = ['MM', 'MD', 'SD', 'PP', 'FI', 'TR', 'CO']
        .filter(function (m) { return each[m]; })
        .map(function (m) { return each[m][0]; });
      if (split.length || new Set(order).size !== team.length ||
          order.length !== team.length ||
          first.some(function (at, i) { return i && at < first[i - 1]; })) {
        apart.push('run ' + run + ' ' + split.join(','));
      }
    }
    ok('and in 300 generated teams nobody is lost and no module is in two',
       apart.length === 0, apart.length + ' - ' + apart.slice(0, 3).join('; '));
  }());

  // ---- the count ----
  console.log('  ' + '-'.repeat(68));
  console.log('  ' + pass + ' passed, ' + fail + ' failed.');
  console.log('');
  if (fail) {
    failures.forEach(function (f) { console.log('    FAILED  ' + f); });
    console.log('');
    process.exit(1);
  }
  console.log('  The directory is shaped exactly as Team.gs shapes it.');
  console.log('');
}


main();
