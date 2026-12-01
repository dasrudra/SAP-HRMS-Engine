/**
 * import-team.js - TEAM.csv into PostgreSQL, in one command.
 * ===========================================================================
 *
 *     cd api
 *     node import-team.js
 *
 * That is the whole procedure. It finds TEAM.csv in ..\data\, tells you
 * what it found wrong, loads it, and prints the numbers to check.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS WHEN db/05-import-team.sql ALREADY DID THE JOB
 * ---------------------------------------------------------------------------
 *
 * Because that file cannot be run in one go, and the day somebody did, it
 * emptied the directory and logged the whole department out.
 *
 * It has four parts and PART 2 is not SQL - it is a pgAdmin dialog, with a
 * file to browse to, a format to set, an encoding to set and two settings
 * on a second tab. Press F5 with nothing selected and PART 1 recreates the
 * staging table empty, PART 2 cannot happen because a dialog is not SQL,
 * and PART 4 arrives with nothing to import. That file now refuses to run
 * in that state and explains itself, which is the right behaviour and is
 * still a worse experience than not having the trap.
 *
 * THE OTHER THREE IMPORTERS NEVER HAD THE PROBLEM. import-learn.js,
 * import-roster.js and import-objectives.js are each one command with no
 * staging table and no dialog, and nobody has ever had to be told how to
 * run one of them twice. The directory was the odd one out.
 *
 * WHAT HAPPENS TO THE SQL FILE. Nothing - it stays, it works, and it is
 * where the column-by-column reasoning is written down: why employee_id is
 * text, why a trailing .0 is stripped, why duplicates are ranked rather
 * than rejected. This file does the same things and points at it. Somebody
 * who prefers to watch each step happen in pgAdmin still can.
 *
 * ---------------------------------------------------------------------------
 * IT WILL NOT LOG ANYBODY OUT
 * ---------------------------------------------------------------------------
 *
 * account.employee_id REFERENCES team(employee_id) ON DELETE CASCADE, so
 * emptying the directory destroys every login and every password hash in
 * the system. The hashes are the one thing here that no spreadsheet can
 * give back.
 *
 * So this does not empty anything. It MATCHES the directory to the sheet:
 * people the sheet no longer names are removed, everybody else is inserted
 * or updated in place by employee_id, and a row that stays keeps the
 * account pointing at it. Correcting one extension is now a thing you can
 * do on a Tuesday afternoon.
 *
 * ---------------------------------------------------------------------------
 * WHERE THE FILE COMES FROM
 * ---------------------------------------------------------------------------
 *
 *   1  Open the TVL-EAS database spreadsheet
 *   2  Click the TEAM tab at the bottom
 *   3  File -> Download -> Comma Separated Values (.csv)
 *   4  Save it as data\TEAM.csv beside this project
 *
 * NO NAMES, ADDRESSES OR NUMBERS ARE IN THIS FILE. They are in the CSV,
 * which .gitignore blocks, and in the database. This repository is public.
 */

/*
  BEFORE ./db, because db.js reads the connection settings at require time
  and an importer that skipped this went looking for PostgreSQL on 5432
  with no password - the default - and reported "connection refused" about
  a server that was running perfectly well on the port api/.env names.
*/
require('dotenv').config();

const fs = require('fs');
const path = require('path');

const db = require('./db');

const DATA = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA, 'TEAM.csv');


/**
 * Which column is which, found by what it MEANS rather than where it is.
 *                                                  [Team.gs:74, unchanged]
 *
 * The tab is filled by pasting from a spreadsheet somebody else maintains.
 * Columns get reordered, renamed from 'Ext#' to 'Extension', or have a
 * stray space put in front of them - the ITSM exports do exactly that.
 * Matching on a squashed, lower-cased header means none of that breaks it.
 */
const WANTED = {
  name:     ['employeename', 'name'],
  id:       ['employeeid', 'id'],
  title:    ['designation', 'title'],
  module:   ['module'],
  section:  ['subdepartment', 'section'],
  dept:     ['department'],
  blood:    ['bloodgroup', 'blood'],
  computer: ['computername', 'computer'],
  office:   ['officelocation', 'office'],
  ext:      ['ext', 'extension', 'extno'],
  phone:    ['whatappcellno', 'whatsappcellno', 'cellno', 'mobile', 'phone'],
  email:    ['mailaddress', 'email', 'mail'],
  head:     ['head', 'sectionhead'],
  photo:    ['photo', 'photourl', 'image'],
  note:     ['note']
};

/* Without these there is no directory. The rest may be missing. */
const REQUIRED = ['name', 'id'];


/** Shared with import-learn.js, which explains each case. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = 0;

  // A file saved by Windows may start with a byte order mark, which would
  // otherwise become part of the first column's name and stop it matching.
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);

  while (i < text.length) {
    const ch = text[i];

    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      field += ch; i++; continue;
    }

    if (ch === '"') { quoted = true; i++; continue; }
    if (ch === ',') { row.push(field); field = ''; i++; continue; }
    if (ch === '\r') { i++; continue; }
    if (ch === '\n') {
      row.push(field); rows.push(row); row = []; field = ''; i++; continue;
    }

    field += ch; i++;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }

  return rows;
}


function readCsv(file) {
  if (!fs.existsSync(file)) {
    console.error('');
    console.error('  Cannot find ' + file);
    console.error('');
    console.error('  Export the tab from the Google Sheet:');
    console.error('    open the TEAM tab, then');
    console.error('    File -> Download -> Comma Separated Values (.csv)');
    console.error('  then save it there with exactly that name.');
    console.error('');
    process.exit(1);
  }
  return parseCsv(fs.readFileSync(file, 'utf8'));
}


/** A header, squashed the way teamColumnIndex squashes it. */
function flat(value) {
  return String(value === null || value === undefined ? '' : value)
    .toLowerCase().replace(/[^a-z0-9]/g, '');
}


/*
  THE HEAD CELL SAYS ONE OF THREE THINGS, and the database holds it in two
  columns so that there is no spelling to get wrong. See db/20-team-head.sql
  for the whole argument.

      empty            not a head
      Yes / Y / 1      heads their own Sub-Department   -> is_head
      a section name   heads THAT section               -> heads_section

  The third is how the system records that the head of EAS covers Supply
  Chain while sitting in no section himself. Folded into a boolean it comes
  out false and quietly un-heads him.
*/
const YES_WORDS = ['yes', 'y', 'true', '1'];

function headOf(cell) {
  const text = String(cell === null || cell === undefined ? '' : cell).trim();
  const isYes = YES_WORDS.indexOf(text.toLowerCase()) !== -1;
  return { is_head: isYes, heads_section: isYes ? '' : text };
}


async function main() {
  console.log('');
  console.log('  Reading ' + FILE);

  const rows = readCsv(FILE);
  if (rows.length < 2) {
    console.error('');
    console.error('  That file has no rows under its headers.');
    console.error('');
    process.exit(1);
  }

  // ---- which column is which ----
  const headers = rows[0].map(flat);
  const at = {};
  Object.keys(WANTED).forEach(function (key) {
    at[key] = -1;
    for (let i = 0; i < WANTED[key].length; i++) {
      const found = headers.indexOf(WANTED[key][i]);
      if (found !== -1) { at[key] = found; break; }
    }
  });

  const missing = REQUIRED.filter(function (key) { return at[key] === -1; });
  if (missing.length) {
    console.error('');
    console.error('  These columns are not in the file: ' + missing.join(', '));
    console.error('  It has: ' + rows[0].join(', '));
    console.error('');
    console.error('  Export the TEAM tab itself and not another one.');
    console.error('');
    process.exit(1);
  }

  const absent = Object.keys(WANTED).filter(function (key) {
    return at[key] === -1;
  });
  if (absent.length) {
    console.log('  Not in the file, so left empty: ' + absent.join(', '));
  }

  // ---- the people ----
  const cell = function (row, key) {
    const i = at[key];
    if (i === -1) return '';
    return String(row[i] === undefined || row[i] === null ? '' : row[i]).trim();
  };

  const people = [];
  const seen = {};
  const noName = [];
  const duplicates = [];

  rows.slice(1).forEach(function (row, n) {
    const name = cell(row, 'name');

    /*
      A ROW WITH NO NAME IS NOT A PERSON. It is a leftover blank line from
      the bottom of the sheet, and there are usually a few.
    */
    if (!name) { noName.push(n + 2); return; }

    // Sheets stores an employee ID as a number and exports it as
    // 20990021.0 about half the time.
    const id = cell(row, 'id').replace(/\.0$/, '');

    /*
      TWO ROWS WITH ONE EMPLOYEE ID: the first wins and the second is
      reported by line number. employee_id is UNIQUE, so without this the
      whole import would stop on the first duplicate - and a sheet that has
      been pasted into twice is a normal Tuesday, not an emergency.
    */
    if (id) {
      if (seen[id]) { duplicates.push(n + 2); return; }
      seen[id] = true;
    }

    const head = headOf(cell(row, 'head'));

    people.push({
      employee_id: id || null,
      full_name: name,
      designation: cell(row, 'title') || null,
      module: cell(row, 'module') || null,
      department: cell(row, 'dept') || null,
      sub_department: cell(row, 'section') || null,
      blood_group: cell(row, 'blood') || null,
      computer_name: cell(row, 'computer') || null,
      office: cell(row, 'office') || null,
      extension: cell(row, 'ext') || null,
      mobile: cell(row, 'phone') || null,
      email: cell(row, 'email') || null,
      is_head: head.is_head,
      heads_section: head.heads_section,
      photo_file_id: cell(row, 'photo') || null,
      note: cell(row, 'note') || null
    });
  });

  if (noName.length) {
    console.log('  ' + noName.length + ' row(s) have no name and were left ' +
                'out: line ' + noName.slice(0, 8).join(', ') +
                (noName.length > 8 ? ' and more' : ''));
  }
  if (duplicates.length) {
    console.log('  ' + duplicates.length + ' row(s) repeat an employee ID ' +
                'already used above and were left out: line ' +
                duplicates.slice(0, 8).join(', ') +
                (duplicates.length > 8 ? ' and more' : ''));
  }

  if (!people.length) {
    console.error('');
    console.error('  Nothing in that file could be loaded.');
    console.error('');
    process.exit(1);
  }

  const out = await load(people);

  console.log('');
  console.log('  ' + out.total + ' people in the directory.');
  console.log('    ' + out.added + ' added');
  console.log('    ' + out.updated + ' updated, keeping their login');
  if (out.removed) {
    console.log('    ' + out.removed + ' removed - the sheet no longer ' +
                'names them, so their login went too');
  }
  console.log('');
  console.log('  ' + out.heads + ' marked as a section head.');
  if (out.covering) {
    console.log('  ' + out.covering + ' covering a section that is not ' +
                'their own (interim).');
  } else {
    console.log('  Nobody is covering another section. If somebody should ' +
                'be, put that');
    console.log('  section\'s name in their Head cell instead of "Yes" and ' +
                'run this again.');
  }
  if (out.noId) {
    console.log('');
    console.log('  ' + out.noId + ' have no employee ID yet, so they are on ' +
                'the page but');
    console.log('  cannot be given a login until HR issues one.');
  }

  console.log('');
  console.log('  Next:  node set-password.js <your employee id> --master');
  console.log('');

  await db.pool.end();
}


/**
 * The directory, matched to the sheet. One transaction.
 *
 * WHOLE, OR NOT AT ALL. A load that fell over between the delete and the
 * upsert would leave the directory half built and the EAS Team page
 * showing a department that had lost a section.
 */
async function load(people) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const before = await client.query('SELECT employee_id FROM team');
    const had = {};
    before.rows.forEach(function (r) {
      if (r.employee_id) had[r.employee_id] = true;
    });

    const keep = people.map(function (p) { return p.employee_id; })
                       .filter(Boolean);

    /*
      PEOPLE THE SHEET NO LONGER NAMES. They have left, and the cascade
      taking their login with them is correct - that is what the cascade is
      for. Everybody else's row survives, which is what keeps the rest of
      the department signed in.
    */
    const gone = await client.query(
      `DELETE FROM team
        WHERE employee_id IS NOT NULL
          AND NOT (employee_id = ANY($1::text[]))
        RETURNING employee_id`, [keep]);

    /*
      AND ROWS WITH NO EMPLOYEE ID. There is nothing to match them on, so
      they are rebuilt from the sheet rather than updated. Safe: account's
      key IS employee_id, so a row without one has never had a login.
    */
    await client.query('DELETE FROM team WHERE employee_id IS NULL');

    let added = 0;
    let updated = 0;
    for (const p of people) {
      /*
        updated_at IS SET BY HAND because nothing else sets it. The column
        has DEFAULT now(), which fires on INSERT and never again - there is
        no trigger on this table. Left out, a row would claim to have last
        changed on the day the person was first imported.

        created_at is NOT in the SET list: it is when this system first
        heard of somebody, and that is not the sheet's to change.
      */
      const res = await client.query(
        `INSERT INTO team (employee_id, full_name, designation, module,
                           department, sub_department, blood_group,
                           computer_name, office, extension, mobile, email,
                           is_head, heads_section, photo_file_id, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (employee_id) DO UPDATE SET
           full_name      = EXCLUDED.full_name,
           designation    = EXCLUDED.designation,
           module         = EXCLUDED.module,
           department     = EXCLUDED.department,
           sub_department = EXCLUDED.sub_department,
           blood_group    = EXCLUDED.blood_group,
           computer_name  = EXCLUDED.computer_name,
           office         = EXCLUDED.office,
           extension      = EXCLUDED.extension,
           mobile         = EXCLUDED.mobile,
           email          = EXCLUDED.email,
           is_head        = EXCLUDED.is_head,
           heads_section  = EXCLUDED.heads_section,
           photo_file_id  = EXCLUDED.photo_file_id,
           note           = EXCLUDED.note,
           updated_at     = now()`,
        [p.employee_id, p.full_name, p.designation, p.module, p.department,
         p.sub_department, p.blood_group, p.computer_name, p.office,
         p.extension, p.mobile, p.email, p.is_head, p.heads_section,
         p.photo_file_id, p.note]);

      if (p.employee_id && had[p.employee_id]) updated++;
      else added++;
      if (!res) { /* pg returns a result either way; nothing to do */ }
    }

    const after = await client.query(
      `SELECT count(*)::int                                        AS total,
              count(*) FILTER (WHERE is_head)::int                 AS heads,
              count(*) FILTER (WHERE heads_section <> '')::int     AS covering,
              count(*) FILTER (WHERE employee_id IS NULL)::int     AS no_id
         FROM team`);

    await client.query('COMMIT');

    return {
      total: after.rows[0].total,
      heads: after.rows[0].heads,
      covering: after.rows[0].covering,
      noId: after.rows[0].no_id,
      added: added,
      updated: updated,
      removed: gone.rows.length
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}


main().catch(async function (err) {
  console.error('');
  console.error('  Failed: ' + err.message);
  console.error('');
  console.error('  Nothing was changed - the whole load is one transaction.');
  console.error('');
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
