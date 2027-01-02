/**
 * server.js - the TVL-EAS API.
 * ===========================================================================
 *
 * WHAT THIS REPLACES
 *
 * Today your Blogger page asks Apps Script for things through
 * google.script.run, and Apps Script reads the Google Sheet. That round trip
 * is where your four seconds go.
 *
 * This file does the same job over plain HTTP against PostgreSQL. The page
 * will call fetch('.../api/team') instead, and get an answer in about the
 * time it takes to blink.
 *
 * HOW TO RUN IT
 *
 *     cd api
 *     npm install          (once)
 *     npm start
 *
 * Then open http://localhost:3000/api/health in a browser.
 */

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const db = require('./db');
const { hashPassword, verifyPassword, needsRehash } = require('./password');
const { signToken, requireAuth: tokenOk, requireAdmin, requireMaster,
        rankOf, ROLE_RANK } = require('./auth');
/**
 * requireAuth, PLUS: an account that has not chosen its own password yet
 * may do exactly one thing, which is choose one.
 *
 * WHY THIS BECAME NECESSARY. A reset leaves the password as the word
 * 'easuser', the same for everybody, because the master has to read it
 * down a phone - see RESET_PASSWORD in accounts.js. That is only safe
 * while must_change is a LOCK, and it was a label: every boot endpoint
 * reported it, the browser drew a card over the page, and the API went
 * on answering anything that asked. Anybody who knew a colleague's
 * employee ID - they are on the directory and in URLs - could have
 * signed in to a freshly reset account and read the lot.
 *
 * The card was the only thing standing there, and a card is a page.
 *
 * So the check is here, in one place, wrapping the token check that
 * every protected route already uses. Nothing had to be remembered
 * route by route, which is the way this kind of guard usually ends up
 * with a hole in it.
 *
 * WHAT STAYS OPEN is only what the card itself needs: the change
 * itself, and the sign-out that follows it. Everything else answers
 * 403 and says why, so a page that tries anyway gets a sentence it can
 * show rather than a silence.
 */
const OPEN_WHILE_MUST_CHANGE = ['/api/password', '/api/logout'];

async function requireAuth(req, res, next) {
  tokenOk(req, res, async function () {
    try {
      if (OPEN_WHILE_MUST_CHANGE.indexOf(req.path) !== -1) return next();

      /*
        AND THE ROLE IS THE ACCOUNT'S, NOT THE TOKEN'S. A token is signed at
        sign-in and good for the day, so somebody made an admin at ten was
        a viewer until they signed out - on every screen here, because
        every one of them reads req.user. See standingOf.
      */
      const now = await accounts.standingOf(req.user.employeeId);
      if (now.role) req.user.role = now.role;
      if (!now.mustChange) return next();
      return res.status(403).json({
        ok: false,
        mustChange: true,
        error: 'Choose a password of your own before going any further. ' +
               'The one you signed in with was set for you by somebody else.'
      });
    } catch (err) {
      return fail(res, err, 'could not check your account');
    }
  });
}


const obj = require('./objectives');
const objRead = require('./objectives-read');
const objGroup = require('./objective-group');
const objConnect = require('./objective-connect');
const objBook = require('./objective-adopt');
const objWrite = require('./objectives-write');
const objAll = require('./objective-everyone');
const migrations = require('./migrations');
const msgRead = require('./messenger-read');
const msgWrite = require('./messenger-write');
const content = require('./content');
const portalContent = require('./portal-content');
const teamDirectory = require('./team-directory');
const learnWrite = require('./learn-write');
const learnFile = require('./learn-file');
const leave = require('./leave');
const leaveStore = require('./leave-store');
const attendance = require('./attendance');
const kpiRead = require('./kpi-read');
const backup = require('./backup');
const work = require('./work');
const uploads = require('./uploads');
const kpi2Read = require('./kpi2-read');
// For /api/uploads/boot, which hands the browser the column lists and the
// patterns it parses a dropped .xlsx with. Taken from the modules the insert
// statements are built from, so client and server cannot disagree.
const merge = require('./ticket-merge');
const kpi = require('./kpi');
const kpi2 = require('./kpi2');
const roster = require('./roster');
const accounts = require('./accounts');
const kpiConfig = require('./kpi-config');
const settings = require('./settings');
const signup = require('./signup');
const service = require('./service-levels');
const photos = require('./photos');

const app = express();
const PORT = Number(process.env.PORT || 3000);

/*
  WHAT THE SHELL'S BRAND BLOCK SAYS, from CONFIG.APP_NAME and
  CONFIG.APP_VERSION in Config.gs, where the comment reads "Bump
  APP_VERSION when you deploy something meaningful."

  In .env rather than in a file here, because that is the Node equivalent of
  the same instruction: the deployment sets it, so bumping it is part of
  deploying rather than part of editing the source. The defaults are the
  values Config.gs carries today, so forgetting to set them says something
  true rather than nothing.
*/
/*
  HOW MANY CORRECTIONS THE TIMELINE SHOWS.             [Objective.gs:148]

  A milestone's row keeps twenty, so a correction is never lost. Eight are
  sent, because the other twelve were going out for all twenty-nine
  milestones on every page load and being shown on none of them.
*/
const OBJ_HISTORY_SHOWN = 8;

/*
  'October 2026 to March 2027', DERIVED AND NOT TYPED.

  Config.gs carries it as a written string beside PERIOD_START and
  PERIOD_END, which is two statements of one fact: move the period and the
  heading goes on naming the old one until somebody notices. Here the two
  dates are the setting - api/objectives.js reads them from OBJ_PERIOD_START
  and OBJ_PERIOD_END - and the sentence is worked out from them, so there
  is nothing to keep in step.
*/
const OBJ_MONTH_NAMES = ['January', 'February', 'March', 'April', 'May',
  'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function periodLabelOf(from, to) {
  const say = function (p) {
    const bits = String(p || '').split('-');
    const m = Number(bits[1]);
    return (m ? OBJ_MONTH_NAMES[m - 1] + ' ' : '') + (bits[0] || '');
  };
  const a = say(from);
  const b = say(to);
  return a && b ? a + ' to ' + b : (a || b);
}

const PERIOD_LABEL = periodLabelOf(obj.PERIOD_START, obj.PERIOD_END);

const APP_NAME = process.env.APP_NAME || 'TVL-EAS Database';
const APP_VERSION = process.env.APP_VERSION || 'v0.1';


// ---------------------------------------------------------------------------
// CORS - the thing that will confuse you later if it is not set up now.
// ---------------------------------------------------------------------------
/*
  Your page is served from tvl-eas.blogspot.com. This API answers from a
  different address. Browsers refuse to let a page read a response from
  another origin unless that origin says it is allowed - the Same-Origin
  Policy. The refusal happens in the BROWSER, so your server log shows a
  perfectly normal 200 while the page shows nothing and the console says
  something about Access-Control-Allow-Origin. People lose afternoons to it.

  ALLOWED_ORIGINS is a comma-separated list in .env. It is a list and not '*'
  on purpose: '*' lets any website on the internet read your directory.
*/
const ALLOWED = String(process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(function (s) { return s.trim(); })
  .filter(Boolean);


/**
 * Is this request going back to the address it was served from.
 *
 * THIS IS THE ONE THAT WAS MISSING, AND IT COST A WORKING SYSTEM.
 *
 * A browser sends no Origin header when it NAVIGATES to a page, but it does
 * send one on a POST even when the POST goes straight back to the page's own
 * address. So a list of allowed origins that names localhost and nothing
 * else behaves like this on a machine other people can reach:
 *
 *   open http://tvl-eas-0004:3000/kpi1.html   GET, no Origin, works
 *   sign in on that page                      POST, Origin is
 *                                             http://tvl-eas-0004:3000,
 *                                             not in the list, refused
 *
 * The page loads and nothing on it works. Every colleague on the floor would
 * have seen the screen come up and then a bare 500 on sign-in, which reads
 * as "this system is broken" rather than "that address is not on a list".
 *
 * A request whose Origin is the server's own Host is not cross-site at all -
 * the Same-Origin Policy is not even in play - so it is allowed whatever the
 * list says, and ALLOWED_ORIGINS goes back to meaning what it is for: OTHER
 * sites, like the Blogger pages.
 *
 * Compared on host AND port, because http://localhost:3000 and
 * http://localhost:4000 are different origins to a browser and have to be
 * different origins here.
 */
function sameOrigin(origin, host) {
  if (!origin || !host) return false;
  try {
    return new URL(origin).host.toLowerCase() === String(host).trim().toLowerCase();
  } catch (e) {
    return false;
  }
}


/*
  The request-aware form of cors, because the plain `origin` callback is
  handed the Origin and nothing else - and the question being asked here is
  whether the Origin matches THIS request's Host, which needs both.
*/
app.use(cors(function (req, done) {
  const origin = req.headers.origin;

  // No origin: curl, Postman, or the browser's own address bar. Allowed -
  // these are not cross-site requests and there is no cookie to steal.
  if (!origin) return done(null, { origin: true });

  // The server's own pages, at whatever address they were opened on.
  if (sameOrigin(origin, req.headers.host)) return done(null, { origin: true });

  // Another site, named in .env. Today that is the Blogger portal.
  if (ALLOWED.indexOf(origin) !== -1) return done(null, { origin: true });

  /*
    REFUSED BY SAYING NOTHING, NOT BY FAILING.

    This used to be `done(new Error(...))`, which express turns into a 500 -
    so the SERVER reported a fault for something the server did perfectly.
    Answering with no Access-Control-Allow-Origin header is the refusal the
    comment above describes: the browser blocks the page from reading the
    response, says so plainly in its console, and a JSON POST never even
    gets past the preflight.
  */
  return done(null, { origin: false });
}));

/*
  ONE ROUTE GETS A BIGGER BODY, AND IT HAS TO BE SET UP BEFORE THE REST.

  express.json() below defaults to 100KB, which is right for everything in
  this API: a sign-in, a message, a tick on an objective. A batch of ticket
  rows is a different kind of object - 500 rows of 29 cells, some of them
  ticket bodies - and runs to a few megabytes.

  WHY IT IS HERE AND NOT ON THE ROUTE. Middleware runs in the order it is
  registered, so the 100KB parser below would reach a ticket batch first and
  reject it with 413 before a bigger parser on the route ever ran. Declared
  first, this one consumes the body, and body-parser skips a request whose
  body is already parsed - so the general rule below applies to everything
  except this one path, which is what was wanted.

  WHY requireAuth IS IN FRONT OF THE PARSER. Otherwise a stranger could post
  8MB to this path and have the server parse all of it before finding out
  they are not allowed to. The token is in a header, so it can be checked
  without reading the body at all. The route repeats both guards: a route
  that looks unguarded while its protection lives forty lines away in a
  use() is how an endpoint quietly loses it.

  8MB is roughly 2,000 rows. The browser sends smaller batches than that -
  the point of batching is progress on screen, not filling a request - so
  this is headroom, not a target.
*/
['/api/uploads/tickets', '/api/uploads/feedback'].forEach(function (path) {
  app.use(path,
          function (req, res, next) { requireAuth(req, res, next); },
          function (req, res, next) { requireAdmin(req, res, next); },
          express.json({ limit: '8mb' }));
});

/*
  AND THE TWO THAT CARRY SCREENSHOTS, for the same reason and with the
  same ordering rule.

  A message may carry three images of three megabytes each [CHAT_MAX_IMAGE
  and CHAT_MAX_IMAGES, messenger-write.js]. base64 adds a third, so a full
  line is about twelve megabytes of JSON - a hundred and twenty times what
  the default parser accepts.

  WITHOUT THIS THE WHOLE FEATURE IS UNREACHABLE and fails in the worst
  way: anything bigger than about seventy-five kilobytes - which is to say
  any real screenshot - is refused by the parser with a bare 413 before
  prepareChatImages runs, so the careful "could not be attached" wording
  never happens and the sender sees a raw error with no idea what to do
  about it. A phone screenshot is two megabytes.

  SEPARATE FROM THE UPLOAD ROUTES ABOVE because the guards differ: anybody
  signed in may send a message, while only an admin may reply. Putting
  requireAdmin in front of /api/messages/send would lock every colleague
  out of the messenger.
*/
app.use('/api/messages/send',
        function (req, res, next) { requireAuth(req, res, next); },
        express.json({ limit: '14mb' }));
app.use('/api/messages/reply',
        function (req, res, next) { requireAuth(req, res, next); },
        function (req, res, next) { requireAdmin(req, res, next); },
        express.json({ limit: '14mb' }));

/*
  AND THE ONE THAT CARRIES A PIECE OF AN ATTACHMENT, for the same reason.

  knUpload sends a file in KNOWLEDGE_CHUNK pieces, which is four
  megabytes; base64 makes that about 5.4, and the default parser stops at
  a hundred kilobytes. Without this line every attachment fails with a
  bare 413 before the careful "did not attach" wording in knPost can run -
  the same failure the screenshot routes above were given their own limit
  to avoid.

  requireAuth only. Anybody signed in may post a share, so anybody signed
  in may attach to one; whether it is THEIR share is checked in
  addKnowledgeChunk, where the answer is in the database.
*/
app.use('/api/knowledge/chunk',
        function (req, res, next) { requireAuth(req, res, next); },
        express.json({ limit: '8mb' }));

/* And a piece of what is attached to a project, which anybody may do. */
app.use('/api/work/chunk',
        function (req, res, next) { requireAuth(req, res, next); },
        express.json({ limit: '8mb' }));

/* A piece of a library document, for the same reason. Admins only. */
app.use('/api/learn/chunk',
        function (req, res, next) { requireAuth(req, res, next); },
        function (req, res, next) { requireAdmin(req, res, next); },
        express.json({ limit: '8mb' }));

/*
  AND THE SAME FOR RECORDING LEAVE, which carries an optional attachment
  in the body rather than in a second request - see the note in
  leave-store.js add() for why it is one request and not two.

  8mb of JSON for a 5mb file: base64 is four bytes for every three, so a
  file at the limit arrives as about 6.7mb, and the rest is headroom for
  the remarks and a long directory name. The 5mb limit itself is enforced
  in leave-store.js and again by a CHECK in db/27-leave-file.sql - this
  number only has to be comfortably larger than that, because a body
  refused HERE is refused by Express with an HTML error page and no
  sentence anybody can act on.
*/
app.use('/api/leave/add',
        function (req, res, next) { requireAuth(req, res, next); },
        express.json({ limit: '8mb' }));

/*
  AND THE MONTH-END CROSSCHECK, which carries the whole attendance export
  as text. Thirty-six rows is about 11 KB, but the same export for the
  whole company would be a hundred times that and still want to be read
  rather than refused by Express with an HTML error page.
*/
app.use('/api/leave/crosscheck',
        function (req, res, next) { requireAuth(req, res, next); },
        express.json({ limit: '8mb' }));

/*
  AND THE OBJECTIVE WORKBOOK, which carries the whole Unique Roles sheet
  as text. Ninety-six rows of descriptions and t-codes is about 60 KB -
  under the parser's default hundred, but not by much, and a sheet that
  grows past it would be refused by Express with an HTML error page and
  no sentence anybody could act on. The room costs nothing until it is
  used.
*/
app.use('/api/objectives/book',
        function (req, res, next) { requireAuth(req, res, next); },
        function (req, res, next) { requireAdmin(req, res, next); },
        express.json({ limit: '8mb' }));

app.use(express.json());

/*
  WHERE THE ROOT GOES.

  Every screen is a file of its own now, which leaves the question the
  single-page original never had to answer: what is at `/`? App.html answers
  it already, in homeView():

      return document.getElementById('view-home') ? 'home' : 'kpi1';

  The portal is where Home lives, and the portal is not ported yet - so the
  dashboard is where you land, which is exactly what that line says to do
  when there is no portal. 302 rather than serving the file at `/`, so the
  address bar tells the truth about which screen is open and a reload or a
  bookmark comes back to it.
*/
app.get('/', function (req, res) { res.redirect(302, '/kpi1.html'); });

/*
  Serves api/public as plain files, so http://localhost:3000/demo.html works.
  Only for the test page - the real portal stays on Blogger.
*/
app.use(express.static(require('path').join(__dirname, 'public')));

/*
  THE TWO BROWSER LIBRARIES: OURS IF WE HAVE THEM, THE CDN IF WE DO NOT.

  Four screens need a library from the internet - Chart.js for the three
  chart screens, SheetJS for reading a dropped .xlsx. On a company network
  that is a bet, and losing it is ugly: Chart.js blocked means both chart
  cards on KPI 1 render as empty white boxes with their headings still on
  them, which does not look like a blocked download. It looks like a screen
  with no data.

  So every page asks THIS server for them - `src="vendor/chart.umd.min.js"`
  - and there are two ways that is answered:

    the file is in public/vendor    express.static above served it and this
                                    route never runs. No internet needed.

    it is not there                 302 to the CDN, which is exactly what
                                    the pages did before any of this.

  `node vendor.js` is what puts the files there. Until it has been run, or
  if it failed, nothing is broken - the pages keep working the way they
  always did. That is the point of doing it this way round rather than with
  a fallback written into each page: one address in the HTML, one place that
  decides, and no screen that can half-load.

  ONLY THE TWO KNOWN NAMES. Built from vendor.js's own list so the two
  cannot drift, and so this cannot be talked into redirecting anywhere
  else - `/vendor/../../etc/passwd` is not in the list, so it 404s.
*/
const VENDOR_CDN = Object.create(null);
require('./vendor').WANTED.forEach(function (w) { VENDOR_CDN[w.name] = w.url; });

app.get('/vendor/:file', function (req, res) {
  const url = VENDOR_CDN[req.params.file];
  if (!url) return res.status(404).end();
  /*
    302 and not 301. A permanent redirect is cached by the browser forever,
    so the day vendor.js finally runs, every machine that saw the 301 would
    carry on going to the CDN and nobody could tell why.
  */
  res.redirect(302, url);
});


// ---------------------------------------------------------------------------
// Timing, so the speed is a number and not an impression.
// ---------------------------------------------------------------------------
app.use(function (req, res, next) {
  // Asked every few seconds by every open Everyone tab. A line for each
  // would bury the ones that matter.
  if (req.path === '/api/objectives/stamp' ||
      req.path === '/api/messages/stamp' ||
      req.path === '/api/version') return next();

  const started = Date.now();
  res.on('finish', function () {
    console.log('[api] ' + res.statusCode + '  ' + (Date.now() - started) +
                'ms  ' + req.method + ' ' + req.originalUrl);
  });
  next();
});


// ---------------------------------------------------------------------------
// GET /api/version - which pages these are. dialog.js asks, on every screen,
// and loads the page again when the answer is no longer the one it had.
// ---------------------------------------------------------------------------
/*
  WORKED OUT ONCE, WHEN THE SERVER STARTS. An update is saved one file at a
  time and is only whole when the server has been started again, so that is
  when open pages are told. It is made of what is in the files, so starting
  the same version again tells nobody anything.
*/
const PAGES_VERSION = (function () {
  const fs = require('fs');
  const dir = require('path').join(__dirname, 'public');
  const sum = require('crypto').createHash('sha256');
  fs.readdirSync(dir).sort().forEach(function (name) {
    if (!/\.(html|js|css)$/.test(name)) return;
    sum.update(name).update(fs.readFileSync(require('path').join(dir, name)));
  });
  return sum.digest('hex').slice(0, 16);
}());

app.get('/api/version', function (req, res) {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, version: PAGES_VERSION });
});


// ---------------------------------------------------------------------------
// GET /api/health - is the server up, and can it reach the database?
// ---------------------------------------------------------------------------
/*
  Two separate questions, and the distinction matters when something breaks.
  "The server is up but the database is unreachable" and "nothing is
  listening at all" look identical from a browser and need completely
  different fixes.
*/
app.get('/api/health', async function (req, res) {
  const dbUp = await db.ping();
  res.status(dbUp ? 200 : 503).json({
    ok: dbUp,
    service: 'tvl-eas-api',
    database: dbUp ? 'connected' : 'unreachable',
    time: new Date().toISOString()
  });
});


// ---------------------------------------------------------------------------
// POST /api/login
// ---------------------------------------------------------------------------
/*
  SLOWING DOWN GUESSING.

  This endpoint is reachable by anybody. Without a limit, a script can try
  thousands of passwords a minute against a known employee ID, and employee
  IDs are not secret - they are printed on the badges.

  The counter is per employee ID and lives in memory, which has two honest
  limitations: it resets when the server restarts, and it is not shared if
  the API ever runs as more than one process. For 36 people on one small
  host that is the right amount of machinery. A shared store (Redis) is the
  answer when either of those stops being true, and not before.
*/
const MAX_TRIES   = 8;
const LOCK_MS     = 10 * 60 * 1000;      // ten minutes
const attempts    = new Map();           // employeeId -> { n, until }

function lockedFor(id) {
  const rec = attempts.get(id);
  if (!rec || !rec.until) return 0;
  const left = rec.until - Date.now();
  if (left <= 0) { attempts.delete(id); return 0; }
  return left;
}

function noteFailure(id) {
  const rec = attempts.get(id) || { n: 0, until: 0 };
  rec.n += 1;
  if (rec.n >= MAX_TRIES) { rec.until = Date.now() + LOCK_MS; rec.n = 0; }
  attempts.set(id, rec);
}

/*
  Keeps the Map from growing without limit. Every failed ID would otherwise
  stay for the life of the process, and the IDs are supplied by the caller -
  so a script could add millions of them and exhaust memory. A sweep every
  fifteen minutes drops anything no longer locked.

  unref() lets Node exit even though this timer is pending; without it the
  process would never quit on its own.
*/
setInterval(function () {
  const now = Date.now();
  attempts.forEach(function (rec, id) {
    if (!rec.until || rec.until < now) attempts.delete(id);
  });
}, 15 * 60 * 1000).unref();


app.post('/api/login', async function (req, res) {
  try {
    const employeeId = String((req.body && req.body.employee_id) || '').trim();
    const password   = String((req.body && req.body.password)    || '');

    if (!employeeId || !password) {
      return res.status(400).json({ ok: false,
                                    error: 'employee ID and password are both required' });
    }

    const waitMs = lockedFor(employeeId);
    if (waitMs) {
      return res.status(429).json({
        ok: false,
        error: 'too many attempts - try again in ' +
               Math.ceil(waitMs / 60000) + ' minute(s)' });
    }

    const rows = await db.query(
      `SELECT a.employee_id, a.password_hash, a.role, a.must_change,
              COALESCE(NULLIF(a.full_name, ''), t.full_name, '') AS full_name
         FROM account a JOIN team t ON t.employee_id = a.employee_id
        WHERE a.employee_id = $1`, [employeeId]);

    /*
      ONE MESSAGE FOR BOTH FAILURES, and it matters.

      "No such employee" and "wrong password" are different facts, and
      saying which is which hands an attacker a list of valid IDs to
      concentrate on. Both answers are the same sentence and the same
      status code.

      The timing is the other half of that. Returning early when there is
      no account would answer in 2ms, while a real account costs ~200ms
      hashing - and that difference alone tells them the ID is real. So a
      missing account still runs a hash, against a throwaway value, to
      spend about the same time.
    */
    if (!rows.length) {
      verifyPassword(password, hashPassword('not-a-real-account-placeholder'));
      noteFailure(employeeId);
      return res.status(401).json({ ok: false, error: 'wrong employee ID or password' });
    }

    const acct = rows[0];
    if (!verifyPassword(password, acct.password_hash)) {
      noteFailure(employeeId);
      return res.status(401).json({ ok: false, error: 'wrong employee ID or password' });
    }

    attempts.delete(employeeId);   // a good sign-in clears the count

    /*
      The only moment the plain password exists on the server is right
      here, so this is the only moment an old hash can be upgraded to the
      current cost. Done quietly; the person notices nothing.
    */
    if (needsRehash(acct.password_hash)) {
      try {
        await db.query('UPDATE account SET password_hash = $1 WHERE employee_id = $2',
                       [hashPassword(password), employeeId]);
      } catch (e) {
        console.error('[api] rehash failed for ' + employeeId + ': ' + e.message);
      }
    }

    /*
      THE CLOCK, THE COUNTER AND THE LOG ROW, in one place.

      This used to be a bare UPDATE of last_login_at. last_login_at alone
      says WHEN somebody signed in and never HOW OFTEN, so an account used
      once out of curiosity in March looked exactly like one used daily -
      and the Accounts screen is where somebody decides whether a login is
      still needed. The log row is the other half: without it the sign-in
      log has nothing in it but the events a master causes.
    */
    // On a password somebody else set they are not in yet: nothing opens until
    // they choose their own, and that is when they have signed in.
    if (acct.must_change) {
      await accounts.logAuth(acct.employee_id, 'DEFAULT', acct.role, '');
    } else {
      await accounts.noteSignIn(acct.employee_id, acct.role);
    }

    res.json({
      ok: true,
      token: signToken(acct.employee_id, acct.role),
      /*
        must_change TRAVELS WITH THE SIGN-IN, because the screen has to know
        before it shows anything else. It is set by a reset and by an
        invitation, and it means the password they just used is one somebody
        else chose and handed to them. Auth.gs takes them straight to the
        card that sets their own; so does this.
      */
      mustChange: Boolean(acct.must_change),
      user: { employee_id: acct.employee_id, full_name: acct.full_name,
              role: acct.role, must_change: Boolean(acct.must_change) }
    });

  } catch (err) {
    fail(res, err, 'could not sign you in');
  }
});


// ---------------------------------------------------------------------------
// GET and POST /api/ribbon - the ribbon on the portal's Home.
// ---------------------------------------------------------------------------
/* ANY LOGIN MAY CHANGE IT, which is what was asked for to begin with. */
app.get('/api/ribbon', requireAuth, async function (req, res) {
  try {
    res.json({ ok: true, ribbon: await settings.ribbon(),
               kinds: settings.RIBBONS });
  } catch (err) {
    fail(res, err, 'could not read the ribbon');
  }
});

app.post('/api/ribbon', requireAuth, async function (req, res) {
  try {
    const b = req.body || {};
    const wrong = await settings.setRibbon(b.kind, b.text,
                                           req.user.employeeId);
    if (wrong) { res.status(400).json({ ok: false, error: wrong }); return; }
    res.json({ ok: true, ribbon: await settings.ribbon() });
  } catch (err) {
    fail(res, err, 'could not save the ribbon');
  }
});


// ---------------------------------------------------------------------------
// GET /api/signups - whether anybody may create their own login.
// ---------------------------------------------------------------------------
/*
  Ported from signupsAreOpen [Auth.gs:689], which exists for exactly this:
  "the same, for a page that has nobody signed in yet."

  NO TOKEN, AND IT MUST NOT HAVE ONE. The sign-in card asks this before
  anybody has signed in, to decide whether to offer "First time here?" at
  all - the original hides that line rather than letting it say no, because
  "a button that only ever says no is worse than no button."

  IT ANSWERS ONE BOOLEAN AND NOTHING ELSE. Who the masters are, how many
  accounts exist and who has not signed up yet are all things the Accounts
  screen shows to a master; none of them belongs in an answer served to
  anybody who asks.
*/
app.get('/api/signups', async function (req, res) {
  try {
    res.json({ ok: true, open: await settings.signupsOpen() });
  } catch (err) {
    fail(res, err, 'could not check whether new logins are open');
  }
});


// ---------------------------------------------------------------------------
// POST /api/signups - open or close the door. MASTER ONLY.
// ---------------------------------------------------------------------------
/*
  Ported from masterSetSignups [Auth.gs:694].

  MASTER AND NOT ADMIN, as in the original. An admin can already reset a
  password and invite an employee ID; what they cannot do is change who is
  allowed to exist on this system without being invited at all.
*/
app.post('/api/signups', requireAuth, requireMaster,
  async function (req, res) {
    try {
      const want = Boolean(req.body && req.body.open);
      const now = await settings.setSignups(want, req.user.employeeId);
      // The auth log is where "who opened the door, and when" is answered
      // later. app_setting holds the current state; this holds the history.
      await accounts.logAuth('-', 'SIGNUPS', 'MASTER',
                             (now ? 'opened' : 'closed') + ' by ' +
                             req.user.employeeId);
      res.json({ ok: true, open: now });
    } catch (err) {
      fail(res, err, 'could not change that');
    }
  });


// ---------------------------------------------------------------------------
// POST /api/signup - somebody creating their own login.
// ---------------------------------------------------------------------------
/*
  Ported from createAccount [Auth.gs:711]. NO TOKEN, BY DESIGN - the person
  has no session and no password yet. Everything that guards it is in
  api/signup.js, which says what and why.

  IT ANSWERS 200 WITH ok:false ON A REFUSAL rather than a 4xx, and that is
  not laziness. Every refusal here is a sentence the person has to read and
  act on - the door is closed, that ID is already taken, you are not in the
  directory, your password is too short - and the page prints
  `message` from the body. A 400 would have the shell's generic error
  handler speak over the top of it with "the server answered 400".
*/
app.post('/api/signup', async function (req, res) {
  try {
    const b = req.body || {};
    res.json(await signup.createAccount(b.employee_id, b.full_name,
                                        b.email, b.password));
  } catch (err) {
    fail(res, err, 'could not create that login');
  }
});


// ---------------------------------------------------------------------------
// GET /api/me - who the current token says you are.
// ---------------------------------------------------------------------------
// The page uses this on load to find out whether its stored token is still
// good, without having to ask for the password again.
app.get('/api/me', requireAuth, async function (req, res) {
  try {
    const rows = await db.query(
      `SELECT t.employee_id, t.full_name, t.designation, t.sub_department,
              a.role, a.last_login_at
         FROM team t JOIN account a ON a.employee_id = t.employee_id
        WHERE t.employee_id = $1`, [req.user.employeeId]);

    if (!rows.length) {
      // The token is valid but the account has gone since it was issued.
      return res.status(401).json({ ok: false, error: 'account no longer exists' });
    }
    res.json({ ok: true, user: rows[0] });
  } catch (err) {
    fail(res, err, 'could not read your account');
  }
});


// ---------------------------------------------------------------------------
// GET /api/team - the directory, with role and live presence.
// ---------------------------------------------------------------------------
/*
  THIS IS QUERY 4 FROM 02-queries.sql, UNCHANGED.

  That is the point worth noticing. You wrote it in pgAdmin, saw it work,
  and now it is the endpoint. The join and the staleness rule live here, on
  the server, in one place - not split between the server and the browser
  the way the Apps Script version was. That split is where your grey-dot bug
  came from.

  PRESENCE_WINDOW is minutes of silence before somebody counts as offline.
  It is a setting rather than a number buried in the SQL, because you will
  want to change it once you see it working with real people.
*/
const TEAM_SQL = `
  SELECT t.employee_id,
         t.full_name,
         t.designation,
         t.module,
         t.sub_department,
         t.office,
         t.extension,
         t.is_head,
         COALESCE(a.role, '-') AS role,
         CASE
           WHEN p.seen_at IS NULL                                     THEN 'OFFLINE'
           WHEN p.seen_at > now() - ($1 || ' minutes')::interval      THEN p.state
           ELSE                                                            'OFFLINE'
         END AS presence
  FROM       team     t
  LEFT JOIN  account  a ON a.employee_id = t.employee_id
  LEFT JOIN  presence p ON p.employee_id = t.employee_id
  ORDER BY   t.sub_department, t.full_name
`;

app.get('/api/team', requireAuth, async function (req, res) {
  try {
    const minutes = String(Number(process.env.PRESENCE_WINDOW_MINUTES) || 8);
    const rows = await db.query(TEAM_SQL, [minutes]);
    res.json({ ok: true, count: rows.length, team: rows });
  } catch (err) {
    fail(res, err, 'could not read the directory');
  }
});


// ---------------------------------------------------------------------------
// GET /api/team/:id - one person.
// ---------------------------------------------------------------------------
app.get('/api/team/:id', requireAuth, async function (req, res) {
  try {
    // req.params.id came from the URL, which means it came from a stranger.
    // It goes in as $1 and never into the SQL text. See the note in db.js.
    const rows = await db.query(
      'SELECT * FROM team WHERE employee_id = $1', [req.params.id]);

    if (!rows.length) {
      return res.status(404).json({ ok: false, error: 'no such employee' });
    }
    res.json({ ok: true, person: rows[0] });
  } catch (err) {
    fail(res, err, 'could not read that person');
  }
});


// ---------------------------------------------------------------------------
// GET /api/sections - the counting query.
// ---------------------------------------------------------------------------
app.get('/api/sections', requireAuth, async function (req, res) {
  try {
    /*
      THE ::int CASTS ARE NOT DECORATION. Read this one.

      COUNT() in PostgreSQL returns bigint - a 64-bit integer. JavaScript
      numbers cannot hold every 64-bit integer exactly, so node-postgres
      refuses to guess and hands bigint back as a STRING. Without the casts
      this endpoint returns

          { "people": "2", "heads": "1" }

      and the first thing anybody writes - people + 1 - produces "21".
      Worse, it sorts wrongly: "10" < "9" as text. The bug appears weeks
      later in a chart nobody can explain.

      ::int tells PostgreSQL to send a 32-bit integer instead, which fits in
      a JavaScript number exactly, so it arrives as 2. Safe here - these are
      counts of people, not of rows in a billion-row table.
    */
    const rows = await db.query(`
      SELECT t.sub_department                          AS section,
             COUNT(*)::int                             AS people,
             COUNT(a.employee_id)::int                 AS with_login,
             (COUNT(*) FILTER (WHERE t.is_head))::int  AS heads
      FROM       team    t
      LEFT JOIN  account a ON a.employee_id = t.employee_id
      GROUP BY   t.sub_department
      ORDER BY   people DESC
    `);
    res.json({ ok: true, sections: rows });
  } catch (err) {
    fail(res, err, 'could not count the sections');
  }
});


// ===========================================================================
// PRESENCE - who is at their desk right now.
// ===========================================================================
/*
  A FAITHFUL PORT OF src/Presence.gs. The three decisions below were made on
  purpose over there and are repeated here deliberately, because each one is
  easy to lose by accident when the storage changes.

  1. THREE STATES, TWO OF THEM STORED.
       ACTIVE   signed in, page open, has not said otherwise
       AWAY     signed in, but said "not at my desk"
       OFFLINE  never written down - it is what a stale row looks like

     A shut laptop sends nothing. There is no event for it. The only honest
     way to show somebody as gone is for the thing that said they were here
     to stop being true on its own.

  2. EIGHT MINUTES, BECAUSE THE PAGE BEATS EVERY THREE.
     Two missed beats of slack: bad wifi does not blink somebody off the
     page, but a closed laptop is gone inside ten minutes.

  3. NO HISTORY. THIS ONE MATTERS MOST.
     Presence.gs chose CacheService partly so that nothing accumulates:

       "A spreadsheet tab would quietly become a record of when each of
        thirty-seven people was at their desk, day after day, and that is a
        different product from the one that was asked for - one nobody
        consented to and somebody would eventually read."

     A database table does NOT forget by itself, so the forgetting has to be
     written in. presenceSweep() below deletes anything past the old
     CacheService TTL, which is what keeps this a live view and not an
     attendance log. Do not remove it, and do not add an INSERT-per-beat
     "history" table - that would be the product nobody agreed to.
*/
const PRESENCE_WINDOW_MIN = Number(process.env.PRESENCE_WINDOW_MINUTES) || 8;

// Presence.gs: PRESENCE_ENTRY_TTL = 1800. The row outlives the freshness
// window on purpose - the window decides what a row MEANS, the TTL decides
// how long it exists at all. Keeping both means a slow poll degrades into
// "stale, so offline" rather than into a row that vanished mid-read.
const PRESENCE_ROW_TTL_MIN = 30;

/*
  Deletes rows nothing can read any more. Called on each beat, which is a
  write already, so it costs one extra statement every three minutes per
  person rather than one per page poll.
*/
async function presenceSweep() {
  try {
    await db.query(
      "DELETE FROM presence WHERE seen_at < now() - ($1 || ' minutes')::interval",
      [String(PRESENCE_ROW_TTL_MIN)]);
  } catch (e) {
    console.error('[api] presence sweep failed: ' + e.message);
  }
}


// ---------------------------------------------------------------------------
// POST /api/presence/tick - the heartbeat.
// ---------------------------------------------------------------------------
/*
  WHOSE STATE THIS SETS IS NOT A PARAMETER, and that is the whole security
  of it. It comes from the token and nowhere else. Presence.gs says it
  plainly: an endpoint that took an employee ID would be a button for
  marking a colleague away from the other side of the building.

  The only thing the caller may say about themselves is the away flag.

  It returns the caller's own state and NOTHING ELSE. Painting the other
  thirty-five dots is a separate call, made only by the page that draws
  them - most of the time this beats from a screen with no dots on it.
*/
app.post('/api/presence/tick', requireAuth, async function (req, res) {
  try {
    const away = Boolean(req.body && req.body.away);
    const state = away ? 'AWAY' : 'ACTIVE';

    /*
      A BEAT FROM SOMEBODY WHO IS NOT IN THE DIRECTORY IS NOT AN ERROR.

      presence.employee_id REFERENCES team(employee_id), which is right -
      a dot has to belong to a card - and a plain INSERT therefore FAILED
      for anybody with a login and no directory row. That is a real person:
      HR issues the login before somebody's row is pasted into the TEAM
      tab, and it is also every test and service account.

      What that failure looked like is worth recording, because nothing
      about it said "foreign key". The browser posts a beat the moment it
      signs in and every three minutes after, so such a person got a 500 on
      every page of the portal, for ever, with the server log filling up -
      and the page showed nothing wrong at all, because presenceBeat()
      swallows a failed beat on purpose ("a dropped beat costs one dot for
      a few minutes").

      SELECT ... WHERE EXISTS stores the beat for anybody who has a card
      and quietly stores nothing for anybody who has not. Zero rows, 200,
      no error path - the rule is in the SQL rather than in a catch block
      guessing at error codes.
    */
    const wrote = await db.query(
      `INSERT INTO presence (employee_id, state, seen_at)
       SELECT $1, $2, now()
        WHERE EXISTS (SELECT 1 FROM team WHERE employee_id = $1)
       ON CONFLICT (employee_id) DO UPDATE
         SET state = EXCLUDED.state, seen_at = EXCLUDED.seen_at
       RETURNING employee_id`,
      [req.user.employeeId, state]);

    await presenceSweep();

    /*
      `me` IS WHAT THE CALLER ASKED FOR EITHER WAY, and deliberately so.
      The browser paints its own dot from this, and somebody with no
      directory row pressing Away should still see their own button change:
      their state is simply nobody else's business, because there is no
      card of theirs for it to appear on. `stored` says which happened, for
      anybody who wants to know.
    */
    res.json({ ok: true, me: state, stored: wrote.length > 0 });
  } catch (err) {
    fail(res, err, 'could not record your presence');
  }
});


// ---------------------------------------------------------------------------
// POST /api/presence/clear - signing out takes the dot off now.
// ---------------------------------------------------------------------------
/*
  Without this, the one person who tidies up after themselves looks exactly
  like the one who walked away mid-session - which is the distinction the
  whole feature exists to draw.
*/
app.post('/api/presence/clear', requireAuth, async function (req, res) {
  try {
    await db.query('DELETE FROM presence WHERE employee_id = $1',
                   [req.user.employeeId]);
    res.json({ ok: true, me: 'OFFLINE' });
  } catch (err) {
    fail(res, err, 'could not clear your presence');
  }
});


// ---------------------------------------------------------------------------
// GET /api/presence - everybody's state, keyed the way the cards ask.
// ---------------------------------------------------------------------------
/*
  Returns { "20536723": "ACTIVE", "Someone With No ID": "OFFLINE", ... }

  THE KEY IS THE EMPLOYEE ID, OR THE NAME WHEN THERE IS NO ID. That is
  presenceIdOf() in Presence.gs, and both sides take it from the same query
  so there is nothing to normalise - the string the server emits is
  character-for-character the string the card looks up.

  Everybody in the directory appears, including the offline ones. A card
  with no entry would have to guess, and guessing is how a dot ends up grey
  beside somebody sitting at their desk.

  Guarded, though it discloses little next to the directory itself: nothing
  about the team is public, and "mild" is not a category this project has.
*/
app.get('/api/presence', requireAuth, async function (req, res) {
  try {
    const rows = await db.query(`
      SELECT COALESCE(t.employee_id, t.full_name) AS id,
             CASE
               WHEN p.seen_at IS NULL                                THEN 'OFFLINE'
               WHEN p.seen_at > now() - ($1 || ' minutes')::interval THEN p.state
               ELSE                                                       'OFFLINE'
             END AS state
        FROM      team     t
        LEFT JOIN presence p ON p.employee_id = t.employee_id
    `, [String(PRESENCE_WINDOW_MIN)]);

    const map = {};
    rows.forEach(function (r) { if (r.id) map[r.id] = r.state; });

    res.json({ ok: true, window_minutes: PRESENCE_WINDOW_MIN, presence: map });
  } catch (err) {
    fail(res, err, 'could not read presence');
  }
});


/** The month asked for, or this one if that is not a month of the period. */
function objAskedFor(period, periods, now) {
  const want = String(period || '').trim();
  if (periods.indexOf(want) !== -1) return want;
  const current = obj.objPeriodOf(now);
  return periods.indexOf(current) !== -1
    ? current
    : periods[periods.length - 1];   // past the end: show the last month
}


/**
 * One unique role with one month's marks on it, as the page draws it.
 *
 * WHAT THE PAGE DRAWS, and nothing else. Measurement, Remarks and
 * Responsible Person are real columns that no part of this screen puts on
 * screen - three hundred bytes an objective, ninety times over, serialised
 * twice on the way out for nobody.
 */
function objTaskRow(t, entry, want, now, mine) {
  const state = obj.objTaskState(t, entry ? entry.marks : '', want, now,
                                 entry ? entry.markedAt : null);
  return {
    id: t.id, no: t.no, category: t.category, name: t.name, group: t.group,
    area: t.area, kpi: t.kpi, description: t.description,
    target: t.target, frequency: t.frequency,
    marks: state.marks, slots: state.slots, elapsed: state.elapsed,
    done: state.done, missed: state.missed, silent: state.silent,
    marked: state.marked, late: state.late,
    // See objStateChars: the colours, one character each.
    states: obj.objStateChars(state.cells),
    times: obj.objCellTimes(state.cells),
    open: state.open, onSchedule: state.onSchedule, due: state.due,
    dueIn: obj.objDueIn(t, want),
    mine: mine,
    // One per period that counts, keyed by slot.
    notes: entry ? entry.notes : {},
    // The month note, from before notes were kept per period. Shown
    // under the grid where a row has one; never written any more.
    note: entry ? entry.note : '',
    by: entry ? entry.by : '',
    at: entry ? entry.at : 0
  };
}


// ===========================================================================
// GET /api/objectives - the objectives page.
// ===========================================================================
/*
  Serves what Objective.gs getObjectives() serves, computed by the ported
  arithmetic in objectives.js - the same functions, proved identical to the
  originals over 23,000 comparisons.

  ?period=2026-11  which month the "this month" card is about.
                   Defaults to the current month, clamped into the
                   objective period, because asking for a month outside
                   October-to-March is a question with no answer rather
                   than an error worth a 400.
*/
app.get('/api/objectives', requireAuth, async function (req, res) {
  try {
    const periods = obj.objPeriods();
    const now = new Date();
    const want = objAskedFor(req.query.period, periods, now);

    /*
      THE STAMP FIRST, and the log after it. A note saved between the two is
      then in what is drawn and not in the stamp, and the page asks once
      more than it had to. The other way round it would be in the stamp and
      not on the page, and nothing would ever ask for it.
    */
    const [stamp, me, sheet, tasks] = await Promise.all([
      objRead.objStamp(),
      objWrite.objWhoAmI(req.user.employeeId, req.user.role),
      objRead.readObjPlan(), objRead.readObjTasks()
    ]);

    /*
      ONE OBJECTIVE, ONE ENTRY. The table holds milestones, and two lines of
      the sheet have three under one objective. From here down the plan has
      one per objective and the log one row a month for it, so every figure,
      square and count below is about objectives - see objective-group.js.

      WHERE EACH ONE GETS ITS FIGURE is laid over that, with the number it
      has on the screen - see objective-connect.js.
    */
    const plan = objConnect.connect(objGroup.onePerObjective(sheet));

    /*
      THE LOG IS READ AS THE PERSON LOOKING AT IT. readObjLog lays their
      own TASK squares over the shared keys; objWhoAmI is read beside it
      because the cards below need both.
    */
    const [log, counted] = await Promise.all([
      objRead.readObjLog(req.user.employeeId, plan.leadOf,
                         objConnect.monthsOf(plan, periods)),
      objConnect.counts(plan, periods, now)
    ]);

    /*
      THE DEPARTMENT'S VIEW, NOT THIS PERSON'S.

      objAutoAll works out UNIQUE_ROLES, and that scores a SMART
      milestone - one shared square everybody sees - so it has to read
      the same whoever is looking.

      A UNIQUE ROLE IS INDIVIDUAL, so the department's figure counts
      PAIRS: every person on every objective they are named on, each
      scored on its own. Six people on one monthly check are six pieces
      of work, and five of them having ticked is five done, not none.
      readObjLog's header says how the list is built.
    */
    const deptTasks = objRead.expandByOwner(tasks.tasks, log.owners);
    const deptLog = { byKey: log.pairByKey, count: log.count };
    const autoAll = obj.objAutoAll(deptTasks, deptLog, periods, now);
    const closing = objConnect.closing(deptTasks, log, periods, now);
    periods.forEach(function (p) {
      Object.assign(autoAll[p], counted[p], { CLOSING: closing[p] });
    });

    /*
      THE TWO SUMMARY CARDS DESCRIBE WHAT THE READER CAN SEE.

      The Unique Roles tab is the reader's own work, so a card counting
      all ninety - most of them somebody else's - would be a percentage
      of work they are not measured on. Theirs are counted once each,
      against their own squares.

      EVERYONE COUNTS PAIRS. Counting 96 objectives once each would score
      most of them off a row nobody writes to any more. The department's
      position is 453 pieces of work, and that is the figure that tab is
      there to show.

      The SMART card is unaffected either way: those milestones are
      shared and `plan` is the same list for everybody.

      A UNIQUE ROLE IS INDIVIDUAL, AND THAT IS TRUE OF AN ADMIN TOO.

      An admin was handed all ninety-six on the Unique Roles tab, which
      left them with no screen that shows their OWN work. So the filter
      is the same for everybody: the KPI objectives, the ones they are
      named on, and the ones nobody is named on yet. Everything else
      belongs to somebody, and an admin reads it on Overall.
    */
    const visible = tasks.tasks.filter(function (t) {
      if (t.kpi) return true;
      if (me.owns && me.owns[t.id]) return true;
      return !(me.assigned && me.assigned[t.id]);
    });

    /*
      THE CARDS DESCRIBE THE TAB THEY SIT ABOVE.

      `progress` is what the reader can see on the SMART and Unique Roles
      tabs - their own roles, counted once each against their own
      squares. The SMART half of it is unaffected by which list is
      passed: objProgressAll reads the plan from `plan` and `autoAll`,
      both of which are the department's and the same for everybody.

      `progressAll` is the department's, for the Everyone tab, where
      counting PAIRS is the point: six people on one monthly check are six
      pieces of work, and five of them having ticked is five done.
    */
    const progress =
      obj.objProgressAll(plan, visible, log, periods, want, now, autoAll);
    const progressAll =
      obj.objProgressAll(plan, deptTasks, deptLog, periods, want, now, autoAll);

    /*
      ---- the third screen, which is everybody's ----

      One row per person with how many roles they hold and how many of
      their squares are ticked, from the same expanded list and the same
      pair-keyed log the department card above is computed from. Totalling
      the table has to give the card.
    */
    const roster = await db.query('SELECT employee_id, full_name FROM team');
    const rows = objAll.named(
      objAll.tally(deptTasks, deptLog.byKey, periods, now), roster);
    const everyone = { rows: rows, total: objAll.total(rows) };

    /*
      ---- and the fourth, which only an admin is sent ----

      Each person's month in the colours of their squares. Pressing one of
      them asks for their roles by name - see /api/objectives/person.

      ONE MODULE'S PEOPLE SIDE BY SIDE, in the order of the team chart and
      never of the figures: somebody saving a note changes a ring on this
      page and does not move the faces about.
    */
    let overall = null;
    if (me.admin) {
      const place = await teamDirectory.moduleOrder();
      overall = { rows: objAll.named(objAll.month(deptTasks, function (t) {
          return objRead.rowOf(log, want, t.objectiveId, t.ownerId);
        }, want, now), roster).sort(function (a, b) {
          return place.indexOf(a.id) - place.indexOf(b.id);
        }) };
    }

    /*
      THREE FIGURES THE READER DOES NOT RETURN, worked out here.

      readObjPlan in Objective.gs hands back { plan, rows, weight, filled };
      api/objectives-read.js hands back { rows } alone, and says why in its
      header - it is deliberately the narrowest thing the ported arithmetic
      needs, so that "the ported functions did not have to change, and are
      still the functions that were proved equivalent".

      So they are derived from rows rather than by widening that reader.
      All three are sums over a list of twenty-nine.
    */
    const planWeight = plan.rows.reduce(function (sum, r) {
      return sum + (Number(r.weight) || 0);
    }, 0);
    const planCount = plan.rows.reduce(function (sum, r) {
      return sum + (r.milestones || []).length;
    }, 0);

    /*
      ---- the plan side, with this month's standing on each milestone ----

      EVERY MONTH, NOT JUST THE ONE ON SCREEN, each with its note: the row of
      squares on a card is its monitoring periods, and clicking any of them
      has to show what was written there. Fetching that month on its own
      would be a round trip per square.
    */
    const planRows = plan.rows.map(function (row) {
      return {
        rowId: row.rowId, category: row.category, weight: row.weight,
        milestones: row.milestones.map(function (m) {
          const entries = objConnect.entriesOf(m, log, periods, now, autoAll);
          // The one on screen, which on some covers three months or all six.
          const s = entries.filter(function (e) {
            return e.from <= want && want <= e.period; })[0];
          const entry = s.entry;

          return {
            id: m.id, no: m.no,
            rowId: m.rowId, category: m.category, weight: m.weight,
            objective: m.objective, milestone: m.milestone,
            // The milestones under it, on an objective that has several.
            parts: m.parts,
            countType: m.countType, target: s.target, per: m.per,
            auto: m.auto,
            // How many months one entry covers, and whether the way it is
            // counted is settled and not an admin's to change.
            every: m.every, settled: m.settled,
            /*
              What the workbook says about this milestone, for the screen:
              the Objective details paragraph, what has to be produced for
              it, and where the evidence comes from. None of it is read by
              anything that counts.
            */
            details: m.details || '',
            trackedBy: m.trackedBy || '',
            source: m.source || '',
            value: s.total, fraction: s.fraction, state: s.state,
            status: entry ? entry.status : '',
            note: entry ? entry.note : '',
            by: entry ? entry.by : '',
            at: entry ? entry.at : 0,
            /*
              AS MANY AS THE TIMELINE DRAWS, which is eight. The row keeps
              twenty so a correction is never lost, but the other twelve
              were being sent for all twenty-nine milestones on every load
              and shown on none of them.
            */
            history: entry
              ? entry.history.slice(0, OBJ_HISTORY_SHOWN).map(function (h) {
                  // What the timeline prints: the month as it was left, with
                  // the note that was on it.
                  return { at: h.at, by: h.by, value: h.value,
                           marked: obj.objMarksRead(h.marks, 1) === obj.OBJ_DONE,
                           status: h.status, note: h.note || h.noteWas || '' };
                })
              : [],
            months: entries.map(function (e) {
              return { period: e.period, from: e.from, state: e.state,
                       at: e.at, says: e.says, note: e.note,
                       value: e.value };
            })
          };
        })
      };
    });
    progress.plan = objConnect.progress(planRows, want, now);
    progressAll.plan = progress.plan;

    /*
      ---- the ninety, with this month's marks on each ----

      `visible` is worked out above, where the progress cards need it
      too. A unique role is what ONE person is measured on and nobody
      sees anybody else's, so an ordinary account gets:

        - the objectives they are named on
        - the KPIs, which are the engine's and nobody's to tick
        - objectives NOBODY is named on yet

      The last is the transition the module fallback in objMayTick
      describes: until the workbook's names are matched to accounts no
      objective has an owner, and hiding all of them would empty the
      screen rather than protect anything. It shrinks to nothing as the
      names are confirmed.

      AN ADMIN IS NOT AN EXCEPTION HERE. This tab is the reader's own
      work, and an admin has some. Everybody else's roles are the Overall
      tab, one person at a time.
    */
    const named = await require('./objective-roles').ownersOf();
    const taskList = visible.map(function (t) {
      const row = objTaskRow(
        t, log.byKey[obj.objLogKey(want, obj.OBJ_KIND_TASK, t.id)], want, now,
        objWrite.objMayTick(me, t));
      // Who else has a role of theirs, for marking it on their behalf.
      row.others = !(me.owns && me.owns[t.id]) ? []
        : (named[t.id] || []).filter(function (o) {
            return o.employeeId !== me.id; })
          .map(function (o) { return { id: o.employeeId, name: o.fullName }; });
      return row;
    });

    res.json({
      ok: true,
      period: want,
      periods: periods,
      /*
        THE TWO SUMMARY CARDS.

        plan  = the SMART objectives, one square a month each
        tasks = the 86 EAS objectives, KPIs excluded

        Each carries `month` and `overall`, and each of those is an
        objTallyShare: onTime / late / notDone as whole percents adding to
        exactly 100, `done` as the headline figure, and ticked/total as the
        fraction printed beside it so a reader can check the number against
        the squares rather than take it on trust.
      */
      progress: progress,
      // The department's, for the cards above Everyone.
      progressAll: progressAll,
      // What the ninety are doing this month, which is also what the
      // UNIQUE_ROLES milestone is scored from.
      unique: (autoAll[want] || {}).UNIQUE_ROLES || null,
      counts: {
        smart: planCount,
        // What is written under them, which is what the workbook lists.
        milestones: plan.rows.reduce(function (sum, r) {
          return r.milestones.reduce(function (n, m) {
            return n + m.ids.length; }, sum);
        }, 0),
        /* the same list the grid draws, not all ninety */
        objectives: visible.length,
        eas: progress.tasks.base,
        kpis: visible.filter(function (t) { return t.kpi; }).length,
        /* and what is being left out, so the screen can say so */
        hidden: tasks.count - visible.length,
        /* what the department's own figure is counted over */
        pairs: deptTasks.length,
        logRows: log.count
      },

      /*
        ---- AND EVERYTHING THE OBJECTIVE SCREEN DRAWS ----

        The eight fields above are the summary: two progress cards, a
        handful of counts, and what the ninety are doing. They were
        written first and they are what the Summary screen reads.

        THEY ARE NOT ENOUGH TO DRAW THE PAGE, which is the whole of the
        rest of this reply. The portal's Objective tab needs the twenty-
        nine milestones with their six monthly pips each, the ninety with
        this month's marks on every square, who the caller is and what
        they may tick, and the calendar of the month being looked at.

        ONE REQUEST AND NOT SEVERAL. Objective.gs says why in the note on
        tickObjTask: the plan, the ninety and the log are read once and
        scored once. Splitting this into /plan and /tasks would double the
        log read, and the log is the table a tick writes to.
      */
      periodLabel: PERIOD_LABEL,
      monthIndex: periods.indexOf(want),

      /*
        The month it actually is, which is NOT the same question as which
        month is being looked at. The page needs both: `period` to draw,
        and this to know that there is nothing yet to record against a
        month that has not started. Worked out here because the browser's
        clock is the user's and can be anything at all.
      */
      current: obj.objPeriodOf(now),
      closed: want < obj.objPeriodOf(now),

      /*
        THE MONTH AS A CALENDAR, so a daily objective can be shown by date.
        Objective.gs: it used to draw one cell per WORKING day, "which is a
        true sentence about a grid nobody could check, because the numbers
        in it were working-day ordinals, not dates: the eighth cell was the
        11th." All thirty days are drawn and the ones that do not count are
        greyed. The stored form never changed.
      */
      days: { count: obj.objDaysInMonth(want),
              work: obj.objWorkingDays(want) },

      // `count` is objectives, and it is the badge on the tab.
      plan: { rows: planRows, weight: planWeight,
              filled: plan.rows.length > 0, count: planCount },
      /*
        `count` is WHAT THIS READER IS SHOWN, not how many exist. It
        sends the tab its badge, and a badge reading 96 over a grid of
        four is a page disagreeing with itself. How many there are in
        all is `counts.objectives` plus `counts.hidden` for anyone who
        needs it.
      */
      tasks: { list: taskList, count: taskList.length, groups: tasks.groups,
               filled: tasks.filled },
      /*
        objScore reads plan.weight for its `outOf`, and the narrow reader
        does not set one - so it is handed the rows with the weight worked
        out above rather than being changed to compute its own. Same
        argument as the three figures at the top of this handler.
      */
      score: obj.objScore({ rows: plan.rows, weight: planWeight },
                          log, want, { auto: autoAll[want] || {} }),

      // How far along each person is, for everybody.
      everyone: everyone,

      // And every unique role there is, for everybody to look up. What it is
      // and nothing else: not whose, and not how it stands.
      roles: tasks.tasks.filter(function (t) { return !t.kpi; })
        .map(function (t) {
          return { id: t.id, no: t.no, name: t.name, frequency: t.frequency,
                   group: t.group, area: t.area }; }),

      /*
        ---- and whose roles can be opened, for an admin and nobody else ----

        Not filtered on the page. An ordinary account never receives it: a
        page that is handed something and chooses not to draw it is one
        devtools tab away from handing it over anyway. See the leave
        ledger, which had the same fault.
      */
      overall: overall,

      // What this was drawn from. See /api/objectives/stamp.
      stamp: stamp,

      me: { id: me.id, name: me.name, admin: me.admin,
            groups: me.groups, all: me.all, reason: me.reason,
            // Everybody, now. The page no longer asks, but one that was
            // open before that still does, and would lock an admin out.
            planner: true }
    });
  } catch (err) {
    fail(res, err, 'could not read the objectives');
  }
});


// ---------------------------------------------------------------------------
// GET /api/objectives/person/:id - one person's unique roles, for an admin.
// ---------------------------------------------------------------------------
/*
  What the card on the Overall Unique Roles tab shows: every role somebody
  is named on, with one month's squares and the notes on them, as that
  person has them on their own Unique Roles tab.

  TO BE READ, whoever asks. Each person marks their own, so `mine` is false
  on every one of them - on an admin's own card too, which is here to be
  looked at and has a tab of its own to be written on.
*/
app.get('/api/objectives/person/:id', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const id = String(req.params.id || '').trim();
      const periods = obj.objPeriods();
      const now = new Date();
      const want = objAskedFor(req.query.period, periods, now);

      const [stamp, who, tasks] = await Promise.all([
        objRead.objStamp(),
        db.query(`SELECT employee_id, full_name, designation, module
                    FROM team WHERE employee_id = $1`, [id]),
        objRead.readObjTasks()
      ]);
      if (!who.length) {
        return res.status(404).json({ ok: false,
          error: 'Nobody in the team directory has that employee ID.' });
      }

      const log = await objRead.readObjLog(id);
      const theirs = objRead.expandByOwner(tasks.tasks, log.owners)
        .filter(function (t) { return t.ownerId === id && !t.kpi; });
      const rowFor = function (t) {
        return objRead.rowOf(log, want, t.objectiveId, id);
      };

      res.json({
        ok: true,
        stamp: stamp,
        period: want,
        periods: periods,
        current: obj.objPeriodOf(now),
        days: { count: obj.objDaysInMonth(want),
                work: obj.objWorkingDays(want) },
        person: { id: id, name: who[0].full_name || '',
                  designation: who[0].designation || '',
                  module: who[0].module || '' },
        // The same figures as the ring this was opened from.
        month: objAll.month(theirs, rowFor, want, now)[0] || null,
        roles: theirs.map(function (t) {
          const row = objTaskRow(t, rowFor(t), want, now, false);
          row.id = t.objectiveId;
          return row;
        })
      });
    } catch (err) {
      fail(res, err, 'could not read their unique roles');
    }
  });


// ---------------------------------------------------------------------------
// GET /api/objectives/stamp - whether anything has been recorded since.
// ---------------------------------------------------------------------------
/*
  Everyone and Overall are about what other people are doing, so they keep
  themselves up to date: the page asks this every few seconds and reads the
  objectives again only when the answer has changed. One small question to
  the database, so thirty-six open tabs cost less than one of them reloading.

  tokenOk AND NOT requireAuth, which would make it two questions, and print
  one of them. What it answers with is a count and a time and nobody's name.
*/
app.get('/api/objectives/stamp', tokenOk, async function (req, res) {
  try {
    res.json({ ok: true, stamp: await objRead.objStamp() });
  } catch (err) {
    fail(res, err, 'could not read the objectives');
  }
});


// ---------------------------------------------------------------------------
// POST /api/objectives/milestone - add one milestone to an existing category.
// ---------------------------------------------------------------------------
/*
  Ported from createObjMilestone [Objective.gs:2368]. Body:

      { rowId: 'OBJ-R03', objective: '...', milestone: '...',
        outcome: '...', countType: 'NUMBER', target: 2, per: 'MONTH' }

  A CATEGORY, NOT A NEW ONE. A milestone joins a row that already exists
  and inherits that row's category and weight - which is why the reply
  carries sharedAcross. Objective.gs scores "the average of a row's
  milestones and then its weight, in that order", so adding a fifth
  milestone to a row worth 20 does not make the row worth more; it makes
  each milestone in it worth less. The page says so before you save,
  because it is the one consequence nobody expects.

  THE ID IS TAKEN FROM THE HIGHEST THERE IS, not from the count: a deleted
  row would otherwise hand a new milestone an id that is already in use.
  Worked out inside the INSERT so that two admins pressing Create in the
  same second cannot be given the same one - on the spreadsheet that was a
  real risk and the only defence was that nobody did it.

  WHAT IT WILL NOT DO is create a category, change a weight, or edit a
  milestone that exists. Those are edits to the agreed six-month plan, and
  the plan is agreed somewhere other than a web form.
*/
/*
  ---------------------------------------------------------------------------
   THE OBJECTIVE WORKBOOK - look, then adopt
  ---------------------------------------------------------------------------
  The same two steps as the leave crosscheck, for the same reason: a
  filtered sheet, a half-finished export and last quarter's file all look
  exactly like a correct one, and no test tells them apart. A person
  reading the list of what would change is the only check there is, so
  the list has to exist before anything is written.

  ADMIN ONLY, BOTH OF THEM. The unique roles decide who can read whose
  objectives; replacing that sheet is replacing the permissions.
*/
app.post('/api/objectives/book/look', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const body = req.body || {};
      const sheets = {
        roles: String(body.text || ''),
        smart: String(body.smart || ''),
        track: String(body.track || '')
      };
      if (!sheets.roles.trim() && !sheets.smart.trim()) {
        return res.status(400).json({ ok: false,
          error: 'That file came through empty.' });
      }
      const out = await objBook.look(sheets);
      if (!out.ok) return res.status(400).json(out);
      res.json(out);
    } catch (e) {
      console.error('objective book look failed:', e);
      res.status(500).json({ ok: false,
        error: 'That file could not be read: ' + (e.message || e) });
    }
  });

app.post('/api/objectives/book/adopt', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const body = req.body || {};
      const sheets = {
        roles: String(body.text || ''),
        smart: String(body.smart || ''),
        track: String(body.track || '')
      };
      if (!sheets.roles.trim() && !sheets.smart.trim()) {
        return res.status(400).json({ ok: false,
          error: 'That file came through empty.' });
      }
      const out = await objBook.adopt(sheets,
        { id: req.user.employeeId },
        body.expect);
      /*
        A STALE PREVIEW IS 409 AND NOT 400. Nothing is wrong with the
        request; the database moved underneath it. The difference matters
        to whoever reads the log six months from now.
      */
      if (!out.ok) return res.status(out.stale ? 409 : 400).json(out);
      res.json(out);
    } catch (e) {
      console.error('objective book adopt failed:', e);
      res.status(500).json({ ok: false,
        error: 'Nothing was written: ' + (e.message || e) });
    }
  });

/*
  WHO A SHORT NAME IS - or that it is not a person at all.

  The workbook writes "Jafar" and the directory holds "Md. Jafar Iqbal"
  against an employee id. Something has to join the two, and a guess is
  not good enough: this decides who can read whose objectives. So the
  importer proposes and a person confirms.

  An empty employee_id is the second answer, not a mistake. Some rows
  name a team - "SAP Support Team" - which is not an account and never
  will be. Recorded, so that what is left on the list is outstanding.
*/
app.post('/api/objectives/book/name', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const body = req.body || {};
      const out = await objBook.nameIs(body.short_name, body.employee_id,
        { id: req.user.employeeId },
        body.note);
      if (!out.ok) return res.status(400).json(out);
      res.json(out);
    } catch (e) {
      console.error('objective name failed:', e);
      res.status(500).json({ ok: false,
        error: 'That name was not saved: ' + (e.message || e) });
    }
  });

/*
  AND THE WHOLE LIST OF THEM AT ONCE, which is how the first workbook is
  ever going to get placed - thirty-seven names, each one a press.
  Nothing here an admin could not do one at a time; the checks are the
  same ones, made one at a time, inside.
*/
app.post('/api/objectives/book/confirm', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const names = (req.body || {}).names;
      if (!Array.isArray(names) || !names.length) {
        return res.status(400).json({ ok: false,
          error: 'No names were sent.' });
      }
      res.json(await objBook.confirmMany(names,
        { id: req.user.employeeId }));
    } catch (e) {
      console.error('objective confirm failed:', e);
      res.status(500).json({ ok: false,
        error: 'Those names were not saved: ' + (e.message || e) });
    }
  });

app.get('/api/objectives/book/names', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      res.json(Object.assign({ ok: true }, await objBook.nameList()));
    } catch (e) {
      console.error('objective name list failed:', e);
      res.status(500).json({ ok: false, error: e.message || String(e) });
    }
  });


/*
  HOW AN OBJECTIVE IS COUNTED - correcting it, not setting it afresh.

  The workbook has no column for count type, target or per, so a milestone
  imported from it has those read off its own English. "achieve at least
  90% closure" is a percentage of ninety and "Complete at least 2 RCA
  every month" is two a month, and both of those readings are right - but
  the next sentence somebody writes will not be, and until this route
  existed a wrong one could only be put right in the database by hand.

  ONLY THE ARITHMETIC. The words of the milestone are the workbook's to
  say and are left alone here; changing them would break the match on the
  next upload and the sheet would put the old wording straight back.

  AND EVERY MILESTONE OF THE OBJECTIVE GETS THE SAME ANSWER. It has one
  figure between them, so there is one way of counting it.
*/
app.post('/api/objectives/milestone/counting', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const body = req.body || {};
      const id = String(body.id || '').trim();
      if (!id) {
        return res.status(400).json({ ok: false,
          error: 'Which objective?' });
      }

      const countType = String(body.countType || '').trim().toUpperCase();
      if (['NUMBER', 'PERCENT', 'DONE'].indexOf(countType) === -1) {
        return res.status(400).json({ ok: false,
          error: 'Say whether it is counted as a number, a percentage, ' +
                 'or done and not done.' });
      }

      const per = String(body.per || '').trim().toUpperCase();
      if (['MONTH', 'PERIOD', 'QUARTER'].indexOf(per) === -1) {
        return res.status(400).json({ ok: false,
          error: 'Say whether the target is per month, per quarter, or ' +
                 'for the whole period.' });
      }

      /* The same two rules the add form is held to, for the same reason. */
      let target = Number(body.target);
      if (countType === 'DONE') target = 1;
      if (countType === 'PERCENT' && !target) target = 100;
      if (!(target > 0)) {
        return res.status(400).json({ ok: false,
          error: 'That target is not a number.' });
      }

      const was = await findSmart(id);
      if (!was) {
        return res.status(404).json({ ok: false,
          error: 'There is no objective with the id ' + id + '.' });
      }
      if (was.settled) {
        return res.status(400).json({ ok: false,
          error: was.auto
            ? 'The portal counts this one. There is nothing to set.'
            : 'This one is done or not done, by its note. There is ' +
              'nothing to set.' });
      }

      await db.query(
        'UPDATE obj_plan SET count_type = $2, target = $3, per = $4 ' +
        'WHERE milestone_id = ANY($1)',
        [was.ids, countType, target, per]);

      res.json({ ok: true, id: was.id,
                 was: { countType: was.countType, target: was.target,
                        per: was.per },
                 now: { countType: countType, target: target, per: per } });

    } catch (err) {
      fail(res, err, 'could not change how that objective is counted');
    }
  });

app.post('/api/objectives/milestone', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const body = req.body || {};
      const rowId = String(body.rowId || '').trim();
      const milestone = String(body.milestone || '').trim();
      const objective = String(body.objective || '').trim();

      /* The original's order, because each produces its own sentence. */
      if (!rowId) {
        return res.status(400).json({ ok: false,
          error: 'Pick which category it belongs to.' });
      }
      if (!milestone) {
        return res.status(400).json({ ok: false,
          error: 'A milestone needs its measure - what has to happen.' });
      }
      if (milestone.length > 2000) {
        return res.status(400).json({ ok: false,
          error: 'That milestone is too long.' });
      }
      if (objective.length > 2000) {
        return res.status(400).json({ ok: false,
          error: 'That objective is too long.' });
      }

      const plan = await objRead.readObjPlan();
      const row = plan.rows.filter(function (r) {
        return r.rowId === rowId;
      })[0];
      if (!row) {
        return res.status(400).json({ ok: false,
          error: 'There is no category with the id ' + rowId + '.' });
      }

      const countType = String(body.countType || 'NUMBER').trim().toUpperCase();
      if (['NUMBER', 'PERCENT', 'DONE'].indexOf(countType) === -1) {
        return res.status(400).json({ ok: false,
          error: 'Say whether it is counted as a number, a percentage, ' +
                 'or done and not done.' });
      }

      const per = String(body.per || 'MONTH').trim().toUpperCase();
      if (['MONTH', 'PERIOD', 'QUARTER'].indexOf(per) === -1) {
        return res.status(400).json({ ok: false,
          error: 'Say whether the target is per month, per quarter, or ' +
                 'for the whole period.' });
      }

      /*
        DONE IS OUT OF ONE AND A PERCENTAGE IS OUT OF A HUNDRED. Taking
        the form's word for it would let somebody save a done-or-not
        milestone with a target of 7, which scores for ever at a seventh.
      */
      let target = Number(body.target);
      if (countType === 'DONE') target = 1;
      if (countType === 'PERCENT' && !target) target = 100;
      if (!(target > 0)) {
        return res.status(400).json({ ok: false,
          error: 'That target is not a number.' });
      }

      /*
        UNDER AN OBJECTIVE THAT IS THERE ALREADY it is one more line of the
        same entry, so it is counted the way that objective is.
      */
      const every = [];
      plan.rows.forEach(function (r) {
        r.milestones.forEach(function (m) { every.push(m); });
      });
      const counted = objGroup.countJoining(every, [{
        id: 'new', category: row.category, objective: objective,
        countType: countType, target: target, per: per, auto: ''
      }]).new;

      /*
        THE ID AND THE ROW IN ONE STATEMENT. regexp_replace strips
        everything but the digits of each existing id, exactly as the
        original does in JavaScript, so 'OBJ-007' and a hand-typed 'OBJ 7'
        both read as 7. coalesce covers an empty table: the first
        milestone is OBJ-001.
      */
      const made = await db.query(
        `INSERT INTO obj_plan (milestone_id, row_id, category, weight,
                               objective, milestone, expected_outcome,
                               count_type, target, per, owner, auto_source)
         SELECT 'OBJ-' || lpad((coalesce(max(
                   nullif(regexp_replace(milestone_id, '[^0-9]', '', 'g'),
                          '')::int), 0) + 1)::text, 3, '0'),
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
           FROM obj_plan
         RETURNING milestone_id`,
        [rowId, row.category, row.weight, objective, milestone,
         String(body.outcome || '').trim(), counted.countType, counted.target,
         counted.per, String(body.owner || 'EAS Team').trim(), counted.auto]);

      /*
        NOTHING TO FORGET. The original ends with objForget(), because the
        plan was cached for ten minutes and "a page that adds a milestone
        and then cannot see it for ten minutes looks exactly like a page
        that did not add it". readObjPlan here is a SELECT every time, so
        the next load has it.
      */
      res.json({
        ok: true,
        id: made[0].milestone_id,
        rowId: rowId,
        category: row.category,
        weight: row.weight,
        /*
          HOW MANY MILESTONES THAT ROW'S WEIGHT IS NOW SPREAD OVER. The
          page prints it, because a row worth 20 with four milestones
          gives each of them five, and adding a fifth quietly takes a
          point off every one of the others.
        */
        sharedAcross: row.milestones.length + 1
      });

    } catch (err) {
      fail(res, err, 'could not add that milestone');
    }
  });


// ---------------------------------------------------------------------------
// POST /api/objectives/tick-task - tick or clear one square of one objective.
// ---------------------------------------------------------------------------
/*
  Ported from tickObjTask [Objective.gs:2083]. Body:

      { task_id: 'OJT-007', period: '2026-11', slot: 0, mark: 'Y' }

  mark is 'Y' done, 'N' missed, anything else clears it to pending -
  objMarksSet decides that, not this endpoint.

  FOUR REFUSALS, IN THE ORIGINAL'S ORDER, because each produces a different
  sentence and the page shows it:

    1. a month outside the objective period
    2. no objective with that id
    3. it is a KPI - nobody ticks those, an admin included
    4. it is not your module

  The reply carries everything needed to redraw THAT ONE ROW and nothing
  else. Objective.gs explains why: a tick used to be followed by a full
  getObjectives - six tab reads and the whole ninety scored again - to show
  one square change colour, which is why pressing two buttons in a row
  looked like the second did nothing.
*/
app.post('/api/objectives/tick-task', requireAuth, async function (req, res) {
  try {
    const body = req.body || {};
    const taskId = String(body.task_id || '').trim();
    const period = String(body.period || '').trim();
    const slot = Number(body.slot);
    const mark = String(body.mark === undefined ? '' : body.mark);

    const periods = obj.objPeriods();
    if (periods.indexOf(period) === -1) {
      return res.status(400).json({ ok: false,
        error: 'That month is outside the objective period (' +
               periods[0] + ' to ' + periods[periods.length - 1] + ').' });
    }

    const all = await objRead.readObjTasks();
    let task = null;
    all.tasks.forEach(function (t) { if (t.id === taskId) task = t; });
    if (!task) {
      return res.status(404).json({ ok: false,
        error: 'There is no objective with that id.' });
    }

    if (task.kpi) {
      return res.status(403).json({ ok: false,
        error: 'That one is a KPI. Its figure comes from the KPI engine ' +
               'and is not ticked by hand.' });
    }

    const me = await objWrite.objWhoAmI(req.user.employeeId, req.user.role);
    if (!objWrite.objMayTick(me, task)) {
      /*
        SAY WHICH OF THE TWO REASONS IT IS. "it is not your module" on an
        objective that has an owner sends somebody to ask about their
        Module cell, which is not the problem and cannot fix it.
      */
      const theirs = me.assigned && me.assigned[task.id];
      return res.status(403).json({ ok: false,
        error: theirs
          ? ('That objective is assigned to somebody else. Each person ' +
             'ticks their own, so only the people named on it can mark it.')
          : (me.reason ||
             ('That objective belongs to the ' + task.group + ' module. You ' +
              'can tick the ones for your own module.')) });
    }

    const slots = obj.objSlotCount(period, task.frequency);
    if (!(slot >= 0) || slot >= slots) {
      return res.status(400).json({ ok: false,
        error: 'There is no slot ' + body.slot + ' in ' + period + ' for a ' +
               String(task.frequency).toLowerCase() + ' objective.' });
    }

    /*
      =====================================================================
       THERE IS NO WAY TO TICK A SQUARE GREEN EXCEPT BY WRITING THE NOTE
      =====================================================================

      The note is the proof that the check happened, so the note is what
      ticks the square - see the long note on /api/objectives/note. This
      door stays open for the other two marks, because they are not
      claims that anything was done:

        N   checked, and it had not happened. A record, not a tick.
        .   clearing a square, which the note route also does when the
            note is removed.

      Y is refused here rather than quietly turned into a note, because
      a tick with no words behind it is the thing being got rid of, and
      silently inventing an empty note for it would put the green back
      with nothing to show for it.
    */
    if (mark === obj.OBJ_DONE) {
      return res.status(400).json({ ok: false,
        error: 'A square is ticked by writing its note, not on its own - ' +
               'the note is the proof that it was checked. Click the ' +
               'square, write the note and save it.' });
    }

    /*
      THE READ AND THE ARITHMETIC BOTH HAPPEN INSIDE THE LOCK.

      This function is handed to writeObjLog and called there, on the row
      as it stands under pg_advisory_xact_lock. Reading the log out here
      and passing the finished marks string would put the read outside the
      lock, and five slots ticked at once would each start from the same
      stale copy - tested, and three of five ticks were lost.
    */
    let marks = '';
    let markedAt = {};

    await objWrite.writeObjLog(period, obj.OBJ_KIND_TASK, task.id,
      function (had) {
        marks = obj.objMarksSet(
          obj.objMarksRead(had ? had.marks : '', slots), slot, mark);

        /*
          WHEN, AS WELL AS WHETHER.

          The time is what tells a square marked on its own day from one
          caught up on afterwards - green from yellow - so it is recorded
          at the moment the mark is made and cleared when the mark is
          cleared. Unmarking and marking again resets the clock, which is
          correct: it is a fresh claim about when the work was recorded.
        */
        markedAt = {};
        const hadTimes = (had && had.marked_at) || {};
        Object.keys(hadTimes).forEach(function (k) {
          const n = Number(hadTimes[k]);
          if (n > 0) markedAt[String(Number(k))] = n;
        });
        if (marks.charAt(slot) === obj.OBJ_DONE) {
          markedAt[String(slot)] = Date.now();
        } else {
          delete markedAt[String(slot)];
        }

        return { marks: marks, markedAt: markedAt };
      },
      { name: me.name, id: me.id },
      /*
        WHOSE SQUARE. objTickOwner is the mirror of objMayTick, which
        decided a moment ago that this press was allowed: an objective
        they are named on goes to their own square, one nobody is named
        on goes to the shared row, which is where it goes today.

        One function for both so the screen and the write cannot
        disagree - a mark on a row the page never reads back from looks
        exactly like a press that did nothing.
      */
      objWrite.objTickOwner(me, task));

    const state = obj.objTaskState(task, marks, period, new Date(), markedAt);
    res.json({
      ok: true,
      id: task.id,
      marks: state.marks, slots: state.slots, elapsed: state.elapsed,
      done: state.done, missed: state.missed, silent: state.silent,
      marked: state.marked, late: state.late,

      /*
        THE SAME SHAPE GET /api/objectives SENDS, which it was not.

        This returned state.cells.map(c => c.state) - an array of words,
        ['done', 'pending', ...] - while the load sends objStateChars, one
        character per slot. The page reads it as a string:

            const chars = String(t.states || '');
            ... OBJ_STATE_OF[chars.charAt(i)] || 'pending'

        and String(['done']) is 'done', whose first character is 'd',
        which is not a state. So a square went green for the instant the
        optimistic redraw owned it and then fell back to pending the
        moment this reply arrived - the exact "pressed it and nothing
        happened" the original built the single-row reply to avoid, and
        invisible until somebody reloaded and saw the tick really had been
        saved.

        times goes with it for the same reason: the page copies that key
        when it is present, so leaving it out left the mark's timestamp
        reading whatever it read before the press.
      */
      states: obj.objStateChars(state.cells),
      times: obj.objCellTimes(state.cells),

      open: state.open, onSchedule: state.onSchedule, due: state.due,
      by: me.name, at: Date.now()
    });

  } catch (err) {
    fail(res, err, 'could not record that tick');
  }
});


// ---------------------------------------------------------------------------
// tick-milestone and record-milestone - gone, and saying where they went.
// ---------------------------------------------------------------------------
/*
  A SMART month used to be marked by one press here and its figure saved by
  another there, and either without a word of explanation. The month is one
  entry now - its note, its figure and its mark - and /note below is the
  only way to make it.

  These two still answer, because a page that was open before the change
  goes on calling them until it is loaded again.
*/
app.post(['/api/objectives/tick-milestone', '/api/objectives/record-milestone'],
  requireAuth, function (req, res) {
    res.status(400).json({ ok: false,
      error: 'This page has changed. Press Ctrl+F5, then click the month, ' +
             'write its note and save it.' });
  });


// ---------------------------------------------------------------------------
// POST /api/objectives/note - one note against one period.
// ---------------------------------------------------------------------------
/*
  Ported from saveObjSlotNote [Objective.gs:2270].
  Body: { kind: 'TASK', ref_id: 'OJT-014', period: '2026-11',
          slot: 7, note: 'text' }
        { kind: 'PLAN', ref_id: 'OBJ-007', period: '2026-11',
          slot: 0, note: 'text', value: 2, seen: 0 }

  THE NOTE IS WHAT MARKS THE PERIOD, on both sheets, and an empty one takes
  the mark away again. On a SMART objective that has a figure, the figure
  goes in with it: one objective, one entry a month.

  The permission depends on the kind: the SMART objectives are everybody's,
  and a unique role needs the same rule as ticking it.

  A NOTE THAT WAS WRITTEN FOR A PERIOD OF DAYS IS ONE NOTE. Changed on any of
  them it is changed on all of them, and taken away it takes every mark it
  made. Notes of one period were first written by one person at one moment.
*/
const NOTE_MAX = 1000;             // Config.gs OBJECTIVE.NOTE_MAX

app.post('/api/objectives/note', requireAuth, async function (req, res) {
  try {
    const body = req.body || {};
    const kind = String(body.kind || '').trim().toUpperCase();
    const ref = String(body.ref_id || '').trim();
    let period = String(body.period || '').trim();
    const slot = Number(body.slot);

    const periods = obj.objPeriods();
    if (periods.indexOf(period) === -1) {
      return res.status(400).json({ ok: false,
        error: 'That month is outside the objective period (' + periods[0] +
               ' to ' + periods[periods.length - 1] + ').' });
    }

    const me = await objWrite.objWhoAmI(req.user.employeeId, req.user.role);
    let slots;
    let months = [period];           // the ones this entry covers
    /* hoisted: the reply needs it to score the row the note just ticked. */
    let task = null;
    let smart = null;
    let figure;                      // the month's own, where one was sent

    /*
      A NOTE GOES ON THE SAME SQUARE AS THE TICK IT EXPLAINS.

      A SMART objective is shared, so its note is shared - '' - as it
      always was. A unique role is one square per person, and writing the note
      on the shared row while the tick went to their own would put the
      two in different places: the note would be saved, and the grid
      that wrote it would never show it again.
    */
    let noteOwner = '';

    if (kind === obj.OBJ_KIND_PLAN) {
      smart = await findSmart(ref);
      if (!smart) {
        return res.status(404).json({ ok: false,
          error: 'That objective is not in the plan any more. Press Ctrl+F5 ' +
                 'to see the plan as it is now.' });
      }
      // It is one entry, so it has one slot, and an entry that covers
      // several months is kept under the last of them.
      slots = 1;
      months = objConnect.spanAt(smart, period, periods);
      period = months[months.length - 1];

      if (body.value !== undefined && body.value !== null && body.value !== '') {
        figure = Number(body.value);
        if (smart.auto || smart.countType === 'DONE') {
          return res.status(400).json({ ok: false,
            error: 'There is no figure to record on this one. Press Ctrl+F5 ' +
                   'and write its note.' });
        }
        if (!(figure >= 0)) {
          return res.status(400).json({ ok: false,
            error: 'That is not a number this can record.' });
        }
        if (smart.countType === 'PERCENT' && figure > 100) {
          return res.status(400).json({ ok: false,
            error: 'A percentage cannot be more than 100.' });
        }
      }

    } else if (kind === obj.OBJ_KIND_TASK) {
      const role = await roleToNote(me, ref);
      if (role.error) {
        return res.status(role.status).json({ ok: false, error: role.error });
      }
      task = role.task;
      noteOwner = objWrite.objTickOwner(me, task);
      slots = obj.objSlotCount(period, task.frequency);

    } else {
      return res.status(400).json({ ok: false,
        error: 'That is not something notes are kept against.' });
    }

    if (!(slot >= 0) || slot >= slots) {
      return res.status(400).json({ ok: false,
        error: 'There is no such period in ' + period + ' to write against.' });
    }

    const text = String(body.note === null || body.note === undefined
                        ? '' : body.note).trim();
    if (text.length > NOTE_MAX) {
      return res.status(400).json({ ok: false,
        error: 'That note is too long - ' + NOTE_MAX + ' characters at most, ' +
               'and this one is ' + text.length + '.' });
    }

    // Kept under the first of its milestones, whichever was asked about.
    const row = smart ? smart.id : ref;
    const others = smart
      ? smart.ids.filter(function (id) { return id !== row; }) : [];

    /*
      WHO ELSE IT IS FOR. A page from before this was asked says nothing, and
      then it stays for whoever it was for.
    */
    let people = [], left = [], wasOn = null;
    if (task && noteOwner) {
      const mine = (await objWrite.squaresOf(ref, [me.id]))[me.id] || {};
      wasOn = ((mine[period] || {}).notes || {})[String(slot)] || null;
      const own = Boolean(wasOn && wasOn.id === me.id);
      people = !text ? [] : await objWrite.behalfOf(me, ref,
        body.for !== undefined ? body.for
          : own ? (wasOn.for || []).map(function (p) { return p.id; }) : []);
      const theirs = await objWrite.squaresOf(ref,
        people.map(function (p) { return p.id; }));
      const days = {};
      Object.keys(own ? mine : {}).forEach(function (p) {
        days[p] = objWrite.twinsOf(mine[p].notes, wasOn); });
      if (!own) days[period] = [String(slot)];
      left = people.filter(function (p) {
        const has = theirs[p.id] || {};
        return !Object.keys(has).some(function (m) {
          return own && objWrite.twinsOf(has[m].notes, wasOn).length; }) &&
          !Object.keys(days).some(function (m) {
            return (objWrite.wasFor(wasOn, me, p.id)
              ? objWrite.freeOf(has[m], days[m])
              : objWrite.freeOf(has[m], days[m], p.id, me.id)).length; });
      });
      people = people.filter(function (p) { return left.indexOf(p) === -1; });
    }

    let saved = null;
    let noteMarks = null;
    let shared = null;               // the note as it was, of a unique role
    const at = Date.now();
    const twinsIn = function (notes) {
      return Object.keys(notes || {}).filter(function (k) {
        return shared && shared.made && notes[k].made === shared.made &&
               notes[k].id === shared.id;
      });
    };
    const again = function (was) {
      return Object.assign({}, was, {
        t: text, by: me.name, id: me.id, at: at,
        /*
          WHEN IT WAS FIRST WRITTEN SURVIVES AN EDIT. "Saved on the 3rd,
          edited on the 9th" is a different account of a month from
          "saved on the 9th", and only the first one is true.
        */
        made: (was && was.made) || at, n: ((was && was.n) || 0) + 1 },
        task ? { for: people } : {});
    };
    await objWrite.writeObjLog(period, kind, row, function (had) {
      const notes = {};
      const hadNotes = (had && had.notes) || {};
      Object.keys(hadNotes).forEach(function (k) { notes[k] = hadNotes[k]; });

      const key = String(slot);
      const before = notes[key];
      if (task) shared = before || null;
      const keys = [key].concat(twinsIn(notes).filter(function (k) {
        return k !== key; }));

      /*
        IT IS EVERYBODY'S, SO TWO PEOPLE CAN BE WRITING IT AT ONCE. The page
        says which note it was opened on, and one saved since then is handed
        back instead of being written over by somebody who never saw it.
      */
      if (smart && body.seen !== undefined && before &&
          Number(body.seen) !== before.at) {
        const err = new Error((before.by || 'Somebody') + ' has written here ' +
                              'since you opened it. Both notes are in the ' +
                              'box: check it and press Save again.');
        err.theirs = before;
        throw err;
      }

      /*
        NOTHING WRITTEN AND NOTHING TO TAKE AWAY. Letting it through would
        clear a month marked before notes were asked for, on somebody who
        opened it to look and pressed Save. Taking such a mark away has a
        button of its own, and says so.
      */
      const bare = Boolean(body.remove === true && had &&
        (had.value !== null || obj.objMarksRead(had.marks, slots)
          .charAt(slot) === obj.OBJ_DONE));
      if (smart && !text && !before && !bare) {
        const err = new Error('Write the note first. The month is saved ' +
                              'with its note.');
        err.said = true;
        throw err;
      }

      keys.forEach(function (k) {
        if (text) notes[k] = again(notes[k]); else delete notes[k];
      });
      saved = notes[key] || null;

      /*
        =================================================================
         THE NOTE IS THE MARK. A SQUARE WITH NO NOTE IS NOT TICKED.
        =================================================================

        It used to be the other way round: one press ticked the square
        and the note was a thing you could add afterwards, or not. So a
        square could read green with nothing behind it - and the point
        of the green is that somebody checked, which is a claim nobody
        could check back. "Otherwise there will be no proof of checking."

        So saving a note ticks the square, clearing it unticks it, and
        there is no third way in. objTaskState then does the rest with
        no change at all, because it already decides green from yellow
        by WHEN the square was marked:

            marked_at <= the last day it can be marked in time ->  green
            marked_at >  that day, see objSlotDue              ->  yellow

        Which gives exactly the rule that was asked for, for free:

          note written on the day            green
          note written days later            yellow
          note EDITED after the period ends  yellow - the clock is reset
                                             on every save, because an
                                             edit is a fresh claim about
                                             when this was last looked at
          note removed                       red, if the period has gone

        A SMART OBJECTIVE IS THE SAME, once a month, and its figure is
        part of the entry: it is saved with the note and it goes with the
        note, because a red month that still counted towards the target
        would be two answers to one question.

        One the portal counts for itself is not marked by anybody. Its
        note is only a note.
      */
      const fields = { notes: notes, noteSlot: slot };
      if (smart && !text) fields.value = null;
      else if (figure !== undefined) fields.value = figure;
      if (smart && smart.auto) return fields;

      const marks = keys.reduce(function (m, k) {
        return obj.objMarksSet(m, Number(k),
                               text ? obj.OBJ_DONE : obj.OBJ_PENDING);
      }, obj.objMarksRead(had ? had.marks : '', slots));

      const markedAt = {};
      const hadTimes = (had && had.marked_at) || {};
      Object.keys(hadTimes).forEach(function (k) {
        const n = Number(hadTimes[k]);
        if (n > 0) markedAt[String(Number(k))] = n;
      });
      keys.forEach(function (k) {
        if (text) markedAt[k] = at; else delete markedAt[k]; });

      noteMarks = { marks: marks, markedAt: markedAt };
      return Object.assign(fields, noteMarks);
    }, { name: me.name, id: me.id }, noteOwner, others, months);

    // And on the days of it that are in another month.
    for (const p of (shared && shared.made ? periods : [])) {
      if (p === period) continue;
      const there = (await db.query(
        `SELECT notes FROM obj_log WHERE period = $1 AND kind = $2
            AND ref_id = $3 AND owner_id = $4`, [p, kind, ref, noteOwner]))[0];
      if (!there || !twinsIn(there.notes).length) continue;
      await objWrite.writeObjLog(p, kind, ref, function (had) {
        const notes = Object.assign({}, had.notes);
        const markedAt = Object.assign({}, had.marked_at);
        let marks = obj.objMarksRead(had.marks,
                                     obj.objSlotCount(p, task.frequency));
        const keys = twinsIn(notes);
        keys.forEach(function (k) {
          if (text) { notes[k] = again(notes[k]); markedAt[k] = at; }
          else { delete notes[k]; delete markedAt[k]; }
          marks = obj.objMarksSet(marks, Number(k),
                                  text ? obj.OBJ_DONE : obj.OBJ_PENDING);
        });
        return { notes: notes, markedAt: markedAt, marks: marks,
                 noteSlot: Number(keys[0]) || 0 };
      }, { name: me.name, id: me.id }, noteOwner);
    }

    // And on the squares of whoever it is for.
    if (noteOwner) await objWrite.carryNote(task, me, wasOn, saved, people);

    /*
      AND THE REPLY CARRIES THE SQUARE'S NEW COLOUR.

      The note now ticks the square, so the answer has to say what the
      square has become - in the same shape the tick route replies in,
      because the page applies both with the same list of keys. Without
      it a note saves, the panel closes, and the square sits there the
      colour it was until somebody reloads: the press looks like it did
      nothing, which is the exact fault the single-row tick reply was
      built to avoid.
    */
    if (noteMarks && task) {
      const state = obj.objTaskState(task, noteMarks.marks, period,
                                     new Date(), noteMarks.markedAt);
      return res.json({
        ok: true, kind: kind, id: ref, period: period, slot: slot,
        note: saved,
        // Marked for themselves already, so left as they were.
        left: left.map(function (p) { return p.name; }),
        marks: state.marks, slots: state.slots, elapsed: state.elapsed,
        done: state.done, missed: state.missed, silent: state.silent,
        marked: state.marked, late: state.late,
        states: obj.objStateChars(state.cells),
        times: obj.objCellTimes(state.cells),
        open: state.open, onSchedule: state.onSchedule, due: state.due,
        by: me.name, at: Date.now()
      });
    }

    const now = noteMarks
      ? obj.objPlanMonthState(smart, noteMarks, period, new Date(), false)
      : {};
    res.json({ ok: true, kind: kind, id: smart.id, period: period, slot: slot,
               note: saved, state: now.state, at: now.at,
               value: saved ? figure : null });

  } catch (err) {
    if (err.theirs) {
      return res.status(409).json({ ok: false, error: err.message,
                                    note: err.theirs });
    }
    fail(res, err, 'could not save that note');
  }
});


/** The unique role with this id, for somebody who may write on it. */
async function roleToNote(me, ref) {
  const task = (await objRead.readObjTasks()).tasks.filter(function (t) {
    return t.id === ref; })[0];
  if (!task) {
    return { status: 404, error: 'There is no objective with that id.' };
  }
  if (!objWrite.objMayTick(me, task)) {
    const theirs = me.assigned && me.assigned[task.id];
    return { status: 403, error: theirs
      ? ('That objective is assigned to somebody else. Each person ' +
         'keeps their own notes on it.')
      : (me.reason ||
         ('That objective belongs to the ' + task.group + ' module. ' +
          'You can write notes on the ones for your own module.')) };
  }
  return { task: task };
}


// ---------------------------------------------------------------------------
// POST /api/objectives/note-period - one note on every day of a period.
// ---------------------------------------------------------------------------
/*
  Body: { ref_id: 'OJT-014', from: '2026-12-20', to: '2026-12-23', note: '...' }

  For somebody who was away and has caught up. It is the same as writing the
  note on each of those days today, so today is green and the days before it
  are yellow by the rule every other note goes by.

  A DAY SOMEBODY MARKED THEMSELVES IS LEFT AS IT IS. Writing over it would lose
  its note, and turn a green day yellow. One marked on their behalf is not.

  A role that is monthly has each month the period touches. And `for` is who
  else it is on behalf of: the days they have not marked are marked too.
*/
app.post('/api/objectives/note-period', requireAuth, async function (req, res) {
  try {
    const body = req.body || {};
    const bad = function (error) {
      res.status(400).json({ ok: false, error: error }); };
    const from = work.dateOf(body.from), to = work.dateOf(body.to);
    const text = String(body.note || '').trim();
    const periods = obj.objPeriods();
    const now = new Date();

    if (!from || !to) return bad('Choose both dates.');
    if (to < from) return bad('The period ends before it starts.');
    if (new Date(to + 'T00:00:00') > now) {
      return bad('The period cannot go past today.');
    }
    if (periods.indexOf(from.slice(0, 7)) === -1 ||
        periods.indexOf(to.slice(0, 7)) === -1) {
      return bad('Those dates are outside the objective period (' + periods[0] +
                 ' to ' + periods[periods.length - 1] + ').');
    }
    if (!text) return bad('Write the note first.');
    if (text.length > NOTE_MAX) {
      return bad('That note is too long - ' + NOTE_MAX + ' characters at ' +
                 'most, and this one is ' + text.length + '.');
    }

    const me = await objWrite.objWhoAmI(req.user.employeeId, req.user.role);
    const role = await roleToNote(me, String(body.ref_id || '').trim());
    if (role.error) {
      return res.status(role.status).json({ ok: false, error: role.error });
    }
    const task = role.task;
    const owner = objWrite.objTickOwner(me, task);
    const asked = await objWrite.behalfOf(me, task.id, body.for);

    const want = {};                 // the places in each month
    const at = Date.now();           // one moment, because it is one note
    for (const p of periods.filter(function (x) {
      return x >= from.slice(0, 7) && x <= to.slice(0, 7); })) {
      const first = p === from.slice(0, 7) ? Number(from.slice(8)) : 1;
      const last = p === to.slice(0, 7) ? Number(to.slice(8)) : 31;
      const slots = [];
      for (let i = 0; i < obj.objSlotCount(p, task.frequency); i++) {
        const on = obj.objSlotDays(p, task.frequency, i);
        if (on[0] <= last && on[1] >= first) slots.push(String(i));
      }
      if (slots.length) want[p] = slots;
    }
    const months = Object.keys(want);
    if (!months.length) return bad('There is nothing to mark in that period.');

    const has = await objWrite.squaresOf(task.id, [owner].concat(
      asked.map(function (p) { return p.id; })));
    const room = function (id) {
      return months.some(function (m) {
        return objWrite.freeOf((has[id] || {})[m], want[m], id,
                               me.id).length; }); };
    const people = asked.filter(function (p) { return room(p.id); });
    const note = { t: text, by: me.name, id: me.id, at: at, made: at, n: 1,
                   from: from, to: to, for: people };

    let marked = 0;
    for (const id of [owner].concat(people.map(function (p) { return p.id; }))) {
      for (const m of months) {
        marked += await objWrite.putNote(m, task, id,
          { name: me.name, id: me.id }, note,
          function (had) {
            return objWrite.freeOf(had, want[m], id, me.id); });
      }
    }
    if (!marked) return bad('Everything in that period is marked already.');
    const left = asked.filter(function (p) { return people.indexOf(p) === -1; })
      .map(function (p) { return p.name; });
    res.json({ ok: true, marked: marked, left: left });
  } catch (err) {
    fail(res, err, 'could not save that note');
  }
});


/** The SMART objective a milestone belongs to, as the one entry it is. */
async function findSmart(id) {
  const plan = objConnect.connect(
    objGroup.onePerObjective(await objRead.readObjPlan()));
  const lead = plan.leadOf[id] || id;
  let found = null;
  plan.rows.forEach(function (row) {
    row.milestones.forEach(function (m) { if (m.id === lead) found = m; });
  });
  return found;
}


// ===========================================================================
// MESSENGER - reading
// ===========================================================================

// ---------------------------------------------------------------------------
// GET /api/messages/stamp - whether anybody has written anything since.
// ---------------------------------------------------------------------------
/*
  An open chat and the inbox ask this every three seconds, and read the
  messages again only when the answer has changed, so a reply is there as it is
  sent. It is a number in memory that goes up with every message: no question
  to the database, no line in the log, and nothing about who wrote what.
*/
let messageStamp = Date.now();
app.use('/api/messages', function (req, res, next) {
  if (req.method === 'POST' && req.path !== '/read') {
    res.on('finish', function () {
      if (res.statusCode === 200) messageStamp++;
    });
  }
  next();
});
app.get('/api/messages/stamp', tokenOk, function (req, res) {
  res.json({ ok: true, stamp: messageStamp });
});


// ---------------------------------------------------------------------------
// GET /api/messages/mine - this person's own conversations.
// ---------------------------------------------------------------------------
/*
  Ported from myMessages [Messenger.gs:351].

  ONLY VERIFIED THREADS. See the long note in messenger-read.js: a thread
  started from the public sign-in page records what somebody TYPED, not who
  they are, and showing it to the owner of that employee ID would let a
  stranger put words into a colleague's panel.

  That is why a reply to a sign-in-page thread reaches nobody - the exact
  symptom of "I reset his password and sent a reply, and his chatbox is
  empty". The fix is attachSignInThread, not loosening this.
*/
app.get('/api/messages/mine', requireAuth, async function (req, res) {
  try {
    const threads = await msgRead.myThreads(req.user.employeeId);
    res.json({
      ok: true,
      threads: threads,
      unread: threads.reduce(function (n, t) { return n + t.unread; }, 0)
    });
  } catch (err) {
    fail(res, err, 'could not read your messages');
  }
});


// ---------------------------------------------------------------------------
// GET /api/chat/image - one screenshot off one message.
// ---------------------------------------------------------------------------
/*
  Ported from getChatImage [Messenger.gs:565]. The permission check lives
  in messenger-read.js and is the reason this endpoint exists at all - a
  file id is not a permission.

  IT ANSWERS A DATA URI, NOT THE BYTES, and that is the original's shape
  rather than a habit carried over. The page signs every call with a
  bearer token in a header, and an <img src="..."> cannot send a header.
  Serving raw bytes would therefore mean putting the token in the query
  string, where it lands in every proxy log and browser history on the
  way - a worse trade than a slightly larger response for a picture
  somebody has clicked on.

  ONE AT A TIME, which is what the conversation view asks for: a thread
  with three screenshots on each of forty lines must not become a
  hundred-megabyte answer because somebody opened it.
*/
app.get('/api/chat/image', requireAuth, async function (req, res) {
  try {
    const got = await msgRead.chatImageFor(
      req.user.employeeId, req.user.role,
      req.query.message, req.query.file);

    if (!got.ok) {
      /*
        404 AND NOT 403 WHEN IT IS NOT THEIRS. Telling a stranger apart
        "that image does not exist" from "that image exists and is not
        yours" is telling them which ids are real. The message in the
        body still distinguishes them, because it is only ever read by
        somebody who got this far legitimately.
      */
      return res.status(404).json(got);
    }

    res.json({
      ok: true,
      name: got.name,
      size: got.size,
      uri: 'data:' + got.mime + ';base64,' +
           Buffer.from(got.bytes).toString('base64')
    });
  } catch (err) {
    fail(res, err, 'could not open that image');
  }
});


// ---------------------------------------------------------------------------
// POST /api/messages/read - mark the team's replies in ONE query as seen.
// ---------------------------------------------------------------------------
/*
  Ported from markMyMessagesRead [Messenger.gs:367].

  PER QUERY, NOT ALL AT ONCE: opening one conversation is not reading the
  others, and clearing their dots would hide a reply the person has not
  looked at yet.

  Three conditions, all required: the thread exists, it is THEIRS, and it
  is verified. Anything else answers ok:false rather than explaining which
  one failed - the caller has no business knowing whether a thread id they
  do not own exists.
*/
app.post('/api/messages/read', requireAuth, async function (req, res) {
  try {
    const threadId = String((req.body && req.body.thread_id) || '').trim();

    const done = await db.query(
      `UPDATE msg_thread SET unread_by_person = 0
        WHERE thread_id = $1 AND person = $2 AND verified = true
        RETURNING thread_id`,
      [threadId, req.user.employeeId]);

    res.json({ ok: done.length > 0 });
  } catch (err) {
    fail(res, err, 'could not mark those as read');
  }
});


// ---------------------------------------------------------------------------
// GET /api/messages/threads - the team's inbox. ADMINS ONLY.
// ---------------------------------------------------------------------------
app.get('/api/messages/threads', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const threads = await msgRead.listThreads();
      res.json({
        ok: true,
        count: threads.length,
        owed: threads.filter(function (t) { return t.owed; }).length,
        threads: threads
      });
    } catch (err) {
      fail(res, err, 'could not read the inbox');
    }
  });


// ---------------------------------------------------------------------------
// GET /api/messages/waiting - the badge. ADMINS ONLY.
// ---------------------------------------------------------------------------
/*
  How many PEOPLE are owed a word, which is what the sidebar badge shows.

  Messenger.gs:873 - "People, not conversations, and that is the whole of
  this change ... Somebody asks two things and the team answers in one of
  them; the conversation has been had, both of them know it, and the badge
  went on saying 1 for ever."

  COUNTED BY t.key, NOT BY t.person. The key is the card the inbox groups
  by; counting persons instead would merge two cards into one number and
  the badge would contradict the pills it is meant to summarise. See the
  note on it in messenger-read.js.

  Counted from the same listThreads the inbox draws, deliberately: the
  number at the top of the screen and the pills down it come from one
  answer and so cannot differ.

  ANSWERS 0 RATHER THAN FAILING, like the original: "a missing tab is not a
  reason to fail the whole page load." ok:false says so without making the
  sidebar break, and the reason is logged where an admin will see it.
*/
app.get('/api/messages/waiting', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const threads = await msgRead.listThreads();
      const cards = {};
      threads.forEach(function (t) { if (t.owed) cards[t.key] = true; });
      res.json({ ok: true, waiting: Object.keys(cards).length });
    } catch (err) {
      console.error('  messages/waiting: ' + err.message);
      res.json({ ok: false, waiting: 0 });
    }
  });


// ===========================================================================
// MESSENGER - writing
// ===========================================================================

// ---------------------------------------------------------------------------
// POST /api/messages/send - a signed-in person writes.
// ---------------------------------------------------------------------------
/*
  Ported from sendMessage [Messenger.gs:166].

  thread_id is '' to start a new query, or one of THEIRS to add a line to
  it. Checked in the port, not here: a signed-in person who could pass any
  thread id would be writing into somebody else's conversation, signed with
  that person's name.
*/
app.post('/api/messages/send', requireAuth, async function (req, res) {
  try {
    const b = req.body || {};
    const out = await msgWrite.sendMessage(
      req.user.employeeId, b.thread_id, b.topic, b.text, b.name, b.images);
    res.status(out.ok ? 200 : 400).json(out);
  } catch (err) {
    fail(res, err, 'could not send that');
  }
});


// ---------------------------------------------------------------------------
// POST /api/messages/signin - the message box on the PUBLIC sign-in page.
// ---------------------------------------------------------------------------
/*
  Ported from sendUnverifiedMessage [Messenger.gs:310].

  NO requireAuth, AND THAT IS THE POINT. The person most likely to need the
  message box is the one who cannot get in. Everything that protects it is
  inside the port: an hourly cap for the whole door, a per-ID cap, a length
  limit, a shape check on the employee ID, and a thread marked unverified
  that the claimed owner of that ID will never see.

  IT ANSWERS IDENTICALLY WHETHER OR NOT THE EMPLOYEE ID EXISTS. Checking,
  and saying so, would turn this endpoint into a list of everybody who
  works here for anyone willing to try numbers at it. That includes the
  status code and the timing of the reply, not just the words.
*/
app.post('/api/messages/signin', async function (req, res) {
  try {
    const b = req.body || {};
    const out = await msgWrite.sendUnverifiedMessage(b.employee_id, b.text, b.name);
    res.status(out.ok ? 200 : 400).json(out);
  } catch (err) {
    fail(res, err, 'could not send that');
  }
});


// ---------------------------------------------------------------------------
// POST /api/messages/reply - the team answers. ADMINS ONLY.
// ---------------------------------------------------------------------------
app.post('/api/messages/reply', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const b = req.body || {};
      const out = await msgWrite.replyToThread(
        req.user.employeeId, b.thread_id, b.text, b.images);
      res.status(out.ok ? 200 : 400).json(out);
    } catch (err) {
      fail(res, err, 'could not send that reply');
    }
  });


// ---------------------------------------------------------------------------
// POST /api/messages/attach - put a sign-in thread on its account. ADMINS.
// ---------------------------------------------------------------------------
/*
  Ported from attachSignInThread [Messenger.gs:820]. This is the answer to
  "I replied and his chatbox was empty" - a person deciding, one
  conversation at a time, after confirming out of band who they rang.

  AN UNVERIFIED MESSAGE IS NOT EVIDENCE OF ANYTHING. It says somebody typed
  an employee ID into a box on a public web page. The admin pressing this
  has read the thread and knows who they spoke to; nothing is linked by
  matching an ID.
*/
app.post('/api/messages/attach', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const out = await msgWrite.attachSignInThread(
        req.user.employeeId, (req.body || {}).thread_id);
      res.status(out.ok ? 200 : 400).json(out);
    } catch (err) {
      fail(res, err, 'could not attach that conversation');
    }
  });


// ---------------------------------------------------------------------------
// POST /api/messages/delete - destroy a conversation. MASTER ONLY.
// ---------------------------------------------------------------------------
/*
  requireMaster, not requireAdmin, and the original says why: this destroys
  the conversation for the person who wrote it as well as for the team -
  their copy disappears from their own panel with everything they were told
  in it. That is not a thing every admin should be able to do to somebody
  else's record on a mis-click.

  POST rather than DELETE purely for consistency with every other write
  here; the blogspot page posts JSON to all of them.
*/
app.post('/api/messages/delete', requireAuth, requireMaster,
  async function (req, res) {
    try {
      const out = await msgWrite.deleteThread(
        req.user.employeeId, (req.body || {}).thread_id);
      res.status(out.ok ? 200 : 400).json(out);
    } catch (err) {
      fail(res, err, 'could not delete that conversation');
    }
  });


// ---------------------------------------------------------------------------
// GET /api/messages/boot - everything the panel needs to draw itself.
// ---------------------------------------------------------------------------
/*
  Ported from messengerBoot [Messenger.gs:66]. One round trip rather than
  three, because this runs on every page load for every person.
*/
app.get('/api/messages/boot', requireAuth, async function (req, res) {
  try {
    const me = req.user.employeeId;
    const stamp = messageStamp;      // before they are read, never after
    const threads = await msgRead.myThreads(me);
    const rank = rankOf(req.user.role);

    res.json({
      ok: true,
      stamp: stamp,
      signedIn: true,
      faq: await content.faqEntries(),
      threads: threads,
      unread: threads.reduce(function (n, t) { return n + t.unread; }, 0),
      name: await msgWrite.nameOf(me),
      // Whether that name is on their ACCOUNT, as opposed to one they typed
      // into this panel once. The panel asks for a name only while this is
      // false - a box that keeps asking for something already answered is
      // how the same person ends up stored three different ways.
      nameOnAccount: Boolean(await msgWrite.accountNameOf(me)),
      canAnswer: rank >= ROLE_RANK.ADMIN,
      // Deleting a conversation destroys it for the person who wrote it
      // too, so it belongs to whoever owns the dashboard rather than to
      // every admin.
      canDelete: rank >= ROLE_RANK.MASTER
    });
  } catch (err) {
    fail(res, err, 'could not open the message panel');
  }
});


// ===========================================================================
// CONTENT - the FAQ, the meeting links, Knowledge Share, Learnings
// ===========================================================================

// ---------------------------------------------------------------------------
// GET /api/faq - the published questions. NO SIGN-IN.
// ---------------------------------------------------------------------------
/*
  Ported from faqEntries [Questions.gs:53], which takes no token either:
  "The FAQ is on the sign-in page, where nobody has one, and there is
  nothing in it that is not already meant for everybody."

  The one endpoint in this API that is both public and read-only. It cannot
  be made to say anything about who works here, which is the property that
  makes leaving it open safe - unlike /api/messages/signin, which is public
  because it has to be and is defended from the inside.
*/
app.get('/api/faq', async function (req, res) {
  try {
    const faq = await content.faqEntries();
    res.json({ ok: true, count: faq.length, faq: faq });
  } catch (err) {
    fail(res, err, 'could not read the FAQ');
  }
});


// ---------------------------------------------------------------------------
// GET /api/team/photo/:employeeId - one directory photograph.
// ---------------------------------------------------------------------------
/*
  The faces on the EAS Team page, served from here instead of from Google.
  db/23-team-photo.sql says why they moved: the page asked lh3 for
  thirty-seven images at once and most came back as something that was not
  an image, so the directory drew initials.

  REAL BYTES, NOT A DATA URI, which is the opposite of the chat images next
  door. The difference is who asks and how often. A chat screenshot is one
  picture somebody clicked on, fetched with a bearer token the page already
  has; these are thirty-seven faces drawn by <img src> on every visit to
  the directory, and an <img> cannot send a header. So this is a normal
  image response a browser can cache, and the token travels where a browser
  will put it on an image request: nowhere.

  WHICH MEANS THE GUARD IS THE EMPLOYEE ID ITSELF. These are head-and-
  shoulders photographs of colleagues, already shared "anyone with the
  link" in Drive - that is what made them load at all - so this is not
  loosening anything. It is the same picture at a harder-to-guess address.

  CACHED FOR A DAY. A face changes when somebody sends in a new photograph,
  which is a thing that happens once. Without this the directory refetches
  thirty-seven images on every visit and we have rebuilt the problem.
*/
app.get('/api/team/photo/:employeeId', async function (req, res) {
  try {
    const got = await photos.photoOf(req.params.employeeId);
    if (!got) return res.status(404).end();

    res.set('Content-Type', got.mime);
    res.set('Cache-Control', 'private, max-age=86400');
    res.send(got.bytes);
  } catch (err) {
    /*
      NO JSON ERROR BODY. An <img> that gets {"ok":false} draws a broken
      icon either way, and the page's own fallback - the second address,
      then initials - is a better answer than a body nothing will read.
    */
    console.error('[api] team photo: ' + err.message);
    res.status(404).end();
  }
});


// ---------------------------------------------------------------------------
// GET /api/service - the service layers, what EAS does, and the agreement.
// ---------------------------------------------------------------------------
/*
  Ported from the three values Index.html writes into the page at render
  time: window.__EAS_LAYERS__, __EAS_SERVICE_LEVELS__ and __EAS_SLA__.
  Served rather than inlined, because this port has eight pages and
  inlining would mean the same block eight times.

  requireAuth, AND THE SLA BUTTON IS SIGNED-IN ONLY FOR THE SAME REASON.
  App.html hides the button on sign-out and says why: these are internal
  documents, and "leaving it over the sign-in card would hand them to
  somebody who has just been locked out". A signed agreement between two
  companies is not something to serve to anybody who asks.

  NOTHING HERE TOUCHES THE DATABASE. It is three constants and a
  derivation over the KPI list, so there is nothing to go slow or fall
  over - which is why the reconciliation can be answered inline rather
  than being a separate call nobody would make.
*/
app.get('/api/service', requireAuth, function (req, res) {
  try {
    res.json({
      ok: true,
      layers: service.layers(),
      levels: service.SERVICE_LEVELS,
      sla: service.SLA,
      /*
        Whether the derived layers and the quoted agreement still agree.
        Sent so the screen could say something if they ever stop; nothing
        draws it today, and the suite asserts on it.
      */
      check: service.checkLayers()
    });
  } catch (err) {
    fail(res, err, 'could not read the service levels');
  }
});


// ---------------------------------------------------------------------------
// GET /api/links - the portal's own links.
// ---------------------------------------------------------------------------
/*
  Ported from portalLinks [Config.gs:1772]. Every address in it is public -
  a SharePoint site, a blogspot page, Microsoft's own sign-in - which is
  why they can be written down in a file at all. The one entry that is not
  a site carries `view: 'byweekly'` and opens the page of four section
  buttons instead, because the four addresses behind THAT are personal
  OneDrive links and live in a table.

  Signed in, like every other screen. The addresses are not secret, but
  which systems a company uses is not something to hand out to anybody who
  finds the API.
*/
app.get('/api/links', requireAuth, function (req, res) {
  try {
    const links = content.portalLinks();
    res.json({ ok: true, count: links.length, links: links });
  } catch (err) {
    fail(res, err, 'could not read the links');
  }
});


// ---------------------------------------------------------------------------
// GET /api/portal/boot - the front door
// ---------------------------------------------------------------------------
/*
  The portal half of getBootstrap [Code.gs:191]. Index.html hands these to
  the browser inline - `window.__EAS_PORTFOLIO__`, `__EAS_PARTNERS__`,
  `__EAS_LINKS__` - because Apps Script templates the page on the server
  and there is no second round trip to be had. Here there is, so this is
  it, and it is one call rather than three.

  SIGNED IN, AND NOTHING MORE. Every page the portal has carries the
  department's own words and a list of plant codes; none of it names a
  person or says anything that is not on the slide deck it came from. The
  pages that DO - the team directory, the objectives - have their own
  endpoints with their own rules, and this one does not reach them.
*/
app.get('/api/portal/boot', requireAuth, async function (req, res) {
  try {
    res.json({
      ok: true,
      configured: true,
      role: req.user.role,
      canAdmin: rankOf(req.user.role) >= ROLE_RANK.ADMIN,
      username: req.user.employeeId,
      appName: APP_NAME,
      appVersion: APP_VERSION,
      mustChange: await accounts.mustChangeFor(req.user.employeeId),

      portfolio: portalContent.PORTFOLIO,
      partners: portalContent.PARTNERS,
      /*
        The same list the Links page and the hero buttons are both drawn
        from, so a system added to it appears in both by being given a
        `hero` label and nothing else having to change.
      */
      links: content.portalLinks(),

      // The organogram's section bar and the front page's strip read the
      // same list. See portal-content.js.
      sectionMail: portalContent.SECTION_MAIL
    });
  } catch (err) {
    fail(res, err, 'could not open the portal');
  }
});


// ---------------------------------------------------------------------------
// GET /api/portal/team - the directory, grouped and headed.
// ---------------------------------------------------------------------------
/*
  WHY THIS IS NOT /api/team, which already reads the same table.

  That one answers the Master screen's table: employee id, name,
  designation, module, section, office, extension, role, presence. Nine
  columns for a grid with nine headings.

  The directory cards print five more - email, mobile, blood group,
  photograph and note - and they are worked out rather than selected: who
  heads each section, which sections exist, what order they come in, who is
  in each one and in what order, and where the directory and the KPI roster
  disagree. api/team-directory.js is that, proved against readTeam() in
  src/Team.gs by team-equivalence-test.js.

  Adding the five columns to /api/team instead would send thirty-seven
  mobile numbers to a screen that has no field to put them in, and the
  grouping would have to happen in the browser - where the first version of
  the presence dots lived, and where the grey-dot bug came from.

  ---------------------------------------------------------------------------
  THE GUARD IS THE WHOLE SECURITY OF THIS ENDPOINT
  ---------------------------------------------------------------------------

  Team.gs says it plainly, about the Apps Script original:

      "Guarded, and that guard is the only thing between thirty-seven mobile
       numbers and anybody who knows the /exec address."

  Signed in, same as there - everybody in the department needs the
  directory, so it is not restricted further. What has changed for the
  better is that there is no /exec address: requireAuth checks a signed
  token on a server that answers nothing else without one, rather than a
  deployment published to "Anyone" because people without a Google account
  had to be able to reach it.
*/
app.get('/api/portal/team', requireAuth, async function (req, res) {
  try {
    const minutes = String(Number(process.env.PRESENCE_WINDOW_MINUTES) || 8);
    const team = await teamDirectory.read(minutes);

    /*
      THE DRIFT REPORT IS FOR ADMINS, and it is left out rather than hidden
      with CSS. It names people, so a viewer who opened the network tab
      would have the list whatever the page chose to draw - and the page
      has no use for it: a viewer can do nothing about a name that is in
      the directory and not the roster, and would reasonably read the
      notice as the page being broken.
    */
    const canAdmin = rankOf(req.user.role) >= ROLE_RANK.ADMIN;

    res.json({
      ok: true,
      filled: team.filled,
      count: team.count,
      lead: team.lead,
      sections: team.sections,
      canAdmin: canAdmin,
      drift: canAdmin ? team.drift : { missing: [], unknown: [] }
    });
  } catch (err) {
    fail(res, err, 'could not read the directory');
  }
});


// ---------------------------------------------------------------------------
// GET /api/byweekly - where each section keeps its meeting deck.
// ---------------------------------------------------------------------------
app.get('/api/byweekly', requireAuth, async function (req, res) {
  try {
    res.json(await content.byWeeklyLinks());
  } catch (err) {
    fail(res, err, 'could not read the meeting links');
  }
});


// ---------------------------------------------------------------------------
// POST /api/byweekly - set one section's address. MASTER ONLY.
// ---------------------------------------------------------------------------
/*
  NOT IN THE ORIGINAL, where the four addresses are typed straight into the
  BY_WEEKLY tab and refreshByWeeklyLinks() is run from the script editor.
  There is no tab to type into any more, so without this the addresses
  could only be changed with SQL - which is a worse answer than a guarded
  endpoint for something four people need to update when SharePoint
  reissues a share link.

  MASTER, because these addresses are the one piece of this screen that is
  not already public: they are personal OneDrive links carrying their
  owner's work email in the path. Changing one points every colleague at a
  different document.
*/
app.post('/api/byweekly', requireAuth, requireMaster,
  async function (req, res) {
    try {
      const b = req.body || {};
      const out = await content.setByWeeklyLink(b.section, b.url);
      res.status(out.ok ? 200 : 400).json(out);
    } catch (err) {
      fail(res, err, 'could not save that address');
    }
  });


// ---------------------------------------------------------------------------
// GET /api/knowledge - everything the Knowledge Share page needs.
// ---------------------------------------------------------------------------
app.get('/api/knowledge', requireAuth, async function (req, res) {
  try {
    // The RCA portal is this screen's other shelf. See content.js.
    const data = await content.getKnowledge(req.user.employeeId,
                                            String(req.query.shelf || ''));
    data.ok = true;
    /*
      WHETHER THIS ACCOUNT MAY REMOVE SOMEBODY ELSE'S, so the page can
      decide whether to draw the button. The rule itself is enforced on
      the delete route - this only says what is worth drawing, which is
      the same division renderKnShare already works to.
    */
    data.canRemoveAny = String(req.user.role) === 'MASTER';
    res.json(data);
  } catch (err) {
    fail(res, err, 'could not read the shares');
  }
});


// ---------------------------------------------------------------------------
// POST /api/knowledge - post a share. ANYBODY SIGNED IN.
// ---------------------------------------------------------------------------
/*
  No admin check, and that is the screen's whole point. Knowledge.gs:
  "ANYBODY SIGNED IN CAN POST, there is no approval step, and there is no
  naming convention to get wrong." Learnings is the half with the approval
  step; this is the other half.
*/
// ---------------------------------------------------------------------------
// POST /api/knowledge/chunk - one piece of an attachment. SIGNED IN.
// ---------------------------------------------------------------------------
/*
  Ported from addKnowledgeChunk [Knowledge.gs], which sent four-megabyte
  pieces to Drive. They go into knowledge_file as bytea here, and
  db/26-knowledge-file.sql says why not Drive.

  THE PIECES ARE JOINED BY POSTGRESQL, by appending to the row, so nothing
  of the file is ever held in this process. content.addKnowledgeChunk has
  the detail.

  The body limit for this path is set further up with the screenshot
  routes - without it a four-megabyte piece is refused by the parser
  before any of this runs.
*/
app.post('/api/knowledge/chunk', requireAuth, async function (req, res) {
  try {
    const out = await content.addKnowledgeChunk(req.body, req.user.employeeId);
    /*
      400 and not 500 when it is refused: nothing went wrong, the piece
      was not acceptable, and knPost puts the sentence saying why beside
      the file it belongs to.
    */
    res.status(out.ok ? 200 : 400).json(out);
  } catch (err) {
    /*
      THIS ONE SAYS WHAT WENT WRONG, which fail() deliberately does not.

      fail() sends a sentence and puts the real error in eas.log, and
      that is right nearly everywhere: a stranger reading a 500 should
      not be handed the database's internals.

      It is wrong here, and it has cost two rounds to find out. Every
      attachment failure on the machine this runs for came back as the
      words "could not attach that file" - which describes the symptom
      and names nothing - while the cause sat in a log file nobody was
      reading at the moment they needed it. The first guess cost a day;
      the second was wrong too.

      So this route answers with the database's own words. It is an
      internal tool on an office network, behind a sign-in, and the
      person reading the message is the one who has to fix it. The
      error still goes to the log as well.

      Postgres names the two likely ones, so they are turned into
      something to do rather than something to decode.
    */
    const code = err && err.code;
    const say =
      code === '42P01'
        ? 'The attachments table is not there. Run ' +
          'db/26-knowledge-file.sql against this database, as postgres.'
      : code === '42501'
        ? 'The API account may not write to the attachments table. Run ' +
          'the GRANT at the end of db/26-knowledge-file.sql, as postgres.'
      : 'The database refused it: ' + (err && err.message || 'no reason given') +
        (code ? ' [' + code + ']' : '');
    console.error('[api] could not attach that file:', err && err.stack || err);
    res.status(500).json({ ok: false, message: say, code: code || null });
  }
});


// ---------------------------------------------------------------------------
// GET /api/knowledge/file - one stored attachment, as bytes. SIGNED IN.
// ---------------------------------------------------------------------------
/*
  RAW BYTES, NOT A data: URI, which is where this differs from
  /api/chat/image. A screenshot is three megabytes at most and base64 in
  JSON is comfortable; an attachment is twenty, and base64 would make that
  twenty-seven megabytes of string to build, send, parse and hold.

  So the page fetches this with the token, takes the response as a Blob
  and makes a blob: URL for the frame and the download link. That is also
  why there is no token in the URL: an iframe cannot carry an
  Authorization header, and a token in a src= ends up in browser history
  and in this server's own log.
*/
app.get('/api/knowledge/file', requireAuth, async function (req, res) {
  try {
    const got = await content.knowledgeFileBytes(req.query.id);
    if (!got.ok) return res.status(404).json(got);

    res.setHeader('Content-Type', got.mime || 'application/octet-stream');
    res.setHeader('Content-Length', String(got.size));
    /*
      ALWAYS AN ATTACHMENT FILENAME, EVEN INLINE. The page downloads
      through a blob with its own name, so this header is only read when
      somebody opens the address directly - and then a file called
      "file?id=KF..." is worse than useless. nosniff because this serves
      whatever was uploaded, and a browser deciding for itself that an
      upload is HTML is how a stored file becomes a script on this origin.
    */
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition',
      'inline; filename="' + String(got.name).replace(/[^\x20-\x7E]|["\\]/g, '_') + '"');
    res.send(Buffer.from(got.bytes));
  } catch (err) {
    fail(res, err, 'could not open that attachment');
  }
});


// ---------------------------------------------------------------------------
// GET /api/knowledge/preview - a PDF of an attachment. SIGNED IN.
// ---------------------------------------------------------------------------
/*
  WHAT THE OLD VERSION GOT FROM DRIVE.

  Apps Script framed drive.google.com/file/d/<id>/preview and Drive drew
  the .pptx on its own servers, which is why a presentation opened in the
  portal and you read it there. The bytes are here now - the whole point
  of the move - and nothing here or in any browser draws a presentation.

  So it is converted once to PDF and framed, and Chrome's own PDF viewer
  gives back the pages, the page number and the zoom.

  204 AND NOT 404 WHEN THERE IS NO PREVIEW. A missing attachment and an
  attachment that cannot be drawn are different things, and the page does
  different things about them: one is an error, the other is the card
  with the name and the button on it. A 404 for both would have the page
  report a perfectly good .zip as a broken link.
*/
app.get('/api/knowledge/preview', requireAuth, async function (req, res) {
  try {
    const got = await content.knowledgePreview(req.query.id);

    if (!got.ok) {
      if (got.cannot || got.off) {
        return res.status(204)
          .set('X-Preview', got.off ? 'off' : 'cannot')
          .set('X-Preview-Why',
               String(got.message || '').replace(/[^\x20-\x7E]/g, ' ').slice(0, 200))
          .end();
      }
      return res.status(404).json(got);
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(got.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    /*
      inline, because this one really is meant to be drawn rather than
      saved - and under a .pdf name, so somebody who does save it out of
      the viewer gets a sensible file rather than "preview".
    */
    res.setHeader('Content-Disposition',
      'inline; filename="' +
      String(got.name).replace(/\.[A-Za-z0-9]{1,8}$/, '')
        .replace(/[^\x20-\x7E]|["\\]/g, '_') + '.pdf"');
    res.send(Buffer.from(got.bytes));
  } catch (err) {
    fail(res, err, 'could not open that preview');
  }
});


app.post('/api/knowledge', requireAuth, async function (req, res) {
  try {
    const out = await content.createKnowledge(req.user.employeeId, req.body);
    res.status(out.ok ? 200 : 400).json(out);
  } catch (err) {
    fail(res, err, 'could not post that share');
  }
});


// ---------------------------------------------------------------------------
// POST /api/knowledge/delete - the author, or the master.
// ---------------------------------------------------------------------------
/*
  IT WAS THE AUTHOR AND NOBODY ELSE, NOT EVEN A MASTER, and Knowledge.gs
  chose that deliberately: this is a page people post half-finished
  thoughts to, and a note somebody else can delete is a note people
  think twice about writing.

  That reasoning is about PEERS and it still holds for them - nobody can
  reach into a colleague's share. What it does not cover is the case the
  owner of the system actually has: somebody leaves, or posts the same
  thing twice, or attaches the wrong document, and the only person who
  could tidy it up is the one who can no longer sign in. The awkward
  case was called rare; it is not rare, it is just slow.

  So the master is added and nobody else. Not "an admin" - there are
  four of those and the chilling effect would be back - and not as a
  rank check, because this is one named permission rather than a
  ladder.

  ROUTE READS share_id, which is what the page has always sent. It read
  `id`, so shareId arrived empty, the delete matched nothing, and the
  screen said "That share no longer exists" over a share that was still
  there. Both names are accepted now rather than one being corrected,
  because the wrong one is the one in the wild.
*/
app.post('/api/knowledge/delete', requireAuth, async function (req, res) {
  try {
    const b = req.body || {};
    const out = await content.deleteKnowledge(
      req.user.employeeId, b.share_id || b.id,
      String(req.user.role) === 'MASTER');
    res.status(out.ok ? 200 : 400).json(out);
  } catch (err) {
    fail(res, err, 'could not remove that share');
  }
});


// ---------------------------------------------------------------------------
// GET /api/learn - the approved document library.
// ---------------------------------------------------------------------------
/*
  Ported from getLearning [Learn.gs:909]. STILL READ ONLY as far as the
  documents go, and that is correct - "an SOP anybody can edit from a
  browser is not an SOP." The documents arrive by an export of the LEARN
  tab, loaded by import-learn.js.

  ?shelf=archived asks for the Previous Version tab instead of the library.
  No guard on it: the shelf holds documents that were on the library a
  moment ago, so somebody who may read one may read the other, and a reader
  looking for what a process USED to say is the whole reason it exists.
*/
app.get('/api/learn', requireAuth, async function (req, res) {
  try {
    const library = await content.readLearn({
      archived: String(req.query.shelf || '') === 'archived'
    });
    library.ok = true;
    /*
      WHETHER THIS PERSON MAY ARCHIVE, sent with the library rather than
      worked out on the page from the role. The page draws a button from
      it; the endpoint below refuses regardless of what the page drew.
    */
    library.canArchive = rankOf(req.user.role) >= ROLE_RANK.ADMIN;
    res.json(library);
  } catch (err) {
    fail(res, err, 'could not read the library');
  }
});


// ---------------------------------------------------------------------------
// POST /api/learn/archive - supersede a document, or put one back. ADMINS.
// ---------------------------------------------------------------------------
/*
  THE ONE WRITE ON THIS SCREEN, and it does not touch the document. It moves
  a card from the library to the Previous Version tab and records who did
  it; the file in Drive is not renamed, moved or deleted. db/19-learn-archive
  .sql says what that gives up and why it is worth it.

  REVERSIBLE, AND THAT IS NOT A CONVENIENCE. Archiving the wrong SOP is a
  mistake somebody will make - the titles are long and four of them start
  with the same eleven words - and the alternative to a Restore button is an
  admin editing a row in pgAdmin. `restore: true` puts it back.

  ADMIN AND ABOVE, which is what Rudra asked for: "only admins and me can
  archive any files". Checked here and not only on the page, because hiding
  a button does not stop a fetch reaching this.
*/
app.post('/api/learn/archive', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const body = req.body || {};
      const id = String(body.id || '').trim();
      const restore = body.restore === true;

      if (!id) {
        return res.status(400).json({ ok: false, error: 'No document named.' });
      }

      /*
        ARCHIVED_AT AND ARCHIVED_BY ARE CLEARED ON A RESTORE rather than
        left behind. A document back in the library carrying the name of
        whoever once archived it reads as a fact about the document, and it
        is a fact about a decision that has since been undone.
      */
      const got = await db.query(
        `UPDATE learn
            SET archived = $2,
                archived_at = CASE WHEN $2 THEN now() ELSE NULL END,
                archived_by = CASE WHEN $2 THEN $3 ELSE '' END
          WHERE file_id = $1
        RETURNING file_id, title, archived`,
        [id, !restore, req.user.employeeId]);

      if (!got.length) {
        /*
          GONE FROM THE INDEX, not "does not exist". The likeliest cause is
          that somebody deleted the document from Drive and the index has
          been reloaded since the page was opened, and "no such document"
          would send an admin looking for a bug.
        */
        return res.status(400).json({
          ok: false,
          error: 'That document is no longer in the library. It may have ' +
                 'been removed since this page was opened.'
        });
      }

      console.log('  ' + (restore ? 'Restored' : 'Archived') + ' "' +
                  got[0].title + '" by ' + req.user.employeeId);

      res.json({
        ok: true,
        id: got[0].file_id,
        archived: got[0].archived,
        message: restore
          ? 'Back in the library.'
          : 'Moved to Previous Version.'
      });
    } catch (err) {
      fail(res, err, 'could not change that document');
    }
  });


// ---------------------------------------------------------------------------
// The file of a document: a piece of it coming in, and the whole going out.
// ---------------------------------------------------------------------------
/*
  Reading is for anybody signed in, as the library is. The page fetches both
  with its token and frames what comes back: see /api/knowledge/file.
*/
app.post('/api/learn/chunk', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      // Said before it is sent and not after: one of these can be 100 MB.
      const named = learnWrite.unnamed((req.body || {}).name);
      if (named) return res.status(400).json({ ok: false, message: named });
      const out = await learnFile.addPiece(req.body, req.user.employeeId);
      res.status(out.ok ? 200 : 400).json(out);
    } catch (err) {
      fail(res, err, 'could not store that file');
    }
  });

app.get('/api/learn/file', requireAuth, async function (req, res) {
  try {
    const id = String(req.query.id || '');
    const file = await learnFile.find(id);
    if (!file) {
      return res.status(404).json({ ok: false,
                                    error: 'That document is not here.' });
    }
    res.setHeader('Content-Type', learnFile.typeOf(file.name));
    res.setHeader('Content-Length', String(file.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    await learnFile.eachPiece(id, function (bytes) {
      return new Promise(function (resolve, reject) {
        if (res.destroyed) return reject(new Error('the reader went away'));
        res.write(bytes, function (e) { if (e) reject(e); else resolve(); });
      });
    });
    res.end();
  } catch (err) {
    // Half of a file must not look like the whole of one.
    if (res.headersSent) return res.destroy();
    fail(res, err, 'could not open that document');
  }
});

app.get('/api/learn/preview', requireAuth, async function (req, res) {
  try {
    const got = await learnFile.pdfOf(String(req.query.id || ''));
    if (got.none) {
      return res.status(204).set('X-Preview-Why', String(got.message || '')
        .replace(/[^\x20-\x7E]/g, ' ').slice(0, 200)).end();
    }
    if (!got.ok) return res.status(404).json({ ok: false, error: got.message });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type('application/pdf').send(got.bytes);
  } catch (err) {
    fail(res, err, 'could not open that document');
  }
});


// ---------------------------------------------------------------------------
// POST /api/learn/add - put one document into the library. ADMINS.
// ---------------------------------------------------------------------------
/*
  Its file has been uploaded by now, through /api/learn/chunk, and `file` is
  the id that answered with.

  ADMIN, the same as archiving, because it is the same kind of decision
  about the same library - and a viewer who could add documents could put
  anything in front of the whole team.
*/
app.post('/api/learn/add', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const body = req.body || {};
      const done = await learnWrite.add({
        title: body.title,
        file: body.file,
        type: body.type,
        module: body.module,
        business: body.business
      }, req.user.employeeId);

      /*
        400 AND NOT 500 when it is refused. Nothing went wrong here - the
        document was not acceptable, and the sentence saying why is the
        useful part of the answer.
      */
      if (!done.ok) {
        return res.status(400).json({ ok: false, error: done.error });
      }

      console.log('  Added "' + done.title + '" to Learnings by ' +
                  req.user.employeeId);

      res.json({ ok: true, id: done.id, title: done.title,
                 message: 'Added to the library.' });
    } catch (err) {
      fail(res, err, 'could not add that document');
    }
  });


// ---------------------------------------------------------------------------
// POST /api/learn/update - say that a document has changed. ADMINS.
// ---------------------------------------------------------------------------
/*
  "Complete/update at least 2 documents per month" is counted from this
  library, and it could only be added to. `file` is the new file, where there
  is one, as it is for adding.
*/
app.post('/api/learn/update', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const body = req.body || {};
      const done = await learnWrite.update(body.id, {
        title: body.title,
        file: body.file,
        type: body.type,
        module: body.module,
        business: body.business
      }, req.user.employeeId);
      if (!done.ok) {
        return res.status(400).json({ ok: false, error: done.error });
      }

      console.log('  Updated "' + done.title + '" in Learnings by ' +
                  req.user.employeeId);
      res.json({ ok: true, id: done.id, title: done.title });
    } catch (err) {
      fail(res, err, 'could not update that document');
    }
  });


// ---------------------------------------------------------------------------
// POST /api/learn/delete - take one out of the library. ADMINS.
// ---------------------------------------------------------------------------
/*
  With its file, when that is here. One that is still in Drive stays there,
  and comes back with the next import: learn-write.js, remove().
*/
app.post('/api/learn/delete', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const done = await learnWrite.remove((req.body || {}).id);

      if (!done.ok) {
        return res.status(400).json({ ok: false, error: done.error });
      }

      console.log('  Removed "' + done.title + '" from Learnings by ' +
                  req.user.employeeId);

      res.json({ ok: true, title: done.title,
                 wasAddedByHand: done.wasAddedByHand,
                 message: 'Removed from the library.' });
    } catch (err) {
      fail(res, err, 'could not remove that document');
    }
  });


// ===========================================================================
// PROJECTS, EVENTS AND ASSIGNMENTS
// ===========================================================================
/*
  Who may do which of these is work.js's to say: it depends on whose project
  it is. Every change answers with the project as it is after it, which is
  what the page draws next.

  The files are read through /api/learn/file and /api/learn/preview.
*/
app.get('/api/work', requireAuth, async function (req, res) {
  try {
    res.json(Object.assign({ ok: true }, await work.board(req.user)));
  } catch (err) {
    fail(res, err, 'could not read the projects');
  }
});

app.get('/api/work/item', requireAuth, async function (req, res) {
  try {
    const out = await work.one(req.user, req.query.id);
    res.status(out.ok ? 200 : 404).json(out);
  } catch (err) {
    fail(res, err, 'could not read that project');
  }
});

app.post('/api/work/chunk', requireAuth, async function (req, res) {
  try {
    const out = await learnFile.addPiece(req.body, req.user.employeeId);
    res.status(out.ok ? 200 : 400).json(out);
  } catch (err) {
    fail(res, err, 'could not store that file');
  }
});

['save', 'post', 'step', 'remove'].forEach(function (what) {
  app.post('/api/work/' + what, requireAuth, async function (req, res) {
    try {
      const f = req.body || {};
      const out = await work[what](f, req.user);
      if (!out.ok) return res.status(400).json(out);
      if (what === 'remove' && f.note === undefined) return res.json(out);
      res.json(await work.one(req.user, out.id));
    } catch (err) {
      fail(res, err, 'could not save that');
    }
  });
});


// ===========================================================================
// ANNUAL LEAVE
// ===========================================================================
/*
  Replaces TVL-EAS_Annual_Leave_Dashboard.xlsx. db/25-leave.sql has the
  table and why it is shaped that way; api/leave.js has the rules and the
  one decision inside them.

  TWO AUDIENCES, AND THE SPLIT MATTERS MORE HERE THAN ANYWHERE ELSE IN THIS
  SYSTEM:

    /api/leave/*     two people. Everybody's figures, and the ability to
                     record against anybody.
    /api/leave/me    every signed-in account. Their own figures, and
                     nothing that can be pointed at somebody else.

  There is no employee id in /api/leave/me, no query parameter that selects
  a person and no body to send. It reads req.user.employeeId, which came
  from a token this server signed. That is the whole guard, and it is the
  reason the route exists separately instead of /api/leave/person/:id
  growing an "unless it is you" branch - a branch somebody edits later.
*/

/**
 * Express middleware: the Annual Leave screen. Always after requireAuth.
 *
 * NOT A ROLE, and not read from the token. The long note is on the column
 * in db/25-leave.sql; the short version is that leave carries names, dates
 * and sickness, so revoking a sight of it should take effect on the next
 * page load rather than whenever a token happens to expire.
 *
 * Which means a database query per request. Two people use this screen.
 */
async function requireLeave(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ ok: false, error: 'sign in first' });
    }
    if (await leaveStore.hasAccess(req.user.employeeId)) return next();
    /*
      403 AND NOT 404. "You may not" is the truth, and pretending the
      screen does not exist would mean the one person who needs access
      granted cannot tell the difference between a missing feature and a
      missing tick.
    */
    return res.status(403).json({ ok: false,
      error: 'the Annual Leave screen is not open to this account' });
  } catch (err) {
    return fail(res, err, 'could not check leave access');
  }
}

/**
 * THE SECOND LEVEL: may upload, record, and read the ledger.
 *
 * requireLeave above is "may open the screen". Most of the people who
 * need it are given that and no more - they look at where the team
 * stands and that is all they were asked to do.
 *
 * These three are different in kind. A file uploaded here rewrites a
 * year in one press; the ledger is every row of leave, sickness and
 * lateness for all thirty-six people, with the medical certificates
 * hanging off it. The screen hides them from somebody without this,
 * but hiding a card is not a permission - this is, and it is the one
 * that holds.
 *
 * 403 AND NOT 404, for the same reason as requireLeave: somebody who
 * needs it granted has to be able to tell "not for you" from "broken".
 */
async function requireLeaveManage(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ ok: false, error: 'sign in first' });
    }
    if (await leaveStore.canManage(req.user.employeeId)) return next();
    return res.status(403).json({ ok: false,
      error: 'recording leave and reading the ledger are not open to ' +
             'this account' });
  } catch (err) {
    return fail(res, err, 'could not check leave access');
  }
}

/**
 * The year a request is asking about.
 *
 * DEFAULTS TO NOW, BUT NEVER BEFORE THE RECORD STARTS. "The screens should
 * open now, but it will be recorded from January 2027" - and today is still
 * 2026, so opening on the current year opened the screen on a year that has
 * no rows, cannot have any, and is not even offered in the year picker. The
 * screen looked broken on its first load.
 *
 * From January 2027 onwards this is simply the current year.
 */
function askedYear(req) {
  const asked = Number(req.query.year);
  if (asked >= 2000 && asked <= 2100) return Math.trunc(asked);
  return Math.max(leave.FIRST_YEAR, new Date().getFullYear());
}


// ---------------------------------------------------------------------------
// GET /api/leave/can - may I open the screen? EVERY SIGNED-IN ACCOUNT.
// ---------------------------------------------------------------------------
/*
  The smallest possible answer, because the SHELL asks it on every page.

  shell.js owns the sidebar, so it finds out for itself what belongs in it -
  the same reasoning it already uses for the Help badge. The alternative was
  adding leaveAccess to all nine /boot endpoints, which is nine places for
  one of them to be forgotten, and the forgotten one is a page where the
  Annual Leave item silently is not there.

  requireAuth and not requireLeave: the whole point is to answer `false`
  without it being an error.
*/
app.get('/api/leave/can', requireAuth, async function (req, res) {
  try {
    res.json({ ok: true,
               leaveAccess: await leaveStore.hasAccess(req.user.employeeId) });
  } catch (err) {
    fail(res, err, 'could not check leave access');
  }
});


// ---------------------------------------------------------------------------
// GET /api/leave/boot - everything leave.html opens with. LEAVE ACCESS.
// ---------------------------------------------------------------------------
/*
  ONE CALL FOR THE WHOLE SCREEN. The graph, the ledger, the roster the form
  picks from and the sign-in details, together, because the screen is
  useless until all four have arrived and four round trips would draw it
  four times.
*/
app.get('/api/leave/boot', requireAuth, requireLeave,
  async function (req, res) {
    try {
      const year = askedYear(req);
      const [summary, people, mustChange, years, manage] = await Promise.all([
        leaveStore.summary(year),
        leaveStore.people(),
        accounts.mustChangeFor(req.user.employeeId),
        leaveStore.yearsWithRows(),
        leaveStore.canManage(req.user.employeeId)
      ]);

      /*
        THE LEDGER IS FETCHED ONLY FOR SOMEBODY WHO MAY READ IT.

        It would otherwise be fetched for everybody and the card hidden
        from those who should not see it, which is not the same thing:
        every row of leave, sickness and lateness for thirty-six people
        would be in the payload of a screen that merely did not draw
        it, one devtools tab away from anybody holding view access.

        Not fetched, so not sent. The page gets an empty list and is
        told plainly which level it holds, rather than inferring it
        from what happens to be missing.
      */
      const rows = manage ? await leaveStore.rows(year) : [];

      res.json({
        ok: true,
        role: req.user.role,
        /* which of the two levels this account holds */
        canManageLeave: manage,
        /* the years that hold rows, so the picker can offer them */
        years: years,
        canAdmin: rankOf(req.user.role) >= ROLE_RANK.ADMIN,
        username: req.user.employeeId,
        appName: APP_NAME,
        appVersion: APP_VERSION,
        mustChange: mustChange,

        /*
          THE YEAR THE SCREEN OPENS ON is this one, and the record starts at
          January 2027. Both are sent rather than assumed, because a page
          that works out "now" for itself and a server that works it out
          again is two clocks.
        */
        year: year,
        today: new Date().toISOString().slice(0, 10),
        firstYear: leave.FIRST_YEAR,

        limits: leave.LIMIT,
        types: leave.TYPES,
        allowanceTypes: leave.ALLOWANCE_TYPES,
        countedTypes: leave.COUNTED_TYPES,

        summary: summary,
        rows: rows,
        people: people
      });
    } catch (err) {
      fail(res, err, 'could not open the leave screen');
    }
  });


// ---------------------------------------------------------------------------
// GET /api/leave/me - my own leave. EVERY SIGNED-IN ACCOUNT.
// ---------------------------------------------------------------------------
/*
  What the Leave status card on the portal home is drawn from.

  IT TAKES NO EMPLOYEE ID. Not in the path, not in the query, not in a
  body. Somebody who edits the URL gets their own figures back, because
  there is nothing in the request that could ask for anybody else's.
*/
app.get('/api/leave/me', requireAuth, async function (req, res) {
  try {
    const year = askedYear(req);
    const mine = await leaveStore.position(req.user.employeeId, year);

    if (!mine) {
      /*
        An account whose directory row has gone. Answered rather than
        crashed, because the person is signed in and the card has to say
        something: the fix is an HR one, not theirs.
      */
      return res.json({ ok: true, year: year, known: false,
        firstYear: leave.FIRST_YEAR,
        message: 'There is no directory entry for this account yet, so ' +
                 'there is no leave record to show.' });
    }

    res.json({ ok: true, year: year, known: true,
               /* so the card's year picker offers the years the record can
                  actually hold, rather than guessing from the one it got */
               firstYear: leave.FIRST_YEAR,
               /*
                 AND THE YEARS THIS PERSON ACTUALLY HAS ROWS IN.

                 The card's picker counted upwards from FIRST_YEAR, which
                 was right while nothing existed before it. The attendance
                 files carry 2026, so a person could have a whole year of
                 late arrivals on record and no way to look at it - the
                 picker offered 2027 and nothing else.

                 Their own years, not everybody's: this route takes no
                 employee id and shows a person only their own record, so
                 offering a year that is somebody else's would open an
                 empty card with nothing to explain it.
               */
               years: await leaveStore.yearsWithRows(req.user.employeeId),
               person: mine.person, position: mine.position, rows: mine.rows,
               limits: leave.LIMIT, types: leave.TYPES });
  } catch (err) {
    fail(res, err, 'could not read your leave');
  }
});


// ---------------------------------------------------------------------------
// GET /api/leave/summary - the whole team in a year. LEAVE ACCESS.
// ---------------------------------------------------------------------------
app.get('/api/leave/summary', requireAuth, requireLeave,
  async function (req, res) {
    try {
      const year = askedYear(req);
      const out = await leaveStore.summary(year);
      out.ok = true;
      out.limits = leave.LIMIT;
      out.types = leave.TYPES;
      res.json(out);
    } catch (err) {
      fail(res, err, 'could not read the leave summary');
    }
  });


// ---------------------------------------------------------------------------
// GET /api/leave/rows - the ledger. LEAVE ACCESS.
// ---------------------------------------------------------------------------
app.get('/api/leave/rows', requireAuth, requireLeaveManage,
  async function (req, res) {
    try {
      const year = askedYear(req);
      res.json({ ok: true, year: year, rows: await leaveStore.rows(year) });
    } catch (err) {
      fail(res, err, 'could not read the leave rows');
    }
  });


// ---------------------------------------------------------------------------
// GET /api/leave/person/:id - one person, in full. LEAVE ACCESS.
// ---------------------------------------------------------------------------
app.get('/api/leave/person/:id', requireAuth, requireLeave,
  async function (req, res) {
    try {
      const year = askedYear(req);
      const one = await leaveStore.position(String(req.params.id), year);
      if (!one) {
        return res.status(404).json({ ok: false,
          error: 'nobody in the directory has that employee id' });
      }
      res.json({ ok: true, year: year, person: one.person,
                 position: one.position, rows: one.rows });
    } catch (err) {
      fail(res, err, 'could not read that person\'s leave');
    }
  });


// ---------------------------------------------------------------------------
// GET /api/leave/people - the roster the form picks from. LEAVE ACCESS.
// ---------------------------------------------------------------------------
app.get('/api/leave/people', requireAuth, requireLeave,
  async function (req, res) {
    try {
      res.json({ ok: true, people: await leaveStore.people() });
    } catch (err) {
      fail(res, err, 'could not read the directory');
    }
  });


// ---------------------------------------------------------------------------
// POST /api/leave/preview - what an All employees entry would do.
// ---------------------------------------------------------------------------
/*
  A POST THAT CHANGES NOTHING, which is worth the explanation it usually
  gets wrong. It is a POST because it carries the whole form - a date, a
  type, a quantity, a status - and because a GET with six query parameters
  ends up in a browser history and a server log, where a leave entry
  somebody was thinking about does not belong.

  The screen calls it as the form is filled in. It answers who the entry
  reaches, who it skips and why, and who it would push into earned leave or
  past zero, BEFORE the button is pressed. Afterwards it is 36 rows to
  inspect.
*/
app.post('/api/leave/preview', requireAuth, requireLeaveManage,
  async function (req, res) {
    try {
      const body = req.body || {};
      res.json({ ok: true, preview: await leaveStore.preview({
        employeeId: body.employeeId,
        dateFrom: body.dateFrom, dateTo: body.dateTo,
        leaveType: body.leaveType, qty: body.qty, status: body.status
      }) });
    } catch (err) {
      fail(res, err, 'could not work out what that would do');
    }
  });


// ---------------------------------------------------------------------------
// POST /api/leave/add - record it. LEAVE ACCESS.
// ---------------------------------------------------------------------------
/*
  employeeId '*' means every employee who was on the books on dateFrom and
  has not left. One row each, one batch, one transaction: all of them or
  none of them.
*/
app.post('/api/leave/add', requireAuth, requireLeaveManage,
  async function (req, res) {
    try {
      const body = req.body || {};
      const done = await leaveStore.add({
        employeeId: body.employeeId,
        dateFrom: body.dateFrom,
        dateTo: body.dateTo,
        leaveType: body.leaveType,
        qty: body.qty,
        status: body.status,
        remarks: body.remarks,
        attachment: body.attachment
      }, req.user.employeeId);

      /*
        400, not 500. Nothing went wrong - the entry was not acceptable,
        and the sentence saying why is the useful part of the answer. Same
        reasoning as /api/learn/add.
      */
      if (!done.ok) {
        return res.status(400).json({ ok: false, error: done.error });
      }

      console.log('  Recorded ' + done.written + ' leave row' +
                  (done.written === 1 ? '' : 's') +
                  (done.batch ? ' as batch ' + done.batch : '') +
                  ' by ' + req.user.employeeId);

      res.json({ ok: true, written: done.written, ids: done.ids,
                 batch: done.batch, skipped: done.skipped,
                 attached: done.attached,
                 message: (done.written === 1
                   ? 'Recorded.'
                   : 'Recorded for ' + done.written + ' employees.') +
                   (done.attached ? ' ' + done.attached.name + ' attached.'
                                  : '') });
    } catch (err) {
      fail(res, err, 'could not record that leave');
    }
  });


// ---------------------------------------------------------------------------
// POST /api/leave/crosscheck - what HR's file would change. LEAVE ACCESS.
// ---------------------------------------------------------------------------
/*
  READS ONLY. Hand it the text of the export and it answers with the
  comparison: what agrees, what differs, who is in the file but not the
  directory, who is in the directory but not the file.

  Nothing is written here, and that is the point. A month-end import that
  applied itself on upload would be one mis-clicked file away from
  rewriting a year of somebody's leave, and the thing it rewrote would be
  the record HR will be argued from.
*/
app.post('/api/leave/crosscheck', requireAuth, requireLeaveManage,
  async function (req, res) {
    try {
      const parsed = attendance.parse((req.body || {}).text || '');
      if (!parsed.ok) {
        return res.status(400).json({ ok: false, error: parsed.error });
      }
      const clash = await leaveStore.periodClash(parsed.period);
      if (clash) return res.status(400).json({ ok: false, error: clash });
      const roster = await leaveStore.people();
      const recorded = await leaveStore.recordedInPeriod(
        parsed.period.from, parsed.period.to);

      const out = attendance.compare(parsed, recorded, roster);
      res.json({ ok: true, period: out.period, types: parsed.types,
                 changes: out.changes, agreed: out.agreed,
                 unknown: out.unknown, notInFile: out.notInFile,
                 problems: out.problems, people: parsed.people.length });
    } catch (err) {
      fail(res, err, 'could not read that attendance file');
    }
  });


// ---------------------------------------------------------------------------
// POST /api/leave/crosscheck/apply - adopt the file's figures. LEAVE ACCESS.
// ---------------------------------------------------------------------------
/*
  THE FILE IS RE-READ AND RE-COMPARED HERE, and the browser's list of
  differences is not trusted.

  It would be easier to take the rows the screen is showing. But those
  were worked out minutes ago, against figures somebody else may have
  changed since - and they arrive over the wire, where a stale page or a
  mangled request would quietly adopt the wrong numbers. The file is the
  input; the differences are derived from it twice, and the second time
  is the one that gets written.
*/
app.post('/api/leave/crosscheck/apply', requireAuth, requireLeaveManage,
  async function (req, res) {
    try {
      const body = req.body || {};
      const parsed = attendance.parse(body.text || '');
      if (!parsed.ok) {
        return res.status(400).json({ ok: false, error: parsed.error });
      }
      const clash = await leaveStore.periodClash(parsed.period);
      if (clash) return res.status(400).json({ ok: false, error: clash });
      const roster = await leaveStore.people();
      const recorded = await leaveStore.recordedInPeriod(
        parsed.period.from, parsed.period.to);
      const out = attendance.compare(parsed, recorded, roster);

      const done = await leaveStore.applyCrosscheck(
        out.period, out.changes, req.user.employeeId, body.name,
        /*
          The file as it was uploaded, kept against the rows it wrote.
          Optional: a caller that sends only the text still works, and
          the rows simply carry no paper-clip.
        */
        body.file);

      if (!done.ok) {
        return res.status(400).json({ ok: false, error: done.error });
      }

      res.json({ ok: true, batch: done.batch, undone: done.undone,
                 written: done.written, workdays: done.workdays,
                 period: done.period,
                 message: 'Adopted the file for ' + done.period.from +
                   ' to ' + done.period.to + '. ' + done.undone +
                   ' typed row' + (done.undone === 1 ? '' : 's') +
                   ' undone, ' + done.written + ' official figure' +
                   (done.written === 1 ? '' : 's') + ' written.' +
                   (done.workdays ? ' Earned leave for ' +
                     (Number(done.period.to.slice(0, 4)) + 1) +
                     ' is worked out again for ' + done.workdays +
                     (done.workdays === 1 ? ' person.' : ' people.') : '') });
    } catch (err) {
      fail(res, err, 'could not adopt that attendance file');
    }
  });


// ---------------------------------------------------------------------------
// POST /api/leave/undo - take a record back, or put it back. LEAVE ACCESS.
// ---------------------------------------------------------------------------
/*
  requireLeave, the same as recording and deleting. Undo changes what
  everybody's balance says, so it belongs to the two people who keep the
  record - not to the person the row is about, who would otherwise be
  able to undo their own LWP.
*/
app.post('/api/leave/undo', requireAuth, requireLeaveManage,
  async function (req, res) {
    try {
      const body = req.body || {};
      const done = await leaveStore.undo(
        { id: body.id, batch: body.batch }, req.user.employeeId, !!body.restore);

      /* 400, not 500: nothing went wrong, the request did not apply. */
      if (!done.ok) {
        return res.status(400).json({ ok: false, error: done.error });
      }

      res.json({ ok: true, changed: done.changed, undone: done.undone,
                 batch: done.batch,
                 message: (done.undone ? 'Undone' : 'Restored') + ' ' +
                   done.changed + ' row' + (done.changed === 1 ? '' : 's') +
                   (done.undone
                     ? '. The balance is back to what it was.'
                     : '. It counts again.') });
    } catch (err) {
      fail(res, err, 'could not undo that entry');
    }
  });


// ---------------------------------------------------------------------------
// GET /api/leave/file/:id - one attachment, as bytes. SIGNED IN, SEE BELOW.
// ---------------------------------------------------------------------------
/*
  NOT requireLeave. Everybody sees their own record on the Leave status
  card on the portal home, attachments included, so gating this on
  leave_access would leave thirty-four people looking at a paper-clip they
  cannot open.

  Not ungated either. File ids are sequential, so an ungated route is a
  loop that walks the whole company's medical certificates. The rule is
  the same one the card itself follows: your own rows, or you are one of
  the two who may see everybody's.

  RAW BYTES, NOT A data: URI, and no token in the URL - the page fetches
  this with the Authorization header, takes a Blob and makes a blob: URL.
  A token in a query string ends up in browser history and in this
  server's own log.
*/
app.get('/api/leave/file/:id', requireAuth, async function (req, res) {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      return res.status(400).json({ ok: false, error: 'bad attachment id' });
    }

    /*
      canManage AND NOT hasAccess. These files hang off ledger rows, and
      the ledger is the second level - a medical certificate is exactly
      the sort of thing somebody given "see where the team stands" was
      not given. Their own is still theirs, by the rule above.
    */
    const mine = await leaveStore.fileBelongsTo(id, req.user.employeeId);
    if (!mine && !(await leaveStore.canManage(req.user.employeeId))) {
      /*
        404 AND NOT 403, deliberately. 403 would confirm the file exists,
        which over sequential ids tells somebody exactly how many
        certificates have been filed and when. "Not found" is the same
        answer for a file that is not there and a file that is not yours.
      */
      return res.status(404).json({ ok: false, error: 'No such attachment.' });
    }

    const got = await leaveStore.fileBytes(id);
    if (!got) {
      return res.status(404).json({ ok: false, error: 'No such attachment.' });
    }

    res.setHeader('Content-Type', got.mime || 'application/octet-stream');
    res.setHeader('Content-Length', String(got.size));
    /*
      nosniff because this serves whatever somebody uploaded, and a
      browser deciding for itself that an upload is HTML is how a stored
      file becomes a script on this origin - with the token in
      sessionStorage one line away. The CSP is the second lock on the same
      door: even if it were served as HTML, it may load nothing and run
      nothing.
    */
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; " +
      "img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Content-Disposition',
      'inline; filename="' + String(got.name).replace(/[^\x20-\x7E]|["\\]/g, '_') + '"');
    res.send(Buffer.from(got.bytes));
  } catch (err) {
    fail(res, err, 'could not open that attachment');
  }
});


// ---------------------------------------------------------------------------
// POST /api/leave/delete - one row, or a whole batch. LEAVE ACCESS.
// ---------------------------------------------------------------------------
app.post('/api/leave/delete', requireAuth, requireLeaveManage,
  async function (req, res) {
    try {
      const body = req.body || {};
      const done = await leaveStore.remove(
        { id: body.id, batch: body.batch }, req.user.employeeId);

      if (!done.ok) {
        return res.status(400).json({ ok: false, error: done.error });
      }

      res.json({ ok: true, removed: done.removed, batch: done.batch,
                 message: done.removed === 1
                   ? 'Removed.'
                   : 'Removed ' + done.removed + ' rows.' });
    } catch (err) {
      fail(res, err, 'could not remove that');
    }
  });


// ---------------------------------------------------------------------------
// Leave access, from the Accounts screen. MASTER.
// ---------------------------------------------------------------------------
/*
  requireMaster, matching every other permission change in this system:
  granting a sight of everybody's leave is the same kind of act as changing
  a role, and Auth.gs guards those with MASTER.
*/
app.get('/api/leave/access', requireAuth, requireMaster,
  async function (req, res) {
    try {
      res.json({ ok: true, accounts: await leaveStore.accessList() });
    } catch (err) {
      fail(res, err, 'could not read who has leave access');
    }
  });

app.post('/api/leave/access', requireAuth, requireMaster,
  async function (req, res) {
    try {
      const body = req.body || {};
      const done = await leaveStore.setAccess(body.employeeId, body.on,
                                              body.manage);
      if (!done.ok) {
        return res.status(400).json({ ok: false, error: done.error });
      }
      const level = !done.leaveAccess ? 'taken from '
                  : done.leaveManage ? 'granted in full to '
                  : 'granted, to look at, to ';
      console.log('  Leave access ' + level + done.employeeId +
                  ' by ' + req.user.employeeId);
      res.json({ ok: true, employeeId: done.employeeId,
                 leaveAccess: done.leaveAccess,
                 leaveManage: done.leaveManage,
                 message: !done.leaveAccess
                   ? 'They can no longer open the Annual Leave screen.'
                   : done.leaveManage
                     ? 'They can now open the Annual Leave screen, upload ' +
                       'the attendance file, record leave and read the ledger.'
                     : 'They can now see where the team stands on the Annual ' +
                       'Leave screen. Uploading, recording and the ledger ' +
                       'are not open to them.' });
    } catch (err) {
      fail(res, err, 'could not change leave access');
    }
  });


// ===========================================================================
// KPI 1 - Error/Issue Resolution Time
// ===========================================================================

// ---------------------------------------------------------------------------
// GET /api/kpi1 - the figures for a month, a quarter, a list, or all of it.
// ---------------------------------------------------------------------------
/*
  Ported from getKpi1 [Kpi.gs:599].

      ?month=2026-10            one month
      ?month=2026-Q3            a company quarter
      ?month=2026-01,2026-08    two months, without the six between them
      ?month=ALL                every month there is

  ?standard=EAS scores the same tickets against the internal target of
  99.50 instead of the policy's 90.00. NOTHING IS STORED PER STANDARD - the
  counts are facts about the month and the bands are judgements against a
  target, worked out when the screen is drawn. That is what lets one set of
  tickets be read either way with no second table and no re-import.

  SCORED FROM THE TICKETS, NOT FROM A CACHE. See the note at the top of
  kpi-read.js for why the KPI_MONTHLY cache is not ported and why dropping
  it preserves, rather than threatens, the rule that an all-months figure
  is not an average of monthly ones.
*/
app.get('/api/kpi1', requireAuth, async function (req, res) {
  try {
    // Defaults to every month, which is what the screen opens on.
    const month = String(req.query.month || 'ALL').trim() || 'ALL';
    const out = await kpiRead.readKpi1(month, req.query.standard);
    out.ok = true;
    out.months = await kpiRead.monthsAvailable();
    res.json(out);
  } catch (err) {
    fail(res, err, 'could not read the KPI figures');
  }
});


// ---------------------------------------------------------------------------
// GET /api/kpi1/compare - KPI 1 across several months at once.
// ---------------------------------------------------------------------------
/*
  Ported from getKpiComparison [Kpi.gs:825].

      ?months=2026-08,2026-09,2026-10

  FOLLOWS THE SAME ?standard TOGGLE as /api/kpi1, and that is not a
  convenience. The two screens read the same counts, so judging them
  against different targets puts the same section in the same month in two
  different bands - which happened on the live system when the target
  moved and only one of the two recomputed.
*/
// ---------------------------------------------------------------------------
// GET /api/kpi1/boot - the few things the screen needs that /api/kpi1 lacks
// ---------------------------------------------------------------------------
/*
  The KPI 1 half of getBootstrap [Code.gs:191]. Most of what that sent is
  already in the /api/kpi1 reply - the months, the target, the standard's
  label - so this carries only the three things that are not.

  THE COVERAGE LINE IS ABOUT THE DATABASE, NOT THE VIEW. "January 2026 to
  September 2026" does not say whether September is a whole month or the
  first four days of one, and that decides whether the period's rate means
  anything yet: an export taken mid-month scores a month that is still
  running. The month picker says which slice you are reading; this says how
  much there is to read, which is a different question.

  BOTH STANDARDS, in the order the toggle shows them. The screen reads its
  labels, targets and band edges from here rather than repeating them, so a
  figure printed on the toggle cannot disagree with the figure the server
  scored against.
*/
app.get('/api/kpi1/boot', requireAuth, async function (req, res) {
  try {
    const span = (await db.query(
      `SELECT coalesce(to_char(min(request_date) AT TIME ZONE $1,
                               'YYYY-MM-DD'), '') AS from_day,
              coalesce(to_char(max(request_date) AT TIME ZONE $1,
                               'YYYY-MM-DD'), '') AS to_day,
              count(*)::int                       AS tickets
         FROM ticket
        WHERE request_date IS NOT NULL`, ['Asia/Dhaka']))[0];

    // How many ticket uploads the history still claims. With no tickets
    // stored, that is the "a run was killed part way" case, and the screen
    // says so rather than reporting an empty month.
    const logged = (await db.query(
      `SELECT count(*)::int AS n FROM upload_run
        WHERE upper(coalesce(report_types, '')) NOT LIKE '%FEEDBACK%'
          AND rows_added > 0`))[0].n;

    res.json({
      ok: true,
      configured: true,
      role: req.user.role,
      canAdmin: rankOf(req.user.role) >= ROLE_RANK.ADMIN,

      /*
        WHO, for the shell's top bar, as getBootstrap sends it [Code.gs:199].

        THIS WAS MISSING AND IT SHOWED. The pages had only what /api/login
        handed back, which they hold for as long as the tab lives - so after
        a reload, with a perfectly good token in sessionStorage and nobody
        to ask, "Signed in as" printed the ROLE. Everybody who refreshed the
        page was told they were signed in as MASTER.

        From the TOKEN, never from the body: req.user is what requireAuth
        verified a signature over.
      */
      username: req.user.employeeId,

      /*
        WHETHER THEY ARE STILL ON A PASSWORD SOMEBODY ELSE CHOSE.

        The sign-in reply carries this too, but that is only read by the
        tab that did the signing in. After a reload the token is still good
        and nothing has asked - so without it here, somebody could sign in
        with a one-time password, press F5, and never see the card that
        makes them choose their own. The whole point of a reset is that the
        password a master handed over is temporary.
      */
      mustChange: await accounts.mustChangeFor(req.user.employeeId),

      // For the shell's brand block, as getBootstrap sends them for the same
      // block [Code.gs:205]. From the server, not the page: the version is a
      // statement about what is deployed, and a copy inside a .html file that
      // the browser has cached can outlive the deployment it describes.
      appName: APP_NAME,
      appVersion: APP_VERSION,

      standards: [kpi.KPI_RESOLUTION, kpi.KPI_RESOLUTION_EAS],
      // For the chart labels: 'Supply Chain Applications' does not fit on an
      // axis, and dropping the word 'Applications' leaves it two words where
      // its neighbours have one. SCA is what that team calls itself.
      sections: roster.SECTIONS,

      ticketFrom: span.from_day,
      ticketTo: span.to_day,
      stats: { tickets: span.tickets, ticketUploads: logged }
    });
  } catch (err) {
    fail(res, err, 'could not open the KPI 1 screen');
  }
});


// ---------------------------------------------------------------------------
// GET /api/kpi1/affiliates - which affiliates have tickets in this period
// ---------------------------------------------------------------------------
/*
  listAffiliates [Kpi.gs:485]. Fills one dropdown, so it returns names and
  counts and nothing else - no person is named by it.
*/
app.get('/api/kpi1/affiliates', requireAuth, async function (req, res) {
  try {
    const month = String(req.query.month || 'ALL').trim() || 'ALL';
    res.json({ ok: true, affiliates: await kpiRead.affiliateList(month) });
  } catch (err) {
    fail(res, err, 'could not list the affiliates');
  }
});


// ---------------------------------------------------------------------------
// GET /api/kpi1/by-affiliate - one affiliate's people, scored from its tickets
// ---------------------------------------------------------------------------
/*
  getPeopleByAffiliate [Kpi.gs:518]. The standard is passed through because
  these rows sit in the same table as rows scored by /api/kpi1 - band them
  against a different target and the table contradicts itself halfway down.
*/
app.get('/api/kpi1/by-affiliate', requireAuth, async function (req, res) {
  try {
    const month = String(req.query.month || 'ALL').trim() || 'ALL';
    const out = await kpiRead.peopleByAffiliate(month, req.query.affiliate,
                                                req.query.standard);
    res.json(Object.assign({ ok: true }, out));
  } catch (err) {
    fail(res, err, 'could not read the affiliate figures');
  }
});


// ---------------------------------------------------------------------------
// GET /api/summary/boot - the indicators, the database, and the backups
// ---------------------------------------------------------------------------
/*
  The Summary half of getBootstrap [Code.gs:191]. Three cards: every
  indicator's target, bands and achievement; what is actually in the
  database; and whether the backups are happening.

  THE SECOND CARD IS THE POINT OF THIS SCREEN. App.html: "What is actually
  in the database, per KPI, beside what the history claims. When the two
  disagree this is the screen that says so plainly instead of leaving it to
  be inferred from an empty dashboard." So the counts are read from the
  tables themselves and the upload totals from the log, and the screen puts
  them next to each other.

  Any signed-in person. It names no individual and carries no figure that
  is not already on a dashboard they can open.
*/
app.get('/api/summary/boot', requireAuth, async function (req, res) {
  try {
    const [counts, months, quarters, feedbackMonths, audit, health] =
      await Promise.all([
        db.query(`
          SELECT
            (SELECT count(*)::int FROM ticket)   AS tickets,
            (SELECT count(*)::int FROM training) AS feedback,
            (SELECT count(*)::int FROM upload_run
              WHERE report_types NOT LIKE '%FEEDBACK%'
                AND notes NOT LIKE 'deleted%')   AS ticket_uploads,
            (SELECT count(*)::int FROM upload_run
              WHERE report_types LIKE '%FEEDBACK%'
                AND notes NOT LIKE 'deleted%')   AS feedback_uploads`),
        kpiRead.monthsAvailable(),
        kpi2Read.feedbackQuarters(),
        kpi2Read.feedbackMonths(),
        uploads.auditFeedback(),
        /*
          The backups, which have their own endpoint and are deliberately
          unguarded there. Folded in here so the screen is one call rather
          than two, and wrapped because a backup folder that cannot be read
          must not take the whole screen down with it - not being able to
          say how the backups are is itself worth showing.
        */
        backup.backupHealth().catch(function (err) {
          console.error('[api] backup health unreadable: ' + err.message);
          return null;
        })
      ]);

    const n = counts[0];

    res.json({
      ok: true,
      configured: true,
      role: req.user.role,
      canAdmin: rankOf(req.user.role) >= ROLE_RANK.ADMIN,
      username: req.user.employeeId,
      appName: APP_NAME,
      appVersion: APP_VERSION,
      mustChange: await accounts.mustChangeFor(req.user.employeeId),

      kpiList: kpiConfig.KPI_LIST,
      kpiPolicy: kpiConfig.POLICY,
      kpi1Standards: kpiConfig.KPI1_STANDARDS,

      sections: roster.SECTIONS,
      availableMonths: months,
      feedbackQuarters: quarters,
      feedbackMonths: feedbackMonths,

      stats: {
        tickets: n.tickets,
        feedback: n.feedback,
        ticketUploads: n.ticket_uploads,
        feedbackUploads: n.feedback_uploads
      },
      orphanedFeedback: audit.orphans,

      backup: health
    });
  } catch (err) {
    fail(res, err, 'could not open the summary screen');
  }
});


// ---------------------------------------------------------------------------
// GET /api/compare/boot - what the Comparison screen needs before it can draw
// ---------------------------------------------------------------------------
/*
  The comparison half of getBootstrap [Code.gs:191]: the four indicators,
  KPI 1's two standards, and the periods each live KPI actually has data
  for. Two lists and not one, because they are different questions - KPI 1
  compares months and KPI 2 compares quarters, and offering ticket months
  for a training comparison produced four columns of "No data".

  ALL FOUR INDICATORS ARE SENT, including the two with no ingest. App.html:
  "Every KPI is selectable - a disabled option tells you nothing about why."
  Picking one without data gets an explanation instead of an empty screen.
*/
app.get('/api/compare/boot', requireAuth, async function (req, res) {
  try {
    const [months, quarters] = await Promise.all([
      kpiRead.monthsAvailable(),
      kpi2Read.feedbackQuarters()
    ]);

    res.json({
      ok: true,
      configured: true,
      role: req.user.role,
      canAdmin: rankOf(req.user.role) >= ROLE_RANK.ADMIN,
      username: req.user.employeeId,
      appName: APP_NAME,
      appVersion: APP_VERSION,
      mustChange: await accounts.mustChangeFor(req.user.employeeId),

      /*
        The sections, for the chart's axis. shortLabel() turns 'Supply Chain
        Applications' into 'SCA' - the full name does not fit under a bar,
        and truncating it in CSS would hide which section you are looking
        at rather than shorten it.
      */
      sections: roster.SECTIONS,

      kpiList: kpiConfig.KPI_LIST,
      kpiPolicy: kpiConfig.POLICY,
      kpi1Standards: kpiConfig.KPI1_STANDARDS,

      availableMonths: months,
      feedbackQuarters: quarters
    });
  } catch (err) {
    fail(res, err, 'could not open the comparison screen');
  }
});


// ---------------------------------------------------------------------------
// GET /api/help/boot - the published answers and the team's inbox
// ---------------------------------------------------------------------------
/*
  The Help half of getBootstrap [Code.gs:191], plus loadHelp [App.html:12717]
  which made two calls where this makes one.

  THE INBOX IS FETCHED ONLY FOR SOMEBODY WHO MAY READ IT. listThreads()
  loads every conversation and every line in it, which is the most
  expensive read in this API; doing it for a viewer whose screen will
  refuse to draw it as well would be paying that price to throw the answer
  away. A viewer gets the FAQ, which is the half of this screen that is
  theirs - and /api/messages/threads still refuses them on its own, because
  what the screen sends is never what decides.

  SIGNED IN, NOT ADMIN. The sidebar only offers this screen to ADMIN and
  above, but the FAQ behind it is public enough to sit on the sign-in page,
  so a viewer who types the URL gets the published answers rather than a
  403 - which is exactly what the original does with the one card marked
  data-admin-only and the other not.
*/
app.get('/api/help/boot', requireAuth, async function (req, res) {
  try {
    const rank = rankOf(req.user.role);
    const canAnswer = rank >= ROLE_RANK.ADMIN;

    const [faq, threads] = await Promise.all([
      content.faqEntries(),
      canAnswer ? msgRead.listThreads() : Promise.resolve([])
    ]);

    /*
      PEOPLE, NOT CONVERSATIONS, counted by t.key - the same card the
      inbox groups by and the same number the sidebar badge shows.
      Messenger.gs:873 settled this: "Somebody asks two things and the team
      answers in one of them; the conversation has been had, both of them
      know it, and the badge went on saying 1 for ever."

      Counted here from the threads this call already has rather than
      fetched again, so the badge, the heading and the pills on the cards
      come from one answer and cannot disagree.
    */
    const cards = {};
    threads.forEach(function (t) { if (t.owed) cards[t.key] = true; });
    const waiting = Object.keys(cards).length;

    res.json({
      ok: true,
      configured: true,
      role: req.user.role,
      canAdmin: canAnswer,
      username: req.user.employeeId,
      appName: APP_NAME,
      appVersion: APP_VERSION,
      mustChange: await accounts.mustChangeFor(req.user.employeeId),

      faq: faq,
      canAnswer: canAnswer,
      /*
        Deleting a conversation destroys it for the person who wrote it
        too, so it belongs to whoever owns the dashboard rather than to
        every admin. The same line /api/messages/boot draws.
      */
      canDelete: rank >= ROLE_RANK.MASTER,
      threads: threads,
      waiting: waiting
    });
  } catch (err) {
    fail(res, err, 'could not open the help screen');
  }
});


// ---------------------------------------------------------------------------
// GET /api/help/inbox - the inbox again, for the poll. ADMINS ONLY.
// ---------------------------------------------------------------------------
/*
  What the sixty-second refresh asks for, and what a reply asks for
  afterwards. The same threads /api/messages/threads returns, with the
  people-waiting count beside them so the badge moves with the list.

  A SECOND ENDPOINT RATHER THAN A SECOND CALL. The screen needs the threads
  and the count together every single time it refreshes, and two calls can
  land either side of somebody sending a message - leaving a badge that
  disagrees with the cards underneath it, which is the exact fault
  App.html records as "three answers to one question".
*/
app.get('/api/help/inbox', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const threads = await msgRead.listThreads();
      const cards = {};
      threads.forEach(function (t) { if (t.owed) cards[t.key] = true; });
      res.json({
        ok: true,
        threads: threads,
        count: threads.length,
        waiting: Object.keys(cards).length
      });
    } catch (err) {
      fail(res, err, 'could not read the inbox');
    }
  });


app.get('/api/kpi1/compare', requireAuth, async function (req, res) {
  try {
    const months = String(req.query.months || '')
      .split(',').map(function (m) { return m.trim(); }).filter(Boolean);
    const out = await kpiRead.kpiComparison(months, req.query.standard);
    out.ok = true;
    out.months = await kpiRead.monthsAvailable();
    res.json(out);
  } catch (err) {
    fail(res, err, 'could not compare those months');
  }
});


// ---------------------------------------------------------------------------
// GET /api/accounts - who has a login. ADMINS ONLY.
// ---------------------------------------------------------------------------
/*
  requireAuth FIRST, then requireAdmin. Express runs middleware in the order
  written, and requireAdmin reads req.user, which requireAuth is what puts
  there. Written the other way round it would read undefined and refuse
  everybody - which at least fails safe, but for the wrong reason.

  Note what is NOT selected: password_hash. There is no reason for a hash
  to travel to a browser, so it does not, not even for an admin.
*/
app.get('/api/accounts', requireAuth, requireAdmin, async function (req, res) {
  try {
    const rows = await db.query(`
      SELECT t.employee_id, t.full_name, a.role, a.must_change, a.last_login_at
        FROM team t
        JOIN account a ON a.employee_id = t.employee_id
       ORDER BY a.role DESC, t.full_name
    `);
    res.json({ ok: true, count: rows.length, accounts: rows });
  } catch (err) {
    fail(res, err, 'could not list accounts');
  }
});


// ===========================================================================
// THE ACCOUNTS SCREEN - master only, every one of them
// ===========================================================================
/*
  Ported from the MASTER section of src/Auth.gs. Its opening note applies
  here with more force than it did there:

      "Every one of these is master-only, checked on the server. The master
       screen is hidden from everyone else in the interface, but hiding is a
       courtesy: google.script.run.masterSetRole(...) can be typed into any
       visitor's console, so the guard is what actually holds."

  There it was a console. Here it is a URL on the network, so requireMaster
  is on every single route below, and the actor is taken from req.user -
  which requireAuth put there after verifying a signature - and never from
  the body. Every row the log gains says who did it, and the body cannot
  lie about that.
*/

/** What the Accounts screen needs before it can draw. */
app.get('/api/master/boot', requireAuth, requireMaster,
  async function (req, res) {
    try {
      const team = (await db.query(
        'SELECT count(*)::int AS n FROM team'))[0].n;

      res.json({
        ok: true,
        configured: true,
        role: req.user.role,
        canAdmin: true,
        username: req.user.employeeId,

      /*
        WHETHER THEY ARE STILL ON A PASSWORD SOMEBODY ELSE CHOSE.

        The sign-in reply carries this too, but that is only read by the
        tab that did the signing in. After a reload the token is still good
        and nothing has asked - so without it here, somebody could sign in
        with a one-time password, press F5, and never see the card that
        makes them choose their own. The whole point of a reset is that the
        password a master handed over is temporary.
      */
      mustChange: await accounts.mustChangeFor(req.user.employeeId),
        appName: APP_NAME,
        appVersion: APP_VERSION,

        /*
          HOW MANY PEOPLE THERE ARE TO HAVE LOGINS, which is the count the
          screen prints beside the accounts total. Informational only - see
          the note on the sign-ups box in Index.html: it closes when the
          master says so, never on reaching a number.
        */
        teamSize: team,

        /*
          THE SIGN-UPS SWITCH IS NOT PORTED, and the screen says so rather
          than drawing a control that does nothing. In Apps Script the
          switch governs registerAccount(), which lets anybody who reaches
          the URL claim an employee ID that has no account yet. There is no
          such door here: the only way an account comes into being is a
          master writing an employee ID down on this screen. A switch over
          a door that does not exist is worse than no switch, because it
          looks like a security control and is not one.
        */
        signups: { ported: false, open: false }
      });
    } catch (err) {
      fail(res, err, 'could not open the accounts screen');
    }
  });


/** Everyone, with enough about each to manage them. Never a hash. */
app.get('/api/master/accounts', requireAuth, requireMaster,
  async function (req, res) {
    try {
      res.json({ ok: true, accounts: await accounts.listAccounts() });
    } catch (err) {
      fail(res, err, 'could not list the accounts');
    }
  });


/** The sign-in log, newest first. Pruned on the way out. */
app.get('/api/master/log', requireAuth, requireMaster,
  async function (req, res) {
    try {
      res.json({ ok: true, log: await accounts.auditLog(req.query.limit) });
    } catch (err) {
      fail(res, err, 'could not read the sign-in log');
    }
  });


/** An employee ID gets a role, whether or not it has an account yet. */
app.post('/api/master/grant', requireAuth, requireMaster,
  async function (req, res) {
    try {
      const b = req.body || {};
      const out = await accounts.grantToEmployeeId(
        req.user.employeeId, b.employee_id, b.role);
      res.json(Object.assign({ ok: true }, out));
    } catch (err) {
      fail(res, err, 'could not give that access');
    }
  });


/*
  Makes sure an ID can sign in, without touching the role it already has.

  THE "ANNUAL LEAVE" ENTRY IN THE ROLE BOX LANDS HERE, and the reason it
  is not /api/master/grant is that grant needs a role to give. Two of the
  three people this was asked for already have one - one of them is an
  admin - and granting leave through an endpoint that must name a role
  would have demoted him to whatever the box happened to be showing.

  The leave flag itself is still set by /api/leave/access, exactly as the
  tick used to set it. Two permissions, two tables, two calls.
*/
app.post('/api/master/account', requireAuth, requireMaster,
  async function (req, res) {
    try {
      const b = req.body || {};
      const out = await accounts.ensureAccountFor(
        req.user.employeeId, b.employee_id);
      res.json(Object.assign({ ok: true }, out));
    } catch (err) {
      fail(res, err, 'could not give that access');
    }
  });


/** Gives or takes away admin. */
app.post('/api/master/role', requireAuth, requireMaster,
  async function (req, res) {
    try {
      const b = req.body || {};
      const out = await accounts.setRole(
        req.user.employeeId, b.employee_id, b.role);
      res.json(Object.assign({ ok: true }, out));
    } catch (err) {
      fail(res, err, 'could not change that role');
    }
  });


/** A name, or where somebody's alerts go. */
app.post('/api/master/details', requireAuth, requireMaster,
  async function (req, res) {
    try {
      const b = req.body || {};
      /*
        undefined MEANS "LEAVE IT ALONE" AND null DOES NOT SURVIVE JSON AS
        undefined - it arrives as null, which setDetails also reads as
        leave-alone. Both spellings have to mean the same thing here,
        because the screen sends one field and null for the other.
      */
      const out = await accounts.setDetails(
        req.user.employeeId, b.employee_id, b.full_name, b.email);
      res.json(Object.assign({ ok: true }, out));
    } catch (err) {
      fail(res, err, 'could not save that');
    }
  });


/**
 * A new password for somebody locked out. The password comes back ONCE.
 *
 * It is in the response body and nowhere else: not in the log row, which
 * records only that a reset happened and who did it, and not in any column
 * it could be read back from.
 */
app.post('/api/master/reset', requireAuth, requireMaster,
  async function (req, res) {
    try {
      const out = await accounts.resetPassword(
        req.user.employeeId, (req.body || {}).employee_id);
      res.json(Object.assign({ ok: true }, out));
    } catch (err) {
      fail(res, err, 'could not reset that password');
    }
  });


/** Takes a login away altogether. */
app.post('/api/master/remove', requireAuth, requireMaster,
  async function (req, res) {
    try {
      const out = await accounts.removeAccount(
        req.user.employeeId, (req.body || {}).employee_id);
      res.json(Object.assign({ ok: true }, out));
    } catch (err) {
      fail(res, err, 'could not remove that login');
    }
  });


// ---------------------------------------------------------------------------
// POST /api/password - somebody changing their own
// ---------------------------------------------------------------------------
/*
  requireAuth AND NOT requireMaster: this is the one thing on this page
  everybody may do. The employee ID comes from the token, never from the
  body, so it cannot be pointed at a colleague - changeMyPassword takes no
  ID argument at all for that reason.

  It is also the other half of a reset. Without it, must_change would be a
  flag nothing could ever clear, and resetting somebody's password would
  leave them permanently holding a password a master chose for them.
*/
app.post('/api/password', requireAuth, async function (req, res) {
  try {
    const b = req.body || {};
    const out = await accounts.changeMyPassword(
      req.user.employeeId, b.current, b.next, b.confirm);
    res.json({ ok: true, username: out.username });
  } catch (err) {
    fail(res, err, 'could not change your password');
  }
});


// ---------------------------------------------------------------------------
// KPI 2 - SAP User Training Satisfaction & Feedback.
// ---------------------------------------------------------------------------
/*
  Any signed-in person, as getKpi2 is. It is the department's own training
  feedback, not a personnel record, and hiding it from the people who gave
  it would be an odd way to ask them for more.

  IT IS NOT A POLICY KPI, and the response says so in every reply. Config.gs:
  TVL-KPI-001 section 5.3 gives EAS three KPIs and this is not one of them,
  so it "must never be presented as though it were". `policy: false` travels
  with the figures rather than being something the page has to remember.
*/
// ---------------------------------------------------------------------------
// GET /api/kpi2/boot - what the KPI 2 screen needs before it can draw
// ---------------------------------------------------------------------------
/*
  The KPI 2 half of getBootstrap [Code.gs:191]: the indicator's own
  definition, the quarters there is feedback for, and the orphan count.

  KPI 2 IS NOT A POLICY KPI AND THAT TRAVELS WITH IT. Config.gs is blunt
  about it - TVL-KPI-001 section 5.3 gives EAS three KPIs and this is not
  one of them, so it "must never be presented as though it were". The
  screen prints that, which means the screen has to be told.

  The orphan count goes to everybody, as it does on the Uploads screen and
  for the same reason: a viewer reading a figure inflated by responses
  nobody can account for should be told, whether or not they can fix it.
*/
app.get('/api/kpi2/boot', requireAuth, async function (req, res) {
  try {
    const [quarters, audit] = await Promise.all([
      kpi2Read.feedbackQuarters(),
      uploads.auditFeedback()
    ]);

    res.json({
      ok: true,
      configured: true,
      role: req.user.role,
      canAdmin: rankOf(req.user.role) >= ROLE_RANK.ADMIN,

      /*
        WHO, for the shell's top bar, as getBootstrap sends it [Code.gs:199].

        THIS WAS MISSING AND IT SHOWED. The pages had only what /api/login
        handed back, which they hold for as long as the tab lives - so after
        a reload, with a perfectly good token in sessionStorage and nobody
        to ask, "Signed in as" printed the ROLE. Everybody who refreshed the
        page was told they were signed in as MASTER.

        From the TOKEN, never from the body: req.user is what requireAuth
        verified a signature over.
      */
      username: req.user.employeeId,

      /*
        WHETHER THEY ARE STILL ON A PASSWORD SOMEBODY ELSE CHOSE.

        The sign-in reply carries this too, but that is only read by the
        tab that did the signing in. After a reload the token is still good
        and nothing has asked - so without it here, somebody could sign in
        with a one-time password, press F5, and never see the card that
        makes them choose their own. The whole point of a reset is that the
        password a master handed over is temporary.
      */
      mustChange: await accounts.mustChangeFor(req.user.employeeId),

      // For the shell's brand block, as getBootstrap sends them for the same
      // block [Code.gs:205]. From the server, not the page: the version is a
      // statement about what is deployed, and a copy inside a .html file that
      // the browser has cached can outlive the deployment it describes.
      appName: APP_NAME,
      appVersion: APP_VERSION,
      kpi: kpi2.KPI_FEEDBACK,
      // Whether a skipped question counts against the rate. The screen
      // says so under the mix chart, because it is the one choice that
      // moves the figure without appearing in any count on screen.
      countsNonResponses: kpi2.COUNT_NON_RESPONSES,
      quarters: quarters,
      orphanedFeedback: audit.orphans
    });
  } catch (err) {
    fail(res, err, 'could not open the KPI 2 screen');
  }
});


app.get('/api/kpi2', requireAuth, async function (req, res) {
  try {
    const out = await kpi2Read.readKpi2(req.query.scope);
    res.json(Object.assign({ ok: true, policy: false }, out));
  } catch (err) {
    fail(res, err, 'could not read the training feedback');
  }
});


/** Quarter by quarter, shaped exactly like /api/kpi1/compare. */
app.get('/api/kpi2/compare', requireAuth, async function (req, res) {
  try {
    const periods = String(req.query.periods || '')
      .split(',')
      .map(function (s) { return s.trim(); })
      .filter(Boolean);

    const out = await kpi2Read.kpi2Comparison(periods);
    res.json(Object.assign({ ok: true, policy: false }, out));
  } catch (err) {
    fail(res, err, 'could not compare the training feedback');
  }
});


/** Which periods have feedback at all, for the pickers. */
app.get('/api/kpi2/periods', requireAuth, async function (req, res) {
  try {
    const [months, quarters] = await Promise.all([
      kpi2Read.feedbackMonths(),
      kpi2Read.feedbackQuarters()
    ]);
    res.json({ ok: true, months: months, quarters: quarters });
  } catch (err) {
    fail(res, err, 'could not list the feedback periods');
  }
});


// ---------------------------------------------------------------------------
// Uploads - the five ITSM exports, straight into PostgreSQL.
// ---------------------------------------------------------------------------
/* The 8MB body for /api/uploads/tickets is set up near the top of this
   file, before the general 100KB parser - see the note there. */

// ---------------------------------------------------------------------------
// GET /api/uploads/boot - everything the screen needs before it can parse
// ---------------------------------------------------------------------------
/*
  Ported from the upload half of getBootstrap [Code.gs:191]. The old screen
  got this inside one big bootstrap that also carried the org chart, the
  month picker, the KPI standards and both comparison pickers; the Uploads
  screen reads seven fields out of all that, and this sends those seven and
  nothing else.

  WHY THE BROWSER IS SENT THE COLUMN LISTS AT ALL, rather than carrying its
  own copy. Code.gs is explicit about it: "Sending the list rather than
  duplicating it in App.html keeps one source of truth - add a column to
  Config.gs and the client follows." The same holds with more force here,
  because the lists now come from the very modules the INSERT statements are
  built from - ticket-merge.js and kpi2.js. A page that built its rows in a
  different order would file every value one column to the left, and no
  error would be raised: every cell is text.

  The patterns are a different kind of thing and worth being clear about.
  The module patterns decide what the upload log SAYS a file was; the
  section patterns the same. Neither decides a figure. Attribution is done
  on the server, from who handled the ticket and from Config, which is why a
  module the filename could not place is left blank rather than guessed at.
*/
app.get('/api/uploads/boot', requireAuth, async function (req, res) {
  try {
    const [trainers, audit] = await Promise.all([
      kpi2Read.trainerList(),
      /*
        THE COUNT GOES TO EVERYBODY, as it did in getBootstrap.

        It was admin-only here for one revision, on the reasoning that the
        button it feeds is admin-only. That was wrong, and App.html says why
        in as many words: "The warning is worth showing everybody - the
        button that acts on it is not, because removing responses changes
        KPI 2 for everyone." A viewer looking at a KPI 2 figure inflated by
        responses nobody can account for should be told, whether or not they
        are the person who can fix it.

        Only the count. The per-file breakdown stays behind
        GET /api/uploads/orphans with requireAdmin, because a feedback
        export's filename can carry the trainer's name.
      */
      uploads.auditFeedback()
    ]);

    const stats = (await db.query(
      'SELECT count(*)::int AS tickets FROM ticket'))[0];

    res.json({
      ok: true,
      configured: true,
      role: req.user.role,
      canAdmin: rankOf(req.user.role) >= ROLE_RANK.ADMIN,

      /*
        WHO, for the shell's top bar, as getBootstrap sends it [Code.gs:199].

        THIS WAS MISSING AND IT SHOWED. The pages had only what /api/login
        handed back, which they hold for as long as the tab lives - so after
        a reload, with a perfectly good token in sessionStorage and nobody
        to ask, "Signed in as" printed the ROLE. Everybody who refreshed the
        page was told they were signed in as MASTER.

        From the TOKEN, never from the body: req.user is what requireAuth
        verified a signature over.
      */
      username: req.user.employeeId,

      /*
        WHETHER THEY ARE STILL ON A PASSWORD SOMEBODY ELSE CHOSE.

        The sign-in reply carries this too, but that is only read by the
        tab that did the signing in. After a reload the token is still good
        and nothing has asked - so without it here, somebody could sign in
        with a one-time password, press F5, and never see the card that
        makes them choose their own. The whole point of a reset is that the
        password a master handed over is temporary.
      */
      mustChange: await accounts.mustChangeFor(req.user.employeeId),

      // For the shell's brand block, as getBootstrap sends them for the same
      // block [Code.gs:205]. From the server, not the page: the version is a
      // statement about what is deployed, and a copy inside a .html file that
      // the browser has cached can outlive the deployment it describes.
      appName: APP_NAME,
      appVersion: APP_VERSION,

      ticketColumns: merge.HEADERS,
      trainingColumns: kpi2.TRAINING_HEADERS,

      departments: roster.SECTIONS,
      trainingModules: kpi2.TRAINING_MODULES,
      trainerModules: trainers,

      // Drives the "logged but not stored" warning: a history that claims
      // tickets while the table is empty means a run was killed part way.
      stats: { tickets: stats.tickets },
      orphanedFeedback: audit.orphans
    });
  } catch (err) {
    fail(res, err, 'could not open the uploads screen');
  }
});


/** Opens an upload. Admin only, as beginUpload in Ingest.gs is. */
app.post('/api/uploads/begin', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const b = req.body || {};
      const out = await uploads.beginUpload({
        // FROM THE TOKEN, NEVER FROM THE BODY. The browser could claim to be
        // anybody; req.user is what requireAuth verified a signature over.
        who: req.user.employeeId,
        fileNames:   b.fileNames,
        reportTypes: b.reportTypes,
        departments: b.departments,
        totalRows:   b.totalRows,
        dateFrom:    b.dateFrom,
        dateTo:      b.dateTo
      });
      res.json({ ok: true, uploadId: out.uploadId, startedAt: out.startedAt });
    } catch (err) {
      fail(res, err, 'could not open the upload');
    }
  });


/** One chunk of rows. Admin only. */
app.post('/api/uploads/tickets', requireAuth, requireAdmin,
  async function (req, res) {
    const b = req.body || {};

    if (!Array.isArray(b.rows)) {
      return res.status(400).json({ ok: false, error: 'rows must be an array' });
    }

    try {
      const out = await uploads.appendTicketBatch(b.uploadId, b.rows);
      // nulCells is a COUNT, and the screen needs it as one. Left out, the
      // page could only count the problem STRINGS - one per batch - and a
      // real upload of 26,000 tickets reported "34 rows needed cleaning"
      // when what it meant was "34 batches had at least one bad cell in
      // them". Sent as a number so it can be added up honestly.
      res.json({ ok: true, appended: out.appended, inserted: out.inserted,
                 updated: out.updated, totalRows: out.totalRows,
                 nulCells: out.nulCells, problems: out.problems });
    } catch (err) {
      /*
        "was never opened" is the caller's mistake, not the server's, and it
        is the one failure here that a person can act on - so it gets a 400
        and its own sentence rather than the generic 500. Everything else
        still goes through fail(), which does not hand a stranger the text of
        a PostgreSQL error.
      */
      if (/never opened|No upload ID/.test(err.message)) {
        return res.status(400).json({ ok: false, error: err.message });
      }
      fail(res, err, 'could not store the rows');
    }
  });


/** One chunk of training feedback responses. Admin only. */
app.post('/api/uploads/feedback', requireAuth, requireAdmin,
  async function (req, res) {
    const b = req.body || {};

    if (!Array.isArray(b.rows)) {
      return res.status(400).json({ ok: false, error: 'rows must be an array' });
    }

    try {
      const out = await uploads.appendFeedbackBatch(b.uploadId, b.rows);
      res.json(Object.assign({ ok: true }, out));
    } catch (err) {
      if (/never opened|No upload ID/.test(err.message)) {
        return res.status(400).json({ ok: false, error: err.message });
      }
      fail(res, err, 'could not store the responses');
    }
  });


/** Closes a feedback upload. Admin only. Safe to call twice. */
app.post('/api/uploads/feedback/finish', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const out = await uploads.finishFeedbackUpload((req.body || {}).uploadId);
      res.json(Object.assign({ ok: true }, out));
    } catch (err) {
      if (/not found|No upload ID/.test(err.message)) {
        return res.status(404).json({ ok: false, error: err.message });
      }
      fail(res, err, 'could not close the upload');
    }
  });


/**
 * Training responses whose upload is no longer in the history.
 *
 * READ-ONLY, and separate from the purge on purpose. Ingest.gs keeps the
 * same split: you look at what would go before anything goes.
 */
app.get('/api/uploads/orphans', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const out = await uploads.auditFeedback();
      // orphanIds is for the purge, not for a screen - a list of thousands
      // of ids is not something a page should be asked to render.
      res.json({ ok: true, orphans: out.orphans, kept: out.kept,
                 files: out.files });
    } catch (err) {
      fail(res, err, 'could not audit the training responses');
    }
  });


/** Removes them. Admin only, as purgeOrphanedFeedback is. */
app.post('/api/uploads/orphans/purge', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const out = await uploads.purgeOrphanedFeedback();
      res.json(Object.assign({ ok: true }, out));
    } catch (err) {
      fail(res, err, 'could not remove the orphaned responses');
    }
  });


/** Closes the upload. Admin only. Safe to call twice. */
app.post('/api/uploads/finish', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const out = await uploads.finishUpload((req.body || {}).uploadId);
      res.json(Object.assign({ ok: true }, out));
    } catch (err) {
      if (/not found|No upload ID/.test(err.message)) {
        return res.status(404).json({ ok: false, error: err.message });
      }
      fail(res, err, 'could not close the upload');
    }
  });


/** The history table. Any signed-in person, as getUploadHistory is. */
app.get('/api/uploads', requireAuth, async function (req, res) {
  try {
    const list = await uploads.uploadHistory();
    res.json({ ok: true, count: list.length, uploads: list });
  } catch (err) {
    fail(res, err, 'could not read the upload history');
  }
});


/**
 * One slice of an upload's tickets, as CSV text.
 *
 * Any signed-in person, as getUploadCsvChunk is. It returns JSON holding the
 * text rather than a file, because the page assembles the slices and hands
 * the finished thing to the browser itself - which is what lets it show
 * progress instead of a download that either arrives or does not.
 */
app.get('/api/uploads/csv', requireAuth, async function (req, res) {
  try {
    const out = await uploads.uploadCsvChunk(req.query.uploadId,
                                             req.query.startRow);
    res.json(Object.assign({ ok: true }, out));
  } catch (err) {
    if (/not found|No upload ID/.test(err.message)) {
      return res.status(404).json({ ok: false, error: err.message });
    }
    fail(res, err, 'could not read the upload');
  }
});


/** Removes an upload and the rows that came only from its files. Admin only. */
app.post('/api/uploads/delete', requireAuth, requireAdmin,
  async function (req, res) {
    try {
      const out = await uploads.deleteUpload((req.body || {}).uploadId);
      res.json(Object.assign({ ok: true }, out));
    } catch (err) {
      if (/not found|No upload ID/.test(err.message)) {
        return res.status(404).json({ ok: false, error: err.message });
      }
      fail(res, err, 'could not delete the upload');
    }
  });


// ---------------------------------------------------------------------------
// GET /api/backup/health - is the database being looked after.
// ---------------------------------------------------------------------------
/*
  backupHealth() in Backup.gs, and NOT GUARDED BY A TOKEN, for the reason
  that file gives: it says when the last copy was made and nothing about
  what is in it, and somebody being able to see that the database is looked
  after is a good thing rather than a leak.

  TWO FIELDS ARE WITHHELD that backupHealth() returns. `folder` is an
  absolute path on the server, and `message` is the text of a failure, which
  can name a user, a host or a port. Neither is needed to render "last
  backup: 2am today", and the same reasoning applies as in fail() below: the
  detail belongs in the terminal, where the one person who can act on it is
  looking, not in a response a stranger can fetch.

  Both are in `node backup.js --health`, which only runs on the machine.
*/
app.get('/api/backup/health', async function (req, res) {
  try {
    const h = await backup.backupHealth();
    res.json({
      ok: true,
      on: h.on,
      last: h.last,
      name: h.name,
      lastOk: h.lastOk,
      count: h.count,
      keep: h.keep,
      bytes: h.bytes,
      stale: h.stale
    });
  } catch (err) {
    fail(res, err, 'could not read the backup history');
  }
});


// ---------------------------------------------------------------------------
// Anything else.
// ---------------------------------------------------------------------------
app.use(function (req, res) {
  res.status(404).json({ ok: false, error: 'no such endpoint: ' + req.path });
});


/**
 * One place that turns an exception into a response.
 *
 * NOTE WHAT IT DOES NOT DO: it does not send err.message to the browser.
 * A PostgreSQL error names tables, columns and constraints, and handing that
 * to a stranger is free reconnaissance for them. The detail goes to your
 * console, where you need it; the caller gets a sentence.
 *
 * ONE EXCEPTION, AND IT IS A DIFFERENT KIND OF ERROR ENTIRELY.
 *
 * "That is the only master account" is not a failure - it is the server
 * declining, in a sentence written here, on purpose, for a person to read.
 * Flattening it to "could not change that role" would leave the Accounts
 * screen saying something went wrong when nothing did, and hide the one
 * piece of information the master needs to decide what to do instead.
 *
 * The marker is set by whoever threw it (`err.said = true`), never inferred
 * from the text - because inferring it would mean a PostgreSQL message that
 * happened to match a pattern getting shown to a stranger. A module that
 * does not set it keeps today's behaviour exactly.
 *
 * 400 and not 500: it is the caller's request that cannot be honoured, and
 * the server is working perfectly.
 */
function fail(res, err, sentence) {
  if (err && err.said) {
    return res.status(400).json({ ok: false, error: err.message });
  }
  console.error('[api] ' + sentence + ':', err.message);

  /*
    AND IF THE DATABASE IS SIMPLY NOT SET UP, SAY SO ON THE SCREEN.

    A migration nobody ran fails here like any other error, and the
    sentence the route passes in - "could not read the objectives" - is
    true, useless, and reads exactly like a bug in the code. The reason
    goes to eas.log, which nobody is looking at, in a sentence that names
    a column and not a file.

    That has cost two long hunts on this project. The screen says which
    file to run now. See migrations.js.
  */
  const setup = migrations.sentenceFor(err);
  res.status(500).json({ ok: false,
                         error: setup ? sentence + '. ' + setup : sentence,
                         setup: setup || undefined });
}


/**
 * Every address on this machine that somebody else could type.
 *
 * WHY THIS IS HERE AT ALL. The line this used to print said
 * `http://localhost:3000` and nothing else, which is true and useless:
 * localhost on a colleague's machine is their own machine. While this runs
 * on one PC rather than a server, the address other people need is this
 * PC's address on the office network, and the only thing that reliably
 * knows it is this process.
 *
 * `family` is compared against both spellings because Node has reported it
 * as 'IPv4' and as 4 in different versions, and a banner that silently
 * prints nothing is the failure this is meant to prevent.
 */
function lanAddresses() {
  const cards = require('os').networkInterfaces();
  const out = [];
  Object.keys(cards).forEach(function (card) {
    (cards[card] || []).forEach(function (net) {
      if ((net.family === 'IPv4' || net.family === 4) && !net.internal) {
        out.push({ card: card, address: net.address });
      }
    });
  });
  return out;
}

/*
  WHICH INTERFACES TO ANSWER ON.

  0.0.0.0 is all of them, which is what express did by default and what
  makes this reachable from the floor. It is named here rather than left
  implied because it is a decision, and because naming it gives a way to
  take it back: HOST=127.0.0.1 in api\.env locks the system to this machine
  with no other change, which is the right setting while testing alone or
  if the thing is ever carrying something it should not.
*/
const HOST = process.env.HOST || '0.0.0.0';

/*
  ---------------------------------------------------------------------------
  DOES EVERY ROUTE HAVE THE FUNCTION IT CALLS - asked at startup, out loud
  ---------------------------------------------------------------------------

  content.addKnowledgeChunk is not a function. That one missing name cost
  four rounds, because nothing said it: the route called undefined(...),
  the TypeError was caught, and what reached the screen was "could not
  attach that file". The route was right, the table was right, the
  privileges were right, and the join between two files was missing.

  A server that starts cleanly and then fails on one feature is the worst
  shape this can take. So the question is asked once, here, before anything
  is served - and the answer names the file, where it was loaded FROM, and
  when it was last written.

  That last part is the point. When a copy on disk and a copy being run
  disagree, no amount of reading the code finds it; the path and the
  timestamp do, in one line.
*/
(function checkWiring() {
  /*
    THE LIST THAT USED TO BE HERE IS GONE, AND THAT IS THE FIX.

    It named four modules and their functions, written out by hand, and
    it read no file but this one. So when objectives-read.js went on
    calling roles.coversFor() after the Standing In option was taken
    out, nothing saw it: wrong file, wrong module, not on the list. It
    surfaced instead as

        [api] could not read the objectives: roles.coversFor is not a
              function

    on one screen, and in the test suite as "Cannot read properties of
    undefined (reading 'list')" pointing at a line doing nothing wrong.

    wiring.js walks the modules this server actually loads and asks
    every one of them about every function called on it. A list has to
    be remembered. A walk cannot forget.
  */
  /*
    AND IT IS WRITTEN TO A FILE OF ITS OWN, NOT ONLY TO THE LOG.

    The first version of this printed into eas.log and restart-eas.cmd
    went looking for it there, in the last 400 lines. eas.log is
    appended to and never emptied, so the lines it found could be from
    any start at all - and it said, flatly, "Those lines are from this
    start."

    It then did exactly that: the file had been replaced, this server
    started perfectly clean, and the restart still showed the banner
    from two days earlier, timestamps and all. A check that cries wolf
    about a fault already fixed is worse than no check, because the
    next real one is not believed either.

    So the report goes to its own file. It is removed at the top of
    every start and written again only if there is something to say, so
    the file existing means THIS server, on THIS start, found a problem.
    There is no window to read, and nothing to go stale.
  */
  const REPORT = require('path').join(__dirname, 'wiring-report.txt');
  const lines = [];
  const say = function (line) {
    lines.push(line === undefined ? '' : String(line));
    console.error(line === undefined ? '' : line);
  };
  try { require('fs').unlinkSync(REPORT); } catch (e) { /* not there */ }

  let broken = [];
  try {
    broken = require('./wiring').missing(require.resolve('./server.js'));
  } catch (e) {
    /*
      This check must never be the reason a server will not start. If it
      cannot run, the server still does - silently, as before it existed.
    */
    return;
  }
  if (!broken.length) return;

  const look = require('./wiring').about;

  say('');
  say('  ========================================================');
  say('   THIS COPY IS INCOMPLETE AND SOME SCREENS WILL FAIL');
  say('  ========================================================');
  say('');
  say('  These are called and are not there:');
  broken.forEach(function (b) {
    say('      ' + b.from + ' calls ' + b.as + '.' + b.fn + '()');
    say('          and ' + b.file.replace(/^\.\//, '') +
                  '.js does not export it');
  });
  say('');

  /*
    WHERE IT WAS LOADED FROM, AND WHEN IT WAS LAST WRITTEN.

    That last part is the point. When a copy on disk and a copy being
    run disagree, no amount of reading the code finds it; the path and
    the timestamp do, in one line.
  */
  const seen = {};
  broken.forEach(function (b) {
    /*
      BOTH FILES, BECAUSE EITHER ONE COULD BE THE STALE HALF.

      A function that is called and not exported means two files
      disagree, and nothing here can tell which was saved and which was
      not. The first draft of this named only the module - which was
      exactly backwards for the case that prompted it, where
      objectives-read.js was the old copy and objective-roles.js the
      new one. Blaming the wrong file is worse than naming neither.

      So both are printed with when they were last written, and the
      older one is the answer.
    */
    const caller = b.callerPath ? look(b.callerPath) : null;
    const mod = look(b.resolved);
    const key = (caller ? caller.path : '') + '|' + mod.path;
    if (seen[key]) return;
    seen[key] = true;
    if (caller) {
      say('      ' + caller.path +
                    (caller.when ? '   (last written ' + caller.when + ')'
                                 : ''));
    }
    say('      ' + mod.path +
                  (mod.when ? '   (last written ' + mod.when + ')' : ''));
  });
  say('');
  say('  Two files disagree. Whichever of those was written');
  say('  LONGER AGO is the one that was never saved - replace');
  say('  it with the current copy and restart.');
  say('');

  /*
    AND THE ONE CAUSE THAT LOOKS LIKE NOTHING AT ALL.

    require('./content') tries ./content as an EXACT filename before it
    tries ./content.js. So a file called `content`, with no extension,
    sitting beside content.js, is loaded instead of it - silently, and
    for as long as it is there. Editing content.js then changes
    nothing, grep finds the export in a file nobody is running, and
    every reading of the code is correct about a file that is not
    being used.

    That is exactly what happened: an `api\content` dated a week
    earlier, shadowing api\content.js, and six rounds spent on it.
  */
  const ghosts = broken
    .map(function (b) { return look(b.resolved); })
    .filter(function (a) { return a.shadow; });

  if (ghosts.length) {
    ghosts.forEach(function (g) {
      say('  THERE IS A FILE WITH NO .js EXTENSION SHADOWING IT:');
      say('      ' + g.shadow);
      say('');
      say('  Node loads an exact filename before it tries .js, so');
      say('  that file is being run and the .js beside it is not.');
      say('  DELETE it - the .js beside it is the real one:');
      say('      del "' + g.shadow + '"');
      say('');
    });
  }

  try {
    require('fs').writeFileSync(REPORT, lines.join('\n') + '\n', 'utf8');
  } catch (e) {
    /*
      A report that cannot be written must not stop the server either.
      It was printed above, so the log still has it.
    */
  }
})();


/*
  AND WHETHER THE DATABASE HAS EVERYTHING THE CODE EXPECTS.

  Same idea as the wiring check above, one layer down. A migration nobody
  ran leaves a database that connects, answers, and looks entirely
  healthy - until one screen fails with a sentence that explains nothing.
  The window that started the server is the right place to say so,
  because that is where somebody is standing when they start it.

  It does not stop the server. Every other screen works, and refusing to
  start would take a working system away over one file. See migrations.js
  for the list, which deploy-check.js reads too.
*/
(async function () {
  let have, cols;
  try {
    have = (await db.query(
      "SELECT table_name FROM information_schema.tables " +
      "WHERE table_schema = 'public'")).map(function (r) {
        return r.table_name; });
    cols = (await db.query(
      "SELECT table_name || '.' || column_name AS c " +
      "FROM information_schema.columns WHERE table_schema = 'public'"))
      .map(function (r) { return r.c; });
  } catch (e) {
    // No database to ask. That has its own, louder failure elsewhere.
    return;
  }

  const files = [];
  const add = function (f) { if (files.indexOf(f) === -1) files.push(f); };
  Object.keys(migrations.needed).forEach(function (t) {
    if (have.indexOf(t) === -1) add(migrations.needed[t]);
  });
  Object.keys(migrations.neededColumns).forEach(function (c) {
    if (cols.indexOf(c) === -1) add(migrations.neededColumns[c]);
  });
  if (!files.length) return;

  console.error('');
  console.error('  ========================================================');
  console.error('   THE DATABASE IS MISSING PART OF ITS SET-UP');
  console.error('  ========================================================');
  console.error('');
  console.error('  Some screens will say they could not load until these');
  console.error('  have been run. In pgAdmin, signed in as postgres:');
  console.error('  Query Tool, Open File, pick each one, F5 after each.');
  console.error('');
  files.sort().forEach(function (f) { console.error('      ' + f); });
  console.error('');
  console.error('  node deploy-check.js says the same, with more detail.');
  console.error('');
})();

app.listen(PORT, HOST, function () {
  require('./dhaka-link').watch();
  /* Who has which role is worked out from the sheet's own column, so a change
     to how that is read holds from the first start and not the next upload. */
  require('./objective-roles').rebuildOwners().catch(function (e) {
    console.error('  The unique roles could not be shared out: ' + e.message);
  });
  /* What was marked while a Bi-Weekly role had one square for the month. */
  require('./objectives-write').refitBiWeekly().catch(function (e) {
    console.error('  The Bi-Weekly marks could not be moved: ' + e.message);
  });
  const lan = lanAddresses();
  console.log('');
  console.log('  TVL-EAS is running.');
  console.log('');
  console.log('  On this machine');
  console.log('    http://localhost:' + PORT);
  console.log('');

  if (HOST !== '0.0.0.0') {
    console.log('  THIS MACHINE ONLY. HOST is set to ' + HOST + ' in');
    console.log('  api\\.env, so nobody else on the network can reach it.');
  } else if (!lan.length) {
    console.log('  No network connection found, so this machine is the only');
    console.log('  one that can reach it right now. Plug in or join the');
    console.log('  office wi-fi and restart to get an address to share.');
  } else {
    /*
      THE MACHINE NAME FIRST, AND NOT TO BE TIDY.

      These numbers come from the office DHCP server, which is free to
      hand this PC a different one after a reboot or a weekend. Every
      bookmark a colleague saved then points at somebody else's machine.
      The Windows machine name does not change, and Windows machines on
      one network resolve each other's names with no DNS set up at all -
      so the name is the address to circulate and the number is what to
      fall back on.
    */
    console.log('  For everybody else, on the office network');
    console.log('    http://' + require('os').hostname() + ':' + PORT +
                '      <- give out this one');
    lan.forEach(function (net) {
      console.log('    http://' + net.address + ':' + PORT +
                  '      (' + net.card + ')');
    });
    console.log('');
    console.log('  If that address does not open on their machine it is');
    console.log('  almost always the Windows firewall. node deploy-check.js');
    console.log('  says so plainly and prints the one command that fixes it.');
  }

  console.log('');
  console.log('  try:  http://localhost:' + PORT + '/api/health');
  console.log('        http://localhost:' + PORT + '/api/team');
  console.log('        http://localhost:' + PORT + '/api/sections');
  console.log('');
});
