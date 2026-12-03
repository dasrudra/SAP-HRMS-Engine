/**
 * settings.js - the switches that used to be script properties.
 * ===========================================================================
 *
 * Ported from the PropertiesService calls in src/Auth.gs: signupsOpen,
 * signupsAreOpen and masterSetSignups.
 *
 * db/22-settings.sql holds the table and the reasoning. The short version:
 * Apps Script had a key/value store belonging to the script, this port did
 * not, and api/accounts.js has been saying so in comments for weeks.
 *
 * ---------------------------------------------------------------------------
 * READ OFTEN, WRITTEN ALMOST NEVER
 * ---------------------------------------------------------------------------
 *
 * The sign-in page asks whether sign-ups are open every time it is drawn,
 * for everybody, signed in or not. That is one tiny indexed read on a
 * one-row table, which is cheaper than the cache that would avoid it and
 * cannot go stale - and a page that offers "create your login" for an hour
 * after the master closed the door is the exact failure a cache would
 * introduce. The original cached nothing here either.
 */

const db = require('./db');

/* SIGNUPS_KEY in Auth.gs, minus the EAS_ prefix a shared store needed. */
const SIGNUPS = 'signups';

const OPEN = 'OPEN';
const CLOSED = 'CLOSED';


/**
 * One switch, or null when nobody has ever set it.
 *
 * NULL AND NOT A DEFAULT. Every caller has its own idea of what an absent
 * setting means, and a helper that quietly substituted one would make that
 * decision for all of them. signupsOpen() below says what absent means for
 * sign-ups, where the answer can be written down next to the reason.
 */
async function setting(key) {
  const rows = await db.query(
    'SELECT value FROM app_setting WHERE key = $1', [key]);
  return rows.length ? String(rows[0].value) : null;
}


/** Writes one, recording who did it. Returns what is now stored. */
async function putSetting(key, value, by) {
  const rows = await db.query(
    `INSERT INTO app_setting (key, value, changed_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value,
           changed_at = now(),
           changed_by = EXCLUDED.changed_by
     RETURNING value`,
    [key, String(value), String(by || '')]);
  return String(rows[0].value);
}


/**
 * Whether anybody may still create a login for themselves.  [Auth.gs:677]
 *
 * OPEN UNLESS IT SAYS CLOSED, which is the original's rule kept exactly:
 * "a control that defaults to closed would stop a rollout dead on the day
 * it ships". That default governs the absent case only, and db/22-settings
 * writes the row explicitly so the absent case does not arise on a system
 * that is already rolled out - see the long note there.
 *
 * A DATABASE THAT CANNOT BE READ ANSWERS CLOSED, which is the one place
 * this departs from the original. Auth.gs returns true when the properties
 * store throws, because "no properties to read is not a reason to lock the
 * team out" - and for a script property, which either exists or does not,
 * that is sound. Here a throw means the database is unreachable, and in
 * that state nothing can be read to check whether an employee ID is already
 * taken or on the roster either. Answering "open" would offer a door that
 * cannot work and is not checked. Answering "closed" shows the sign-in
 * form, which is what somebody wants anyway.
 */
async function signupsOpen() {
  try {
    return (await setting(SIGNUPS)) !== CLOSED;
  } catch (err) {
    console.error('  app_setting unreadable, treating sign-ups as closed: ' +
                  err.message);
    return false;
  }
}


/**
 * Opens or closes the door.  [masterSetSignups, Auth.gs:694]
 *
 * MASTER ONLY, enforced at the endpoint. Closing does not touch resets and
 * does not touch an employee ID the master has already written down - both
 * of those are accounts that exist, and this governs only whether a new one
 * may be made from nothing.
 */
async function setSignups(open, by) {
  const want = open ? OPEN : CLOSED;
  await putSetting(SIGNUPS, want, by);
  return want === OPEN;
}


module.exports = {
  SIGNUPS, OPEN, CLOSED,
  setting, putSetting, signupsOpen, setSignups
};
