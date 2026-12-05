/**
 * vendor.js - the two browser libraries, downloaded once and served by us.
 * ===========================================================================
 *
 *     cd api
 *     node vendor.js
 *
 * Two files land in api/public/vendor/ and the KPI screens and the uploads
 * screen stop needing the internet.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS AT ALL
 * ---------------------------------------------------------------------------
 *
 * Four pages load a library from cdnjs.cloudflare.com:
 *
 *   KPI 1, KPI 2, Compare      Chart.js 4.4.1    the charts
 *   Uploads                    SheetJS 0.18.5    reading a dropped .xlsx
 *
 * On a home connection that is fine. On a company network it is a bet, and
 * the losing side is ugly: Chart.js blocked means both chart cards on KPI 1
 * render as empty white boxes with their headings still on them, which does
 * not look like a blocked download, it looks like a screen with no data.
 * SheetJS blocked means a dropped file is simply never read.
 *
 * Neither failure announces itself. Nobody demonstrating this to a director
 * finds out from the screen what went wrong.
 *
 * So the pages ask for a local copy first and fall back to the CDN. Run
 * this once and the fallback is never needed again.
 *
 * ---------------------------------------------------------------------------
 * THE SAME VERSIONS, PINNED, AND THAT IS NOT NEGOTIABLE
 * ---------------------------------------------------------------------------
 *
 * These are the exact versions the pages already pin, which are the exact
 * versions App.html pinned in the Apps Script system. A dashboard that
 * redraws itself differently because a library shipped a new minor version
 * is not a dashboard anybody can report off.
 *
 * ---------------------------------------------------------------------------
 * WHAT COMES BACK IS CHECKED
 * ---------------------------------------------------------------------------
 *
 * Same lesson as photos.js. A company proxy does not answer a blocked
 * request with an error - it answers 200 and an HTML page explaining the
 * policy. Saved as chart.umd.min.js that would leave every KPI screen
 * broken in a way that looks exactly like the problem it was meant to fix,
 * so a body that is not JavaScript is reported and not written.
 */

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const OUT = path.join(__dirname, 'public', 'vendor');

const TIMEOUT_MS = 60000;
const MAX_REDIRECTS = 4;
/* Chart.js is about 200 KB and SheetJS about 900 KB. Anything under this is
   a policy page, not a library. */
const MIN_BYTES = 20 * 1024;

/*
  WHAT TO FETCH, AND WHAT PROVES IT ARRIVED.

  `marker` is a string that must appear in the body. It is the difference
  between "something downloaded" and "the right library downloaded" - a
  redirect to a search page is still bytes.
*/
const WANTED = [
  {
    name: 'chart.umd.min.js',
    url: 'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/' +
         'chart.umd.min.js',
    what: 'Chart.js 4.4.1',
    used: 'KPI 1, KPI 2, Compare',
    marker: 'Chart'
  },
  {
    name: 'xlsx.full.min.js',
    url: 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/' +
         'xlsx.full.min.js',
    what: 'SheetJS 0.18.5',
    used: 'Uploads',
    marker: 'XLSX'
  }
];


function kb(n) { return Math.round(Number(n) / 1024) + ' KB'; }


/** One GET, following redirects. Resolves, never rejects. */
function fetchOnce(url, left) {
  return new Promise(function (resolve) {
    let target;
    try { target = new URL(url); } catch (e) {
      return resolve({ ok: false, why: 'that is not an address' });
    }
    const wire = target.protocol === 'http:' ? http : https;

    const req = wire.get(target, { timeout: TIMEOUT_MS }, function (res) {
      const code = res.statusCode || 0;

      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (left <= 0) return resolve({ ok: false, why: 'too many redirects' });
        return resolve(fetchOnce(new URL(res.headers.location, target).href,
                                 left - 1));
      }
      if (code !== 200) {
        res.resume();
        return resolve({ ok: false, why: 'answered ' + code });
      }

      const chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () { resolve({ ok: true,
                                            body: Buffer.concat(chunks) }); });
    });

    req.on('timeout', function () {
      req.destroy();
      resolve({ ok: false, why: 'took longer than ' +
                                Math.round(TIMEOUT_MS / 1000) + ' seconds' });
    });
    req.on('error', function (err) { resolve({ ok: false, why: err.message }); });
  });
}


/**
 * Whether this body is the library it claims to be.
 *
 * Exported so the suite can drive it without the network.
 */
function checkBody(body, marker) {
  if (!body || body.length < MIN_BYTES) {
    return 'only ' + (body ? body.length : 0) + ' bytes - too small to be ' +
           'the library';
  }
  const head = body.slice(0, 400).toString('latin1');
  if (/^\s*</.test(head) || /<html|<!doctype/i.test(head)) {
    return 'a web page, not JavaScript - something on the network ' +
           'answered instead of the CDN';
  }
  if (body.indexOf(marker) === -1) {
    return 'JavaScript, but it never mentions ' + marker +
           ' - wrong file';
  }
  return '';
}


async function main() {
  console.log('');
  console.log('  Downloading the two browser libraries so this system can');
  console.log('  serve them itself.');
  console.log('');

  fs.mkdirSync(OUT, { recursive: true });

  let got = 0;
  const failed = [];

  for (const item of WANTED) {
    const dest = path.join(OUT, item.name);
    process.stdout.write('    ' + item.what.padEnd(18) + ' ');

    const r = await fetchOnce(item.url, MAX_REDIRECTS);
    if (!r.ok) {
      console.log('FAILED  ' + r.why);
      failed.push({ what: item.what, why: r.why });
      continue;
    }

    const wrong = checkBody(r.body, item.marker);
    if (wrong) {
      console.log('FAILED  ' + wrong);
      failed.push({ what: item.what, why: wrong });
      continue;
    }

    fs.writeFileSync(dest, r.body);
    got++;
    console.log('ok      ' + kb(r.body.length).padEnd(9) + item.used);
  }

  console.log('');
  console.log('  ' + got + ' of ' + WANTED.length + ' downloaded into');
  console.log('    ' + OUT);

  if (failed.length) {
    console.log('');
    console.log('  THE PAGES STILL WORK. They fall back to the CDN for');
    console.log('  anything that is not here, which is what they did');
    console.log('  before this script existed - so nothing is broken, it');
    console.log('  is just still depending on the internet.');
    console.log('');
    failed.forEach(function (f) {
      console.log('    ' + f.what + ': ' + f.why);
    });
    console.log('');
    console.log('  If the network here blocks cdnjs.cloudflare.com, open');
    console.log('  these two addresses in a browser, save each one, and');
    console.log('  put them in the folder above under these exact names:');
    console.log('');
    WANTED.forEach(function (w) {
      console.log('    ' + w.name);
      console.log('      ' + w.url);
    });
    console.log('');
    process.exit(1);
  }

  console.log('');
  console.log('  Done. The KPI screens and the uploads screen no longer');
  console.log('  need the internet. Reload them to check - there should be');
  console.log('  no request to cdnjs.cloudflare.com left.');
  console.log('');
  console.log('  Worth committing: a fresh clone on another machine then');
  console.log('  has them already.');
  console.log('');
}


/* Required by deploy-check.js, which reports on these without fetching. */
module.exports = { WANTED, OUT, MIN_BYTES, checkBody, fetchOnce };


if (require.main === module) {
  main().catch(function (err) {
    console.error('');
    console.error('  Failed: ' + err.message);
    console.error('');
    process.exit(1);
  });
}
