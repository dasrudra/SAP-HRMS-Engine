/**
 * signup.js - somebody creating their own login, in one step.
 * ===========================================================================
 *
 * Ported from createAccount [Auth.gs:711] and the switch that governs it,
 * signupsOpen / masterSetSignups.
 *
 * ---------------------------------------------------------------------------
 * NO TOKEN, BY DESIGN
 * ---------------------------------------------------------------------------
 *
 * The person doing this has no session and no password yet, which is the
 * whole point. So everything that protects it is in here, and the original
 * lists what that is:
 *
 *   - the door has to be open, which is the master's switch;
 *   - the employee ID must not already have an account, so this can never
 *     take one over. Somebody the master wrote down ahead of time already
 *     HAS an account and comes in by signing in with the reset password;
 *   - a global hourly cap, so the endpoint cannot be used to write
 *     thousands of rows;
 *   - and every new account is a VIEWER. Admin is something the master
 *     grants afterwards, never something claimed on the way in.
 *
 * AND ONE THE ORIGINAL DID NOT HAVE, which this port gets for nothing:
 * THE EMPLOYEE ID MUST BE ON THE EAS ROSTER. account.employee_id is a
 * foreign key to team.employee_id [db/01-schema.sql], so an ID that is not
 * in the directory cannot have an account at all - the database refuses
 * it. In the spreadsheet version the ACCOUNTS tab and the TEAM tab were
 * two unrelated lists, and anybody who reached the page could sign up with
 * any number they liked.
 *
 * That is the difference that makes opening the door safe. It is checked
 * here, before the insert, so it reads as the fact it is rather than as a
 * constraint violation - the same treatment grantToEmployeeId gives it.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT DELIBERATELY SAYS OUT LOUD
 * ---------------------------------------------------------------------------
 *
 * That an employee ID already has a login. Auth.gs: "somebody signing up
 * with their OWN ID and being told nothing useful would simply try again,
 * and an ID already being taken is not a secret worth keeping from the
 * person it belongs to." It cannot be used to go through employee IDs
 * looking for accounts, because the door it is behind is shut for all but
 * a few days of this system's life - and now, additionally, because the
 * only IDs it will confirm are ones already printed in the EAS directory.
 */

const db = require('./db');
const { hashPassword } = require('./password');
const { signToken } = require('./auth');
const accounts = require('./accounts');
const settings = require('./settings');
/*
  The hourly bucket, which lives in messenger-write because that is where
  the first rate limit was needed. Not duplicated here: two Maps would be
  two allowances, and this one is meant to be global. No cycle -
  messenger-write requires nothing but crypto and db.
*/
const { bucketTake } = require('./messenger-write');

/* SIGNUPS_PER_HOUR in Auth.gs. */
const SIGNUPS_PER_HOUR = 25;
const SIGNUP_BUCKET = 'signups';

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;


/** The original's failure shape, so the page reads one thing. */
function no(message) {
  return { ok: false, token: '', role: '', username: '', message: message };
}


/**
 * Creates a login for somebody who has none.
 *
 * The checks run in the order the original runs them, which is not
 * arbitrary: the door first, then the shape of what was typed, then the
 * cost of looking anything up. Somebody typing into a closed door gets
 * told the door is closed, not that their password is too short.
 */
async function createAccount(employeeId, fullName, email, password) {
  if (!(await settings.signupsOpen())) {
    return no('New logins are closed. Ask the EAS team to add your ' +
              'employee ID, and you will be able to set a password.');
  }

  const id = String(employeeId === null || employeeId === undefined
                    ? '' : employeeId).trim();
  if (!/^[0-9]+$/.test(id)) {
    return no('An employee ID is digits only - the number on your ID card, ' +
              'with nothing else in it.');
  }
  if (id.length < accounts.EMP_ID_MIN || id.length > accounts.EMP_ID_MAX) {
    return no('That employee ID does not look right. It should be between ' +
              accounts.EMP_ID_MIN + ' and ' + accounts.EMP_ID_MAX + ' digits.');
  }

  const said = accounts.cleanName(fullName);
  if (!said) {
    return no('Put your name in - it is what your messages are signed with.');
  }

  const address = String(email === null || email === undefined
                         ? '' : email).trim();
  if (address && !EMAIL.test(address)) {
    return no('That does not look like an email address. Leave it empty if ' +
              'you would rather not give one.');
  }

  const pass = String(password === null || password === undefined
                      ? '' : password);
  if (pass.length < accounts.MIN_PASSWORD) {
    return no('Choose a password of at least ' + accounts.MIN_PASSWORD +
              ' characters. It can be anything you will remember.');
  }

  const taken = await db.query(
    'SELECT 1 FROM account WHERE employee_id = $1', [id]);
  if (taken.length) {
    return no('There is already a login for employee ID ' + id + '. Sign in ' +
              'with it, or ask the EAS team to reset the password if it is ' +
              'yours and you have forgotten it.');
  }

  /*
    ON THE ROSTER. Checked before the bucket is spent, because being told
    "you are not in the directory" is not an attempt worth counting against
    a cap meant to stop floods - and somebody in that position will go and
    ask to be added rather than try again.
  */
  const onRoster = await db.query(
    'SELECT full_name FROM team WHERE employee_id = $1', [id]);
  if (!onRoster.length) {
    return no('Employee ID ' + id + ' is not in the EAS directory, so there ' +
              'is no login to create. Ask the EAS team to add you to the ' +
              'team first.');
  }

  if (!bucketTake(SIGNUP_BUCKET, SIGNUPS_PER_HOUR)) {
    return no('Too many new logins have been created in the last hour. ' +
              'Please try again shortly.');
  }

  /*
    VIEWER, AND must_change FALSE. They chose this password a second ago;
    making them change it immediately would be asking them to choose twice
    and would send them into the reset card on their first sign-in.
  */
  await db.query(
    `INSERT INTO account (employee_id, password_hash, role, must_change,
                          full_name, email, note)
     VALUES ($1, $2, 'USER', false, $3, $4, 'created their own login')`,
    [id, hashPassword(pass), said, address]);

  await accounts.logAuth(id, 'SIGNUP', 'USER',
                         address ? 'with an email' : '');

  return {
    ok: true,
    token: signToken(id, 'USER'),
    role: 'USER',
    username: id,
    mustChange: false,
    user: { employee_id: id, full_name: said, role: 'USER',
            must_change: false },
    message: ''
  };
}


module.exports = { createAccount, SIGNUPS_PER_HOUR, SIGNUP_BUCKET };
