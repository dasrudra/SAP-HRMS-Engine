/**
 * import-accounts.js - the logins and the sign-in log, out of the sheet.
 * ===========================================================================
 *
 *     cd api
 *     node import-accounts.js
 *
 * It finds ACCOUNTS.csv and AUTH_LOG.csv in ..\data\, tells you what it
 * found wrong, loads them, and prints who can now sign in.
 *
 * ---------------------------------------------------------------------------
 * NOBODY HAS TO BE TOLD A NEW PASSWORD
 * ---------------------------------------------------------------------------
 *
 * This is the part worth reading before running it.
 *
 * Auth.gs stores a per-account Salt and Hash made by its own scheme - six
 * hundred rounds of SHA-256 - and a hash cannot be turned into another
 * hash. The obvious migration is therefore to reset everybody and tell
 * twenty-nine people their new password, which means twenty-nine passwords
 * travelling through email or across a desk.
 *
 * It is not what this does. api/password.js can read the old scheme, so
 * every account arrives with the password its owner already has, and the
 * FIRST TIME THEY SIGN IN the server quietly replaces it with a scrypt
 * hash - /api/login already does that for any hash weaker than today's.
 * Nobody is told anything and nobody is locked out.
 *
 * The port of that hash is proved against src/Auth.gs over 112 salt and
 * password combinations by password-equivalence-test.js. It is proved
 * rather than trusted because being wrong by one byte locks out everybody
 * at once, on the morning of cutover, with "wrong employee ID or password"
 * as the only symptom.
 *
 * ---------------------------------------------------------------------------
 * RE-RUNNABLE, AND IT WILL NOT UNDO AN UPGRADE
 * ---------------------------------------------------------------------------
 *
 * Run it twice and the second run leaves alone any password that has
 * already become scrypt. It has to: somebody who signed in between the two
 * runs would otherwise have their strong hash replaced by the sheet's weak
 * one, silently, and the whole point of the upgrade would be undone by the
 * housekeeping.
 *
 * Everything else - role, name, email, note, counts - is brought up to
 * date on every run, because the sheet is where those are edited until
 * cutover.
 *
 * ---------------------------------------------------------------------------
 * WHERE THE FILES COME FROM
 * ---------------------------------------------------------------------------
 *
 *   1  Open the TVL-EAS database spreadsheet
 *   2  Click the ACCOUNTS tab -> File -> Download -> Comma Separated Values
 *      Save it as data\ACCOUNTS.csv
 *   3  Click the AUTH_LOG tab -> the same -> data\AUTH_LOG.csv
 *
 * AUTH_LOG IS OPTIONAL. Without it the logins still arrive; the Accounts
 * screen simply has no history above the people. With it, every sign-in,
 * grant and reset the old system recorded comes across.
 *
 * NO EMPLOYEE ID, NAME, EMAIL OR HASH IS WRITTEN INTO THIS FILE. They are
 * in the CSVs, which .gitignore blocks, and in the database.
 */

/*
  BEFORE ./db, because db.js reads the connection settings at require time.
  Every importer in this folder starts the same way and for the same
  afternoon-losing reason.
*/
require('dotenv').config();

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const db = require('./db');
const { hashPassword, sheetStored } = require('./password');

const DATA = path.join(__dirname, '..', 'data');
const ACCOUNTS = path.join(DATA, 'ACCOUNTS.csv');
const AUTH_LOG = path.join(DATA, 'AUTH_LOG.csv');

/* ACCOUNT_COLUMNS [Auth.gs:1686]. Matched by name, not by position. */
const WANT_ACCOUNT = {
  id:          ['employeeid', 'id'],
  role:        ['role'],
  salt:        ['salt'],
  hash:        ['hash'],
  created:     ['created'],
  passwordSet: ['passwordset'],
  lastSignIn:  ['lastsignin'],
  signIns:     ['signins'],
  mustChange:  ['mustchange'],
  note:        ['note'],
  name:        ['name'],
  email:       ['email']
};

/* AUTH_LOG_COLUMNS [Auth.gs:1689]. */
const WANT_LOG = {
  at:     ['when', 'at'],
  id:     ['employeeid', 'id'],
  event:  ['event'],
  role:   ['role'],
  detail: ['detail']
};

/* account.role CHECK (role IN ...) [01-schema.sql:134]. */
const ROLES = ['USER', 'ADMIN', 'MASTER'];


/** Shared with the other importers, which explain each case. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = 0;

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


function flat(value) {
  return String(value === null || value === undefined ? '' : value)
    .toLowerCase().replace(/[^a-z0-9]/g, '');
}


/**
 * Where each wanted column landed, or -1.
 *
 * @return {{at: Object, missing: string[]}}
 */
function columnsOf(header, wanted, required) {
  const headers = header.map(flat);
  const at = {};
  const missing = [];
  Object.keys(wanted).forEach(function (key) {
    at[key] = -1;
    for (let i = 0; i < wanted[key].length; i++) {
      const found = headers.indexOf(wanted[key][i]);
      if (found !== -1) { at[key] = found; break; }
    }
    if (at[key] === -1 && required.indexOf(key) !== -1) missing.push(key);
  });
  return { at: at, missing: missing };
}


/**
 * A date out of a spreadsheet cell, or null.
 *
 * DAY FIRST WHEN IT IS AMBIGUOUS. The sheet is in en-GB, so 05/11/2026 is
 * the fifth of November. These dates are shown on the Accounts screen and
 * the sign-in log is sorted by them, so reading them the other way would
 * put the log in the wrong order rather than visibly wrong.
 *
 * An unreadable date is null and NOT today: an account whose Created cell
 * could not be read must not claim to be the newest one.
 */
/*
  WHICH WAY ROUND THE DATES ARE, worked out from the file rather than
  assumed. This used to take the day first on the reasoning that the sheet
  is en-GB. It is not: Google Sheets exports in the SPREADSHEET's locale
  and that one is American, so 11/6/2026 is 6 November and was being read
  as 11 June. See sheet-date.js - it carries the whole story and the four
  real dates it got wrong.

  Set once per run by announce(), which prints what it decided and why.
*/
const sheetDate = require('./sheet-date');
let DATE_ORDER = sheetDate.MDY;


function readDate(value) {
  return sheetDate.read(value, DATE_ORDER);
}


/**
 * A hash nobody can produce, for an account that has none.
 *
 * password_hash is NOT NULL, and an account invited but never signed into
 * has an empty Hash cell. It cannot be left empty and it must not be
 * guessable, so it gets a scrypt hash of forty random bytes that are
 * thrown away on the next line - there is no password that verifies
 * against it, which is exactly right for somebody who has not chosen one.
 *
 * must_change goes with it, so the Accounts screen shows them as needing a
 * reset and the master can hand one out.
 */
function unusableHash() {
  return hashPassword(crypto.randomBytes(40).toString('base64'));
}


function readCsv(file, what, required) {
  if (!fs.existsSync(file)) {
    if (!required) return null;
    console.error('');
    console.error('  Cannot find ' + file);
    console.error('');
    console.error('  Export the tab from the Google Sheet:');
    console.error('    open the ' + what + ' tab, then');
    console.error('    File -> Download -> Comma Separated Values (.csv)');
    console.error('  then save it there with exactly that name.');
    console.error('');
    process.exit(1);
  }
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  DATE_ORDER = sheetDate.announce(rows, process.argv);
  return rows.length < 2 ? [] : rows;
}


async function main() {
  console.log('');
  console.log('  Reading ' + ACCOUNTS);

  const rows = readCsv(ACCOUNTS, 'ACCOUNTS', true);
  if (!rows.length) {
    console.error('');
    console.error('  That file has no rows under its headers.');
    console.error('');
    process.exit(1);
  }

  const cols = columnsOf(rows[0], WANT_ACCOUNT, ['id']);
  if (cols.missing.length) {
    console.error('');
    console.error('  These columns are not in the file: ' +
                  cols.missing.join(', '));
    console.error('  It has: ' + rows[0].join(', '));
    console.error('');
    console.error('  Export the ACCOUNTS tab itself and not another one.');
    console.error('');
    process.exit(1);
  }

  const cell = function (row, key) {
    const i = cols.at[key];
    if (i === -1) return '';
    return String(row[i] === undefined || row[i] === null ? '' : row[i]).trim();
  };

  const people = [];
  const seen = {};
  const noId = [];
  const duplicates = [];
  const badRole = [];
  const noPassword = [];

  rows.slice(1).forEach(function (row, n) {
    const id = cell(row, 'id').replace(/\.0$/, '');
    if (!id) { noId.push(n + 2); return; }
    if (seen[id]) { duplicates.push(n + 2); return; }
    seen[id] = true;

    let role = cell(row, 'role').toUpperCase();
    if (ROLES.indexOf(role) === -1) {
      if (role) badRole.push(id + ' (' + role + ')');
      role = 'USER';
    }

    /*
      THE PASSWORD, CARRIED NOT RESET. sheetStored puts the sheet's salt
      and hash into the one column this schema has, tagged so that
      verifyPassword knows which scheme to use. See the long note at the
      top of api/password.js.
    */
    const salt = cell(row, 'salt');
    const hash = cell(row, 'hash');
    const carried = Boolean(hash);
    if (!carried) noPassword.push(id);

    people.push({
      employee_id: id,
      password_hash: carried ? sheetStored(salt, hash) : unusableHash(),
      role: role,
      /*
        SOMEBODY WITH NO PASSWORD MUST CHANGE IT whatever the cell says -
        they have not got one. Otherwise the sheet's own Must Change
        column decides.
      */
      must_change: !carried ||
                   cell(row, 'mustChange').toUpperCase() === 'YES',
      last_login_at: readDate(cell(row, 'lastSignIn')),
      full_name: cell(row, 'name') || null,
      created_at: readDate(cell(row, 'created')),
      password_set: readDate(cell(row, 'passwordSet')),
      sign_ins: Number(cell(row, 'signIns')) || 0,
      note: cell(row, 'note'),
      email: cell(row, 'email'),
      carried: carried
    });
  });

  if (noId.length) {
    console.log('  ' + noId.length + ' row(s) have no employee ID and were ' +
                'left out: line ' + noId.slice(0, 8).join(', ') +
                (noId.length > 8 ? ' and more' : ''));
  }
  if (duplicates.length) {
    console.log('  ' + duplicates.length + ' row(s) repeat an employee ID ' +
                'and were left out: line ' + duplicates.slice(0, 8).join(', '));
  }
  if (badRole.length) {
    console.log('  ' + badRole.length + ' row(s) have a role this database ' +
                'does not know, and came in as USER: ' +
                badRole.slice(0, 6).join(', '));
  }

  if (!people.length) {
    console.error('');
    console.error('  Nothing in that file could be loaded.');
    console.error('');
    process.exit(1);
  }

  // ---- the log, if it is there ----
  let log = [];
  const logRows = readCsv(AUTH_LOG, 'AUTH_LOG', false);
  if (logRows === null) {
    console.log('  No ' + AUTH_LOG + ' - the logins will load without their ' +
                'history.');
  } else if (logRows.length) {
    const lc = columnsOf(logRows[0], WANT_LOG, ['at']);
    if (lc.missing.length) {
      console.log('  AUTH_LOG.csv has no "When" column, so it was skipped.');
    } else {
      const lcell = function (row, key) {
        const i = lc.at[key];
        if (i === -1) return '';
        return String(row[i] === undefined || row[i] === null ? '' : row[i])
                 .trim();
      };
      logRows.slice(1).forEach(function (row) {
        const at = readDate(lcell(row, 'at'));
        if (!at) return;          // a line with no date cannot be ordered
        log.push({
          at: at,
          employee_id: lcell(row, 'id').replace(/\.0$/, ''),
          event: lcell(row, 'event').toUpperCase(),
          role: lcell(row, 'role').toUpperCase(),
          detail: lcell(row, 'detail')
        });
      });
    }
  }

  const out = await load(people, log);

  console.log('');
  console.log('  ' + out.loaded + ' account(s) in the database.');
  console.log('    ' + out.added + ' added');
  console.log('    ' + out.updated + ' already there and brought up to date');
  if (out.kept) {
    console.log('    ' + out.kept + ' of those had already been upgraded to ' +
                'scrypt and were left alone');
  }
  if (out.notInTeam.length) {
    console.log('');
    console.log('  ' + out.notInTeam.length + ' account(s) could NOT be ' +
                'loaded, because an account must');
    console.log('  belong to somebody in the directory and these employee ' +
                'IDs are not in it:');
    console.log('    ' + out.notInTeam.slice(0, 12).join(', ') +
                (out.notInTeam.length > 12 ? ' and more' : ''));
    console.log('');
    console.log('  Either they have left - in which case nothing is wrong ' +
                'and they should');
    console.log('  not have a login - or the TEAM tab is behind. Run ' +
                'node import-team.js');
    console.log('  and then this again.');
  }

  const byRole = {};
  people.forEach(function (p) {
    if (out.notInTeam.indexOf(p.employee_id) === -1) {
      byRole[p.role] = (byRole[p.role] || 0) + 1;
    }
  });
  console.log('');
  ROLES.forEach(function (r) {
    if (byRole[r]) console.log('    ' + String(byRole[r]).padStart(3) + '  ' + r);
  });

  if (noPassword.length) {
    console.log('');
    console.log('  ' + noPassword.length + ' have no password in the sheet, ' +
                'so they cannot sign in yet');
    console.log('  and are marked as needing one. Give them a password with:');
    console.log('    node set-password.js <employee id>');
  }

  console.log('');
  console.log('  ' + out.logged + ' line(s) of sign-in history.');
  console.log('');
  console.log('  EVERYBODY KEEPS THE PASSWORD THEY ALREADY HAVE. The first');
  console.log('  time each of them signs in, their hash is quietly replaced');
  console.log('  with a stronger one. Nobody has to be told anything.');
  console.log('');

  await db.pool.end();
}


/**
 * The accounts and the log, in one transaction.
 *
 * WHOLE, OR NOT AT ALL. Half an estate of logins is worse than none: the
 * people who did not make it cannot sign in and nothing on any screen says
 * which half ran.
 */
async function load(people, log) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    /*
      WHO IS IN THE DIRECTORY. account.employee_id REFERENCES
      team(employee_id), which is right - a login belongs to somebody - and
      it means an account whose person is not in team cannot be inserted.
      Checked first so that those are REPORTED rather than taking the whole
      transaction down with a foreign key error naming one of them.
    */
    const inTeam = {};
    (await client.query('SELECT employee_id FROM team WHERE employee_id IS NOT NULL'))
      .rows.forEach(function (r) { inTeam[r.employee_id] = true; });

    const before = {};
    (await client.query('SELECT employee_id, password_hash FROM account'))
      .rows.forEach(function (r) { before[r.employee_id] = r.password_hash; });

    const notInTeam = [];
    let added = 0;
    let updated = 0;
    let kept = 0;

    for (const p of people) {
      if (!inTeam[p.employee_id]) { notInTeam.push(p.employee_id); continue; }

      const had = before[p.employee_id];
      if (had) {
        updated++;
        if (String(had).slice(0, 7) === 'scrypt$') kept++;
      } else {
        added++;
      }

      /*
        AND THE ONE THING A SECOND RUN MUST NOT TOUCH.

        If this account's hash is already scrypt, its owner has signed in
        since the last import and the server has upgraded them. Writing
        the sheet's hash back over it would undo that quietly - a strong
        hash replaced by six hundred rounds of SHA-256 as a side effect of
        housekeeping, with nothing anywhere to say so.

        account.password_hash on the right-hand side is the EXISTING row,
        which is what makes this readable: keep what is there when it is
        already strong, otherwise take what the sheet says.
      */
      await client.query(
        `INSERT INTO account (employee_id, password_hash, role, must_change,
                              last_login_at, full_name, created_at,
                              password_set, sign_ins, note, email)
         VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7, now()),$8,$9,$10,$11)
         ON CONFLICT (employee_id) DO UPDATE SET
           password_hash = CASE
             WHEN account.password_hash LIKE 'scrypt$%'
               THEN account.password_hash
             ELSE EXCLUDED.password_hash END,
           role          = EXCLUDED.role,
           must_change   = CASE
             WHEN account.password_hash LIKE 'scrypt$%'
               THEN account.must_change
             ELSE EXCLUDED.must_change END,
           last_login_at = COALESCE(EXCLUDED.last_login_at,
                                    account.last_login_at),
           full_name     = COALESCE(EXCLUDED.full_name, account.full_name),
           password_set  = COALESCE(EXCLUDED.password_set,
                                    account.password_set),
           sign_ins      = GREATEST(EXCLUDED.sign_ins, account.sign_ins),
           note          = EXCLUDED.note,
           email         = EXCLUDED.email`,
        [p.employee_id, p.password_hash, p.role, p.must_change,
         p.last_login_at, p.full_name, p.created_at, p.password_set,
         p.sign_ins, p.note, p.email]);
    }

    /*
      THE LOG IS REPLACED, not added to. It is a copy of a tab, and running
      the import twice should not give every sign-in a twin - there is no
      key on these rows to tell a repeat from a real second visit.
    */
    let logged = 0;
    if (log.length) {
      await client.query('DELETE FROM auth_log');
      for (const line of log) {
        await client.query(
          `INSERT INTO auth_log (at, employee_id, event, role, detail)
           VALUES ($1,$2,$3,$4,$5)`,
          [line.at, line.employee_id, line.event, line.role, line.detail]);
        logged++;
      }
    } else {
      logged = (await client.query('SELECT count(*)::int AS n FROM auth_log'))
                 .rows[0].n;
    }

    const total = (await client.query('SELECT count(*)::int AS n FROM account'))
                    .rows[0].n;

    await client.query('COMMIT');
    return { loaded: total, added: added, updated: updated, kept: kept,
             notInTeam: notInTeam, logged: logged };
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
  console.error('  Nothing was changed - the whole load is one transaction,');
  console.error('  so the accounts are as they were.');
  console.error('');
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
