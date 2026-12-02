/**
 * password-equivalence-test.js - the old hash must verify, exactly.
 * ===========================================================================
 *
 *     cd api
 *     node password-equivalence-test.js
 *
 * Needs nothing switched on - no server, no database, no Google.
 *
 * ---------------------------------------------------------------------------
 * WHAT IS AT STAKE, AND IT IS NOT SUBTLE
 * ---------------------------------------------------------------------------
 *
 * Twenty-nine people have an account on the Apps Script side. Their
 * passwords are carried over as the salt and hash the sheet already holds,
 * and api/password.js reads them with a port of hashOf() from src/Auth.gs.
 *
 * IF THAT PORT IS WRONG BY ONE BYTE, ALL TWENTY-NINE ARE LOCKED OUT. Not
 * with an error anybody could diagnose - with "wrong employee ID or
 * password", which is what a wrong password looks like, on every account,
 * at once, on the morning of cutover. The only way back would be twenty-
 * nine resets and twenty-nine conversations.
 *
 * So the port is not trusted. It is made to prove itself against the
 * original, lifted at run time out of src/Auth.gs.
 *
 * ---------------------------------------------------------------------------
 * HOW APPS SCRIPT IS MODELLED, which is the one place this could cheat
 * ---------------------------------------------------------------------------
 *
 * hashOf calls two Utilities functions, and a stub that got either wrong
 * would make both sides agree on the wrong answer:
 *
 *   computeDigest(SHA_256, string)   the string's UTF-8 bytes, hashed, and
 *                                    returned as SIGNED bytes - Apps Script
 *                                    hands back a Java byte[], so anything
 *                                    over 127 arrives negative.
 *
 *   base64Encode(bytes)              those bytes, encoded.
 *
 * The stub below does exactly that, signed bytes included, and the
 * round-trip through negative numbers is itself checked - because a stub
 * that quietly kept them unsigned would still produce a consistent answer
 * and would still be a lie.
 *
 * NO REAL PASSWORD IS IN THIS FILE. Every one of them is invented here.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const port = require('./password');

const AUTH_GS = path.join(__dirname, '..', 'src', 'Auth.gs');

let pass = 0;
let fail = 0;
const failures = [];

function ok(what, condition, detail) {
  if (condition) { pass++; return true; }
  fail++;
  failures.push(what + (detail === undefined ? '' : '   [' + detail + ']'));
  return false;
}


/** hashOf and HASH_ROUNDS, lifted out of src/Auth.gs. */
function liftOriginal() {
  const source = fs.readFileSync(AUTH_GS, 'utf8');

  const rounds = /\nconst HASH_ROUNDS = (\d+);/.exec(source);
  if (!rounds) {
    console.error('\n  Could not find HASH_ROUNDS in src/Auth.gs\n');
    process.exit(1);
  }

  const found = /\nfunction hashOf\s*\([^)]*\)\s*\{[\s\S]*?\n\}/.exec(source);
  if (!found) {
    console.error('\n  Could not find hashOf in src/Auth.gs\n');
    process.exit(1);
  }

  /*
    APPS SCRIPT'S TWO UTILITIES, modelled rather than mocked away.

    computeDigest returns a Java byte[], which arrives in JavaScript as
    numbers in the range -128..127. base64Encode takes that array back.
    Both halves of that are reproduced, so the lifted function runs over
    the same values it runs over on Google's side.
  */
  const Utilities = {
    DigestAlgorithm: { SHA_256: 'SHA_256' },
    computeDigest: function (alg, text) {
      if (alg !== 'SHA_256') throw new Error('unexpected algorithm ' + alg);
      const raw = crypto.createHash('sha256').update(String(text), 'utf8')
                        .digest();
      const out = [];
      for (let i = 0; i < raw.length; i++) {
        out.push(raw[i] > 127 ? raw[i] - 256 : raw[i]);
      }
      return out;
    },
    base64Encode: function (bytes) {
      const buf = Buffer.alloc(bytes.length);
      for (let i = 0; i < bytes.length; i++) {
        buf[i] = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
      }
      return buf.toString('base64');
    }
  };

  const sandbox = { module: { exports: {} }, String: String, Number: Number,
                    Utilities: Utilities, Error: Error, Buffer: Buffer };
  vm.createContext(sandbox);
  vm.runInContext('const HASH_ROUNDS = ' + rounds[1] + ';\n' +
                  found[0] + '\nmodule.exports = { hashOf: hashOf, ' +
                  'HASH_ROUNDS: HASH_ROUNDS };', sandbox);

  return { lifted: sandbox.module.exports, Utilities: Utilities };
}


/*
  THE STUB IS CHECKED BEFORE IT IS TRUSTED.

  If computeDigest quietly returned unsigned bytes, both sides would agree
  with each other and disagree with Google - the worst possible outcome of
  a test like this, because it would read as a pass. So the signed-byte
  round trip is verified against a value whose SHA-256 is known to contain
  bytes above 127.
*/
function checkTheStub(Utilities) {
  const bytes = Utilities.computeDigest('SHA_256', 'eas');
  ok('the stub returns 32 bytes', bytes.length === 32, String(bytes.length));
  ok('AND THEY ARE SIGNED, as a Java byte[] arrives in Apps Script',
     bytes.some(function (b) { return b < 0; }),
     'none below zero: ' + JSON.stringify(bytes.slice(0, 8)));
  ok('and they encode back to what Node would encode directly',
     Utilities.base64Encode(bytes) ===
       crypto.createHash('sha256').update('eas', 'utf8').digest('base64'),
     Utilities.base64Encode(bytes));
}


/** Salts and passwords worth trying, built rather than listed. */
function cases() {
  const salts = [
    'abc123',
    'A'.repeat(32),
    '',                       // an account created before salts, if any
    'has a space',
    'has$a$dollar',           // the reason the stored form splits twice only
    'YWJjZGVmZ2hpamtsbW5vcA==',
    '0123456789abcdef0123456789abcdef',
    's\u00e4lt'               // a salt is hashed as a string too
  ];
  const passwords = [
    'password123',
    'Tr0ub4dor&3',
    'a',
    'x'.repeat(200),
    'with a space in it',
    'dollar$and$more',
    'tab\tand\nnewline',
    '12345678901234567890',
    'Pa$$w0rd!',
    '',                       // not allowed by the form; must still not throw

    /*
      AND FOUR THAT ARE NOT ASCII, which is not decoration.

      Apps Script's computeDigest reads a string as UTF-8. Node will read
      it as latin1 if asked, and for ASCII the two produce byte-for-byte
      the same thing - so a port that said latin1 would agree with Auth.gs
      on every password above and disagree on anybody whose password has
      an accent, a Bengali letter or an emoji in it. One person, locked
      out, with every test green.

      That is exactly what happened: the mutation swapping utf8 for latin1
      was the one this file did not catch, because there was nothing here
      it could change. There is now.

      Written as escapes because this project is pure ASCII on disk, and
      tests/wiring-test.js enforces it.
    */
    'caf\u00e9',                              // Latin-1 range
    'passw\u00f6rd123',                       // two bytes in UTF-8
    '\u0986\u09ae\u09be\u09b0\u09aa\u09be\u09b8',  // Bengali
    'emoji\ud83d\udd12here'                   // outside the basic plane
  ];

  const out = [];
  salts.forEach(function (s) {
    passwords.forEach(function (p) { out.push({ salt: s, plain: p }); });
  });
  return out;
}


function main() {
  console.log('');
  console.log('  THE SHEET\'S PASSWORDS, AGAINST Auth.gs');
  console.log('  ' + '='.repeat(68));
  console.log('');

  const { lifted, Utilities } = liftOriginal();

  checkTheStub(Utilities);

  ok('HASH_ROUNDS matches what api/password.js uses',
     lifted.HASH_ROUNDS === port.SHEET_ROUNDS,
     'Auth.gs ' + lifted.HASH_ROUNDS + ' vs port ' + port.SHEET_ROUNDS);

  // ---- the hash itself ----
  const all = cases();
  let same = 0;
  const wrong = [];
  all.forEach(function (c) {
    const theirs = lifted.hashOf(c.plain, c.salt);
    const ours = port.sheetHash(c.plain, c.salt, port.SHEET_ROUNDS);
    if (theirs === ours) same++;
    else if (wrong.length < 3) {
      wrong.push('salt ' + JSON.stringify(c.salt) +
                 ' password ' + JSON.stringify(c.plain) +
                 '\n        Auth.gs ' + theirs + '\n        port    ' + ours);
    }
  });
  ok(all.length + ' salt and password combinations hash identically',
     same === all.length,
     same + ' of ' + all.length +
     (wrong.length ? '\n      ' + wrong.join('\n      ') : ''));

  /*
    ---- and the whole way round, as a sign-in would do it ----

    The hash matching is the half that could be wrong silently. This is
    the half that matters to a person: the stored form that
    import-accounts.js writes has to be the stored form verifyPassword
    reads, and the right password has to come back true while a wrong one
    comes back false.
  */
  let good = 0;
  let refused = 0;
  all.forEach(function (c) {
    const stored = port.sheetStored(c.salt, lifted.hashOf(c.plain, c.salt));

    if (port.verifyPassword(c.plain, stored)) good++;

    // The same password with one character added must not pass.
    if (!port.verifyPassword(c.plain + 'x', stored)) refused++;
  });
  ok('every one of them verifies through the stored form',
     good === all.length, good + ' of ' + all.length);
  ok('AND A WRONG PASSWORD IS REFUSED in every one of them',
     refused === all.length, refused + ' of ' + all.length);

  // ---- a salt with a dollar in it, which is why the split is careful ----
  (function () {
    const salt = 'has$a$dollar';
    const plain = 'password123';
    const stored = port.sheetStored(salt, lifted.hashOf(plain, salt));
    ok('A SALT CONTAINING A DOLLAR STILL VERIFIES - the hash is what ' +
       'follows the LAST separator, because base64 has no dollar in it',
       port.verifyPassword(plain, stored) === true, stored.slice(0, 40));
    ok('and reading it forwards would indeed have truncated the salt',
       stored.split('$').length > 3 &&
       stored.slice(0, stored.indexOf('$', stored.indexOf('$') + 1)) !==
         'sheet600$' + salt,
       String(stored.split('$').length));
  }());

  // ---- it must not be mistaken for the current scheme ----
  (function () {
    const stored = port.sheetStored('abc', lifted.hashOf('password123', 'abc'));
    /*
      THE WHOLE PLAN DEPENDS ON THIS. A carried-over account is upgraded to
      scrypt the first time its owner signs in, and that happens only
      because needsRehash says so. If it ever answered false, six hundred
      rounds of SHA-256 would stay in the table for ever.
    */
    ok('A CARRIED-OVER HASH IS MARKED FOR REHASHING, which is how it stops ' +
       'being six hundred rounds of SHA-256',
       port.needsRehash(stored) === true, stored.slice(0, 24));
    ok('and a current scrypt hash is not',
       port.needsRehash(port.hashPassword('password123')) === false);
    ok('and the two forms are told apart by their tag',
       stored.slice(0, 9) === 'sheet600$' &&
       port.hashPassword('x').slice(0, 7) === 'scrypt$',
       stored.slice(0, 9));
  }());

  // ---- nothing may throw, whatever is in the row ----
  ['', 'sheet600', 'sheet600$', 'sheet600$salt', 'sheet600$salt$',
   'scrypt$notanumber$8$1$a$b', 'rubbish', '$$$$$$'].forEach(function (bad) {
    let threw = false;
    let answer = null;
    try { answer = port.verifyPassword('password123', bad); }
    catch (e) { threw = true; }
    ok('a damaged row (' + JSON.stringify(bad.slice(0, 20)) +
       ') is refused rather than thrown over',
       !threw && answer === false, threw ? 'threw' : String(answer));
  });

  ok('and so is a null, an undefined and a number',
     port.verifyPassword('x', null) === false &&
     port.verifyPassword('x', undefined) === false &&
     port.verifyPassword(null, 'sheet600$a$b') === false);

  // ---- the count ----
  console.log('  ' + '-'.repeat(68));
  console.log('  ' + pass + ' passed, ' + fail + ' failed.');
  console.log('');
  if (fail) {
    failures.forEach(function (f) { console.log('    FAILED  ' + f); });
    console.log('');
    process.exit(1);
  }
  console.log('  ' + all.length + ' combinations, identical to Auth.gs.');
  console.log('  Everybody carried over keeps the password they already have,');
  console.log('  and gets a scrypt hash the first time they sign in.');
  console.log('');
}


main();
