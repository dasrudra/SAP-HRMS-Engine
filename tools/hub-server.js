/*
 * hub-server.js - serve a saved web page from this machine, fast.
 *
 *     node hub-server.js
 *
 * Written for the SAP User Hub, which lives on Blogspot and is slow. It
 * is not specific to it: point it at a folder of saved files and it
 * serves them.
 *
 * ===========================================================================
 * WHY A LOCAL COPY IS FASTER, AND WHEN IT IS NOT
 * ===========================================================================
 *
 * Blogspot is served from Google's own network and is not the slow part.
 * A dashboard like that is slow for one of two reasons:
 *
 *   THE PAGE.  A Blogger template, a stack of libraries from a CDN, and
 *              two thousand rows written into the document at once.
 *              Serving the same files from this machine removes the
 *              network entirely - that is the half this fixes by itself.
 *
 *   THE DATA.  The page asks Google Apps Script, or a published Sheet,
 *              for every row each time it opens. An Apps Script web app
 *              that has not been called for a few minutes takes three to
 *              ten seconds just to wake up, every single time.
 *
 * COPYING THE PAGE TO A LOCAL FOLDER DOES NOTHING ABOUT THE SECOND ONE.
 * The HTML comes off the disk in a millisecond and then sits there
 * waiting for the same slow answer from the same Google server. That is
 * the trap this file exists to avoid, and it is why there is a /data
 * route below.
 *
 * ===========================================================================
 * WHAT /data DOES
 * ===========================================================================
 *
 * Put the slow address in hub-config.json as "upstream". Then change the
 * ONE fetch in the saved page to ask for /data instead.
 *
 * The first call fetches it and writes it to hub-cache.json. Every call
 * after that is served from that file, which is instant. So the page is
 * slow once, on the first open after a refresh, and immediate for
 * everybody afterwards.
 *
 * STALE IS BETTER THAN NOTHING. If the upstream is down or slow, and a
 * cache file exists, the cache is served and a header says it is old.
 * A dashboard showing yesterday's 2,698 users is useful; a dashboard
 * showing a spinner is not.
 *
 * /refresh forces a new fetch. Put it on a bookmark.
 *
 * ===========================================================================
 * NO DEPENDENCIES
 * ===========================================================================
 *
 * Nothing to npm install, because this runs on somebody else's machine
 * where there may be no internet, no npm and no patience. Node on its own,
 * version 18 or newer for the built-in fetch.
 */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const HERE = __dirname;
const CACHE = path.join(HERE, 'hub-cache.json');
const CONFIG = path.join(HERE, 'hub-config.json');

/* Read once at startup, so a typo in the JSON is one clear message now
   rather than a confusing failure on the first request. */
let config = { upstream: '', maxAgeMinutes: 60, port: 8080, folder: '.' };
if (fs.existsSync(CONFIG)) {
  try {
    Object.assign(config, JSON.parse(fs.readFileSync(CONFIG, 'utf8')));
  } catch (err) {
    console.error('');
    console.error('  hub-config.json is not valid JSON:');
    console.error('  ' + err.message);
    console.error('');
    console.error('  Every name and every text value needs double quotes,');
    console.error('  and there is no comma after the last one.');
    console.error('');
    process.exit(1);
  }
}

const ROOT = path.resolve(HERE, config.folder || '.');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.eot': 'application/vnd.ms-fontobject',
  '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.pdf': 'application/pdf', '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
};


/**
 * The file a URL asks for, or null if it is asking for something outside
 * the folder.
 *
 * THE CHECK IS NOT OPTIONAL. Without it, a request for
 * /../../Users/Administrator/.ssh/id_rsa is a request this server would
 * happily answer - and this one is meant to be reachable from the office
 * network. decodeURIComponent first, because %2e%2e%2f is the same
 * attack spelled differently.
 */
function fileFor(urlPath) {
  let wanted;
  try {
    wanted = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
  } catch (err) {
    return null;                       // a malformed escape is not a file
  }
  if (wanted.endsWith('/')) wanted += 'index.html';

  const full = path.resolve(ROOT, '.' + wanted);
  /* path.resolve collapses the .. segments, so this comparison is made
     against the real destination rather than against the text. */
  if (full !== ROOT && !full.startsWith(ROOT + path.sep)) return null;
  return full;
}


function cacheAgeMinutes() {
  try {
    return (Date.now() - fs.statSync(CACHE).mtimeMs) / 60000;
  } catch (err) {
    return Infinity;                   // no cache file is infinitely old
  }
}


/** Fetch the upstream and write it to the cache. Throws on failure. */
async function fetchUpstream() {
  if (!config.upstream) {
    throw new Error('No "upstream" address is set in hub-config.json.');
  }
  const started = Date.now();
  const res = await fetch(config.upstream, {
    redirect: 'follow',
    headers: { 'Accept': 'application/json, text/plain, */*' }
  });
  if (!res.ok) throw new Error('the source answered ' + res.status);

  const body = await res.text();
  if (!body.trim()) throw new Error('the source answered with nothing');

  fs.writeFileSync(CACHE, body);
  console.log('  [data] fetched ' + (body.length / 1024).toFixed(0) +
              ' KB in ' + ((Date.now() - started) / 1000).toFixed(1) + 's');
  return body;
}


/**
 * The cached data, fetching it first if there is none or it has expired.
 *
 * A FAILED FETCH FALLS BACK TO THE OLD COPY rather than to an error.
 * See the note at the top: a dashboard of yesterday's figures is useful
 * and a dashboard of a spinner is not.
 */
async function dataNow(force) {
  const age = cacheAgeMinutes();
  const stale = force || age > (Number(config.maxAgeMinutes) || 60);

  if (!stale) return { body: fs.readFileSync(CACHE, 'utf8'), age: age, fresh: false };

  try {
    return { body: await fetchUpstream(), age: 0, fresh: true };
  } catch (err) {
    if (age === Infinity) throw err;   // nothing to fall back to
    console.log('  [data] the source would not answer (' + err.message +
                '), serving the copy from ' + Math.round(age) +
                ' minutes ago');
    return { body: fs.readFileSync(CACHE, 'utf8'), age: age, fresh: false,
             why: err.message };
  }
}


const server = http.createServer(async function (req, res) {
  const url = req.url || '/';

  /* ---- the data, cached ------------------------------------------- */
  if (url === '/data' || url.startsWith('/data?')) {
    try {
      const got = await dataNow(false);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        /* So the page, or a person with the network tab open, can tell a
           live answer from a saved one without guessing. */
        'X-Hub-Cache': got.fresh ? 'fresh' : 'cached',
        'X-Hub-Age-Minutes': String(Math.round(got.age)),
        'Access-Control-Allow-Origin': '*'
      });
      res.end(got.body);
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: String(err.message) }));
    }
    return;
  }

  /* ---- force a new fetch ------------------------------------------- */
  if (url === '/refresh' || url.startsWith('/refresh?')) {
    try {
      /*
        fetchUpstream, NOT dataNow(true).

        dataNow falls back to the saved copy when the source will not
        answer, which is right for the page and wrong here: /refresh is
        somebody saying "go and get a new one", and the first version of
        this answered "Fresh data fetched" after the source had been
        down for the whole request. An instruction that reports success
        when it did nothing is how an afternoon goes missing.
      */
      await fetchUpstream();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<meta http-equiv="refresh" content="1;url=/">' +
              '<p style="font:15px system-ui;padding:24px">' +
              'Fresh data fetched. Going back to the page...</p>');
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<p style="font:15px system-ui;padding:24px">' +
              'Could not fetch it: ' + String(err.message) +
              '<br><br>The page still has the last copy.</p>');
    }
    return;
  }

  /* ---- everything else is a file ----------------------------------- */
  const file = fileFor(url);
  if (!file) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('outside the folder');
    return;
  }

  fs.readFile(file, function (err, bytes) {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not here: ' + url + '\n\nThis server serves ' + ROOT);
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] ||
                      'application/octet-stream',
      /* No caching by the browser. The whole point is that these files
         are local, so re-reading them costs nothing - and a cached copy
         of a page you are editing is an hour of confusion. */
      'Cache-Control': 'no-store'
    });
    res.end(bytes);
  });
});


/**
 * Start on the configured port, and step up if it is taken.
 *
 * NOT AN ERROR AND AN EXIT. On a machine somebody else set up, port 8080
 * is as likely to be in use as not, and "EADDRINUSE" is not an
 * instruction. Trying the next one and saying which it landed on is.
 */
function listen(port, tries) {
  server.once('error', function (err) {
    if (err.code === 'EADDRINUSE' && tries > 0) {
      console.log('  port ' + port + ' is taken, trying ' + (port + 1));
      listen(port + 1, tries - 1);
      return;
    }
    console.error('');
    console.error('  Could not start: ' + err.message);
    console.error('');
    process.exit(1);
  });

  /*
    NO CALLBACK HERE, and the banner is attached once below.

    server.listen(port, cb) registers cb as a ONE-TIME 'listening'
    listener. When the port is taken the error fires instead, the
    listener is never called and never removed - so the retry added a
    second one, and when a port finally worked BOTH fired. The banner
    printed twice and the first copy named the port that had failed,
    which is the one address on the screen that cannot possibly work.
  */
  server.listen(port);
}

server.on('listening', function () {
    const port = server.address().port;
    const nets = os.networkInterfaces();
    const addresses = [];
    Object.keys(nets).forEach(function (name) {
      (nets[name] || []).forEach(function (net) {
        if (net.family === 'IPv4' && !net.internal) {
          addresses.push({ name: name, address: net.address });
        }
      });
    });

    console.log('');
    console.log('  The hub is being served from this machine.');
    console.log('');
    console.log('  On this computer');
    console.log('    http://localhost:' + port);
    if (addresses.length) {
      console.log('');
      console.log('  For anybody else on the office network');
      addresses.forEach(function (a) {
        console.log('    http://' + a.address + ':' + port +
                    '      (' + a.name + ')');
      });
      console.log('');
      console.log('  If those do not open on another machine it is the');
      console.log('  Windows firewall, not this server.');
    }
    console.log('');
    console.log('  Serving the folder');
    console.log('    ' + ROOT);
    console.log('');
    if (config.upstream) {
      console.log('  Data');
      console.log('    /data      the saved copy, refetched after ' +
                  (config.maxAgeMinutes || 60) + ' minutes');
      console.log('    /refresh   fetch it again now');
      const age = cacheAgeMinutes();
      console.log('    the copy on disk is ' +
                  (age === Infinity ? 'not there yet'
                                    : Math.round(age) + ' minutes old'));
    } else {
      console.log('  No "upstream" set in hub-config.json, so /data is off.');
      console.log('  Files only. See the note at the top of this file for');
      console.log('  why that may not be enough to make the page fast.');
    }
    console.log('');
    console.log('  Ctrl+C to stop it.');
    console.log('');
});

listen(Number(config.port) || 8080, 20);
