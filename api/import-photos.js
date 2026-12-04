/**
 * import-photos.js - the directory photographs, fetched once and kept.
 * ===========================================================================
 *
 *     cd api
 *     node import-photos.js
 *
 * No file to export first. It reads the Drive file ids already in the team
 * table - the Photo column of the TEAM tab, loaded by import-team.js - and
 * fetches each picture over plain HTTPS.
 *
 * ---------------------------------------------------------------------------
 * NO GOOGLE CREDENTIAL IS NEEDED, AND THAT IS NOT LUCK
 * ---------------------------------------------------------------------------
 *
 * Every one of those files is shared "anyone with the link", which is what
 * made the <img> tags work at all. So an ordinary GET fetches them, the same
 * way a browser on the floor does - no OAuth client, no token to rotate, and
 * no sixth dependency.
 *
 * It also means this must be run from a machine that can reach Google.
 * Yours can; the sandbox this was written in cannot, which is why
 * photos.js keeps the fetching in one small function the suite drives
 * against a local server instead.
 *
 * ---------------------------------------------------------------------------
 * RE-RUNNABLE, AND IT SAYS WHAT IT SKIPPED AND WHY
 * ---------------------------------------------------------------------------
 *
 * A person whose stored copy already came from the same Drive id is left
 * alone unless --all is given, so running it again after adding one person
 * fetches one picture rather than thirty-seven.
 *
 * Nothing it cannot fetch is stored. A failure leaves that person without a
 * row, and the directory falls back to the Drive addresses for them exactly
 * as it did before - so a half-finished run leaves a working page.
 *
 *     node import-photos.js          only what is missing or changed
 *     node import-photos.js --all    every one again
 */

require('dotenv').config();

const db = require('./db');
const photos = require('./photos');

const ALL = process.argv.indexOf('--all') !== -1;


function kb(n) { return Math.round(Number(n) / 1024) + ' KB'; }


async function main() {
  console.log('');
  console.log('  Reading the photo ids out of the team table');

  const people = await db.query(
    `SELECT employee_id, full_name, photo_file_id
       FROM team
      WHERE COALESCE(photo_file_id, '') <> ''
      ORDER BY full_name`);

  const everybody = (await db.query(
    'SELECT count(*)::int AS n FROM team'))[0].n;

  if (!people.length) {
    console.error('');
    console.error('  Nobody in the team table has a photo id.');
    console.error('');
    console.error('  The Photo column of the TEAM tab is where they come');
    console.error('  from. Run  node import-team.js  first.');
    console.error('');
    process.exit(1);
  }

  console.log('  ' + people.length + ' of ' + everybody +
              ' people have one.' + (ALL ? '  Fetching every one again.' : ''));
  console.log('');

  const had = await photos.storedIds();

  let fetched = 0, skipped = 0, held = 0;
  const failed = [];

  for (const person of people) {
    const id = String(person.photo_file_id || '').trim();
    const name = String(person.full_name || person.employee_id);

    if (!ALL && had[person.employee_id] === id) {
      skipped++;
      continue;
    }

    const got = await photos.fetchPhoto(id);
    if (!got.ok) {
      failed.push({ name: name, why: got.why });
      console.log('    --  ' + name.slice(0, 28).padEnd(30) + got.why);
      continue;
    }

    await photos.store(person.employee_id, id, got.mime, got.bytes);
    fetched++;
    held += got.bytes.length;
    console.log('    OK  ' + name.slice(0, 28).padEnd(30) +
                got.mime.replace('image/', '').padEnd(5) +
                kb(got.bytes.length));
  }

  // ---- what the directory will actually serve now ----------------------
  const now = (await db.query(
    'SELECT count(*)::int AS n, COALESCE(sum(size),0)::bigint AS b ' +
    'FROM team_photo'))[0];

  console.log('');
  console.log('  ' + fetched + ' fetched' +
              (skipped ? ', ' + skipped + ' already had the same picture' : '') +
              (fetched ? ' (' + kb(held) + ' this run)' : ''));
  console.log('  ' + now.n + ' of ' + people.length +
              ' photographs are now served from this system, ' +
              kb(now.b) + ' in all.');

  if (failed.length) {
    console.log('');
    console.log('  ' + failed.length + ' could not be fetched. Those people ' +
                'keep the Drive addresses,');
    console.log('  which is what the page did for everybody until now:');
    failed.forEach(function (f) {
      console.log('    ' + f.name.slice(0, 28).padEnd(30) + f.why);
    });
    console.log('');
    console.log('  A "web page, not an image" means Google refused that one.');
    console.log('  Check the file is still shared as "anyone with the link",');
    console.log('  then run this again - only the missing ones are fetched.');
  }

  if (now.n === people.length) {
    console.log('');
    console.log('  Every face on the EAS Team page now comes from this');
    console.log('  system. Reload the page to see them.');
  }

  console.log('');
  await db.pool.end();
}


main().catch(async function (err) {
  console.error('');
  console.error('  Failed: ' + err.message);
  console.error('');
  console.error('  Anything already fetched is stored - run it again and it');
  console.error('  will carry on from where it stopped.');
  console.error('');
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
