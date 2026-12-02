/**
 * password.js - turning a password into something safe to store.
 * ===========================================================================
 *
 * THE ONE RULE: A PASSWORD IS NEVER STORED. NOT ENCRYPTED - NEVER STORED.
 *
 * Encryption can be undone by whoever holds the key, and on the day somebody
 * copies your database they usually have the code too. What is stored here
 * is a HASH: a one-way result that can be checked against a password but
 * cannot be turned back into one.
 *
 * When somebody signs in, their typed password is hashed again with the same
 * salt and the two results are compared. At no point does the server know,
 * or need to know, what the password actually is.
 *
 * WHY scrypt
 *
 * An ordinary hash like SHA-256 is the wrong tool: it is designed to be
 * FAST, and a graphics card will try billions of SHA-256 guesses a second.
 * scrypt is deliberately slow AND deliberately memory-hungry, which is what
 * defeats that hardware - a GPU has thousands of cores but not thousands of
 * spare 64MB blocks to give each of them.
 *
 * It is built into Node. No package to install, nothing to compile - which
 * on a managed Windows laptop matters more than it sounds.
 *
 * WHY THE COST IS WHAT IT IS
 *
 * Measured on a real machine while writing this:
 *
 *      N=2^14    59 ms    16 MB
 *      N=2^15   114 ms    32 MB
 *      N=2^16   204 ms    64 MB      <-- chosen
 *      N=2^17   418 ms   128 MB      <-- OWASP's stated minimum
 *
 * OWASP recommends 2^17. This file defaults to 2^16, and that is a
 * deliberate, stated trade-off rather than an oversight:
 *
 *   every login holds N*r*128 bytes for its duration. At 2^17 that is 128MB
 *   EACH. Thirty-six people arriving at 9am and signing in within the same
 *   few seconds would need gigabytes, and the small host this will run on
 *   has hundreds of megabytes. A server that runs out of memory and refuses
 *   everybody is not more secure than one notch lower on the cost parameter.
 *
 * 2^16 is still far beyond bcrypt's common settings. Raise it with
 * SCRYPT_N in .env once the real host's memory is known - old hashes keep
 * working, because each one records the cost it was made with.
 */

const crypto = require('crypto');

const KEY_BYTES  = 32;
const SALT_BYTES = 16;

const N = Number(process.env.SCRYPT_N || 65536);   // 2^16
const R = 8;
const P = 1;

/*
  maxmem MUST be set explicitly and this is a trap worth knowing about.
  Node's default limit is 32MB, and N=2^16 needs 64MB - so without this
  line every hash fails with "Invalid scrypt params", which reads like a
  bug in the parameters rather than a ceiling on memory.

  The formula is 128 * N * r. Doubled, so raising SCRYPT_N one notch does
  not immediately hit the ceiling again.
*/
function maxmemFor(n) {
  return 128 * n * R * 2;
}


/**
 * Hashes a password for storage.
 *
 * The result is self-describing:
 *
 *     scrypt$65536$8$1$<salt base64>$<hash base64>
 *
 * The cost parameters travel WITH the hash. That is what lets the cost be
 * raised later without locking anybody out: a password stored at 2^16 is
 * still checked at 2^16, while new ones use the new setting. A bare hash
 * with the parameters only in the code is a decision that can never be
 * revisited.
 */
function hashPassword(plain) {
  if (typeof plain !== 'string' || plain.length === 0) {
    throw new Error('hashPassword needs a non-empty string');
  }
  const salt = crypto.randomBytes(SALT_BYTES);
  const key = crypto.scryptSync(plain, salt, KEY_BYTES,
                                { N: N, r: R, p: P, maxmem: maxmemFor(N) });
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')]
         .join('$');
}


/**
 * Checks a typed password against a stored hash. Never throws.
 *
 * RETURNS FALSE FOR ANYTHING IT DOES NOT UNDERSTAND - a malformed row, an
 * unknown algorithm, a truncated hash. A verifier that throws on bad input
 * turns a damaged database row into a 500, and a 500 on the login endpoint
 * tells an attacker which accounts have interesting data in them.
 */
function verifyPassword(plain, stored) {
  try {
    if (typeof plain !== 'string' || typeof stored !== 'string') return false;

    // The Apps Script scheme, for accounts carried over from the sheet.
    if (stored.slice(0, SHEET_TAG.length + 1) === SHEET_TAG + '$') {
      return verifySheetPassword(plain, stored);
    }

    const bits = stored.split('$');
    if (bits.length !== 6) return false;
    if (bits[0] !== 'scrypt') return false;

    const n = Number(bits[1]);
    const r = Number(bits[2]);
    const p = Number(bits[3]);
    // A hostile or corrupt row must not be able to ask for 64GB of memory
    // and take the server down with it.
    if (!(n > 1 && n <= 1048576) || !(r > 0 && r <= 32) || !(p > 0 && p <= 16)) {
      return false;
    }

    const salt = Buffer.from(bits[4], 'base64');
    const want = Buffer.from(bits[5], 'base64');
    if (salt.length === 0 || want.length === 0) return false;

    const got = crypto.scryptSync(plain, salt, want.length,
                                  { N: n, r: r, p: p, maxmem: maxmemFor(n) });

    /*
      timingSafeEqual, NOT ===.

      Comparing two buffers with === or a loop stops at the first byte that
      differs, so a wrong guess beginning with the right byte takes very
      slightly longer to reject. Measured over many attempts that difference
      leaks the hash one byte at a time. timingSafeEqual always reads every
      byte, so every wrong answer costs exactly the same.

      It throws if the lengths differ, hence the check first.
    */
    if (got.length !== want.length) return false;
    return crypto.timingSafeEqual(got, want);

  } catch (e) {
    return false;
  }
}


/*
  ===========================================================================
  THE OLD SCHEME, SO THAT NOBODY HAS TO BE TOLD A NEW PASSWORD
  ===========================================================================

  Twenty-nine people have an account on the Apps Script side, and their
  passwords are the only thing in that spreadsheet that cannot simply be
  copied across: Auth.gs stores a per-account salt and a hash made by a
  different algorithm, and a hash cannot be converted into another hash.

  THE CHOICE WAS BETWEEN TWO THINGS.

  Reset all twenty-nine and tell each person their new password - by email,
  or in person, twenty-nine times, and every one of those messages is a
  password travelling in plain text through something.

  Or teach this file to read the old hash. Then everybody signs in with the
  password they already have, and needsRehash() below - which already
  returns true for anything that is not current-strength scrypt - quietly
  replaces it with a scrypt hash on that first successful sign-in. The
  server already does that: see the note on the rehash in /api/login,
  "the only moment the plain password exists on the server".

  The second is better on every count that matters, and the cost of it is
  this one function and a format tag.

  WHAT THE OLD ONE DOES, from hashOf() in src/Auth.gs:

      digest = salt + NUL + password
      600 times:  digest = base64(SHA-256(digest))

  Six hundred rounds of SHA-256 is far weaker than scrypt - it is fast and
  it is not memory-hard, which is the whole argument for scrypt at the top
  of this file. That is exactly why every account that arrives this way is
  marked for rehashing and is upgraded the first time its owner signs in.
  A sheet hash that is still in the table a month after cutover belongs to
  somebody who has not signed in since, and the Accounts screen shows who.

  THE STORED FORM is the two halves the sheet kept, with a tag in front so
  that verifyPassword can tell at a glance which scheme a row uses:

      sheet600$<salt>$<hash base64>

  The salt is whatever the sheet held. It is not base64-decoded, because
  Auth.gs concatenates it as a STRING before hashing - decoding it here
  would change the bytes being hashed and every password would fail.

  AND IT IS READ FROM THE LAST SEPARATOR BACKWARDS, not the first two
  forwards. The hash is base64 and base64 has no dollar in it; the salt
  came out of a spreadsheet cell and could have anything in it. So the
  hash is what follows the LAST dollar and the salt is everything between
  the first and the last.

  The first version of this read forwards and truncated any salt with a
  dollar in it - ten of the seventy combinations in
  password-equivalence-test.js, every one of them failing as a wrong
  password, for one person, for ever, with nothing to say why.
*/
const SHEET_TAG = 'sheet600';
const SHEET_ROUNDS = 600;


/** hashOf() from src/Auth.gs, exactly.                   [Auth.gs:1962] */
function sheetHash(plain, salt, rounds) {
  let digest = String(salt) + '\u0000' + String(plain);
  const n = Number(rounds) || SHEET_ROUNDS;
  for (let i = 0; i < n; i++) {
    digest = crypto.createHash('sha256').update(digest, 'utf8')
                   .digest('base64');
  }
  return digest;
}


/** How import-accounts.js writes a carried-over account's hash. */
function sheetStored(salt, hash) {
  return [SHEET_TAG, String(salt), String(hash)].join('$');
}


/**
 * One of those, verified.
 *
 * THE HASH IS WHAT FOLLOWS THE LAST SEPARATOR. A base64 hash cannot
 * contain a dollar; a salt out of a spreadsheet cell can contain anything.
 * So the salt is everything between the first dollar and the last, and
 * reading it the other way round truncates any salt that has one in it.
 */
function verifySheetPassword(plain, stored) {
  try {
    const first = stored.indexOf('$');
    const last = stored.lastIndexOf('$');
    if (first === -1 || last <= first) return false;

    const salt = stored.slice(first + 1, last);
    const want = stored.slice(last + 1);
    if (!want) return false;

    const got = sheetHash(plain, salt, SHEET_ROUNDS);

    // Same reasoning as the scrypt branch: every wrong answer must cost
    // the same. Buffer.from of two base64 strings of equal length.
    const a = Buffer.from(got, 'utf8');
    const b = Buffer.from(want, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch (e) {
    return false;
  }
}


/**
 * Whether a stored hash was made with weaker settings than today's.
 *
 * Call it after a SUCCESSFUL login - that is the only moment the plain
 * password is in hand - and re-hash if it says yes. That way the whole
 * estate drifts up to the current cost as people sign in, with nobody
 * locked out and nobody asked to change anything.
 */
function needsRehash(stored) {
  try {
    const bits = String(stored).split('$');
    if (bits.length !== 6 || bits[0] !== 'scrypt') return true;
    return Number(bits[1]) < N || Number(bits[2]) !== R || Number(bits[3]) !== P;
  } catch (e) {
    return true;
  }
}


module.exports = { hashPassword, verifyPassword, needsRehash,
                   sheetHash, sheetStored, SHEET_TAG, SHEET_ROUNDS,
                   PARAMS: { N, R, P } };
