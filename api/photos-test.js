/**
 * photos-test.js - fetching a face, refusing what is not one, serving it.
 * ===========================================================================
 *
 * NEEDS A RUNNING SERVER AND DATABASE.
 *
 *     terminal 3:   npm start
 *     terminal 2:   node photos-test.js
 *
 * ---------------------------------------------------------------------------
 * IT STANDS UP ITS OWN GOOGLE
 * ---------------------------------------------------------------------------
 *
 * The thing worth testing here is not that an HTTPS GET works. It is what
 * happens when the answer is NOT a picture - which is the whole reason
 * these photographs moved out of Drive. Google answers a refused image
 * request with 200 and an HTML page, so a naive importer stores
 * thirty-seven web pages with image/png written on them and reports
 * success.
 *
 * That cannot be arranged against the real Google, and the sandbox this
 * was written in cannot reach it at all. So the suite runs a small HTTP
 * server of its own and hands photos.fetchPhoto its addresses: a real PNG,
 * an HTML refusal with an image content type, a redirect, a 404, something
 * far too big, something far too small, and a timeout.
 *
 * WHAT THAT LEAVES UNTESTED, stated rather than discovered later: the
 * literal hostnames in urlsFor(). Those are checked as strings, which is
 * all that can be done from here - and they are the part that changes
 * least.
 */

require('dotenv').config();

const http = require('http');
const db = require('./db');
const photos = require('./photos');

const PORT = Number(process.env.PORT || 3000);
const BASE = process.env.TEST_BASE_URL || ('http://localhost:' + PORT);

const RUN = String(Math.floor(Math.random() * 90) + 10);
const WHO = '2099' + RUN + '01';
const NAME = 'Photo Test ' + RUN;

/* A real PNG, one pixel. Too small to pass MIN_BYTES on its own. */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmM' +
  'IQAAAABJRU5ErkJggg==', 'base64');

/*
  A PNG big enough to be taken seriously: the real header, then padding.
  A face is tens of kilobytes; MIN_BYTES is 256.
*/
const PNG = Buffer.concat([PIXEL, Buffer.alloc(4096, 0x20)]);
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]),
                            Buffer.alloc(4096, 0x20)]);
/* What Google actually sends when it refuses: 200, and a web page. */
const REFUSAL = Buffer.from(
  '<!DOCTYPE html><html><head><title>Sign in</title></head>' +
  '<body>You need permission</body></html>' + ' '.repeat(400));

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '   ' + detail : '')); }
}


function standUpGoogle() {
  return new Promise(function (resolve) {
    const server = http.createServer(function (req, res) {
      const path = req.url.split('?')[0];

      if (path === '/png') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(PNG);
      }
      if (path === '/jpeg') {
        res.writeHead(200, { 'Content-Type': 'image/jpeg' });
        return res.end(JPEG);
      }
      /* The one that matters: 200, image header, HTML body. */
      if (path === '/refusal') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(REFUSAL);
      }
      if (path === '/tiny') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(PIXEL);
      }
      if (path === '/huge') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        // Header first so it looks like a picture, then far too much of it.
        res.write(PIXEL);
        return res.end(Buffer.alloc(photos.MAX_BYTES + 4096, 0x20));
      }
      if (path === '/moved') {
        res.writeHead(302, { Location: '/png' });
        return res.end();
      }
      if (path === '/loop') {
        res.writeHead(302, { Location: '/loop' });
        return res.end();
      }
      if (path === '/gone') {
        res.writeHead(404);
        return res.end('no');
      }
      if (path === '/slow') {
        // Never answers. The timeout is what has to end this.
        return;
      }
      res.writeHead(500);
      res.end();
    });
    server.listen(0, '127.0.0.1', function () {
      resolve({ server: server,
                at: 'http://127.0.0.1:' + server.address().port });
    });
  });
}


async function main() {
  const fake = await standUpGoogle();
  const url = function (p) { return fake.at + p; };

  async function sweep() {
    await db.query('DELETE FROM team_photo WHERE employee_id = $1', [WHO]);
    await db.query('DELETE FROM team WHERE full_name LIKE $1',
                   ['Photo Test %']);
  }

  try {
    await sweep();
    await db.query(
      `INSERT INTO team (employee_id, full_name, photo_file_id)
       VALUES ($1, $2, 'FAKEdriveIDfortestingONLY00000001')`, [WHO, NAME]);

    // =====================================================================
    console.log('');
    console.log('  What counts as a picture');
    // =====================================================================
    check('a PNG is recognised by its first bytes',
          photos.looksLikeImage(PNG) === 'image/png');
    check('and a JPEG by its own',
          photos.looksLikeImage(JPEG) === 'image/jpeg');
    check('A WEB PAGE IS NOT A PICTURE, whatever the header says',
          photos.looksLikeImage(REFUSAL) === '',
          'this is what Google sends when it refuses, with Content-Type: ' +
          'image/png on it');
    check('and neither is nothing at all',
          photos.looksLikeImage(Buffer.alloc(0)) === '' &&
          photos.looksLikeImage(null) === '');

    // =====================================================================
    console.log('');
    console.log('  Fetching one');
    // =====================================================================
    let got = await photos.fetchPhoto('x', [url('/png')]);
    check('a real picture is fetched and its type read off the bytes',
          got.ok === true && got.mime === 'image/png' &&
          got.bytes.length === PNG.length,
          JSON.stringify({ ok: got.ok, mime: got.mime }));

    got = await photos.fetchPhoto('x', [url('/refusal')]);
    check('A REFUSAL IS REFUSED, not stored as a face',
          got.ok === false, JSON.stringify(got.why));
    check('and it says which one it was, because the fix is in Drive',
          /web page/i.test(String(got.why)) && /refused/i.test(String(got.why)),
          got.why);

    got = await photos.fetchPhoto('x', [url('/tiny')]);
    check('something too small to be a face is refused',
          got.ok === false && /bytes/.test(String(got.why)), got.why);

    got = await photos.fetchPhoto('x', [url('/huge')]);
    check('AND SOMETHING TOO BIG IS CUT OFF RATHER THAN READ IN FULL',
          got.ok === false && /KB/.test(String(got.why)),
          'a wrong id pointing at a video would otherwise be pulled into ' +
          'memory thirty-seven times');

    got = await photos.fetchPhoto('x', [url('/gone')]);
    check('a 404 is reported as what it was',
          got.ok === false && /404/.test(String(got.why)), got.why);

    got = await photos.fetchPhoto('x', [url('/moved')]);
    check('a redirect is followed, because Google sends one',
          got.ok === true && got.mime === 'image/png', JSON.stringify(got.why));

    got = await photos.fetchPhoto('x', [url('/loop')]);
    check('and a redirect that never lands gives up',
          got.ok === false && /redirect/i.test(String(got.why)), got.why);

    // =====================================================================
    console.log('');
    console.log('  Two addresses, in order');
    // =====================================================================
    const addresses = photos.urlsFor('ABC123');
    check('the thumbnail is asked for FIRST - it is the one Drive resizes, ' +
          'which is the work this server is not doing',
          /drive\.google\.com\/thumbnail/.test(addresses[0]) &&
          /sz=w600/.test(addresses[0]), addresses[0]);
    check('and lh3 second, as the sharper and less reliable one',
          /lh3\.googleusercontent\.com/.test(addresses[1]), addresses[1]);
    check('a missing id asks for nothing at all',
          photos.urlsFor('').length === 0);

    got = await photos.fetchPhoto('x', [url('/refusal'), url('/jpeg')]);
    check('THE SECOND IS TRIED WHEN THE FIRST REFUSES',
          got.ok === true && got.mime === 'image/jpeg',
          JSON.stringify(got.why));

    got = await photos.fetchPhoto('x', [url('/refusal'), url('/gone')]);
    check('and when both fail it says what each one said',
          got.ok === false && /web page/.test(String(got.why)) &&
          /404/.test(String(got.why)), got.why);

    // =====================================================================
    console.log('');
    console.log('  Stored, and served');
    // =====================================================================
    const good = await photos.fetchPhoto('x', [url('/png')]);
    await photos.store(WHO, 'FAKEdriveIDfortestingONLY00000001', good.mime, good.bytes);

    const back = await photos.photoOf(WHO);
    check('it comes back out byte for byte',
          back && Buffer.compare(back.bytes, PNG) === 0,
          'a face that comes back corrupt was not stored');
    check('with the type it was stored under', back.mime === 'image/png');

    const ids = await photos.storedIds();
    check('and the directory can see which Drive id it came from',
          ids[WHO] === 'FAKEdriveIDfortestingONLY00000001', JSON.stringify(ids[WHO]));

    const served = await new Promise(function (resolve) {
      http.get(BASE + '/api/team/photo/' + WHO, function (res) {
        const chunks = [];
        res.on('data', function (c) { chunks.push(c); });
        res.on('end', function () {
          resolve({ code: res.statusCode, type: res.headers['content-type'],
                    cache: res.headers['cache-control'],
                    body: Buffer.concat(chunks) });
        });
      }).on('error', function () { resolve({ code: 0 }); });
    });
    check('THE ENDPOINT SERVES IT AS AN IMAGE, which is what an <img> needs',
          served.code === 200 && /^image\/png/.test(String(served.type)),
          served.code + ' ' + served.type);
    check('byte for byte again, through HTTP',
          Buffer.compare(served.body, PNG) === 0);
    check('AND TOLD TO CACHE IT, or the directory refetches thirty-seven ' +
          'faces on every visit and we have rebuilt the problem',
          /max-age=\d{4,}/.test(String(served.cache)), String(served.cache));
    check('and it is private, because these are colleagues',
          /private/.test(String(served.cache)), String(served.cache));

    const missing = await new Promise(function (resolve) {
      http.get(BASE + '/api/team/photo/20990000', function (res) {
        res.resume();
        resolve(res.statusCode);
      }).on('error', function () { resolve(0); });
    });
    check('somebody with no stored photograph is a plain 404',
          missing === 404, String(missing));

    // =====================================================================
    console.log('');
    console.log('  What the directory does with it');
    // =====================================================================
    const team = require('./team-directory');
    const row = { employee_id: WHO, full_name: NAME,
                  photo_file_id: 'FAKEdriveIDfortestingONLY00000001' };

    const withNone = team.person(row, null);
    check('with nothing stored, the face is still the Drive address - so a ' +
          'system that has not run the import is unchanged',
          /lh3\.googleusercontent\.com/.test(withNone.photo), withNone.photo);

    const withOurs = team.person(row, { [WHO]: 'FAKEdriveIDfortestingONLY00000001' });
    check('WITH A MATCHING COPY, IT COMES FROM HERE',
          withOurs.photo === '/api/team/photo/' + WHO, withOurs.photo);
    check('and Drive stays as the second try, not deleted',
          /lh3\.googleusercontent\.com/.test(withOurs.photoAlt),
          withOurs.photoAlt);

    const changed = team.person(row, { [WHO]: 'FAKEdriveIDfortestingONLY00000002' });
    check('A STORED COPY OF A DIFFERENT PICTURE IS NOT USED - somebody who ' +
          'changes their photograph would otherwise keep the old face',
          /lh3\.googleusercontent\.com/.test(changed.photo), changed.photo);
  } finally {
    fake.server.close();
    await sweep();
  }

  check('nobody this file invented is left behind',
        (await db.query(
          'SELECT count(*)::int AS n FROM team WHERE full_name LIKE $1',
          ['Photo Test %']))[0].n === 0);

  console.log('');
  console.log('  ' + pass + ' passed, ' + fail + ' failed');
  console.log('');
  await db.pool.end();
  process.exit(fail ? 1 : 0);
}


main().catch(async function (err) {
  console.error('');
  console.error('  Died: ' + (err && err.stack || err));
  console.error('');
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
