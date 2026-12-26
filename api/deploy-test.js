/**
 * deploy-test.js - the deployment plumbing, and whether it tells the truth.
 * ===========================================================================
 *
 * NEEDS A RUNNING SERVER. No database.
 *
 *     terminal 3:   npm start
 *     terminal 2:   node deploy-test.js
 *
 * ---------------------------------------------------------------------------
 * WHAT IS WORTH TESTING HERE
 * ---------------------------------------------------------------------------
 *
 * Not that a redirect redirects. Three things that would be silent:
 *
 * 1. THE VENDOR ROUTE. Four screens load a library through /vendor/. If a
 *    present file stopped winning over the redirect, every page would go
 *    to the internet again and nothing would look wrong until the day the
 *    network blocked it. If the redirect stopped happening, the charts
 *    would empty out the moment anybody deleted the local copies.
 *
 * 2. THE PLACEHOLDER LIST. deploy-check.js knows the two lines
 *    .env.example ships with and shouts if it finds one in a real .env.
 *    Reword those lines in .env.example and the list goes stale, deploy
 *    -check quietly stops catching an unfilled .env, and it keeps saying
 *    ok. A check that has stopped checking is worse than no check. So the
 *    two files are compared against each other here rather than trusted
 *    to stay in step.
 *
 * 3. THE LAUNCHER. run-eas.cmd is generated, never read by a human, and
 *    runs where nobody is watching. The `cd /d` line is the one that has
 *    to be there: a scheduled task starts in C:\Windows\System32, and
 *    without it the task starts, fails to find server.js, and restarts
 *    forever.
 */

require('dotenv').config({ quiet: true });

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const vendor = require('./vendor');

const BASE = 'http://localhost:' + (process.env.PORT || 3000);
const VENDOR_DIR = vendor.OUT;

let pass = 0, fail = 0;

function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '   ' + detail : '')); }
}


/**
 * A POST with the Host and Origin headers set by hand.
 *
 * Both are forged deliberately: the whole question is what this server does
 * when a page served from an address OTHER than localhost posts back to it,
 * and there is no other way to ask that from one machine.
 */
function post(host, origin, path) {
  return new Promise(function (resolve, reject) {
    const body = JSON.stringify({ employeeId: '00000000', password: 'no' });
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
      'Host': host
    };
    if (origin) headers.Origin = origin;

    const req = http.request({
      host: '127.0.0.1', port: Number(process.env.PORT || 3000),
      method: 'POST', path: path || '/api/login', headers: headers,
      timeout: 10000
    }, function (res) {
      res.resume();
      res.on('end', function () {
        resolve({ code: res.statusCode,
                  acao: res.headers['access-control-allow-origin'] || '' });
      });
    });
    req.on('timeout', function () { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
    req.end(body);
  });
}


/** A GET that does NOT follow redirects - the redirect is the subject. */
function get(url) {
  return new Promise(function (resolve, reject) {
    const req = http.get(url, { timeout: 10000 }, function (res) {
      const chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () {
        resolve({ code: res.statusCode,
                  location: res.headers.location || '',
                  type: res.headers['content-type'] || '',
                  body: Buffer.concat(chunks) });
      });
    });
    req.on('timeout', function () { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
  });
}


/*
  EVERY STRING LITERAL IN A PIECE OF JAVASCRIPT, WALKED ONCE.

  This replaced a regex - /(['"`])(?:\\.|(?!\1)[\s\S])*\1/g - which
  was correct on well-formed input and quadratic on everything else. A
  quote that never closes, and a regex literal holding an apostrophe is
  one, makes the engine scan to the end of the file and then start again
  one character along. It was fine while these files were small. It went
  past the knee the day deploy-test itself reached seventy kilobytes:
  the suite stopped producing output and sat at a hundred per cent of
  one core for ten minutes without finishing. Not a hang anybody would
  recognise as a regex.

  A state machine over the characters is linear and, as it happens,
  more correct: it knows a comment from code, and it knows that a plain
  quoted string cannot cross a newline - which is exactly the rule that
  stops a regex literal from being read as the start of one.

  Returns each literal WITH its quotes, as the old match did, so the
  callers are unchanged.
*/
function stringsIn(src) {
  const out = [];
  const s = String(src);
  let i = 0;

  while (i < s.length) {
    const c = s[i];

    if (c === '/' && s[i + 1] === '/') {
      while (i < s.length && s[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && s[i + 1] === '*') {
      i += 2;
      while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (c !== '"' && c !== "'" && c !== '`') { i += 1; continue; }

    /*
      A quote. Walk to its partner, and give up at a newline for the
      two kinds that cannot hold one - that is what keeps /it's/ from
      swallowing the rest of the file.
    */
    let j = i + 1;
    let closed = false;
    while (j < s.length) {
      if (s[j] === '\\') { j += 2; continue; }
      if (s[j] === c) { closed = true; break; }
      if (s[j] === '\n' && c !== '`') break;
      j += 1;
    }
    if (!closed) { i += 1; continue; }
    out.push(s.slice(i, j + 1));
    i = j + 1;
  }

  return out;
}


async function main() {
  console.log('');
  console.log('  deploy-test');

  // =======================================================================
  console.log('');
  console.log('  The vendor route, with nothing downloaded');
  // =======================================================================
  /*
    THE LOCAL COPIES ARE MOVED ASIDE AND PUT BACK.

    Both states have to be tested and the machine can only be in one of
    them, so anything already downloaded is renamed for the duration and
    restored at the end - including if this dies half way, which is what
    the try/finally around the whole run is for. Deleting them would mean
    a failed run silently costs you the files.
  */
  const parked = [];
  vendor.WANTED.forEach(function (w) {
    const live = path.join(VENDOR_DIR, w.name);
    if (fs.existsSync(live)) {
      const aside = live + '.deploytest';
      fs.renameSync(live, aside);
      parked.push({ live: live, aside: aside });
    }
  });

  try {
    for (const w of vendor.WANTED) {
      const r = await get(BASE + '/vendor/' + w.name);
      check('a missing ' + w.what + ' redirects rather than 404s',
            r.code === 302, String(r.code));
      check('  and it redirects to the CDN address vendor.js names',
            r.location === w.url, r.location);
    }

    /*
      THE GUARD. This route turns a filename into an outbound address, so
      the question is not whether it works but whether it can be talked
      into working on something else.
    */
    const unknown = await get(BASE + '/vendor/anything-else.js');
    check('a name that is not one of the two 404s',
          unknown.code === 404, String(unknown.code));

    const climb = await get(BASE + '/vendor/..%2F..%2Fserver.js');
    check('AND IT CANNOT BE CLIMBED OUT OF',
          climb.code === 404, String(climb.code));

    // ===================================================================
    console.log('');
    console.log('  The vendor route, with the file there');
    // ===================================================================
    const first = vendor.WANTED[0];
    const live = path.join(VENDOR_DIR, first.name);
    fs.mkdirSync(VENDOR_DIR, { recursive: true });
    fs.writeFileSync(live, '/* stand-in */ var Chart = 1;');

    const served = await get(BASE + '/vendor/' + first.name);
    check('A PRESENT FILE IS SERVED AND THE REDIRECT DOES NOT HAPPEN',
          served.code === 200 && !served.location,
          String(served.code) + ' ' + served.location);
    check('  and it is the bytes on disk, not something else',
          /stand-in/.test(served.body.toString('utf8')));
    check('  served as JavaScript, so a browser will run it',
          /javascript/.test(served.type), served.type);
    fs.unlinkSync(live);

  } finally {
    parked.forEach(function (p) { fs.renameSync(p.aside, p.live); });
  }
  if (parked.length) {
    check('the downloaded libraries are back where they were',
          parked.every(function (p) { return fs.existsSync(p.live); }));
  }

  // =======================================================================
  console.log('');
  console.log('  What counts as the library arriving');
  // =======================================================================
  const big = function (text) {
    /* Over vendor.js's floor, so size is never what decides these. */
    return Buffer.from(text + ';'.repeat(vendor.MIN_BYTES));
  };

  check('a company proxy answering with a policy page is refused',
        /not JavaScript/.test(
          vendor.checkBody(big('<!DOCTYPE html><html>blocked'), 'Chart')));
  check('  and so is one that does not announce itself as HTML',
        /not JavaScript/.test(
          vendor.checkBody(big('   <html>blocked</html>'), 'Chart')));
  check('A SHORT ANSWER IS REFUSED, whatever is in it',
        /too small/.test(vendor.checkBody(Buffer.from('var Chart=1;'), 'Chart')));
  check('THE WRONG LIBRARY IS REFUSED - the right size is not enough',
        /never mentions Chart/.test(vendor.checkBody(big('var XLSX=1;'), 'Chart')));
  check('nothing at all is refused rather than crashing',
        /too small/.test(vendor.checkBody(null, 'Chart')));
  check('and the real thing is accepted',
        vendor.checkBody(big('var Chart=function(){};'), 'Chart') === '');
  /*
    THE MARKER IS THE NAME OF A GLOBAL, SO ITS CASE IS THE POINT.

    Matched case-insensitively this check would accept the wrong file:
    the word 'chart' in lower case turns up in all sorts of JavaScript -
    SheetJS itself handles chartsheets and mentions it - while the thing
    being looked for is a global spelled Chart. Written without this
    assertion, loosening the match to ignore case broke nothing that any
    suite noticed.
  */
  check('A LOWER-CASE chart IS NOT THE GLOBAL Chart',
        /never mentions Chart/.test(
          vendor.checkBody(big('var chart = {};'), 'Chart')));

  // =======================================================================
  console.log('');
  console.log('  The addresses vendor.js downloads from');
  // =======================================================================
  /*
    cdnjs CALLS THE LIBRARY 'Chart.js', WITH THE CAPITAL C.

    Spelled 'chart.js' that address 404s. Before these two files existed
    the URL sat in four pages and the lesson was checked in two of them;
    now it is one string here, which is better - and worth one assertion
    so that the one string cannot quietly go wrong.
  */
  vendor.WANTED.forEach(function (w) {
    check('the ' + w.what + ' address is https on cdnjs',
          /^https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\//.test(w.url), w.url);
    check('  and it ends with the name it is saved under',
          w.url.slice(-w.name.length) === w.name, w.url);
  });
  check('AND Chart.js IS SPELLED THE WAY cdnjs SPELLS IT',
        vendor.WANTED.some(function (w) {
          return /\/ajax\/libs\/Chart\.js\/4\.4\.1\//.test(w.url);
        }));

  // =======================================================================
  console.log('');
  console.log('  Signing in from an address that is not localhost');
  // =======================================================================
  /*
    THE BUG THIS SECTION EXISTS FOR.

    ALLOWED_ORIGINS named localhost and the Blogger site. A browser sends no
    Origin when it navigates to a page, but DOES send one on a POST back to
    the page's own address - so on the machine other people reach by name,
    the screen loaded and the sign-in answered 500. Not 403: 500, because
    the refusal was thrown as an Error and express turns that into a fault
    of the server's own.

    Every colleague would have seen the system come up and then break on
    the first thing they did. It passed every suite, because every suite
    reaches it at localhost, which was on the list.

    400 below is the right answer: the credentials are deliberately wrong.
    The subject is that it is not 500 and that the header comes back.
  */
  const own = await post('tvl-eas-0004:3000', 'http://tvl-eas-0004:3000');
  check('A PAGE POSTING BACK TO THE ADDRESS IT CAME FROM IS NOT A 500',
        own.code !== 500, String(own.code));
  check('  and it is answered normally - here, bad credentials',
        own.code === 400, String(own.code));
  check('  and the browser is told that origin may read the answer',
        own.acao === 'http://tvl-eas-0004:3000', own.acao || '(none)');

  const byNumber = await post('10.206.15.127:3000', 'http://10.206.15.127:3000');
  check('the same holds for a bare IP address',
        byNumber.code === 400 && byNumber.acao === 'http://10.206.15.127:3000',
        String(byNumber.code) + ' ' + (byNumber.acao || '(none)'));

  /*
    AND THE PORT IS PART OF IT. http://host:3000 and http://host:4000 are
    different origins to a browser, so matching on the name alone would
    quietly let a different service on the same machine through.
  */
  const otherPort = await post('tvl-eas-0004:3000', 'http://tvl-eas-0004:4000');
  check('THE PORT COUNTS - another port on this machine is a stranger',
        otherPort.acao === '', otherPort.acao || '(none)');

  const stranger = await post('tvl-eas-0004:3000', 'https://evil.example.com');
  check('a site nobody allowed gets no permission to read the answer',
        stranger.acao === '', stranger.acao || '(none)');
  check('  AND IS STILL NOT REPORTED AS A FAULT OF THIS SERVER',
        stranger.code !== 500, String(stranger.code));

  const listed = await post('tvl-eas-0004:3000', 'https://tvl-eas.blogspot.com');
  check('a genuinely different site named in ALLOWED_ORIGINS is let in',
        listed.acao === 'https://tvl-eas.blogspot.com', listed.acao || '(none)');

  const noOrigin = await post('tvl-eas-0004:3000', '');
  check('and a request with no Origin at all still works',
        noOrigin.code === 400, String(noOrigin.code));

  // =======================================================================
  console.log('');
  console.log('  deploy-check knows what .env.example actually says');
  // =======================================================================
  /*
    READ OUT OF THE FILE, not copied into this suite. Copying it here
    would leave three places to keep in step instead of two.
  */
  const example = fs.readFileSync(path.join(__dirname, '.env.example'), 'utf8');
  const values = example.split(/\r?\n/)
    .filter(function (l) { return /^[A-Z_]+=/.test(l); })
    .map(function (l) { return l.slice(l.indexOf('=') + 1).trim(); })
    .filter(function (v) { return v && !/^[0-9]+$/.test(v); });

  const deployCheck = fs.readFileSync(path.join(__dirname, 'deploy-check.js'),
                                      'utf8');

  const unguarded = values.filter(function (v) {
    /* Only the two that are secrets. The rest are real defaults. */
    if (!/put-your|paste-the-result|change-me|your-/.test(v)) return false;
    return deployCheck.indexOf(v) === -1;
  });
  check('EVERY PLACEHOLDER SECRET IN .env.example IS ONE deploy-check ' +
        'LOOKS FOR',
        unguarded.length === 0,
        unguarded.join(' | ') || 'all of them');

  check('and it looks for at least the password and the signing key',
        /put-your-postgres-password-here/.test(deployCheck) &&
        /paste-the-result-here/.test(deployCheck));

  /*
    HOST IS DOCUMENTED. It decides whether the whole office can reach this
    machine, so it is not a setting to discover by reading server.js.
  */
  check('HOST is documented in .env.example',
        /^#\s*HOST=|^HOST=/m.test(example));
  check('  and server.js actually reads it',
        /process\.env\.HOST/.test(
          fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8')));

  // =======================================================================
  console.log('');
  console.log('  The launcher that runs without a terminal');
  // =======================================================================
  /*
    ASKED FOR THE BATCH FILE ITSELF, not for the source that writes it.

    Reading run-on-boot.js as text and looking for the lines expected to
    be in the output caught less than it appeared to: the file's own
    comment explaining why a batch label needs CRLF contains the words
    `goto loop`, so the check for a restart loop matched a sentence and
    could not fail for the reason in its name. Removing the loop entirely
    left the suite at full marks.

    Generated into a string rather than written to disk, so this suite
    does not leave a run-eas.cmd behind pointing at wherever it ran.
  */
  const boot = require('./run-on-boot');
  const script = boot.launcher();

  check('the launcher moves to the api folder before anything else',
        script.indexOf('cd /d "' + __dirname + '"') !== -1);
  check('IT NAMES THE FULL PATH TO NODE, not the word node',
        script.indexOf('"' + process.execPath + '" server.js') !== -1);
  /*
    AND NOT THE BARE WORD, which is the half that bites. The task runs as
    SYSTEM, whose PATH is not the PATH in your terminal: `node server.js`
    works perfectly when you try it by hand and fails every time the task
    runs it.
  */
  check('  and never calls node by name alone',
        !/^node /m.test(script), script.match(/^node .*/m));
  check('it restarts rather than exiting on a crash',
        /^goto loop$/m.test(script) && /^:loop$/m.test(script));
  check('everything it prints goes to a file, since there is no window',
        script.indexOf('server.js >> "' + boot.LOG + '"') !== -1);
  check('it writes CRLF, which a batch file label needs',
        script.indexOf('\r\n') !== -1 && !/[^\r]\n/.test(script));

  /*
    IT MUST NOT CREATE THE TASK. Installing a boot task that runs as
    SYSTEM is his decision and his Administrator prompt, not something
    this should do while his back is turned.

    Checked by where `/create` is allowed to appear: on a line that
    prints. An added execFileSync call does not print, so it fails this
    whatever order its arguments are written in - which the first version
    of this check, a regex expecting schtasks before execFileSync on one
    line, did not.
  */
  /*
    THE THREE SETTINGS THAT TOOK THE SYSTEM DOWN OVERNIGHT.

    The task was created with `schtasks /create /sc onstart`, which leaves
    these at their defaults - and the defaults are written for a desk
    machine running a nightly job, not for a server on a laptop:

      a task will not START on battery
      a task that IS running is STOPPED the moment the machine is unplugged
      a task is ended after three days as hung

    So the lid closed on battery and the system was gone, with nothing in
    eas.log, because nothing failed - Windows stopped it. None of the three
    can be set from the command line, which is why the task is written as
    XML now. Checked here because all three are invisible unless you look.
  */
  const xml = boot.taskXml();
  check('THE TASK MAY START ON BATTERY',
        /<DisallowStartIfOnBatteries>false</.test(xml));
  check('AND IS NOT STOPPED WHEN THE MACHINE IS UNPLUGGED',
        /<StopIfGoingOnBatteries>false</.test(xml));
  check('and it has no three-day time limit, because it runs forever',
        /<ExecutionTimeLimit>PT0S</.test(xml));
  check('it starts at boot AND at logon, so a closed lid is not a restart',
        /<BootTrigger>/.test(xml) && /<LogonTrigger>/.test(xml));
  check('  and the second trigger cannot start a second copy on the port',
        /<MultipleInstancesPolicy>IgnoreNew</.test(xml));
  check('a trigger missed while asleep is caught up, not skipped',
        /<StartWhenAvailable>true</.test(xml));
  check('it runs as SYSTEM by SID, which is not a localised name',
        /<UserId>S-1-5-18<\/UserId>/.test(xml));
  check('and it runs the launcher this same script writes',
        xml.indexOf('<Command>' + boot.CMD + '</Command>') !== -1);

  /*
    COMMENT LINES DROPPED FIRST, and that is not a convenience.

    This read every line mentioning /create, and the note above - which
    explains why `schtasks /create /sc onstart` is not used - is such a
    line. The check failed on prose. Worse than the noise is what it
    teaches: a check that fires on comments gets loosened until it stops
    firing on code too. The rule is about CODE, so comments go first.
  */
  const src = fs.readFileSync(path.join(__dirname, 'run-on-boot.js'), 'utf8');
  const creates = src.split(/\r?\n/).filter(function (l) {
    const t = l.trim();
    if (t.indexOf('*') === 0 || t.indexOf('//') === 0 ||
        t.indexOf('/*') === 0) return false;
    return l.indexOf('/create') !== -1;
  });
  check('AND IT DOES NOT CREATE THE WINDOWS TASK ITSELF',
        creates.length > 0 && creates.every(function (l) {
          return l.indexOf('console.log') !== -1;
        }),
        creates.filter(function (l) {
          return l.indexOf('console.log') === -1;
        }).join(' | '));

  // =======================================================================
  console.log('');
  console.log('  A restart has to actually restart');
  // =======================================================================
  /*
    THE BUG THIS CATCHES COST THREE ROUNDS OF "restart the task".

    The task runs run-eas.cmd, which runs node as a CHILD. schtasks /end
    kills the cmd and does NOT reliably kill the node under it - so the
    old server keeps the port with the old code in it, the new node dies
    at once on EADDRINUSE, and the loop retries for ever while the stale
    one answers every request. New code never appears, and nothing
    anywhere says why.

    Freeing the port first is what makes a restart mean something.
  */
  check('THE LAUNCHER FREES THE PORT BEFORE IT STARTS NODE',
        /netstat -ano/.test(script) && /taskkill \/f \/pid/.test(script),
        'run-eas.cmd has no port cleanup in it');

  check('  INSIDE the loop, so a crash-restart is clean too',
        script.indexOf(':loop') < script.indexOf('netstat -ano'),
        'the cleanup sits above :loop, so it runs once and never again');

  check('  and BEFORE node rather than after it',
        script.indexOf('netstat -ano') < script.indexOf('server.js'),
        'the port is freed after node has already tried to bind it');

  check('  naming the port this install actually uses',
        script.indexOf(':' + (Number(process.env.PORT) || 3000) + ' ') !== -1,
        'the cleanup does not mention port ' +
        (Number(process.env.PORT) || 3000));

  /*
    AND THE SCRIPT A PERSON RUNS. It has to do the same thing and then say
    whether it worked: an instruction that cannot report its own failure
    is how three rounds get wasted.
  */
  const RESTART = path.join(__dirname, 'restart-eas.cmd');
  const restart = fs.existsSync(RESTART)
    ? fs.readFileSync(RESTART, 'utf8') : '';

  check('THERE IS A restart-eas.cmd TO RUN',
        restart.length > 0, 'api/restart-eas.cmd is missing');

  check('  it kills what is on the port, not only the task',
        /schtasks \/end/.test(restart) && /taskkill \/f \/pid/.test(restart),
        'it does not free the port');

  /*
    THE COMPARISONS, not the digits. "401" and "404" both appear in this
    script's own comments, so looking for the numbers anywhere in the text
    passed with the branches that act on them deleted - which the sweep
    found. What matters is that it BRANCHES on them.
  */
  check('  AND IT CHECKS AFTERWARDS INSTEAD OF HOPING',
        /api\/leave\/boot/.test(restart) &&
        /==\s*"401"/.test(restart) && /==\s*"404"/.test(restart),
        'nothing in it branches on what the server answered');

  check('  telling 401 - the route is there - from 404 - still the old code',
        restart.indexOf('STILL THE OLD CODE') !== -1,
        'it does not say what a 404 means');

  /*
    IT ASKS BEFORE IT BREAKS ANYTHING.

    The first version stopped the task and killed node, and only then found
    out whether it was allowed to start one again. Run from a window that
    is not Administrator - the VS Code terminal - that turned "nothing
    happens" into "the server is down and this script cannot bring it
    back", on a day the machine was being reached from another plant.

    So the order is the assertion: both questions that can stop the restart
    must be asked ABOVE the first line that stops, kills or starts
    anything. Checking only that the words are present would pass with the
    checks sitting at the bottom of the file, which is the arrangement that
    caused this.
  */
  /*
    The comments at the top of that file explain this very bug, and so
    quote the commands it is about. Comparing positions in the raw text
    therefore compared a comment against code and failed on a correct
    script. Only the lines cmd will actually run are ordered here - the rem
    lines are blanked rather than dropped, so the offsets still line up
    with the file a person opens.
  */
  const runnable = restart.split('\n')
    .map(function (line) {
      return /^\s*(rem\b|::)/i.test(line) ? ''.padEnd(line.length) : line;
    }).join('\n');

  const firstOf = function (res) {
    return Math.min.apply(null, res.map(function (re) {
      const m = runnable.match(re);
      return m ? m.index : Infinity;
    }));
  };
  const asksAdmin = firstOf([/net session/, /fltmc/]);
  const asksTask = firstOf([/schtasks \/query/]);
  const firstHarm = firstOf([/schtasks \/end/, /taskkill/, /schtasks \/run/]);

  check('  IT ASKS WHETHER IT CAN RESTART BEFORE IT STOPS ANYTHING',
        asksAdmin < firstHarm && asksTask < firstHarm &&
        firstHarm !== Infinity,
        'admin check at ' + asksAdmin + ', task check at ' + asksTask +
        ', first destructive line at ' + firstHarm);

  /*
    WHAT THE PERSON ACTUALLY READS, which is the echo lines and nothing
    else. Searching the whole file for these words passed with the message
    deleted, because the comments at the top of that script explain this
    bug and so quote the very words the message uses. A check that a
    warning exists must look where the warning is printed.
  */
  const echoed = runnable.split('\n')
    .filter(function (line) { return /^\s*echo\b/i.test(line); })
    .join('\n');

  check('  and it says which window to use when the answer is no',
        /NOT ADMINISTRATOR/.test(echoed) &&
        /Run as administrator/i.test(echoed) &&
        /VS Code terminal/i.test(echoed),
        'it refuses without saying how to fix it');

  /*
    AND IT PRINTS THE LOG RATHER THAN POINTING AT IT. Being told where the
    answer is, on a machine you are about to walk away from, is not the
    same as being given it.
  */
  check('  and a failure prints the end of eas.log itself',
        /Get-Content[^\n]*eas\.log|Get-Content[^\n]*%LOG%/.test(restart),
        'it only names the log file');

  /*
    =======================================================================
    THE WIRING BANNER IS READ FROM ITS OWN FILE, NOT HUNTED FOR IN THE LOG
    =======================================================================

    This is the regression guard for a check that cried wolf.

    The first version searched the last 400 lines of eas.log for "THIS
    COPY IS INCOMPLETE" and printed whatever it found, under the words
    "Those lines are from this start." eas.log is appended to and never
    emptied. The lines it found were from any start at all.

    It then did exactly that: the stale file had been replaced, the server
    started perfectly clean, and the restart still showed the banner from
    two days before, timestamps and all - sending somebody to fix a thing
    that was already fixed, twice. A diagnostic that reports a fault that
    is gone is worse than none, because the next real one is not believed.

    So the banner goes to wiring-report.txt, which is removed at the top of
    every start and written again only when there is something to say. The
    file existing means THIS start found a problem. Nothing can go stale,
    because there is no window to guess at.

    Against `runnable`, not the raw text: the comments in that script
    explain this very bug and so quote the log-scraping it is about.
  */
  check('  THE WIRING BANNER COMES FROM ITS OWN FILE, NOT FROM eas.log',
        /wiring-report\.txt/.test(runnable) &&
        !/INCOMPLETE/.test(runnable),
        'it still goes looking through the log for the banner, which ' +
        'cannot tell this start from any earlier one');

  const wipeAt = firstOf([/del[^\n]*wiring-report\.txt/i]);
  const runAt = firstOf([/schtasks \/run/]);

  check('  and the old report is taken away BEFORE anything is started',
        wipeAt < runAt && wipeAt !== Infinity,
        'report deleted at ' + wipeAt + ', task started at ' + runAt +
        ' - a report left over from the last start would be read as this one');

  /*
    AND THE SAME PROPERTY AT THE OTHER END. server.js must remove the
    report BEFORE it decides whether it has anything to say, or a start
    with nothing wrong leaves yesterday's report sitting there - which is
    the whole bug, moved one file along.
  */
  /* required here, not borrowed from further down the file - that const
     is declared below this line and reading it early is a ReferenceError. */
  const srvWire = require('./wiring').bare(
    fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8'));
  const clearAt = srvWire.indexOf('unlinkSync(REPORT)');
  const decideAt = srvWire.indexOf('if (!broken.length) return;');
  const writeAt = srvWire.indexOf('writeFileSync(REPORT');

  check('  AND server.js CLEARS IT BEFORE IT DECIDES THERE IS NOTHING WRONG',
        clearAt !== -1 && decideAt !== -1 && clearAt < decideAt,
        'cleared at ' + clearAt + ', decided at ' + decideAt +
        ' - a clean start would leave the last start\'s report behind');

  check('  and writes it only once it has something to say',
        writeAt !== -1 && writeAt > decideAt,
        'written at ' + writeAt + ', decided at ' + decideAt);

  /*
    =======================================================================
    IT WAITS FOR THE SCHEDULER TO LET GO BEFORE IT ASKS FOR A START
    =======================================================================

    The task is MultipleInstancesPolicy IgnoreNew, asserted above, and that
    is the right policy - two servers fighting over one port is worse than
    one. The cost of it is that an on-demand start is SILENTLY DISCARDED
    while Task Scheduler still thinks an instance is Running, and schtasks
    /run reports success anyway, because it succeeded in asking.

    So end / kill / run with a three second pause in it is a race against
    the scheduler's own teardown. Losing it starts nothing, writes not one
    line to eas.log - no "starting TVL-EAS", no "stopped with code" - and
    leaves the task marked Running, so every restart after that loses the
    same race in the same silence. That is the whole of "it worked
    yesterday and this morning it did not".

    The assertion is the ORDER again: the state must be polled, and seen to
    be something other than Running, ABOVE the line that asks for a start.
  */
  const waitsForState = runnable.search(/Get-ScheduledTask/);
  const asksToStart = runnable.search(/schtasks \/run/);

  check('IT WAITS FOR THE TASK TO STOP SAYING "Running" BEFORE STARTING IT',
        waitsForState !== -1 && asksToStart !== -1 &&
        waitsForState < asksToStart &&
        /"Running"/.test(runnable),
        'state poll at ' + waitsForState + ', start at ' + asksToStart);

  /*
    AND IT CLEARS AN ORPHANED run-eas.cmd BEFORE IT FREES THE PORT, not
    after. That loop exists to notice node has gone and start another one,
    so freeing the port first simply gives it something to refill.
  */
  const killsRunner = runnable.search(/run-eas[\s\S]{0,80}Stop-Process/);
  const freesPort = runnable.search(/taskkill \/f \/pid/);

  check('  and it clears an orphaned run-eas.cmd before freeing the port',
        killsRunner !== -1 && freesPort !== -1 && killsRunner < freesPort,
        'runner kill at ' + killsRunner + ', port kill at ' + freesPort);

  /*
    =======================================================================
    AND NOBODY IS LEFT WITH A DEAD SERVER BECAUSE OF A STATE MACHINE
    =======================================================================

    Waiting makes the race winnable; it does not make it impossible to
    lose, and a task can be wedged in ways no amount of waiting clears. So
    when the task will not bring the server up, the script starts
    run-eas.cmd directly - the same loop, without Task Scheduler in the
    way - and checks again.

    It must also SAY that it did, because a server started that way does
    not come back after a reboot. Reporting it as a plain success would
    leave a machine that looks fine until the next power cut.
  */
  check('AND IT STARTS THE LAUNCHER DIRECTLY WHEN THE TASK WILL NOT',
        /Start-Process[^\n]*RUNNER|Start-Process[^\n]*run-eas/.test(restart),
        'a task that will not start leaves the server down');

  check('  saying so, because that one does not survive a reboot',
        /NOT come back on its own after a reboot/i.test(echoed) &&
        /run-on-boot\.js --install/.test(echoed),
        'it reports a direct start as an ordinary success');

  // =======================================================================
  console.log('');
  console.log('  Nothing points outside the project');
  // =======================================================================
  /*
    A TEST THAT NEEDS A FILE NOBODY COMMITTED ONLY WORKS WHERE IT WAS
    WRITTEN.

    attendance-test.js shipped reading HR's export from an absolute path
    under /tmp - a directory that existed on the machine the test was
    written on and nowhere else. On TVL-EAS-0004 it died with ENOENT
    before one assertion in that half had run, and the failure named a
    path nobody could make sense of.

    One mistake is a mistake; the same mistake twice is a missing check.
    So every .js file in this folder is read, and any absolute path that
    is not inside the project fails here - where it is one line to read
    - rather than on somebody else's machine at the moment they needed
    the suite to work.
  */
  const sources = fs.readdirSync(__dirname)
    .filter(function (f) { return /\.js$/.test(f); });

  /*
    WHAT IS OPENED, NOT WHAT IS MENTIONED.

    The first version of this flagged any absolute path in a quoted
    string anywhere, and backup-test.js failed it at once - for a line
    asserting on the TEXT of a Windows error message, "mkdir 'G:\My
    Drive\Backups'", which is data about a sentence and not a file
    anybody opens.

    A check that cries wolf gets deleted by the third person who hits
    it. So this one asks the narrow question that matches the bug: is an
    absolute path being handed STRAIGHT to a call that touches the disk.
  */
  const OPENS = 'readFileSync|writeFileSync|appendFileSync|readdirSync|' +
                'existsSync|statSync|unlinkSync|createReadStream|' +
                'createWriteStream|readFile|writeFile|openSync';
  const ABSOLUTE = '\\/(?:tmp|home|root|var|mnt|media|Users)\\/|[A-Za-z]:\\\\';
  const stray = new RegExp(
    '(?:' + OPENS + ')\\s*\\(\\s*[\'"`](?:' + ABSOLUTE + ')', 'g');

  const strays = [];
  sources.forEach(function (f) {
    /* block comments out first, so prose explaining a path is not code */
    const text = fs.readFileSync(path.join(__dirname, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    text.split('\n').forEach(function (line, i) {
      if (/^\s*\/\//.test(line)) return;
      const hit = line.match(stray);
      if (hit) strays.push(f + ':' + (i + 1) + '  ' + hit[0].slice(0, 48));
    });
  });

  check('NO FILE HERE OPENS AN ABSOLUTE PATH OUTSIDE THE PROJECT',
        strays.length === 0, strays.slice(0, 4).join('   '));


  // =======================================================================
  console.log('');
  console.log('  Every migration is one deploy-check knows about');
  // =======================================================================
  /*
    THE LIST WENT STALE AND NOBODY NOTICED FOR SIX MIGRATIONS.

    deploy-check.js names the tables it expects rather than counting
    them, so that it can say WHICH file was missed. It knew about three,
    the last of them db/23-team-photo.sql, and 24 through 29 went by
    without being added.

    The cost was real: db/26-knowledge-file.sql had never been run on
    the machine this checks, every Knowledge Share attachment failed,
    and deploy-check reported "the three newest are all there" - which
    was true of the three it knew about and worthless. Two rounds went
    into hunting a cause that this tool existed to name.

    So the list is checked against the migrations themselves. A new
    db/NN-*.sql that creates a table or adds a column and is not
    mentioned in deploy-check fails HERE, on the day it is written,
    rather than on somebody's machine a month later.
  */
  const dbDir = path.join(__dirname, '..', 'db');
  const migrations = fs.readdirSync(dbDir)
    .filter(function (f) { return /^\d\d-.*\.sql$/.test(f); })
    .filter(function (f) { return Number(f.slice(0, 2)) >= 21; });

  /*
    COMMENTS STRIPPED FIRST, and that is not tidiness.

    The first version searched the whole file, and deploy-check.js
    explains in prose WHY this list went stale - naming
    db/26-knowledge-file.sql as the example. So the comment about the
    file being missed satisfied the check that it was not missed.
    Deleting the real entry changed nothing and this passed.

    A check a comment can satisfy is a check about spelling.
  */
  const checkSrc = fs.readFileSync(
    path.join(__dirname, 'deploy-check.js'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n').filter(function (l) { return !/^\s*\/\//.test(l); })
    .join('\n');

  /*
    Only the files that put something NEW in the database are expected -
    a migration that backfills rows or rewrites a view has nothing for a
    schema check to look for.
  */
  const listSrc = fs.readFileSync(
    path.join(__dirname, 'migrations.js'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n').filter(function (l) { return !/^\s*\/\//.test(l); })
    .join('\n');

  const unmentioned = migrations.filter(function (f) {
    const sql = fs.readFileSync(path.join(dbDir, f), 'utf8');
    const makes = /CREATE TABLE/i.test(sql) || /ADD COLUMN/i.test(sql);
    if (!makes) return false;
    return listSrc.indexOf(f) === -1;
  });

  /*
    AND THE ATTACHMENT CHECK RUNS AND CLEANS UP AFTER ITSELF.

    check-attachments.js exists because three guesses were made from
    the words "could not attach that file" and all three were wrong.
    It writes a share and an attachment and removes both, so a broken
    version of it would either fail outright or leave rows behind -
    and a diagnostic that leaves rows behind is worse than none,
    because the next person finds them and starts investigating those.
  */
  /*
    READ OFF THE SCRIPT'S OWN REPORT, not by querying the database -
    this file deliberately has no db handle. The script writes a share
    and an attachment and then checks the cascade took both away, and
    says so in words; if it did not clean up, that line is missing and
    this fails.
  */
  let ranOk = true, said = '';
  try {
    said = require('child_process')
      .execSync('node check-attachments.js', { cwd: __dirname }).toString();
  } catch (e) {
    ranOk = false;
    said = String((e.stdout || '') + (e.stderr || ''));
  }
  check('check-attachments.js RUNS AND PASSES on a healthy database',
        ranOk && /Nothing here stops an attachment/.test(said),
        said.replace(/\s+/g, ' ').slice(0, 220));
  check('  and it writes a real attachment rather than only looking',
        /AN ATTACHMENT CAN BE WRITTEN/.test(said) &&
        /read back whole/.test(said),
        said.replace(/\s+/g, ' ').slice(0, 160));
  check('  and it takes what it made away again',
        /took the attachment with it/.test(said),
        said.replace(/\s+/g, ' ').slice(0, 160));

  // =======================================================================
  console.log('');
  console.log('  Every route calls something that exists');
  // =======================================================================
  /*
    THE BUG THAT COST FOUR ROUNDS.

    server.js called content.addKnowledgeChunk(...). On the machine this
    is for, content.js was an older copy that did not export it - so the
    call was `undefined(...)`, which throws TypeError, which the route
    caught and turned into "could not attach that file". Every Knowledge
    Share attachment failed, and the message named a file rather than a
    function.

    Nothing could see it. The route is there, the function is there, the
    table is there, the privileges are there - and the one line joining
    them was missing. Three separate guesses were made from that
    sentence and all three were wrong.

    So: every `module.method(` in server.js is checked against what the
    module actually exports. A method that is called and not exported
    fails here, by name, in a second - which is the whole difference
    between this and four days.
  */
  /*
    AND NOT server.js ALONE, WHICH IS WHERE THIS WAS WRONG.

    The first version read server.js and nothing else, against a list of
    module names it found there. So when objectives-read.js went on
    calling roles.coversFor() after Standing In was removed, this passed:
    wrong file. It reached the screen as "could not read the objectives"
    and, in the test suite, as "Cannot read properties of undefined
    (reading 'list')" on a line doing nothing wrong.

    wiring.js walks the whole graph from server.js. The same walk runs
    at startup, so the server says it too.
  */
  const wiring = require('./wiring');
  /* read once here; the assertions further down use it too */
  const serverSrc = wiring.bare(
    fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8'));
  const absent = wiring.missing(require.resolve('./server.js'))
    .map(function (b) {
      return b.from + ' calls ' + b.as + '.' + b.fn + '() - ' +
             b.file.replace(/^\.\//, '') + '.js does not export it';
    });

  check('EVERY FUNCTION ANY MODULE CALLS ON ANOTHER IS ACTUALLY EXPORTED',
        absent.length === 0,
        absent.length ? absent.slice(0, 5).join('   ') : 'the whole graph');

  /*
    AND THE WALK CAN SEE. Both of its own faults were silent ones: it
    reported a clean sweep while looking at nothing at all, and then
    reported two functions that were never called.
  */
  const wSrc = "const a = require('./objective-roles');\n" +
               'function z() { return a.coversFor(1); }\n' +
               'function y() { return result.a.push(1); }\n';
  const wBinds = wiring.bindings(wiring.bare(wSrc));
  check('  and a require path survives having the strings taken out',
        wBinds.a === './objective-roles',
        JSON.stringify(wBinds));

  /*
    THE STRING STRIPPER RAN FIRST, so require('./objective-roles')
    became require(''), every binding was lost, and the walk reported
    nothing missing because it was looking at nothing. A check that
    cannot see is worse than no check, because it answers.
  */
  check('  and emptying the strings is kept apart from that',
        wiring.noStrings(wSrc).indexOf("require('')") !== -1 &&
        wiring.bare(wSrc).indexOf("require('./objective-roles')") !== -1,
        'bare and noStrings do the same thing');

  const wFound = wiring.bindings(wiring.bare(
    "const modules = require('./modules');"));
  check('  and a PROPERTY sharing a module name is not read as the module',
        Boolean(wFound.modules) &&
        wiring.missing(require.resolve('./server.js'))
          .every(function (b) { return b.fn !== 'push' && b.fn !== 'sort'; }),
        'result.modules.push() is being counted as modules.push()');

  /*
    AND IT NAMES BOTH FILES.

    Driven on a real file rather than asserted about this one, because
    "nothing is missing here" is true whatever the walk returns, and a
    check that holds either way is not a check. kpi-read.js is used as
    the stand-in for a property that shares a module's name, which is
    the shape that produced two confident false reports.
  */
  const wDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wiring-'));
  const wFile = path.join(wDir, 'caller.js');
  fs.writeFileSync(wFile,
    /*
      Forward slashes even on Windows: a path written into a JS string
      with backslashes is a string full of escapes, and E:\Projects
      loses its \P before require ever sees it.
    */
    "const roles = require('" +
    path.join(__dirname, 'objective-roles').replace(/\\/g, '/') +
    "');\n" +
    'function a() { return roles.propose([], [], []); }\n' +
    'function b() { return roles.coversFor(1); }\n' +
    'function c() { return out.roles.push(1); }\n');
  const wOut = wiring.missing(wFile);
  fs.rmSync(wDir, { recursive: true, force: true });

  check('  and a call on a module that is not there is reported, once, by name',
        wOut.length === 1 && wOut[0].fn === 'coversFor' &&
        wOut[0].as === 'roles' && wOut[0].from === 'caller.js',
        JSON.stringify(wOut.map(function (b) {
          return b.from + ':' + b.as + '.' + b.fn; })));

  check('  and it carries both files, since either could be the old one',
        wOut.length === 1 && wOut[0].callerPath === wFile &&
        /objective-roles\.js$/.test(wOut[0].resolved),
        JSON.stringify(wOut.length ? { caller: wOut[0].callerPath,
                                       module: wOut[0].resolved } : null));

  /*
    ---------------------------------------------------------------------
     A MIGRATION NOBODY RAN HAS TO SAY SO ITSELF
    ---------------------------------------------------------------------

    The database connects, answers, and looks entirely healthy; then one
    screen says "could not read the objectives", which is true, useless,
    and reads exactly like a bug in the code. The reason - `column
    "details" does not exist` - goes to eas.log, where nobody is looking.

    That has cost this project two long hunts. These are the three places
    that now have to name the file instead.
  */
  const mig = require('./migrations');

  const noCol = { code: '42703',
                  message: 'column "details" does not exist' };
  const noTab = { code: '42P01',
                  message: 'relation "knowledge_file" does not exist' };

  check('A MISSING COLUMN IS BLAMED ON THE FILE THAT WOULD HAVE MADE IT',
        mig.fileFor(noCol) === 'db\\32-objective-track.sql',
        mig.fileFor(noCol) || '(nothing)');
  check('  and a missing table likewise',
        mig.fileFor(noTab) === 'db\\26-knowledge-file.sql',
        mig.fileFor(noTab) || '(nothing)');

  /*
    AND THE SENTENCE IS FOR THE PERSON READING IT. "column does not
    exist" sends somebody looking for a bug in the code; the file and
    the steps send them to pgAdmin, which is where the fix is.
  */
  const migSaid = mig.sentenceFor(noCol);
  check('  and the sentence names pgAdmin and the file, not the column',
        /pgAdmin/.test(migSaid) && /32-objective-track\.sql/.test(migSaid) &&
        !/column/i.test(migSaid), migSaid || '(nothing)');

  /*
    AND NOTHING ELSE IS BLAMED ON A MIGRATION. An ordinary fault wearing
    "run this SQL" is worse than the vague sentence it replaced: it sends
    somebody to run a file that was never the problem.
  */
  const innocent = [
    { code: '23505', message: 'duplicate key value violates unique ' +
                              'constraint "obj_plan_pkey"' },
    { code: '42703', message: 'column "no_such_thing" does not exist' },
    { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED 127.0.0.1:5433' },
    { message: 'Cannot read properties of undefined' },
    /*
      A KNOWN NAME UNDER A CODE THAT MEANS SOMETHING ELSE ENTIRELY.

      This one is the reason the code is checked and not just the words.
      "already exists" is the opposite problem, and answering it with
      "run db\\26-knowledge-file.sql" sends somebody to run the very file
      that made the thing - the worst possible advice, delivered
      confidently. The quoted name alone cannot tell the two apart.
    */
    { code: '42P07', message: 'relation "knowledge_file" already exists' },
    { code: '23503', message: 'insert or update on table "leave_tx" ' +
                              'violates foreign key constraint' }
  ];
  const wrongly = innocent.filter(function (e) { return mig.fileFor(e); });
  check('  and an error that is not a missing migration blames nothing',
        wrongly.length === 0,
        wrongly.length ? JSON.stringify(wrongly[0]) : '6 checked');

  /*
    AND A COLUMN IS MATCHED BY ITS WHOLE NAME, NOT BY A PIECE OF ONE.

    Postgres says `column "owner" does not exist` and never says which
    table it was reading, so the lookup has only the bare name to go on.
    Matched loosely, "owner" finds owner_mg and owner_id - both from
    migration 31, so one file comes back and the sentence tells somebody
    to run a file that was never the problem. obj_plan really does have
    an `owner` column, so this is an error that can actually happen.

    Nothing is the right answer here. A vague sentence costs a question;
    a confident wrong one costs an afternoon.
  */
  check('  and a column is matched whole, not by a piece of its name',
        mig.fileFor({ code: '42703',
                      message: 'column "owner" does not exist' }) === '',
        mig.fileFor({ code: '42703',
                      message: 'column "owner" does not exist' }) ||
        '(nothing, which is right)');

  /*
    THE THREE READERS. A list only one file reads is a list nobody
    notices is stale - which is exactly how 32-objective-track.sql came
    to be missing from deploy-check's own copy of it.
  */
  const serverHas = /migrations\.sentenceFor\s*\(/.test(serverSrc);
  check('server.js PUTS THAT SENTENCE ON THE SCREEN', serverHas,
        serverHas ? 'fail() blames the file' : 'fail() does not use it');

  const bootHas = /MISSING PART OF ITS SET-UP/.test(serverSrc) &&
                  /migrations\.neededColumns/.test(serverSrc);
  check('  and names it at startup too', bootHas,
        bootHas ? 'the window says which file to run' : 'no startup check');

  const checkReads = /require\('\.\/migrations'\)/.test(checkSrc) &&
                     !/'learn\.added_by'/.test(checkSrc);
  check('  and deploy-check reads the same list rather than its own copy',
        checkReads,
        checkReads ? 'one list' : 'deploy-check still has its own copy');

  check('EVERY MIGRATION THAT ADDS SOMETHING IS NAMED IN migrations.js',
        unmentioned.length === 0,
        unmentioned.length
          ? 'not mentioned: ' + unmentioned.join(', ') +
            ' - add the table or column each one creates to `needed` or ' +
            '`neededColumns` in migrations.js'
          : migrations.length + ' migration(s) from 21 on, all named');

  /*
    THE ADDRESS PEOPLE ARE TOLD TO SHARE IS DECIDED, NOT HARD-CODED.

    This started as "a user from Dhaka cannot connect", then "they
    should use the same link as ours". The first answer here was: hand
    out the NUMBER, because the short machine name is resolved by
    NetBIOS and NetBIOS does not cross between sites.

    That answer was half right and it cost a week. The number is lent
    by the router. It changed three times while this was being built,
    and the one given to the other plant on Monday was a different
    machine by Wednesday - so "cannot reach it" was true, and had
    nothing to do with sites, routing or firewalls.

    There is a third name, and it is the one: tvl-eas-0004.<domain>, in
    the company's DNS, which reaches other sites AND which Windows
    re-points at this machine every time the number changes. So the
    list is no longer a fixed order. linkToGive decides and linksFor
    lays it out, both pure and both driven above with fixed inputs.

    What is checked here is that deploy-check still ASKS them rather
    than printing its own order again. Comments are stripped first: the
    prose above names every one of these, and a check its own
    explanation can satisfy is a check about spelling - which is how
    the migration list above passed while being wrong.
  */
  /*
    The label itself lives in linksFor, which is the point - so this
    looks for a line that both NAMES it and PRINTS it, which is what
    hard-coding the order looks like.
  */
  const printed = checkSrc.split('\n')
    .filter(function (l) {
      return /GIVE EVERYBODY/.test(l) && /\b(ok|warn|stop|skip)\(/.test(l);
    });
  check('deploy-check NO LONGER DECIDES THE ORDER FOR ITSELF',
        printed.length === 0 && /linksFor\(/.test(checkSrc) &&
        /linkToGive\(/.test(checkSrc),
        printed.length ? printed[0].trim().slice(0, 120)
                       : 'the order comes from linksFor');
  check('  and the links it prints are the ones linksFor returned',
        /linksFor\([^)]*\)\.forEach/.test(checkSrc),
        /linksFor\([^)]*\)\.forEach/.test(checkSrc)
          ? 'printed from the list' : 'built somewhere else');


  // =======================================================================
  console.log('');
  console.log('  Every table wears the same heading');
  // =======================================================================
  /*
    ONE HEADING STYLE, DEFINED ONCE.

    The Annual Leave ledger grew its own - a gradient and a warm rule
    under it - while every other table in the system kept a flat
    coloured strip. The same information wore two faces depending on
    which screen you reached it from.

    So the ledger's treatment moved into app.css and is every table's
    now. Which only stays true if no page quietly defines its own
    again, and the way that happens is somebody styling one screen
    without knowing the shared rule exists.

    SOURCE AND NOT A BROWSER, deliberately. The question is "does any
    stylesheet redefine this", and that is a question about the files -
    a browser check would need every page opened and signed into, and
    would still only cover the tables that happened to be on screen.
  */
  const PUBLIC = path.join(__dirname, 'public');
  const sheets = fs.readdirSync(PUBLIC)
    .filter(function (f) { return /\.(css|html)$/.test(f); })
    .filter(function (f) { return f !== 'app.css'; });

  const owns = [];
  sheets.forEach(function (f) {
    const text = fs.readFileSync(path.join(PUBLIC, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    text.split('\n').forEach(function (line, i) {
      /*
        A rule whose selector ends in `thead th` and which sets a
        background. :hover is allowed - it is a state on the shared
        rule, not a replacement for it.
      */
      if (!/thead\s+th\b/.test(line)) return;
      if (/:hover/.test(line)) return;
      if (!/\bbackground\b/.test(line) && !/\{/.test(line)) return;
      if (/\bbackground\s*:/.test(line)) {
        owns.push(f + ':' + (i + 1) + '  ' + line.trim().slice(0, 56));
      }
    });
  });
  check('NO PAGE DEFINES ITS OWN TABLE HEADING - they all share app.css',
        owns.length === 0, owns.slice(0, 4).join('   '));

  /* and the shared one is the ledger's: a gradient, pale ink, a rule under */
  const appCss = fs.readFileSync(path.join(PUBLIC, 'app.css'), 'utf8');
  const headRule = (appCss.match(/\n\s*thead th \{[^}]*\}/) || [''])[0];
  check('  and the shared one is the treatment that was asked for',
        /linear-gradient/.test(headRule) &&
        /border-bottom:\s*2px solid/.test(headRule) &&
        /color:\s*#e8eef7/.test(headRule),
        headRule.replace(/\s+/g, ' ').trim().slice(0, 120) || '(no rule found)');

  /*
    AND ONE ROW SKIN, DEFINED ONCE, FOR THE SAME REASON.

    The blue-and-white stripe and the ring-lift-glow on hover are in
    app.css so that every table in the system wears them. The Annual
    Leave tables are what proves the rule needs guarding: they carried
    their own warm cream zebra and their own hover tint under
    `#lvLedger` and `#lvEveryone` selectors, which outrank anything
    app.css can say. The skin was right on the objective table, those
    two were untouched, and not one test failed.

    A ROW THAT CARRIES A CLASS IS NOT A STRIPE. `tr.lv-batch > td` is a
    batch parent, deliberately a different kind of row, and it is meant
    to look like one. What is forbidden is the generic form - every
    second row, or every row under the pointer, or every cell - because
    that is the shared skin being replaced rather than a kind of row
    being marked.
  */
  const generic = function (sel) {
    return sel.split(',').some(function (part) {
      const bare = part
        .replace(/:(hover|focus|active)\b/g, '')
        .replace(/:(nth-child|nth-of-type|not)\([^)]*\)/g, '')
        .replace(/:(first|last|only)-(child|of-type)\b/g, '')
        .trim();
      if (!/\b(tr|tbody)\b/.test(bare)) return false;
      const last = bare.split(/[\s>+~]+/).filter(Boolean).pop() || '';
      if (!/^(td|tr)$/.test(last)) return false;
      /* and the row itself must be unidentified too */
      return !/\btr[.#\[]/.test(bare);
    });
  };

  const skins = [];
  sheets.forEach(function (f) {
    const text = fs.readFileSync(path.join(PUBLIC, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+)\{([^}]*)\}/g;
    let m;
    while ((m = re.exec(text))) {
      if (!/\bbackground(-color)?\s*:/.test(m[2])) continue;
      if (!generic(m[1])) continue;
      skins.push(f + '  ' + m[1].replace(/\s+/g, ' ').trim().slice(0, 46));
    }
  });
  check('NO PAGE DEFINES ITS OWN ROW STRIPE OR HOVER EITHER',
        skins.length === 0, skins.slice(0, 4).join('   '));

  /*
    AND THE SHARED ONE IS WHAT WAS ASKED FOR: deep blue and white, a
    ring, a lift and a glow. Checked in the source as well as in the
    browser because the browser tests only ever read ONE table, and
    what makes this skin global is that it is written without a page
    or a component in its selector.
  */
  const rowBlue = (appCss.match(/--row-blue:\s*(#[0-9a-f]{6})/i) || [])[1];
  const stripe = /tbody tr:nth-child\(even\) td \{[^}]*var\(--row-blue\)/
                 .test(appCss);
  const hover = (appCss.match(/\n\s*tbody tr:hover td \{[^}]*\}/) || [''])[0];
  const lift = /tbody tr:hover \{[^}]*box-shadow:/.test(appCss);
  let blueness = -1;
  if (rowBlue) {
    blueness = parseInt(rowBlue.slice(5, 7), 16) -
               parseInt(rowBlue.slice(1, 3), 16);
  }
  check('  and the shared row skin is the blue, the ring and the glow',
        stripe && blueness >= 24 && lift &&
        /var\(--row-glass\)/.test(hover) &&
        /backdrop-filter:\s*blur/.test(hover) &&
        /border-top-color:\s*var\(--row-ring\)/.test(hover),
        JSON.stringify({ blue: rowBlue, blueness: blueness, stripe: stripe,
                         lift: lift, hover: hover.length > 0 }));

  /*
    AND NOTHING IS QUIETED WITH OPACITY INSIDE A ROW. A faded cell
    fades what is behind it, the stripe included, so a column of
    faded zeros cuts a pale channel through the blue. The fix is a
    quieter ink, which leaves the stripe whole.
  */
  const faded = [];
  sheets.concat(['app.css']).forEach(function (f) {
    const text = fs.readFileSync(path.join(PUBLIC, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+)\{([^}]*)\}/g;
    let m;
    while ((m = re.exec(text))) {
      if (!/\bopacity\s*:\s*0?\.\d/.test(m[2])) continue;
      if (!/\btd\b/.test(m[1])) continue;
      faded.push(f + '  ' + m[1].replace(/\s+/g, ' ').trim().slice(0, 40));
    }
  });
  check('  and no cell in a row is quieted with opacity',
        faded.length === 0, faded.slice(0, 4).join('   '));

  /*
    AND NO CELL IS TAKEN OUT OF THE TABLE'S LAYOUT.

    `display: flex` on a <td> stops it being a table-cell box. It is
    then sized to its own content and no longer stretches to the height
    of the row it sits in, so a row whose other cells are two lines tall
    has a hole under that one, painted by nothing at all. The Accounts
    page had the Action cell at 46px in a 78px row.

    Invisible while the stripe was a near-white - a gap showing the page
    through #fafcfe is a gap nobody can see - and a white block cut out
    of a blue row the moment the stripe was deepened. The flex belongs
    on a wrapper inside the cell, which lays the buttons out and leaves
    the cell a cell.
  */
  const DISPLAY_OK = ['table-cell', 'table-row', 'table', 'table-column',
                      'table-header-group', 'table-row-group',
                      'table-footer-group', 'contents', 'none', 'revert',
                      'initial', 'inherit', 'unset'];
  const outOfTable = [];
  sheets.concat(['app.css']).forEach(function (f) {
    const text = fs.readFileSync(path.join(PUBLIC, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+)\{([^}]*)\}/g;
    let m;
    while ((m = re.exec(text))) {
      const d = /(?:^|;)\s*display\s*:\s*([a-z-]+)/.exec(m[2]);
      if (!d || DISPLAY_OK.indexOf(d[1]) !== -1) continue;
      m[1].split(',').forEach(function (part) {
        const bits = part.trim().split(/[\s>+~]+/).filter(Boolean);
        const last = bits[bits.length - 1] || '';
        if (!/^(td|th)\b/.test(last)) return;
        outOfTable.push(f + '  ' + part.trim().slice(0, 36) +
                        '  display:' + d[1]);
      });
    }
  });
  check('NO STYLESHEET TAKES A CELL OUT OF THE TABLE LAYOUT',
        outOfTable.length === 0, outOfTable.slice(0, 4).join('   '));

  /*
    AND THE CLASSES THAT NAME CELLS ARE CHECKED TOO. .master-actions is
    not spelt `td` anywhere in the stylesheet, so a rule on the class
    alone slips past the check above - which is exactly the form the
    bug took. Any class the markup puts on a <td> is resolved back to
    the cell it is on.
  */
  const cellClasses = {};
  fs.readdirSync(PUBLIC).filter(function (f) { return /\.html$/.test(f); })
    .forEach(function (f) {
      const html = fs.readFileSync(path.join(PUBLIC, f), 'utf8');
      const re = /<(?:td|th)[^>]*class="([^"]+)"/g;
      let m;
      while ((m = re.exec(html))) {
        m[1].split(/\s+/).forEach(function (c) {
          if (c && !/[^a-z0-9_-]/i.test(c)) cellClasses[c] = true;
        });
      }
    });
  const classOut = [];
  sheets.concat(['app.css']).forEach(function (f) {
    const text = fs.readFileSync(path.join(PUBLIC, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+)\{([^}]*)\}/g;
    let m;
    while ((m = re.exec(text))) {
      const d = /(?:^|;)\s*display\s*:\s*([a-z-]+)/.exec(m[2]);
      if (!d || DISPLAY_OK.indexOf(d[1]) !== -1) continue;
      m[1].split(',').forEach(function (part) {
        const bits = part.trim().split(/[\s>+~]+/).filter(Boolean);
        const last = (bits[bits.length - 1] || '').trim();
        const one = /^\.([a-z0-9_-]+)$/i.exec(last);
        if (!one || !cellClasses[one[1]]) return;
        classOut.push(f + '  ' + last + '  display:' + d[1] +
                      '  (the markup puts it on a cell)');
      });
    }
  });
  check('  and not by a class the markup puts on one either',
        classOut.length === 0, classOut.slice(0, 3).join('   '));

  /*
    ================ NO TEST RESHAPES A LIVE TABLE ================

    A suite may write rows, and does. It may not ALTER, DROP, TRUNCATE
    or CREATE one of this system's own tables.

    TWO REASONS, AND THE FIRST ONLY SHOWS UP ON THE REAL MACHINE.
    Every migration is run from pgAdmin signed in as postgres, so
    postgres owns every table; the server and these suites connect as
    the API account. Postgres allows ALTER and DROP to the OWNER and
    nobody else, so a test that reshapes a table runs perfectly in a
    sandbox that happens to connect as the owner and dies on the
    installation with `must be owner of table`. portal-ui-test did,
    renaming knowledge_file to prove a sentence, and took the four
    hundred assertions below it down with it.

    The second reason holds even where it is allowed: a rename is two
    statements, and a crash between them leaves the system broken
    with nothing on any screen saying why.

    AGAINST THE RUNNABLE LINES ONLY - the comment you are reading
    names every one of those verbs, and the explanation of a rule
    must not be able to break it.
  */
  /*
    EVERY TABLE THIS SYSTEM CREATES, read out of db\\*.sql rather than
    out of the database - this suite reads files and nothing else, and
    a static check that needs a server running is a check people stop
    running. migrations.js knows only the eight that a route reports
    on, and `team`, `account` and `obj_task` are not among them.
  */
  const sqlDir = path.join(__dirname, '..', 'db');
  const appTables = [];
  fs.readdirSync(sqlDir)
    .filter(function (f) { return /\.sql$/.test(f); })
    .forEach(function (f) {
      const sql = fs.readFileSync(path.join(sqlDir, f), 'utf8');
      const re = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"?(?:public\.)?"?([a-z_][a-z0-9_]*)/gi;
      let m;
      while ((m = re.exec(sql))) {
        const t = m[1].toLowerCase();
        if (appTables.indexOf(t) === -1) appTables.push(t);
      }
    });
  const DDL = /^\s*(ALTER|DROP|TRUNCATE|CREATE)\s+(TABLE|INDEX|VIEW|SEQUENCE)\s+(IF\s+(NOT\s+)?EXISTS\s+)?"?(?:public\.)?"?([a-z_][a-z0-9_]*)/i;
  const reshapes = [];
  fs.readdirSync(__dirname)
    .filter(function (f) { return /-test\.js$/.test(f); })
    .forEach(function (f) {
      const bare = fs.readFileSync(path.join(__dirname, f), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/^\s*\/\/.*$/gm, ' ');
      const strings = stringsIn(bare);
      strings.forEach(function (lit) {
        const m = DDL.exec(lit.slice(1, -1));
        if (!m) return;
        if (appTables.indexOf(m[5].toLowerCase()) === -1) return;
        reshapes.push(f + '  ' + lit.slice(1, -1).trim().slice(0, 48));
      });
    });
  check('NO TEST ALTERS, DROPS OR TRUNCATES ONE OF THIS SYSTEM\'S TABLES',
        reshapes.length === 0, reshapes.slice(0, 4).join('   '));
  check('  and it knows the tables, this system\'s own among them',
        appTables.length >= 20 &&
        ['team', 'account', 'obj_task', 'knowledge_file'].every(function (t) {
          return appTables.indexOf(t) !== -1;
        }), appTables.length + ' known');

  /*
    =========================================================================
     READING WHAT A FIREWALL RULE ADMITS
    =========================================================================

    Somebody at the other plant could not open the system, and the only
    thing this machine could say about its own firewall was that a rule
    with the right name existed. It does - and it can still be the thing
    refusing them.

    firewall.js answers the question instead, and it is text in, objects
    out, precisely so it can be driven HERE by real netsh output rather
    than by whatever this one machine is configured as on the day. None
    of this runs netsh: it is Windows output pasted in, and the parser
    is what is on trial.
  */
  const firewall = require('./firewall');

  const GOOD_RULE = [
    '',
    'Rule Name:                            TVL-EAS',
    '----------------------------------------------------------------------',
    'Enabled:                              Yes',
    'Direction:                            In',
    'Profiles:                             Domain,Private,Public',
    'Grouping:                             ',
    'LocalIP:                              Any',
    'RemoteIP:                             Any',
    'Protocol:                             TCP',
    'LocalPort:                            3000',
    'RemotePort:                           Any',
    'Edge traversal:                       No',
    'InterfaceTypes:                       Any',
    'Security:                             NotRequired',
    'Rule source:                          Local Setting',
    'Action:                               Allow',
    '',
    'Ok.',
    ''
  ].join('\r\n');

  const swap = function (what, forThis) {
    return GOOD_RULE.replace(what, forThis);
  };

  const good = firewall.readRules(GOOD_RULE);
  check('A FIREWALL RULE IS READ FIELD BY FIELD, not just found by name',
        good.length === 1 && good[0].enabled === 'Yes' &&
        good[0].direction === 'In' && good[0].remoteip === 'Any' &&
        good[0].localport === '3000' && good[0].action === 'Allow' &&
        good[0].profiles === 'Domain,Private,Public',
        JSON.stringify(good[0] || {}).slice(0, 150));
  check('  and a label with a space in it is one label, not two',
        (good[0] || {})['rule source'] === 'Local Setting' &&
        (good[0] || {})['edge traversal'] === 'No',
        JSON.stringify((good[0] || {})['rule source']));
  check('  and a setting with nothing after it is not read as set',
        Object.prototype.hasOwnProperty.call(good[0] || {}, 'grouping') === false,
        JSON.stringify((good[0] || {}).grouping));
  check('  and the rule is one that admits this port inbound',
        firewall.servingRules(good, 3000).length === 1 &&
        firewall.enabledRules(good, 3000).length === 1);
  check('  and it admits any address, so another site is not shut out',
        firewall.remoteScopes(firewall.enabledRules(good, 3000)).length === 0);

  /*
    LocalSubnet IS THE ONE THAT ACTUALLY HAPPENS.

    It is what the Windows dialog offers first and it reads like the
    careful choice. It admits this building and refuses every other
    plant, and the refusal is indistinguishable from the server being
    down - which is how it gets reported.
  */
  const subnet = firewall.readRules(
    swap('RemoteIP:                             Any',
         'RemoteIP:                             LocalSubnet'));
  check('A RULE SCOPED TO LocalSubnet IS REPORTED, NOT PASSED OVER',
        firewall.enabledRules(subnet, 3000).length === 1 &&
        firewall.remoteScopes(firewall.enabledRules(subnet, 3000))
          .join(',') === 'LocalSubnet',
        JSON.stringify(firewall.remoteScopes(
          firewall.enabledRules(subnet, 3000))));

  /*
    AND ONE PERMISSIVE RULE SETTLES IT. Windows OR-s the rules together,
    so a narrow one beside an Any one shuts nobody out, and saying it
    does would send somebody to widen a rule that is already wide.
  */
  const both = firewall.readRules(
    swap('RemoteIP:                             Any',
         'RemoteIP:                             LocalSubnet') + GOOD_RULE);
  check('  but a narrow rule BESIDE an open one shuts nobody out',
        firewall.enabledRules(both, 3000).length === 2 &&
        firewall.remoteScopes(firewall.enabledRules(both, 3000)).length === 0,
        firewall.enabledRules(both, 3000).length + ' rule(s) read');

  check('A DISABLED RULE IS NOT MISTAKEN FOR A WORKING ONE',
        firewall.enabledRules(firewall.readRules(
          swap('Enabled:                              Yes',
               'Enabled:                              No')), 3000).length === 0);
  check('  nor an outbound one',
        firewall.servingRules(firewall.readRules(
          swap('Direction:                            In',
               'Direction:                            Out')), 3000).length === 0);
  check('  nor a Block rule with the right name',
        firewall.servingRules(firewall.readRules(
          swap('Action:                               Allow',
               'Action:                               Block')), 3000).length === 0);
  check('  nor one sitting on another port',
        firewall.servingRules(firewall.readRules(
          swap('LocalPort:                            3000',
               'LocalPort:                            3001')), 3000).length === 0);
  check('  and a range that covers the port does count',
        firewall.servingRules(firewall.readRules(
          swap('LocalPort:                            3000',
               'LocalPort:                            2990-3010')),
          3000).length === 1);
  check('  and a list that names it does too',
        firewall.servingRules(firewall.readRules(
          swap('LocalPort:                            3000',
               'LocalPort:                            80,443,3000')),
          3000).length === 1);
  check('  while 30000 is not 3000',
        firewall.portIn('30000', 3000) === false &&
        firewall.portIn('Any', 3000) === true &&
        firewall.portIn('RPC', 3000) === false);

  /*
    A NON-ENGLISH WINDOWS SAYS ALL OF THIS IN OTHER WORDS.

    Nothing may be claimed from a block that did not parse. Reporting
    "admits any address" because a field was absent would put a green
    line exactly where the cause is.
  */
  const german = [
    'Regelname:                            TVL-EAS',
    '----------------------------------------------------------------------',
    'Aktiviert:                            Ja',
    'Richtung:                             Eingehend',
    'Profile:                              Domaene,Privat,Oeffentlich',
    'Lokaler Port:                         3000',
    'Aktion:                               Zulassen',
    ''
  ].join('\r\n');
  check('A WINDOWS THAT SAYS ALL THIS IN ANOTHER LANGUAGE CLAIMS NOTHING',
        firewall.readable(firewall.readRules(german)).length === 0 &&
        firewall.readable(good).length === 1,
        firewall.readable(firewall.readRules(german)).length + ' read');

  /*
    AND NEITHER DOES A BLOCK THAT WAS CUT OFF HALFWAY.

    The German sample above proves the whole pipeline claims nothing,
    but it proves it at the wrong layer: netsh says "Regelname" there,
    so no block is started at all and the field check is never reached.
    Taking that check out changed nothing and the suite still passed -
    an assertion that was guarding a different line from the one it
    named.

    This is the input it is actually for: English, a block genuinely
    started, and then the output stops. It happens - sh() kills netsh
    after fifteen seconds and keeps whatever had been written. A
    half-read rule must not be reported as a rule that admits nothing,
    because "no rule admits this port" sends somebody to rewrite a rule
    that was fine.
  */
  const cutOff = [
    'Rule Name:                            TVL-EAS',
    '----------------------------------------------------------------------',
    'Enabled:                              Yes',
    ''
  ].join('\r\n');
  check('  and neither does a rule whose output was cut off halfway',
        firewall.readRules(cutOff).length === 1 &&
        firewall.readable(firewall.readRules(cutOff)).length === 0,
        firewall.readRules(cutOff).length + ' block(s), ' +
        firewall.readable(firewall.readRules(cutOff)).length + ' readable');

  /*
    AND WHETHER THE RULE IS IN FORCE ON THE CARD PEOPLE ARE TOLD TO USE.

    Per card, not per machine: this is served over wi-fi, and it is the
    wi-fi's classification that decides.
  */
  const cards = firewall.readProfiles(
    'Ethernet=DomainAuthenticated\r\nWi-Fi=Public\r\n');
  check('EACH NETWORK CARD\u2019S OWN PROFILE IS READ',
        cards.length === 2 && cards[0].card === 'Ethernet' &&
        cards[0].profile === 'Domain' && cards[1].card === 'Wi-Fi' &&
        cards[1].profile === 'Public',
        JSON.stringify(cards));
  check('  and a rule covering all three covers both cards',
        firewall.cardsNotCovered(good, cards).length === 0);
  check('  but a rule naming only Private leaves the wi-fi uncovered',
        firewall.cardsNotCovered(firewall.readRules(
          swap('Profiles:                             Domain,Private,Public',
               'Profiles:                             Private')), cards)
          .map(function (c) { return c.card; }).join(',') === 'Ethernet,Wi-Fi',
        JSON.stringify(firewall.cardsNotCovered(firewall.readRules(
          swap('Profiles:                             Domain,Private,Public',
               'Profiles:                             Private')), cards)));
  check('  and a rule naming Any covers whatever Windows decides',
        firewall.cardsNotCovered(firewall.readRules(
          swap('Profiles:                             Domain,Private,Public',
               'Profiles:                             Any')), cards).length === 0);

  check('AND deploy-check ASKS firewall.js RATHER THAN GUESSING AGAIN',
        /require\('\.\/firewall'\)/.test(
          fs.readFileSync(path.join(__dirname, 'deploy-check.js'), 'utf8')) &&
        /remoteScopes|cardsNotCovered/.test(
          fs.readFileSync(path.join(__dirname, 'deploy-check.js'), 'utf8')));

  /*
    =========================================================================
     WHICH LINK GETS CIRCULATED
    =========================================================================

    The other plant could not open the system, and the cause was not a
    firewall or a route. It was the link they were given: a number lent
    by the router, which had been handed to a different machine two days
    later. The list this machine prints said GIVE EVERYBODY above that
    number and put the full domain name third, under TRY THIS FIRST.
    Nobody misread it. It said that.

    So the order IS the advice, and it is asserted rather than looked
    at. Both halves are pure and exported for exactly this - and
    requiring deploy-check must not start a twenty-check run against the
    live database, which is the first thing checked here.
  */
  /*
    Watched rather than taken on trust. Asking only whether the
    functions are there passes perfectly well on a file that ALSO
    starts a twenty-check run against the live database behind them -
    I took the guard off to see, and it did, and nothing failed.

    Listening for output was the next idea and it failed for the same
    reason: deploy-check collects every line and prints at the end, so
    a run that is still going has said nothing. What it HAS done by
    then is touch the database - checkBasics is synchronous and
    checkDatabase's first query is reached before the require returns.
    So that is what is watched.
  */
  const dbMod = require('./db');
  const realQuery = dbMod.query;
  let asked = 0;
  dbMod.query = function () {
    asked += 1;
    return realQuery.apply(dbMod, arguments);
  };
  let dc;
  try {
    dc = require('./deploy-check');
  } finally {
    dbMod.query = realQuery;
  }
  const CARDS = [{ address: '10.203.148.216', card: 'Wi-Fi' }];
  const FULL = 'tvl-eas-0004.youngonectg.com';

  check('REQUIRING deploy-check DOES NOT RUN IT',
        asked === 0 &&
        typeof dc.linkToGive === 'function' &&
        typeof dc.linksFor === 'function' &&
        typeof dc.dnsAddresses === 'function',
        asked ? 'it ran ' + asked + ' quer(ies) against the database'
              : Object.keys(dc).join(', '));

  check('THE FULL NAME IS THE LINK WHEN DNS POINTS AT THIS MACHINE',
        dc.linkToGive(FULL, ['10.203.148.216'], ['10.203.148.216']) === 'name');
  check('  and a machine with two cards needs only one of them to match',
        dc.linkToGive(FULL, ['10.203.148.216', '192.168.1.4'],
                      ['192.168.1.4']) === 'name');
  check('  but DNS pointing somewhere else is STALE, not good enough',
        dc.linkToGive(FULL, ['10.203.148.216'], ['10.206.15.127']) === 'stale');
  check('  and not in DNS at all is ABSENT',
        dc.linkToGive(FULL, ['10.203.148.216'], null) === 'absent' &&
        dc.linkToGive(FULL, ['10.203.148.216'], []) === 'absent');
  check('  and no domain at all is NONE',
        dc.linkToGive('', ['10.203.148.216'], ['10.203.148.216']) === 'none');

  /*
    THE ORDER, WHICH IS THE PART THAT WENT WRONG - TWICE.

    First it printed the lent NUMBER under the words GIVE EVERYBODY, so
    the number was handed to the other plant and had moved to another
    machine two days later.

    Then it was corrected to lead with the full domain name - and that
    was wrong in a different way. The short link had ALREADY been
    circulated and everybody here was using it. Telling somebody to
    hand out a second link after that is worse than printing nothing:
    it reads as a second system, and the first question back was
    whether changes to one would reach the other.

    So the circulated link leads, always, whatever DNS says. The others
    are printed under it as the SAME machine, which is the fact that
    needed saying.
  */
  const PAGE = '/portal.html';
  const byName = dc.linksFor('name', FULL, CARDS, 'TVL-EAS-0004', 3000, PAGE);
  /*
    READ DEFENSIVELY. A mutation that returned a shorter list ended the
    whole run on a TypeError instead of naming a finding - and a stack
    trace where a sentence belongs is how a real break gets read as the
    suite being broken.
  */
  const at = function (n) { return byName[n] || {}; };
  check('THE CIRCULATED SHORT LINK LEADS, AND IT CARRIES THE PAGE',
        at(0).label === 'THE LINK' &&
        at(0).url === 'http://TVL-EAS-0004:3000/portal.html',
        JSON.stringify(at(0)));
  check('  and the full name is under it, marked as the same machine',
        at(1).url === 'http://' + FULL + ':3000' + PAGE &&
        at(1).label === 'same machine',
        JSON.stringify(at(1)));
  check('  and the lent number last, marked as going to change',
        at(2).url === 'http://10.203.148.216:3000' + PAGE &&
        at(2).label === 'same machine' &&
        /will change/.test(at(2).note || ''),
        JSON.stringify(at(2)));
  check('  and every one of them points at the same page',
        byName.length === 3 && byName.every(function (l) {
          return l.url.slice(-PAGE.length) === PAGE;
        }), JSON.stringify(byName.map(function (l) { return l.url; })));
  check('  and only one of them is called THE LINK',
        byName.filter(function (l) {
          return l.label === 'THE LINK';
        }).length === 1, byName.length + ' link(s)');

  /*
    AND WHATEVER DNS SAYS, THE CIRCULATED LINK STILL LEADS. That is the
    whole correction: a verdict changes the NOTE beside the other
    names, never which link is at the top.
  */
  ['name', 'stale', 'absent', 'none'].forEach(function (v) {
    const list = dc.linksFor(v, v === 'none' ? '' : FULL, CARDS,
                             'TVL-EAS-0004', 3000, PAGE);
    const first = list[0] || {};
    check('  with DNS ' + v + ', the circulated link is still first',
          first.label === 'THE LINK' &&
          first.url === 'http://TVL-EAS-0004:3000' + PAGE,
          JSON.stringify(first));
  });
  check('  and with no domain at all the full name is not offered',
        dc.linksFor('none', '', CARDS, 'TVL-EAS-0004', 3000, PAGE)
          .every(function (l) { return l.url.indexOf(FULL) === -1; }));

  /*
    AND THE RESOLVER ASKS DNS, NOT WINDOWS.

    dns.lookup answers from the local cache, the hosts file and NetBIOS -
    none of which the other plant has, so a name that only Windows knows
    would be reported as published and handed out. resolve4 asks the DNS
    server, which is what a machine at the other site asks.

    Driven as far as it can be without a network: a name reserved by
    RFC 2606 to never resolve must come back null rather than throw, and
    the call itself is pinned by reading the source. A real lookup would
    need a DNS server that answers for a name this test controls, which
    this does not have.
  */
  const gone = await dc.dnsAddresses('no-such-host-tvl.invalid');
  check('A NAME THAT CANNOT RESOLVE COMES BACK EMPTY, NOT THROWN',
        gone === null, JSON.stringify(gone));
  check('  and the resolver asks DNS rather than Windows',
        /resolve4/.test(fs.readFileSync(
          path.join(__dirname, 'deploy-check.js'), 'utf8')) &&
        !/dns\.lookup|\.lookup\(/.test(fs.readFileSync(
          path.join(__dirname, 'deploy-check.js'), 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, ' ')));


  // =======================================================================
  console.log('');
  console.log('  A command that was refused is not a command that found nothing');
  // =======================================================================
  /*
    THE BUG THIS IS HERE FOR.

    deploy-check printed "no boot task, so this runs only while a
    terminal is open" on a machine where restart-eas.cmd had said, in
    the same folder a minute earlier, "Administrator, and the task is
    installed". Both ran the same schtasks query.

    The cause was one line: sh() returned '' for every kind of failure,
    so a REFUSED query and an EMPTY one were the same value. schtasks
    exits 1 whether the task is absent or the window may not look at it,
    and the sentence saying which goes to stderr - which sh() threw
    away along with the exit code.

    The damage is not the wrong sentence. It is the instruction under
    it: install the boot task. Do that where one already exists and two
    copies of the server fight over port 3000.
  */
  const okRan = dc.run('node', ['-e', 'process.stdout.write("yes")']);
  check('A COMMAND THAT WORKED COMES BACK WITH ITS OUTPUT',
        okRan.ran === true && okRan.code === 0 && okRan.out === 'yes',
        JSON.stringify({ ran: okRan.ran, code: okRan.code, out: okRan.out }));

  const failed = dc.run('node',
    ['-e', 'process.stderr.write("Access is denied."); process.exit(1)']);
  check('AND ONE THAT REFUSED KEEPS ITS EXIT CODE AND ITS REASON',
        failed.ran === true && failed.code === 1 &&
        /Access is denied/.test(failed.err),
        JSON.stringify({ ran: failed.ran, code: failed.code,
                         err: failed.err }));

  const gone2 = dc.run('definitely-no-such-command-9f3a1', []);
  check('  and one that could not run at all says so, rather than exit 1',
        gone2.ran === false,
        'ran ' + gone2.ran + ', why ' + (gone2.why || ''));

  check('  sh() still answers with the text, or nothing - nine callers read it so',
        dc.sh('node', ['-e', 'process.stdout.write("yes")']) === 'yes' &&
        dc.sh('node', ['-e', 'process.stdout.write("half"); process.exit(1)']) === '',
        'a half-written answer is not an answer');

  /*
    AND THE FOUR THINGS schtasks CAN MEAN. Driven with its real output,
    because that is the only part a machine cannot be asked for here.
  */
  const verdicts = [
    ['present', { ran: true, code: 0,
                  out: 'Folder: \\\nTaskName  Next Run Time  Status\n' +
                       'TVL-EAS   N/A            Running\n', err: '' }],
    ['absent',  { ran: true, code: 1, out: '',
                  err: 'ERROR: The system cannot find the file specified.\n' }],
    ['refused', { ran: true, code: 1, out: '',
                  err: 'ERROR: Access is denied.\n' }],
    ['unknown', { ran: false, code: -1, out: '', err: '', why: 'ENOENT' }],
    /*
      AND exit 0 WITH NOTHING NAMING THE TASK. schtasks can answer
      successfully and still not be about this task - a header in
      another language, or the listing gone to stderr. Reading that as
      'present' is the same mistake pointing the other way: it would
      report a boot task on a machine that has none.
    */
    ['unknown', { ran: true, code: 0,
                  out: 'INFO: There are no scheduled tasks.\n', err: '' }]
  ];
  const wrong = verdicts.filter(function (v) {
    return dc.bootTaskVerdict(v[1]) !== v[0];
  });
  check('schtasks HAS FOUR ANSWERS AND THEY ARE TOLD APART',
        wrong.length === 0,
        wrong.length ? wrong.map(function (v) {
          return 'read ' + v[0] + ' as ' + dc.bootTaskVerdict(v[1]);
        }).join('; ') : 'present / absent / refused / unknown');

  /*
    REFUSED MUST NOT READ AS ABSENT - that is the whole bug, and the
    line above would still pass if 'refused' were dropped and everything
    unrecognised fell to 'absent'.
  */
  check('  and a refusal is never read as the task being missing',
        dc.bootTaskVerdict({ ran: true, code: 1, out: '',
                             err: 'ERROR: Access is denied.\n' }) !== 'absent',
        'otherwise it tells you to install a second one');

  /*
    ONLY 'absent' MAY SAY THERE IS NO BOOT TASK. The verdict could be
    computed correctly and then ignored, which is what the old code did
    with the exit status.
  */
  const bootSrc = checkSrc.slice(checkSrc.indexOf('function checkStaysUp'))
    .replace(/\/\*[\s\S]*?\*\//g, ' ');
  const sawTask = bootSrc.split('\n')
    .filter(function (l) { return /no boot task/.test(l); });
  /*
    EACH ANSWER HAS ITS OWN NAMED BRANCH. Without this, dropping
    'unknown' from the chain quietly sends it to the else - which is
    the "no boot task" line again, and the whole bug back.
  */
  const named = ['present', 'absent', 'refused', 'unknown']
    .filter(function (v) {
      return new RegExp("verdict === '" + v + "'").test(bootSrc);
    });
  check('AND EVERY ANSWER schtasks CAN GIVE HAS ITS OWN BRANCH',
        named.length === 4 && /bootTaskVerdict\(/.test(bootSrc),
        named.length === 4 ? 'present / absent / refused / unknown'
                           : 'only ' + named.join(', ') + ' are branched on');

  /*
    AND IT IS THE ABSENT ONE THAT SAYS SO. The chain can be complete and
    still wired to the wrong arm, which is a mutation this file has to
    be able to fail on.
  */
  const guard = bootSrc.lastIndexOf("verdict === 'absent'",
                                    bootSrc.indexOf('no boot task'));
  const between = guard === -1 ? 'x'
    : bootSrc.slice(guard, bootSrc.indexOf('no boot task'));
  check('AND ONLY THE ABSENT ANSWER SAYS THERE IS NO BOOT TASK',
        sawTask.length === 1 && guard !== -1 &&
        !/verdict ===/.test(between.slice("verdict === 'absent'".length)),
        sawTask.length !== 1 ? sawTask.length + ' line(s) say it'
          : guard === -1 ? 'said under some other answer'
          : 'reached from the verdict, not the exit code');

  /*
    AND THE LENT ADDRESS IS NOT A STOP.

    It said THE ADDRESS ABOVE IS LENT BY THE ROUTER, so the link people
    bookmark will break. The link in circulation is a NAME, looked up
    again on every visit, so a changing number does not break it - only
    a bookmark of the number breaks, and the answer to that is to hand
    out the name, which is what the list already leads with.

    A STOP means the system does not work. One that names something
    still working is how a list like this stops being read, and this one
    was sitting above a stale backup, which is real.
  */
  /*
    READ THE CODE, NOT THE PROSE ABOUT IT.

    The first version of this looked for LENT BY THE ROUTER in capitals,
    which is how the COMMENT above the block spells it - the call itself
    says it in lower case. So the only line it ever found was a comment,
    a comment contains no stop(, and the check passed however the call
    was written. Putting the stop() back changed nothing.

    Comments stripped, matched the way the code spells it, and it now
    fails if the sentence is missing altogether - because that sentence
    is the one telling him to hand out the name instead of the number.
  */
  const checkCode = checkSrc.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const lentStops = checkCode.split('\n')
    .filter(function (l) { return /lent by the router/i.test(l); });
  check('A LENT ADDRESS IS A WARNING, NOT A THING THAT STOPS THIS WORKING',
        lentStops.length > 0 &&
        lentStops.every(function (l) { return !/\bstop\(/.test(l); }),
        !lentStops.length ? 'nothing says the number will change at all'
          : lentStops.filter(function (l) { return /\bstop\(/.test(l); })
              .map(function (l) { return l.trim().slice(0, 70); }).join(' | ')
            || 'said as a warning, which is what it is');

  /*
    A STALE BACKUP SAYS WHY, AND THE TWO WHYS WANT OPPOSITE FIXES.

    It said "Older than 36 hours. Run it by hand and read the error" for
    three weeks, while the error sat in the database where backupHealth
    had already read it and this file threw it away.

    A run that FAILED is a broken backup and the message names what
    broke. A run that SUCCEEDED and was never repeated is a backup that
    works and that nothing is starting - running one by hand fixes
    nothing there, it goes stale again tomorrow. Telling someone to run
    it by hand covers one of those and is wrong about the other.
  */
  const STALE = 36;
  const worked = { last: '2026-12-01T06:05:45.606Z', lastOk: true,
                   bytes: 740000, count: 12, stale: true };
  const broke  = { last: '2026-12-01T06:05:45.606Z', lastOk: false,
                   bytes: 0, count: 12, stale: true,
                   message: 'pg_dump: error: password authentication failed' };
  const whyLines = function (h, v) {
    return dc.backupWhy(h, v, STALE).join('\n');
  };

  check('A FAILED BACKUP PRINTS WHAT THE RUN ITSELF RECORDED',
        whyLines(broke, 'present').indexOf(broke.message) !== -1,
        whyLines(broke, 'present').indexOf(broke.message) !== -1
          ? 'the reason, verbatim' : 'thrown away, as it was for three weeks');

  check('  and a failed run reads differently from one nothing repeated',
        /LAST RUN FAILED/.test(whyLines(broke, 'present')) &&
        !/LAST RUN FAILED/.test(whyLines(worked, 'present')) &&
        /SUCCEEDED/.test(whyLines(worked, 'present')),
        'two causes, two sentences');

  /*
    AND THE FIX FOLLOWS THE CAUSE. On a backup that works and is not
    being started, "run it by hand" is not a fix - it is stale again
    tomorrow - so the absent-task answer has to name --install, and the
    working-task answer must not.
  */
  check('NO NIGHTLY TASK IS NAMED AS THE CAUSE, AND SENDS YOU TO --install',
        /NO NIGHTLY TASK/.test(whyLines(worked, 'absent')) &&
        /backup\.js --install/.test(whyLines(worked, 'absent')) &&
        !/--install/.test(whyLines(worked, 'present')),
        /NO NIGHTLY TASK/.test(whyLines(worked, 'absent'))
          ? 'the cause, not just the symptom'
          : 'nobody asks who was meant to start it');

  check('  and a task that DOES exist sends you to its last result instead',
        /does exist/.test(whyLines(worked, 'present')) &&
        /\/v \/fo list/.test(whyLines(worked, 'present')),
        'the scheduler is asked what happened');

  check('  and a window that may not ask says so, rather than guessing',
        /access is denied/i.test(whyLines(worked, 'refused')) &&
        !/NO NIGHTLY TASK/.test(whyLines(worked, 'refused')) &&
        !/--install/.test(whyLines(worked, 'refused')),
        'refused is not read as absent here either');

  /*
    AND ON A MACHINE WITH NO SCHEDULER AT ALL the verdict is '', which
    must add nothing rather than fall into one of the three arms.
  */
  check('  and no verdict at all adds no guess',
        !/NIGHTLY TASK|does exist|access is denied/i.test(whyLines(worked, '')),
        'silent where it cannot know');

  check('A BACKUP THAT HAS NEVER RUN READS AS THAT, NOT AS STALE',
        /not one ever has/.test(whyLines({ last: '', lastOk: false }, 'absent')) &&
        !/Older than/.test(whyLines({ last: '', lastOk: false }, 'absent')),
        'never is not the same as late');

  /*
    AND THE CHECK ACTUALLY USES IT. A perfect diagnosis the caller does
    not print is the state this started in.
  */
  const bkSrc = checkCode.slice(checkCode.indexOf('head(\'BACKUPS\')'));
  check('  and the backup section prints that, not a sentence of its own',
        /backupWhy\(health,/.test(bkSrc) &&
        /'TVL-EAS backup'/.test(bkSrc),
        /backupWhy\(health,/.test(bkSrc) ? 'printed from backupWhy'
                                         : 'written out again somewhere else');

  /*
    THE VERDICT READS ANY TASK NAME. It used to test for TVL-EAS with a
    regex, which is true of "TVL-EAS backup" as well - so a verdict
    about one task would have been reported about the other.
  */
  const nightly = [
    ['present', { ran: true, code: 0,
                  out: 'TaskName          Status\nTVL-EAS backup    Ready\n',
                  err: '' }],
    ['absent',  { ran: true, code: 1, out: '',
                  err: 'ERROR: The system cannot find the file specified.\n' }]
  ].filter(function (v) {
    return dc.bootTaskVerdict(v[1], 'TVL-EAS backup') !== v[0];
  });
  check('AND THE VERDICT ANSWERS FOR WHICHEVER TASK IT WAS ASKED ABOUT',
        nightly.length === 0 &&
        dc.bootTaskVerdict({ ran: true, code: 0, out: 'TVL-EAS   Running\n',
                             err: '' }, 'TVL-EAS backup') === 'unknown',
        nightly.length ? 'read ' + nightly[0][0] + ' wrongly'
          : 'the boot task is not mistaken for the nightly one');


  /*
    AND IT SAYS WHEN THERE IS MORE THAN ONE CARD.

    This machine answers on wi-fi and on ethernet, each with its own
    number from the router, so the number also changes when the cable
    goes in or comes out - it changed between two runs an hour apart.
    That is the strongest argument for the name over the number, and it
    also makes "ask IT for a reservation" wrong as written: it would
    have to be asked for on each card.
  */
  const lentAt = checkSrc.indexOf('lent by the router and will change');
  const lentWarn = lentAt === -1 ? ''
    : checkSrc.slice(Math.max(0, lentAt - 400), lentAt + 2000);
  check('  and it says so when the number can change with the cable too',
        /lan\.length > 1/.test(lentWarn) && /NETWORK CARDS/.test(lentWarn),
        !lentWarn ? 'the warning is not there at all'
          : /lan\.length > 1/.test(lentWarn) ? 'both cards named'
          : 'one card assumed');



  /*
    =========================================================================
     THE SCANNER THE GUARDS ABOVE ARE BUILT ON
    =========================================================================

    Two checks in this file read every test file and look at its string
    literals. They used to find them with a regex, and the regex was
    quadratic on anything it could not close: a quote with no partner
    sends it to the end of the file and then back to start one
    character along.

    It was fine for months and then it was not. The day this file
    passed seventy kilobytes the whole suite stopped producing output
    and sat at a hundred per cent of one core. Nothing said "regex" -
    it looked like a hang, and the first guess was a database lock.

    So the scanner is a state machine now, and these are the cases
    that matter. The last one is the one that bites: a regex literal
    holding an apostrophe is a quote that never closes.
  */
  check('A STRING SCANNER THAT FINDS THE ORDINARY CASES',
        JSON.stringify(stringsIn('a = \'one\'; b = "two";')) ===
          JSON.stringify(["'one'", '"two"']),
        JSON.stringify(stringsIn('a = \'one\'; b = "two";')));
  check('  and a quote escaped inside one does not end it',
        JSON.stringify(stringsIn("x = 'it\\'s here';")) ===
          JSON.stringify(["'it\\'s here'"]),
        JSON.stringify(stringsIn("x = 'it\\'s here';")));
  check('  and a template literal may cross lines, which the others may not',
        stringsIn('q = `SELECT 1\nFROM t`;').length === 1 &&
        stringsIn('q = `SELECT 1\nFROM t`;')[0].indexOf('\n') !== -1);
  /*
    TWO quotes in the comment, not one. With an apostrophe alone,
    taking the comment skip away changes nothing - the lone quote
    finds no partner and is discarded either way, so the check passed
    with the skip removed. A closed pair is the only input that tells
    "comments are skipped" from "comments happen not to parse".
  */
  check('  and a quote inside a comment is not a string',
        stringsIn('/* he said "hi" */ x = 1;').length === 0 &&
        stringsIn('// he said "hi"\nx = 1;').length === 0,
        JSON.stringify(stringsIn('/* he said "hi" */ x = 1;')) + ' ' +
        JSON.stringify(stringsIn('// he said "hi"\nx = 1;')));

  /*
    THE ONE THAT CAUSED IT. /DROP TABLE|it's/ is a lone apostrophe as
    far as a quote-matcher is concerned, and the old regex read from
    there to the end of the file as one enormous string - which both
    hid every real literal after it and made the scan quadratic.
  */
  const withRegex = "const re = /won't/;\nconst sql = 'DROP TABLE team';\n";
  check('A REGEX LITERAL HOLDING AN APOSTROPHE DOES NOT SWALLOW THE FILE',
        stringsIn(withRegex).length === 1 &&
        stringsIn(withRegex)[0] === "'DROP TABLE team'",
        JSON.stringify(stringsIn(withRegex)));

  /*
    AND IT STAYS LINEAR, which is the property that actually broke.
    Half a megabyte of unclosed quotes is the shape that took the old
    one past ten minutes; anything under a second here is a scan that
    walks the input once.
  */
  const nasty = ("const re = /won't/; const s = 'x';\n").repeat(12000);
  const began = Date.now();
  const found = stringsIn(nasty);
  const took = Date.now() - began;
  check('AND IT IS STILL LINEAR ON HALF A MEGABYTE OF THAT',
        took < 1000 && found.length === 12000,
        nasty.length + ' chars in ' + took + 'ms, ' + found.length +
        ' string(s)');

  console.log('');
  console.log('  ' + pass + ' passed, ' + fail + ' failed');
  console.log('');
  process.exit(fail ? 1 : 0);
}


main().catch(function (err) {
  console.error('');
  console.error('  Died: ' + (err && err.stack || err));
  console.error('');
  process.exit(1);
});
