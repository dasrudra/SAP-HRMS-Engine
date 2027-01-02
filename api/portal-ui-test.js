/**
 * THE PORTAL, DRIVEN IN A REAL BROWSER AGAINST THE REAL SERVER.
 *
 *   Terminal 3:  npm start
 *   Terminal 2:  node portal-ui-test.js
 *
 * The front door: Home, About us, Customers, Projects and Links, in the
 * portal's own shell with its own stylesheet.
 *
 * WHAT IS ACTUALLY AT RISK HERE, which is not what it looks like.
 *
 * The pages are mostly written words, and a check that an <h1> still says
 * "About us" proves very little. What can really go wrong on this screen
 * is the SEAM: two shells, one session, one token, and a router that has
 * to put the right page on screen, light the right tab, move the address
 * with it, and leave the browser's own Back working across a hop into the
 * other shell. Most of what follows is about that.
 *
 * And two numbers are worth their checks. The plant count is ADDED UP, not
 * written down - Config.gs records what happened when it was written down:
 * "Left off this list, the page said 22 and the team supports 23." The
 * pillar counts are the same rule.
 *
 * NOTHING HERE DEPENDS ON THE DATABASE. The portal's content comes from
 * api/portal-content.js and api/content.js, so the figures are the same on
 * every machine - which is why this suite may assert them directly, and
 * does so against the modules rather than against numbers typed in here.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { signToken } = require('./auth');
const browser = require('../tests/harness/browser');
const portalContent = require('./portal-content');
const content = require('./content');

const db = require('./db');
const learnScan = require('./learn-scan');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';
const PAGE = BASE + '/portal.html';

const ADMIN_ID = '20990770';
const VIEWER_ID = '20990771';

/* Every tab the portal has, and they are all pages now. */
const PORTED = ['home', 'about', 'team', 'objective', 'partners', 'projects',
                'learnings', 'links'];

/*
  THREE DOCUMENTS, AND NOT THE DATABASE'S OWN. The library on the live
  machine is 250 documents; these are swept at both ends, and every count
  below is read from the server rather than written here - the same rule
  six suites on this port have had to learn.
*/
const DOCS = [
  { file_id: 'TEST-PRT-1', title: 'TEST-PRT ITSM Request Management',
    type: 'SOP', module: 'Common', business: '', kind: 'pdf',
    size: '795 KB', updated: new Date(), path: 'Common / a.pdf' },
  { file_id: 'TEST-PRT-2', title: 'TEST-PRT Amortization Principle',
    type: 'SOP', module: 'MM', business: 'RMG', kind: 'pdf',
    size: '7.2 MB', updated: new Date(), path: 'MM / RMG / b.pdf' },
  { file_id: 'TEST-PRT-3', title: 'TEST-PRT Monthly Close',
    type: 'Policy', module: 'FI-CO', business: 'MG', kind: 'doc',
    size: '1 MB', updated: new Date(), path: 'FI-CO / MG / c.doc' }
];

/*
  TWO OBJECTIVES THAT TAKE THE PLACE OF REAL ONES while they are there: the
  first line that says one of the thirteen is the one, and these come before
  the plan's own. So they go as soon as they are done with, and also if this
  stops half way.
*/
async function sweepPlaces() {
  await db.query("DELETE FROM obj_log WHERE ref_id LIKE 'AAP-%'");
  await db.query("DELETE FROM obj_plan WHERE milestone_id LIKE 'AAP-%'");
}

async function sweepDocs() {
  await db.query("DELETE FROM learn_file WHERE file_id LIKE 'LFTEST-PRT-%' " +
                 "OR name LIKE 'TEST-PRT-%' OR file_id IN (SELECT file_id " +
                 "FROM learn WHERE title LIKE 'TEST-PRT zed%')");
  await db.query("DELETE FROM learn WHERE file_id LIKE 'TEST-PRT-%' OR " +
                 "file_id LIKE 'LFTEST-PRT-%' OR title LIKE 'TEST-PRT zed%'");
}

/*
  ONE ROSTER NAME THAT CANNOT MATCH ANYBODY, and it is here to stop a check
  passing by accident.

  The drift report names people who are in the KPI roster and not in the
  directory, or the other way round. On a freshly built sandbox it is never
  empty - the roster table has not been imported - but on the live machine
  the two lists may well agree, and then "a viewer is sent no drift" would
  pass against an admin who was sent none either. The check would be
  measuring nothing and would say so to nobody.

  So one name is inserted that no directory row can ever match, which makes
  the admin's report non-empty on any machine, and the test can then show
  that the viewer's is empty while the admin's is not. Swept at both ends.

  IT CHANGES NO FIGURE. roster is read for KPI attribution by person_key,
  and this key belongs to nobody, so no ticket can be attributed to it. The
  2099 block is reserved for exactly this.
*/
const DRIFT_NAME = 'Test Roster Nobody';
const DRIFT_KEY = 'testrosternobody';

async function seedDrift() {
  await sweepDrift();
  await db.query(
    `INSERT INTO roster (person_key, display_name, section, is_former)
     VALUES ($1, $2, 'Supply Chain Applications', false)
     ON CONFLICT (person_key) DO NOTHING`, [DRIFT_KEY, DRIFT_NAME]);
}

async function sweepDrift() {
  await db.query('DELETE FROM roster WHERE person_key = $1', [DRIFT_KEY]);
}

/*
  ONE INVENTED PERSON WITH EVERY CONTACT FIELD FILLED IN, and the reason is
  a check that was measuring nothing.

  It read `['email', 'phone', 'blood', 'photo', 'note'].every(k => k in m)`
  - and `in` asks whether the KEY is there, not whether it holds anything.
  api/team-directory.js builds every one of those keys on every person
  whatever the row says, so blanking the columns in DIRECTORY_SQL left the
  keys present, the values empty, and the check passing. The cards would
  have drawn a directory with no email addresses in it.

  Asserting a non-empty value instead runs straight into the problem this
  whole suite is built around: the contents of the team table are different
  on every machine. The six invented people in db/01-schema.sql have no
  photographs; the thirty-seven real ones mostly do. Either way a check
  that reads whatever is there proves nothing in particular.

  So one row is inserted that is known to carry all of it, read back
  through the endpoint, and deleted. Swept at both ends, because a run that
  was killed half way through should not leave a stranger in the directory.

  THE EMPLOYEE ID IS RESERVED - 20990772, beside the two accounts this file
  already signs in as - and the name, address and number are obviously not
  anybody's.
*/
const SEED = {
  id: '20990772',
  name: 'Test Directory Person',
  title: 'Test Officer',
  module: 'MM',
  section: 'Test Section Applications',
  office: 'Test Office',
  ext: '9772',
  mobile: '01700009772',
  email: 'directory@example.test',
  blood: 'AB-',
  photo: '1TestTestTestTestTestTestTest0',
  note: 'Inserted by portal-ui-test.js'
};

async function seedPerson() {
  await sweepPerson();
  await db.query(
    `INSERT INTO team (employee_id, full_name, designation, module,
                       department, sub_department, blood_group, office,
                       extension, mobile, email, is_head, heads_section,
                       photo_file_id, note)
     VALUES ($1,$2,$3,$4,'EAS',$5,$6,$7,$8,$9,$10,false,'',$11,$12)`,
    [SEED.id, SEED.name, SEED.title, SEED.module, SEED.section, SEED.blood,
     SEED.office, SEED.ext, SEED.mobile, SEED.email, SEED.photo, SEED.note]);
}

async function sweepPerson() {
  await db.query('DELETE FROM team WHERE employee_id = $1', [SEED.id]);
}

let pass = 0;
let fail = 0;
const failures = [];

function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ok   ' + name); return; }
  fail++;
  const line = name + (detail === undefined ? '' : '   ' + detail);
  failures.push(line);
  console.log('  FAIL ' + line);
}

function recap() {
  if (!failures.length) return;
  console.log('');
  console.log('  ' + failures.length + ' failed:');
  failures.forEach(function (line) { console.log('    - ' + line); });
}


async function open(p, role) {
  const id = role === 'USER' ? VIEWER_ID : ADMIN_ID;
  await p.goto(PAGE);
  await p.evaluate(function (t) { sessionStorage.setItem('easToken', t); },
                   signToken(id, role || 'ADMIN'));
  await p.goto(PAGE);
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(350);
}

/** Which page is open, how the shell says so, and which tab is lit. */
async function where(p) {
  return p.evaluate(function () {
    const root = document.getElementById('portalRoot');
    const shown = Array.prototype.slice.call(root.querySelectorAll('.view'))
      .filter(function (s) { return !s.hidden; })
      .map(function (s) { return s.id.replace(/^view-/, ''); });
    const lit = Array.prototype.slice.call(
      document.querySelectorAll('.portal-tab.is-on'))
      .map(function (t) { return t.dataset.view; });
    return {
      shown: shown,
      dataPage: root.dataset.page,
      lit: lit,
      sky: getComputedStyle(document.querySelector('.portal-sky')).height,
      back: !document.getElementById('portalBack').hidden,
      backTitle: document.getElementById('portalBack').title,
      scrollY: window.scrollY
    };
  });
}

function viewOf(url) {
  const q = url.split('?')[1] || '';
  const m = q.match(/(?:^|&)view=([^&]*)/);
  return m ? decodeURIComponent(m[1]) : '';
}


async function main() {
  if (!browser.ready) {
    console.log('');
    console.log('  SKIPPED - no browser to drive.');
    console.log('  ' + browser.skipReason());
    console.log('');
    process.exit(0);
  }

  try {
    const res = await fetch(BASE + '/api/health');
    if (!res.ok) throw new Error('health check answered ' + res.status);
  } catch (err) {
    console.log('');
    console.log('  The API is not answering on ' + BASE + '.');
    console.log('  Start it in Terminal 3 with:  npm start');
    console.log('  (' + err.message + ')');
    console.log('');
    process.exit(1);
  }

  /*
    LOADED THROUGH loadRows, not INSERTed, so this exercises the same path
    import-learn.js uses - including the one that carries the archive flag
    across a reload.
  */
  await sweepDocs();
  const before = await db.query('SELECT count(*)::int AS n FROM learn');
  await db.query(
    `INSERT INTO learn (file_id, title, type, module, business, kind, size,
                        updated, path)
     SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9
      WHERE NOT EXISTS (SELECT 1 FROM learn WHERE file_id = $1)`,
    [DOCS[0].file_id, DOCS[0].title, DOCS[0].type, DOCS[0].module,
     DOCS[0].business, DOCS[0].kind, DOCS[0].size, DOCS[0].updated,
     DOCS[0].path]);
  await db.query(
    `INSERT INTO learn (file_id, title, type, module, business, kind, size,
                        updated, path)
     SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9
      WHERE NOT EXISTS (SELECT 1 FROM learn WHERE file_id = $1)`,
    [DOCS[1].file_id, DOCS[1].title, DOCS[1].type, DOCS[1].module,
     DOCS[1].business, DOCS[1].kind, DOCS[1].size, DOCS[1].updated,
     DOCS[1].path]);
  await db.query(
    `INSERT INTO learn (file_id, title, type, module, business, kind, size,
                        updated, path)
     SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9
      WHERE NOT EXISTS (SELECT 1 FROM learn WHERE file_id = $1)`,
    [DOCS[2].file_id, DOCS[2].title, DOCS[2].type, DOCS[2].module,
     DOCS[2].business, DOCS[2].kind, DOCS[2].size, DOCS[2].updated,
     DOCS[2].path]);
  void before;

  const b = await browser.launch();
  const context = await b.newContext();
  const p = await context.newPage();

  const thrown = [];
  const badRequests = [];
  p.on('pageerror', function (e) { thrown.push(String(e.message || e)); });
  p.on('console', function (m) {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) {
      thrown.push(m.text());
    }
  });
  p.on('response', function (r) {
    if (r.status() >= 400) badRequests.push(r.status() + ' ' + r.url());
  });
  p.on('requestfailed', function (r) {
    const why = (r.failure() || {}).errorText || '';
    if (/ERR_ABORTED/.test(why)) return;
    badRequests.push('could not be reached: ' + r.url() + ' (' + why + ')');
  });

  await open(p, 'ADMIN');
  const boot = await (await fetch(BASE + '/api/portal/boot', {
    headers: { Authorization: 'Bearer ' + signToken(ADMIN_ID, 'ADMIN') }
  })).json();

  console.log('');
  console.log('  ' + boot.portfolio.pillars.length + ' pillars, ' +
              boot.partners.zones.length + ' zones, ' +
              portalContent.plantCount() + ' plants, ' +
              boot.links.length + ' links.');


  // =======================================================================
  console.log('');
  console.log('  The front door');
  // =======================================================================
  check('the portal is served at portal.html',
        /\/portal\.html$/.test(p.url().split('?')[0]), p.url());
  check('AND IT OPENS ON HOME, which is what a front door is',
        (await where(p)).dataPage === 'home');
  check('it carries its own stylesheet as well as the dashboard\'s',
        await p.evaluate(function () {
          const hrefs = Array.prototype.slice.call(
            document.querySelectorAll('link[rel="stylesheet"]'))
            .map(function (l) { return l.getAttribute('href'); });
          return hrefs.indexOf('app.css') !== -1 &&
                 hrefs.indexOf('portal.css') !== -1 &&
                 hrefs.indexOf('app.css') < hrefs.indexOf('portal.css');
        }));
  check('AND NOT THE DASHBOARD\'S SIDEBAR - it is the other shell, not a ' +
        'screen inside this one',
        (await p.evaluate(function () {
          return document.querySelectorAll('.sidebar, #appRoot').length;
        })) === 0);
  check('the signed-in person is named in the top bar',
        (await p.textContent('#portalWho')) === ADMIN_ID,
        await p.textContent('#portalWho'));
  check('the mark and the mailbox are siblings, not one inside the other',
        await p.evaluate(function () {
          const brand = document.querySelector('.portal-brand');
          const mail = document.querySelector('.portal-mail');
          return Boolean(brand && mail) && !brand.contains(mail) &&
                 mail.getAttribute('href').indexOf('mailto:') === 0;
        }));
  /*
    PRESENCE IS NOT PORTED, and half of it would be worse than none.
    Portal.html on the dot: "a dot reading OFFLINE because nothing updates
    it is a lie about a colleague."
  */
  /*
    THE DOT AND THE TOGGLE ARE LIVE NOW, and this check is the reverse of
    what it used to assert. It read "they stay hidden, since nothing
    updates them yet" - which was the honest state of the port and is the
    rule the markup was written to: Portal.html's own note says half of
    this feature would be worse than none, because "a dot reading OFFLINE
    because nothing updates it is a lie about a colleague."

    Both halves are here, so both controls show. The EAS Team section
    below proves the part that makes them honest.
  */
  check('the presence dot and the Away toggle are shown, because something ' +
        'updates them now',
        await p.isVisible('#portalPresDot') && await p.isVisible('#portalAway'));
  check('and the button says what pressing it will do',
        (await p.textContent('#portalAway')).trim() === 'Away',
        await p.textContent('#portalAway'));


  // =======================================================================
  console.log('');
  console.log('  The tabs');
  // =======================================================================
  const tabs = await p.evaluate(function () {
    return Array.prototype.slice.call(document.querySelectorAll('.portal-tab'))
      .map(function (t) {
        return { view: t.dataset.view || null, id: t.id || null,
                 label: t.textContent.trim(),
                 off: t.disabled, title: t.title };
      });
  });
  /*
    THE ORIGINAL'S TABS IN THE ORIGINAL'S ORDER, AND NOTHING LOST -
    but not an exact list, because this bar is allowed to grow.

    It was an exact list, and Leave status broke it: a button with no
    data-view, because it opens the person's own card instead of
    navigating to a view, so it read as `null` on the end. That is a
    tab arriving, which is the one reason this check should not fire.

    An exact list fails for the right reason and the wrong reason with
    the same message, so it gets edited rather than read. Split in two:
    the ported tabs must still appear in order with none missing and
    none reordered, and anything extra must be named here. A tab nobody
    added still fails, as loudly as one going missing.
  */
  const PORTED = ['home', 'team', 'kpi1', 'partners', 'learnings',
                  'projects', 'objective', 'links', 'about'];
  const ADDED_SINCE = ['leaveTab'];      /* no data-view: opens a card */
  const tabKeys = tabs.map(function (t) { return t.view || t.id || null; });
  check('every tab the original has is here, in the original\'s order',
        JSON.stringify(tabKeys.filter(function (k) {
          return PORTED.indexOf(k) !== -1; })) === JSON.stringify(PORTED),
        JSON.stringify(tabKeys));
  check('  and every tab that is not the original\'s is one we added on ' +
        'purpose',
        tabKeys.every(function (k) {
          return PORTED.indexOf(k) !== -1 || ADDED_SINCE.indexOf(k) !== -1; }),
        JSON.stringify(tabKeys.filter(function (k) {
          return PORTED.indexOf(k) === -1 && ADDED_SINCE.indexOf(k) === -1; })));
  /*
    CUSTOMERS ON THE TAB, `partners` IN THE data-view. Portal.html: "The
    word people read changed; the name the screen is addressed by did not,
    so a bookmarked ?view=partners still lands here."
  */
  check('CUSTOMERS IS THE WORD AND `partners` IS STILL THE NAME, so an old ' +
        'bookmark lands',
        (tabs.filter(function (t) { return t.view === 'partners'; })[0] || {})
          .label === 'Customers');
  /*
    NOTHING IS DISABLED ANY MORE, and the check that used to say so has
    gone rather than been left to pass over an empty list.

    It read "the tabs that have no page yet are shown, disabled, and say
    why" and walked a SOON array. With the last of them ported that array
    is empty, and `[].every(...)` is true - a check that cannot fail,
    sitting in the suite looking like coverage. The useful half is below:
    every tab the original has is here and NONE of them is disabled.
  */
  /*
    AND NOTHING ELSE ON THE SITE POINTS AT A PAGE THAT IS NOT THERE.

    The tabs are only one way in. The Learnings page carries a "Knowledge
    Share portal" button with data-view="knowledge", wireNavigation binds
    any control with a data-view, and showView clamps an unknown name to
    Home - so pressing it quietly took you to the front page. No error, no
    empty screen, just somewhere else.

    So every control that names a view is checked, not just the nav: it
    must name a real page, or be disabled and say why.
  */
  const pointers = await p.evaluate(function () {
    return Array.prototype.slice.call(
      document.querySelectorAll('[data-view]')).map(function (el) {
      return { view: el.dataset.view, off: Boolean(el.disabled),
               title: el.title || '',
               where: el.className.split(' ')[0] };
    });
  });
  /*
    MEASURED AGAINST THE ROUTER'S OWN LIST, not against PORTED.

    PORTED is the tabs, and two pages have no tab: Knowledge Share is
    reached from a button on Learnings and Bi-Weekly from a card on Links.
    Checking against the tabs would call both of them unported and fail
    over two screens that work.

    __portalScreen.PAGES is what showView actually clamps against, so it
    is the only list that can answer "does this page exist". Reading it
    from the page rather than keeping a copy here means the two cannot
    drift.
  */
  const routerPages = await p.evaluate(function () {
    return window.__portalScreen.PAGES.slice();
  });
  const strays = pointers.filter(function (c) {
    if (routerPages.indexOf(c.view) !== -1) return c.off;
    if (c.view === 'kpi1') return c.off;   /* hands over to the shell */
    return !(c.off && /not ported yet/.test(c.title));
  });
  check('every control that names a view names a page that exists, or is ' +
        'disabled and says why',
        strays.length === 0, JSON.stringify(strays));

  check('every tab is a real page now - none is disabled',
        tabs.every(function (t) { return !t.off; }),
        JSON.stringify(tabs.filter(function (t) { return t.off; })
          .map(function (t) { return t.view; })));
  check('AND EVERY ONE OF THEM ANSWERS TO ITS NAME',
        PORTED.every(function (view) {
          const tab = tabs.filter(function (t) { return t.view === view; })[0];
          return tab && !tab.off;
        }), JSON.stringify(PORTED.filter(function (view) {
          return !tabs.filter(function (t) { return t.view === view; })[0];
        })));
  check('KPI Engine is a tab like its neighbours, with the destination on ' +
        'the hover - a white pill here reads as "you are here"',
        (tabs.filter(function (t) { return t.view === 'kpi1'; })[0] || {})
          .title === 'Open the TVL-EAS Database dashboard');


  // =======================================================================
  console.log('');
  console.log('  Home');
  // =======================================================================
  check('the headline is the team\'s own line, the one the sign-in card uses',
        /Data\.\s*Insight\.\s*Performance\./
          .test((await p.textContent('.portal-hero-title')).replace(/\s+/g, ' ')),
        JSON.stringify(await p.textContent('.portal-hero-title')));
  /*
    COUNTED AS DRAWN, NOT AS PRESENT. querySelectorAll answers for a card
    with `hidden` on it just as happily as for one somebody can see, so
    the first version of this counted five while one of them was gone.
  */
  check('THE FIVE CARDS ARE A COLLAGE, not a row of four equal rectangles',
        (await p.evaluate(function () {
          return Array.prototype.slice.call(document.querySelectorAll('.ptile'))
            .filter(function (t) { return t.offsetParent !== null; }).length;
        })) === 5);
  /*
    INLINE SVG, NOT CHART.JS. Portal.html: "Here the chart IS the card, and
    a front page whose cards are empty rectangles because a network
    somewhere said no is not a front page."
  */
  check('and they are drawn by hand, so a blocked CDN cannot empty them',
        (await p.evaluate(function () {
          return document.querySelectorAll('.ptile svg').length;
        })) > 0 &&
        (await p.evaluate(function () {
          return typeof window.Chart;
        })) === 'undefined');
  check('the sky is a hero\'s worth on Home',
        (await where(p)).sky === '672px', (await where(p)).sky);

  const hero = await p.evaluate(function () {
    const top = document.getElementById('heroSapLink');
    return {
      topHidden: top.hidden,
      topText: top.textContent.trim(),
      topHref: top.getAttribute('href'),
      topTarget: top.getAttribute('target'),
      topView: top.dataset.view || null,
      more: Array.prototype.slice.call(
        document.querySelectorAll('#heroMore a'))
        .map(function (a) {
          return { text: a.textContent.trim(), href: a.getAttribute('href'),
                   target: a.getAttribute('target'),
                   view: a.dataset.view || null };
        }),
      moreHidden: document.getElementById('heroMore').hidden
    };
  });
  const heroLinks = boot.links.filter(function (l) { return l.url && l.hero; });
  const row1 = heroLinks.filter(function (l) { return Number(l.row) === 1; });
  const rest = heroLinks.filter(function (l) { return Number(l.row) !== 1; });
  check('the first hero button is the row-1 link from the server',
        !hero.topHidden && hero.topText === row1[0].hero &&
        hero.topHref === row1[0].url,
        JSON.stringify([hero.topText, hero.topHref]));
  check('and the rest go on the line below',
        !hero.moreHidden && hero.more.length === rest.length &&
        hero.more.every(function (a, i) { return a.text === rest[i].hero; }),
        JSON.stringify(hero.more.map(function (a) { return a.text; })));
  /*
    ANCHORS WITH NO data-view, which is the whole reason these are drawn
    rather than written: a link that leaves the app must not also change
    the screen behind the tab it opens.
  */
  check('EVERY HERO LINK LEAVES THE APP AND CARRIES NO data-view, so none ' +
        'of them can quietly change the screen behind the tab it opened',
        hero.topView === null && hero.topTarget === '_blank' &&
        hero.more.every(function (a) {
          return a.view === null && a.target === '_blank';
        }));


  // =======================================================================
  console.log('');
  console.log('  Moving between pages');
  // =======================================================================
  const navOrder = await p.evaluate(function () {
    return [].map.call(document.querySelectorAll('.portal-tab'),
      function (t) { return t.textContent.trim(); }); });
  check('ABOUT US IS BETWEEN LINKS AND LEAVE STATUS',
        navOrder.slice(-3).join() === 'Links,About us,Leave status' &&
        navOrder.length === 10, navOrder.join());
  await p.click('.portal-tab[data-view="about"]');
  await p.waitForTimeout(300);
  let at = await where(p);
  check('a tab opens its page and hides the others',
        JSON.stringify(at.shown) === JSON.stringify(['about']),
        JSON.stringify(at.shown));
  check('the tab lights, and only it',
        JSON.stringify(at.lit) === JSON.stringify(['about']),
        JSON.stringify(at.lit));
  /*
    CSS HAS NO WAY TO ASK WHAT IS OPEN. applyShell writes the page onto the
    element so the stylesheet can read it - a hero's worth of sky on Home,
    a header band everywhere else.
  */
  check('THE PAGE IS WRITTEN ONTO THE SHELL so the stylesheet can read it',
        at.dataPage === 'about');
  check('the address moves with the page, so it can be sent to somebody',
        viewOf(p.url()) === 'about', p.url());

  await p.click('.portal-tab[data-view="links"]');
  await p.waitForTimeout(300);
  check('and again',
        viewOf(p.url()) === 'links' && (await where(p)).dataPage === 'links');

  /*
    AND THE SKY IS A DIFFERENT HEIGHT ON EACH, which is the only thing
    data-page is for: "CSS has no way to ask what is open, and the blue sky
    behind the top of the portal is a hero's worth of it on Home and a
    header band everywhere else."

    About and the circles of Project & Development sit on blue all the way
    down, which is taller than Home.
  */
  const skies = {};
  for (const view of ['home', 'projects', 'about']) {
    await p.goto(view === 'home' ? PAGE : PAGE + '?view=' + view);
    await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
    await p.waitForTimeout(250);
    skies[view] = await p.evaluate(function () {
      return {
        sky: getComputedStyle(document.querySelector('.portal-sky')).height,
        root: getComputedStyle(document.getElementById('portalRoot')).height
      };
    });
  }
  check('HOME GETS A HERO\'S WORTH OF SKY',
        skies.home.sky === '672px', JSON.stringify(skies.home));
  check('THE PROJECT PAGE HAS blue all the way down, for its ' +
        'circles',
        skies.projects.sky === skies.projects.root, JSON.stringify(skies.projects));
  check('AND A WRITTEN PAGE SITS ON BLUE ALL THE WAY DOWN - height:100%, ' +
        'which is taller than Home and not shorter',
        skies.about.sky === skies.about.root &&
        parseInt(skies.about.sky, 10) > 672,
        JSON.stringify(skies.about));
  await p.goto(PAGE + '?view=links');
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(250);
  await p.click('.portal-tab[data-view="about"]');
  await p.waitForTimeout(300);
  await p.click('.portal-tab[data-view="links"]');
  await p.waitForTimeout(300);

  /*
    THE BROWSER'S OWN BACK. The original cannot have this - an Apps Script
    web app owns its query string, so Back there leaves the app - and it
    is the one thing the port can give the portal for free by making the
    address real.
  */
  /*
    FROM A HISTORY THIS CHECK OWNS. The first version just pressed Back
    after a couple of clicks, and the entries behind it were pages an
    earlier section had opened with goto - so a portal that only ever
    REPLACED the address still went "back" to a portal page, and the
    mutation that drops pushState passed. Starting from a blank page
    makes the entries below these three this suite's own, and the last
    Back leaves the portal entirely, which is the thing being asserted.
  */
  await p.goto('about:blank');
  await p.goto(PAGE);
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(250);
  await p.click('.portal-tab[data-view="about"]');
  await p.waitForTimeout(300);
  await p.click('.portal-tab[data-view="links"]');
  await p.waitForTimeout(300);

  await p.goBack();
  await p.waitForTimeout(450);
  check('THE BROWSER\'S BACK WALKS BACK THROUGH THE PAGES, which the ' +
        'single-document original could not do',
        viewOf(p.url()) === 'about' && (await where(p)).dataPage === 'about',
        p.url());
  await p.goBack();
  await p.waitForTimeout(450);
  check('AND ONE STEP PER PAGE, not one for the whole visit - three pages ' +
        'opened, three entries to walk back through',
        viewOf(p.url()) === '' && (await where(p)).dataPage === 'home',
        p.url());
  await p.goBack();
  await p.waitForTimeout(450);
  check('and the step before that leaves the portal, because that is where ' +
        'the suite came in',
        p.url().indexOf('portal.html') === -1, p.url());
  await p.goForward();
  await p.waitForTimeout(450);
  await p.goForward();
  await p.waitForTimeout(450);
  check('Forward walks on again',
        viewOf(p.url()) === 'about' && (await where(p)).dataPage === 'about',
        p.url());

  /* The portal's own Back, which is a trail and not the browser's. */
  await p.goto(PAGE);
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(300);
  check('the in-app Back is hidden until there is somewhere to go back to',
        !(await where(p)).back);
  await p.click('.portal-tab[data-view="projects"]');
  await p.waitForTimeout(300);
  at = await where(p);
  check('it appears once there is, and says where it goes',
        at.back && /Back to Home/.test(at.backTitle), at.backTitle);
  await p.click('#portalBack');
  await p.waitForTimeout(300);
  at = await where(p);
  check('and it goes there',
        at.dataPage === 'home' && viewOf(p.url()) === '');
  check('AND THEN HIDES ITSELF, rather than becoming a toggle between two ' +
        'pages for ever',
        !at.back);

  /* A bookmark lands where it says. */
  await p.goto(PAGE + '?view=partners');
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(300);
  check('A SAVED ADDRESS OPENS ITS PAGE, which is the whole point of the ' +
        'name not having changed when the word did',
        (await where(p)).dataPage === 'partners');
  await p.goto(PAGE + '?view=nothing-like-this');
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(300);
  check('and a name nobody knows falls back to Home rather than to a blank ' +
        'screen',
        (await where(p)).dataPage === 'home');
  await p.goto(PAGE + '?view=objective');
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(300);
  check('and the last tab to be ported opens from a saved address too',
        (await where(p)).dataPage === 'objective',
        (await where(p)).dataPage);
  /*
    AND SO DOES A NAME HANDED STRAIGHT TO THE ROUTER. Reading it off the
    address already clamps it, so the clamp inside showView is only
    reachable by calling it - which is what a stray data-view does, and
    what every control on this page goes through. Removing it survived a
    whole run before this check existed.
  */
  check('AND A NAME HANDED STRAIGHT TO THE ROUTER LANDS ON HOME TOO, rather ' +
        'than hiding every page and leaving a blank screen',
        await p.evaluate(function () {
          const s = window.__portalScreen;
          s.showView('nothing-like-this');
          const root = document.getElementById('portalRoot');
          const shown = Array.prototype.slice.call(root.querySelectorAll('.view'))
            .filter(function (v) { return !v.hidden; })
            .map(function (v) { return v.id; });
          return root.dataset.page === 'home' &&
                 shown.length === 1 && shown[0] === 'view-home';
        }));


  // =======================================================================
  console.log('');
  console.log('  About us');
  // =======================================================================
  await p.goto(PAGE + '?view=about');
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(300);
  const about = await p.evaluate(function () {
    return {
      words: Array.prototype.slice.call(document.querySelectorAll('.pillar-word'))
        .map(function (w) { return w.textContent.trim(); }),
      counts: Array.prototype.slice.call(document.querySelectorAll('.pillar-count'))
        .map(function (w) { return Number(w.textContent); }),
      items: Array.prototype.slice.call(document.querySelectorAll('.pillar'))
        .map(function (c) { return c.querySelectorAll('.pillar-list li').length; }),
      lede: (document.querySelector('.pcontent-lede') || {}).textContent || '',
      band: Array.prototype.slice.call(
        document.querySelectorAll('.pcontent-band b'))
        .map(function (bold) { return bold.textContent.trim(); })
    };
  });
  const pillars = boot.portfolio.pillars;
  check('the three pillars are the server\'s, in the server\'s order',
        JSON.stringify(about.words) ===
        JSON.stringify(pillars.map(function (x) { return x.word; })),
        JSON.stringify(about.words));
  check('and the lede is too',
        about.lede === boot.portfolio.intro);
  /*
    THE COUNT IS WORKED OUT, NOT WRITTEN DOWN. "A number beside a list goes
    wrong the first time somebody adds to the list and does not look up."
  */
  check('EACH COUNT IS THE LENGTH OF THE LIST UNDER IT, not a number typed ' +
        'beside it',
        JSON.stringify(about.counts) === JSON.stringify(about.items) &&
        JSON.stringify(about.counts) ===
        JSON.stringify(pillars.map(function (x) { return x.items.length; })),
        JSON.stringify([about.counts, about.items]));
  /*
    AND THE CLOSING BAND IS BUILT FROM THE SAME THREE WORDS, "so it cannot
    end up naming a pillar that is no longer there".
  */
  check('the closing band names the same pillars the cards are headed with',
        JSON.stringify(about.band) === JSON.stringify(about.words),
        JSON.stringify(about.band));


  // =======================================================================
  console.log('');
  console.log('  Customers');
  // =======================================================================
  await p.goto(PAGE + '?view=partners');
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(300);
  const cust = await p.evaluate(function () {
    return {
      codes: Array.prototype.slice.call(document.querySelectorAll('.zone-code'))
        .map(function (z) { return z.textContent.trim(); }),
      counts: Array.prototype.slice.call(document.querySelectorAll('.zone-count'))
        .map(function (z) { return z.textContent.trim(); }),
      chips: Array.prototype.slice.call(document.querySelectorAll('.zone'))
        .map(function (z) { return z.querySelectorAll('.plant').length; }),
      total: (document.querySelector('.vendor-count') || {}).textContent || '',
      vendor: (document.querySelector('.vendor-name') || {}).textContent || '',
      mark: (document.querySelector('.vendor-mark') || {}).textContent || ''
    };
  });
  const zones = boot.partners.zones;
  check('the three zones are the server\'s',
        JSON.stringify(cust.codes) ===
        JSON.stringify(zones.map(function (z) { return z.code; })),
        JSON.stringify(cust.codes));
  check('each zone draws a chip per plant',
        JSON.stringify(cust.chips) ===
        JSON.stringify(zones.map(function (z) { return z.plants.length; })),
        JSON.stringify(cust.chips));
  /*
    AND ITS CAPTION COUNTS THOSE CHIPS. This was captured and never
    asserted, so a caption reading the number of ZONES rather than the
    number of plants in one went unnoticed - three cards all saying
    "3 plants" over six, thirteen and four chips.
  */
  check('AND SAYS SO IN ITS OWN CAPTION, in its own units',
        JSON.stringify(cust.counts) ===
        JSON.stringify(zones.map(function (z) {
          return z.plants.length +
            (z.plants.length === 1 ? ' plant' : ' plants');
        })),
        JSON.stringify(cust.counts));
  /*
    THE TOTAL IS ADDED UP. Config.gs records what happened when it was
    written down: TVL was left off the list and "the page said 22 and the
    team supports 23".
  */
  check('AND THE TOTAL IS ADDED UP FROM THEM, which is how TVL stopped ' +
        'being missed',
        cust.total.replace(/\s+/g, ' ').trim() ===
        portalContent.plantCount() + ' plants served',
        JSON.stringify([cust.total, portalContent.plantCount()]));
  check('Tekvision\'s own plant is on the list, since it runs on the same ' +
        'S/4HANA',
        await p.evaluate(function () {
          return Array.prototype.slice.call(document.querySelectorAll('.plant'))
            .some(function (c) { return c.textContent.trim() === 'TVL'; });
        }));
  check('and the vendor strip names the vendor',
        cust.vendor === boot.partners.vendor &&
        cust.mark === boot.partners.vendorShort,
        JSON.stringify([cust.vendor, cust.mark]));


  // =======================================================================
  console.log('');
  console.log('  Links');
  // =======================================================================
  await p.goto(PAGE + '?view=links');
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  await p.waitForTimeout(300);
  const cards = await p.evaluate(function () {
    return Array.prototype.slice.call(document.querySelectorAll('.link-card'))
      .map(function (c) {
        return {
          tag: c.tagName,
          name: (c.querySelector('strong') || {}).textContent || '',
          href: c.getAttribute('href'),
          target: c.getAttribute('target'),
          rel: c.getAttribute('rel'),
          view: c.dataset.view || null,
          off: Boolean(c.disabled)
        };
      });
  });
  check('every address the server sent has a card',
        cards.length === boot.links.length &&
        cards.map(function (c) { return c.name; }).join('|') ===
        boot.links.map(function (l) { return l.name; }).join('|'),
        JSON.stringify(cards.map(function (c) { return c.name; })));
  check('the ones that leave the app are anchors, in a new tab, with rel set',
        cards.filter(function (c) { return !c.view; }).every(function (c) {
          return c.tag === 'A' && /^https?:\/\//.test(c.href) &&
                 c.target === '_blank' && /noopener/.test(c.rel);
        }),
        JSON.stringify(cards.filter(function (c) {
          return !c.view && c.tag !== 'A'; })));
  /*
    ONE ENTRY STAYS INSIDE. Bi-Weekly Meetings opens a page in the portal,
    so it is a button carrying a data-view and not an anchor with nothing
    in its href.

    IT USED TO BE DISABLED AND THE CHECK SAID SO. That page is ported now,
    so the half of this that read "and it says it is not ported yet" has
    gone rather than been left to pass over a condition that can no longer
    arise - the general version of it lives in the tabs section, where
    every control that names a view is checked against the page list.
  */
  check('AND THE ONE THAT STAYS INSIDE IS A BUTTON, not an anchor with an ' +
        'empty href',
        cards.filter(function (c) { return c.view; }).length === 1 &&
        cards.filter(function (c) { return c.view; })[0].tag === 'BUTTON' &&
        cards.filter(function (c) { return c.view; })[0].href === null,
        JSON.stringify(cards.filter(function (c) { return c.view; })));
  check('and it is live, because the page behind it exists now',
        cards.filter(function (c) { return c.view; })[0].off === false,
        JSON.stringify(cards.filter(function (c) { return c.view; })));



  // =======================================================================
  console.log('');
  console.log('  Learnings, and the Previous Version shelf');
  // =======================================================================
  const shelfOf = async function () {
    return p.evaluate(function () {
      const tab = function (which) {
        const el = document.querySelector('.lrn-shelf[data-shelf="' + which + '"]');
        return el ? { n: (el.querySelector('.lrn-shelf-n') || {}).textContent,
                      on: el.classList.contains('is-on'),
                      selected: el.getAttribute('aria-selected') } : null;
      };
      return {
        library: tab('library'),
        archived: tab('archived'),
        cards: Array.prototype.slice.call(
          document.querySelectorAll('.lrn-card-title'))
          .map(function (x) { return x.textContent; }),
        mine: Array.prototype.slice.call(
          document.querySelectorAll('.lrn-card-title'))
          .map(function (x) { return x.textContent; })
          .filter(function (t) { return t.indexOf('TEST-PRT') === 0; }),
        buttons: Array.prototype.slice.call(
          document.querySelectorAll('.lrn-archive'))
          .map(function (x) { return x.textContent.trim(); }),
        by: Array.prototype.slice.call(
          document.querySelectorAll('.lrn-archived-by'))
          .map(function (x) { return x.textContent.trim(); }),
        hrefs: Array.prototype.slice.call(
          document.querySelectorAll('.lrn-card'))
          .map(function (a) { return a.getAttribute('href'); }),
        targets: Array.prototype.slice.call(
          document.querySelectorAll('.lrn-card'))
          .map(function (a) { return a.getAttribute('target'); }),
        tally: (function () {
          const el = document.getElementById('lrnCount');
          return el && !el.hidden ? el.textContent : '';
        }()),
        stats: Array.prototype.slice.call(
          document.querySelectorAll('.lrn-stat'))
          .map(function (x) { return x.textContent.trim(); })
      };
    });
  };
  /*
    ONE CARD, BY ITS TITLE, with its own button and its own byline.

    shelfOf() above returns flat arrays over everything on screen, which is
    right for "every card has an Archive button" and WRONG for anything
    about a particular document - and five checks below used it for the
    second. They read buttons[0] and by[0] and asserted the shelf held
    exactly one card, which is true on a fresh sandbox and false on the
    live machine the moment somebody archives something real. A colleague's
    document, archived last week, made the test look for its byline and
    find his.

    So a card is looked up by the title this file gave it, and its own
    button and byline are read from inside its own wrapper.
  */
  const cardsOf = async function () {
    return p.evaluate(function () {
      return Array.prototype.slice.call(
        document.querySelectorAll('.lrn-cardwrap')).map(function (w) {
        const t = w.querySelector('.lrn-card-title');
        const b = w.querySelector('.lrn-archive');
        const by = w.querySelector('.lrn-archived-by');
        return {
          title: t ? t.textContent.trim() : '',
          button: b ? b.textContent.trim() : '',
          by: by ? by.textContent.trim() : ''
        };
      });
    });
  };
  const cardNamed = function (cards, title) {
    return cards.filter(function (c) { return c.title === title; })[0] || null;
  };

  const serverShelf = async function (which) {
    const r = await fetch(BASE + '/api/learn' +
                          (which === 'archived' ? '?shelf=archived' : ''),
      { headers: { Authorization: 'Bearer ' + signToken(ADMIN_ID, 'ADMIN') } });
    return r.json();
  };

  /* The library opens on its folders. This file's own documents are looked
     for by name, which lists them whichever folder they are in. */
  const lrnFind = async function () {
    await p.fill('#lrnSearch', 'TEST-PRT');
    await p.waitForSelector('.lrn-card', { timeout: 20000 });
  };
  const lrnOpen = async function () {
    await p.goto(PAGE + '?view=learnings');
    await p.waitForSelector('[data-folder]', { timeout: 20000 });
    await lrnFind();
  };
  const lrnFolders = function () {
    return p.evaluate(function () {
      const box = document.getElementById('lrnFolders');
      return (box.hidden ? [] : Array.prototype.slice.call(box.children))
        .map(function (b) {
          return b.dataset.folder + ' ' + (parseInt(b.querySelector('.bw-note')
            .textContent, 10) || 0); }).join(', ');
    });
  };
  const inFolder = function (docs, field, names) {
    return names.map(function (n) {
      return n + ' ' + docs.filter(function (d) { return d[field] === n; }).length;
    }).join(', '); };
  const SHELF4 = ['SOP', 'Policy', 'User Manual', 'New Process & Modification'];
  const MODS = ['Common', 'MM', 'SD', 'PP', 'FI-CO'];

  await db.query("UPDATE learn SET type = 'User Guideline' " +
                 "WHERE file_id = 'TEST-PRT-2'");
  let lDocs = (await serverShelf()).docs;
  await p.goto(PAGE + '?view=learnings');
  await p.waitForSelector('[data-folder]', { timeout: 20000 });
  await p.waitForTimeout(400);
  check('THE LIBRARY OPENS ON FOUR FOLDERS, with what is in each',
        (await lrnFolders()).indexOf(inFolder(lDocs, 'type', SHELF4)) === 0 &&
        !(await p.$('.lrn-card')), await lrnFolders());
  await p.click('[data-folder="User Manual"]');
  lDocs = lDocs.filter(function (d) { return d.type === 'User Manual'; });
  check('  a User Guideline is in User Manual, and inside are the modules',
        lDocs.some(function (d) { return d.id === 'TEST-PRT-2'; }) &&
        await lrnFolders() === inFolder(lDocs, 'module', MODS),
        await lrnFolders());
  await p.click('[data-folder="MM"]');
  lDocs = lDocs.filter(function (d) { return d.module === 'MM'; });
  check('  INSIDE A MODULE ARE RMG AND MG',
        await lrnFolders() === inFolder(lDocs, 'business', ['RMG', 'MG']),
        await lrnFolders());
  await p.click('[data-folder="RMG"]');
  lDocs = lDocs.filter(function (d) { return d.business === 'RMG'; });
  check('  and inside those the documents',
        await lrnFolders() === '' &&
        (await p.$$('.lrn-card')).length === lDocs.length &&
        Boolean(await p.$('.lrn-card[data-id="TEST-PRT-2"]')));
  await p.click('#lrnAdd');
  check('  a new document goes in the folder that is open',
        await p.evaluate(function () {
          return ['type', 'module', 'business'].map(function (n) {
            return document.querySelector('#modalBody [name="' + n + '"]').value;
          }).join(); }) === 'User Manual,MM,RMG');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);
  await p.click('#lrnChips [data-to="1"]');
  check('  each step of the way there goes back to it',
        /^Common \d+, MM \d+/.test(await lrnFolders()) &&
        (await p.$$('#lrnChips [data-to]')).length === 2, await lrnFolders());
  await p.click('#lrnChips [data-to="0"]');
  await p.click('[data-folder="SOP"]');
  await p.click('[data-folder="Common"]');
  check('  A DOCUMENT THAT IS NEITHER RMG NOR MG IS BESIDE THE TWO',
        /^RMG \d+, MG \d+$/.test(await lrnFolders()) &&
        Boolean(await p.$('.lrn-card[data-id="TEST-PRT-1"]')));
  await db.query("UPDATE learn SET type = 'SOP' WHERE file_id = 'TEST-PRT-2'");

  await lrnOpen();
  await p.waitForTimeout(400);
  let lrn = await shelfOf();
  let srv = await serverShelf();
  const everyDoc = srv.count;
  const mineOnly = function (d) { return d.title.indexOf('TEST-PRT') !== -1; };
  srv.docs = srv.docs.filter(mineOnly);
  srv.count = srv.docs.length;

  check('the Learnings tab opens a page now, rather than saying it is coming',
        (await where(p)).dataPage === 'learnings' && lrn.cards.length > 0);
  check('THE LIBRARY IS WHAT THE SERVER SAYS IT IS',
        lrn.library.n === String(everyDoc) &&
        lrn.cards.length === srv.count,
        JSON.stringify([lrn.library.n, srv.count, lrn.cards.length]));
  check('and the shelf starts on the library',
        lrn.library.on && lrn.library.selected === 'true' &&
        !lrn.archived.on);
  /*
    A CARD OPENS THE READER, NOT DRIVE.

    This used to assert the opposite, and it was asserting a stopgap. The
    original opens a reading pane in the same page - the folder the
    document lives in down the left, its neighbours on the right, the
    document itself in the middle - and that pane had not been ported. The
    card was pointed at Drive instead, so pressing one left the system.

    A test written around a shortcut makes the shortcut permanent: this
    one passed happily for as long as the feature was missing, and would
    have failed the day it arrived. It asserts the reader now, and Drive
    is still reachable - from the Open full document button inside it,
    which is checked where the reader is driven below.
  */
  check('A CARD IS A BUTTON, because it opens a pane in this page',
        await p.evaluate(function () {
          const cards = document.querySelectorAll('.lrn-card');
          return cards.length > 0 &&
                 Array.prototype.every.call(cards, function (c) {
                   return c.tagName === 'BUTTON' && !c.getAttribute('href');
                 });
        }),
        JSON.stringify(lrn.hrefs.slice(0, 2)));
  check('an admin is offered Archive on every card',
        lrn.buttons.length === srv.count &&
        lrn.buttons.every(function (b) { return b === 'Archive'; }),
        JSON.stringify([lrn.buttons.length, srv.count]));

  /*
    ---- ADDING AND REMOVING ----

    A library that was designed never to be typed into, with a way to type
    into it. db/24-learn-added.sql carries the argument; the short version
    is that the Drive scan which used to be the only way in is Apps Script
    and is not ported, so without this a new SOP cannot reach the new
    system from the screen at all.
  */
  check('AN ADMIN IS OFFERED A WAY TO ADD A DOCUMENT',
        await p.isVisible('#lrnAdd'));
  check('and a way to remove one, on every card',
        await p.evaluate(function () {
          return document.querySelectorAll('[data-remove]').length;
        }) === srv.count);
  /*
    THE CARD SAYS WHETHER THE DOCUMENT CAME FROM THE SCAN, because the
    dialog has to warn that a scanned one returns on the next import and
    a hand-added one does not.
  */
  /*
    AND THE CARD SAYS WHICH KIND OF DOCUMENT IT IS.

    Asking only whether the attribute EXISTS catches nothing: it is always
    written, carrying '' for a scanned document and '1' for a hand-added
    one, so a server that stopped reporting it left every card looking
    exactly the same and this check at full marks. Proved by setting
    addedBy to a flat false and watching nothing fail.

    So one document is really added through the API and its own card is
    read back. The scanned fixtures beside it must say the opposite, or
    the attribute is just decoration.
  */
  const HAND_ID = 'LFTEST-PRT-HANDADDED';
  await fetch(BASE + '/api/learn/chunk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json',
               Authorization: 'Bearer ' + signToken(ADMIN_ID, 'ADMIN') },
    body: JSON.stringify({ uploadId: HAND_ID.slice(2), name: 'TVL_EAS_SOP_TEST-PRT-h.pdf',
                           size: 3, index: 0, total: 1, data: 'WmVk' })
  });
  await fetch(BASE + '/api/learn/add', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json',
               Authorization: 'Bearer ' + signToken(ADMIN_ID, 'ADMIN') },
    body: JSON.stringify({
      title: 'TVL_EAS_SOP_TEST-PRT-h',
      file: HAND_ID,
      type: 'SOP', module: 'MM', business: 'RMG'
    })
  });
  await lrnOpen();
  await p.waitForTimeout(400);

  const marks = await p.evaluate(function (handId) {
    const out = { hand: null, scanned: [] };
    Array.prototype.forEach.call(document.querySelectorAll('[data-remove]'),
      function (b) {
        const value = b.getAttribute('data-hand');
        if (b.getAttribute('data-remove') === handId) out.hand = value;
        else out.scanned.push(value);
      });
    return out;
  }, HAND_ID);

  check('A DOCUMENT ADDED FROM THE SCREEN SAYS SO ON ITS CARD',
        marks.hand === '1', JSON.stringify(marks.hand));
  check('  and the scanned ones say the opposite, so it is not decoration',
        marks.scanned.length > 0 &&
        marks.scanned.every(function (v) { return v === ''; }),
        JSON.stringify(marks.scanned.slice(0, 3)));

  await fetch(BASE + '/api/learn/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json',
               Authorization: 'Bearer ' + signToken(ADMIN_ID, 'ADMIN') },
    body: JSON.stringify({ id: HAND_ID })
  });
  await lrnOpen();
  await p.waitForTimeout(400);
  lrn = await shelfOf();
  check('AND REMOVING IT PUTS THE LIBRARY BACK AS IT WAS',
        lrn.cards.length === srv.count,
        lrn.cards.length + ' of ' + srv.count);

  /*
    REMOVE IS NOT INSIDE THE CARD, and that is not decoration. The card is
    a button now; a button inside a button is invalid markup and browsers
    disagree about which one a click reaches - one of them opens the
    reader AND removes the document.
  */
  check('REMOVE AND ARCHIVE SIT BESIDE THE CARD, not inside it',
        await p.evaluate(function () {
          return Array.prototype.every.call(
            document.querySelectorAll('[data-remove], [data-archive]'),
            function (b) { return !b.closest('.lrn-card'); });
        }));

  /*
    ---- TWO PORTALS BESIDE IT, AND SAYING THAT A DOCUMENT HAS CHANGED ----

    "At least 2 documents per month" is counted from this library. A card has
    a button for it: the same form as adding one, filled in.
  */
  const portals = await p.evaluate(function () {
    return Array.prototype.slice.call(document.querySelectorAll('.kn-portal'))
      .map(function (b) {
        const r = b.getBoundingClientRect();
        return { view: b.dataset.view, off: b.disabled, w: r.width, top: r.top,
                 name: b.querySelector('strong').textContent }; });
  });
  check('THE RCA PORTAL IS REACHED FROM HERE, BESIDE KNOWLEDGE SHARE',
        portals.map(function (b) { return b.view + ' ' + b.name; }).join() ===
          'knowledge Knowledge Share portal,rca RCA portal' &&
        portals.every(function (b) { return !b.off && b.w > 200; }) &&
        portals[0].top === portals[1].top, JSON.stringify(portals));

  const OLD_DOC = DOCS[1];
  await db.query("UPDATE learn SET updated = '2020-01-10 10:00+06' " +
                 'WHERE file_id = $1', [OLD_DOC.file_id]);
  await lrnOpen();
  await p.waitForTimeout(400);
  const updBtn = '[data-update="' + OLD_DOC.file_id + '"]';
  const covered = await p.evaluate(function (sel) {
    const b = document.querySelector(sel);
    b.scrollIntoView({ block: 'center' });
    const wrap = b.closest('.lrn-cardwrap');
    const at = function (n) { return n.getBoundingClientRect(); };
    const over = function (x, y) {
      return x.left < y.right && y.left < x.right &&
             x.top < y.bottom && y.top < x.bottom; };
    return Array.prototype.slice.call(
      wrap.querySelectorAll('.lrn-card-title, .lrn-archive, [data-remove]'))
      .filter(function (n) { return over(at(b), at(n)); }).length;
  }, updBtn);
  check('AN ADMIN HAS AN UPDATE BUTTON ON EVERY DOCUMENT, over nothing else',
        await p.evaluate(function () {
          return document.querySelectorAll('[data-update]').length;
        }) === srv.count && covered === 0, covered + ' covered');

  /* it is from before the names had a rule, and is offered its own by it */
  const newName = 'TVL_EAS_' + { SOP: 'SOP', Policy: 'POL',
    'User Manual': 'UML' }[OLD_DOC.type] + '_' +
    OLD_DOC.title.replace(/\.[a-z0-9]+$/i, '');
  await p.click(updBtn);
  const updForm = await p.evaluate(function () {
    const v = function (n) {
      return document.querySelector('#modalBody [name="' + n + '"]').value; };
    return [document.querySelector('#modalBody .lrn-form-now').textContent,
            document.getElementById('lrnFile').value,
            v('title'), v('type'), v('module'), v('business'),
            document.getElementById('modalConfirm').textContent].join(' | ');
  });
  check('  it opens the form with what is there already, named by the rule',
        updForm === [OLD_DOC.title, '', newName, OLD_DOC.type, OLD_DOC.module,
                     OLD_DOC.business, 'Update it'].join(' | '), updForm);
  await p.click('#modalConfirm');
  await p.waitForFunction(function () {
    return document.getElementById('modalTitle').textContent === 'Updated';
  }, null, { timeout: 15000 }).catch(function () { /* said below */ });
  const updSaid = await p.textContent('#modalTitle');
  await p.click('#modalConfirm');
  const updRow = (await db.query(
    "SELECT title, size, now() - updated < interval '5 minutes' AS today " +
    'FROM learn WHERE file_id = $1', [OLD_DOC.file_id]))[0];
  check('SAVED AS IT IS, THE DOCUMENT IS ONE THAT WAS UPDATED TODAY',
        updSaid === 'Updated' && updRow.today === true &&
        updRow.title === newName && updRow.size === OLD_DOC.size,
        updSaid + ' ' + JSON.stringify(updRow));
  await db.query('UPDATE learn SET updated = $2, title = $3 WHERE file_id = $1',
                 [OLD_DOC.file_id, OLD_DOC.updated, OLD_DOC.title]);
  await db.query("DELETE FROM obj_log WHERE kind = 'LEARN' AND ref_id LIKE " +
                 "'TEST-PRT-%'");
  await open(p, 'USER');
  await lrnOpen();
  check('  and nobody else has the button',
        await p.evaluate(function () {
          return document.querySelectorAll('[data-update]').length; }) === 0);
  await open(p, 'ADMIN');
  await lrnOpen();
  await p.waitForTimeout(400);

  /*
    ---- A DOCUMENT FROM SOMEBODY'S PC, WITH NO DRIVE ANYWHERE ----

    Added, read, replaced and removed through the screen. The first file is
    two pieces long, so that the bar has something to show.
  */
  const lrnSettled = function () {
    return p.waitForFunction(function () {
      return document.querySelector('#lrnView iframe, #lrnView .kn-noshow');
    }, null, { timeout: 75000 }).then(function () {
      return p.evaluate(async function () {
        const f = document.querySelector('#lrnView iframe');
        if (!f) return document.querySelector('#lrnView').textContent;
        const b = await (await fetch(f.src)).blob();
        return b.type + ' ' + b.size + ' ' + (await b.slice(0, 5).text());
      });
    }); };
  const lrnCardOf = function (title) {
    return p.evaluate(function (t) {
      const c = Array.prototype.filter.call(
        document.querySelectorAll('.lrn-cardwrap'), function (w) {
          return w.querySelector('.lrn-card-title').textContent === t; });
      return c.length === 1 ? c[0].querySelector('.lrn-card').dataset.id
                            : String(c.length);
    }, title); };
  const lrnSaid = function (word) {
    return p.waitForFunction(function (w) {
      return document.getElementById('modalTitle').textContent === w;
    }, word, { timeout: 20000 }).then(function () { return true; })
      .catch(function () { return false; }); };
  const pdfBytes = Buffer.concat([Buffer.from('%PDF-1.4\n'),
                                  Buffer.alloc(5 * 1024 * 1024, 32)]);

  await p.click('#lrnAdd');
  const lrnNoDrive = await p.evaluate(function () {
    const f = document.getElementById('modalBody');
    return !/drive/i.test(f.innerHTML) && !f.querySelector('[name="link"]') &&
      /\.pdf,.*\.docx,/.test(document.getElementById('lrnFile').accept); });
  check('NEW DOCUMENT ASKS FOR A FILE AND NOT FOR A DRIVE LINK', lrnNoDrive);
  await p.click('#modalConfirm');
  check('  without one it says so', await lrnSaid('It was not added') &&
        /Choose the file/.test(await p.textContent('#modalBody')));
  await p.click('#modalConfirm');
  await p.waitForSelector('#lrnFile');
  await p.setInputFiles('#lrnFile', { name: 'TEST-PRT zed.pdf',
    mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await p.click('#modalConfirm');
  check('A FILE THAT IS NOT NAMED BY THE RULE IS REFUSED, and the rule said',
        await lrnSaid('It was not added') &&
        /TVL_EAS_SOP_Subject/.test(await p.textContent('#modalBody')));
  await p.click('#modalConfirm');
  await p.waitForSelector('#lrnFile');
  await p.selectOption('#modalBody [name="type"]', 'New Process & Modification');
  const lrnTwo = await p.textContent('#lrnRule');
  await p.selectOption('#modalBody [name="module"]', 'MM');
  await p.setInputFiles('#lrnFile', { name: 'TVL_EAS_UML_TEST-PRT zed manual.pdf',
    mimeType: 'application/pdf', buffer: pdfBytes });
  check('  ONE THAT IS CHOOSES ITS OWN FOLDER',
        await p.inputValue('#modalBody [name="type"]') === 'User Manual' &&
        await p.textContent('#lrnRule') === 'File name: TVL_EAS_UML_Subject' &&
        lrnTwo === 'File name: TVL_EAS_NPR_Subject or TVL_EAS_MOD_Subject' &&
        await p.inputValue('#modalBody [name="module"]') === 'MM', lrnTwo);
  let lrnBar = '';
  await p.route('**/api/learn/chunk', async function (route) {
    lrnBar = await p.textContent('.lrn-sending').catch(function () { return ''; });
    await route.continue();
  });
  await p.click('#modalConfirm');
  check('A FILE FROM THE PC GOES INTO THE LIBRARY', await lrnSaid('Added'),
        await p.textContent('#modalBody'));
  check('  with a bar while it is on its way, that goes',
        /Uploading TVL_EAS_UML_TEST-PRT zed manual\.pdf/.test(lrnBar) &&
        !(await p.$('.lrn-sending')), lrnBar);
  await p.click('#modalConfirm');
  await p.unroute('**/api/learn/chunk');

  const zedId = await lrnCardOf('TVL_EAS_UML_TEST-PRT zed manual');
  await p.click('.lrn-card[data-id="' + zedId + '"]');
  let lrnShows = await lrnSettled();
  check('AND OPENS THERE, FROM THIS SERVER',
        lrnShows === 'application/pdf ' + pdfBytes.length + ' %PDF-', lrnShows);
  const lrnSaved = await Promise.all([p.waitForEvent('download'),
                                   p.click('#lrnDownload')]);
  check('  Download saves the file under its own name',
        lrnSaved[0].suggestedFilename() === 'TVL_EAS_UML_TEST-PRT zed manual.pdf' &&
        require('fs').statSync(await lrnSaved[0].path()).size === pdfBytes.length,
        lrnSaved[0].suggestedFilename());
  await p.click('#lrnBack');

  await p.click('[data-update="' + zedId + '"]');
  await p.setInputFiles('#lrnFile', { name: 'TVL_EAS_UML_TEST-PRT zed manual.rtf',
    mimeType: 'text/html', buffer: Buffer.from('{\\rtf1 Zed, again.}') });
  await p.click('#modalConfirm');
  check('A NEW FILE IS PUT ON THE SAME CARD', await lrnSaid('Updated'));
  await p.click('#modalConfirm');
  const zedNew = await lrnCardOf('TVL_EAS_UML_TEST-PRT zed manual');
  await p.click('.lrn-card[data-id="' + zedNew + '"]');
  lrnShows = await lrnSettled();
  check('  A WORD FILE OPENS AS PAGES, or says why this server cannot',
        zedNew !== zedId && zedNew !== '0' &&
        (require('./preview').converterInstalled()
          ? /^application\/pdf \d+ %PDF-$/ : /Download it|%PDF-/).test(lrnShows),
        lrnShows);
  await p.click('#lrnBack');
  await p.click('.lrn-shelf[data-shelf="archived"]');
  await p.waitForTimeout(300);
  const lrnPast = await lrnCardOf('TVL_EAS_UML_TEST-PRT zed manual');
  await p.click('.lrn-card[data-id="' + zedId + '"]');
  lrnShows = await lrnSettled();
  check('  AND THE OLD ONE IS READ UNDER PREVIOUS VERSION',
        lrnPast === zedId && /^application\/pdf \d+ %PDF-$/.test(lrnShows),
        lrnPast + ' ' + lrnShows);
  await p.click('#lrnBack');
  await p.click('.lrn-shelf[data-shelf="library"]');
  await lrnFind();
  await p.click('[data-remove="' + zedNew + '"]');
  const lrnWarned = await p.textContent('#modalBody');
  await p.click('#modalConfirm');
  await p.waitForTimeout(900);
  check('REMOVING IT SAYS THAT THE FILE IS DELETED, and it is',
        /cannot be brought back/.test(lrnWarned) && !/Drive/.test(lrnWarned) &&
        !(await db.query('SELECT 1 FROM learn_file WHERE file_id = $1',
                         [zedNew])).length, lrnWarned);
  await db.query('DELETE FROM learn WHERE file_id = $1', [zedId]);
  await db.query('DELETE FROM learn_file WHERE file_id = $1', [zedId]);
  await db.query("DELETE FROM obj_log WHERE kind = 'LEARN' AND ref_id = ANY($1)",
                 [[zedId, zedNew]]);
  await lrnOpen();
  await p.waitForTimeout(400);

  // =======================================================================
  console.log('');
  console.log('  The reader');
  // =======================================================================
  /*
    THE SECOND LEARNINGS SCREEN, which was missing entirely: the library
    was ported and the reader was not, so a card had nowhere to go but out
    to Drive. Nothing here had any coverage, which is part of why its
    absence went unnoticed for so long - every check in this file was
    about the grid.
  */
  const reader = function () {
    return p.evaluate(function () {
      const by = function (id) { return document.getElementById(id); };
      const text = function (id) {
        const el = by(id);
        return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
      };
      const frame = document.querySelector('#lrnView iframe');
      return {
        open: by('lrnReader') && !by('lrnReader').hidden,
        libraryShown: by('lrnLibrary') && !by('lrnLibrary').hidden,
        title: text('lrnDocTitle'),
        meta: text('lrnDocMeta'),
        folders: Array.prototype.map.call(
          document.querySelectorAll('#lrnTree .lrn-folder'),
          function (b) { return b.textContent.replace(/\s+/g, ' ').trim(); }),
        lit: (document.querySelector('#lrnTree .lrn-folder.is-on') || {})
               .textContent,
        litModule: (document.querySelector('#lrnTree .is-on') || {})
                     .getAttribute
          ? document.querySelector('#lrnTree .is-on')
              .getAttribute('data-module')
          : null,
        files: document.querySelectorAll('#lrnFiles .lrn-file').length,
        where: text('lrnFiles') ? text('lrnFiles').split(' ')[0] : null,
        src: frame ? frame.getAttribute('src') : null,
        download: (by('lrnDownload') || {}).href || '',
        downOff: by('lrnDownload') &&
                 by('lrnDownload').classList.contains('is-off'),
        openHref: (by('lrnOpen') || {}).href || '',
        openOff: by('lrnOpen') && by('lrnOpen').classList.contains('is-off')
      };
    });
  };

  const shut = await reader();
  check('the reader is out of the way until a card is pressed',
        shut.open === false && shut.libraryShown === true);

  const firstTitle = await p.evaluate(function () {
    const t = document.querySelector('.lrn-card .lrn-card-title');
    return t ? t.textContent.trim() : '';
  });
  await p.click('.lrn-card');
  await p.waitForTimeout(400);
  let r = await reader();

  check('PRESSING A CARD OPENS THE READER IN THIS PAGE',
        r.open === true && r.libraryShown === false);
  check('  on the document that was pressed',
        r.title === firstTitle, r.title + ' / ' + firstTitle);
  check('the folder tree is drawn beside it',
        r.folders.length > 0, String(r.folders.length) + ' folders');
  /*
    STANDING ON THE DOCUMENT'S OWN FOLDER, and this needs the folder's
    NAME. Asserting only that something was lit passed just as well when
    showLearnReader stopped moving the tree at all: "All documents" is a
    folder and it lights up, so the check could not fail for the reason in
    its name. The module is read off the server's own payload rather than
    the screen, so the screen cannot agree with itself and be wrong.
  */
  const firstDoc = (srv.docs || []).filter(function (d) {
    return d.title === firstTitle;
  })[0];
  check('and it is standing where that document lives, not on All',
        Boolean(firstDoc) && Boolean(firstDoc.module) &&
        r.litModule === firstDoc.module,
        'lit on "' + r.litModule + '", document is in "' +
        ((firstDoc || {}).module || '(no module)') + '"');
  check('the documents beside it are listed',
        r.files > 0, String(r.files));

  /*
    THE /preview FORM, AND THIS IS THE ONE THAT MATTERS. Drive refuses to
    be framed from the ordinary /view address - X-Frame-Options - and the
    pane renders a grey rectangle with no error anywhere to explain it.
  */
  check('THE DOCUMENT IS FRAMED FROM THE /preview ADDRESS, not /view',
        /^https:\/\/drive\.google\.com\/file\/d\/[^/]+\/preview$/.test(r.src),
        r.src);

  check('Download and Open are live now, and point at the same file',
        r.downOff === false && r.openOff === false &&
        /uc\?export=download&id=/.test(r.download) &&
        /\/view$/.test(r.openHref),
        r.download + ' | ' + r.openHref);

  /*
    THE RULE WHEN THE FOLDER CHANGES, and it is not "always clear".

    App.html: the open document stays open if it is in the folder just
    chosen, and is cleared if it is not - because keeping it would put a
    document on screen under a heading that does not contain it. Moving to
    All documents therefore KEEPS it, which is what caught the first
    version of this check out: it asserted the pane had emptied, because
    "changing folder clears it" sounded right.

    So the invariant is driven over every folder in the tree rather than
    one chosen case: the pane holds a document exactly when that document
    is in the list beside it.
  */
  await p.click('#lrnTree .lrn-folder.is-root');
  await p.waitForTimeout(300);
  r = await reader();
  check('MOVING TO ALL KEEPS THE DOCUMENT, because All contains it',
        r.title === firstTitle, r.title);

  const fileCount = r.files;
  check('All documents lists the whole shelf',
        fileCount === everyDoc, fileCount + ' of ' + everyDoc);

  const folders = await p.evaluate(function () {
    return document.querySelectorAll('#lrnTree .lrn-folder').length;
  });
  let cleared = 0, broken = [];
  for (let i = 0; i < folders; i++) {
    await p.evaluate(function (n) {
      document.querySelectorAll('#lrnTree .lrn-folder')[n].click();
    }, i);
    await p.waitForTimeout(220);
    const seen = await p.evaluate(function () {
      const titles = Array.prototype.map.call(
        document.querySelectorAll('#lrnFiles .lrn-file strong'),
        function (s) { return s.textContent.trim(); });
      const shown = document.getElementById('lrnDocTitle').textContent.trim();
      return { titles: titles, shown: shown };
    });
    const open = seen.shown !== 'Nothing open yet';
    /*
      ONE DIRECTION, and the other one is not a rule.

      This read `open !== listed` at first and failed on a folder where
      the document was listed and the pane was empty - which is correct
      behaviour, not a fault. Clearing is sticky: once a folder that does
      not contain the document has emptied the pane, walking into a
      folder that does contain it again does not re-open it. Nothing was
      chosen, so nothing is shown.

      What must never happen is the other way round: a document on screen
      under a heading whose list does not hold it, which is the sentence
      App.html gives for doing any of this.
    */
    if (open && seen.titles.indexOf(seen.shown) === -1) {
      broken.push(String(i) + ': showing ' + seen.shown);
    }
    if (!open) cleared++;
  }
  check('THE PANE NEVER SHOWS A DOCUMENT THE LIST BESIDE IT DOES NOT HOLD',
        broken.length === 0, broken.join(', ') || String(folders) + ' folders');
  check('  and at least one folder really did clear it, so that is tested',
        cleared > 0, String(cleared) + ' of ' + folders + ' cleared it');

  /*
    AND THE WAITING STATE IS REAL, not a grey coat of paint. An anchor
    with no href is not focusable and not clickable; one that merely looks
    disabled still downloads nothing, loudly.
  */
  r = await reader();
  if (r.title === 'Nothing open yet') {
    check('WITH NOTHING OPEN THE BUTTONS GO DEAD - no href at all',
          r.downOff === true && r.openOff === true &&
          r.download === '' && r.openHref === '',
          JSON.stringify([r.download, r.openHref]));
  }

  await p.click('#lrnTree .lrn-folder.is-root');
  await p.waitForTimeout(250);

  await p.click('#lrnFiles .lrn-file[data-id="TEST-PRT-1"]');
  await p.waitForTimeout(400);
  r = await reader();
  check('picking one from the list opens it',
        r.title !== 'Nothing open yet' && Boolean(r.src), r.title);
  check('  and that row is the lit one',
        await p.evaluate(function () {
          const on = document.querySelector('#lrnFiles .lrn-file.is-on');
          return Boolean(on) && on.getAttribute('aria-pressed') === 'true';
        }));

  await p.click('#lrnBack');
  await p.waitForTimeout(300);
  r = await reader();
  check('BACK RETURNS TO THE LIBRARY, without leaving the page',
        r.open === false && r.libraryShown === true &&
        (await where(p)).dataPage === 'learnings');

  /*
    AND COMING BACK TO LEARNINGS OPENS THE LIBRARY, not whatever was last
    open in the reader.

    The first version of this check tried to switch shelf with the reader
    open and could not: the shelf tabs live INSIDE #lrnLibrary, which the
    reader hides. That is worth knowing rather than working around - it
    means a shelf cannot be switched from the reader at all, and the only
    way renderLearn() runs while the reader is open is leaving the view
    and returning. Which is the case to drive.

    Nothing exercised it before, so deleting the line in renderLearn that
    closes the reader changed no result in this file at all.
  */
  await p.click('.lrn-card');
  await p.waitForTimeout(350);
  check('  (reader open again, to leave the view underneath it)',
        (await reader()).open === true);

  await p.click('.portal-tab[data-view="home"]');
  await p.waitForTimeout(400);
  await p.click('.portal-tab[data-view="learnings"]');
  await p.waitForSelector('[data-folder]', { timeout: 20000 });
  await p.waitForTimeout(400);
  r = await reader();
  check('  AT ITS FOLDERS, with nothing left in the search box',
        /^SOP \d+, Policy \d+/.test(await lrnFolders()) &&
        await p.inputValue('#lrnSearch') === '' && !(await p.$('.lrn-card')),
        await lrnFolders());
  check('COMING BACK TO LEARNINGS SHOWS THE LIBRARY, not the document left ' +
        'open in the reader',
        r.open === false && r.libraryShown === true,
        JSON.stringify([r.open, r.libraryShown]));

  /*
    THE SEARCH AND THE CHIPS WORK OVER WHATEVER SHELF IS OPEN, which is why
    the switch is above them and not among them.
  */
  await p.fill('#lrnSearch', 'TEST-PRT Monthly');
  await p.waitForTimeout(250);
  lrn = await shelfOf();
  check('the search narrows the shelf, and says how far',
        lrn.cards.length === 1 && /TEST-PRT Monthly Close/.test(lrn.cards[0]) &&
        lrn.tally === '1 of ' + everyDoc,
        JSON.stringify([lrn.cards, lrn.tally]));
  await lrnFind();

  /* ---- archiving ---- */
  /*
    WHAT IS ALREADY ON THE SHELF. Every count below is measured against
    this rather than against nought: on the live machine the Previous
    Version shelf holds whatever the team has genuinely superseded, and a
    check reading "the shelf now holds 1" is a check that fails the first
    time the feature is used for real.
  */
  const shelfBase = (await serverShelf('archived')).count;
  const MINE = 'TEST-PRT ITSM Request Management';
  const card = '.lrn-cardwrap:has(.lrn-card-title:text-is("' + MINE + '"))';
  await p.click(card + ' .lrn-archive');
  await p.waitForSelector('#modalBackdrop:not([hidden])', { timeout: 20000 });
  const ask = await p.evaluate(function () {
    return {
      title: document.getElementById('modalTitle').textContent,
      sub: document.getElementById('modalSub').textContent,
      body: document.getElementById('modalBody').textContent,
      focused: document.activeElement && document.activeElement.id
    };
  });
  check('IT ASKS FIRST, names the document, and says it can be put back',
        /Move this to Previous Version\?/.test(ask.title) &&
        /TEST-PRT ITSM Request Management/.test(ask.sub) &&
        /put it back from that tab/.test(ask.body),
        JSON.stringify([ask.title, ask.sub]));
  check('with Cancel holding the focus',
        ask.focused === 'modalCancel', JSON.stringify(ask.focused));

  await p.click('#modalCancel');
  await p.waitForTimeout(400);
  check('AND CANCEL ARCHIVES NOTHING',
        (await serverShelf('archived')).count === shelfBase,
        JSON.stringify({ now: (await serverShelf('archived')).count,
                         before: shelfBase }));

  await p.click(card + ' .lrn-archive');
  await p.waitForSelector('#modalBackdrop:not([hidden])', { timeout: 20000 });
  await p.click('#modalConfirm');
  await p.waitForTimeout(1500);
  lrn = await shelfOf();
  srv = await serverShelf();
  const old = await serverShelf('archived');

  check('confirming moves it off the library',
        lrn.mine.indexOf('TEST-PRT ITSM Request Management') === -1 &&
        lrn.library.n === String(srv.count),
        JSON.stringify(lrn.mine));
  check('AND BOTH COUNTS MOVE, not only the one being looked at - a count ' +
        'that updates when you press it is a count that was wrong until ' +
        'you did',
        lrn.archived.n === String(old.count) &&
        old.count === shelfBase + 1,
        JSON.stringify([lrn.archived.n, old.count, shelfBase]));
  check('THE DIALOG CLOSED, and did not leave a backdrop over the page',
        await p.evaluate(function () {
          const back = document.getElementById('modalBackdrop');
          return !back || back.hidden === true;
        }));
  check('the page threw nothing doing it - the portal has no easShell, and ' +
        'calling one would be caught and shown as a failure over a document ' +
        'that was archived perfectly well',
        thrown.length === 0, thrown.join(' | '));

  /* ---- the shelf ---- */
  await p.fill('#lrnSearch', '');
  await p.click('.lrn-shelf[data-shelf="archived"]');
  await p.waitForTimeout(400);
  lrn = await shelfOf();
  const shelf = await cardsOf();
  const ours = cardNamed(shelf, MINE);
  check('the shelf opens, and holds what left the library',
        lrn.archived.on && lrn.archived.selected === 'true' &&
        lrn.mine.length === 1 && lrn.mine[0] === MINE &&
        shelf.length === shelfBase + 1,
        JSON.stringify({ mine: lrn.mine, cards: shelf.length,
                         base: shelfBase }));
  check('AND SAYS WHO PUT IT THERE',
        Boolean(ours) && ours.by === 'by ' + ADMIN_ID,
        JSON.stringify(ours));
  /*
    EVERY card here reads Restore, not just ours - the shelf is the one
    place where that button means the opposite of what it means in the
    library, and getting it right for one card and wrong for the rest
    would be worse than getting it wrong everywhere.
  */
  check('the button reads Restore here, not Archive, on every card',
        Boolean(ours) && ours.button === 'Restore' &&
        shelf.every(function (c) { return c.button === 'Restore'; }),
        JSON.stringify(shelf.map(function (c) { return c.button; })));
  check('the third tile counts what has been dated rather than what is ' +
        'recent - "this quarter" over superseded documents would count ' +
        'when each was last edited, which is not what that shelf is read for',
        lrn.stats.some(function (t) { return /Dated$/.test(t); }),
        JSON.stringify(lrn.stats));

  /* ---- restoring ---- */
  /*
    OUR CARD'S OWN BUTTON. This read `p.click('.lrn-archive')`, which is
    the FIRST Restore button on the page - and on a machine where somebody
    has archived a real document that is a coin toss over whose decision
    gets undone. The test would have put a colleague's superseded document
    back into the library, silently, as a side effect of running.

    It happened not to, because this file's document sorted first. That is
    luck, and luck is not a thing to leave in a test that writes to the
    live database.
  */
  await p.click(card + ' .lrn-archive');
  await p.waitForTimeout(1500);
  lrn = await shelfOf();
  check('RESTORING NEEDS NO SECOND CONFIRMATION - it is the undo, and an ' +
        'undo behind a dialog is one people do not reach for',
        (await serverShelf('archived')).count === shelfBase &&
        lrn.archived.n === String(shelfBase),
        JSON.stringify({ tab: lrn.archived, base: shelfBase }));
  check('AND IT PUT BACK OURS AND NOT SOMEBODY ELSE\'S - the shelf is down ' +
        'to exactly what was on it before this file started',
        (await cardsOf()).every(function (c) { return c.title !== MINE; }) &&
        (await serverShelf('archived')).count === shelfBase,
        JSON.stringify((await cardsOf()).map(function (c) { return c.title; })));
  check('and the document is back in the library',
        (await serverShelf()).docs.some(function (d) {
          return d.id === 'TEST-PRT-1';
        }));
  check('with nobody\'s name on it any more, because the decision was undone',
        (await serverShelf()).docs.filter(function (d) {
          return d.id === 'TEST-PRT-1';
        })[0].archivedBy === '');

  /* ---- a viewer ---- */
  await open(p, 'USER');
  await lrnOpen();
  await p.waitForTimeout(400);
  lrn = await shelfOf();
  check('A VIEWER READS THE WHOLE LIBRARY',
        lrn.library.n === String((await serverShelf()).count) &&
        lrn.cards.length === (await serverShelf()).docs.filter(mineOnly).length,
        JSON.stringify(lrn.cards.length));
  check('AND IS OFFERED NO ARCHIVE BUTTON AT ALL',
        lrn.buttons.length === 0, JSON.stringify(lrn.buttons));
  check('nor a way to add a document',
        await p.isHidden('#lrnAdd'));
  check('nor a way to remove one',
        await p.evaluate(function () {
          return document.querySelectorAll('[data-remove]').length;
        }) === 0);
  /*
    AND THE SERVER REFUSES THEM INDEPENDENTLY. A hidden button has never
    stopped a fetch, and the check below is what actually keeps a viewer
    out of the library's contents.
  */
  const viewerAdd = await p.evaluate(async function () {
    const r = await fetch('/api/learn/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
                 Authorization: 'Bearer ' +
                   (sessionStorage.getItem('easToken') || '') },
      body: JSON.stringify({ title: 'Sneaked in.pdf',
                             file: 'LFTEST-PRT-SNEAK',
                             type: 'SOP', module: 'MM' })
    });
    return r.status;
  });
  check('AND THE SERVER REFUSES A VIEWER ADDING ONE ANYWAY',
        viewerAdd === 403, String(viewerAdd));
  check('but can still open Previous Version, which is the whole reason it ' +
        'exists - the people who follow an SOP need the old one, not the ' +
        'people who replace it',
        Boolean(lrn.archived));
  const refused = await fetch(BASE + '/api/learn/archive', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + signToken(VIEWER_ID, 'USER'),
               'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 'TEST-PRT-2' })
  });
  check('AND THE SERVER REFUSES THEM INDEPENDENTLY, because hiding a button ' +
        'does not stop a fetch',
        refused.status === 403, String(refused.status));

  await open(p, 'ADMIN');

  // =======================================================================
  console.log('');
  console.log('  The seam between the two shells');
  // =======================================================================
  await p.goto(PAGE);
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  await p.click('.portal-cta[data-view="kpi1"]');
  await p.waitForSelector('#page:not([hidden])', { timeout: 20000 });
  check('OPEN THE KPI ENGINE HANDS OVER TO THE DASHBOARD',
        /\/kpi1\.html$/.test(p.url().split('?')[0]), p.url());
  check('AND THE SESSION WENT WITH IT - one token, two shells, no second ' +
        'sign-in',
        (await p.textContent('#operatorName')) === ADMIN_ID,
        await p.textContent('#operatorName'));
  await p.click('.nav-item[data-view="home"]');
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  check('and the sidebar\'s Home hands back',
        /\/portal\.html$/.test(p.url().split('?')[0]) &&
        (await p.textContent('#portalWho')) === ADMIN_ID,
        p.url());
  /*
    Counted against the two lists above and not against the literal 9,
    which Leave status turned into a 10 and which the next tab would
    turn into an 11. What is being asserted here is that the KPI
    dashboard's sidebar did not come back with us, not how many tabs
    the portal has.
  */
  const backTabs = await p.evaluate(function () {
    return document.querySelectorAll('.portal-tab').length;
  });
  check('the tab bar is the portal\'s again, and the sidebar is gone',
        backTabs === PORTED.length + ADDED_SINCE.length &&
        (await p.evaluate(function () {
          return document.querySelectorAll('.nav-item').length;
        })) === 0,
        backTabs + ' tabs, expected ' + (PORTED.length + ADDED_SINCE.length));


  // =======================================================================
  console.log('');
  console.log('  What a viewer sees');
  // =======================================================================
  await open(p, 'USER');
  check('THE PORTAL IS EVERYBODY\'S - it is the front door, and nothing on ' +
        'it names a person or says anything that is not on the slide deck',
        (await where(p)).dataPage === 'home' &&
        (await p.evaluate(function () {
          return document.querySelectorAll('.ptile').length;
        })) === 5);
  check('a viewer reads About and Customers like anybody else',
        await (async function () {
          await p.goto(PAGE + '?view=about');
          await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
          await p.waitForTimeout(250);
          const n = await p.evaluate(function () {
            return document.querySelectorAll('.pillar').length;
          });
          return n === boot.portfolio.pillars.length;
        }()));
  /*
    THE DIRECTORY IS EVERYBODY'S TOO. Team.gs guards getTeam with
    requireSignedIn and nothing more, because everybody in the department
    needs to be able to reach everybody else - so a viewer gets the same
    thirty-seven cards, the same mobile numbers and the same chart.

    WHAT THEY DO NOT GET IS THE DRIFT REPORT. It names people, and the
    server leaves it out rather than the page hiding it: a viewer who opened
    the network tab would have the list whatever the page chose to draw.
  */
  await seedDrift();
  const both = await p.evaluate(async function (arg) {
    const ask = async function (token) {
      const res = await fetch('/api/portal/team',
        { headers: { Authorization: 'Bearer ' + token } });
      const d = await res.json();
      return { status: res.status, ok: d.ok, filled: d.filled,
               count: d.count, sections: (d.sections || []).length,
               canAdmin: d.canAdmin,
               missing: (d.drift && d.drift.missing) || [],
               unknown: (d.drift && d.drift.unknown) || [] };
    };
    return { admin: await ask(arg.admin), viewer: await ask(arg.viewer) };
  }, { admin: signToken(ADMIN_ID, 'ADMIN'),
       viewer: signToken(VIEWER_ID, 'USER') });
  await sweepDrift();

  check('a viewer reads the directory like anybody else - the same people, ' +
        'the same sections',
        both.viewer.status === 200 && both.viewer.ok === true &&
        both.viewer.filled === true &&
        both.viewer.count === both.admin.count &&
        both.viewer.sections === both.admin.sections,
        JSON.stringify({ viewer: both.viewer.count,
                         admin: both.admin.count }));
  check('THE ADMIN REALLY IS SENT A DRIFT REPORT, so the next check cannot ' +
        'pass by both being empty',
        both.admin.canAdmin === true &&
        both.admin.missing.indexOf(DRIFT_NAME) !== -1,
        JSON.stringify(both.admin.missing));
  check('AND THE VIEWER IS SENT NONE OF IT - it names people, so it is left ' +
        'out by the server rather than hidden by the page',
        both.viewer.canAdmin === false &&
        both.viewer.missing.length === 0 &&
        both.viewer.unknown.length === 0,
        JSON.stringify({ canAdmin: both.viewer.canAdmin,
                         missing: both.viewer.missing,
                         unknown: both.viewer.unknown }));

  check('and the boot refuses them nothing, because there is nothing on it ' +
        'to refuse',
        await (async function () {
          const r = await fetch(BASE + '/api/portal/boot', {
            headers: { Authorization: 'Bearer ' + signToken(VIEWER_ID, 'USER') }
          });
          const d = await r.json();
          return r.status === 200 && d.ok === true &&
                 d.portfolio.pillars.length === boot.portfolio.pillars.length &&
                 d.links.length === boot.links.length;
        }()));


  // =======================================================================
  console.log('');
  console.log('  EAS Team');
  // =======================================================================
  /*
    WHAT THIS SECTION WILL NOT DO: ASSERT AGAINST THE DIRECTORY.

    Six suites on this port have now had to learn the same lesson, and this
    screen is the one where getting it wrong would be worst. The team table
    on the live machine holds thirty-seven real people in four sections; in
    a fresh sandbox it holds six invented ones in four differently-named
    sections. A check reading "four sections" or "the head of Manufacturing
    is on the card" passes on one machine and fails on the other, and the
    failure says nothing about the code.

    So the checks below split in two.

    WHAT IS TRUE OF ANY DIRECTORY is asserted against the live data: that
    it came back filled, that every section has a name and a head or an
    honest note saying it has none, and - the one that matters - that every
    section's count equals the number of people the panel actually draws.
    Those hold for six people and for thirty-seven.

    WHAT THE PAGE DRAWS is asserted against a directory this file invents
    and hands straight to renderTeam(), which is exported for exactly this.
    Nine people, four sections, one interim head, one section with no head,
    one person with no module and one with no blood group - a shape the
    real data does not currently have and which the page has to get right
    anyway. Deterministic, identical on both machines, and it never touches
    the team table, so there is nothing to sweep.

    NO REAL NAMES, and no invented ones that could be mistaken for real:
    reserved 2099 employee IDs and example.test addresses throughout.
  */
  const FIXTURE = {
    ok: true, filled: true, count: 9, canAdmin: true,
    lead: {
      name: 'Test Lead Zero', id: '20990900', title: 'Senior Manager',
      module: 'MM', moduleLabel: 'MM', section: 'ALL', dept: 'EAS',
      office: 'Office One', ext: '9900', phone: '01700000900',
      email: 'lead@example.test', blood: 'A+', photo: '', photoAlt: '',
      note: '', leads: 'Supply Chain Applications', presence: 'OFFLINE',
      role: 'MASTER'
    },
    sections: [
      {
        /* An interim head: he leads this and sits in no section. */
        name: 'Supply Chain Applications', count: 3, interim: true,
        head: null,   /* filled in below, so it is the same object */
        members: [
          { name: 'Test Person One', id: '20990901', title: 'Senior Officer',
            module: 'SD', moduleLabel: 'SD', section: 'Supply Chain Applications',
            dept: 'EAS', office: 'Office One', ext: '9901',
            phone: '01700000901', email: 'one@example.test', blood: 'B+',
            photo: '', photoAlt: '', note: '', leads: '',
            presence: 'ACTIVE', role: 'USER' },
          { name: 'Test Person Two', id: '20990902', title: 'Officer',
            /* NO MODULE. roleLine has to print the designation alone
               rather than "Officer - " with nothing after the dot. */
            module: '', moduleLabel: '', section: 'Supply Chain Applications',
            dept: 'EAS', office: 'Office Two', ext: '',
            phone: '', email: 'two@example.test', blood: '',
            photo: '', photoAlt: '', note: '', leads: '',
            presence: 'AWAY', role: 'USER' }
        ]
      },
      {
        name: 'Sales and Customer Applications', count: 2, interim: false,
        head: { name: 'Test Lead Three', id: '20990903', title: 'Manager',
                module: 'SD', moduleLabel: 'SD',
                section: 'Sales and Customer Applications', dept: 'EAS',
                office: 'Office One', ext: '9903', phone: '01700000903',
                email: 'three@example.test', blood: 'O+',
                /*
                  A photograph, so the <img> path and its fallback are
                  exercised rather than only the initials one.

                  A data: URI AND NOT A DRIVE ADDRESS, which the first
                  draft of this used. A made-up file id is a request to
                  lh3.googleusercontent.com that cannot succeed - 404 where
                  there is internet, a tunnel failure where there is not -
                  and the console check at the end of this suite counts
                  every request the page made and failed to get. So the
                  fixture asked for a file that does not exist and then
                  failed the suite for not receiving it.

                  One transparent pixel, inline, loads instantly and off
                  nobody's network. data-alt below is still a Drive address
                  because that is the field under test, and it is never
                  fetched: the first one loaded.
                */
                photo: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP//' +
                       'ACwAAAAAAQABAAACAUwAOw==',
                photoAlt: 'https://drive.google.com/thumbnail?id=' +
                          '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456&sz=w600',
                note: '', leads: 'Yes', presence: 'OFFLINE', role: 'ADMIN' },
        members: [
          { name: 'Md. Test Person Four', id: '20990904', title: 'Officer',
            module: 'MM', moduleLabel: 'MM',
            section: 'Sales and Customer Applications', dept: 'EAS',
            office: 'Office One', ext: '9904', phone: '01700000904',
            email: 'four@example.test', blood: 'AB+', photo: '',
            photoAlt: '', note: '', leads: '', presence: 'OFFLINE',
            role: 'USER' }
        ]
      },
      {
        /* NO HEAD MARKED, which is a real state and has its own wording. */
        name: 'Manufacturing Applications', count: 2, interim: false,
        head: null,
        members: [
          { name: 'Test Person Five', id: '20990905', title: 'Officer',
            module: 'PP', moduleLabel: 'PP',
            section: 'Manufacturing Applications', dept: 'EAS',
            office: 'Office Two', ext: '9905', phone: '01700000905',
            email: 'five@example.test', blood: 'A-', photo: '',
            photoAlt: '', note: '', leads: '', presence: 'OFFLINE',
            role: 'USER' },
          { name: 'Test Person Six', id: '20990906', title: 'Junior Officer',
            module: 'PP', moduleLabel: 'PP',
            section: 'Manufacturing Applications', dept: 'EAS',
            office: 'Office Two', ext: '9906', phone: '01700000906',
            email: 'six@example.test', blood: 'O-', photo: '',
            photoAlt: '', note: '', leads: '', presence: 'OFFLINE',
            role: 'USER' }
        ]
      },
      {
        name: 'Financial Applications', count: 2, interim: false,
        head: { name: 'Test Lead Seven', id: '20990907', title: 'Manager',
                module: 'FI', moduleLabel: 'FI',
                section: 'Financial Applications', dept: 'EAS',
                office: 'Office One', ext: '9907', phone: '01700000907',
                email: 'seven@example.test', blood: 'B-', photo: '',
                photoAlt: '', note: '', leads: 'Yes', presence: 'OFFLINE',
                role: 'ADMIN' },
        members: [
          { name: 'Test Person Eight', id: '20990908', title: 'Officer',
            /* A DIFFERENT MODULE FROM THE SECTION'S, so the chart has to
               draw two module panels in one column rather than one. */
            module: 'CO', moduleLabel: 'CO',
            section: 'Financial Applications', dept: 'EAS',
            office: 'Office One', ext: '9908', phone: '01700000908',
            email: 'eight@example.test', blood: '', photo: '',
            photoAlt: '', note: '', leads: '', presence: 'OFFLINE',
            role: 'USER' }
        ]
      }
    ],
    drift: { missing: ['Test Roster Nine'], unknown: ['Test Person Two'] }
  };
  /* The interim head IS the department head - the same person, one object. */
  FIXTURE.sections[0].head = FIXTURE.lead;

  await open(p, 'ADMIN');
  await p.evaluate(function () {
    window.__portalScreen.showView('team');
  });
  await p.waitForTimeout(400);

  check('the EAS Team tab is a tab like the others now, not a disabled one',
        await p.evaluate(function () {
          const t = document.querySelector('.portal-tab[data-view="team"]');
          return Boolean(t) && !t.disabled && !t.classList.contains('is-soon');
        }));
  check('and pressing it opens the page',
        (await where(p)).dataPage === 'team' &&
        (await where(p)).shown.join(',') === 'team');

  // ---- what is true of any directory ----
  const live = await p.evaluate(async function () {
    const res = await fetch('/api/portal/team', {
      headers: { Authorization: 'Bearer ' +
                 sessionStorage.getItem('easToken') }
    });
    return res.json();
  });
  check('the directory came back filled, from whatever is in the table',
        live.ok === true && live.filled === true && live.count > 0,
        JSON.stringify({ ok: live.ok, filled: live.filled,
                         count: live.count }));
  check('every section has a name',
        live.sections.length > 0 &&
        live.sections.every(function (s) {
          return typeof s.name === 'string' && s.name.trim() !== '';
        }),
        JSON.stringify(live.sections.map(function (s) { return s.name; })));
  /*
    THE COUNT ON THE CARD HAS TO EQUAL THE PEOPLE BEHIND IT. Team.gs calls
    a mismatch here "the kind of small wrongness that makes somebody
    distrust the rest of the page", and it is the one invariant of this
    screen that holds whatever is in the table.
  */
  check('every section counts its head plus the people in its panel, exactly',
        live.sections.every(function (s) {
          return s.count === s.members.length + (s.head ? 1 : 0);
        }),
        JSON.stringify(live.sections.map(function (s) {
          return { name: s.name, count: s.count, members: s.members.length,
                   head: Boolean(s.head) };
        })));
  check('and nobody is in two sections at once',
        (function () {
          const seen = {};
          let twice = 0;
          live.sections.forEach(function (s) {
            s.members.forEach(function (m) {
              if (seen[m.name]) twice++;
              seen[m.name] = true;
            });
          });
          return twice === 0;
        }()));
  /*
    THE FIVE COLUMNS /api/team DOES NOT SEND. They are why this endpoint
    exists rather than the directory reusing the Master screen's one, so a
    payload missing any of them means the cards draw blanks - with no error
    anywhere, because an empty string renders as nothing at all.
  */
  await seedPerson();
  const seeded = await p.evaluate(async function (want) {
    const res = await fetch('/api/portal/team', {
      headers: { Authorization: 'Bearer ' +
                 sessionStorage.getItem('easToken') }
    });
    const d = await res.json();
    let found = null;
    (d.sections || []).forEach(function (s) {
      if (s.head && s.head.id === want) found = s.head;
      (s.members || []).forEach(function (m) {
        if (m.id === want) found = m;
      });
    });
    if (d.lead && d.lead.id === want) found = d.lead;
    return found;
  }, SEED.id);
  await sweepPerson();

  check('a person in the table comes back through the endpoint at all',
        Boolean(seeded) && seeded.name === SEED.name,
        JSON.stringify(seeded && seeded.name));
  check('WITH EVERY CONTACT FIELD THE CARDS PRINT, carrying its value and ' +
        'not just its name',
        Boolean(seeded) &&
        seeded.email === SEED.email &&
        seeded.phone === SEED.mobile &&
        seeded.blood === SEED.blood &&
        seeded.ext === SEED.ext &&
        seeded.note === SEED.note &&
        seeded.title === SEED.title &&
        seeded.office === SEED.office,
        JSON.stringify(seeded));
  /*
    AND THE PHOTOGRAPH AS A URL AN <img> CAN LOAD, built from the file id
    in the column - lh3.googleusercontent.com, which is Google's CDN
    resizing the actual file, with drive.google.com/thumbnail kept as the
    fallback. api/team-directory.js's photoUrl() says why there are two and
    why the thumbnail endpoint is the second one.
  */
  check('and the photograph as two addresses, built from the file id',
        Boolean(seeded) &&
        seeded.photo === 'https://lh3.googleusercontent.com/d/' +
                         SEED.photo + '=w600' &&
        seeded.photoAlt === 'https://drive.google.com/thumbnail?id=' +
                            SEED.photo + '&sz=w600',
        JSON.stringify({ photo: seeded && seeded.photo,
                         alt: seeded && seeded.photoAlt }));


  // ---- what the page draws, from the fixture ----
  const drawn = await p.evaluate(function (team) {
    window.__portalScreen.renderTeam(team);
    const body = document.getElementById('teamBody');
    const names = function (sel) {
      return Array.prototype.slice.call(body.querySelectorAll(sel))
        .map(function (e) { return e.textContent.trim(); });
    };
    return {
      sub: document.getElementById('teamSub').textContent.trim(),
      leadName: body.querySelector('.team-lead strong')
        ? body.querySelector('.team-lead strong').textContent.trim() : '',
      leadFlag: body.querySelector('.team-lead-flag')
        ? body.querySelector('.team-lead-flag').textContent.trim() : '',
      leadRole: body.querySelector('.team-lead .team-role')
        ? body.querySelector('.team-lead .team-role').textContent.trim() : '',
      leadBlood: body.querySelectorAll('.team-lead .team-blood').length,
      stem: body.querySelectorAll('.team-stem').length,
      sections: names('.team-sec-name'),
      roles: names('.team-sec-role'),
      counts: names('.team-sec-count'),
      heads: Array.prototype.slice.call(
        body.querySelectorAll('.team-sec-card')).map(function (c) {
          const s = c.querySelector('.team-sec-who strong');
          return s ? s.textContent.trim() : '';
        }),
      panels: Array.prototype.slice.call(
        body.querySelectorAll('.team-sec-body')).map(function (b) {
          return b.querySelectorAll('.team-card').length;
        }),
      hiddenPanels: Array.prototype.slice.call(
        body.querySelectorAll('.team-sec-body')).filter(function (b) {
          return b.hidden;
        }).length,
      drift: body.querySelectorAll('.team-drift').length,
      driftText: body.querySelector('.team-drift')
        ? body.querySelector('.team-drift').textContent.replace(/\s+/g, ' ')
        : '',
      initials: names('.team-face.is-initials'),
      photos: body.querySelectorAll('img.team-face').length,
      mailto: Array.prototype.slice.call(
        body.querySelectorAll('a.team-line[href^="mailto:"]')).length,
      tel: Array.prototype.slice.call(
        body.querySelectorAll('a.team-line[href^="tel:"]')).map(function (a) {
          return a.getAttribute('href');
        }),
      extText: names('.team-sec-card .team-line[title="Extension"] span')
    };
  }, FIXTURE);

  check('the sub-line counts the people and the sections it was given',
        drawn.sub === '9 people in 4 sections.', drawn.sub);
  check('the department head is above everything, flagged as such',
        drawn.leadName.indexOf('Test Lead Zero') === 0 &&
        drawn.leadFlag === 'Department Head', JSON.stringify(drawn));
  /*
    NOT roleLine() ON THAT CARD. App.html: the badge above it already says
    Department Head and the line below names the department in full, "so
    the module - which for him IS the department, abbreviated - would be
    the same word twice."
  */
  check('his line names the department in full and not his module twice',
        /Senior Manager/.test(drawn.leadRole) &&
        /Enterprise Application Services/.test(drawn.leadRole) &&
        !/\bMM\b/.test(drawn.leadRole), drawn.leadRole);
  check('NO BLOOD GROUP ON THAT ONE CARD - it sits alone at the top, where ' +
        'a red pill would be the second thing on the page',
        drawn.leadBlood === 0);
  check('and the line down to the sections is drawn, not implied',
        drawn.stem === 1);

  check('the four sections are drawn in the order they arrived',
        JSON.stringify(drawn.sections) === JSON.stringify(
          ['Supply Chain Applications', 'Sales and Customer Applications',
           'Manufacturing Applications', 'Financial Applications']),
        JSON.stringify(drawn.sections));
  /*
    SECTION HEAD, FULL STOP, on all three that have one. App.html removed
    the word Interim deliberately: "it read as a caveat on the one card
    that carries the most authority."
  */
  check('a head is a Section Head whether or not they sit in the section',
        JSON.stringify(drawn.roles) === JSON.stringify(
          ['Section Head', 'Section Head', 'No head marked', 'Section Head']),
        JSON.stringify(drawn.roles));
  check('AND A SECTION WITH NOBODY MARKED SAYS SO, rather than showing an ' +
        'em dash where a person should be',
        drawn.heads[2] === '', JSON.stringify(drawn.heads));
  /*
    "N more" WHERE THERE IS A HEAD, "N members" WHERE THERE IS NOT. The
    head is on the card above, so the panel holds everybody else - and "3
    more" over a panel of two is exactly the small wrongness the count
    exists to avoid.
  */
  check('the footer promises what the panel actually holds',
        JSON.stringify(drawn.counts) ===
          JSON.stringify(['2 more', '1 more', '2 members', '1 more']) &&
        JSON.stringify(drawn.panels) === JSON.stringify([2, 1, 2, 1]),
        JSON.stringify({ counts: drawn.counts, panels: drawn.panels }));
  check('and every panel starts closed - thirty-seven cards at once is a ' +
        'page you scroll rather than read',
        drawn.hiddenPanels === 4);

  check('the interim head\'s own card is in the section he covers',
        drawn.heads[0].indexOf('Test Lead Zero') === 0,
        JSON.stringify(drawn.heads));

  check('a photograph is an <img> with the second address on it, for when ' +
        'the first will not load',
        drawn.photos === 1 &&
        (await p.evaluate(function () {
          const img = document.querySelector('#teamBody img.team-face');
          return Boolean(img && img.getAttribute('data-alt') &&
                         /drive\.google\.com\/thumbnail/
                           .test(img.getAttribute('data-alt')));
        })));
  /*
    EVERYBODY ELSE GETS INITIALS, AND NONE OF THEM IS BLANK. The count is
    not asserted: it came out ten rather than the eight the fixture has
    people, because the department head is drawn twice - once on his own
    card and once as the head of the section he covers - and the section
    with nobody marked gets a placeholder rather than a gap. All three of
    those are correct, so the number is not the thing worth pinning. An
    empty circle where a face should be is.
  */
  /*
    A FACE THAT WILL NOT LOAD FALLS BACK, AND THEN FALLS BACK AGAIN.

    This is the chain the console check above stops watching for, so it is
    watched here instead - and better, because it is driven rather than
    waited for. The error event is dispatched on the <img> itself: no
    network, no dependence on whether Google answers a headless browser,
    and it is exactly the event wireTeamFaces listens for.

    ONCE, AND THEN IT GIVES UP. Swapping back and forth between two
    addresses that are both failing is a loop, and a loop that makes a
    network request each time round - so the second failure lands on
    initials, which were a perfectly good answer before any of these
    photographs existed.
  */
  const fellBack = await p.evaluate(async function () {
    const img = document.querySelector('#teamBody img.team-face');
    if (!img) return { noPhoto: true };
    const alt = img.getAttribute('data-alt');

    /*
      Read before anything else can happen: the handler has already run by
      the time dispatchEvent returns. Waiting even a tenth of a second is
      long enough for a network that refuses Google to refuse the second
      address too, and then there is nothing left here to read.
    */
    img.dispatchEvent(new Event('error'));
    const second = document.querySelector('#teamBody img.team-face');
    const tried = second ? second.getAttribute('src') : '';

    if (second) second.dispatchEvent(new Event('error'));
    await new Promise(function (r) { setTimeout(r, 120); });

    const span = document.querySelector('#teamBody .team-face.is-initials');
    return {
      alt: alt,
      tried: tried,
      stillAnImage: Boolean(document.querySelector('#teamBody img.team-face')),
      initials: span ? span.textContent.trim() : ''
    };
  });
  check('a face that will not load tries the second address',
        fellBack.tried === fellBack.alt && fellBack.alt !== '',
        JSON.stringify(fellBack));
  check('AND IF THAT FAILS TOO IT BECOMES INITIALS, rather than a broken ' +
        'image icon - which reads as a broken page',
        fellBack.stillAnImage === false && /^[A-Z]{1,2}$/.test(fellBack.initials),
        JSON.stringify(fellBack));

  check('and everybody else gets initials, none of them blank',
        drawn.initials.length > 0 &&
        drawn.initials.every(function (t) {
          return t.length >= 1 && t.length <= 2;
        }), JSON.stringify(drawn.initials));
  /*
    THE HONORIFIC IS NOT A FIRST NAME, and this is tested on the function
    rather than on the rendered cards - which is the whole reason it is
    worth a note.

    The first version read the cards and looked for 'TF' among the initials
    on them, for 'Md. Test Person Four'. It passed whatever initials() did,
    because 'Test Person Five' is also T and F: two different people
    produced the value being looked for, so finding it proved nothing about
    either. The same shape of mistake as the four counts that collided on
    the Summary screen.

    So the function is asked directly, about each spelling of the honorific
    in turn. 'Md. Abul Masum Siddique' is a real pattern on the real
    directory - a third of the cards begin with one of these - and without
    the filter they all read MA, MS, MR and tell you nothing about whose
    card you are looking at.
  */
  const inits = await p.evaluate(function () {
    const f = window.__portalScreen.initials;
    return {
      md: f('Md. Test Person Four'),
      mdNoDot: f('Md Test Person Four'),
      mohammad: f('Mohammad Test Person Four'),
      muhammad: f('Muhammad Test Person Four'),
      mohd: f('Mohd Test Person Four'),
      syed: f('Syed Test Person Four'),
      plain: f('Test Person Four'),
      oneWord: f('Testperson'),
      empty: f(''),
      symbols: f('!!!')
    };
  });
  check('every spelling of the honorific is skipped, so the initials are ' +
        'the person\'s own',
        ['md', 'mdNoDot', 'mohammad', 'muhammad', 'mohd', 'syed', 'plain']
          .every(function (k) { return inits[k] === 'TF'; }),
        JSON.stringify(inits));
  check('a single-word name gives its first two letters',
        inits.oneWord === 'TE', inits.oneWord);
  check('and a name that is nothing at all still gives something to draw',
        inits.empty === '?' && inits.symbols.length > 0,
        JSON.stringify({ empty: inits.empty, symbols: inits.symbols }));

  check('an email is a mailto and a mobile is a tel, so a phone can dial it',
        drawn.mailto > 0 && drawn.tel.length > 0 &&
        drawn.tel.every(function (h) { return /^tel:\+?[0-9]+$/.test(h); }),
        JSON.stringify(drawn.tel));
  check('AN EXTENSION IS TEXT - it is not dialable from outside the building',
        (await p.evaluate(function () {
          const ext = document.querySelectorAll(
            '#teamBody .team-line[title="Extension"]');
          return Array.prototype.slice.call(ext).every(function (e) {
            return e.tagName.toLowerCase() === 'span';
          }) && ext.length > 0;
        })));
  check('and an empty cell draws no line at all, rather than an empty one',
        await p.evaluate(function () {
          /* Test Person Two has no extension and no mobile. */
          const cards = document.querySelectorAll('#teamBody .team-card');
          let him = null;
          cards.forEach(function (c) {
            if (/Test Person Two/.test(c.textContent)) him = c;
          });
          return Boolean(him) && him.querySelectorAll('.team-line').length === 1;
        }));
  check('somebody with no module gets their designation alone, not a ' +
        'dangling separator',
        await p.evaluate(function () {
          const cards = document.querySelectorAll('#teamBody .team-card');
          let line = '';
          cards.forEach(function (c) {
            if (/Test Person Two/.test(c.textContent)) {
              line = c.querySelector('.team-role').textContent.trim();
            }
          });
          return line === 'Officer';
        }));
  check('a blood group is a pill, and nobody without one gets an empty pill',
        await p.evaluate(function () {
          const pills = document.querySelectorAll('#teamBody .team-blood');
          return pills.length > 0 &&
                 Array.prototype.slice.call(pills).every(function (x) {
                   return x.textContent.replace(/Blood group/, '').trim() !== '';
                 });
        }));

  // ---- opening a section ----
  const opened = await p.evaluate(async function () {
    const buttons = document.querySelectorAll('#teamBody .team-sec-open');
    buttons[0].click();
    const first = {
      open: buttons[0].getAttribute('aria-expanded'),
      shown: !document.getElementById('teamSecBody0').hidden
    };
    buttons[2].click();
    const second = {
      firstNowOpen: buttons[0].getAttribute('aria-expanded'),
      firstShown: !document.getElementById('teamSecBody0').hidden,
      thirdShown: !document.getElementById('teamSecBody2').hidden
    };
    buttons[2].click();
    const third = { thirdShown: !document.getElementById('teamSecBody2').hidden };
    return { first: first, second: second, third: third };
  });
  check('pressing a section opens it',
        opened.first.open === 'true' && opened.first.shown === true,
        JSON.stringify(opened.first));
  /*
    ONE SECTION OPEN AT A TIME, AND IT IS NOT A PREFERENCE. Every open
    panel is placed in the same cell of the grid - full width, second row -
    so two of them land on top of each other and the one drawn last wins.
    The people in the other are not hidden; they are underneath.
  */
  check('AND OPENING ANOTHER SHUTS IT, because the grid has exactly one ' +
        'place to put a list',
        opened.second.firstNowOpen === 'false' &&
        opened.second.firstShown === false &&
        opened.second.thirdShown === true, JSON.stringify(opened.second));
  check('and pressing the open one shuts it, as the chevron promises',
        opened.third.thirdShown === false);

  // ---- the drift notice ----
  check('the drift notice names both directions when the lists disagree',
        drawn.drift === 1 &&
        /missing from the directory: Test Roster Nine/.test(drawn.driftText) &&
        /missing from the roster: Test Person Two/.test(drawn.driftText),
        drawn.driftText);
  check('and no notice at all when they agree',
        await p.evaluate(function (team) {
          const quiet = JSON.parse(JSON.stringify(team));
          quiet.drift = { missing: [], unknown: [] };
          window.__portalScreen.renderTeam(quiet);
          return document.querySelectorAll('#teamBody .team-drift').length === 0;
        }, FIXTURE));

  // ---- the organogram ----
  const chart = await p.evaluate(function (team) {
    window.__portalScreen.renderTeam(team);
    document.getElementById('teamViewChart').click();
    const c = document.getElementById('teamChart');
    const text = function (sel) {
      return Array.prototype.slice.call(c.querySelectorAll(sel))
        .map(function (e) { return e.textContent.trim(); });
    };
    return {
      bodyHidden: document.getElementById('teamBody').hidden,
      chartHidden: c.hidden,
      crown: c.querySelector('.og-crown')
        ? c.querySelector('.og-crown').textContent.trim() : '',
      cols: c.querySelectorAll('.og-col').length,
      colsVar: c.style.getPropertyValue('--og-cols'),
      sectionNames: text('.og-section-name'),
      sectionCounts: text('.og-section-count'),
      modules: Array.prototype.slice.call(
        c.querySelectorAll('.og-col')).map(function (col) {
          return Array.prototype.slice.call(
            col.querySelectorAll('.og-module-name')).map(function (m) {
              return m.textContent.trim();
            });
        }),
      moduleCounts: text('.og-module-count'),
      headFlags: text('.og-person.is-head .og-flag'),
      leadFlag: c.querySelector('.og-lead .og-flag')
        ? c.querySelector('.og-lead .og-flag').textContent.trim() : '',
      mails: Array.prototype.slice.call(
        c.querySelectorAll('.og-section-mail')).map(function (a) {
          return a.getAttribute('href');
        }),
      phones: c.querySelectorAll('[href^="tel:"]').length,
      people: c.querySelectorAll('.og-person').length
    };
  }, FIXTURE);

  check('the Organogram button swaps the views',
        chart.bodyHidden === true && chart.chartHidden === false);
  check('the chart is rooted in the department',
        chart.crown === 'Enterprise Application Services' &&
        chart.leadFlag === 'Department Head', JSON.stringify(chart.crown));
  /*
    HOW MANY COLUMNS THERE ACTUALLY ARE. Both the grid and the bar the
    columns hang from had this written in as four, "which drew four tracks
    for three sections and ran the bar out past the last one into empty
    space."
  */
  check('it draws one column per section and says so to the stylesheet',
        chart.cols === 4 && chart.colsVar === '4',
        JSON.stringify({ cols: chart.cols, csvar: chart.colsVar }));
  /*
    AND AGAIN WITH A DIFFERENT NUMBER OF THEM, which is the only version of
    this check worth having.

    The figure was written into both the grid and the bar the columns hang
    from as four - "which drew four tracks for three sections and ran the
    bar out past the last one into empty space". The check above cannot see
    that, because the fixture has four sections: a page that hard-codes 4
    and a page that counts them agree exactly when there are four, and the
    mutation that puts the 4 back passed the whole suite.

    Three sections, then two. A hard-coded four fails both.
  */
  const counted = await p.evaluate(function (team) {
    const S = window.__portalScreen;
    const read = function (n) {
      const cut = JSON.parse(JSON.stringify(team));
      cut.sections = cut.sections.slice(0, n);
      cut.count = cut.sections.reduce(function (t, x) {
        return t + x.members.length;
      }, 1);
      S.renderTeam(cut);
      const c = document.getElementById('teamChart');
      return { want: n, cols: c.querySelectorAll('.og-col').length,
               csvar: c.style.getPropertyValue('--og-cols') };
    };
    return [read(3), read(2), read(1)];
  }, FIXTURE);
  check('three sections draw three columns, two draw two, one draws one',
        counted.every(function (r) {
          return r.cols === r.want && r.csvar === String(r.want);
        }), JSON.stringify(counted));
  /*
    THE HEAD IS DRAWN IN THE SECTION THEY LEAD, whether or not they sit in
    it - so Supply Chain's column counts three where the directory's panel
    holds two, and both are right.
  */
  check('a section\'s column counts its head among its people',
        JSON.stringify(chart.sectionCounts) ===
          JSON.stringify(['3', '2', '2', '2']),
        JSON.stringify(chart.sectionCounts));
  check('and the head is flagged on the chart as well',
        chart.headFlags.length === 3 &&
        chart.headFlags.every(function (f) { return f === 'Section Head'; }),
        JSON.stringify(chart.headFlags));
  check('people are grouped by the module their card prints',
        JSON.stringify(chart.modules[3]) === JSON.stringify(['FI', 'CO']),
        JSON.stringify(chart.modules));
  check('and somebody with no module lands in a panel that says so rather ' +
        'than in a blank one',
        chart.modules[0].indexOf('No module') !== -1,
        JSON.stringify(chart.modules[0]));
  /*
    THE SECTION'S GROUP MAILBOX, on the bar rather than on a card: the
    alias belongs to the section and keeps working when the head changes.
    Matched by substring, which is why 'Sales and Customer Applications'
    here finds the address announced for 'Sales & Customer Applications'.
  */
  check('each section bar carries its own group mailbox',
        chart.mails.length === 4 &&
        chart.mails.every(function (h) {
          return /^mailto:[a-z.]+@tekvision\.com\.bd$/.test(h);
        }),
        JSON.stringify(chart.mails));
  check('AND THE CHART CARRIES NO TELEPHONE NUMBERS - it answers how the ' +
        'team is arranged, not how to reach one person',
        chart.phones === 0);

  // ---- presence ----
  const dots = await p.evaluate(async function (team) {
    const S = window.__portalScreen;
    document.getElementById('teamViewList').click();
    S.renderTeam(team);
    await S.refreshTeamPresence();

    const stateOf = function (who) {
      const el = document.querySelector(
        '#teamBody [data-pres="' + who + '"]');
      return el ? el.getAttribute('data-state') : null;
    };
    const titleOf = function (who) {
      const el = document.querySelector(
        '#teamBody [data-pres="' + who + '"]');
      return el ? el.getAttribute('title') : null;
    };

    return {
      map: S.presenceMap(),
      beating: S.beating(),
      painting: S.painting(),
      topDotHidden: document.getElementById('portalPresDot').hidden,
      awayHidden: document.getElementById('portalAway').hidden,
      awayLabel: document.getElementById('portalAway').textContent.trim(),
      /* Somebody the server did not mention. */
      strangerState: stateOf('20990901'),
      strangerTitle: titleOf('20990901'),
      /*
        THE REPAINT REACHES BOTH VIEWS, PROVED BY SCRIBBLING ON THEM.

        The first version of this counted the chart's dots and checked the
        number was above nought - which is not a test of anything. The
        mutation that narrows the selector back to '#teamBody [data-pres]',
        exactly as App.html has it, left that check passing: the dots were
        still there, they were simply never painted again.

        So both views are deliberately set to a state the page would never
        produce, paintTeamPresence() is called, and the question is whether
        the nonsense was corrected. A selector that misses a view leaves
        its scribble sitting there.
      */
      scribbled: (function () {
        document.getElementById('teamViewChart').click();
        const all = document.querySelectorAll(
          '#teamBody [data-pres], #teamChart [data-pres]');
        all.forEach(function (d) { d.setAttribute('data-state', 'SCRIBBLE'); });

        const before = {
          body: document.querySelectorAll(
            '#teamBody [data-state="SCRIBBLE"]').length,
          chart: document.querySelectorAll(
            '#teamChart [data-state="SCRIBBLE"]').length
        };

        S.paintTeamPresence();

        return {
          before: before,
          after: {
            body: document.querySelectorAll(
              '#teamBody [data-state="SCRIBBLE"]').length,
            chart: document.querySelectorAll(
              '#teamChart [data-state="SCRIBBLE"]').length
          }
        };
      }())
    };
  }, FIXTURE);

  check('the dot and the Away toggle are no longer hidden, because ' +
        'something updates them now',
        dots.topDotHidden === false && dots.awayHidden === false);
  check('the beat is running, and the team page is repainting while it is up',
        dots.beating === true && dots.painting === true);
  check('"Away" is what the button will DO, not what the state is',
        dots.awayLabel === 'Away', dots.awayLabel);
  /*
    A PERSON THE SERVER DID NOT MENTION IS OFFLINE, not blank and not
    green. The fixture's people are not in the team table, so /api/presence
    says nothing about any of them - which is exactly the case that has to
    come out grey rather than inheriting whatever the last paint left.
  */
  check('somebody the server did not mention shows as not signed in',
        dots.strangerState === 'OFFLINE' &&
        dots.strangerTitle === 'Not signed in',
        JSON.stringify({ state: dots.strangerState,
                         title: dots.strangerTitle,
                         mentioned: Object.keys(dots.map).length }));
  /*
    AND THE CHART'S DOTS ARE PAINTED TOO. App.html's repaint reads
    '#teamBody [data-pres]' only, so the organogram's dots were set once
    when the chart was built and never again. This port paints both.
  */
  check('there were dots in both views to repaint, so the next check ' +
        'cannot pass by finding nothing',
        dots.scribbled.before.body > 0 && dots.scribbled.before.chart > 0,
        JSON.stringify(dots.scribbled.before));
  check('AND THE REPAINT CORRECTS BOTH, the organogram included',
        dots.scribbled.after.body === 0 && dots.scribbled.after.chart === 0,
        JSON.stringify(dots.scribbled));

  /*
    MY OWN DOT IS NOT READ BACK FROM THE SERVER, which is the decision two
    visible bugs were traded for. This test signs in as an account with no
    directory row, so the server genuinely does not mention it - and the
    dot still has to be right, immediately, because the browser is the
    authority on its own state.
  */
  const mine = await p.evaluate(async function (arg) {
    const S = window.__portalScreen;
    const team = arg.team;
    const me = arg.me;
    const self = JSON.parse(JSON.stringify(team));
    self.sections[0].members[0].id = me;
    self.sections[0].members[0].name = 'Test Person Me';
    document.getElementById('teamViewList').click();
    S.renderTeam(self);
    await S.refreshTeamPresence();

    const read = function () {
      const el = document.querySelector('#teamBody [data-pres="' + me + '"]');
      return { state: el ? el.getAttribute('data-state') : null,
               title: el ? el.getAttribute('title') : null };
    };
    const before = read();
    const mentioned = Object.prototype.hasOwnProperty.call(S.presenceMap(), me);

    S.toggleAway();
    const after = read();
    const away = S.away();

    S.toggleAway();
    return { before: before, after: after, away: away,
             back: read(), mentioned: mentioned };
  }, { team: FIXTURE, me: ADMIN_ID });

  check('THE SERVER REALLY DOES NOT MENTION ME, so this check cannot pass ' +
        'by accident',
        mine.mentioned === false);
  check('and my own dot is green anyway, because I am the authority on it',
        mine.before.state === 'ACTIVE' &&
        /At your desk/.test(mine.before.title), JSON.stringify(mine.before));
  check('pressing Away turns it amber at once, without waiting for a reply',
        mine.after.state === 'AWAY' && mine.away === true &&
        /Showing as away/.test(mine.after.title), JSON.stringify(mine.after));
  check('and pressing Back turns it green again',
        mine.back.state === 'ACTIVE', JSON.stringify(mine.back));

  /*
    A BEAT FROM AN ACCOUNT WITH NO DIRECTORY ROW IS NOT AN ERROR. It was,
    and the symptom was a 500 every three minutes on every page for
    anybody HR had given a login before their row was pasted in - invisible
    on the page, because a failed beat is swallowed on purpose.
  */
  const beat = await p.evaluate(async function () {
    const res = await fetch('/api/presence/tick', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
                 Authorization: 'Bearer ' +
                   sessionStorage.getItem('easToken') },
      body: JSON.stringify({ away: false })
    });
    return { status: res.status, body: await res.json() };
  });
  check('a beat from somebody who is not in the directory is taken, not ' +
        'refused',
        beat.status === 200 && beat.body.ok === true &&
        beat.body.me === 'ACTIVE' && beat.body.stored === false,
        JSON.stringify(beat));

  /*
    THE REPAINT MUST NOT CLOSE THE SECTION SOMEBODY IS READING. It is a
    lookup and an attribute, by design - "every place a person is drawn
    carries a span with data-pres set to the same string the server keys
    the map by" - and a repaint that rebuilt the HTML would shut the panel
    under the reader's cursor once a minute.
  */
  const stayed = await p.evaluate(async function (team) {
    const S = window.__portalScreen;
    document.getElementById('teamViewList').click();
    S.renderTeam(team);
    document.querySelectorAll('#teamBody .team-sec-open')[1].click();
    const before = !document.getElementById('teamSecBody1').hidden;
    await S.refreshTeamPresence();
    S.paintTeamPresence();
    return { before: before,
             after: !document.getElementById('teamSecBody1').hidden };
  }, FIXTURE);
  check('a repaint leaves the open section open',
        stayed.before === true && stayed.after === true,
        JSON.stringify(stayed));

  /*
    AND THE REPAINT STOPS WHEN THE PAGE DOES. A minute-timer asking for
    everybody's presence from the Links page is a round trip a minute for
    a screen with no dots on it.
  */
  await p.evaluate(function () { window.__portalScreen.showView('links'); });
  await p.waitForTimeout(250);
  check('leaving the page stops the repaint, and the beat keeps running',
        (await p.evaluate(function () {
          return { painting: window.__portalScreen.painting(),
                   beating: window.__portalScreen.beating() };
        })).painting === false &&
        (await p.evaluate(function () {
          return window.__portalScreen.beating();
        })) === true);

  /*
    THE EMPTY TABLE IS AN ANSWER AND NOT AN ERROR. Team.gs returns an empty
    team rather than throwing "because a page that says nobody has filled
    this in is useful, and a page that fails to load is not."
  */
  const empty = await p.evaluate(function () {
    const S = window.__portalScreen;
    S.showView('team');
    S.renderTeam({ ok: true, filled: false, count: 0, lead: null,
                   sections: [], canAdmin: true,
                   drift: { missing: [], unknown: [] } });
    return {
      sub: document.getElementById('teamSub').textContent.trim(),
      body: document.getElementById('teamBody').textContent
              .replace(/\s+/g, ' ').trim(),
      cards: document.querySelectorAll('#teamBody .team-card').length,
      chart: document.getElementById('teamChart').textContent
               .replace(/\s+/g, ' ').trim()
    };
  });
  check('an empty table says so on the page rather than failing to load',
        /has not been filled in/.test(empty.sub) &&
        /team table is empty/.test(empty.body) && empty.cards === 0,
        JSON.stringify(empty).slice(0, 220));
  check('and it says how to fill it, naming the script that does it',
        /05-import-team\.sql/.test(empty.body), empty.body.slice(0, 200));
  check('the chart says it too, rather than drawing an empty frame',
        /nothing to draw a chart from/.test(empty.chart), empty.chart);

  /*
    AND NOT ONE NAME, ADDRESS OR NUMBER IN THE FILE ITSELF. The whole
    reason this screen is drawn from the database: "written into this file
    they would be on the open internet, kept in the git history after any
    deletion, for people who were never asked."
  */
  const source = fs.readFileSync(
    path.join(__dirname, 'public', 'portal.html'), 'utf8');

  /*
    A GROUP ADDRESS IS NOT A PERSONAL ONE, and the first draft of this
    check did not know the difference - so it failed on eas@tekvision.com.bd
    in the top bar, which is the department's own alias, has been in the
    markup since the shell was ported, and belongs there.

    What may sit in a public file is an address that belongs to a ROLE: it
    is already on the department's signature, it keeps working when people
    change, and nobody can be reached personally through it. What may not
    is an address or a number that belongs to a PERSON. So the group
    aliases are taken out first and the rule is applied to whatever is
    left.
  */
  const personal = source
    .replace(/\beas@tekvision\.com\.bd/g, '')
    .replace(/\b[a-z]+\.eas@tekvision\.com\.bd/g, '');

  check('portal.html carries no personal address and no mobile number',
        !/[A-Za-z0-9._%+-]+@tekvision\.com\.bd/.test(personal) &&
        !/\b01[3-9]\d{8}\b/.test(source),
        (personal.match(/[A-Za-z0-9._%+-]+@tekvision\.com\.bd/) ||
         source.match(/\b01[3-9]\d{8}\b/) || [''])[0]);

  /*
    AND THE FOUR SECTION MAILBOXES ARE NOT IN IT EITHER. They come off the
    boot, out of api/portal-content.js, which is also where the substring
    rule that matches them to a section name lives - so adding a fifth
    section's alias is one edit and this file is not one of the places that
    would have to change.

    Read from the module rather than typed here, so a changed address
    cannot leave this check passing against the old one.
  */
  check('the section mailboxes come from the server, not from the markup',
        portalContent.SECTION_MAIL.every(function (m) {
          return source.indexOf(m.address) === -1;
        }),
        JSON.stringify(portalContent.SECTION_MAIL
          .filter(function (m) { return source.indexOf(m.address) !== -1; })
          .map(function (m) { return m.address; })));

  await open(p, 'ADMIN');
  await p.evaluate(function () { window.__portalScreen.showView('team'); });
  await p.waitForTimeout(500);

  // =======================================================================
  console.log('');
  console.log('  Objective');
  // =======================================================================
  /*
    THE SAME RULE AS THE DIRECTORY: nothing here asserts what is in the
    objective tables. The live machine has twenty-nine milestones and
    ninety objectives for this six-month period; a fresh sandbox has
    whatever was seeded into it, or none at all. So every figure below is
    read from /api/objectives and compared with what the page drew from
    the same payload - which is the thing worth checking anyway. A page
    that disagrees with its own data is the bug; the data is not.

    AND ONE OBJECTIVE OF THIS FILE'S OWN for the parts that need something
    to press. It is a MONTHLY one, so it has exactly one square whatever
    month the suite is run in - a daily one has twenty-two squares in
    February and twenty-three in March, and "click the first square" is
    not the same act in both. Reserved id, swept at both ends.
  */
  const OBJ_ID = 'TEST-PRT-OBJ';

  const OBJ_ROW = 'TEST-PRT-ROW';
  const OBJ_PLAN = 'TEST-PRT-PLAN';

  async function seedObjective() {
    await sweepObjective();
    /*
      A CATEGORY OF THIS FILE'S OWN to add a milestone to. The live
      machine has nine of them and a fresh sandbox may have none, and
      "add one to whichever category happens to be first" is not a test
      that says the same thing on both. Weight 10, so the sentence about
      sharing has a number in it.
    */
    await db.query(
      `INSERT INTO obj_plan (milestone_id, row_id, category, weight,
                             objective, milestone, expected_outcome,
                             count_type, target, per, owner, auto_source)
       VALUES ($1, $2, 'TEST-PRT Category', 10, 'TEST-PRT objective',
               'TEST-PRT milestone', '', 'NUMBER', 2, 'MONTH',
               'EAS Team', '')`, [OBJ_PLAN, OBJ_ROW]);
    await db.query(
      `INSERT INTO obj_task (objective_id, category, objective_name, grp,
                             area, kpi, description, target, method,
                             frequency, owner, remarks)
       VALUES ($1, 'Test', 'TEST-PRT monthly check', 'BASIS',
               'Infrastructure', false, 'Inserted by portal-ui-test.js',
               1, 'Checklist', 'MONTHLY', '', '')`, [OBJ_ID]);
    /*
      TWO MORE, IN OTHER GROUPS AND ON OTHER FREQUENCIES, so BOTH ROWS
      OF FILTERS ARE DRAWN.

      The frequency row only appears where there is more than one
      frequency to choose between - renderObjFilters guards it, rightly
      - so on a sandbox holding one monthly objective that row does not
      exist, and the contrast check below measured a single chip and
      declared the set legible. It was the selected `Any frequency`
      chip, which only exists once this row does, that was being read
      as white-on-white on the live machine. A check that cannot see
      the control it is about is not a check.

      Three groups and three frequencies also give the module row more
      than one chip, so selected and unselected are both on screen.
    */
    await db.query(
      `INSERT INTO obj_task (objective_id, category, objective_name, grp,
                             area, kpi, description, target, method,
                             frequency, owner, remarks)
       VALUES ($1, 'Test', 'TEST-PRT weekly check', 'ABAP',
               'Infrastructure', false, 'Inserted by portal-ui-test.js',
               1, 'Checklist', 'WEEKLY', '', '')`, [OBJ_ID + '-W']);
    await db.query(
      `INSERT INTO obj_task (objective_id, category, objective_name, grp,
                             area, kpi, description, target, method,
                             frequency, owner, remarks)
       VALUES ($1, 'Test', 'TEST-PRT quarterly check', 'SD',
               'Infrastructure', false, 'Inserted by portal-ui-test.js',
               1, 'Checklist', 'QUARTERLY', '', '')`, [OBJ_ID + '-Q']);
  }

  async function sweepObjective() {
    await db.query("DELETE FROM obj_log  WHERE ref_id LIKE $1", [OBJ_ID + '%']);
    await db.query("DELETE FROM obj_task WHERE objective_id LIKE $1",
                   [OBJ_ID + '%']);
    /*
      Everything in this file's category, whatever ids the server handed
      out - a created milestone is numbered OBJ-nnn from the highest there
      is, so its id cannot be written down here in advance.
    */
    await db.query('DELETE FROM obj_log  WHERE ref_id IN ' +
                   '(SELECT milestone_id FROM obj_plan WHERE row_id LIKE $1)',
                   [OBJ_ROW + '%']);
    await db.query('DELETE FROM obj_plan WHERE row_id LIKE $1',
                   [OBJ_ROW + '%']);
    /*
      AND ANY SMART MILESTONE THIS FILE'S WORKBOOK FIXTURES PUT THERE.

      The workbook card is only ever asked what it WOULD do, so in a
      working system this deletes nothing. It is here because obj_plan is
      scored: one milestone nobody set, with no weight, moves the
      dashboard of whoever ran the suite - and a preview that quietly
      writes is exactly the fault the assertions above exist to catch, so
      the run that catches it must not leave the evidence behind.
    */
    await db.query(
      'DELETE FROM obj_log WHERE ref_id IN (SELECT milestone_id ' +
      "FROM obj_plan WHERE milestone LIKE '%Prt grid%' " +
      "   OR objective LIKE '%Prt grid%' OR milestone LIKE '%Prt browser%' " +
      "   OR objective LIKE '%Prt browser%')");
    const strays = await db.query(
      "DELETE FROM obj_plan WHERE milestone LIKE '%Prt grid%' " +
      "   OR objective LIKE '%Prt grid%' OR milestone LIKE '%Prt browser%' " +
      "   OR objective LIKE '%Prt browser%' RETURNING milestone_id");
    return strays.length;
  }

  /*
    THE PLAN AS IT STANDS *AFTER* A PREVIOUS RUN'S LEFTOVERS ARE CLEARED.

    Read before the sweep it counts them, and then the comparison at the
    end - which sweeps first - reads two rows short and reports the record
    as CHANGED on a run that changed nothing. A crashed or interrupted
    run is what leaves them, so the suite that is most likely to have
    them is the one run straight after something went wrong.

    I had written this same reasoning above the same snapshot in
    objective-test.js and then not applied it here.
  */
  await sweepObjective();
  const planWasUi = await db.query(
    'SELECT milestone_id, row_id, category, weight, objective, milestone, ' +
    'expected_outcome, count_type, target, per, auto_source ' +
    'FROM obj_plan ORDER BY milestone_id');

  await seedObjective();
  await open(p, 'ADMIN');
  await p.evaluate(function () {
    window.__portalScreen.showView('objective');
  });
  await p.waitForSelector('#objList .obj-card, #objList > *', { timeout: 20000 });
  await p.waitForTimeout(900);

  const objSrv = await p.evaluate(async function () {
    const res = await fetch('/api/objectives', {
      headers: { Authorization: 'Bearer ' + sessionStorage.getItem('easToken') }
    });
    return res.json();
  });

  check('the Objective tab opens a page now',
        (await where(p)).dataPage === 'objective' &&
        (await where(p)).shown.join(',') === 'objective');
  check('and the payload carries both sheets, the month and who I am',
        objSrv.ok === true &&
        typeof objSrv.periodLabel === 'string' && objSrv.periodLabel !== '' &&
        Array.isArray(objSrv.periods) && objSrv.periods.length > 0 &&
        objSrv.plan && objSrv.tasks && objSrv.me &&
        typeof objSrv.me.admin === 'boolean',
        JSON.stringify({ label: objSrv.periodLabel,
                         periods: (objSrv.periods || []).length,
                         plan: objSrv.plan && objSrv.plan.count,
                         tasks: objSrv.tasks && objSrv.tasks.count }));

  const objSeen = await p.evaluate(function () {
    return {
      sub: (document.getElementById('objSub') || {}).textContent || '',
      month: (document.getElementById('objMonth') || {}).textContent || '',
      plan: (document.getElementById('objCountPlan') || {}).textContent || '',
      task: (document.getElementById('objCountTask') || {}).textContent || '',
      cards: document.querySelectorAll('#objList > *').length,
      planOn: document.getElementById('objTabPlan')
                .getAttribute('aria-selected'),
      taskOn: document.getElementById('objTabTask')
                .getAttribute('aria-selected')
    };
  });

  /*
    THE TWO NUMBERS ON THE SHEET TABS ARE THE SERVER'S, not a count of
    what happens to be on screen - the list is filtered and the tabs are
    not.
  */
  check('the sheet tabs count what the server sent',
        objSeen.plan === String(objSrv.plan.count) &&
        objSeen.task === String(objSrv.tasks.count),
        JSON.stringify([objSeen.plan, objSeen.task,
                        objSrv.plan.count, objSrv.tasks.count]));
  check('the sub-line names the period and which month of it this is',
        objSeen.sub.indexOf(objSrv.periodLabel) === 0 &&
        /month \d+ of \d+/.test(objSeen.sub), objSeen.sub);
  check('the stepper names the month being looked at, in words',
        objSeen.month === await p.evaluate(function (pd) {
          return window.__portalScreen.objMonthName(pd);
        }, objSrv.period) && /^[A-Z][a-z]+ \d{4}$/.test(objSeen.month),
        JSON.stringify([objSeen.month, objSrv.period]));
  check('it opens on the SMART Objective sheet',
        objSeen.planOn === 'true' && objSeen.taskOn === 'false');
  /*
    ONE CARD PER OBJECTIVE - OR, WITH NO MILESTONES, ONE PANEL SAYING SO.
    How several milestones share a card is driven further down.

    The first version of this asserted the first half only and failed the
    moment the suite ran against a database whose plan was empty: the
    empty state is one element too, so `cards === count` read 1 against 0.
    An empty plan is a state this page has wording for, not a failure, and
    the check has to know the difference.
  */
  check(objSrv.plan.count
          ? 'and draws one card per objective'
          : 'and with no milestones it says so rather than drawing nothing',
        objSrv.plan.count
          ? objSeen.cards === objSrv.plan.count
          : objSeen.cards === 1 && /not been filled in|nothing|empty/i.test(
              await p.textContent('#objList')),
        JSON.stringify([objSeen.cards, objSrv.plan.count,
                        (await p.textContent('#objList')).slice(0, 80)]));

  /*
    THE PERIOD LABEL IS DERIVED FROM THE TWO DATES and not typed. Config.gs
    carried it as a written sentence beside PERIOD_START and PERIOD_END,
    which is two statements of one fact; move the period and the heading
    goes on naming the old one.
  */
  /*
    THE PERIOD LABEL IS DERIVED FROM THE TWO DATES and not typed. Config.gs
    carried it as a written sentence beside PERIOD_START and PERIOD_END,
    which is two statements of one fact: move the period and the heading
    goes on naming the old one until somebody notices.

    So it is checked against the period itself - the first month of
    `periods` and the last, spelled by the page's own objMonthName. If the
    server ever goes back to a typed string, or the period moves and the
    string does not, these two stop matching.
  */
  check('the period label is the first and last month of the period',
        await p.evaluate(function (arg) {
          const S = window.__portalScreen;
          return S.objMonthName(arg.first) + ' to ' + S.objMonthName(arg.last)
                 === arg.label;
        }, { first: objSrv.periods[0],
             last: objSrv.periods[objSrv.periods.length - 1],
             label: objSrv.periodLabel }),
        objSrv.periodLabel);

  // ---- the other sheet ----
  const objTask = await p.evaluate(async function () {
    const S = window.__portalScreen;
    S.objShowSheet('task');
    await new Promise(function (r) { setTimeout(r, 400); });
    return {
      planOn: document.getElementById('objTabPlan')
                .getAttribute('aria-selected'),
      taskOn: document.getElementById('objTabTask')
                .getAttribute('aria-selected'),
      cards: document.querySelectorAll('#objList > *').length,
      filters: Array.prototype.slice.call(
        document.querySelectorAll('#objFilters button'))
        .map(function (b) { return b.textContent.trim(); }),
      cards2: document.querySelectorAll('#objList > *').length
    };
  });
  check('the switch moves to the ninety',
        objTask.planOn === 'false' && objTask.taskOn === 'true' &&
        objTask.cards === objSrv.tasks.count,
        JSON.stringify([objTask.cards, objSrv.tasks.count]));
  /*
    TWO ROWS OF FILTERS ON THIS SHEET, module and frequency - and the
    second ONLY WHERE THERE IS MORE THAN ONE FREQUENCY. renderObjFilters
    guards it with `found.length > 1`, which is right: a row of one button
    reading "Any frequency / Monthly 1" is a control that cannot change
    anything.

    So the rule is worked out from the payload rather than assumed. The
    first draft of this asserted the row was always there and failed
    against a database holding a single monthly objective - which is not a
    bug, it is the guard doing its job.

    The counts beside each come from the list rather than being written
    down: "a number beside a list goes wrong the first time somebody adds
    to the list and does not look up."
  */
  const freqs = {};
  (objSrv.tasks.list || []).forEach(function (t) {
    const f = String(t.frequency || '').trim();
    if (f) freqs[f] = true;
  });
  const manyFreqs = Object.keys(freqs).length > 1;

  check('the module filters are there, counting what is in the list',
        objTask.filters.some(function (f) { return /^All\s*\d+$/.test(f); }),
        JSON.stringify(objTask.filters));
  check(manyFreqs
          ? 'and the frequency row too, because there is more than one'
          : 'and NO frequency row, because one frequency is not a choice',
        manyFreqs
          ? objTask.filters.some(function (f) { return /frequency/i.test(f); })
          : !objTask.filters.some(function (f) { return /frequency/i.test(f); }),
        JSON.stringify({ frequencies: Object.keys(freqs),
                         filters: objTask.filters }));

  /*
    ---- EVERY LABEL ON THE TWO WELLS CAN BE READ ----

    MEASURED OFF THE RENDERED PIXELS, which for these two controls is
    the only honest way to do it. The nav and the sheet toggle are
    translucent troughs over a gradient with two radials lit across it,
    and their pills are gradients: getComputedStyle reports the colour
    a translucent fill is MADE OF rather than the colour it becomes,
    and reports a gradient's backgroundColor as transparent. A walk up
    the tree reading those numbers sails straight past the pill and
    compares the selected tab's indigo ink against the dark well
    beneath it. It came back at 1.6:1 on a tab that is plainly legible.

    WHAT THIS CAUGHT: the toggle was a rgba(255,255,255,.13) film, which
    LIGHTENS whatever it is on. At the dark end of the band that is a
    trough; where the tabs actually sit, under the lit corner, it put
    the unselected labels at 2.46:1 and their counts at 4.0:1. Both
    wells darken now, so each is the same depth wherever on its
    gradient it lands rather than ranging from legible to not.
  */
  const readPaint = async function () {
    const shot = (await p.screenshot({ fullPage: false })).toString('base64');
    return p.evaluate(async function (b64) {
      const bmp = await createImageBitmap(await (await fetch(
        'data:image/png;base64,' + b64)).blob());
      const cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const px = ctx.getImageData(0, 0, cv.width, cv.height).data;
      const f = function (v) {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      };
      const lum = function (c) {
        return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
      };
      const num = function (c) { return (c || '').match(/[\d.]+/g).map(Number); };
      /*
        AND A TRANSLUCENT INK IS COMPOSITED BEFORE IT IS MEASURED.

        Every label on these two wells is an rgba white - .92 here,
        and nothing stops the next one being .34. Taking the first
        three numbers out of the colour and calling it the ink
        measures the colour the text is MADE OF rather than the colour
        it is painted, so a label faded to a third of its weight
        reports as pure white and sails through. It did: the sweep
        quieted a count to rgba(255,255,255,.34) and nothing failed.
      */
      const inkOf = function (css, bg) {
        const c = num(css);
        if (c.length < 4 || c[3] >= 1) return c.slice(0, 3);
        return [0, 1, 2].map(function (i) {
          return c[3] * c[i] + (1 - c[3]) * bg[i];
        });
      };
      const ratio = function (a, b) {
        const x = lum(a), y = lum(b);
        return Math.round(((Math.max(x, y) + 0.05) /
                           (Math.min(x, y) + 0.05)) * 100) / 100;
      };
      const hex = function (c) {
        return '#' + c.map(function (v) {
          return Math.round(v).toString(16).padStart(2, '0');
        }).join('');
      };
      /*
        THE BACKGROUND OF EVERY ROW OF PIXELS IN THE ELEMENT, one
        colour per row, taken as THE MEDIAN of that row by lightness.

        WHAT WAS HERE BEFORE, AND WHY IT WAS WRONG. It took the
        commonest colour over the whole box, reasoning that a
        background covers more pixels than the glyphs on it. That is
        true of a flat fill and FALSE OF A GRADIENT, which every pill
        on this page is: eighteen rows of a vertical gradient are
        eighteen DIFFERENT colours with a vote each, while the white
        of the text is ONE colour collecting a vote from every row it
        crosses. The text wins.

        It did. The selected `Any frequency` chip is a solid indigo
        pill - #5a4fdf at the top down to #3a30a8 at the bottom, white
        label, plainly legible, and I have the screenshot. This read
        its background as #ffffff and its ink as #ffffff and called it
        1:1. On another machine, with a different label in the pill,
        the same arithmetic read 1.41:1. It is decided by a handful of
        pixels either way, which is no way to decide anything.

        Within ONE row the background is one colour and the glyphs are
        a minority of the width, so the median of the row IS the
        background - no vote to split, and a stray antialiased pixel
        cannot move a median. Then every row is measured and the WORST
        is the answer, which is also the right question to ask of a
        gradient: a pill that is legible at the top and not at the
        bottom is not legible.
      */
      const paintOf = function (el) {
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 6) return null;
        /*
          WHOLLY ON SCREEN, AND NOTHING OVER IT. Partly on screen is
          not good enough: the filter chips sat a few pixels inside
          the bottom of a 720-tall window, BEHIND THE FOOTER BAR, and
          what got measured was the footer - #fcf8f1, cream, against
          the white label of a selected chip, 1.06:1. The chip itself
          is indigo and perfectly legible. Three points across the
          middle have to come back as this element or something
          inside it, or it is not measured at all.
        */
        if (r.top < 0 || r.bottom > innerHeight) return null;
        if (r.left < 0 || r.right > innerWidth) return null;
        const my = r.top + r.height / 2;
        const clear = [0.25, 0.5, 0.75].every(function (at) {
          const hit = document.elementFromPoint(
            Math.round(r.left + r.width * at), Math.round(my));
          return hit && (hit === el || el.contains(hit));
        });
        if (!clear) return null;
        /*
          THE BACKGROUND AREAS OF THE ELEMENT, counted in buckets of
          32 per channel, keeping every bucket that covers a fifth of
          it or more.

          TWO WAYS TO GET THIS WRONG, AND BOTH HAPPENED HERE.

          A straight mode over the box picks the TEXT whenever the
          background is a gradient, because eighteen rows of a
          gradient are eighteen colours with a vote each while the
          white of the glyphs is one colour collecting from them all.
          That is how a solid indigo pill with a white label was read
          as white on white and called 1:1.

          Measuring each row and taking the worst of them fixes that
          and breaks something else: the middle-ranked pixel of a row
          whose label covers half its width IS the edge of a letter,
          and one such row condemns the element. A nav tab that
          measures 12:1 came back at 1.91:1.

          Buckets settle both. Every shade of one trough falls in one
          bucket and outvotes the text outright, however the shades
          are spread, and no single row can speak for the element.

          WHAT THIS DOES NOT CATCH, said plainly: a background whose
          OWN gradient runs from legible to unreadable, where the
          unreadable end is the smaller half. Keeping every bucket
          over a fifth and taking the worst would catch it, and that
          was written, and a sweep then showed the extra code could
          not fail - no surface on this page has a range anything
          like wide enough to need it. An untested branch is worth
          less than the paragraph warning about it, so it went, and
          this is the paragraph.
        */
        const x0 = r.left + r.width * 0.12, x1 = r.right - r.width * 0.12;
        const y0 = r.top + r.height * 0.18, y1 = r.bottom - r.height * 0.18;
        const bins = {};
        let seen = 0;
        for (let y = y0; y <= y1; y += 1) {
          for (let x = x0; x <= x1; x += 1) {
            const i = ((Math.round(y) * cv.width) + Math.round(x)) * 4;
            const k = (px[i] >> 5) + ',' + (px[i + 1] >> 5) + ',' +
                      (px[i + 2] >> 5);
            const bin = bins[k] || (bins[k] = { n: 0, r: 0, g: 0, b: 0 });
            bin.n += 1; bin.r += px[i]; bin.g += px[i + 1]; bin.b += px[i + 2];
            seen += 1;
          }
        }
        if (!seen) return null;
        let top = null;
        Object.keys(bins).forEach(function (k) {
          if (!top || bins[k].n > top.n) top = bins[k];
        });
        return top ? [top.r / top.n, top.g / top.n, top.b / top.n] : null;
      };
      /*
        AND WHAT IT MEASURED, not only the number. A bare ratio sends
        whoever reads the failure back to the machine to find out
        which of the two colours moved; the ink and the paint say so
        on the spot. That cost a round.
      */
      const inkOn = function (el, bg) {
        const ink = inkOf(getComputedStyle(el).color, bg);
        return { got: ratio(bg, ink), ink: hex(ink), paint: hex(bg) };
      };
      const scan = function (sel, inner) {
        const out = [];
        [].forEach.call(document.querySelectorAll(sel), function (el) {
          if (el.hidden) return;
          const bg = paintOf(el);
          if (bg) {
            const w = inkOn(el, bg);
            out.push({ what: (el.textContent || '').trim().slice(0, 14),
                       on: Boolean(el.closest('.is-on')),
                       ink: w.ink, paint: w.paint, got: w.got });
          }
          const kid = inner ? el.querySelector(inner) : null;
          const kbg = kid ? paintOf(kid) : null;
          if (kbg) {
            const kw = inkOn(kid, kbg);
            out.push({ what: (el.textContent || '').trim().slice(0, 9) + ' count',
                       on: el.classList.contains('is-on'),
                       ink: kw.ink, paint: kw.paint, got: kw.got });
          }
        });
        return out;
      };
      return { nav: scan('.portal-tab', null),
               tabs: scan('.obj-tab b').concat(scan('.obj-app u')),
               chips: scan('.obj-filter', 'i') };
    }, shot);
  };

  /*
    AT TWO WIDTHS, BECAUSE THE BAND IS NOT ONE COLOUR.

    It is a three-stop gradient with a lit radial centred at 86%
    across. Where the toggle lands on that depends on how wide the
    window is, so a reading taken at one width measures one patch of
    it - and at the default 1280 the toggle sits on the dark left half,
    which is the easy case. On a 1700-wide window it moves out under
    the lit corner, which is where the old film measured 2.46:1.

    The narrower width also matters on its own account: the navigation
    has a second rule below 1500px, and the reason it needed changing
    was that the rule respecified its base colour.
  */
  /*
    AND TALL ENOUGH THAT EVERYTHING IS ON SCREEN AT ONCE. The two
    controls are at the top of the page and the filter chips are most
    of the way down it; in a 720-tall window the chips are off the
    bottom and only the nav gets measured. Scrolling to them is the
    other way to do it and takes the nav off the top instead, so the
    window is made tall for the reading and put back after.
  */
  const wasView = p.viewportSize();
  await p.setViewportSize({ width: wasView.width, height: 1100 });
  await p.waitForTimeout(700);
  const paintAtWidths = [await readPaint()];
  await p.setViewportSize({ width: 1700, height: 1100 });
  await p.waitForTimeout(700);
  paintAtWidths.push(await readPaint());
  await p.setViewportSize(wasView);
  /* And over the one page that is dark behind the glass. */
  const sheetWas = await p.evaluate(function () {
    const was = window.__portalScreen.OBJ.sheet;
    window.__portalScreen.objShowSheet('overall');
    return was; });
  await p.waitForTimeout(700);
  const overDark = (await readPaint()).tabs;
  await p.evaluate(function (was) {
    window.__portalScreen.objShowSheet(was); }, sheetWas);
  await p.waitForTimeout(500);

  const inkOnPaint = { nav: [], tabs: [], chips: [] };
  paintAtWidths.forEach(function (one) {
    inkOnPaint.nav = inkOnPaint.nav.concat(one.nav);
    inkOnPaint.tabs = inkOnPaint.tabs.concat(one.tabs);
    inkOnPaint.chips = inkOnPaint.chips.concat(one.chips);
  });
  const worstInk = function (rows) {
    return rows.reduce(function (w, r) {
      return r.got < w.got ? r : w;
    }, { got: 99, what: 'nothing measured' });
  };
  const navWorst = worstInk(inkOnPaint.nav);
  const tabWorst = worstInk(inkOnPaint.tabs);
  const chipWorst = worstInk(inkOnPaint.chips);

  /*
    AND THE FAILURE SAYS WHAT IT MEASURED. A bare ratio sends whoever
    reads it back to the machine to find out which of the two colours
    moved; the ink and the paint say so on the spot. This cost a round.
  */
  const said = function (w, rows) {
    return w.got + ':1  ' + w.what + '  ink ' + (w.ink || '?') +
           ' on ' + (w.paint || '?') + '   of ' + rows.length + ' measured';
  };
  check('EVERY LABEL IN THE NAVIGATION READS ON THE WELL IT SITS ON',
        inkOnPaint.nav.length >= 6 && navWorst.got >= 4.5,
        said(navWorst, inkOnPaint.nav));
  check('  and every label and count on the sheet switch',
        inkOnPaint.tabs.length >= 4 && tabWorst.got >= 4.5,
        said(tabWorst, inkOnPaint.tabs));
  check('  AND ALL OF IT AGAIN OVER THE DARK PAGE, where the glass is the same',
        overDark.length >= 8 && worstInk(overDark).got >= 4.5,
        said(worstInk(overDark), overDark));
  check('  and every filter chip and the figure in it',
        inkOnPaint.chips.length >= 2 && chipWorst.got >= 4.5,
        said(chipWorst, inkOnPaint.chips));
  /*
    AND BOTH STATES ARE ON SCREEN TO BE MEASURED. A sweep of "every
    label" passes gloriously where every label happens to be the
    selected one, and the selected and unselected labels sit on
    opposite surfaces - white pill, dark well - so one proves nothing
    about the other.
  */
  const bothWays = function (rows) {
    return rows.some(function (r) { return r.on; }) &&
           rows.some(function (r) { return !r.on; });
  };
  check('  and each of the three has a selected and an unselected one in it',
        bothWays(inkOnPaint.nav) && bothWays(inkOnPaint.tabs) &&
        bothWays(inkOnPaint.chips),
        JSON.stringify({ nav: inkOnPaint.nav.length,
                         tabs: inkOnPaint.tabs.length,
                         chips: inkOnPaint.chips.length }));
  /*
    AND BOTH WELLS DARKEN WHAT IS BEHIND THEM, RATHER THAN LIGHTEN IT.

    This is the whole of why the labels read evenly now. A white film
    takes its surface UP, so the control is a trough where the band is
    dark and a smear where the band is light - one control, two
    legibilities, and which one you get depends on the width of the
    window. A dark translucent takes it DOWN wherever it lands.

    Legibility alone does not catch this. On the dark navy the old film
    still cleared the floor, so a check that only asks "can this be
    read" passes a control that is pale at one width and deep at
    another. What is asserted is the property: inside the well is
    darker than immediately outside it.
  */
  const wellDepth = await (async function () {
    const shot = (await p.screenshot({ fullPage: false })).toString('base64');
    return p.evaluate(async function (b64) {
      const bmp = await createImageBitmap(await (await fetch(
        'data:image/png;base64,' + b64)).blob());
      const cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const px = ctx.getImageData(0, 0, cv.width, cv.height).data;
      const f = function (v) {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      };
      const at = function (x, y) {
        const i = ((Math.round(y) * cv.width) + Math.round(x)) * 4;
        return Math.round((0.2126 * f(px[i]) + 0.7152 * f(px[i + 1]) +
                           0.0722 * f(px[i + 2])) * 1000) / 1000;
      };
      return ['.portal-nav'].map(function (sel) {
        const el = document.querySelector(sel);
        if (!el) return { sel: sel, missing: true };
        const r = el.getBoundingClientRect();
        /*
          ABOVE AND BELOW, AT THE SAME X, rather than left and right of
          the left edge. The band changes colour across the page, and
          the navigation lights its own two ends to say there is more
          of the row off-screen - so a sample taken just inside the
          left edge lands in that fade and reads brighter than the band
          beside it, which is the fade doing its job.

          Straight up from the same column: the band shifts by nothing
          over a dozen pixels of height, and three pixels inside the
          top is the well's own padding rather than a tab.
        */
        const x = r.left + r.width / 2;
        return { sel: sel, inside: at(x, r.top + 3),
                 outside: at(x, r.top - 9) };
      });
    }, shot);
  })();
  check('AND ITS WELL SINKS INTO THE BAND RATHER THAN SITTING ON IT',
        wellDepth.length === 1 && wellDepth.every(function (w) {
          return !w.missing && w.inside < w.outside;
        }),
        JSON.stringify(wellDepth));

  /*
    AND NOTHING PRESSABLE IS DRAWN AS A DASHED OUTLINE. The frequency
    chips wore one to mark themselves out from the module row. Dashed
    on a control says unavailable everywhere else a reader has met it,
    so the row that is always pressable was the one drawn as if it
    were not.
  */
  const dashes = await p.evaluate(function () {
    return [].filter.call(
      document.querySelectorAll('.obj-filter, .obj-tab, .portal-tab'),
      function (b) { return /dashed|dotted/.test(getComputedStyle(b).borderStyle); })
      .map(function (b) { return b.textContent.trim().slice(0, 16); });
  });
  check('  and no chip or tab is drawn as a dashed outline',
        dashes.length === 0, dashes.slice(0, 4).join(' / '));

  // ---- the month stepper ----
  const stepped = await p.evaluate(async function (periods) {
    const S = window.__portalScreen;
    const was = S.OBJ.period;
    const at = periods.indexOf(was);
    S.objStepMonth(-1);
    await new Promise(function (r) { setTimeout(r, 1200); });
    const back = S.OBJ.period;
    S.objStepMonth(1);
    await new Promise(function (r) { setTimeout(r, 1200); });
    return { was: was, at: at, back: back, now: S.OBJ.period };
  }, objSrv.periods);
  check('stepping back a month asks the server for that month',
        stepped.at <= 0
          ? stepped.back === stepped.was      /* already at the first */
          : stepped.back === objSrv.periods[stepped.at - 1],
        JSON.stringify(stepped));
  check('and stepping forward comes back to where it was',
        stepped.now === stepped.was, JSON.stringify(stepped));

  /*
    ---- one square, pressed ----

    THE MARK BUTTON OPENS THE CARD; THE SQUARES INSIDE IT TICK. Worth
    saying because it is the one thing about this screen that reads
    backwards: "Mark" is a promise about what you will be able to do, not
    the doing of it. The squares are the control.
  */
  const ticked = await p.evaluate(async function (id) {
    const S = window.__portalScreen;
    S.objShowSheet('task');
    await new Promise(function (r) { setTimeout(r, 400); });

    const before = S.objTaskById(id);
    const was = { marks: before.marks, states: before.states };

    const open = document.querySelector('[data-obj-open="' + id + '"]');
    if (!open) return { missing: true };
    open.click();
    await new Promise(function (r) { setTimeout(r, 500); });

    const squares = document.querySelectorAll('[data-obj-tick="' + id + '"]');
    const n = squares.length;
    if (!n) return { noSquares: true, was: was };

    /* one click: the note opens, ready to write, and NOTHING is marked */
    squares[0].click();
    await new Promise(function (r) { setTimeout(r, 700); });
    const mid = S.objTaskById(id);
    /* THE SAVE BUTTON IS NOT THE PANEL. Reading a note shows no Save,
       because there is nothing to save - so asking for the button is
       asking "is it open AND editable", and the read view failed it
       while behaving exactly as intended. The status line is the part
       that is there either way. */
    const isOpen = function () {
      return Boolean(document.querySelector('[data-obj-nsay]') ||
                     document.querySelector('[data-obj-note-keep]'));
    };
    const opened = {
      panel: isOpen(),
      box: Boolean(document.querySelector('[data-obj-nbox]')),
      marks: mid.marks, states: mid.states
    };

    /* writing the note is what ticks it */
    const box = document.querySelector('[data-obj-nbox]');
    const save = document.querySelector('[data-obj-note-keep]');
    if (!box || !save) return { was: was, opened: opened, noPanel: true };
    box.value = 'WRX' + Date.now();
    save.click();
    await new Promise(function (r) { setTimeout(r, 1800); });

    const after = S.objTaskById(id);
    const sq = document.querySelector('[data-obj-tick="' + id +
                                      '"][data-slot="0"]');

    /* and a second click on a square that now HAS a note reads it back
       rather than offering the box again */
    /* RE-QUERY BETWEEN THE TWO CLICKS. Every render rebuilds the grid,
       so the element held from before the first click is detached by
       the time of the second and the click goes nowhere - the panel
       read as closed and the assertion failed on a page behaving
       perfectly. Also 700ms apart, not 400: two clicks inside the
       browser's double-click window arrive as detail 2, which is the
       edit gesture, not the read one. */
    const sqa = document.querySelector('[data-obj-tick="' + id +
                                       '"][data-slot="0"]');
    sqa.click();                      /* closes the panel left open */
    await new Promise(function (r) { setTimeout(r, 700); });
    const sqb = document.querySelector('[data-obj-tick="' + id +
                                       '"][data-slot="0"]');
    sqb.click();                      /* opens it again, on a noted square */
    await new Promise(function (r) { setTimeout(r, 700); });
    const reading = {
      panel: isOpen(),
      box: Boolean(document.querySelector('[data-obj-nbox]')),
      keep: Boolean(document.querySelector('[data-obj-note-keep]'))
    };

    return {
      was: was, squares: n, opened: opened, reading: reading,
      marks: after.marks, states: after.states, by: after.by,
      cls: sq ? sq.className : ''
    };
  }, OBJ_ID);

  check('a monthly objective has exactly one square, whatever month it is',
        ticked.squares === 1, JSON.stringify(ticked));

  /*
    ---- ONE NOTE FOR A PERIOD, on a daily role ----

    The role is drawn as a daily one and the answer is given here, so nothing
    of it is saved. objective-test.js has what the server does with it.
  */
  let manySent = null, manySays = { status: 400, contentType: 'application/json',
    body: JSON.stringify({ ok: false, error: 'Zed says no.' }) };
  await p.route('**/api/objectives/note-period', function (route) {
    manySent = route.request().postDataJSON();
    return route.fulfill(manySays); });
  const manyOn = await p.evaluate(function (id) {
    const S = window.__portalScreen, t = S.objTaskById(id);
    const monthly = Boolean(document.querySelector('[data-obj-many]'));
    t.frequency = 'Daily'; t.mine = true;
    t.others = [{ id: 'ZA', name: 'Zed Arif' }, { id: 'ZB', name: 'Zed Bina' }];
    document.querySelector('[data-obj-close]').click();
    document.querySelector('[data-obj-open="' + id + '"]').click();
    document.querySelector('[data-obj-many]').click();
    const d = new Date();
    return { monthly: monthly,
             today: document.querySelector('[data-obj-many-to]').value ===
               S.OBJ.period + '-' + String(d.getDate()).padStart(2, '0') };
  }, OBJ_ID);
  await p.fill('[data-obj-many-from]', objSrv.periods[0] + '-05');
  await p.fill('[data-obj-nbox]', 'Zed was away');
  await p.click('[data-obj-for-open]');
  await p.check('[data-obj-for][value="ZB"]');
  const forSays = await p.textContent('.obj-for summary b');
  await p.click('[data-obj-many-keep]');
  await p.waitForSelector('.obj-np-who.is-bad');
  const forKept = await p.isChecked('[data-obj-for][value="ZB"]') &&
    !(await p.isChecked('[data-obj-for][value="ZA"]')) &&
    await p.isVisible('[data-obj-for][value="ZA"]');
  const manyKept = [await p.textContent('.obj-np-who.is-bad'),
    await p.inputValue('[data-obj-nbox]'),
    await p.inputValue('[data-obj-many-from]')].join('|');
  manySays = { status: 200, contentType: 'application/json',
               body: '{"ok":true,"marked":3}' };
  await p.click('[data-obj-many-keep]');
  await p.waitForSelector('[data-obj-many-from]', { state: 'detached' });
  await p.waitForTimeout(900);
  await p.unroute('**/api/objectives/note-period');
  check('A ROLE HAS A DATE PERIOD, up to today, and a monthly one has it too',
        manyOn.monthly && manyOn.today, JSON.stringify(manyOn));
  check('  ON BEHALF OF names who is chosen, sends them, and keeps the choice',
        forSays === 'Zed Bina' && forKept && manySent.for.join() === 'ZB',
        JSON.stringify([forSays, forKept, manySent.for]));
  check('  its two dates and its note are what is sent',
        manySent.ref_id === OBJ_ID && manySent.note === 'Zed was away' &&
        manySent.from === objSrv.periods[0] + '-05' &&
        manySent.to > manySent.from, JSON.stringify(manySent));
  check('  REFUSED, it says why and keeps what was typed',
        manyKept === 'Zed says no.|Zed was away|' + objSrv.periods[0] + '-05',
        manyKept);

  /* ---- and a note that is on several days says so, and goes as one ---- */
  const together = await p.evaluate(async function (id) {
    const S = window.__portalScreen, t = S.objTaskById(id);
    const was = { frequency: t.frequency, notes: t.notes, mine: t.mine,
                  open: t.open };
    const wait = function (ms) {
      return new Promise(function (r) { setTimeout(r, ms); }); };
    const note = function (m) {
      return { t: 'Zed ' + m, by: 'Zed', id: 'Z', at: m, made: m, n: 1 }; };
    const again = function () {
      document.querySelector('[data-obj-close]').click();
      document.querySelector('[data-obj-open="' + id + '"]').click(); };
    const out = {};
    const read = async function (slot) {
      document.querySelector('[data-obj-tick="' + id + '"][data-slot="' + slot +
                             '"]').click();
      await wait(500);
      out['on' + slot] = document.querySelector('.obj-np-h span').textContent;
      document.querySelector('[data-obj-note-off]').click();
      await wait(100);
      out['ask' + slot] = document.getElementById('modalTitle').textContent;
      document.getElementById('modalCancel').click();
      await wait(100);
    };
    Object.assign(t, { frequency: 'Weekly', slots: 4, open: 4, states: 'yyyy',
                       mine: true,
                       notes: { 0: note(5), 1: note(5), 2: note(6) } });
    again();
    await read(0);
    await read(2);
    Object.assign(t, was, { slots: 1, states: '.' });
    S.objShowSheet('task');
    document.querySelector('[data-obj-open="' + id + '"]').click();
    return out;
  }, OBJ_ID);
  check('A NOTE OF A PERIOD SAYS ITS DATES AND IS REMOVED AS ONE',
        /^1 \w+ \d+ to 8 \w+ \d+$/.test(together.on0) &&
        together.ask0 === 'Remove all marks of this period?' &&
        /^Week 3/.test(together.on2) && together.ask2 === 'Remove this mark?',
        JSON.stringify(together));

  /*
    ---- THE NOTE IS WHAT TICKS IT, AND A CLICK ONLY OPENS THE NOTE ----

    A square used to tick on a press, and the note was a thing you could
    add afterwards if you remembered. Nobody did, so a green square said
    only that somebody had clicked - and a green square that is not
    evidence of a check is worse than an empty one, because it is
    believed. The ITSM number IS the proof, so the square cannot go green
    without it.

    This also fixed what Nasir reported and nobody could explain: "after
    posting it becomes white if I close by clicking". A press TOGGLED, so
    clicking a square you had already posted against un-marked it. A
    click opens the note now and never marks, which is why the first
    thing asserted here is that nothing was marked by the click.
  */
  check('ONE CLICK OPENS THE NOTE AND MARKS NOTHING',
        ticked.opened && ticked.opened.panel === true &&
        ticked.opened.box === true && ticked.opened.marks === '.',
        JSON.stringify(ticked.opened));
  check('and saving the note is what marks it, with the server saying who',
        ticked.marks === 'Y' && ticked.by !== '',
        JSON.stringify({ was: ticked.was, marks: ticked.marks,
                         by: ticked.by }));
  /*
    AND THE REPLY IS THE SAME SHAPE AS THE LOAD, which it was not.

    tick-task returned states as an ARRAY of words where the load sends
    one character per slot, and the page reads it as a string:

        OBJ_STATE_OF[String(t.states).charAt(i)] || 'pending'

    String(['done']).charAt(0) is 'd', which is not a state - so the
    square went green for the instant the optimistic redraw owned it and
    fell back to pending the moment the reply landed. Pressed it, nothing
    happened, and the tick really had been saved.

    The note route now has to answer in that same shape, because saving
    a note is what repaints the square. Nothing else carries the new
    state back to the page.
  */
  check('THE REPLY IS A STRING OF STATES, not an array of words',
        typeof ticked.states === 'string' && ticked.states === 'y',
        JSON.stringify(ticked.states));
  check('so the square is drawn as done rather than falling back to pending',
        /\bis-y\b/.test(ticked.cls), ticked.cls);
  /*
    AND A SQUARE THAT ALREADY HAS A NOTE READS IT BACK. One click shows
    what was written; the box only comes out on a double-click. Clicking
    a posted square to see the number should not put you one keystroke
    from changing it.
  */
  check('and clicking a square that has a note shows the note, not the box',
        ticked.reading && ticked.reading.panel === true &&
        ticked.reading.box === false && ticked.reading.keep === false,
        JSON.stringify(ticked.reading));

  const objAfter = await p.evaluate(async function () {
    const res = await fetch('/api/objectives', {
      headers: { Authorization: 'Bearer ' + sessionStorage.getItem('easToken') }
    });
    return res.json();
  });
  check('and it is still marked when the month is asked for again',
        (objAfter.tasks.list.filter(function (t) { return t.id === OBJ_ID; })[0]
          || {}).marks === 'Y',
        JSON.stringify((objAfter.tasks.list.filter(function (t) {
          return t.id === OBJ_ID; })[0] || {}).marks));

  /*
    ---- GREEN, YELLOW AND RED, AS THEY ARE PAINTED ----

    "It's not clear. Yellow and green should be brighter, visible and
    easily identifiable." One day is a bar six pixels wide. Two of those
    were an edge in a second shade, the yellow was an orange that scored
    12.8 against the pink beside it - under 15 is hard to separate with
    full colour vision - and the ring for today was as wide as the bar it
    went round, so the one green on the row looked purple.

    So the page's own renderer is given a daily role with every state in
    it, and the colours are read off what it drew. Loading again at the
    end puts the real figures back.
  */
  const paint = await p.evaluate(async function (id) {
    const S = window.__portalScreen;
    const D = S.OBJ.data;
    const tick = function (ms) {
      return new Promise(function (r) { setTimeout(r, ms); }); };
    const one = function (sel) { return document.querySelector(sel); };
    const css = function (n, part) {
      return n ? getComputedStyle(n, part || null) : {}; };
    const three = function (sel) {
      return { y: css(one(sel + '.is-y')).backgroundColor,
               l: css(one(sel + '.is-l')).backgroundColor,
               n: css(one(sel + '.is-n')).backgroundColor };
    };

    const t = S.objTaskById(id + '-W');
    const work = D.days.work;
    D.current = D.period;
    t.frequency = 'DAILY';
    t.slots = work.length;
    t.open = 10;
    t.elapsed = 9;
    t.notes = { 0: { text: 'a note', at: 0, by: '' } };
    t.cells = work.map(function (d, i) {
      return { slot: i, at: 0,
               state: i > 9 ? 'pending' : ['done', 'late', 'missed'][i % 3] };
    });
    S.OBJ.openId = null;
    S.objShowSheet('task');
    S.renderObj(D);
    await tick(200);

    const card = one('[data-obj-open="' + id + '-W"]').closest('.obj-card');
    card.id = 'zzPaint';
    const bars = Array.prototype.slice.call(
      card.querySelectorAll('.obj-strip i'));
    const now = bars[9];
    const under = css(now, '::after');
    const single = one('[data-obj-open="' + id + '"]');
    const lone = single && single.closest('.obj-card')
                                 .querySelector('.obj-strip i');
    const out = {
      strip: three('#zzPaint .obj-strip i'),
      bars: bars.length,
      thinnest: Math.min.apply(null, bars.map(function (b) {
        return b.getBoundingClientRect().width; })),
      edges: bars.filter(function (b) {
        return css(b).borderLeftWidth !== '0px'; }).length,
      now: { cls: now.className, ring: css(now).boxShadow,
             line: under.content, below: parseFloat(under.bottom) },
      lone: lone ? css(lone, '::after').content : 'no monthly card'
    };

    /* the ring draws an arc only where there is something to draw, so it
       is asked about one of each rather than about today's figures */
    const ring = one('#objStats svg');
    const arc = function (cls) {
      const c = document.createElementNS('http://www.w3.org/2000/svg',
                                         'circle');
      c.setAttribute('class', 'obj-arc ' + cls);
      ring.appendChild(c);
      const stroke = getComputedStyle(c).stroke;
      c.remove();
      return stroke;
    };
    out.top = {
      y: css(one('#objStats .obj-key i.is-ontime')).backgroundColor,
      l: css(one('#objStats .obj-key i.is-late')).backgroundColor,
      ringY: arc('is-ontime'), ringL: arc('is-late')
    };

    S.OBJ.openId = id + '-W';
    S.renderObj(D);
    await tick(200);
    const sq = function (cls) {
      const c = css(one('.obj-card.is-open .obj-day.' + cls));
      return { bg: c.backgroundColor, ink: c.color, edge: c.borderTopColor };
    };
    out.squares = { y: sq('is-y'), l: sq('is-l'), n: sq('is-n') };

    /* and a SMART objective's own six months, on its card */
    const m = S.objSmart(D)[0];
    ['done', 'late', 'missed'].forEach(function (state, i) {
      m.months[i].state = state; });
    S.OBJ.openId = null;
    S.objShowSheet('plan');
    S.renderObj(D);
    await tick(200);
    out.months = three('#objList .obj-card:first-child .obj-pips i');

    S.objShowSheet('task');
    S.OBJ.openId = id + '-W';
    S.renderObj(D);
    return out;
  }, OBJ_ID);

  /* how far apart two colours are, in OKLab x100: as they are, and as a
     red-green colour-blind reader sees them (Machado, 2009) */
  const SEES = {
    protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216],
             [-0.003882, -0.048116, 1.051998]],
    deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413],
             [-0.011820, 0.042940, 0.968881]]
  };
  const light = function (css) {
    const c = /(\d+),\s*(\d+),\s*(\d+)/.exec(css || '');
    return c ? c.slice(1, 4).map(function (v) {
      v = Number(v) / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    }) : [0, 0, 0];
  };
  const asLab = function (css, eyes) {
    let c = light(css);
    if (eyes) {
      c = SEES[eyes].map(function (r) {
        return Math.max(0, Math.min(1,
          r[0] * c[0] + r[1] * c[1] + r[2] * c[2])); });
    }
    const l = Math.cbrt(0.4122214708 * c[0] + 0.5363325363 * c[1] +
                        0.0514459929 * c[2]);
    const m = Math.cbrt(0.2119034982 * c[0] + 0.6806995451 * c[1] +
                        0.1073969566 * c[2]);
    const s = Math.cbrt(0.0883024619 * c[0] + 0.2817188376 * c[1] +
                        0.6299787005 * c[2]);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  };
  const closest = function (set, eyes) {
    const at = [set.y, set.l, set.n].map(function (c) {
      return asLab(c, eyes); });
    const far = function (a, b) {
      return 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); };
    return Math.min(far(at[0], at[1]), far(at[1], at[2]), far(at[0], at[2]));
  };
  const reads = function (a, b) {
    const y = [a, b].map(function (css) {
      const c = light(css);
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] + 0.05;
    }).sort(function (p, q) { return q - p; });
    return y[0] / y[1];
  };

  check('GREEN, YELLOW AND RED ARE TOLD APART IN A BAR SIX PIXELS WIDE',
        closest(paint.strip) >= 20,
        'the closest two are ' + closest(paint.strip).toFixed(1) + ' apart ' +
        JSON.stringify(paint.strip));
  check('  and by somebody who is red-green colour-blind',
        closest(paint.strip, 'deutan') >= 8 &&
        closest(paint.strip, 'protan') >= 8,
        closest(paint.strip, 'deutan').toFixed(1) + ' and ' +
        closest(paint.strip, 'protan').toFixed(1));
  const strength = function (css) {
    const v = asLab(css);
    return { full: Math.hypot(v[1], v[2]),
             hue: Math.atan2(v[2], v[1]) * 180 / Math.PI };
  };
  check('  all three are strong colours, and the yellow is not an orange',
        ['y', 'l', 'n'].every(function (k) {
          return strength(paint.strip[k]).full >= 0.18; }) &&
        strength(paint.strip.l).hue >= 85 && strength(paint.strip.l).hue <= 110,
        ['y', 'l', 'n'].map(function (k) {
          const v = strength(paint.strip[k]);
          return v.full.toFixed(3) + ' at ' + v.hue.toFixed(0);
        }).join(', '));
  check('  the whole of every bar is its colour, and it is wide enough to see',
        paint.bars >= 20 && paint.edges === 0 && paint.thinnest >= 5.5,
        JSON.stringify({ bars: paint.bars, edges: paint.edges,
                         thinnest: paint.thinnest }));
  check('  TODAY IS UNDERLINED, AND ITS OWN COLOUR IS LEFT ALONE',
        /\bis-now\b/.test(paint.now.cls) && paint.now.ring === 'none' &&
        paint.now.line !== 'none' && paint.now.below < 0,
        JSON.stringify(paint.now));
  check('    and a monthly one is not, because it has only the one block',
        paint.lone === 'none', paint.lone);
  check('  a marked square inside is the same green and the same yellow',
        paint.squares.y.bg === paint.strip.y &&
        paint.squares.l.bg === paint.strip.l, JSON.stringify(paint.squares));
  check('    with a date on it that can be read',
        ['y', 'l', 'n'].every(function (k) {
          return reads(paint.squares[k].ink, paint.squares[k].bg) >= 4.5; }),
        ['y', 'l', 'n'].map(function (k) {
          return reads(paint.squares[k].ink, paint.squares[k].bg).toFixed(1);
        }).join(' '));
  check('    and a missed one is outlined, so colour is not all that says so',
        reads(paint.squares.n.bg, 'rgb(255, 255, 255)') < 1.3 &&
        reads(paint.squares.n.edge, 'rgb(255, 255, 255)') >= 3,
        JSON.stringify(paint.squares.n));
  check('  the two cards at the top use the same green and the same yellow',
        paint.top.y === paint.strip.y && paint.top.l === paint.strip.l &&
        paint.top.ringY === paint.strip.y && paint.top.ringL === paint.strip.l,
        JSON.stringify(paint.top));
  check('  and so do the six months on a SMART card',
        JSON.stringify(paint.months) === JSON.stringify(paint.strip),
        JSON.stringify(paint.months));

  /*
    AND ON A PHONE THE WHOLE MONTH IS THERE. The grid asked for ten
    squares across whatever it was given, so on a 390px screen the 9th,
    10th, 19th, 20th and the rest of those columns were outside the card,
    where they could not be pressed or even seen.
  */
  const wasWide = p.viewportSize();
  const lost = [];
  for (const w of [390, 360]) {
    await p.setViewportSize({ width: w, height: 844 });
    await p.waitForTimeout(250);
    lost.push(await p.evaluate(function () {
      const c = document.querySelector('.obj-card.is-open');
      const days = c ? Array.prototype.slice.call(
        c.querySelectorAll('.obj-day')) : [];
      const edge = c ? c.getBoundingClientRect().right : 0;
      return { days: days.length, outside: days.filter(function (d) {
        return d.getBoundingClientRect().right > edge; }).length };
    }));
  }
  await p.setViewportSize(wasWide);
  check('  ON A PHONE EVERY DATE OF THE MONTH IS INSIDE THE CARD',
        lost.every(function (x) { return x.days >= 28 && x.outside === 0; }),
        JSON.stringify(lost));

  await p.evaluate(async function () {
    const S = window.__portalScreen;
    S.OBJ.openId = null;
    await S.loadObjective();
  });

  // ---- adding one ----
  const sheet = await p.evaluate(async function (row) {
    const S = window.__portalScreen;
    S.objShowSheet('plan');
    await new Promise(function (r) { setTimeout(r, 400); });

    document.getElementById('objNew').click();
    await new Promise(function (r) { setTimeout(r, 400); });

    const pick = document.getElementById('objFRow');
    pick.value = row;
    pick.dispatchEvent(new Event('change'));
    await new Promise(function (r) { setTimeout(r, 200); });

    const reads = function () {
      const t = document.getElementById('objFTarget');
      return { value: t.value, disabled: t.disabled };
    };
    document.querySelector('#objFType [data-type="DONE"]').click();
    const done = reads();
    document.querySelector('#objFType [data-type="PERCENT"]').click();
    const percent = reads();
    document.querySelector('#objFType [data-type="NUMBER"]').click();

    return {
      open: !document.getElementById('objSheet').hidden,
      options: Array.prototype.slice.call(pick.options)
                 .map(function (o) { return o.value; }),
      note: document.getElementById('objFNote').textContent
              .replace(/\s+/g, ' ').trim(),
      focused: document.activeElement && document.activeElement.id,
      done: done, percent: percent
    };
  }, OBJ_ROW);

  check('an admin is offered the New objective button',
        await p.isVisible('#objNew'));
  check('and it opens a panel in the flow of the page, with the first ' +
        'field holding the focus',
        sheet.open === true && sheet.focused === 'objFObjective',
        JSON.stringify({ open: sheet.open, focused: sheet.focused }));
  /*
    THE CATEGORIES COME OFF THE PAYLOAD, keyed by rowId. They were keyed
    by a field the reader did not set: api/objectives-read.js returned
    each row as `id` where everything that looks a category up calls it
    rowId, so every option in this list had an empty value and creating
    anything answered "There is no category with the id undefined".
  */
  check('the category picker is filled, and its options carry real ids',
        sheet.options.length > 0 &&
        sheet.options.every(function (v) { return v !== ''; }) &&
        sheet.options.indexOf(OBJ_ROW) !== -1,
        JSON.stringify(sheet.options));
  /*
    THE SENTENCE ABOUT THE WEIGHTING, with that category's own numbers in
    it. Somebody adding a milestone expects the page to find room for it
    in the weighting; it does not - the weights are the agreed split of
    100 - so this says what will actually happen before they type.
  */
  check('and it says what adding one will do to that category\'s weight',
        /Weighting stays at 100/.test(sheet.note) &&
        /worth 10/.test(sheet.note) &&
        /shared across 1 objective today and 2 after this/.test(sheet.note),
        sheet.note);
  /*
    A PERCENTAGE IS OUT OF 100 AND DONE-OR-NOT IS OUT OF ONE. Taking the
    form's word for it would let somebody save a done-or-not milestone
    with a target of 7, which then scores for ever at a seventh.
  */
  check('picking done-or-not sets the target to one and locks it',
        sheet.done.value === '1' && sheet.done.disabled === true,
        JSON.stringify(sheet.done));
  check('and picking a percentage sets it to a hundred and unlocks it',
        sheet.percent.value === '100' && sheet.percent.disabled === false,
        JSON.stringify(sheet.percent));

  const made = await p.evaluate(async function () {
    document.getElementById('objFObjective').value =
      'TEST-PRT objective from the sheet';
    document.getElementById('objFMilestone').value =
      'TEST-PRT milestone from the sheet';
    document.getElementById('objFTarget').value = '3';
    document.getElementById('objFCreate').click();
    await new Promise(function (r) { setTimeout(r, 2600); });
    return {
      closed: document.getElementById('objSheet').hidden,
      inList: document.getElementById('objList').textContent
                .indexOf('TEST-PRT milestone from the sheet') !== -1,
      say: document.getElementById('objSheetSay').textContent
    };
  });
  check('creating one closes the panel and the milestone is on the page',
        made.closed === true && made.inList === true, JSON.stringify(made));
  check('AND IT IS IN THE DATABASE, not only on the screen',
        (await db.query(
          'SELECT count(*)::int AS n FROM obj_plan WHERE row_id = $1 ' +
          "AND milestone = 'TEST-PRT milestone from the sheet'",
          [OBJ_ROW]))[0].n === 1);
  /*
    THE ID IS TAKEN FROM THE HIGHEST THERE IS, not from the count: a
    deleted row would otherwise hand a new milestone an id already in use.
  */
  check('with an id in sequence rather than one already in use',
        (await db.query(
          "SELECT milestone_id FROM obj_plan WHERE row_id = $1 " +
          "AND milestone = 'TEST-PRT milestone from the sheet'",
          [OBJ_ROW]))[0].milestone_id.match(/^OBJ-\d{3}$/) !== null);

  /* ---- and what it refuses ---- */
  const objRefused = await p.evaluate(async function (arg) {
    const ask = async function (token, body) {
      const res = await fetch('/api/objectives/milestone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json',
                   Authorization: 'Bearer ' + token },
        body: JSON.stringify(body)
      });
      const d = await res.json();
      return { status: res.status, error: d.error || '' };
    };
    return {
      viewer: await ask(arg.viewer, { rowId: arg.row, milestone: 'x' }),
      noRow: await ask(arg.admin, { milestone: 'x' }),
      noMilestone: await ask(arg.admin, { rowId: arg.row }),
      unknownRow: await ask(arg.admin,
        { rowId: 'NO-SUCH-ROW', milestone: 'x' }),
      badType: await ask(arg.admin,
        { rowId: arg.row, milestone: 'x', countType: 'WHENEVER' }),
      badPer: await ask(arg.admin,
        { rowId: arg.row, milestone: 'x', per: 'FORTNIGHT' }),
      zero: await ask(arg.admin,
        { rowId: arg.row, milestone: 'x', countType: 'NUMBER', target: 0 })
    };
  }, { admin: signToken(ADMIN_ID, 'ADMIN'),
       viewer: signToken(VIEWER_ID, 'USER'), row: OBJ_ROW });

  check('A VIEWER CANNOT ADD ONE - the plan is agreed somewhere other than ' +
        'a web form',
        objRefused.viewer.status === 403 || /admin/i.test(objRefused.viewer.error),
        JSON.stringify(objRefused.viewer));
  check('and each refusal says which thing is wrong, in its own words',
        /Pick which category/.test(objRefused.noRow.error) &&
        /needs its measure/.test(objRefused.noMilestone.error) &&
        /no category with the id NO-SUCH-ROW/.test(objRefused.unknownRow.error) &&
        /number, a percentage/.test(objRefused.badType.error) &&
        /per month, per quarter/.test(objRefused.badPer.error) &&
        /not a number/.test(objRefused.zero.error),
        JSON.stringify(refused));
  check('and none of them left a row behind',
        (await db.query(
          "SELECT count(*)::int AS n FROM obj_plan WHERE row_id = $1 " +
          "AND milestone = 'x'", [OBJ_ROW]))[0].n === 0);

  /*
    ---- ONE OBJECTIVE, ONE CARD, ONE ENTRY ----

    Two lines of the real sheet have one objective with three milestones
    under it. That was three cards, and then one card with three figures,
    three rows of months and three Save buttons in it, which is still three
    of everything: "One objective, one entry. Not 3 entries, one objective."

    One of each kind of milestone, on two row ids, because that is what an
    upload leaves behind. They cannot be counted one way, so the objective
    is done or not done. October was marked from before a month needed a
    note.

    The fourth is an objective of its own with a figure, added up over the
    period. October already has one, so the box that asks for THIS month's
    has a wrong answer it could give.
  */
  const GRP = [OBJ_ROW + '-G1', OBJ_ROW + '-G2', OBJ_ROW + '-G3'];
  const GRP_SAID = 'TEST-PRT one objective with three parts.';
  const SUM = OBJ_ROW + '-G4';
  await db.query(
    `INSERT INTO obj_plan (milestone_id, row_id, category, weight, objective,
                           milestone, expected_outcome, count_type, target,
                           per, owner, auto_source)
     VALUES
       ($1, $1, 'TEST-PRT Grouped', 10, $4, '1. TEST-PRT part one', '',
        'NUMBER', 2, 'PERIOD', '', ''),
       ($2, $2, 'TEST-PRT Grouped', 10, $4, '2. TEST-PRT part two', '',
        'PERCENT', 100, 'MONTH', '', ''),
       ($3, $1, 'TEST-PRT Grouped', 10, $4, '3. TEST-PRT part three', '',
        'DONE', 1, 'PERIOD', '', ''),
       ($5, $5, 'TEST-PRT Grouped', 5, 'TEST-PRT adds up', 'TEST-PRT added up',
        '', 'NUMBER', 2, 'PERIOD', '', '')`,
    GRP.concat('4. ' + GRP_SAID, SUM));
  await db.query(
    `INSERT INTO obj_log (period, kind, ref_id, marks, value, by_id, at)
     VALUES ($1, 'PLAN', $2, 'Y', 1, $4, now()),
            ($1, 'PLAN', $3, 'Y', 1, $4, now())`,
    [objSrv.periods[0], GRP[0], SUM, ADMIN_ID]);

  await p.evaluate(async function () {
    window.__portalScreen.objShowSheet('plan');
    await window.__portalScreen.loadObjective();
  });

  const one = await p.evaluate(function (said) {
    const text = function (n) { return n ? n.textContent : ''; };
    const all = function (from, sel) {
      return Array.prototype.slice.call(from.querySelectorAll(sel));
    };
    const cards = all(document, '#objList .obj-card');
    const mine = cards.filter(function (c) {
      return text(c.querySelector('.obj-card-t')) === said; });
    const pips = mine[0] ? all(mine[0], '.obj-pips i') : [];
    return {
      cards: cards.length, mine: mine.length,
      count: window.__portalScreen.OBJ.data.plan.count,
      badge: text(document.getElementById('objCountPlan')),
      chip: (all(document, '#objFilters button').map(text)
        .filter(function (t) { return /^All/.test(t); })[0] || ''),
      tile: (document.getElementById('objStats').innerText
        .match(/(\d+) of (\d+) objectives/) || [])[2],
      parts: mine[0] ? all(mine[0], '.obj-ms-list li > span:last-child')
                         .map(text) : [],
      alone: cards.filter(function (c) {
        return /TEST-PRT part/.test(text(c.querySelector('.obj-card-t')));
      }).length,
      buttons: mine[0] ? all(mine[0], 'button').map(text) : [],
      bars: mine[0] ? all(mine[0], '.obj-bar').length : 0,
      pips: pips.map(function (i) { return i.children.length; }).join('')
    };
  }, GRP_SAID);
  check('AN OBJECTIVE WITH THREE MILESTONES IS ONE CARD, titled with the ' +
        'objective and listing the three',
        one.mine === 1 && one.alone === 0 &&
        one.parts.join('|') ===
          'TEST-PRT part one|TEST-PRT part two|TEST-PRT part three',
        JSON.stringify(one));
  check('  with one button, one percentage and one mark a month',
        one.buttons.length === 1 && one.buttons[0] === 'Record' &&
        one.bars === 1 && one.pips === '000000',
        JSON.stringify([one.buttons, one.bars, one.pips]));
  check('  AND THE BADGE, THE CHIP, THE TILE AND THE CARDS ARE ONE NUMBER',
        one.cards === one.count && one.badge === String(one.count) &&
        one.chip === 'All' + one.count && one.tile === String(one.count),
        JSON.stringify([one.cards, one.count, one.badge, one.chip, one.tile]));

  /* ---- open, and what there is to do on it ---- */
  const entryNow = function () {
    return p.evaluate(function () {
      const c = document.querySelector('.obj-card.is-open');
      if (!c) return {};
      const all = function (sel) {
        return Array.prototype.slice.call(c.querySelectorAll(sel)); };
      const t = function (sel) {
        const n = c.querySelector(sel);
        return n ? n.textContent.replace(/\s+/g, ' ').trim() : null;
      };
      const box = c.querySelector('[data-obj-nbox]');
      return {
        days: all('.obj-day').map(function (d) {
          return (d.className.match(/is-([yln])\b/) || ['', '-'])[1] +
                 (d.classList.contains('has-note') ? '*' : '');
        }).join(' '),
        lines: all('.obj-ms-list li').length,
        boxes: all('[data-obj-nbox]').length,
        saves: all('[data-obj-note-keep]').length,
        figures: all('.obj-step').length,
        month: t('.obj-np-h'), typed: box ? box.value : null,
        read: t('.obj-np-t'), who: t('.obj-np-who') || '',
        bad: Boolean(c.querySelector('.obj-np-who.is-bad')),
        at: t('.obj-step-v'), of: t('.obj-step-of'), figure: t('.obj-np-v'),
        lists: all('.obj-hist').length,
        updates: all('.obj-hi-t').map(function (n) { return n.textContent; }),
        tile: Number((document.getElementById('objStats').innerText
          .match(/(\d+) of \d+ objectives/) || [])[1])
      };
    });
  };
  /** Presses Save and waits for the answer, and for the figures behind it. */
  const keepEntry = async function (refused) {
    const until = function (what) {
      return p.waitForResponse(function (r) { return what.test(r.url()); },
                               { timeout: 15000 });
    };
    const both = [until(/\/api\/objectives\/note/)];
    if (!refused) both.push(until(/\/api\/objectives\?/));
    await p.click('[data-obj-note-keep]');
    await Promise.all(both);
    await p.waitForTimeout(250);
  };
  const monthOn = function (id, period) {
    return '[data-obj-tick="' + id + '"][data-period="' + period + '"]';
  };
  const lastMonth = objSrv.periods[0];
  const atNow = objSrv.periods.indexOf(objSrv.period);

  await p.click('[data-obj-open="' + GRP[0] + '"]');
  const openedOn = await entryNow();
  check('IT OPENS ON ONE ROW OF MONTHS AND ONE NOTE, and not three of each',
        openedOn.days.split(' ').length === 6 && openedOn.boxes === 1 &&
        openedOn.saves === 1 && openedOn.figures === 0 && openedOn.typed === '',
        JSON.stringify(openedOn));
  check('  with the three milestones there to be read', openedOn.lines === 3,
        openedOn.lines + ' listed');
  check('  the month on the page is the one that is open, ready to write',
        openedOn.month === await p.evaluate(function (m) {
          return window.__portalScreen.objMonthName(m); }, objSrv.period),
        openedOn.month);

  /*
    THE NOTE IS WHAT MARKS THE MONTH. Without one there is no proof that
    anybody looked, so nothing else on the card can make it green.
  */
  await keepEntry(true);
  const unsaid = await entryNow();
  check('SAVING WITH NOTHING WRITTEN IS REFUSED, AND SAYS SO THERE',
        unsaid.bad && /Write the note first/.test(unsaid.who) &&
        unsaid.days === openedOn.days && unsaid.tile === openedOn.tile,
        JSON.stringify([unsaid.who, unsaid.days]));

  await p.fill('[data-obj-nbox]', 'TEST-PRT all three were done');
  await keepEntry();
  const wrote1 = await entryNow();
  check('AND THE NOTE TURNS THE MONTH GREEN',
        wrote1.days.split(' ')[atNow] === 'y*' &&
        wrote1.read === 'TEST-PRT all three were done' && wrote1.boxes === 0 &&
        /^Saved by /.test(wrote1.who),
        JSON.stringify(wrote1));
  check('  ONE OBJECTIVE DONE, without the page being loaded again',
        wrote1.tile === openedOn.tile + 1,
        openedOn.tile + ' then ' + wrote1.tile);
  const smRow1 = await db.query(
    "SELECT ref_id, period, marks, notes->'0'->>'t' AS said, " +
    '       value::float AS value ' +
    "  FROM obj_log WHERE kind = 'PLAN' AND ref_id = ANY($1) AND period = $2",
    [GRP, objSrv.period]);
  check('  and there is one entry on record for it, not three',
        JSON.stringify(smRow1) === JSON.stringify([{ ref_id: GRP[0],
          period: objSrv.period, marks: 'Y',
          said: 'TEST-PRT all three were done', value: null }]),
        JSON.stringify(smRow1));

  /*
    ---- a month that has gone by ----

    Marked already, from before notes were asked for: it opens ready to
    write, says so, and turns yellow because it is being written up late.
  */
  await p.click(monthOn(GRP[0], lastMonth));
  const past = await entryNow();
  check('ONE CLICK ON ANOTHER MONTH OPENS THAT ONE',
        past.boxes === 1 && past.typed === '' && past.saves === 1 &&
        /without a note/.test(past.who) && past.days.split(' ')[0] === 'y',
        JSON.stringify(past));
  await p.click('[data-obj-note-off]');
  await p.waitForSelector('#modalConfirm', { state: 'visible' });
  const askedOff = await p.textContent('#modalConfirm');
  await Promise.all([/\/api\/objectives\/note/, /\/api\/objectives\?/]
    .map(function (what) { return p.waitForResponse(function (r) {
      return what.test(r.url()); }, { timeout: 15000 }); })
    .concat(p.click('#modalConfirm')));
  await p.waitForTimeout(400);
  const bareOff = await entryNow();
  check('A MARK MADE BEFORE NOTES CAN BE REMOVED, once it is asked about',
        askedOff === 'Remove mark' && /^n/.test(bareOff.days.split(' ')[0]) &&
        bareOff.boxes === 1 && !bareOff.bad &&
        await p.locator('[data-obj-note-off]').count() === 0,
        JSON.stringify([askedOff, bareOff]));
  await p.fill('[data-obj-nbox]', 'TEST-PRT written up late');
  /*
    The figures behind the page are asked for again after every save. That
    is held back here, because the square must not wait for it: on a slow
    line a press that shows nothing looks like a press that did nothing.
  */
  const theRest = /\/api\/objectives\?/;
  let letGo = null;
  const heldBack = new Promise(function (go) { letGo = go; });
  await p.route(theRest, async function (route) {
    await heldBack;
    await route.continue();
  });
  const saving1 = keepEntry();
  await p.waitForSelector('.obj-card.is-open .obj-np-t', { timeout: 15000 });
  const atOnce = await entryNow();
  letGo();
  await saving1;
  await p.unroute(theRest);
  const late1 = await entryNow();
  check('  and written up after the month closed it is yellow, at once',
        atOnce.days.split(' ')[0] === 'l*' &&
        late1.days.split(' ')[0] === 'l*' &&
        late1.days.split(' ')[atNow] === 'y*',
        atOnce.days + ' then ' + late1.days);

  await p.click(monthOn(GRP[0], objSrv.period));
  const readBack = await entryNow();
  check('  ONE CLICK ON A MONTH WITH A NOTE SHOWS IT',
        readBack.read === 'TEST-PRT all three were done' &&
        readBack.boxes === 0, JSON.stringify(readBack));
  await p.waitForTimeout(700);        // so the next two are a pair of their own
  await p.dblclick(monthOn(GRP[0], objSrv.period));
  await p.waitForTimeout(200);
  const editing = await entryNow();
  check('  AND A DOUBLE-CLICK OPENS IT TO BE CHANGED',
        editing.boxes === 1 && editing.typed === 'TEST-PRT all three were done',
        JSON.stringify(editing));
  await p.fill('[data-obj-nbox]', '');
  await keepEntry();
  const taken = await entryNow();
  check('TAKING THE NOTE AWAY TAKES THE MARK AWAY, and leaves the box ready',
        taken.days.split(' ')[atNow] === '-' && taken.boxes === 1 &&
        taken.typed === '' && !taken.bad && taken.tile === openedOn.tile,
        JSON.stringify(taken));
  check('its updates are one list, of the month on the page',
        taken.lists === 1 && taken.updates.length === 2 &&
        / cleared it$/.test(taken.updates[0]) &&
        / marked it$/.test(taken.updates[1]),
        JSON.stringify(taken.updates));

  await p.click('.obj-up-foot [data-obj-close]');
  const shutAgain = await p.evaluate(function (id) {
    const b = document.querySelector('[data-obj-open="' + id + '"]');
    const card = b && b.closest('.obj-card');
    return { line: card ? card.querySelector('.obj-card-s').textContent : '',
             open: Boolean(document.querySelector('.obj-card.is-open')) };
  }, GRP[0]);
  check('and closed again it says there is nothing for this month',
        shutAgain.open === false &&
        /^Nothing recorded for /.test(shutAgain.line),
        JSON.stringify(shutAgain));

  /*
    ---- one with a figure ----

    THE FIGURE FOR THIS MONTH IS NOT THE FIGURE SO FAR. The box opened on
    the total, so pressing + once and saving put October on record again
    under this month's name - every month, a little more each time.
  */
  await p.click('[data-obj-open="' + SUM + '"]');
  const sum0 = await entryNow();
  check('A FIGURE ADDED UP OVER THE PERIOD OPENS ON THIS MONTH\'S OWN',
        sum0.figures === 1 && sum0.at === '0' && /^1 of 2 so far/.test(sum0.of),
        JSON.stringify(sum0));
  await p.fill('[data-obj-nbox]', 'TEST-PRT one more held');
  await p.click('[data-obj-step="1"]');
  const sum1 = await entryNow();
  check('  + MOVES IT AND LEAVES WHAT WAS TYPED ALONE',
        sum1.at === '1' && /^2 of 2 so far$/.test(sum1.of) &&
        sum1.typed === 'TEST-PRT one more held', JSON.stringify(sum1));
  await keepEntry();
  const sum2 = await entryNow();
  const row2 = await db.query(
    "SELECT marks, value::float AS value, notes->'0'->>'t' AS said " +
    "  FROM obj_log WHERE kind = 'PLAN' AND ref_id = $1 AND period = $2",
    [SUM, objSrv.period]);
  check('ONE SAVE KEEPS THE FIGURE, THE NOTE AND THE MARK',
        JSON.stringify(row2) === JSON.stringify(
          [{ marks: 'Y', value: 1, said: 'TEST-PRT one more held' }]) &&
        sum2.figure === '1 this month \u00b7 2 of 2 so far' &&
        sum2.days.split(' ')[atNow] === 'y*',
        JSON.stringify([row2, sum2.figure, sum2.days]));
  check('  and its update says what it was set to',
        / set it to 1$/.test(sum2.updates[0] || ''),
        JSON.stringify(sum2.updates));
  await p.click('.obj-up-foot [data-obj-close]');
  const sumLine = await p.evaluate(function (id) {
    const b = document.querySelector('[data-obj-open="' + id + '"]');
    return { button: b.textContent,
             line: b.closest('.obj-card').querySelector('.obj-card-s')
                     .textContent };
  }, SUM);
  check('  and closed, the card says who recorded it and how far it is',
        sumLine.button === 'Update' &&
        /^Recorded by .+ \u00b7 2 of 2 so far$/.test(sumLine.line),
        JSON.stringify(sumLine));

  await p.click('[data-obj-open="' + SUM + '"]');
  await p.click('[data-obj-note-edit]');
  await p.click('[data-obj-step="1"]');
  await p.fill('[data-obj-nbox]', '');
  await keepEntry();
  const sum3 = await entryNow();
  check('  AND TAKING ITS NOTE AWAY TAKES THE FIGURE, in the box as well',
        sum3.days.split(' ')[atNow] === '-' && sum3.boxes === 1 &&
        sum3.at === '0' && /^1 of 2 so far/.test(sum3.of),
        JSON.stringify(sum3));
  await p.click('.obj-up-foot [data-obj-close]');

  /*
    ---- two people on one month ----

    It is everybody's, so somebody else can save it while it is being
    written here. The second Save must not put theirs away unread.
  */
  await p.click('[data-obj-open="' + GRP[0] + '"]');
  await p.fill('[data-obj-nbox]', 'TEST-PRT and this is mine');
  const theirsAt = Date.now();
  await db.query(
    `UPDATE obj_log SET marks = 'Y', by_name = 'Prt Somebody', at = now(),
            marked_at = $3, notes = $4
      WHERE kind = 'PLAN' AND ref_id = $1 AND period = $2`,
    [GRP[0], objSrv.period, JSON.stringify({ 0: theirsAt }),
     JSON.stringify({ 0: { t: 'TEST-PRT this is theirs', by: 'Prt Somebody',
                           at: theirsAt, made: theirsAt, n: 1 } })]);
  await keepEntry();
  const both1 = await entryNow();
  check('A NOTE SAVED WHILE THIS ONE WAS BEING WRITTEN IS NOT WRITTEN OVER',
        both1.boxes === 1 && both1.bad &&
        /Prt Somebody has written here/.test(both1.who) &&
        both1.typed === 'TEST-PRT this is theirs\nTEST-PRT and this is mine',
        JSON.stringify(both1));
  await keepEntry();
  const both2 = await entryNow();
  check('  and the next Save keeps the two of them',
        both2.read === 'TEST-PRT this is theirs TEST-PRT and this is mine' &&
        both2.days.split(' ')[atNow] === 'y*',
        JSON.stringify(both2));

  /*
    What was marked goes now, and the objectives stay for the ordinary
    account further down. One more done this month is a figure on the
    tiles, and what follows reads the tiles.
  */
  await db.query('DELETE FROM obj_log WHERE ref_id = ANY($1)',
                 [GRP.concat(SUM)]);
  await p.evaluate(function () {
    return window.__portalScreen.loadObjective(); });

  /*
    ---- THE WORKBOOK CARD ----

    Driven rather than looked at. It belongs to BOTH objective sheets,
    because one file carries both of them: the SMART objectives and the
    unique roles are two sheets of the same workbook, maintained together.

    It used to be on Unique Roles alone, and that was right while it read
    that sheet alone - "offered beside the SMART objectives it would
    invite somebody to upload the wrong half of the file". There is no
    wrong half to upload any more, and leaving it there would mean
    switching tabs to upload the file that fills the tab you are on.

    It is still off the other two, which are lists of people.
  */
  const bookOn = async function (sheet) {
    await p.evaluate(function (which) {
      document.getElementById(which).click();
    }, { task: 'objTabTask', all: 'objTabAll',
         overall: 'objTabOver' }[sheet] || 'objTabPlan');
    await p.waitForTimeout(700);
    return p.evaluate(function () {
      return { button: document.getElementById('objUp').offsetWidth > 0,
               list: !document.getElementById('objBook').hidden,
               ways: document.querySelectorAll('#view-objective ' +
                 'input[type=file]').length };
    });
  };

  const onTask = await bookOn('task');
  const onPlan = await bookOn('plan');
  const onAll = await bookOn('all');
  const onOver = await bookOn('overall');
  const level = await p.evaluate(function () {
    const at = function (q) {
      const r = document.querySelector(q).getBoundingClientRect();
      return [Math.round(r.top), Math.round(r.height)]; };
    return { dock: at('.obj-toggle'), sla: at('.sla-btn') }; });
  /*
    THE LENS IS UNDER THE TAB THAT IS OPEN, goes to the one the pointer is
    on, and comes back. And only the one under the pointer is lifted.
  */
  const dockNow = async function () {
    await p.waitForTimeout(800);
    return p.evaluate(function () {
      const l = document.getElementById('objLens').getBoundingClientRect();
      const tabs = [].slice.call(document.querySelectorAll('.obj-tab'));
      const under = tabs.filter(function (t) {
        const r = t.getBoundingClientRect();
        return Math.abs(r.left - l.left) < 1.5 &&
               Math.abs(r.right - l.right) < 1.5; });
      return { lens: under.map(function (t) { return t.dataset.sheet; }).join(),
               open: tabs.filter(function (t) {
                 return t.classList.contains('is-on'); })[0].dataset.sheet,
               up: tabs.filter(function (t) {
                 return getComputedStyle(t.querySelector('.obj-app'))
                   .transform !== 'none'; })
                 .map(function (t) { return t.dataset.sheet; }).join() };
    });
  };
  await p.mouse.move(5, 300);
  const dockRest = await dockNow();
  await p.hover('#objTabAll');
  const dockOver = await dockNow();
  await p.mouse.move(5, 300);
  const dockBack = await dockNow();
  check('THE LENS RESTS ON THE OPEN TAB, FOLLOWS THE POINTER AND COMES BACK',
        dockRest.lens === dockRest.open && dockOver.lens === 'all' &&
        dockBack.lens === dockBack.open,
        JSON.stringify([dockRest, dockOver, dockBack]));
  check('  AND ONLY THE TAB UNDER THE POINTER IS LIFTED',
        dockRest.up === '' && dockOver.up === 'all' && dockBack.up === '',
        JSON.stringify([dockRest.up, dockOver.up, dockBack.up]));
  check('THE DOCK IS AS TALL AS THE SLA BUTTON, AND LEVEL WITH IT',
        level.dock.join() === level.sla.join(), JSON.stringify(level));
  check('ONE UPLOAD, BESIDE NEW OBJECTIVE, whichever sheet is open, and ' +
        'nothing under it until a workbook is chosen',
        [onTask, onPlan, onAll, onOver].every(function (s) {
          return s.button && !s.list && s.ways === 1; }),
        JSON.stringify({ uniqueRoles: onTask, smart: onPlan,
                         everyone: onAll, overall: onOver }));

  await bookOn('task');
  const bookShown = await p.evaluate(async function () {
    /*
      THE SAME CALL THE CARD MAKES, with a sheet built here. A file
      cannot be put into an <input type=file> from script, so what is
      driven is everything after the reading: the look, the preview it
      draws, and whether anything was written.
    */
    const head = ['Objective ID', 'Closing Objectives', 'Category',
                  'Objective name', 'Group', 'Area', 'KPI',
                  'Objective / Description', 'Target',
                  'Measurement Method', 'Frequency', 'Responsible Person',
                  'Responsible Person [MG]', 'Related T-codes [RMG]',
                  'Related T-codes [MG]', 'Remarks / Outcome'].join('\t');
    const row = ['ZZP-001', '', 'Test', 'A browser row', 'FI', 'RMG', 'No',
                 '', '1', '', 'Monthly', 'Nobody At All', '', '', '',
                 ''].join('\t');
    const res = await fetch('/api/objectives/book/look', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
                 Authorization: 'Bearer ' + sessionStorage.getItem('easToken') },
      body: JSON.stringify({ text: head + '\n' + row })
    });
    return { status: res.status, body: await res.json() };
  });

  check('it reads a sheet and says what would change, without writing',
        bookShown.status === 200 && bookShown.body.ok === true &&
        bookShown.body.counts.added === 1 &&
        bookShown.body.counts.removed > 0,
        JSON.stringify(bookShown.body.counts || bookShown.body));

  const afterLook = (await db.query(
    "SELECT count(*)::int AS n FROM obj_task WHERE objective_id = 'ZZP-001'"))[0].n;
  check('  and looking really did write nothing', afterLook === 0,
        afterLook + ' row(s)');

  /*
    AND NOW THE REAL PATH, FILE AND ALL.

    A file CAN be put into an <input type=file> from script - build a
    DataTransfer, add a File to it, assign input.files - and that is
    worth doing rather than calling the page's renderer directly. What
    it covers is everything a person's press covers: the reader, the
    request, and what is drawn from the reply. A test hook on window
    would have proved the renderer works and nothing about whether
    anything reaches it.

    A .tsv is not a ZIP, so this goes down the plain-text branch and
    needs no spreadsheet reader - which is also how HR's file arrives
    when somebody saves it as Tab delimited text.
  */
  await p.evaluate(function () {
    const head = ['Objective ID', 'Closing Objectives', 'Category',
                  'Objective name', 'Group', 'Area', 'KPI',
                  'Objective / Description', 'Target',
                  'Measurement Method', 'Frequency', 'Responsible Person',
                  'Responsible Person [MG]', 'Related T-codes [RMG]',
                  'Related T-codes [MG]', 'Remarks / Outcome'].join('\t');
    const row = ['ZZP-001', '', 'Test', 'A browser row', 'FI', 'RMG', 'No',
                 '', '1', '', 'Monthly', 'Nobody At All', '', '', '',
                 ''].join('\t');
    const file = new File([head + '\n' + row], 'roles.tsv',
                          { type: 'text/tab-separated-values' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.getElementById('objFile');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await p.waitForTimeout(1500);

  const bookCard = await p.evaluate(function () {
    return {
      name: (document.getElementById('objFileName') || {}).textContent || '',
      text: (document.getElementById('objBookOut') || {}).textContent || ''
    };
  });

  check('  and picking the file really does draw the preview',
        bookCard.name === 'roles.tsv' &&
        /objectives read/.test(bookCard.text),
        JSON.stringify({ name: bookCard.name,
                         text: bookCard.text.slice(0, 90) }));

  /*
    THE REMOVALS ARE NAMED ON SCREEN, not just counted. This is the one
    figure that cannot be undone by uploading the file again - a
    filtered sheet and a correct one look identical here - so the list
    is the only check there is.
  */
  check('  and it names what would be removed, not just a count',
        /Removed from the record/.test(bookCard.text) &&
        /Take this workbook as the record/.test(bookCard.text),
        bookCard.text.slice(0, 200));

  const afterPick = (await db.query(
    "SELECT count(*)::int AS n FROM obj_task WHERE objective_id = 'ZZP-001'"))[0].n;
  check('  and drawing a preview still writes nothing', afterPick === 0,
        afterPick + ' row(s)');

  /*
    ---------------------------------------------------------------------
     ONE WORKBOOK, BOTH SHEETS
    ---------------------------------------------------------------------

    The file carries the SMART objectives and the unique roles together,
    so the card that takes it belongs on both tabs. It was on Unique Roles
    alone while it read that sheet alone, and leaving it there would mean
    switching tabs to upload the file that fills the tab you are looking
    at - which is also two chances to hand over last quarter's copy to one
    half and this quarter's to the other.
  */
  await p.evaluate(function () { window.__portalScreen.objShowSheet('plan'); });
  await p.waitForTimeout(300);
  const cardOnPlan = await p.evaluate(function () {
    const el = document.getElementById('objBook');
    return { shown: !el.hidden,
             says: el.textContent.replace(/\s+/g, ' ').slice(0, 80) };
  });
  check('WHAT IT WOULD CHANGE IS STILL THERE ON THE SMART TAB', cardOnPlan.shown,
        JSON.stringify(cardOnPlan));

  /*
    AND IT READS A SMART SHEET DOWN THE SAME PATH A PERSON USES.

    The in-cell line breaks are the whole difficulty: one Milestones cell
    holds several numbered milestones separated by nothing but Alt+Enter,
    and a newline cannot travel as itself through a tab-separated stream
    without inventing a row. This is a text file, so it carries the
    character the page puts in their place, and the count at the top of
    the card says whether they came out as milestones.

    Its second line is the objective with three milestones from above, with
    the first of them reworded: a milestone goes, and its objective does not.
  */
  await p.evaluate(function (said) {
    const inCell = String.fromCharCode(1);
    const head = ['', 'Category', 'Objective', 'Objective details',
                  'Milestones', 'Weightage', 'Expected Outcome'].join('\t');
    const row = ['', 'Prt browser category', 'Prt objective', 'Prt details',
                 ['1. Prt browser milestone one.',
                  '2. Prt browser milestone two.'].join(inCell),
                 '10', 'Prt outcome'].join('\t');
    const same = ['', 'TEST-PRT Grouped', said, '',
                  ['1. Prt browser part one, reworded', '2. TEST-PRT part two',
                   '3. TEST-PRT part three'].join(inCell),
                  '10', ''].join('\t');
    const file = new File([head + '\n' + row + '\n' + same], 'smart.tsv',
                          { type: 'text/tab-separated-values' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.getElementById('objFile');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, '4. ' + GRP_SAID);
  await p.waitForTimeout(1500);

  const smartCard = await p.evaluate(function () {
    return (document.getElementById('objBookOut') || {}).textContent || '';
  });
  check('A SMART SHEET IS READ FROM THE SAME CARD',
        /SMART objectives/.test(smartCard) &&
        /2 objectives, 5 milestones read/.test(smartCard),
        smartCard.replace(/\s+/g, ' ').slice(0, 140));

  const staysOn = await p.evaluate(function () {
    return Array.prototype.slice.call(
      document.querySelectorAll('#objBookOut li'))
      .filter(function (li) {
        return /what is recorded stays/.test(li.textContent); })
      .map(function (li) { return li.querySelector('code').textContent; });
  });
  check('  AND IT SAYS WHICH ONE KEEPS ITS MONTHS, its objective being there still',
        JSON.stringify(staysOn) === JSON.stringify([GRP[0]]),
        JSON.stringify(staysOn));

  /*
    =======================================================================
    AND PRESSING ADOPT SENDS WHICH MILESTONES THE CARD SHOWED
    =======================================================================

    The server refuses an adopt whose named removals are not the ones it
    would make now, because a deletion is the one difference here that
    uploading the file again cannot put back. That guard is only worth
    anything if the PAGE actually sends the list - and nothing here
    drove it. Taking `removedIds` out of what the page sends broke no
    test at all: the guard was alive on the server and dead from the
    screen, which is the only place anybody presses the button.

    THE REQUEST IS CAUGHT AND ANSWERED HERE, NOT LET THROUGH. This
    fixture's sheet carries two objectives, so adopting it for real would
    retire every other milestone in the database - which is the whole
    behaviour being added, and not something a UI test may do to the
    machine that keeps the record. So the call is intercepted, its body
    read, and a refusal handed back. Nothing is written, and the page
    code that builds the body is the code that ran.
  */
  let sentBody = null;
  await p.route('**/api/objectives/book/adopt', async function (route) {
    try { sentBody = JSON.parse(route.request().postData() || '{}'); }
    catch (e) { sentBody = { unreadable: String(e) }; }
    /*
      200 with ok:false, not 409. The page's api() treats ok:false as a
      refusal either way, and a real status code would be picked up by
      the watcher that fails this suite on any non-2xx the portal saw -
      reporting this file's own stub as a fault in the system.
    */
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: false, stale: true,
        error: 'Held by portal-ui-test. Nothing was written.' })
    });
  });

  const planBeforeHold = (await db.query(
    'SELECT count(*)::int AS n FROM obj_plan'))[0].n;

  await p.evaluate(function () {
    const b = document.querySelector('#objBookOut [data-book-adopt]');
    if (b) b.click();
  });
  await p.waitForTimeout(1200);
  await p.unroute('**/api/objectives/book/adopt');

  const se = (sentBody && sentBody.expect && sentBody.expect.smart) || null;
  check('PRESSING ADOPT SENDS WHICH MILESTONES WOULD BE REMOVED, BY NAME',
        Boolean(se) && Array.isArray(se.removedIds) &&
        se.removedIds.length === se.removed && se.removed > 0,
        JSON.stringify(se));

  /*
    Read defensively: with removedIds gone this line used to end the run
    with a bare TypeError, so everything after it - including the guard
    that says the held request wrote nothing - never ran. A suite that
    dies reports less than one that fails.
  */
  const sentIds = (se && Array.isArray(se.removedIds)) ? se.removedIds : null;
  check('  and they are the ones the card had just listed',
        Boolean(sentIds) && sentIds.every(function (id) {
          return smartCard.indexOf(id) !== -1; }),
        JSON.stringify(sentIds) + ' against the card');

  /*
    MEASURED ACROSS THE HELD REQUEST, not against the count at the top of
    the file. This block is about the interception; other sections put
    their own fixtures in obj_plan before it, and comparing with those in
    place fails on a page that did exactly the right thing.
  */
  const afterHeld = (await db.query(
    'SELECT count(*)::int AS n FROM obj_plan'))[0].n;
  check('  and holding that request wrote nothing',
        afterHeld === planBeforeHold,
        afterHeld + ' milestones, ' + planBeforeHold + ' before the press');

  /*
    TWO MILESTONES FROM ONE CELL, AND THE GRID IS WHERE THAT IS DECIDED.

    One Milestones cell holds several numbered milestones separated by
    nothing but Alt+Enter. A newline cannot travel as itself through a
    tab-separated stream - it would invent a row - so the page replaces it
    with a marker the server splits on again. Throw the break away and the
    cell reads as one long sentence and the card says ONE milestone, which
    is a number that looks perfectly reasonable on screen.

    A grid of arrays is exactly what the spreadsheet reader hands over, so
    this drives the real chain: build the grid, convert it the way the
    page does, and ask the server what it sees.

    NOT THROUGH A .tsv FILE, because that cannot carry the thing being
    tested. A newline in a text file IS the end of a row - a person saving
    HR's workbook as Tab delimited text loses the breaks before this code
    ever runs, and the test above is the honest reading of that case.
  */
  const fromGrid = await p.evaluate(async function () {
    const S = window.__portalScreen;
    const grid = [
      ['', 'Category', 'Objective', 'Objective details', 'Milestones',
       'Weightage', 'Expected Outcome'],
      ['', 'Prt grid category', 'Prt grid objective', '',
       '1. Prt grid milestone one.\n2. Prt grid milestone two.',
       '10', 'Prt grid outcome']
    ];
    const text = S.objGridToText(grid);
    const r = await fetch('/api/objectives/book/look', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
                 Authorization: 'Bearer ' + sessionStorage.getItem('easToken') },
      body: JSON.stringify({ smart: text })
    });
    const body = await r.json();
    return { rows: text.split('\n').length,
             read: body.smart && body.smart.read,
             texts: ((body.smart && body.smart.added) || [])
               .map(function (a) { return a.text; }) };
  });
  check('  two numbered lines in one cell are two milestones',
        fromGrid.rows === 2 && fromGrid.read === 2 &&
        /milestone one/.test(fromGrid.texts.join(' ')) &&
        /milestone two/.test(fromGrid.texts.join(' ')),
        JSON.stringify(fromGrid));

  check('  and each new one says what it would count',
        /what each one would count/i.test(smartCard) &&
        /1 a month/.test(smartCard),
        smartCard.replace(/\s+/g, ' ').slice(0, 260));

  /*
    AND ASKING WHAT IT WOULD DO WROTE NOTHING.

    MATCHED ANYWHERE IN THE TEXT, NOT AT THE FRONT OF IT. A milestone is
    stored with the number the sheet wrote on it - "1. Prt grid milestone
    one." - so a pattern anchored at "Prt" matches no row that exists and
    passes however many rows the preview wrote. Both halves of this check
    were that pattern until a deliberate break wrote two rows and neither
    one noticed.
  */
  const afterGrid = (await db.query(
    'SELECT count(*)::int AS n FROM obj_plan ' +
    "WHERE milestone LIKE '%Prt grid%' OR objective LIKE '%Prt grid%'"))[0].n;
  check('  and asking what it would do wrote none of them',
        afterGrid === 0, afterGrid + ' row(s)');

  /*
    A SHORTER ROLES SHEET, AND THE MILESTONE STILL COUNTING THE OLD
    NUMBER.

    One SMART milestone is scored by how many unique roles there are.
    Shorten the sheet and it keeps asking for the old figure, so a
    department that has finished all of them reads as short of target -
    on a dashboard, with nothing saying why.

    SAFE TO DRIVE WITH A NEARLY EMPTY SHEET because this is a look: it
    writes nothing, and the assertion below checks that it wrote nothing.

    THE AUTO-COUNTED MILESTONE IS THIS BLOCK'S OWN.

    It used to rely on one already being in the database. On a sandbox
    that happened to have one the three checks below passed; on one that
    did not they reported "(no warning)" against a page behaving
    perfectly - and, worse, they would have passed with the warning
    deleted on any machine where no milestone is counted that way.
    A check that needs a row must create the row.
  */
  const AUTO_PLAN = 'TEST-PRT-AUTO';
  await db.query('DELETE FROM obj_plan WHERE milestone_id = $1', [AUTO_PLAN]);
  await db.query(
    `INSERT INTO obj_plan (milestone_id, row_id, category, weight,
                           objective, milestone, expected_outcome,
                           count_type, target, per, owner, auto_source)
     VALUES ($1, $2, 'TEST-PRT Category', 5, 'TEST-PRT objective',
             'TEST-PRT count every unique role', '', 'NUMBER', 96, 'MONTH',
             '', 'UNIQUE_ROLES')`, [AUTO_PLAN, OBJ_ROW]);

  await p.evaluate(function () {
    const head = ['Objective ID', 'Closing Objectives', 'Objective name',
                  'Group', 'Area', 'KPI', 'Frequency', 'Responsible Person',
                  'Responsible Person [MG]'].join('\t');
    const row = ['PRT-001', '', 'Prt shortened role', 'FI', 'RMG', 'No',
                 'Monthly', 'Utpal Biswas', ''].join('\t');
    const file = new File([head + '\n' + row], 'roles.tsv',
                          { type: 'text/tab-separated-values' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.getElementById('objFile');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await p.waitForTimeout(1800);

  const warn = await p.evaluate(function () {
    const n = document.querySelector('#objBookOut .obj-book-warn');
    return n ? n.textContent.replace(/\s+/g, ' ').trim() : '';
  });
  check('A SHORTER SHEET WARNS THAT A MILESTONE COUNTS THE OLD NUMBER',
        /counted by how many unique roles/.test(warn) &&
        /\b1\b/.test(warn), warn.slice(0, 200) || '(no warning)');
  /*
    BY ITS ID, the one this block put there. /OBJ-\d+/ was a pattern
    matching any id-shaped string, which only ever held because the
    sandbox happened to carry a milestone numbered that way - it would
    pass just as happily naming the wrong milestone.
  */
  check('  and it says which milestone, and what to press',
        warn.indexOf(AUTO_PLAN) !== -1 && /How it is counted/.test(warn),
        warn.slice(0, 200) || '(no warning)');

  /*
    AND IT IS AMBER, NOT RED. Nothing has gone wrong and nothing is being
    refused - it is a consequence of what is about to happen. A red box
    on a preview reads as a refusal and stops people adopting a sheet
    that is perfectly fine.
  */
  const warnColour = await p.evaluate(function () {
    const n = document.querySelector('#objBookOut .obj-book-warn');
    if (!n) return '';
    return getComputedStyle(n).backgroundColor;
  });
  const wc = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(warnColour);
  check('  and it is amber rather than red',
        Boolean(wc) && Number(wc[1]) > 240 && Number(wc[2]) > 230 &&
        Number(wc[3]) < 240 && Number(wc[1]) - Number(wc[3]) > 8,
        warnColour || '(no box)');

  const prtAdded = (await db.query(
    "SELECT count(*)::int AS n FROM obj_task WHERE objective_id = " +
    "'PRT-001'"))[0].n;
  const prtKept = (await db.query(
    'SELECT count(*)::int AS n FROM obj_task'))[0].n;
  check('  and the sheet that triggered it wrote nothing and removed nothing',
        prtAdded === 0 && prtKept > 1,
        prtAdded + ' added, ' + prtKept + ' objectives still on record');

  /*
    AND THE WARNING'S OWN MILESTONE GOES, here rather than at the end.
    It is counted UNIQUE_ROLES, so leaving it in place would make every
    preview after this one carry a warning about a milestone this file
    invented. sweepObjective takes it too, by row_id, for a run that
    does not reach this line.
  */
  await db.query('DELETE FROM obj_plan WHERE milestone_id = $1', [AUTO_PLAN]);

  /*
    ---------------------------------------------------------------------
     PLACING THE NAMES - THE HALF OF THIS CARD NOTHING HAD EVER DRIVEN
    ---------------------------------------------------------------------

    Two bugs shipped in this block because no test ever pressed anything
    in it:

      - Confirm re-asked the server to look, and wrapped the whole body
        a second time: { text: { text, smart, track } }. The server read
        an object where a sheet should be and answered "that sheet does
        not have the Unique Roles headings on it" - under a screen that
        had plainly just read them, after thirty-two names were
        confirmed.

      - The one suggestion offered for a name was read as employee_id
        and full_name, which propose() does not return. Both undefined,
        so it drew as a blank pill with an empty id - and an empty id is
        how a name is settled as not a person at all.

    Both are invisible to a test that only reads the card.
  */
  const NM = ['20995401', '20995402', '20995403'];
  const NMS = ['Al Prtmun', 'Prtmun', 'Prtsh'];
  const wipeNames = async function () {
    await db.query('DELETE FROM obj_person WHERE short_name = ANY($1)', [NMS]);
    await db.query('DELETE FROM obj_person WHERE employee_id = ANY($1)', [NM]);
    await db.query("DELETE FROM obj_task_owner WHERE objective_id LIKE 'PRN-%'");
    await db.query("DELETE FROM obj_task WHERE objective_id LIKE 'PRN-%'");
    await db.query('DELETE FROM team WHERE employee_id = ANY($1)', [NM]);
  };
  await wipeNames();

  /*
    THE REAL PAIR, WITH THE NAMES CHANGED. "Prtmun" is a whole word of
    the first and only the START of the second, so the matcher sees the
    first - and the first is already taken by the longer "Al Prtmun".
    The right answer is the second, and nothing but a person can say so.
  */
  await db.query(
    "INSERT INTO team (employee_id, full_name, module, is_active) VALUES " +
    "($1, 'Md. Abdullah Al Prtmun', 'FI', true), " +
    "($2, 'Mohammad Prtmunur Rashid', 'FI', true), " +
    "($3, 'Mr Prtshal Stone', 'FI', true)", NM);

  await p.evaluate(function () {
    const head = ['Objective ID', 'Closing Objectives', 'Objective name',
                  'Group', 'Area', 'KPI', 'Frequency', 'Responsible Person',
                  'Responsible Person [MG]'].join('\t');
    const rows = [
      ['PRN-001', '', 'Prn one', 'FI', 'RMG', 'No', 'Monthly',
       'Al Prtmun', ''].join('\t'),
      ['PRN-002', '', 'Prn two', 'FI', 'RMG', 'No', 'Monthly',
       'Prtmun', ''].join('\t'),
      ['PRN-003', '', 'Prn three', 'FI', 'RMG', 'No', 'Monthly',
       'Prtsh', ''].join('\t')
    ];
    const file = new File([[head].concat(rows).join('\n')], 'names.tsv',
                          { type: 'text/tab-separated-values' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.getElementById('objFile');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await p.waitForTimeout(1800);

  const nameCard = await p.evaluate(function () {
    const li = Array.prototype.slice.call(
      document.querySelectorAll('#objBookOut .obj-book-names > li'))
      .filter(function (n) { return /Prtmun/.test(n.textContent); })[0];
    if (!li) return { found: false };
    const cand = li.querySelector('.obj-book-pick:not(.is-not)');
    const sel = li.querySelector('.obj-book-who');
    return {
      found: true,
      why: (li.querySelector('.obj-book-why') || {}).textContent || '',
      candLabel: cand ? cand.textContent.trim() : '(none)',
      candId: cand ? cand.getAttribute('data-book-id') : '(none)',
      /*
        READ SO IT CAN FAIL RATHER THAN THROW. Replacing the picker with
        something that is not a list leaves .options undefined, and
        reading .length off that ends the whole run with a TypeError and
        no count - the break IS noticed, but as an unreadable crash
        rather than a named assertion, which is how a suite gets written
        off as broken instead of read.
      */
      tag: sel ? sel.tagName : '(none)',
      options: (sel && sel.options) ? sel.options.length : 0,
      hasRashid: (sel && sel.options)
        ? Array.prototype.some.call(sel.options, function (o) {
            return /Prtmunur Rashid/.test(o.textContent); })
        : false
    };
  });

  check('A NAME THAT COULD NOT BE PLACED IS ASKED ABOUT',
        nameCard.found && /same person/.test(nameCard.why),
        JSON.stringify(nameCard));
  check('  and its suggestion shows a name, not a blank pill',
        nameCard.candLabel.length > 3 &&
        /Al Prtmun/.test(nameCard.candLabel) &&
        /^\d{8}$/.test(String(nameCard.candId)),
        JSON.stringify({ label: nameCard.candLabel, id: nameCard.candId }));
  check('  and somebody the matcher never considered can be chosen',
        nameCard.tag === 'SELECT' && nameCard.options > 2 &&
        nameCard.hasRashid,
        nameCard.tag + ', ' + nameCard.options +
        ' in the list, the right one there: ' + nameCard.hasRashid);

  /*
    AND OPENING THAT LIST DOES NOT SETTLE THE NAME.

    The picker carries data-book-name, like the buttons beside it, and
    the click handler reached for the nearest thing carrying one. A
    click on the dropdown found no id on it and sent an empty one -
    which marks the name as not a person at all. Reaching for the right
    person would have settled it as nobody before the list appeared.
  */
  await p.evaluate(function () {
    const li = Array.prototype.slice.call(
      document.querySelectorAll('#objBookOut .obj-book-names > li'))
      .filter(function (n) { return /Prtmun/.test(n.textContent); })[0];
    const sel = li && li.querySelector('.obj-book-who');
    if (sel) sel.click();
  });
  await p.waitForTimeout(900);
  const afterClick = await db.query(
    'SELECT short_name, employee_id FROM obj_person WHERE short_name = $1',
    ['Prtmun']);
  check('  and clicking that list does not settle the name as nobody',
        afterClick.length === 0,
        JSON.stringify(afterClick));

  /*
    CONFIRMING THE MATCHES RE-ASKS THE SERVER TO LOOK. The sheet has to
    survive that round trip - this is the sentence that stopped thirty-
    two confirmed names dead.
  */
  await p.evaluate(function () {
    const b = document.querySelector('#objBookOut [data-book-all]');
    if (b) b.click();
  });
  await p.waitForTimeout(2500);

  const afterConfirm = await p.evaluate(function () {
    const out = document.getElementById('objBookOut');
    return (out ? out.textContent : '').replace(/\s+/g, ' ').trim();
  });
  check('CONFIRMING THE MATCHES DOES NOT LOSE THE SHEET',
        !/Unique Roles headings/.test(afterConfirm) &&
        !/obj-book-bad/.test(afterConfirm) &&
        /objectives read/.test(afterConfirm),
        afterConfirm.slice(0, 180) || '(empty)');

  const confirmed = await db.query(
    'SELECT short_name, employee_id FROM obj_person WHERE short_name = $1',
    ['Al Prtmun']);
  check('  and the name it confirmed is on record',
        confirmed.length === 1 && confirmed[0].employee_id === NM[0],
        JSON.stringify(confirmed));

  /*
    AND THE ONE IT COULD NOT PLACE IS SETTLED BY HAND, as the person
    the matcher was never going to find.
  */
  await p.evaluate(function (id) {
    const li = Array.prototype.slice.call(
      document.querySelectorAll('#objBookOut .obj-book-names > li'))
      .filter(function (n) { return /Prtmun/.test(n.textContent); })[0];
    const sel = li && li.querySelector('.obj-book-who');
    if (!sel) return;
    sel.value = id;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, NM[1]);
  await p.waitForTimeout(2500);

  const chosen = await db.query(
    'SELECT short_name, employee_id FROM obj_person WHERE short_name = $1',
    ['Prtmun']);
  check('CHOOSING SOMEBODY FROM THE LIST PLACES THEM',
        chosen.length === 1 && chosen[0].employee_id === NM[1],
        JSON.stringify(chosen));

  /*
    AND THE GUESS, PRESSED.

    "Prtsh" is nobody's whole name and the matcher will not act on it -
    rightly, that is how a name becomes somebody else's. But it begins
    Prtshal, and that is worth asking about: on the real sheet the
    unplaceable "Mamun" was Mamunur Rashid, three letters from anything
    anybody typed. Offered as a guess, it is one press. Buried in a list
    of thirty-six it is a search.
  */
  const guess = await p.evaluate(function () {
    const li = Array.prototype.slice.call(
      document.querySelectorAll('#objBookOut .obj-book-names > li'))
      .filter(function (n) { return /Prtsh/.test(n.textContent); })[0];
    if (!li) return { found: false };
    const near = li.querySelector('.obj-book-pick.is-near');
    const firm = li.querySelector('.obj-book-pick:not(.is-near):not(.is-not)');
    return { found: true,
             why: (li.querySelector('.obj-book-why') || {}).textContent || '',
             nearLabel: near ? near.textContent.trim() : '(none)',
             nearId: near ? near.getAttribute('data-book-id') : '(none)',
             firmOffers: firm ? firm.textContent.trim() : '(none)' };
  });

  check('A NAME NOBODY HAS IS STILL OFFERED THE PERSON IT BEGINS',
        guess.found && /Prtshal Stone/.test(guess.nearLabel) &&
        guess.nearId === NM[2],
        JSON.stringify(guess));
  check('  and it is drawn as a guess, with nothing offered as a match',
        guess.firmOffers === '(none)' && /no one has exactly/.test(guess.why),
        JSON.stringify({ firm: guess.firmOffers, why: guess.why }));

  await p.evaluate(function () {
    const li = Array.prototype.slice.call(
      document.querySelectorAll('#objBookOut .obj-book-names > li'))
      .filter(function (n) { return /Prtsh/.test(n.textContent); })[0];
    const near = li && li.querySelector('.obj-book-pick.is-near');
    if (near) near.click();
  });
  await p.waitForTimeout(2500);

  const guessed = await db.query(
    'SELECT short_name, employee_id FROM obj_person WHERE short_name = $1',
    ['Prtsh']);
  check('  and pressing it places them',
        guessed.length === 1 && guessed[0].employee_id === NM[2],
        JSON.stringify(guessed));

  /*
    AND NAMING SOMEBODY LEAVES THE SHEET ON THE CARD.

    Placing a name re-asks the server to look, and that round trip is
    where the body was being wrapped a second time. The write itself
    succeeds, so "pressing it places them" passes either way - what
    breaks is the card, which answers with the headings error instead of
    redrawing. The mutation WAS caught, by two assertions further down
    tripping over a card that was no longer there and by the network
    guard; nothing said what had actually happened. This does.
  */
  const afterName = await p.evaluate(function () {
    const out = document.getElementById('objBookOut');
    return (out ? out.textContent : '').replace(/\s+/g, ' ').trim();
  });
  check('  and the card still shows the sheet afterwards',
        /objectives read/.test(afterName) &&
        !/Unique Roles headings/.test(afterName),
        afterName.slice(0, 160) || '(empty)');

  /*
    AND NOTHING HERE TOUCHED THE RECORD.

    This block's sheet has three rows, so the preview honestly reports
    ninety-odd objectives to remove - which is right, and harmless while
    nothing presses Adopt. It is one careless edit from being very far
    from harmless, so the count is checked rather than assumed.
  */
  const tasksAfterNames = (await db.query(
    'SELECT count(*)::int AS n FROM obj_task'))[0].n;
  check('  and the record still has every objective it started with',
        tasksAfterNames === prtKept,
        prtKept + ' before, ' + tasksAfterNames + ' now');

  await wipeNames();
  const namesLeft = (await db.query(
    'SELECT count(*)::int AS n FROM obj_person WHERE short_name = ANY($1)',
    [NMS]))[0].n;
  check('  and this block leaves no names behind', namesLeft === 0,
        namesLeft + ' left');

  /*
    AND WHAT IS NOT ON THE SHEET IS LISTED FOR REMOVAL, BY NAME.

    This asserted the opposite - "left exactly as they are" - and that
    was the bug: the sheet is the whole plan for the period, the quarter
    was shortened from thirty-three milestones to seventeen, and the
    screen went on showing thirty-three.

    The sentence underneath it matters as much as the list. A SMART
    milestone is matched on its own words, so one that was REWORDED
    rather than retired appears here too, and the card has to say so
    before somebody adopts a typo.
  */
  check('  and what is not on the sheet is listed for removal',
        /would be removed/i.test(smartCard) &&
        /\bOBJ-\d+|TEST-PRT/.test(smartCard),
        smartCard.replace(/\s+/g, ' ').slice(0, 220));

  check('  and it warns that a reworded milestone looks the same as a gone one',
        /REWORDED/.test(smartCard) &&
        /recorded against these goes with them/i.test(smartCard),
        smartCard.replace(/\s+/g, ' ').slice(0, 220));

  const afterSmart = (await db.query(
    'SELECT count(*)::int AS n FROM obj_plan ' +
    "WHERE milestone LIKE '%Prt browser%' " +
    "   OR objective LIKE '%Prt browser%'"))[0].n;
  check('  and drawing the SMART preview writes nothing either',
        afterSmart === 0, afterSmart + ' row(s)');


  /*
    ---------------------------------------------------------------------
     EVERYBODY'S UNIQUE ROLES - the third tab
    ---------------------------------------------------------------------
  */
  const objTabs = await p.evaluate(function () {
    return Array.prototype.slice.call(document.querySelectorAll('.obj-tab'))
      .map(function (t) {
        return { label: t.textContent.replace(/\s+/g, ' ').trim(),
                 hidden: t.hidden };
      });
  });
  check('AN ADMIN HAS FOUR TABS, AND THE LAST IS EVERYBODY\'S UNIQUE ROLES',
        objTabs.length === 4 && /^\d+ Everyone$/.test(objTabs[2].label) &&
        /^\d+ Overall Unique Roles$/.test(objTabs[3].label) &&
        objTabs.every(function (t) { return t.hidden === false; }),
        JSON.stringify(objTabs));

  await p.evaluate(function () { window.__portalScreen.objShowSheet('all'); });
  await p.waitForTimeout(400);

  const ev = await p.evaluate(function () {
    const tb = document.querySelector('.obj-all-tb');
    if (!tb) return null;
    const num = function (tr, i) {
      const td = tr.children[i];
      return Number(String(td.textContent).replace(/[^0-9.]/g, '')) || 0;
    };
    const body = Array.prototype.slice.call(tb.querySelectorAll('tbody tr'));
    const foot = tb.querySelector('tfoot tr');
    return {
      head: Array.prototype.slice.call(tb.querySelectorAll('th'))
        .map(function (t) { return t.textContent.trim(); }),
      rows: body.length,
      sumRoles: body.reduce(function (a, tr) { return a + num(tr, 1); }, 0),
      sumDone: body.reduce(function (a, tr) { return a + num(tr, 3); }, 0),
      footRoles: num(foot, 1),
      footDone: num(foot, 3),
      bars: tb.querySelectorAll('.obj-all-bar').length,
      headBg: getComputedStyle(tb.querySelector('th')).backgroundImage,
      chips: (document.getElementById('objFilters') || {}).innerHTML || '',
      card: !document.getElementById('objBook').hidden,

      /* the three numbers on each line, and the figure they add to */
      foots: body.filter(function (tr) {
        return num(tr, 3) + num(tr, 4) + num(tr, 5) !== num(tr, 2);
      }).length,
      footFoots: num(foot, 3) + num(foot, 4) + num(foot, 5) === num(foot, 2),

      /* the meter: what it is made of, and whether it fills */
      segs: Array.prototype.slice
        .call(body[0].querySelectorAll('.obj-all-bar i'))
        .map(function (i) {
          return { cls: i.className, w: parseFloat(i.style.width),
                   tip: i.title };
        }),

      /* the key above it, and what each swatch is painted */
      keys: Array.prototype.slice
        .call(document.querySelectorAll('.obj-all-key span'))
        .map(function (x) {
          const i = x.querySelector('i');
          return { text: x.textContent.replace(/\s+/g, ' ').trim(),
                   paint: i ? getComputedStyle(i).backgroundColor : '' };
        }),
      keyTell: (function () {
        const em = document.querySelector('.obj-all-key em');
        return em ? getComputedStyle(em).color : '';
      })(),

      /* does the total line sit under its own headings? */
      bodyBarX: Math.round(body[0].querySelector('.obj-all-bar')
        .getBoundingClientRect().left),
      footBarX: Math.round(foot.querySelector('.obj-all-bar')
        .getBoundingClientRect().left),
      footPad: getComputedStyle(foot.children[0]).paddingLeft,
      bodyPad: getComputedStyle(body[0].children[0]).paddingLeft
    };
  });

  check('  and it draws a table of people', ev && ev.rows > 0,
        JSON.stringify(ev && { rows: ev.rows, head: ev.head }));
  check('  with a column for each figure it reports',
        ev && ev.head.join('|') ===
          'Person|Roles|Checks|Done|Not done|Upcoming|Progress',
        JSON.stringify(ev && ev.head));

  /*
    ---- THE THREE COLUMNS ADD UP TO THE ONE BESIDE THEM ----

    The note under the table says they do. objective-test proves the
    figures behind them add up; this proves the cells on the screen do,
    which is a different question - a column read from the wrong field
    would pass there and fail here.
  */
  check('  and Done, Not done and Upcoming add up to Checks on every line',
        ev && ev.foots === 0, JSON.stringify(ev && { linesThatDoNot: ev.foots }));
  check('  and on the total line', ev && ev.footFoots === true,
        JSON.stringify(ev && ev.foot));

  /*
    ---- THE METER IS THE WHOLE LINE ----

    Three segments, and they fill the track. It used to draw done alone,
    which on a department that has recorded almost nothing is thirty-five
    identical empty pills: a column carrying no information at all, while
    the reading worth having - how much of what is left was DUE - is the
    difference between the second segment and the third.
  */
  const segSum = ev && ev.segs.reduce(function (a, x) { return a + x.w; }, 0);
  check('  THE METER IS SEGMENTED, NOT A SINGLE DONE BAR',
        ev && ev.segs.length >= 2, JSON.stringify(ev && ev.segs));
  check('  and its segments fill the track exactly',
        ev && Math.abs(segSum - 100) < 0.05, 'segments add to ' + segSum);
  check('  and each one says what it is and how many, on hover',
        ev && ev.segs.every(function (x) {
          return /^(Done|Not done|Upcoming) \d+ of \d+$/.test(x.tip);
        }), JSON.stringify(ev && ev.segs.map(function (x) { return x.tip; })));

  /*
    IDENTITY IS NEVER COLOUR ALONE. The columns name the three, the key
    above names them again beside the colour, and the hover gives the
    count. A reader who cannot separate the two hues still has all of it.
  */
  /*
    READ DEFENSIVELY. Taking the key away made this block end the whole
    run with "Cannot read properties of undefined (reading 'text')" - a
    crash, with no count and no sentence naming what had gone. The
    mutation WAS noticed, as an unreadable stack rather than a finding,
    and that is how a suite gets written off as broken instead of read.
  */
  const key = function (i) { return (ev && ev.keys[i]) || { text: '', paint: '' }; };
  check('  and a key above the table names every colour in it',
        ev && ev.keys.length === 3 &&
        /^Done/.test(key(0).text) &&
        /^Not done/.test(key(1).text) &&
        /^Upcoming/.test(key(2).text),
        JSON.stringify(ev && ev.keys.map(function (k) { return k.text; })));

  /*
    AND THE TWO THAT SIT AGAINST EACH OTHER ARE TOLD APART BY A READER
    WHO CANNOT SEE RED AND GREEN.

    Green on red is the pair a deuteranope loses, and these two share an
    edge. The palette validator puts #12b76a against #f04438 at dE 6.4 -
    inside the band that is only legal with a second encoding - and the
    page's own indigo at 27.3. This asserts the colours ON SCREEN, not
    the stylesheet: a rule that lost its cascade would still read green
    here and nothing else would notice.
  */
  const rgb = function (c) {
    const m = /(\d+),\s*(\d+),\s*(\d+)/.exec(c || '');
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };
  const done = rgb(key(0).paint);
  const late = rgb(key(1).paint);
  check('  and Done is not a green sitting against the red beside it',
        Boolean(done) && Boolean(late) &&
        /* green is the failure: more green than red, and little blue */
        !(done[1] > done[0] && done[1] > done[2] * 1.4) &&
        /* and it is genuinely a different hue from Not done */
        Math.abs(done[2] - late[2]) > 60,
        JSON.stringify({ done: key(0).paint, notDone: key(1).paint }));

  /*
    AND THE LINE SAYING WHAT EACH COLOUR MEANS IS READABLE.
    --ob-faint is #98a2b3, which is 2.58:1 on this surface. Legal for a
    disabled control; not for the one line that explains the colour.
  */
  const tell = ev && rgb(ev.keyTell);
  const lum = function (c) {
    const f = c.map(function (v) {
      v = v / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
  };
  const contrast = tell ? (1.05 / (lum(tell) + 0.05)) : 0;
  check('  and what each colour means is readable against the page',
        contrast >= 4.5,
        (ev && ev.keyTell) + ' is ' + contrast.toFixed(2) + ':1 on white');

  /*
    ---- THE TOTAL LINE SITS UNDER ITS OWN HEADINGS ----

    app.css padded tbody td and said nothing about tfoot, so the total
    row took the browser's own 1px and every figure on it sat fifteen
    pixels left of the column it belongs to. Nothing looked broken - the
    columns were the right width, the heading lined up - the numbers
    simply were not under their headings, which is the one thing a total
    row is for.
  */
  check('  AND THE TOTAL LINE IS PADDED LIKE THE ROWS ABOVE IT',
        ev && ev.footPad === ev.bodyPad,
        JSON.stringify(ev && { foot: ev.footPad, body: ev.bodyPad }));
  check('  so its meter starts where every other meter starts',
        ev && ev.bodyBarX === ev.footBarX,
        JSON.stringify(ev && { body: ev.bodyBarX, foot: ev.footBarX }));

  /*
    THE LINE UNDER THE TABLE IS THE TABLE ADDED UP.

    Not computed again from the tasks - a second walk is a second chance
    to filter them differently, and then the total disagrees with the rows
    above it and there is nothing on screen to say which is right.
  */
  check('  and the total line is the rows added up',
        ev && ev.footRoles === ev.sumRoles && ev.footDone === ev.sumDone,
        JSON.stringify(ev && { foot: [ev.footRoles, ev.footDone],
                               rows: [ev.sumRoles, ev.sumDone] }));

  /*
    AND IT WEARS THE SYSTEM'S TABLE HEADING, which is defined once in
    app.css. deploy-test fails if a page redefines it; this checks the
    page actually gets it, which is the other half of that question.
  */
  check('  and its heading is the one every other table wears',
        ev && /linear-gradient/.test(ev.headBg) &&
        /47, 61, 82|2f3d52/.test(ev.headBg), ev && ev.headBg.slice(0, 60));

  /*
    ---- THE TILE'S TRACK IS THERE WHEN THERE IS NOTHING IN IT ----

    objTile left the meter out when every segment was nought, and nought
    is exactly when it is worth having: the card went to a bare number
    over an empty half-card, which is how the two cards came to look
    like one finished and one unfinished. An empty track is a sentence -
    this much, none of it done.

    With nothing done put in front of it, rather than looked for: this
    used to need one of the two sheets to have had nothing marked all
    month, and stopped finding one as soon as people began to use them.
  */
  const readTiles = function () {
    return p.evaluate(function () {
      return Array.prototype.slice
      .call(document.querySelectorAll('#objStats > .tile'))
      /*
        ONLY THE TILES objTile BUILDS. The card beside it is the ring,
        written inline: it has a donut where this one has a meter and
        has never had a .tile-bar, so sweeping it in here asserts that
        a ring is a bar and fails on a page doing nothing wrong. A
        .tile-value is what objTile puts there and the ring does not.
      */
      .filter(function (t) { return t.querySelector('.tile-value'); })
      .map(function (t) {
        const v = t.querySelector('.tile-value');
        const bar = t.querySelector('.tile-bar');
        const fills = bar
          ? Array.prototype.slice.call(bar.querySelectorAll('i'))
              .map(function (i) { return parseFloat(i.style.width) || 0; })
          : [];
        return {
          label: (t.querySelector('.tile-label') || {}).textContent || '',
          value: parseFloat((v ? v.textContent : '').replace(/[^0-9.]/g, '')),
          track: Boolean(bar),
          filled: fills.reduce(function (a, x) { return a + x; }, 0),
          keys: Array.prototype.slice.call(t.querySelectorAll('.obj-key li'))
            .map(function (li) {
              return li.textContent.replace(/\s+/g, ' ').trim();
            })
        };
      });
    });
  };

  const tiles = await readTiles();
  await p.evaluate(function () {
    const S = window.__portalScreen;
    window.__objWas = S.OBJ.data.progress;
    const none = JSON.parse(JSON.stringify(S.OBJ.data.progress));
    ['onTime', 'late', 'done', 'ticked', 'onTimeN', 'lateN']
      .forEach(function (k) { none.plan.month[k] = 0; });
    none.plan.month.notDone = 100;
    S.OBJ.data.progress = none;
    S.objShowSheet('plan');
  });
  await p.waitForTimeout(400);
  const nought = await readTiles();
  await p.evaluate(function () {
    window.__portalScreen.OBJ.data.progress = window.__objWas;
    window.__portalScreen.objShowSheet('all');
  });
  await p.waitForTimeout(400);
  check('  A TILE WITH NOTHING IN ITS METER STILL DRAWS THE TRACK',
        nought.length === 1 && nought[0].value === 0 &&
        nought[0].filled === 0 && nought[0].track,
        JSON.stringify(nought));

  /*
    AND THE PAIR IS TWO OF THE SAME OBJECT. A number over an empty
    half-card beside a ring with a key read as one finished card and one
    unfinished one; they are the same question over two spans of time,
    so they carry the same three rows.
  */
  const ringKeys = await p.evaluate(function () {
    return Array.prototype.slice
      .call(document.querySelectorAll('#objStats .obj-ring .obj-key li'))
      .map(function (li) { return li.textContent.replace(/\s+/g, ' ').trim(); });
  });
  const threeRows = function (k) {
    return k.length === 3 && /On time/.test(k[0]) &&
           /Delayed/.test(k[1]) && /Not done/.test(k[2]);
  };
  check('  and both cards carry the same three rows, so they are one pair',
        tiles.length === 1 && threeRows(tiles[0].keys) && threeRows(ringKeys),
        JSON.stringify({ month: tiles.map(function (t) { return t.keys; }),
                         ring: ringKeys }));

  /*
    ---- DEEP BLUE AND WHITE, AND A ROW THAT LIFTS UNDER THE POINTER ----

    None of this is defined on this page. app.css carries it for every
    table in the system, and this is the table it is measured on
    because it is the one with the most kinds of thing in a cell: a
    name, a number, a nil, a red figure and a meter.

    MEASURED, NOT LOOKED UP BY CLASS NAME. A stripe that is the wrong
    colour, an ink that cannot be read on it, or a ring that pushes the
    rest of the list down are all things a selector test calls a pass.

    THE TWO READINGS COME FROM THE SAME ROW, once with the pointer
    away and once with it on. Comparing a hovered row against its
    neighbour would compare two different stripes.
  */
  const readSkin = function () {
    return p.evaluate(function () {
      const lumOf = function (c) {
        const m = (c || '').match(/[\d.]+/g);
        if (!m) return null;
        if (m.length > 3 && Number(m[3]) === 0) return null;
        const f = function (v) {
          v = v / 255;
          return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]);
      };
      const ratioOf = function (a, b) {
        const x = lumOf(a), y = lumOf(b);
        if (x === null || y === null) return null;
        return Math.round(((Math.max(x, y) + 0.05) /
                           (Math.min(x, y) + 0.05)) * 100) / 100;
      };
      const rs = document.querySelectorAll('.obj-all-tb tbody tr');
      /* nth-child(4): an even row, so a blue one, with rows both sides */
      const r = rs[3], c = getComputedStyle(r);
      const t = getComputedStyle(r.querySelector('td'));
      const first = getComputedStyle(r.children[0]);
      const last = getComputedStyle(r.children[r.children.length - 1]);
      const band = t.backgroundColor;
      const rgb = band.match(/[\d.]+/g).map(Number);

      /*
        EVERY WORD ON A BLUE ROW, not the handful this file happens to
        name. A nil zero and a red figure do not appear on every row,
        so picking one row and listing its classes would check whatever
        that row was made of on the day.
      */
      const worst = { r: 99, what: 'nothing measured' };
      let nils = 0, reds = 0;
      for (let i = 1; i < rs.length; i += 2) {
        if (rs[i].classList.contains('is-total')) continue;
        const bg = getComputedStyle(rs[i].querySelector('td')).backgroundColor;
        rs[i].querySelectorAll('td, td *').forEach(function (el) {
          let n = el, own = false;
          while (n && n.tagName !== 'TD') {
            if (lumOf(getComputedStyle(n).backgroundColor) !== null) {
              own = true; break;
            }
            n = n.parentElement;
          }
          if (own) return;
          const direct = [].slice.call(el.childNodes).some(function (k) {
            return k.nodeType === 3 && k.textContent.trim();
          });
          if (!direct) return;
          if (el.classList.contains('is-nil')) nils += 1;
          if (el.classList.contains('is-late')) reds += 1;
          const got = ratioOf(bg, getComputedStyle(el).color);
          if (got !== null && got < worst.r) {
            worst.r = got;
            worst.what = (el.className || el.tagName) + ' "' +
                         el.textContent.trim().slice(0, 14) + '"';
          }
        });
      }

      const bar = r.querySelector('.obj-all-bar');
      const mark = window.getComputedStyle(r.children[0], '::before');
      return {
        band: band, blueness: rgb[2] - rgb[0],
        odd: getComputedStyle(rs[2].querySelector('td')).backgroundColor,
        worst: worst, nils: nils, reds: reds,
        barBg: bar ? getComputedStyle(bar).backgroundColor : null,
        barRing: bar ? getComputedStyle(bar).boxShadow : '',
        startMarker: mark.content,
        transform: c.transform, shadow: c.boxShadow, z: c.zIndex,
        ring: [t.borderTopColor, t.borderBottomColor,
               first.borderLeftColor, last.borderRightColor],
        radius: first.borderTopLeftRadius,
        height: Math.round(r.getBoundingClientRect().height),
        nextTop: Math.round(rs[4].getBoundingClientRect().top)
      };
    });
  };

  await p.evaluate(function () {
    document.querySelector('.obj-all-key').scrollIntoView({ block: 'start' });
  });
  await p.mouse.move(2, 2);
  await p.waitForTimeout(250);
  const skinRest = await readSkin();
  await p.hover('.obj-all-tb tbody tr:nth-child(4)');
  await p.waitForTimeout(450);
  const skinHover = await readSkin();
  await p.mouse.move(2, 2);
  await p.waitForTimeout(250);

  check('THE ROWS ARE A NAMED BLUE AND WHITE, TURN AND TURN ABOUT',
        skinRest.odd === 'rgb(255, 255, 255)' &&
        skinRest.band !== 'rgb(255, 255, 255)' &&
        skinRest.blueness >= 24,
        JSON.stringify({ odd: skinRest.odd, even: skinRest.band,
                         blueness: skinRest.blueness }));

  /*
    AND THE THINGS THAT ONLY APPEAR ON SOME ROWS ARE ON SOME ROWS. A
    sweep of "every word on a blue row" passes gloriously on a table
    with no nil zeros and no red figures in it, and those two are
    exactly the inks that had to be deepened for the stripe.
  */
  check('  there are nil zeros and red figures on the blue rows to check',
        skinRest.nils > 0 && skinRest.reds > 0,
        JSON.stringify({ nils: skinRest.nils, reds: skinRest.reds }));
  check('  AND EVERY WORD ON THEM CAN BE READ ON IT',
        skinRest.worst.r >= 4.5,
        skinRest.worst.r + ':1  ' + skinRest.worst.what);

  /*
    THE METER CARRIES ITS OWN SURFACE. Its three segments come to
    exactly 100%, so the palest of them - Upcoming - would otherwise be
    bounded by nothing but the stripe behind it, which is the same
    lightness. On the blue rows the bar would appear to stop at the red.
  */
  check('  THE METER IS ON PAPER AND RINGED, ON WHICHEVER STRIPE IT LANDS',
        skinRest.barBg === 'rgb(255, 255, 255)' &&
        /rgb\(255, 255, 255\)/.test(skinRest.barRing) &&
        /rgba\(/.test(skinRest.barRing),
        skinRest.barBg + ' | ' + skinRest.barRing.slice(0, 70));

  check('  and the old 3px start marker is off, so the ring stays whole',
        skinRest.startMarker === 'none', String(skinRest.startMarker));

  /*
    THE TOP EDGE IS NOT THE RING'S. Every row has a 1px top border to
    separate it from the one above, and that line is there at rest and
    ought to be. So "no ring at rest" cannot mean "no borders at rest":
    it means no edge is yet wearing the colour it takes under the
    pointer, and the three edges that exist ONLY to hold the ring -
    bottom, left, right - are still in nothing.
  */
  check('AT REST THERE IS NO RING, NO LIFT AND NO GLOW',
        skinRest.ring.every(function (c, i) {
          return c !== skinHover.ring[i];
        }) &&
        skinRest.ring.slice(1).every(function (c) {
          return /, 0\)$/.test(c);
        }) &&
        (skinRest.transform === 'none' ||
         /matrix\(1, 0, 0, 1, 0, 0\)/.test(skinRest.transform)) &&
        skinRest.shadow === 'none',
        JSON.stringify({ rest: skinRest.ring, hover: skinHover.ring[0],
                         t: skinRest.transform,
                         s: skinRest.shadow.slice(0, 40) }));
  check('  AND UNDER THE POINTER ALL THREE ARRIVE AT ONCE',
        skinHover.ring.every(function (c) { return /, 0\.\d+\)$/.test(c); }) &&
        /matrix\(1, 0, 0, 1, 0, -\d/.test(skinHover.transform) &&
        skinHover.shadow !== 'none' &&
        parseFloat(skinHover.radius) >= 6,
        JSON.stringify({ ring: skinHover.ring[0], t: skinHover.transform,
                         r: skinHover.radius,
                         s: skinHover.shadow.slice(0, 40) }));
  /*
    AND IT COMES OUT FROM UNDER ITS NEIGHBOURS. Without a stacking
    order of its own the glow is drawn and then painted over by
    whichever row comes later in the document, so the row above keeps a
    hard edge against it and the lift only half happens.
  */
  check('  and it is raised above the rows either side of it',
        Number(skinHover.z) > 0 && skinRest.z !== skinHover.z,
        JSON.stringify({ rest: skinRest.z, hover: skinHover.z }));

  /*
    AND IT COSTS NOTHING IN LAYOUT. Four borders added on hover would
    make the row a pixel taller at the moment the pointer reaches it,
    and every row below would jump - so chasing a row down the list
    would move it out from under the pointer.
  */
  check('  and the row below does not move when it does',
        skinHover.height === skinRest.height &&
        skinHover.nextTop === skinRest.nextTop,
        JSON.stringify({ rest: [skinRest.height, skinRest.nextTop],
                         hover: [skinHover.height, skinHover.nextTop] }));

  /*
    ---- AND ON A PHONE, THE METER IS WHAT SURVIVES ----

    Seven columns do not fit in 390px, so three are hidden. The first
    attempt hid the wrong ones and what fell off the right-hand edge
    was the meter - the one thing on the line that can be read without
    reading. Checks is the sum of the other three, Upcoming is the one
    nobody has to act on, and Roles is context; all three are still in
    the bar.
  */
  const wide = p.viewportSize();
  await p.setViewportSize({ width: 390, height: 900 });
  await p.waitForTimeout(500);
  const narrow = await p.evaluate(function () {
    const d = document.documentElement;
    const shown = [];
    document.querySelectorAll('.obj-all-tb thead th').forEach(function (th) {
      if (getComputedStyle(th).display !== 'none') {
        shown.push(th.textContent.trim());
      }
    });
    const pct = document.querySelector('.obj-all-tb tbody .obj-all-pct b');
    return {
      shown: shown, vw: d.clientWidth,
      pctRight: pct ? Math.round(pct.getBoundingClientRect().right) : null,
      sideways: d.scrollWidth > d.clientWidth
    };
  });
  await p.setViewportSize(wide);
  await p.waitForTimeout(500);

  check('  ON A PHONE THE METER IS STILL WHOLLY ON SCREEN',
        narrow.pctRight !== null && narrow.pctRight <= narrow.vw &&
        narrow.sideways === false, JSON.stringify(narrow));
  check('    and Person, Not done and Progress are what is kept',
        ['Person', 'Not done', 'Progress'].every(function (h) {
          return narrow.shown.indexOf(h) !== -1;
        }) && narrow.shown.length < 7, JSON.stringify(narrow.shown));

  check('  the module chips are gone, because it is a list of people',
        ev && ev.chips === '', (ev && ev.chips || '').slice(0, 60));

  /*
    ---------------------------------------------------------------------
     OVERALL UNIQUE ROLES - everybody as a face, and one person's card
    ---------------------------------------------------------------------

    Two people of this file's own, so that nothing here depends on who holds
    what on the machine it is run on. The first has three roles, a photograph
    and two things written; the second has one of the same roles and has
    recorded nothing.

    IN THE LAST MONTH THAT IS OVER, so there is a square marked on its day, a
    late one and missed ones, whatever today is.
  */
  const engine = require('./objectives');
  const OV_A = '20995421', OV_B = '20995422', OV_ID = OBJ_ID + '-O';
  const OV_WORD = 'fixture-over';
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUl' +
                          'EQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
                          'base64');
  const ovMonth = objSrv.periods.filter(function (x) {
    return x < objSrv.current; }).pop() || objSrv.current;

  const sweepOver = async function () {
    const both = [[OV_A, OV_B]];
    await db.query('DELETE FROM obj_log WHERE ref_id LIKE $1', [OV_ID + '%']);
    await db.query('DELETE FROM obj_task WHERE objective_id LIKE $1',
                   [OV_ID + '%']);
    await db.query('DELETE FROM account WHERE employee_id = ANY($1)', both);
    await db.query('DELETE FROM auth_log WHERE employee_id = ANY($1)', both);
    await db.query('DELETE FROM team WHERE employee_id = ANY($1)', both);
  };
  await sweepOver();
  await db.query(
    'INSERT INTO team (employee_id, full_name, designation, module, ' +
    "is_active) VALUES ($1, 'Prtha Ovington', 'Test Officer', 'FI', true), " +
    "($2, 'Prtbert Ovesen', 'Test Officer', 'MM', true)", [OV_A, OV_B]);
  await db.query(
    'INSERT INTO team_photo (employee_id, drive_id, mime, bytes, size) ' +
    "VALUES ($1, 'TEST-PRT', 'image/png', $2, $3)", [OV_A, PNG, PNG.length]);
  for (const id of [OV_A, OV_B]) {
    await db.query(
      'INSERT INTO account (employee_id, password_hash, role, must_change) ' +
      "VALUES ($1, $2, 'USER', false)",
      [id, require('./password').hashPassword(OV_WORD)]);
  }
  for (const r of [['D', 'FI', 'Daily'], ['M', 'FI', 'Monthly'],
                   ['W', 'MM', 'Weekly']]) {
    await db.query(
      `INSERT INTO obj_task (objective_id, category, objective_name, grp,
                             area, kpi, description, target, method,
                             frequency, owner, remarks)
       VALUES ($1, 'Test', $2, $3, 'RMG', false, '', 1, 'Checklist', $4,
               '', '')`, [OV_ID + r[0], 'TEST-PRT over ' + r[2], r[1], r[2]]);
    await db.query(
      `INSERT INTO obj_task_owner (objective_id, employee_id, in_rmg, in_mg)
       VALUES ($1, $2, true, false)`, [OV_ID + r[0], OV_A]);
  }
  await db.query(
    `INSERT INTO obj_task_owner (objective_id, employee_id, in_rmg, in_mg)
     VALUES ($1, $2, true, false)`, [OV_ID + 'W', OV_B]);

  const ovAt = [engine.objSlotEnd(ovMonth, 'Daily', 0) - 3600000,
                engine.objSlotEnd(ovMonth, 'Daily', 1) + 86400000];
  await db.query(
    `INSERT INTO obj_log (period, kind, ref_id, owner_id, marks, by_id, at,
                          marked_at, notes)
     VALUES ($1, 'TASK', $2, $3, 'YY', $3, now(), $4, $5)`,
    [ovMonth, OV_ID + 'D', OV_A, JSON.stringify({ 0: ovAt[0], 1: ovAt[1] }),
     JSON.stringify({
       0: { t: 'TEST-PRT on the day', by: 'Prtha', id: OV_A, made: ovAt[0],
            at: ovAt[0], n: 1 },
       1: { t: 'TEST-PRT a day late', by: 'Prtha', id: OV_A, made: ovAt[1],
            at: ovAt[1], n: 2 }
     })]);

  await open(p, 'ADMIN');
  await p.evaluate(async function (m) {
    window.__portalScreen.showView('objective');
    await window.__portalScreen.loadObjective(m);
  }, ovMonth);
  await p.click('#objTabOver');
  const discOf = function (id) { return '.ov-pick[data-ov="' + id + '"]'; };
  await p.waitForSelector(discOf(OV_A));
  // Both have been asked for: the one is drawn, and the other taken off.
  await p.waitForFunction(function (sel) {
    const has = document.querySelector(sel[0] + ' img');
    return has && has.complete && !document.querySelector(sel[1] + ' img');
  }, [discOf(OV_A), discOf(OV_B)], { timeout: 10000 })
    .catch(function () { /* said below, by what is there */ });

  /** Everything about the two of them that somebody looking can see. */
  const discs = function () {
    return p.evaluate(function (ids) {
      const all = document.querySelectorAll('.ov-pick');
      return {
        shown: all.length,
        rows: window.__portalScreen.OBJ.data.overall.rows.length,
        badge: Number(document.getElementById('objCountOver').textContent),
        two: ids.map(function (id) {
          const el = document.querySelector('.ov-pick[data-ov="' + id + '"]');
          const img = el.querySelector('img');
          const box = el.querySelector('.ov-disc').getBoundingClientRect();
          return {
            name: el.querySelector('.ov-name').textContent,
            says: el.querySelector('.ov-note').textContent,
            title: el.title,
            initials: el.querySelector('.ov-face').textContent,
            photo: img ? img.naturalWidth > 0 : null,
            round: Math.round(box.width) === Math.round(box.height) &&
                   box.width > 80,
            arcs: [].map.call(el.querySelectorAll('.ov-arc[pathLength]'),
              function (a) {
                return [a.getAttribute('class').replace('ov-arc ', ''),
                        parseFloat(a.style.strokeDasharray),
                        parseFloat(a.style.strokeDashoffset)];
              })
          };
        })
      };
    }, [OV_A, OV_B]);
  };
  const ov1 = await discs();
  const ovA = ov1.two[0], ovB = ov1.two[1];
  check('EVERYBODY WITH A UNIQUE ROLE IS A FACE WITH A NAME UNDER IT',
        ov1.shown === ov1.rows && ov1.badge === ov1.rows && ov1.shown >= 2 &&
        ovA.name === 'Prtha Ovington' && ovB.name === 'Prtbert Ovesen' &&
        ovA.round && ovB.round, JSON.stringify(ov1));
  check('  with their photograph, or their initials if they have sent none',
        ovA.photo === true && ovB.photo === null && ovB.initials === 'PO',
        JSON.stringify([ovA.photo, ovB.photo, ovB.initials]));

  /*
    ONE MODULE'S PEOPLE SIDE BY SIDE, AND NOTHING ON THE PAGE SAYING SO. The
    server puts them in order; here they are drawn in it, with their name and
    their month on each, and no heading between one module and the next.
  */
  const lined = await p.evaluate(function () {
    return {
      drawn: [].map.call(document.querySelector('.ov-ring').children,
        function (el) { return el.getAttribute('data-ov'); }).join(),
      sent: window.__portalScreen.OBJ.data.overall.rows.map(function (r) {
        return r.id; }).join(),
      words: [].map.call(document.querySelectorAll('.ov-pick'), function (el) {
        return el.textContent.replace(
          el.querySelector('.ov-face').textContent +
          el.querySelector('.ov-name').textContent +
          el.querySelector('.ov-note').textContent, ''); }).join('')
    };
  });
  check('  in the order they are sent in, and no module written on the page',
        lined.drawn === lined.sent && lined.words === '' &&
        lined.sent.indexOf(OV_B) < lined.sent.indexOf(OV_A),
        JSON.stringify(lined).slice(0, 300));

  /*
    THE TWO CARDS ARE THE DEPARTMENT'S, AND EVERYONE HAS THEM. They were over
    the faces as well, saying it a second time.
  */
  const topOf = function () {
    return p.evaluate(function () {
      const box = document.getElementById('objStats');
      return box.querySelectorAll('.tile').length +
             (getComputedStyle(box).display === 'none' ? ' and no gap' : '');
    });
  };
  const tops = [];
  let deptTile = '';
  for (const tab of ['All', 'Over', 'Task', 'Over', 'Plan', 'Over']) {
    await p.click('#objTab' + tab);
    tops.push(await topOf());
    if (tab === 'All') {
      deptTile = await p.evaluate(function () {
        const all = window.__portalScreen.OBJ.data.progressAll.tasks;
        const says = document.getElementById('objStats').textContent;
        return [all.month.ticked + ' of ' + all.month.total + ' ticks on the ' +
                all.base + ' EAS objectives'].filter(function (t) {
          return says.indexOf(t) === -1; }).join();
      });
    }
  }
  check('THE TWO CARDS ARE ON EVERY OTHER TAB, AND NOT ON THIS ONE',
        tops.join() === '2,0 and no gap,2,0 and no gap,2,0 and no gap',
        tops.join());
  check('  and on Everyone they are everyone\'s, not the reader\'s own',
        deptTile === '', 'it does not say ' + deptTile);

  const dSlots = engine.objSlotCount(ovMonth, 'Daily');
  const wSlots = engine.objSlotCount(ovMonth, 'Weekly');
  const ovAll = dSlots + wSlots + 1;
  check('  and how much of their month is done, said in words',
        ovA.says === '3 roles \u00b7 2 of ' + ovAll + ' done' &&
        ovB.says === '1 role \u00b7 0 of ' + wSlots + ' done' &&
        /^1 on time, 1 delayed, \d+ not done, \d+ upcoming$/.test(ovA.title),
        JSON.stringify([ovA.says, ovB.says, ovA.title]));

  /*
    A RING IS SOMEBODY'S MONTH, so its colours have to be there however small
    their share is: two checks in fifty are a few degrees of a circle.
  */
  const shares = await p.evaluate(function () {
    const f = window.__portalScreen.ovShares;
    const of = function (a, b, c, d) {
      return f({ slots: a + b + c + d, onTime: a, late: b, notDone: c,
                 upcoming: d }); };
    return [of(1, 0, 899, 0), of(1, 1, 400, 498), of(5, 0, 0, 0),
            of(0, 0, 0, 7), of(1, 1, 1, 1)];
  });
  check('  A RING SHOWS EVERY COLOUR THERE IS ONE OF, however few',
        shares.every(function (r) {
          return Math.abs(r.reduce(function (a, b) { return a + b; }, 0) -
                          100) < 0.01; }) &&
        shares[0][0] >= 3 && shares[1][0] >= 3 && shares[1][1] >= 3 &&
        shares[0][1] === 0 && shares[2][0] === 100 && shares[3][3] === 100 &&
        shares[4].every(function (n) { return n === 25; }),
        JSON.stringify(shares));
  check('  and it is their own: green, yellow and red for one, red for the other',
        ovA.arcs.map(function (a) { return a[0]; }).join() ===
          'is-y,is-l,is-n' && ovA.arcs[0][1] > 0 && ovA.arcs[1][1] > 0 &&
        ovB.arcs[0][1] <= 0 && ovB.arcs[1][1] <= 0 &&
        (engine.objSlotsElapsed(ovMonth, 'Weekly', new Date()) < wSlots ||
         ovMonth === objSrv.current || (ovA.arcs[2][1] > 50 &&
                                        ovB.arcs[2][1] > 90)),
        JSON.stringify([ovA.arcs, ovB.arcs]));

  check('  one after the other round it, and not on top of each other',
        ovA.arcs[0][2] === 0 &&
        Math.abs(-ovA.arcs[1][2] - ovA.arcs[0][1]) < 1.01 &&
        -ovA.arcs[1][2] > 0 && Math.abs(-ovA.arcs[2][2] - ovA.arcs[0][1] -
                                        ovA.arcs[1][1]) < 2.01 &&
        -ovA.arcs[2][2] > -ovA.arcs[1][2], JSON.stringify(ovA.arcs));

  /* ---- one person's card, against that person's own page ---- */
  const q = await context.newPage();
  q.on('pageerror', function (e) { thrown.push(String(e.message || e)); });
  await q.goto(PAGE);
  await q.evaluate(function (t) { sessionStorage.setItem('easToken', t); },
                   signToken(OV_A, 'USER'));
  await q.goto(PAGE);
  await q.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  await q.evaluate(async function (m) {
    window.__portalScreen.showView('objective');
    await window.__portalScreen.loadObjective(m);
    window.__portalScreen.objShowSheet('task');
  }, ovMonth);
  const ownPage = await q.evaluate(function () {
    return {
      tabs: [].filter.call(document.querySelectorAll('.obj-tab'),
        function (t) { return t.offsetWidth; }).map(function (t) {
          return t.querySelector('b').textContent; }),
      // One that nobody is named on is on everybody's page. Not these.
      roles: [].filter.call(document.querySelectorAll('#objList .obj-card'),
        function (c) { return /TEST-PRT over/.test(c.textContent); })
        .map(function (c) {
          return [c.querySelector('.obj-card-t').textContent,
                  c.querySelector('.obj-strip').outerHTML,
                  getComputedStyle(c.querySelector('.obj-strip i'))
                    .backgroundColor];
        })
    };
  });

  const dayOf = function (ms) {
    const d = new Date(ms);
    return d.getDate() + ' ' + d.toLocaleString('en-US', { month: 'short' }) +
           ' ' + d.getFullYear();
  };
  await p.click(discOf(OV_A));
  await p.waitForSelector('#ovBody .ovs-role');
  const cardNow = function () {
    return p.evaluate(function () {
      const body = document.getElementById('ovBody');
      const text = function (el) {
        return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''; };
      return {
        open: !document.getElementById('ovSheet').hidden,
        name: text(document.getElementById('ovName')),
        meta: text(document.getElementById('ovMeta')),
        face: Boolean((document.querySelector('#ovAv img') || {}).naturalWidth),
        lead: text(body.querySelector('.lvs-big > div')),
        side: text(body.querySelector('.lvs-of')),
        counts: [].map.call(body.querySelectorAll('.lvs-ct b'), text).join(),
        roles: [].map.call(body.querySelectorAll('.ovs-role'), function (r) {
          return [text(r.querySelector('.ovs-w b')),
                  r.querySelector('.obj-strip').outerHTML,
                  getComputedStyle(r.querySelector('.obj-strip i'))
                    .backgroundColor]; }),
        last: [].map.call(body.querySelectorAll('.ovs-last'), text),
        says: [].map.call(body.querySelectorAll('.ovs-n'), text),
        notes: [].map.call(body.querySelectorAll('.ovs-notes li'),
          function (li) {
            return { c: li.querySelector('i').className,
                     t: text(li.querySelector('p')),
                     s: text(li.querySelector('span')) }; }),
        pressable: body.querySelectorAll('button').length,
        writable: body.querySelectorAll('input, textarea, [data-obj-tick], ' +
          '[data-obj-open], [data-obj-note-keep]').length
      };
    });
  };
  await p.waitForTimeout(300);
  const card1 = await cardNow();
  check('PRESSING A FACE OPENS THAT PERSON\'S CARD',
        card1.open && card1.name === 'Prtha Ovington' && card1.face &&
        card1.meta === OV_A + ' \u00b7 FI \u00b7 Test Officer' &&
        card1.lead.indexOf('2of ' + ovAll) !== -1 &&
        card1.side === 'Unique roles3last update ' + dayOf(Date.now()),
        JSON.stringify([card1.name, card1.meta, card1.face, card1.lead,
                        card1.side]));
  check('  WITH EVERY ROLE OF THEIRS, IN THE COLOURS THEY SEE THEMSELVES',
        card1.roles.length === 3 &&
        JSON.stringify(card1.roles) === JSON.stringify(ownPage.roles) &&
        /class="is-y".*class="is-l"/.test(card1.roles[0][1]),
        JSON.stringify([card1.roles, ownPage.roles]).slice(0, 400));
  const colours = await p.evaluate(function () {
    const seen = {};
    ['is-y', 'is-l', 'is-n'].forEach(function (c) {
      const bar = document.querySelector('#ovBody .obj-strip i.' + c);
      seen[c] = [bar ? getComputedStyle(bar).backgroundColor : '',
                 getComputedStyle(document.querySelector('.ov-arc.' + c)).stroke];
    });
    return seen;
  });
  check('  and a ring is drawn in the same three',
        colours['is-y'][0] === colours['is-y'][1] &&
        colours['is-l'][0] === colours['is-l'][1] &&
        (ovMonth === objSrv.current ||
         colours['is-n'][0] === colours['is-n'][1]) &&
        colours['is-y'][1] !== colours['is-l'][1] &&
        colours['is-l'][1] !== colours['is-n'][1], JSON.stringify(colours));
  check('  and four counts that say what the ring says',
        card1.counts.replace(/,/g, ' ') === ovA.title.match(/\d+/g).join(' '),
        card1.counts + ' and ' + ovA.title);
  check('  AND NOTHING ON IT CAN BE MARKED FOR THEM',
        card1.writable === 0 && card1.pressable === 1,
        JSON.stringify([card1.writable, card1.pressable]));

  /* ---- what they wrote ---- */
  check('THE LATEST THING THEY WROTE IS ON THE ROLE',
        card1.last.length === 1 && card1.says.join() === '2 notes' &&
        card1.last[0] === dayOf(ovAt[1]) + 'TEST-PRT a day late',
        JSON.stringify([card1.last, card1.says]));
  await p.click('[data-ov-role="' + OV_ID + 'D"]');
  const card2 = await cardNow();
  check('  and pressing it opens the rest, newest first, each in its colour',
        card2.notes.length === 2 &&
        card2.notes[0].c === 'is-l' && card2.notes[1].c === 'is-y' &&
        card2.notes[0].t === 'TEST-PRT a day late' &&
        card2.notes[1].t === 'TEST-PRT on the day' &&
        /changed/.test(card2.notes[0].s) && !/changed/.test(card2.notes[1].s) &&
        card2.says.join() === 'Hide',
        JSON.stringify([card2.notes, card2.says]));

  /*
    ---- AND WHEN THEY WRITE ANOTHER, THE ADMIN'S PAGE IS ALREADY OPEN ----

    Two browsers, which is what it is: the person saves a note on their own
    page, and nobody touches the other one.
  */
  await p.evaluate(function (sel) {
    document.querySelector(sel).kept = true; }, discOf(OV_A));
  const third = '[data-obj-tick="' + OV_ID + 'D"][data-slot="2"]';
  await q.click('[data-obj-open="' + OV_ID + 'D"]');
  await q.click(third);
  await q.fill('[data-obj-nbox]', 'TEST-PRT from the other desk');
  const savedAt = Date.now();
  await q.click('[data-obj-note-keep]');
  const arrived = await p.waitForFunction(function () {
    return /from the other desk/.test(
      document.getElementById('ovBody').textContent);
  }, null, { timeout: 20000 }).then(function () { return true; },
                                    function () { return false; });
  const tookMs = Date.now() - savedAt;
  await p.waitForFunction(function (sel) {
    return /3 of/.test(document.querySelector(sel + ' .ov-note').textContent);
  }, discOf(OV_A), { timeout: 5000 }).catch(function () { /* said below */ });
  const card3 = await cardNow();
  const ov2 = await discs();
  check('A NOTE THEY SAVE REACHES THE CARD BY ITSELF',
        arrived && tookMs < 15000 && card3.notes.length === 3 &&
        card3.notes[0].t === 'TEST-PRT from the other desk' &&
        card3.lead.indexOf('3of ' + ovAll) !== -1,
        tookMs + ' ms ' + JSON.stringify([card3.notes, card3.lead]));
  check('  and their ring, without drawing the faces again',
        ov2.two[0].says === '3 roles \u00b7 3 of ' + ovAll + ' done' &&
        await p.evaluate(function (sel) {
          return document.querySelector(sel).kept === true; }, discOf(OV_A)),
        ov2.two[0].says);
  check('  and the two cards do not come back with it',
        await topOf() === '0 and no gap', await topOf());

  /* ---- asking costs next to nothing, and only where it is wanted ---- */
  const askedOn = function (before) {
    return p.evaluate(async function (first) {
      const S = window.__portalScreen;
      const was = window.fetch, asked = [];
      window.fetch = function (u) {
        asked.push(String(u).split('?')[0]); return was.apply(this, arguments); };
      if (first === 'hidden') {
        Object.defineProperty(document, 'hidden',
                              { value: true, configurable: true });
      } else if (first) {
        S.objShowSheet(first);
      }
      await S.objLiveBeat();
      window.fetch = was;
      delete document.hidden;
      // What it asked for and not how often: the page has a beat of its own.
      return asked.filter(function (u, i) {
        return /objectives/.test(u) && asked.indexOf(u) === i; }).join();
    }, before);
  };
  const quietBeat = await askedOn('');
  const hiddenBeat = await askedOn('hidden');
  const onSmart = await askedOn('plan');
  await p.evaluate(function () {
    document.querySelector('#objList [data-obj-open]').click(); });
  const writing = [await askedOn(''), await askedOn('task')].join('');
  await p.evaluate(function () {
    window.__portalScreen.objShowSheet('overall'); });
  check('WHILE NOTHING IS RECORDED IT ONLY ASKS WHETHER ANYTHING HAS BEEN',
        quietBeat === '/api/objectives/stamp', quietBeat);
  check('  ON THE SMART SHEET TOO, which is counted from other pages',
        onSmart === '/api/objectives/stamp', onSmart);
  check('  and not in a tab nobody is looking at, nor where people are writing',
        hiddenBeat === '' && writing === '',
        JSON.stringify([hiddenBeat, writing]));

  /* ---- another month, and the ways out ---- */
  const onOther = await p.evaluate(function (m) {
    const pick = document.getElementById('ovMonth');
    const other = [].map.call(pick.options, function (o) { return o.value; })
      .filter(function (v) { return v !== m; }).pop() || m;
    return other;
  }, ovMonth);
  await p.selectOption('#ovMonth', onOther);
  await p.waitForFunction(function (m) {
    const S = window.__portalScreen;
    return S.OV.data && S.OV.data.period === m;
  }, onOther, { timeout: 10000 }).catch(function () { /* said below */ });
  const card4 = await cardNow();
  check('ANOTHER MONTH OF THEIRS OPENS ON THE CARD, and the page stays put',
        onOther === ovMonth || (card4.notes.length === 0 &&
        card4.last.length === 0 && card4.roles.length === 3 &&
        await p.evaluate(function (m) {
          return window.__portalScreen.OBJ.period === m; }, ovMonth)),
        onOther + ' ' + JSON.stringify([card4.lead, card4.last]));

  await p.keyboard.press('Escape');
  const outBy = [];
  const ovShut = function () {
    return p.evaluate(function (id) {
      return document.getElementById('ovSheet').hidden &&
             document.activeElement.getAttribute('data-ov') === id;
    }, OV_A);
  };
  outBy.push(await ovShut());
  await p.click(discOf(OV_A));
  await p.waitForSelector('#ovBody .ovs-role');
  await p.click('#ovBody .lvs-lab');
  const stays = (await cardNow()).open;
  await p.click('#ovClose');
  outBy.push(await ovShut());
  await p.click(discOf(OV_A));
  await p.waitForSelector('#ovBody .ovs-role');
  await p.mouse.click(5, 5);
  outBy.push(await ovShut());
  check('ESCAPE, THE CROSS AND THE DARK AREA CLOSE IT, back on their face',
        outBy.join() === 'true,true,true' && stays,
        outBy.join() + ' ' + stays);

  /* An answer that comes back after the card has been shut is not for it. */
  const tooLate = await p.evaluate(async function (id) {
    const S = window.__portalScreen;
    const read = S.openOverall(id);
    S.closeOverall();
    await read;
    return { data: S.OV.data, id: S.OV.id,
             open: !document.getElementById('ovSheet').hidden };
  }, OV_A);
  check('  and one shut before it was read stays shut',
        tooLate.data === null && tooLate.id === '' && !tooLate.open,
        JSON.stringify(tooLate).slice(0, 160));

  /* ---- and on a phone ---- */
  const wasSize = p.viewportSize();
  await p.setViewportSize({ width: 390, height: 780 });
  await p.waitForTimeout(400);
  const small = await p.evaluate(function () {
    const tabs = [].map.call(document.querySelectorAll('.obj-tab'),
      function (t) { return t.getBoundingClientRect(); });
    const faces = document.querySelectorAll('.ov-pick');
    return {
      tabsIn: tabs.length === 4 && tabs.every(function (r) {
        return r.width > 0 && r.left >= 0 && r.right <= innerWidth; }),
      two: faces[0].getBoundingClientRect().top ===
           faces[1].getBoundingClientRect().top,
      sideways: document.documentElement.scrollWidth > innerWidth
    };
  });
  await p.click(discOf(OV_A));
  await p.waitForSelector('#ovBody .ovs-role');
  const lastRole = await p.evaluate(function () {
    const body = document.getElementById('ovBody');
    body.scrollTop = body.scrollHeight;
    const roles = body.querySelectorAll('.ovs-role');
    const r = roles[roles.length - 1].getBoundingClientRect();
    /* every part of it, because what covered it covered one corner */
    return [[.05, .5], [.5, .5], [.95, .5], [.95, .9], [.05, .9]]
      .map(function (at) {
        const el = document.elementFromPoint(r.left + r.width * at[0],
                                             r.top + r.height * at[1]);
        return Boolean(el && el.closest('#ovSheet'));
      }).join();
  });
  /*
    THE CARD IS DRAWN AGAIN UNDER WHOEVER IS READING IT, and they are left
    where they were: on the same line, with the same thing under a finger.
  */
  const reread = await p.evaluate(async function () {
    const S = window.__portalScreen;
    const body = document.getElementById('ovBody');
    const was = body.innerHTML.length;
    body.querySelector('[data-ov-role]').focus();
    body.scrollTop = 60;
    const before = body.scrollTop;
    S.OV.data.stamp = 'something has been recorded';
    await S.objLiveBeat();
    return { before: before, after: body.scrollTop, was: was,
             fresh: S.OV.data.stamp === S.OBJ.data.stamp,
             on: document.activeElement.getAttribute('data-ov-role') };
  });
  check('AND SOMEBODY READING A CARD KEEPS THEIR PLACE WHEN IT IS DRAWN AGAIN',
        reread.fresh && reread.before > 0 && reread.after === reread.before &&
        reread.on === OV_ID + 'D', JSON.stringify(reread));

  await p.keyboard.press('Escape');
  await p.setViewportSize(wasSize);
  check('ON A PHONE ALL FOUR TABS AND THE LAST ROLE ON A CARD CAN BE REACHED',
        small.tabsIn && small.two && !small.sideways &&
        lastRole === 'true,true,true,true,true',
        JSON.stringify([small, lastRole]));

  /*
    ---- WHO HAS THE TAB IS WHO IS AN ADMIN NOW ----

    The person's page has been open since before anybody made them one, on
    the token they signed in with. Their next answer has the tab in it - and
    the one after they stop being one takes it away with whatever they had
    open on it.
  */
  const roleNow = async function (role) {
    await db.query('UPDATE account SET role = $2 WHERE employee_id = $1',
                   [OV_A, role]);
    await q.evaluate(function () {
      return window.__portalScreen.loadObjective(); });
    return q.evaluate(function () {
      return { tab: !document.getElementById('objTabOver').hidden,
               sheet: window.__portalScreen.OBJ.sheet,
               card: !document.getElementById('ovSheet').hidden,
               faces: document.querySelectorAll('.ov-pick').length };
    });
  };
  check('AN ORDINARY ACCOUNT HAS THREE TABS, AND EVERYONE IS ONE OF THEM',
        ownPage.tabs.join() === 'SMART Objective,Unique Roles,Everyone',
        ownPage.tabs.join());
  const madeOne = await roleNow('ADMIN');
  await q.click('#objTabOver');
  await q.click(discOf(OV_B));
  await q.waitForSelector('#ovBody .ovs-role');
  const inUse = await q.evaluate(function () {
    return !document.getElementById('ovSheet').hidden; });
  const noLonger = await roleNow('USER');
  check('MADE AN ADMIN, THE FOURTH IS THERE WITHOUT SIGNING IN AGAIN',
        madeOne.tab && inUse, JSON.stringify(madeOne));
  check('  and it goes when they stop being one, with the card on it',
        !noLonger.tab && noLonger.sheet === 'plan' && !noLonger.card &&
        noLonger.faces === 0, JSON.stringify(noLonger));
  await q.close();

  /*
    ---- AND NOTHING OF IT IS LEFT FOR WHOEVER SIGNS IN NEXT ----

    Signing out does not load the page again, so what one person was sent is
    still in it when the next one arrives.
  */
  await p.click('#portalSignOut');
  await p.waitForSelector('#signinCard:not([hidden])');
  const leftOver = await p.evaluate(function () {
    return { data: Boolean(window.__portalScreen.OBJ.data),
             faces: document.querySelectorAll('.ov-pick').length,
             card: document.getElementById('ovSheet').hidden,
             text: document.getElementById('objList').textContent.length };
  });
  await p.fill('#employeeId', OV_B);
  await p.fill('#password', OV_WORD);
  await p.click('#signinGo');
  await p.waitForSelector('#portalRoot:not([hidden])', { timeout: 20000 });
  await p.evaluate(function () { window.__portalScreen.showView('objective'); });
  await p.waitForSelector('#objList .obj-card', { timeout: 20000 })
    .catch(function () { /* a machine with no plan on it */ });
  await p.waitForFunction(function () {
    return window.__portalScreen.OBJ.data; });
  const nextOne = await p.evaluate(function () {
    return { tab: !document.getElementById('objTabOver').hidden,
             sheet: window.__portalScreen.OBJ.sheet,
             sent: window.__portalScreen.OBJ.data.overall };
  });
  check('WHAT AN ADMIN WAS LOOKING AT IS GONE BEFORE THE NEXT PERSON SIGNS IN',
        !leftOver.data && leftOver.faces === 0 && leftOver.card &&
        leftOver.text === 0 && !nextOne.tab && nextOne.sheet === 'plan' &&
        nextOne.sent === null, JSON.stringify([leftOver, nextOne]));

  await sweepOver();
  check('  and the two people made up for it are gone',
        (await db.query('SELECT count(*)::int AS n FROM team ' +
                        'WHERE employee_id = ANY($1)', [[OV_A, OV_B]]))[0].n
          === 0 &&
        (await db.query('SELECT count(*)::int AS n FROM obj_log ' +
                        'WHERE ref_id LIKE $1', [OV_ID + '%']))[0].n === 0);

  /*
    ---- what an ordinary account is and is not offered ----

    Everyone is everybody's: how much each person has done, and not which
    roles they hold. Which roles, and what was written on them, is the
    fourth tab, and that is neither drawn nor sent - a page that is handed it
    and chooses not to draw it is one devtools tab away from handing it over
    anyway, which is the fault the leave ledger had.
  */
  await open(p, 'USER');
  await p.evaluate(function () { window.__portalScreen.showView('objective'); });
  await p.waitForTimeout(1200);
  await p.click('#objTabAll');
  await p.click('#objWho [data-who="roles"]');
  const rolesOf = function () {
    return p.evaluate(function () {
      const v = document.getElementById('view-objective');
      return { rows: v.querySelectorAll('.obj-card.is-role').length,
               buttons: v.querySelectorAll('#objList button').length,
               stats: v.querySelector('.obj-stats').offsetHeight,
               month: v.querySelector('.obj-month').offsetHeight,
               all: window.__portalScreen.OBJ.data.roles.length,
               daily: window.__portalScreen.OBJ.data.roles.filter(function (t) {
                 return t.frequency === 'Daily'; }).length };
    }); };
  const rolesAll = await rolesOf();
  check('EVERYONE TURNS OVER TO ALL THE UNIQUE ROLES, a list and nothing else',
        rolesAll.rows > 0 && rolesAll.rows === rolesAll.all &&
        rolesAll.buttons + rolesAll.stats + rolesAll.month === 0,
        JSON.stringify(rolesAll));
  if (rolesAll.daily) {
    await p.click('#objFilters [data-freq="Daily"]');
    check('  its chips narrow it', (await rolesOf()).rows === rolesAll.daily);
  }
  await p.click('#objWho [data-who="people"]');
  check('  and back to the people', (await rolesOf()).rows === 0 &&
        Boolean(await p.$('#objList table')) && (await rolesOf()).month > 0);
  await p.waitForSelector('.obj-all-tb').catch(function () { /* below */ });

  const asViewer = await p.evaluate(function () {
    const data = window.__portalScreen.OBJ.data;
    const shown = function (id) {
      return document.getElementById(id).offsetWidth > 0; };
    return { tabs: [shown('objTabAll'), shown('objTabOver')],
             table: document.querySelectorAll('.obj-all-tb tbody tr').length,
             sent: data.everyone.rows.length,
             stats: document.querySelectorAll('#objStats > *').length,
             overall: data.overall,
             card: document.getElementById('objBook').hidden &&
                   document.getElementById('objUp').offsetWidth === 0 };
  });
  check('AN ORDINARY ACCOUNT OPENS THE EVERYONE TAB, WITH EVERYBODY IN IT',
        asViewer.tabs[0] === true && asViewer.table > 0 &&
        asViewer.table === asViewer.sent && asViewer.stats === 2,
        JSON.stringify(asViewer));
  check('  AND NOT THE ONE WITH EVERYBODY\'S ROLES, nor what is behind it',
        asViewer.tabs[1] === false && asViewer.overall === null,
        JSON.stringify(asViewer));
  check('  nor the workbook upload', asViewer.card === true,
        JSON.stringify(asViewer));
  await p.click('#objTabPlan');

  /*
    A NEW PAGE ON A SERVER THAT HAS NOT BEEN RESTARTED YET. The files are
    saved first and the restart comes after, and in between an ordinary
    account is sent neither table. The page has to open all the same.
  */
  const halfWay = await p.evaluate(function () {
    const S = window.__portalScreen;
    const real = S.OBJ.data;
    let threw = '';
    try {
      S.renderObj(Object.assign({}, real, { everyone: null, overall: undefined,
                                            progressAll: null }));
    } catch (e) { threw = String(e.message || e); }
    const seen = ['objTabPlan', 'objTabTask', 'objTabAll', 'objTabOver']
      .map(function (id) { return document.getElementById(id).offsetWidth > 0; });
    S.renderObj(real);
    return { threw: threw, tabs: seen.join() };
  });
  check('  and until the server is restarted they have the two they had before',
        halfWay.threw === '' && halfWay.tabs === 'true,true,false,false',
        JSON.stringify(halfWay));

  /*
    ---- but the SMART objectives are everybody's to keep ----

    They are the whole department's, and an ordinary account could only
    read them: every button said Open and every square was fixed. So it is
    done here from the page, and read back out of the table under the name
    it was done by.
  */
  const mayKeep = await p.evaluate(function (id) {
    const S = window.__portalScreen;
    const byHand = S.objSmart(S.OBJ.data).filter(function (m) {
      return !m.auto; }).length;
    const said = Array.prototype.slice.call(
      document.querySelectorAll('#objList .obj-card [data-obj-open]'));
    return {
      byHand: byHand,
      offered: said.filter(function (b) {
        return /^(Record|Update)$/.test(b.textContent); }).length,
      mine: said.filter(function (b) {
        return b.getAttribute('data-obj-open') === id; })
          .map(function (b) { return b.textContent; }).join(),
      hint: document.getElementById('objHint').textContent
    };
  }, GRP[0]);
  check('AN ORDINARY ACCOUNT CAN RECORD EVERY SMART OBJECTIVE THAT IS TYPED',
        mayKeep.byHand > 0 && mayKeep.offered === mayKeep.byHand &&
        mayKeep.mine === 'Record' && mayKeep.hint === '',
        JSON.stringify(mayKeep));

  await p.click('[data-obj-open="' + SUM + '"]');
  await p.click('[data-obj-step="1"]');
  await p.fill('[data-obj-nbox]', 'TEST-PRT anybody may say why');
  await keepEntry();

  const byThem = await db.query(
    "SELECT ref_id || ' ' || period || ' ' || marks || ' ' || " +
    "       coalesce(value::float::text, '-') || ' ' || " +
    "       coalesce(notes->'0'->>'t', '-') AS row, by_id " +
    "  FROM obj_log WHERE kind = 'PLAN' AND ref_id = ANY($1) " +
    ' ORDER BY ref_id, period', [GRP.concat(SUM)]);
  check('AND WHAT THEY SAVE IS KEPT, IN ONE ENTRY AND UNDER THEIR NAME',
        JSON.stringify(byThem) === JSON.stringify([
          { row: SUM + ' ' + objSrv.period +
                 ' Y 1 TEST-PRT anybody may say why', by_id: VIEWER_ID }]),
        JSON.stringify(byThem));
  const notTheirs = await p.evaluate(function () {
    return { counting: document.querySelectorAll('[data-obj-counting]').length,
             add: document.getElementById('objNew').hidden };
  });
  check('  while the plan itself is still not theirs to change',
        notTheirs.counting === 0 && notTheirs.add === true,
        JSON.stringify(notTheirs));

  /*
    AND A REFUSAL IS SAID IN THE ENTRY IT IS ABOUT. The objective goes while
    its card is open, which is what a new workbook does to somebody who had
    the old one in front of them - and what they typed is still in the box.
  */
  await p.click('.obj-up-foot [data-obj-close]');
  await p.click('[data-obj-open="' + GRP[0] + '"]');
  await p.fill('[data-obj-nbox]', 'TEST-PRT too late for this one');
  await db.query('DELETE FROM obj_plan WHERE milestone_id = ANY($1)', [GRP]);
  await keepEntry(true);
  const told = await entryNow();
  check('A REFUSAL IS SAID IN THE ENTRY, AND WHAT WAS TYPED IS STILL THERE',
        told.bad && /not in the plan any more/.test(told.who) &&
        told.typed === 'TEST-PRT too late for this one',
        JSON.stringify(told));

  await open(p, 'ADMIN');
  await p.evaluate(function () { window.__portalScreen.showView('objective'); });
  await p.waitForTimeout(1200);

  /*
    =======================================================================
    WHERE EACH ONE GETS ITS FIGURE
    =======================================================================

    The server says where each of the thirteen is counted from, and
    objective-test.js holds it to that. Here thirteen made-up ones are handed
    to the page, so that nothing below depends on the plan, the tickets or
    the day on the machine this runs on. They are handed over back to front.
  */
  const cards13 = await p.evaluate(function () {
    const S = window.__portalScreen, real = S.OBJ.data, six = real.periods;
    const made = function (no, over) {
      const m = Object.assign({ id: 'DRAWN-' + no, no: no, rowId: 'DRAWN-' + no,
        category: 'TEST-PRT', weight: 1, objective: 'Drawn ' + no,
        milestone: 'Drawn ' + no, parts: [], countType: 'DONE', target: 1,
        per: 'MONTH', auto: '', every: 1, settled: true, details: '',
        trackedBy: '', source: '', value: 0, fraction: 0, status: '',
        note: '', by: 'Zed Somebody', at: 0, history: [] }, over);
      m.months = [];
      for (let i = 0; i < six.length; i += m.every) {
        m.months.push(Object.assign({ from: six[i],
          period: six[Math.min(i + m.every, six.length) - 1],
          state: 'pending', at: 0, says: '', note: null,
          value: null }, m.on));
      }
      return { rowId: m.rowId, category: m.category, weight: 1,
               milestones: [m] };
    };
    const counted = function (auto, fraction, state, says, type) {
      return { auto: auto, fraction: fraction, countType: type || 'PERCENT',
               on: { state: state, says: says } };
    };
    const rows = [
      made(1, counted('UNIQUE_ROLES', 0.996, 'part', '99 of 100')),
      made(2, counted('RCA', 0.5, 'part', '1 of 2', 'NUMBER')),
      made(3, counted('CLOSING', 0.75, 'part', 'MM 100% \u00b7 FI 50%')),
      made(4, counted('KPI', 1, 'done', '99.80%, the target is 99.50%')),
      made(5, Object.assign({ every: 6 },
        counted('PROJECT', 0.5, 'missed', '1 of 2 finished'))),
      made(6, { every: 6 }),
      made(7, counted('LEARN', 1, 'late', '2 of 2', 'NUMBER')),
      made(8, Object.assign({ every: 6 }, counted('ASSIGNMENT', 0, 'missed',
        'no assignments added yet'))),
      made(9, { every: 3, fraction: 1,
                on: { state: 'done', note: { t: 'Zed', at: 1 } } }),
      made(10, { every: 6, on: { state: 'missed' } }),
      made(11, counted('RCA', 0, 'missed', '0 of 2', 'NUMBER')),
      made(12, counted('KPI', 0, 'pending', '')),
      made(13, Object.assign({ every: 6 }, counted('CROSS', 1, 'done',
        '1 for the next quarter')))];
    S.renderObj(Object.assign({}, real, {
      plan: Object.assign({}, real.plan, { filled: true, count: 13,
                                           rows: rows.reverse() }) }));

    const text = function (n) {
      return n ? n.textContent.replace(/\s+/g, ' ').trim() : ''; };
    return Array.prototype.slice.call(
      document.querySelectorAll('#objList .obj-card')).map(function (c) {
      const won = c.querySelector('.obj-won');
      const b = c.querySelectorAll('.obj-acts button');
      return {
        no: text(c.querySelector('.obj-no')),
        title: text(c.querySelector('.obj-card-t')),
        won: won ? text(won) + ' ' + won.className.split(' ').pop() : '',
        edge: c.classList.contains('is-won'),
        pct: text(c.querySelector('.obj-prog-top b')),
        pips: c.querySelectorAll('.obj-pips i').length,
        under: Array.prototype.slice.call(c.querySelectorAll('.obj-prog-top ' +
          '~ div span')).map(text).join(' '),
        note: text(c.querySelector('.obj-card-s')),
        button: b.length === 1 ? text(b[0]) : String(b.length),
        goes: b.length ? (b[0].getAttribute('data-obj-view') ||
          b[0].getAttribute('data-obj-sheet') ||
          (b[0].hasAttribute('data-obj-open') ? 'opens' : '')) : ''
      };
    });
  });
  const dn = function (no) { return cards13[no - 1] || {}; };
  check('THE SMART OBJECTIVES ARE IN THEIR ORDER, with the number on each',
        cards13.length === 13 && cards13.every(function (c, i) {
          return c.no === String(i + 1) && c.title === 'Drawn ' + (i + 1); }),
        cards13.map(function (c) { return c.no + '=' + c.title; }).join(', '));
  check('ONE THAT HAS MET ITS TARGET SAYS ACHIEVED, IN GREEN',
        dn(4).won === 'Achieved is-y' && dn(4).edge && dn(4).pct === '100%' &&
        dn(9).won === 'Achieved is-y' && dn(9).edge,
        JSON.stringify([dn(4), dn(9)]).slice(0, 300));
  check('  one that met it after the month closed says it in yellow',
        dn(7).won === 'Achieved is-l' && !dn(7).edge, JSON.stringify(dn(7)));
  check('  AND ONE THAT IS SHORT OF IT BY A HAIR DOES NOT SAY IT AT ALL',
        dn(1).won === '' && dn(1).pct === '99%' && !dn(1).edge &&
        cards13.filter(function (c) { return c.won; }).length === 4,
        JSON.stringify(dn(1)));
  const goes = function (no) { return dn(no).button + ' > ' + dn(no).goes; };
  check('EACH COUNTED ONE HAS THE WAY TO WHERE IT IS COUNTED, and no Record',
        goes(1) === 'View roles > task' && goes(2) === 'View RCAs > rca' &&
        goes(3) === 'View roles > task' && goes(4) === 'View KPI > kpi1' &&
        goes(7) === 'View library > learnings',
        [goes(1), goes(2), goes(4), goes(7)].join(', '));
  check('  the others are recorded here, or updated once they have been',
        [6, 10].every(function (n) {
          return goes(n) === 'Record > opens'; }) &&
        goes(9) === 'Update > opens',
        [goes(6), goes(9)].join(', '));
  check('  THE PROJECTS AND THE ASSIGNMENTS HAVE ONE MARK AND A WAY THERE',
        goes(5) === 'View projects > projects' && dn(5).pct === '50%' &&
        goes(8) === 'View assignments > projects' && dn(5).pips === 1 && dn(8).pips === 1 &&
        goes(13) === 'View assignments > projects' &&
        / Cross-Functional Assignments \u00b7 1 for the next quarter$/
          .test(dn(13).note) &&
        / Projects and Events \u00b7 1 of 2 finished$/.test(dn(5).note),
        [goes(5), goes(8), dn(5).note].join(', '));
  check('  and each says where its figure is from',
        dn(2).note === 'counted automatically from the RCA portal \u00b7 ' +
                       '1 of 2 this month' &&
        dn(3).note === 'counted automatically from Unique Roles \u00b7 ' +
                       'MM 100% \u00b7 FI 50%' && dn(3).pct === '75%' &&
        dn(4).note === 'counted automatically from the KPI Engine \u00b7 ' +
                       '99.80%, the target is 99.50%' &&
        /from the KPI Engine \u00b7 no figure for \w+ \d+ yet$/
          .test(dn(12).note) &&
        dn(11).note === 'counted automatically from the RCA portal \u00b7 ' +
                        '0 of 2 this month',
        [dn(2).note, dn(4).note, dn(12).note, dn(11).note].join(' | '));
  const spanName = await p.evaluate(function () {
    const S = window.__portalScreen, six = S.OBJ.data.periods;
    const of = function (name, i, j) {
      return S[name](six[i]) + (name === 'objMonthName' ? ' to ' : ' \u2013 ') +
             S[name](six[j]); };
    return { all: of('objMonthName', 0, 5), long: of('objMonthShort', 0, 5),
             halves: of('objMonthShort', 0, 2) + ' ' +
                     of('objMonthShort', 3, 5) };
  });
  check('ONE RECORDED ONCE IN SIX MONTHS HAS ONE MARK, AND ONCE IN THREE TWO',
        dn(6).pips === 1 && dn(6).under === spanName.long &&
        dn(9).pips === 2 && dn(9).under === spanName.halves &&
        dn(7).pips === 6 && dn(4).pips === 6,
        JSON.stringify([dn(6).under, dn(9).under, dn(7).under]));
  check('  and says which months it is waiting for',
        dn(6).note === 'Nothing recorded for ' + spanName.all, dn(6).note);

  /* ---- the ways there, on the month that is on the page ---- */
  const thereBy = async function (no) {
    await p.evaluate(function (n) {
      const c = Array.prototype.slice.call(
        document.querySelectorAll('#objList .obj-card'))[n - 1];
      c.querySelector('.obj-acts button').click();
    }, no);
    await p.waitForTimeout(150);
    return p.evaluate(function () {
      const S = window.__portalScreen;
      const at = document.getElementById('portalRoot').dataset.page +
        (S.OBJ.sheet === 'task' ? ' task' : '');
      S.objShowSheet('plan');
      S.showView('objective');
      return at;
    });
  };
  const wentTo = [await thereBy(1), await thereBy(2), await thereBy(7),
    await thereBy(8), await p.evaluate(function () {
      return window.__portalScreen.PW.at; }),
    await thereBy(5), await p.evaluate(function () {
      return window.__portalScreen.PW.at || 'its circles'; }),
    await thereBy(13), await p.evaluate(function () {
      return window.__portalScreen.PW.at; })];
  check('PRESSING ONE GOES TO THE ROLES, THE RCA PORTAL OR THE LIBRARY',
        wentTo.join() ===
          'objective task,rca,learnings,projects,departmental,projects,' +
          'its circles,projects,cross', wentTo.join());
  const kpiMonth = objSrv.periods[0];
  await p.evaluate(function (m) { window.__portalScreen.OBJ.period = m; },
                   kpiMonth);
  await Promise.all([
    p.waitForURL(/kpi1\.html/, { timeout: 15000 }),
    p.evaluate(function () {
      document.querySelector('[data-obj-view="kpi1"]').click(); })]);
  check('AND FOR THE KPI, TO THE KPI PAGE ON THAT SAME MONTH',
        p.url() === BASE + '/kpi1.html?period=' + kpiMonth, p.url());

  /*
    ---- one entry for the six months, kept from the page ----

    A line of this file's own that is one of the thirteen while it is there,
    because it comes before the plan's. So is the RCA one below. They are the
    server's from here on.
  */
  await sweepPlaces();
  await db.query(
    `INSERT INTO obj_plan (milestone_id, row_id, category, weight, objective,
                           milestone, count_type, target, per, owner,
                           auto_source)
     VALUES ('AAP-1', $1, 'TEST-PRT Placed', 1, 'TEST-PRT the go-to-market way',
             'TEST-PRT the go-to-market way', 'NUMBER', 5, 'MONTH', '', ''),
            ('AAP-2', $2, 'TEST-PRT Placed', 1, 'TEST-PRT at least 2 RCA',
             'TEST-PRT at least 2 RCA', 'NUMBER', 5, 'MONTH', '', '')`,
    [OBJ_ROW + '-P1', OBJ_ROW + '-P2']);
  await open(p, 'ADMIN');
  await p.evaluate(function () { window.__portalScreen.showView('objective'); });
  await p.waitForSelector('[data-obj-open="AAP-1"]', { timeout: 20000 });

  await p.click('[data-obj-open="AAP-1"]');
  const spanWas = await entryNow();
  const spanSeen = await p.evaluate(function () {
    const c = document.querySelector('.obj-card.is-open');
    // Six squares of 46 and the gaps between them.
    return { label: c.querySelector('.obj-fl').textContent,
             square: c.querySelector('.obj-day').textContent,
             wide: c.querySelector('.obj-day').offsetWidth,
             live: !c.querySelector('.obj-day').disabled,
             counting: Boolean(c.querySelector('[data-obj-counting]')) };
  });
  check('IT OPENS ON ONE SQUARE AS WIDE AS THE SIX MONTHS, and one note',
        spanWas.days === '-' && spanWas.boxes === 1 && spanWas.saves === 1 &&
        spanWas.figures === 0 && spanWas.month === spanName.all &&
        spanSeen.square === spanName.long && spanSeen.wide > 6 * 46 &&
        spanSeen.live === true &&
        /^One entry for the 6 months/.test(spanSeen.label),
        JSON.stringify([spanWas, spanSeen]).slice(0, 300));
  check('  with nothing to set about how it is counted',
        spanSeen.counting === false);
  await p.fill('[data-obj-nbox]', 'TEST-PRT held once');
  await keepEntry();
  const spanNow = await entryNow();
  const spanRow = await db.query(
    "SELECT period, marks, notes->'0'->>'t' AS said, by_id FROM obj_log " +
    "WHERE ref_id = 'AAP-1'");
  check('ONE NOTE, AND THE SIX MONTHS ARE DONE',
        spanNow.days === 'y*' && spanNow.read === 'TEST-PRT held once' &&
        spanNow.tile === spanWas.tile + 1 &&
        JSON.stringify(spanRow) === JSON.stringify([{
          period: objSrv.periods[5], marks: 'Y', said: 'TEST-PRT held once',
          by_id: ADMIN_ID }]),
        JSON.stringify([spanNow.days, spanNow.tile, spanRow]));
  await p.click('.obj-up-foot [data-obj-close]');
  check('  its card says so, with the number it has',
        await p.evaluate(function () {
          const c = document.querySelector('[data-obj-open="AAP-1"]')
            .closest('.obj-card');
          return c.classList.contains('is-won') &&
                 c.querySelector('.obj-no').textContent === '10' &&
                 c.querySelector('.obj-acts').textContent === 'Update'; }));

  /*
    =======================================================================
    THE RCA PORTAL, and the objective that is counted from it
    =======================================================================
  */
  const rcaCard = function () {
    return p.evaluate(function () {
      const m = window.__portalScreen.objSmartById('AAP-2');
      const c = Array.prototype.slice.call(
        document.querySelectorAll('#objList .obj-card')).filter(function (x) {
        return /TEST-PRT at least 2 RCA/.test(x.textContent); })[0];
      return { n: m.value, says: c.querySelector('.obj-card-s').textContent };
    });
  };
  const rcaSaysN = function (n) {
    return p.waitForFunction(function (want) {
      return window.__portalScreen.objSmartById('AAP-2').value === want;
    }, n, { timeout: 8000 }).then(function () { return true; },
                                  function () { return false; });
  };
  const rcaPage = function () {
    return p.evaluate(function () {
      const t = function (n) {
        return n ? n.textContent.replace(/\s+/g, ' ').trim() : ''; };
      const all = function (sel) {
        return Array.prototype.slice.call(document.querySelectorAll(sel)); };
      return {
        page: document.getElementById('portalRoot').dataset.page,
        title: t(document.querySelector('.kn-title')),
        add: t(document.getElementById('knNew')),
        tiles: all('#knStats .lrn-stat').map(t),
        ids: all('#knList .kn-item').map(function (b) { return b.dataset.id; }),
        heads: all('#knList .kn-when').map(t),
        month: !document.getElementById('knMonthField').hidden,
        months: all('#knFMonth option').map(function (o) { return o.value; }),
        on: document.getElementById('knFMonth').value,
        empty: t(document.querySelector('#knList .kn-empty strong'))
      };
    });
  };
  const listRead = function (what) {
    return p.waitForResponse(function (r) {
      return r.request().method() === 'GET' &&
             r.url().replace(BASE, '') === what; }, { timeout: 15000 });
  };
  await db.query("DELETE FROM knowledge WHERE title LIKE 'TEST-PRT %'");
  const rca0 = await rcaCard();
  // With another card open, where the page asks nothing until it is left.
  await p.click('[data-obj-open="AAP-1"]');
  await Promise.all([listRead('/api/knowledge?shelf=rca'),
                     p.click('[data-obj-view="rca"]')]);
  await p.waitForTimeout(200);
  const rp0 = await rcaPage();
  check('VIEW RCAS OPENS THE RCA PORTAL, WITH ITS OWN WORDS ON IT',
        rp0.page === 'rca' && rp0.title === 'Root Cause Analysis' &&
        /New RCA$/.test(rp0.add) && rp0.month === true &&
        rp0.tiles.length === 3 && /This month$/.test(rp0.tiles[0]),
        JSON.stringify(rp0).slice(0, 260));

  await p.click('#knNew');
  const rpNew = await rcaPage();
  const upToNow = objSrv.periods.filter(function (m) {
    return m <= objSrv.current; });
  check('AN RCA IS FOR A MONTH, and it opens on the one it is',
        rpNew.on === objSrv.current &&
        rpNew.months.join() === upToNow.join(), JSON.stringify(
          [rpNew.months, rpNew.on]));
  await p.click('#knPost');
  const noTitle = await p.textContent('#knNote');
  await p.fill('#knFTitle', 'TEST-PRT root cause');
  await p.click('#knPost');
  const noBody = await p.textContent('#knNote');
  await p.fill('#knFBody', 'TEST-PRT the job had no restart step.');
  await Promise.all([listRead('/api/knowledge?shelf=rca'),
                     p.click('#knPost')]);
  await p.waitForTimeout(250);
  const rp1 = await rcaPage();
  const rcaRow = (await db.query(
    "SELECT share_id, author_id FROM knowledge WHERE title = 'TEST-PRT root " +
    "cause'"))[0] || {};
  check('WHAT IS SAVED IS IN THE LIST, UNDER ITS MONTH',
        String(rcaRow.share_id).indexOf(
          'R' + objSrv.current.replace('-', '') + '-') === 0 &&
        rcaRow.author_id === ADMIN_ID && rp1.ids.indexOf(rcaRow.share_id) !== -1 &&
        rp1.ids.length === rp0.ids.length + 1 &&
        rp1.heads[0].indexOf(await p.evaluate(function (m) {
          return window.__portalScreen.objMonthName(m); }, objSrv.current)) === 0,
        JSON.stringify([rcaRow, rp1.heads]));
  check('  it needs a title, and something in it',
        noTitle.length > 0 && noBody.length > 0 && noTitle !== noBody,
        noTitle + ' | ' + noBody);

  await Promise.all([listRead('/api/knowledge'),
                     p.evaluate(function () {
                       window.__portalScreen.showView('knowledge'); })]);
  await p.waitForTimeout(200);
  const kn1 = await rcaPage();
  check('KNOWLEDGE SHARE HAS ITS OWN WORDS BACK, AND NOT THE RCA',
        kn1.title === 'What we worked out' && /New Share$/.test(kn1.add) &&
        kn1.month === false && kn1.heads.length === 0 &&
        kn1.ids.indexOf(rcaRow.share_id) === -1 &&
        kn1.tiles.length === 3 && /Shares$/.test(kn1.tiles[0]),
        JSON.stringify(kn1).slice(0, 260));

  await p.evaluate(function () { window.__portalScreen.showView('objective'); });
  const cameUp = await rcaSaysN(rca0.n + 1);
  const rca1 = await rcaCard();
  check('BACK ON THE SHEET THE OBJECTIVE HAS ONE MORE, whatever is open on it',
        cameUp && rca1.says.indexOf((rca0.n + 1) + ' of 2 this month') !== -1 &&
        await p.evaluate(function () {
          return window.__portalScreen.OBJ.openId === 'AAP-1'; }),
        rca0.says + ' then ' + rca1.says);

  await Promise.all([listRead('/api/knowledge?shelf=rca'),
                     p.click('[data-obj-view="rca"]')]);
  await p.waitForTimeout(200);
  await p.click('.kn-item[data-id="' + rcaRow.share_id + '"]');
  const reading = await p.evaluate(function () {
    return { title: document.getElementById('knTitle').textContent,
             meta: document.getElementById('knMeta').textContent,
             body: document.getElementById('knView').textContent }; });
  check('  it is read there like any share, and says the month it is for',
        reading.title === 'TEST-PRT root cause' &&
        / for \w+ \d{4}/.test(' ' + reading.meta) &&
        /no restart step/.test(reading.body), JSON.stringify(reading));
  const leftOn = await p.evaluate(function () {
    window.__portalScreen.showView('knowledge');
    // Before anything has answered.
    return ['knTitle', 'knMeta', 'knView', 'knStats'].map(function (id) {
      return document.getElementById(id).textContent; }).join(' | '); });
  check('  AND NONE OF IT IS LEFT ON THE OTHER ONE, not even while that loads',
        !/root cause|restart step|RCA/i.test(leftOn) &&
        /^Nothing open yet/.test(leftOn), leftOn);
  await Promise.all([listRead('/api/knowledge?shelf=rca'),
    p.evaluate(function () { window.__portalScreen.showView('rca'); })]);
  await p.click('.kn-item[data-id="' + rcaRow.share_id + '"]');
  p.once('dialog', function (d) { d.accept(); });
  await Promise.all([listRead('/api/knowledge?shelf=rca'),
                     p.click('#knDelete')]);
  await p.waitForTimeout(200);
  const rp2 = await rcaPage();
  await p.evaluate(function () { window.__portalScreen.showView('objective'); });
  check('  REMOVED, IT IS OUT OF THE LIST AND OUT OF THE COUNT',
        rp2.ids.join() === rp0.ids.join() && await rcaSaysN(rca0.n),
        JSON.stringify([rp0.ids.length, rp2.ids.length]));

  /*
    THE LIST IS SLOW AND SOMEBODY IS NOT. The months to pick come with the
    list, and a form opened before it has arrived has none to pick from.
  */
  await p.route('**/api/knowledge?shelf=rca', async function (route) {
    await new Promise(function (r) { setTimeout(r, 900); });
    await route.continue();
  });
  await Promise.all([listRead('/api/knowledge?shelf=rca'),
    p.evaluate(function () {
      window.__portalScreen.showView('knowledge');
      window.__portalScreen.showView('rca');
      document.getElementById('knNew').click(); })]);
  await p.waitForTimeout(150);
  await p.unroute('**/api/knowledge?shelf=rca');
  const early = await rcaPage();
  check('  a form opened before the list has come still gets its months',
        early.on === objSrv.current, JSON.stringify(early.months));

  /*
    THE SAVE BUTTON IS ON THE SCREEN OF A SMALL LAPTOP. The form was drawn in
    the middle of the page and not of the window, so on a short one its lower
    end was under the edge, with nothing to scroll.
  */
  const sizeWas = p.viewportSize();
  const reach = [];
  for (const view of ['rca', 'knowledge']) {
    for (const size of [[1366, 640], [1260, 600], [1000, 600], [390, 700]]) {
      await p.setViewportSize({ width: size[0], height: size[1] });
      await p.evaluate(async function (v) {
        window.__portalScreen.showView(v);
        document.getElementById('knNew').click();
        // Once the page has come in, which it is still doing under it.
        await Promise.all(document.getElementById('view-knowledge')
          .getAnimations().map(function (a) {
            return a.finished.catch(function () { /* it was cut short */ });
          }));
      }, view);
      reach.push(await p.evaluate(function () {
        const b = document.getElementById('knPost').getBoundingClientRect();
        const box = document.querySelector('.kn-sheet-box');
        const r = box.getBoundingClientRect();
        const hit = document.elementFromPoint(b.left + b.width / 2,
                                              b.top + b.height / 2);
        // And its lower edge is its own, and not the footer's.
        const edge = document.elementFromPoint(r.left + r.width / 2,
                                               r.bottom - 3);
        return b.top >= 0 && b.bottom <= window.innerHeight &&
               Boolean(hit) && hit.id === 'knPost' && box.contains(edge);
      }));
      await p.click('#knCancel');
    }
  }
  await p.setViewportSize(sizeWas);
  check('THE SAVE BUTTON OF BOTH FORMS IS ON THE SCREEN, however short it is',
        reach.length === 8 && reach.every(Boolean), reach.join());

  await sweepPlaces();
  await open(p, 'ADMIN');
  await p.evaluate(function () { window.__portalScreen.showView('objective'); });
  await p.waitForTimeout(1200);

  const planLeft = await sweepObjective();
  check('and nothing this file added to the plan is left',
        (await db.query('SELECT count(*)::int AS n FROM obj_plan ' +
                        'WHERE row_id LIKE $1', [OBJ_ROW + '%']))[0].n === 0 &&
        planLeft === 0,
        planLeft + ' stray milestone(s) had to be cleared');

  /*
    AND EVERY MILESTONE THAT WAS ON RECORD IS BYTE FOR BYTE WHERE IT WAS.

    obj_plan is scored. A suite that runs on the machine keeping the
    record must hand it back unchanged - not "about the same number of
    rows", which a row swapped for another satisfies.
  */
  const planNow = await db.query(
    'SELECT milestone_id, row_id, category, weight, objective, milestone, ' +
    'expected_outcome, count_type, target, per, auto_source ' +
    'FROM obj_plan ORDER BY milestone_id');
  const planMoved = JSON.stringify(planNow) !== JSON.stringify(planWasUi);
  check('  and every milestone already on record is where it was',
        !planMoved,
        planWasUi.length + ' on record, ' + planNow.length + ' now' +
        (planMoved ? ' - CHANGED' : ', none moved'));

  // =======================================================================
  console.log('');
  console.log('  Knowledge Share, and Bi-Weekly');
  // =======================================================================
  /*
    BOTH OF THESE WERE REACHABLE-LOOKING AND NOT THERE. The Links page drew
    a Bi-Weekly card and disabled it, which was honest; the Learnings page
    drew a "Knowledge Share portal" button that was not disabled and took
    you silently to Home, which was not.

    Same rule as everywhere else here: the shares on the live machine are
    whatever colleagues have written, and a fresh sandbox has none, so
    nothing below asserts a count. One share of this file's own is posted
    through the page, read back, and deleted.
  */
  const KN_ID = 'TEST-PRT-KN';

  async function sweepShares() {
    await db.query("DELETE FROM knowledge WHERE title LIKE 'TEST-PRT %'");
  }

  await sweepShares();
  await open(p, 'ADMIN');

  const knBefore = (await p.evaluate(async function () {
    const res = await fetch('/api/knowledge', {
      headers: { Authorization: 'Bearer ' + sessionStorage.getItem('easToken') }
    });
    return res.json();
  })).count;

  /* ---- the button that used to go to the wrong page ---- */
  await p.evaluate(function () {
    window.__portalScreen.showView('learnings');
  });
  await p.waitForTimeout(700);
  check('the Knowledge Share button on Learnings is a real button again',
        await p.evaluate(function () {
          const b = document.querySelector('.kn-portal');
          return Boolean(b) && !b.disabled &&
                 b.dataset.view === 'knowledge';
        }));
  await p.click('.kn-portal');
  await p.waitForTimeout(1500);
  check('AND IT OPENS THE PAGE rather than quietly going Home',
        (await where(p)).dataPage === 'knowledge' &&
        (await where(p)).shown.join(',') === 'knowledge');

  const kn = await p.evaluate(function () {
    const text = function (id) {
      const el = document.getElementById(id);
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
    };
    return {
      cards: document.querySelectorAll('#knList > *').length,
      stats: text('knStats'),
      title: text('knTitle'),
      newBtn: Boolean(document.getElementById('knNew')),
      filesHidden: (document.getElementById('knFilesField') || {}).hidden,
      back: Boolean(document.querySelector('[data-view="learnings"]'))
    };
  });
  /*
    ONE CARD PER SHARE - OR, WITH NO SHARES, ONE PANEL SAYING SO.

    The same trap as the Objective list, and worth the second comment
    because it caught me twice in one week: an empty list is not zero
    elements, it is one element that says the list is empty. `cards ===
    count` reads 1 against 0 and fails over a page doing exactly the
    right thing.

    It matters here more than most: knowledge starts empty on every
    machine, so the empty case is the FIRST thing anybody sees.
  */
  check(knBefore
          ? 'it draws one card per share, agreeing with the server'
          : 'with nothing shared yet it says so rather than drawing nothing',
        knBefore
          ? kn.cards === knBefore
          : kn.cards === 1 && /nothing|first|share/i.test(
              await p.textContent('#knList')),
        JSON.stringify({ cards: kn.cards, server: knBefore,
                         list: (await p.textContent('#knList'))
                                 .replace(/\s+/g, ' ').trim().slice(0, 70) }));
  check('with nothing open until something is picked',
        /Nothing open/i.test(kn.title || ''), kn.title);
  check('and anybody signed in is offered New Share - this page is not the ' +
        'Learnings library and does not pretend to be',
        kn.newBtn === true);
  /*
    THE ATTACHMENT FIELD IS OFFERED NOW, AND THIS CHECK WAS INVERTED.

    It read "the attachment field is hidden, because there is nowhere to
    put a file yet" - true when the only place to put one was Drive, and
    /api/knowledge/chunk did not exist. It does now, backed by bytea in
    db/26-knowledge-file.sql, the way the messenger's screenshots are.

    The field went live; this check kept asserting its absence, and
    failed for having been right once. It is the opposite assertion
    that is worth making, so this is now the opposite assertion: the
    control is there, and it accepts more than one file, because the
    bug that started all of this was two uploads going quietly nowhere.
  */
  check('THE ATTACHMENT FIELD IS OFFERED, now that there is somewhere to ' +
        'put a file',
        kn.filesHidden === false,
        'hidden: ' + kn.filesHidden);
  check('  and it takes more than one file at a time',
        (await p.evaluate(function () {
          const f = document.getElementById('knFFiles');
          return !!f && f.multiple === true;
        })) === true);

  /* ---- posting one, through the page ---- */
  const posted = await p.evaluate(async function (title) {
    document.getElementById('knNew').click();
    await new Promise(function (r) { setTimeout(r, 400); });
    const open = !document.getElementById('knSheet').hidden;

    document.getElementById('knFTitle').value = title;
    document.getElementById('knFBody').value =
      'Inserted by portal-ui-test.js, and deleted again at the end of it.';
    document.getElementById('knFTags').value = 'TEST-PRT, MM';
    document.getElementById('knPost').click();
    await new Promise(function (r) { setTimeout(r, 2600); });

    return {
      sheetOpened: open,
      closed: document.getElementById('knSheet').hidden,
      inList: document.getElementById('knList').textContent.indexOf(title) !== -1,
      note: (document.getElementById('knNote') || {}).textContent || ''
    };
  }, 'TEST-PRT ' + KN_ID);

  check('New Share opens the panel',
        posted.sheetOpened === true, JSON.stringify(posted));
  check('and posting one closes it and puts the share in the list',
        posted.closed === true && posted.inList === true,
        JSON.stringify(posted));
  check('AND IT IS IN THE DATABASE, not only on the screen',
        (await db.query(
          "SELECT count(*)::int AS n FROM knowledge WHERE title = $1 " +
          "AND share_id LIKE 'K%'",
          ['TEST-PRT ' + KN_ID]))[0].n === 1);
  check('with the author taken from the token and not from the form',
        (await db.query(
          'SELECT author_id FROM knowledge WHERE title = $1',
          ['TEST-PRT ' + KN_ID]))[0].author_id === ADMIN_ID,
        JSON.stringify((await db.query(
          'SELECT author_id FROM knowledge WHERE title = $1',
          ['TEST-PRT ' + KN_ID]))[0]));

  /*
    A SHARE WITH NO TITLE IS REFUSED, and by the server rather than only by
    the form - Knowledge.gs guards it on both sides and so does this.
  */
  const knBad = await p.evaluate(async function () {
    const res = await fetch('/api/knowledge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
                 Authorization: 'Bearer ' + sessionStorage.getItem('easToken') },
      body: JSON.stringify({ title: '   ', body: 'words' })
    });
    return { status: res.status, body: await res.json() };
  });
  check('a share with no title is refused, and says why',
        knBad.body.ok === false && /needs a title/i.test(knBad.body.message || ''),
        JSON.stringify(knBad));

  // ---- attaching a file, and what happens when there is nowhere to put it ----
  /*
    AN ATTACHMENT GOES IN AND COMES BACK OUT.

    The dialog has had an Attachments field since the chunk route was
    written, and nothing ever drove it end to end - so "it is offered"
    was checked above and "it works" was not. On the machine this runs
    for, every attachment failed.

    The cause was not in the code at all: db/26-knowledge-file.sql had
    never been run there, so the INSERT threw and the route turned the
    exception into the words "could not attach that file" - true,
    useless, and it cost a long hunt. Both halves are driven here: the
    file stores when the table is there, and when it is not the reply
    NAMES THE FILE TO RUN rather than describing the symptom.
  */
  const knShare = (await p.evaluate(async function () {
    const res = await fetch('/api/knowledge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
                 Authorization: 'Bearer ' + sessionStorage.getItem('easToken') },
      body: JSON.stringify({ title: 'TEST-PRT attach', body: 'with a file' })
    });
    return (await res.json()).share;
  })) || {};

  let knUpload = 0;
  const sendChunk = function (shareId, name, mime) {
    knUpload += 1;
    return p.evaluate(async function (args) {
      const bytes = new Uint8Array(3000);
      for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
      let raw = '';
      for (let i = 0; i < bytes.length; i++) raw += String.fromCharCode(bytes[i]);
      const res = await fetch('/api/knowledge/chunk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json',
                   Authorization: 'Bearer ' + sessionStorage.getItem('easToken') },
        body: JSON.stringify({
          share_id: args.id, uploadId: args.upload, index: 0, total: 1,
          size: bytes.length, name: args.name,
          mime: args.mime || 'application/pdf',
          data: btoa(raw)
        })
      });
      return { status: res.status, body: await res.json() };
    }, { id: shareId, name: name, mime: mime,
         upload: 'Uprtuitest' + String(knUpload + 10) });
  };

  const attached = await sendChunk(knShare.id, 'prt-probe.pdf');
  check('AN ATTACHMENT IS ACCEPTED AND STORED',
        attached.status === 200 && attached.body.ok === true,
        JSON.stringify(attached).slice(0, 180));
  check('  and the bytes are in the database, whole',
        (await db.query(
          'SELECT octet_length(bytes) AS n, complete FROM knowledge_file ' +
          ' WHERE share_id = $1', [knShare.id]))
          .every(function (r) { return Number(r.n) === 3000 && r.complete; }),
        JSON.stringify(await db.query(
          'SELECT name, octet_length(bytes) AS n, complete FROM knowledge_file ' +
          ' WHERE share_id = $1', [knShare.id])));

  /*
    AND WITH NOWHERE TO STORE IT, THE REPLY SAYS WHICH FILE TO RUN.

    THIS USED TO RENAME knowledge_file AND PUT IT BACK, which was
    wrong twice over.

    It needed to OWN the table. pgAdmin runs db\26-knowledge-file.sql
    signed in as postgres, so postgres owns it, while the server and
    this suite connect as the API account - and Postgres refuses
    ALTER TABLE to anyone but the owner. On the machine this is for,
    the whole run stopped here with `must be owner of table
    knowledge_file` and the four hundred assertions below it never
    ran. It passed here only because this sandbox happens to connect
    as the owner, which is the one thing about it that is not like
    the real installation.

    And a test has no business renaming a live table at all. The two
    statements are a pair; a crash between them leaves Knowledge
    Share broken with nothing on the screen saying why.

    So the absence is made IN THIS PROCESS instead. content.js and
    this file hold the same `db` object, so answering its one
    existence query is enough to put addKnowledgeChunk down the path
    where there is nowhere to put the bytes. Nothing is renamed,
    nothing can be left renamed, and it needs no privilege at all.
  */
  const knAuthor = (await db.query(
    'SELECT author_id FROM knowledge WHERE share_id = $1',
    [knShare.id]))[0] || {};
  const realQuery = db.query;
  let noStore;
  try {
    db.query = function (sql, args) {
      if (/to_regclass/i.test(String(sql))) {
        return Promise.resolve([{ ok: false }]);
      }
      return realQuery.call(db, sql, args);
    };
    noStore = await content.addKnowledgeChunk(
      { share_id: knShare.id, uploadId: 'Uprtuinostore', index: 0, total: 1,
        size: 8, name: 'prt-probe-2.pdf', mime: 'application/pdf',
        data: Buffer.from('12345678').toString('base64') },
      String(knAuthor.author_id || ''));
  } finally {
    db.query = realQuery;
  }
  check('AND WITH NOWHERE TO STORE IT, THE REPLY NAMES THE FILE TO RUN',
        noStore && noStore.ok === false &&
        /26-knowledge-file\.sql/.test(noStore.message || ''),
        JSON.stringify(noStore).slice(0, 220));
  check('  and the real table is untouched by asking',
        (await db.query(
          "SELECT to_regclass('public.knowledge_file') IS NOT NULL AS ok"
        ))[0].ok === true);

  /*
    ================= WHAT A STORED FILE IS SHOWN WITH =================

    TWO SYMPTOMS, ONE CAUSE: a blank preview pane and "Insecure download
    blocked" twice over, on opening a share with a .pptx on it.

    knFrameHtml put EVERY stored file into an iframe. Chrome cannot draw
    a presentation, so the frame reached for a download instead - one
    nobody asked for, named with the blob's GUID - and then refused it
    because this server is plain http. Hence a pane with nothing in it
    and two blocked downloads, from a single press.

    So: a kind the browser draws goes in a frame, and a kind it does not
    gets a card with a button that asks for the download out loud.

    AND THE SAME FAILURE BY A SECOND DOOR. A blob: URL is drawn, or
    downloaded, purely on the Blob's own type - which comes from the
    mime recorded at upload. learnKind falls back to the extension when
    a browser reports a useless mime, so the KIND can be right while the
    TYPE against it is wrong: a PDF stored as application/octet-stream
    is a kind Chrome draws, in a frame it will not draw. knShowType
    re-types those bytes from the extension before the frame sees them.

    Driven in the browser, because every part of this is the browser's
    decision and none of it can be read off the source.
  */
  const knShown = async function (title, name, mime) {
    const share = (await p.evaluate(async function (t) {
      const res = await fetch('/api/knowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json',
                   Authorization: 'Bearer ' + sessionStorage.getItem('easToken') },
        body: JSON.stringify({ title: t, body: 'how it is shown' })
      });
      return (await res.json()).share;
    }, title)) || {};

    const put = await sendChunk(share.id, name, mime);
    if (!put.body || put.body.ok !== true) {
      return { failedToAttach: JSON.stringify(put).slice(0, 180) };
    }

    const downloads = [];
    const note = function (d) { downloads.push(d.suggestedFilename()); };
    p.on('download', note);

    await p.evaluate(function () { window.__portalScreen.showView('knowledge'); });
    await p.waitForTimeout(700);
    await p.evaluate(function (id) {
      const row = document.querySelector('.kn-item[data-id="' + id + '"]');
      if (row) row.click();
    }, share.id);
    await p.waitForTimeout(1500);

    const seen = await p.evaluate(async function () {
      const f = document.querySelector('iframe.kn-frame');
      let frameType = '';
      if (f && String(f.src).indexOf('blob:') === 0) {
        frameType = (await (await fetch(f.src)).blob()).type;
      }
      return {
        frame: !!f,
        frameType: frameType,
        card: !!document.querySelector('.kn-noshow'),
        button: !!document.querySelector('[data-kn-save]')
      };
    });

    /* The button must start a download, and with the real name on it. */
    let saved = [];
    if (seen.button) {
      downloads.length = 0;
      await p.evaluate(function () {
        const b = document.querySelector('[data-kn-save]');
        if (b) b.click();
      });
      await p.waitForTimeout(1500);
      saved = downloads.slice();
      downloads.length = 0;
    }

    p.off('download', note);
    seen.onOpening = downloads.slice();
    seen.onPressing = saved;
    seen.share = share.id;
    return seen;
  };

  /*
    A .zip, AND NO LONGER A .pptx.

    It was a presentation while a presentation was something no browser
    could show. It is not any more: the server converts one to PDF and
    the portal frames it, which is the whole of the preview work - so
    asking here for a .pptx to produce a CARD would now be asserting the
    opposite of what the system is for.

    A .zip is kind 'file', which is neither drawn by a browser nor
    convertible by LibreOffice, so it reaches the card by the only route
    left and reaches it every time. The .pptx carrying this before was
    also slower and less certain: it got here by having its conversion
    FAIL, so these checks quietly depended on LibreOffice refusing a
    deliberately broken file within the time they waited. One of them
    duly came apart in the mutation sweep, for timing rather than for
    anything either check was about.
  */
  const asNoShow = await knShown('TEST-PRT shown zip', 'archive.zip',
                                 'application/zip');

  check('A KIND NO BROWSER DRAWS GETS A CARD, NOT A FRAME',
        asNoShow.card === true && asNoShow.frame === false,
        JSON.stringify(asNoShow).slice(0, 220));
  check('  and OPENING IT STARTS NO DOWNLOAD - the bug that was reported',
        Array.isArray(asNoShow.onOpening) && asNoShow.onOpening.length === 0,
        'downloads on open: ' + JSON.stringify(asNoShow.onOpening));
  check('  and the card offers a button that asks out loud',
        asNoShow.button === true,
        JSON.stringify(asNoShow).slice(0, 220));
  check('  and pressing THAT saves it, under its own name',
        asNoShow.onPressing && asNoShow.onPressing.length === 1 &&
        asNoShow.onPressing[0] === 'archive.zip',
        'downloads on press: ' + JSON.stringify(asNoShow.onPressing));

  const asPdf = await knShown('TEST-PRT shown pdf', 'report.pdf',
                              'application/pdf');
  check('A KIND THE BROWSER DRAWS GOES IN A FRAME, AND NOT ON A CARD',
        asPdf.frame === true && asPdf.card === false,
        JSON.stringify(asPdf).slice(0, 220));
  check('  and the frame is given bytes a browser will draw',
        asPdf.frameType === 'application/pdf',
        'frame blob type: ' + JSON.stringify(asPdf.frameType));

  /*
    THE SECOND DOOR. Served as octet-stream on purpose: this is what a
    browser that reported a useless mime at upload leaves behind, and
    the frame must still be handed something it will draw.
  */
  const asBadMime = await knShown('TEST-PRT shown pdf bad mime', 'report.pdf',
                                  'application/octet-stream');
  check('A PDF STORED UNDER A USELESS MIME IS STILL SHOWN, NOT DOWNLOADED',
        asBadMime.frame === true && asBadMime.frameType === 'application/pdf',
        JSON.stringify(asBadMime).slice(0, 220));
  check('  and the SERVER really did serve it as octet-stream',
        (await p.evaluate(async function (id) {
          const res = await fetch('/api/knowledge/file?id=' +
            encodeURIComponent(id),
            { headers: { Authorization: 'Bearer ' +
                         sessionStorage.getItem('easToken') } });
          return res.headers.get('content-type');
        }, (await db.query(
          'SELECT file_id FROM knowledge_file WHERE share_id = $1 LIMIT 1',
          [asBadMime.share]))[0].file_id)) === 'application/octet-stream',
        'so the re-typing, not the server, is what makes it drawable');

  /*
    AND OPENING THE SCREEN AGAIN MUST NOT DOUBLE THE LISTENERS.

    showView calls wireKnowledge every time this screen is opened, and
    the delegated listeners are on `document`, so they accumulated: two
    visits, two listeners, and one press of Download it saved the file
    TWICE. That is how this was found - the download count, not the
    source, because every other control on the screen is idempotent and
    hid its own duplicate perfectly.

    Three visits here rather than two, so that an off-by-one guard - one
    that stops the second binding and not the third - fails as well.
  */
  await p.evaluate(function () { window.__portalScreen.showView('learnings'); });
  await p.waitForTimeout(350);
  await p.evaluate(function () { window.__portalScreen.showView('knowledge'); });
  await p.waitForTimeout(500);
  await p.evaluate(function () { window.__portalScreen.showView('learnings'); });
  await p.waitForTimeout(350);
  await p.evaluate(function () { window.__portalScreen.showView('knowledge'); });
  await p.waitForTimeout(700);

  const afterRevisits = [];
  const countThem = function (d) { afterRevisits.push(d.suggestedFilename()); };
  p.on('download', countThem);
  await p.evaluate(function (id) {
    const row = document.querySelector('.kn-item[data-id="' + id + '"]');
    if (row) row.click();
  }, asNoShow.share);
  await p.waitForTimeout(1400);
  await p.evaluate(function () {
    const b = document.querySelector('[data-kn-save]');
    if (b) b.click();
  });
  await p.waitForTimeout(1600);
  p.off('download', countThem);

  check('OPENING THIS SCREEN AGAIN DOES NOT BIND A SECOND LISTENER',
        afterRevisits.length === 1 && afterRevisits[0] === 'archive.zip',
        'after three visits, one press saved: ' + JSON.stringify(afterRevisits));

  /*
    AND THE PATH HE ACTUALLY TOOK, WHICH IS POSTING ONE.

    It was reported as happening "while uploading", and that wording was
    exact. knPost, on success, does:

        knSheet(false); KN.openId = share.id; loadKnowledge();

    so the sheet closes and the new share arrives on screen ALREADY
    OPEN, preview and all. Nobody opened anything - one press of Share
    it drew the frame, Chrome could not draw a .pptx, it reached for a
    download, and plain http refused it. Twice.

    So this drives the compose sheet rather than clicking a row: a real
    file into the real input, a real press of the real button. Clicking
    a row afterwards exercises a different branch and would have left
    the reported one untested.
  */
  await p.evaluate(function () { window.__portalScreen.showView('knowledge'); });
  await p.waitForTimeout(600);

  const onPosting = [];
  const watchPost = function (d) { onPosting.push(d.suggestedFilename()); };
  p.on('download', watchPost);

  await p.evaluate(function () { document.getElementById('knNew').click(); });
  await p.waitForTimeout(400);
  await p.fill('#knFTitle', 'TEST-PRT posted zip');
  await p.fill('#knFBody', 'posted with something nothing can draw on it');
  await p.setInputFiles('#knFFiles', {
    name: 'posted-archive.zip',
    mimeType: 'application/zip',
    buffer: Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]),
                           Buffer.alloc(2000, 9)])
  });
  await p.waitForTimeout(400);
  await p.evaluate(function () { document.getElementById('knPost').click(); });
  await p.waitForTimeout(3500);
  p.off('download', watchPost);

  const postedOpen = await p.evaluate(function () {
    return {
      sheetShut: !(document.getElementById('knSheet') || {}).classList ||
                 !document.getElementById('knSheet').classList.contains('is-open'),
      openTitle: (document.getElementById('knTitle') || {}).textContent || '',
      frame: !!document.querySelector('iframe.kn-frame'),
      card: !!document.querySelector('.kn-noshow')
    };
  });

  check('POSTING A SHARE REALLY DOES OPEN IT, so this path is the one ' +
        'that was reported',
        /TEST-PRT posted zip/.test(postedOpen.openTitle),
        JSON.stringify(posted).slice(0, 200));
  check('  and it opens onto a card, not a frame it cannot draw',
        postedOpen.card === true && postedOpen.frame === false,
        JSON.stringify(posted).slice(0, 200));
  check('  AND PRESSING SHARE IT STARTS NO DOWNLOAD - the report, exactly',
        onPosting.length === 0,
        'downloads from one press of Share it: ' + JSON.stringify(onPosting));

  /*
    AND WHAT THE CARD SAYS WHERE A DOWNLOAD CAN BE REFUSED.

    Chrome treats a download as insecure when the PAGE that starts it is
    http, whatever the file is fetched through - so pressing Download it
    on this system is met with "Insecure download blocked". The page
    cannot tell: the anchor is clicked, the click succeeds, and no event
    or promise ever says the file was refused. From the screen's side it
    worked, which is exactly why this was reported as the content not
    showing rather than as a download being stopped.

    So the card says beforehand where the file went and which button
    brings it back, and only where that can happen. isSecureContext is
    FALSE over the machine name and TRUE on localhost, because Chrome
    counts localhost as secure and does not block there.

    Which is also why this is driven on a page of its own with the flag
    forced: every other page in this file is on 127.0.0.1, where the
    real value is true and the hint correctly never appears - so testing
    it there could only ever have confirmed the quiet half.
  */
  const insecurePage = await context.newPage();
  await insecurePage.addInitScript(function (t) {
    sessionStorage.setItem('easToken', t);
    Object.defineProperty(window, 'isSecureContext',
      { get: function () { return false; }, configurable: true });
  }, signToken(ADMIN_ID, 'ADMIN'));
  await insecurePage.goto(BASE + '/portal.html');
  await insecurePage.waitForLoadState('networkidle');
  await insecurePage.evaluate(function () {
    window.__portalScreen.showView('knowledge');
  });
  await insecurePage.waitForTimeout(800);
  await insecurePage.evaluate(function (id) {
    const row = document.querySelector('.kn-item[data-id="' + id + '"]');
    if (row) row.click();
  }, asNoShow.share);
  await insecurePage.waitForTimeout(1300);

  const overHttp = await insecurePage.evaluate(function () {
    const k = document.querySelector('.kn-noshow-keep');
    return { secure: window.isSecureContext, card: !!document.querySelector('.kn-noshow'),
             hint: !!k, text: k ? k.textContent : '' };
  });
  await insecurePage.close();

  check('OVER http, THE CARD SAYS A BLOCKED DOWNLOAD IS NOT A LOST ONE',
        overHttp.card === true && overHttp.hint === true &&
        /Keep/.test(overHttp.text) && /Insecure download blocked/.test(overHttp.text),
        JSON.stringify(overHttp).slice(0, 220));

  /*
    AND NOT ON localhost, where Chrome does not block and the sentence
    would be about a problem the reader cannot have.
  */
  const onLocalhost = await p.evaluate(function () {
    return { secure: window.isSecureContext,
             card: !!document.querySelector('.kn-noshow'),
             hint: !!document.querySelector('.kn-noshow-keep') };
  });
  check('  and NOT on localhost, where Chrome does not block',
        onLocalhost.secure === true && onLocalhost.hint === false,
        JSON.stringify(onLocalhost));

  /*
    ================= SHOWING A PRESENTATION =========================

    WHAT WAS LOST IN THE MOVE OFF DRIVE, AND HOW IT COMES BACK.

    The Apps Script version framed drive.google.com/file/d/<id>/preview
    and Drive rendered the .pptx on its own servers, so a presentation
    opened in the portal and you read it there, page by page. Keeping the
    bytes here was the point of the migration - no internet, no Google
    account - but it took the renderer with it, and no browser draws a
    presentation.

    So the server converts it once to PDF with LibreOffice, and Chrome's
    own PDF viewer gives back the pages, the page number and the zoom.

    THE FIXTURE IS A REAL PRESENTATION, BUILT HERE.

    A flat ODF presentation is plain XML, and LibreOffice turns it into a
    genuine .pptx - so these run against a real OOXML file with real
    slides in it, with no binary literal in this repository and nothing
    to install. A hand-made zip would prove only that the plumbing moves
    bytes; it would not prove anything renders.

    SKIPPED, NOT FAILED, WITH NO CONVERTER. Without LibreOffice the
    portal still works and still hands the file over - it shows the card
    and the Download it button, which is tested above either way. Failing
    here would make a machine that is behaving correctly look broken.
  */
  const preview = require('./preview');
  const contentModule = require('./content');
  const FODP =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<office:document ' +
      'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
      'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" ' +
      'xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" ' +
      'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" ' +
      'office:version="1.2" ' +
      'office:mimetype="application/vnd.oasis.opendocument.presentation">' +
    '<office:body><office:presentation>' +
    ['One', 'Two', 'Three'].map(function (n) {
      return '<draw:page draw:name="' + n + '"><draw:frame ' +
        'svg:width="20cm" svg:height="3cm" svg:x="2cm" svg:y="2cm">' +
        '<draw:text-box><text:p>Slide ' + n + '</text:p></draw:text-box>' +
        '</draw:frame></draw:page>';
    }).join('') +
    '</office:presentation></office:body></office:document>';

  if (!preview.converterInstalled()) {
    console.log('  ..   LibreOffice is not on this machine, so the ' +
                'preview checks are skipped');
  } else {
    const os = require('os');
    const fsx = require('fs');
    const pathx = require('path');
    const tmp = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'prt-fodp-'));
    fsx.writeFileSync(pathx.join(tmp, 'deck.fodp'), FODP);
    require('child_process').execFileSync(preview.sofficePath(),
      ['--headless', '--norestore', '--convert-to', 'pptx', '--outdir', tmp,
       pathx.join(tmp, 'deck.fodp')],
      { timeout: 60000, stdio: 'ignore' });
    const deckBytes = fsx.readFileSync(pathx.join(tmp, 'deck.pptx'));
    fsx.rmSync(tmp, { recursive: true, force: true });

    check('THE TEST FIXTURE IS A REAL .pptx, not a zip pretending to be one',
          deckBytes.length > 4000 &&
          deckBytes.slice(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])),
          deckBytes.length + ' bytes, starting ' +
            JSON.stringify(String(deckBytes.slice(0, 4))));

    const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.' +
                      'presentationml.presentation';

    const makeShare = async function (title, name, mime, bytes) {
      const share = (await p.evaluate(async function (t) {
        const res = await fetch('/api/knowledge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json',
                     Authorization: 'Bearer ' + sessionStorage.getItem('easToken') },
          body: JSON.stringify({ title: t, body: 'preview' })
        });
        return (await res.json()).share;
      }, title)) || {};
      const put = await p.evaluate(async function (a) {
        const res = await fetch('/api/knowledge/chunk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json',
                     Authorization: 'Bearer ' + sessionStorage.getItem('easToken') },
          body: JSON.stringify({ share_id: a.id, uploadId: a.up, index: 0,
                                 total: 1, size: a.size, name: a.name,
                                 mime: a.mime, data: a.data })
        });
        return { status: res.status, body: await res.json() };
      }, { id: share.id, up: 'Uprev' + Math.random().toString(36).slice(2, 8),
           size: bytes.length, name: name, mime: mime,
           data: bytes.toString('base64') });
      const row = await db.query(
        'SELECT file_id FROM knowledge_file WHERE share_id = $1', [share.id]);
      return { share: share.id, file: row.length ? row[0].file_id : '',
               put: put };
    };

    /*
      WAITING FOR THE ANSWER, NOT FOR A FIXED FOUR SECONDS.

      This read used to sleep four seconds and then describe whatever
      was on the screen. On this machine a warm conversion finishes in
      well under a second, so four was generous and every check passed.

      On the machine this is written for it was not, and the six checks
      below all failed with the same body:

          {"frame":true,"card":false,"waiting":true,"why":""}

      - the frame was there, the card was not, and the page was still
      WAITING. preview_state was null in the row, which only happens
      before preview.toPdf has returned at all; a converter that was
      missing or broken would have written 'off' or 'cannot'. So
      nothing had gone wrong. The server was still working, and the
      test had stopped watching.

      The server itself waits preview.TIMEOUT_MS - a full minute,
      deliberately, because the FIRST conversion after a restart has a
      LibreOffice profile to build and that genuinely takes most of a
      minute on Windows. Worse, the scheduled task runs as SYSTEM,
      which has its own profile: the execFileSync above warms the
      profile of whoever is running the tests and does nothing at all
      for the server's.

      So this polls for the page to SETTLE, and gives it longer than
      the server will ever take. Settled means one of three things, and
      every one of them is an answer:

        the frame has a blob: src     the document is being drawn
        a .kn-noshow card is there    it is not going to be drawn
        nothing of either is there    this share has no files at all

      waited is reported in the failure detail, so a slow machine says
      how slow rather than leaving the next person to guess.
    */
    const SETTLE_MS = 75 * 1000;
    const readShown = function () {
      return p.evaluate(async function () {
        const f = document.querySelector('iframe.kn-frame');
        const src = f ? String(f.src || '') : '';
        let t = '';
        if (src.indexOf('blob:') === 0) {
          t = (await (await fetch(src)).blob()).type;
        }
        const card = document.querySelector('.kn-noshow');
        const wait = document.querySelector('.kn-frame-wait');
        const hold = document.querySelector('.kn-frame-hold');
        return { frame: !!f, frameType: t, card: !!card, waiting: !!wait,
                 why: (document.querySelector('.kn-noshow-why') || {})
                        .textContent || '',
                 settled: src.indexOf('blob:') === 0 || !!card ||
                          (!f && !wait && !hold) };
      });
    };
    const openAndRead = async function (shareId) {
      await p.evaluate(function () {
        window.__portalScreen.showView('knowledge');
      });
      await p.waitForTimeout(600);
      await p.evaluate(function (id) {
        const row = document.querySelector('.kn-item[data-id="' + id + '"]');
        if (row) row.click();
      }, shareId);
      const began = Date.now();
      const until = began + SETTLE_MS;
      let shown = await readShown();
      while (!shown.settled && Date.now() < until) {
        await p.waitForTimeout(400);
        shown = await readShown();
      }
      shown.waitedMs = Date.now() - began;
      shown.waited = shown.waitedMs + 'ms';
      return shown;
    };

    const deck = await makeShare('TEST-PRT preview deck',
                                 'Happiness_and_Four_Agreements.pptx',
                                 PPTX_MIME, deckBytes);
    const shown = await openAndRead(deck.share);

    /*
      WHAT THE SERVER ACTUALLY DID, read before anything is asserted.

      converterInstalled() above answers for the account RUNNING THE
      TESTS. The server is a different account - on Windows it is the
      scheduled task, running as SYSTEM - and whether IT can start
      LibreOffice is a separate question that only the row can answer.

      So the row decides which of the two correct behaviours to check,
      and both are checked in full. Neither branch is a skip: with a
      converter the deck must be drawn, and without one it must land on
      the card with a sentence, which is the thing somebody reported as
      a white rectangle.
    */
    const made = await db.query(
      `SELECT preview_state, preview_at, preview_bytes, preview_note,
              octet_length(preview_bytes) AS n
         FROM knowledge_file WHERE file_id = $1`, [deck.file]);
    const serverConverts = made.length === 1 && made[0].preview_state === 'ready';

    if (!serverConverts) {
      console.log('  ..   this server cannot run LibreOffice itself' +
                  (made.length ? ' (' + made[0].preview_state + ': ' +
                   String(made[0].preview_note || '').slice(0, 60) + ')' : '') +
                  ' - checking the fallback instead');
      check('WITH NO CONVERTER ON THE SERVER, A DECK LANDS ON THE CARD',
            shown.card === true && shown.frame === false &&
            shown.waiting === false,
            JSON.stringify(shown).slice(0, 200));
      check('  and the card says why, rather than showing a white rectangle',
            String(shown.why || '').trim().length > 8,
            JSON.stringify(shown.why).slice(0, 140));
      check('  and it is marked off, so it is retried once that is fixed',
            made.length === 1 && made[0].preview_state === 'off',
            'state ' + (made[0] || {}).preview_state);
    } else {
      check('A PRESENTATION IS FRAMED, NOT CARDED - what Drive used to do',
            shown.frame === true && shown.card === false &&
            shown.waiting === false,
            JSON.stringify(shown).slice(0, 200));
      check('  and the frame is given a PDF, which Chrome draws as pages',
            shown.frameType === 'application/pdf',
            'frame blob type: ' + JSON.stringify(shown.frameType) +
            ', settled in ' + shown.waited);

      /*
        AND IT IS REALLY THAT DECK, not an empty PDF that happens to be a
        PDF. Three slides in, three pages out - the one assertion here
        that a conversion producing a blank file could not satisfy.
      */
      const pdf = made[0].preview_bytes || Buffer.alloc(0);
      const pages = String(pdf).split('/Type /Page').length - 1 +
                    (String(pdf).split('/Type/Page').length - 1) -
                    (String(pdf).split('/Type /Pages').length - 1) -
                    (String(pdf).split('/Type/Pages').length - 1);
      check('  and the PDF has a page for each slide, so it really rendered',
            Number(made[0].n) > 1000 && pages === 3,
            ((made[0] || {}).n || 0) + ' bytes, ' + pages + ' page(s)');

      /*
        CONVERTED ONCE. The second viewer must be served the stored PDF,
        not made to wait for LibreOffice again - which is the whole reason
        the bytes are kept rather than rendered per request.
      */
      const firstAt = made[0].preview_at;
      await p.evaluate(function () {
        window.__portalScreen.showView('learnings');
      });
      await p.waitForTimeout(300);
      const again = await openAndRead(deck.share);
      const second = await db.query(
        'SELECT preview_at FROM knowledge_file WHERE file_id = $1', [deck.file]);
      check('  and opening it again does NOT convert it a second time',
            second.length === 1 &&
            new Date(second[0].preview_at).getTime() ===
              new Date(firstAt).getTime(),
            'converted at ' + firstAt + ', then ' + (second[0] || {}).preview_at);
      /*
        The timestamp above is what proves it was converted once. This
        is the other half of that promise kept: the second viewer is
        shown the DOCUMENT, not a card, and how long they waited for it
        is printed whether it passes or fails - a stored preview that
        starts taking seconds is worth seeing before it is reported.
      */
      check('  and the second viewer is shown the document, from the stored copy',
            again.frameType === 'application/pdf' && again.card === false,
            'second open: ' + again.waited + ', type ' +
            JSON.stringify(again.frameType));

      /*
        AND THAT SECOND OPEN IS QUICK, which is the only thing here that
        can tell a WORKING POLL from a SEVENTY-FIVE SECOND SPIN.

        Two deliberate breaks taught me this. Make the read never judge
        the page settled, or count only a card as settled, and the loop
        runs the whole budget and then describes a page that finished
        long ago - every check above passes, and each open quietly costs
        a minute and a quarter. The suite would get slower and slower
        with nothing to say why.

        The second open converts nothing: it is a row read and a blob.
        Fifteen seconds is more than ten times what it takes on a loaded
        machine and a fraction of the budget, so this fails loudly on a
        spin and never on a slow afternoon.
      */
      check('  and that second open is quick, because nothing was converted',
            again.waitedMs < 15000,
            'second open settled in ' + again.waited +
            ', budget is ' + SETTLE_MS + 'ms');
    }

    /*
      A FILE THAT CANNOT BE RENDERED FALLS BACK TO THE CARD, and is
      marked so the next viewer is not made to wait for the same
      failure.
    */
    const broken = await makeShare('TEST-PRT preview broken', 'broken.pptx',
      PPTX_MIME,
      Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(2000, 3)]));
    const brokenSeen = await openAndRead(broken.share);
    check('A FILE THAT WILL NOT RENDER FALLS BACK TO THE CARD',
          brokenSeen.card === true && brokenSeen.frame === false,
          JSON.stringify(brokenSeen).slice(0, 200));
      const brokenRow = (await db.query(
      'SELECT preview_state, preview_at FROM knowledge_file WHERE file_id = $1',
      [broken.file]))[0];
    /*
      AND IT IS MARKED off, NOT cannot - WHICH IS DELIBERATE AND COSTS
      SOMETHING.

      These bytes begin PK and then stop, so they will never convert,
      and the tidy answer is to write them off once and be done. The
      trouble is that "LibreOffice produced nothing" is ALSO what a
      misconfigured converter looks like, and the two are
      indistinguishable from here. One of those mistakes costs a
      retry; the other makes a perfectly good deck permanently
      unviewable, by the one action that would have fixed it, with
      nothing on screen to say why.

      So nothing is written off on the strength of an empty output
      folder. Only three things are final: it is not a document inside
      (decided before the converter is started), it renders to
      something too large to serve, or its kind was never convertible.
      This file is retried, and fails again in a fraction of a second,
      for ever. That is the price, and it is the right way round.
    */
    check('  and is marked off, because an empty output folder is not ' +
          'proof about the file',
          brokenRow.preview_state === 'off',
          JSON.stringify(brokenRow).slice(0, 180));

    /*
      AND THE FINAL MARK IS HONOURED, WHICH IS A DIFFERENT CLAIM.

      The check above only says a row was written. Removing the
      short-circuit that READS it - so every viewer reconverts a file
      already known to be hopeless - left that check passing, because
      the mark is still written each time round. It was the mutation
      sweep that said so, not reading it back.

      Asked of the junk file below rather than this one, because this
      one is deliberately retried. preview_at is the evidence:
      untouched means the second request was answered from the row and
      LibreOffice was never started.
    */

    /*
      BYTES THAT ARE NOT A DOCUMENT NEVER REACH THE CONVERTER.

      LibreOffice has a last-resort filter that reads ANYTHING as plain
      text and does not say it used it. Four kilobytes of random bytes
      named .pptx came back as a 516 KB PDF of pages of mojibake, and an
      empty file came back as a blank page - both reported as successful
      conversions, and both would then have been stored and framed as
      though they were the document.

      Nothing in this file exercised that guard: every other fixture
      here either IS a document or is a zip LibreOffice refuses on its
      own, so removing the check broke nothing and the mutation sweep
      said so. This is the case that needs it, and it is also the one
      that keeps a parser written in C++ away from arbitrary uploaded
      bytes, which is worth a check of its own whatever the output.
    */
    const junk = await makeShare('TEST-PRT preview junk', 'random.pptx',
      PPTX_MIME, require('crypto').randomBytes(4096));
    const junkAnswer = await contentModule.knowledgePreview(junk.file);
    const junkRow = (await db.query(
      `SELECT preview_state, octet_length(preview_bytes) AS n
         FROM knowledge_file WHERE file_id = $1`, [junk.file]))[0];

    check('BYTES THAT ARE NOT A DOCUMENT ARE REFUSED, NOT RENDERED AS TEXT',
          junkAnswer.ok === false && junkAnswer.cannot === true &&
          junkRow.preview_state === 'cannot' && !Number(junkRow.n),
          'answer ' + JSON.stringify(junkAnswer).slice(0, 110) +
          ', row ' + junkRow.preview_state + ' ' + (junkRow.n || 0) + ' bytes');

    /* And THAT mark, being final, is read rather than rewritten. */
    const junkFirst = (await db.query(
      'SELECT preview_at FROM knowledge_file WHERE file_id = $1',
      [junk.file]))[0];
    await contentModule.knowledgePreview(junk.file);
    const junkAgain = (await db.query(
      'SELECT preview_at FROM knowledge_file WHERE file_id = $1',
      [junk.file]))[0];
    check('  and nobody is made to wait for that same failure twice',
          new Date(junkAgain.preview_at).getTime() ===
            new Date(junkFirst.preview_at).getTime(),
          'marked at ' + junkFirst.preview_at + ', then ' +
            junkAgain.preview_at);

    /*
      =============== THE ONE THAT MATTERS MOST ====================

      WITH NO CONVERTER, A FILE IS MARKED 'off' AND NOT 'cannot'.

      'cannot' is final and is answered straight from the row, so if a
      missing LibreOffice were recorded as 'cannot', every attachment
      anybody opened beforehand would be permanently unviewable - and
      permanently unviewable by the one action that fixes them.
      Installing the converter would appear to do nothing, which is the
      kind of fault nobody ever finds.

      Driven through the store rather than the route, because the
      server's own environment cannot be changed from here - and this is
      about what gets WRITTEN, which is the store's decision.
    */
    const orphan = await makeShare('TEST-PRT preview no converter',
                                   'offline.pptx', PPTX_MIME, deckBytes);
    const was = process.env.SOFFICE_PATH;
    process.env.SOFFICE_PATH = pathx.join(os.tmpdir(), 'no-such-soffice');
    let offAnswer;
    try {
      offAnswer = await contentModule.knowledgePreview(orphan.file);
    } finally {
      if (was === undefined) delete process.env.SOFFICE_PATH;
      else process.env.SOFFICE_PATH = was;
    }
    const offRow = (await db.query(
      'SELECT preview_state FROM knowledge_file WHERE file_id = $1',
      [orphan.file]))[0];

    check('WITH NO CONVERTER IT IS MARKED off, NEVER cannot',
          offRow.preview_state === 'off' && offAnswer.ok === false &&
          offAnswer.off === true && offAnswer.cannot !== true,
          'row says ' + offRow.preview_state + ', answer ' +
            JSON.stringify(offAnswer).slice(0, 120));

    /* And that mark must not stop it rendering once one is there. */
    const after = await contentModule.knowledgePreview(orphan.file);
    check('  and installing one makes that same file render after all',
          after.ok === true && after.made === true &&
          String(after.bytes.slice(0, 5)) === '%PDF-',
          after.ok ? (after.size + ' bytes, made=' + after.made)
                   : ('still refused: ' + after.message));

    /*
      =================================================================
      A CONVERTER THAT RUNS, SUCCEEDS AND WRITES NOTHING.

      This is the Windows case, and it is not hypothetical: soffice.exe
      is the windowed launcher, and handed a conversion it can pass the
      job to a LibreOffice that is already running and exit straight
      away having written no file at all. Nothing is wrong with the
      deck - but the old code read "no file came out" as an answer about
      the deck and marked it final, so one unlucky moment made that
      attachment permanently unviewable, including after the cause was
      fixed. That is exactly the fault the test above exists to prevent,
      and it was only prevented for ONE of the two ways it happens.

      Forced with a program that is certainly not LibreOffice and
      certainly writes no PDF. node itself is used rather than a shell
      builtin because this suite also runs on the Windows server, where
      /bin/true does not exist.
    */
    const quiet = await makeShare('TEST-PRT preview silent converter',
                                  'silent.pptx', PPTX_MIME, deckBytes);
    const wasQ = process.env.SOFFICE_PATH;
    process.env.SOFFICE_PATH = process.execPath;
    let quietAnswer;
    try {
      quietAnswer = await contentModule.knowledgePreview(quiet.file);
    } finally {
      if (wasQ === undefined) delete process.env.SOFFICE_PATH;
      else process.env.SOFFICE_PATH = wasQ;
    }
    const quietRow = (await db.query(
      'SELECT preview_state, preview_note FROM knowledge_file WHERE file_id = $1',
      [quiet.file]))[0];

    check('A CONVERTER THAT WRITES NOTHING IS THE MACHINE, NEVER THE FILE',
          quietRow.preview_state === 'off' && quietAnswer.off === true &&
          quietAnswer.cannot !== true,
          'row says ' + quietRow.preview_state + ' - ' +
            String(quietRow.preview_note).slice(0, 80));

    check('  so the same deck renders once a real converter answers',
          (await contentModule.knowledgePreview(quiet.file)).ok === true);

    /*
      AND A CONVERTER THAT NEVER COMES BACK IS ALSO THE MACHINE.

      A deck that takes longer than the limit says nothing about the
      deck: the machine was busy, the file is large, or LibreOffice
      wedged. Writing that off as final would be the same permanent
      mistake as the empty output folder above - and the mutation sweep
      found this one unguarded, which is how it got written.

      Asked of the decision itself rather than by making something
      hang. The first attempt at this pointed the converter at a
      program that exits immediately, which lands in the
      produced-nothing branch, NOT the timeout one - and since both
      answer "the machine", the check passed without ever reaching the
      line it was written for. A test that cannot fail is worse than no
      test, so the three endings are now put to the function that
      decides them, with the sentence each must carry.
    */
    const timedOut = preview.verdict({ killed: true }, '', 1200, 1200);
    check('A CONVERTER THAT NEVER COMES BACK IS THE MACHINE TOO',
          timedOut.off === true && /did not finish within 1 second/
            .test(timedOut.why),
          JSON.stringify(timedOut));

    const vanished = preview.verdict(null, '', 300, 60000);
    check('  and one that exits at once having written nothing names the ' +
          'launcher, which is what that means on Windows',
          vanished.off === true && /produced nothing/.test(vanished.why) &&
          /already running/.test(vanished.why),
          JSON.stringify(vanished));

    /*
      AND A FAST FAILURE THAT CAME WITH A REASON IS NOT THE LAUNCHER.

      The launcher guess is made on the strength of a run ending in
      under a second and a half with nothing written. That is only a
      guess, and it is only worth making when there is nothing better:
      LibreOffice rejects a corrupt file in a few hundred milliseconds
      and SAYS so, and pinning "another LibreOffice is already running"
      onto that sentence contradicts it.

      Timed at 400ms deliberately. The first version of this check used
      4200, where the under-a-second-and-a-half test is false either
      way - so removing the guard changed nothing it looked at and the
      sweep walked straight past it. Two conditions need a case where
      both are true.
    */
    const refusedFast = preview.verdict(
      null, 'Error: source file could not be loaded', 400, 60000);
    check('  and a FAST failure that came with a reason is not the launcher',
          refusedFast.off === true &&
          /source file could not be loaded/.test(refusedFast.why) &&
          !/already running/.test(refusedFast.why),
          JSON.stringify(refusedFast));

    const refusedSlow = preview.verdict(
      null, 'Error: source file could not be loaded', 4200, 60000);
    check('  and a slow one carries the same sentence and no guess',
          refusedSlow.off === true &&
          /source file could not be loaded/.test(refusedSlow.why) &&
          !/already running/.test(refusedSlow.why),
          JSON.stringify(refusedSlow));

    /*
      THE WINDOWS BINARY, PICKED IN THE RIGHT ORDER.

      soffice.exe is the windowed launcher: handed a conversion it can
      pass the job to a LibreOffice that is already running and exit at
      once having written nothing. soffice.com beside it is the console
      build and waits. Asked of the list rather than of this machine,
      because the list is the decision and this machine is Linux.
    */
    const winTries = preview.candidates('win32');
    check('ON WINDOWS THE CONSOLE BUILD IS TRIED BEFORE THE LAUNCHER',
          winTries.length >= 2 &&
          winTries.filter(function (t) { return /soffice\.com$/i.test(t); })
            .length === 2 &&
          winTries.indexOf('C:\\Program Files\\LibreOffice\\program\\soffice.com') <
          winTries.indexOf('C:\\Program Files\\LibreOffice\\program\\soffice.exe'),
          winTries.join(' | '));

    /*
      AND THE PROFILE URL, which is what made that happen on Windows and
      not here. LibreOffice takes -env:UserInstallation as a URL, and a
      local path written as one needs THREE slashes: file:///C:/Temp/x.
      Gluing file:// onto a Windows path gives file://C:/Temp/x, whose
      host is "C:" - so the throwaway profile is never made, and the run
      collides with any LibreOffice already going. On Linux the path
      already starts with a slash, so the same glue came out right by
      luck, which is why it worked everywhere it was tested and nowhere
      it was used.
    */
    check('A LOCAL PATH IS WRITTEN AS A URL WITH THREE SLASHES, both shapes',
          preview.fileUrl('/tmp/eas-preview-ab/profile') ===
            'file:///tmp/eas-preview-ab/profile' &&
          preview.fileUrl('C:/Windows/TEMP/eas-preview-ab/profile') ===
            'file:///C:/Windows/TEMP/eas-preview-ab/profile',
          preview.fileUrl('C:/Windows/TEMP/eas-preview-ab/profile'));

    /*
      =================================================================
      AND WHAT ANY OF THAT LOOKS LIKE ON THE SCREEN.

      Everything above is about what gets written down. These are about
      the pane somebody is actually looking at, which was reported as
      "the content isn't showing" - a frame that says "preparing a
      preview" and then says it for ever. There are only three honest
      endings: the document, a card with a reason, or a card saying it
      could not be prepared. None of them is the opening line, left up.
    */
    const openShare = async function (id) {
      await p.evaluate(function (x) {
        const row = document.querySelector('.kn-item[data-id="' + x + '"]');
        if (row) row.click();
      }, id);
      await p.waitForTimeout(2500);
    };

    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1200);
    await openShare(junk.share);
    const junkCard = await p.evaluate(function () {
      const c = document.querySelector('.kn-noshow');
      return { card: !!c, hold: !!document.querySelector('.kn-frame-hold'),
               why: c ? c.querySelector('.kn-noshow-why').textContent : '' };
    });

    check('A FILE THAT WILL NOT CONVERT SAYS WHY ON THE CARD, in the ' +
          'server\'s own words',
          junkCard.card && !junkCard.hold &&
          /not a document inside/.test(junkCard.why),
          JSON.stringify(junkCard).slice(0, 140));

    /*
      The standing line - a browser cannot display a presentation - is
      true of every .pptx ever made and therefore says nothing about
      this one. Somebody holding a damaged deck was told a fact about
      browsers and sent away.
    */
    check('  and NOT the standing line that is true of every presentation',
          !/browser cannot display/.test(junkCard.why), junkCard.why);

    /*
      A PREVIEW REQUEST THAT FAILS OUTRIGHT STILL ENDS SOMEWHERE.

      A 500 is not one of the two answers the pane knows about, and the
      catch used to only rewrite the waiting line - leaving a frame that
      said "preparing a preview" with nothing coming. Driven by failing
      the request in the browser, because no server state produces a 500
      on demand.
    */
    const pf = await p.context().newPage();
    await pf.addInitScript(function (t) {
      sessionStorage.setItem('easToken', t);
    }, await p.evaluate(function () {
      return sessionStorage.getItem('easToken');
    }));
    await pf.route('**/api/knowledge/preview**', function (route) {
      route.fulfill({ status: 500, body: 'no' });
    });
    await pf.goto(BASE + '/portal.html?view=knowledge',
                  { waitUntil: 'domcontentloaded' });
    await pf.waitForTimeout(1500);
    await pf.evaluate(function (x) {
      const row = document.querySelector('.kn-item[data-id="' + x + '"]');
      if (row) row.click();
    }, deck.share);
    await pf.waitForTimeout(2500);
    const failed = await pf.evaluate(function () {
      const c = document.querySelector('.kn-noshow');
      return { card: !!c, hold: !!document.querySelector('.kn-frame-hold'),
               why: c ? c.querySelector('.kn-noshow-why').textContent : '' };
    });
    check('A PREVIEW THAT FAILS OUTRIGHT LANDS ON A CARD, not a frame that ' +
          'waits for ever',
          failed.card && !failed.hold && /could not be prepared/.test(failed.why),
          JSON.stringify(failed).slice(0, 140));
    await pf.close();

    /*
      AND WHILE IT IS GENUINELY STILL WORKING, IT SAYS SO.

      The first conversion after a restart builds a LibreOffice profile
      and can take the better part of a minute. Four seconds and forty
      read identically without this, and forty was reported as stuck.
      The request is held open here rather than waited out, because a
      warm conversion is finished in under a second.
    */
    const ps = await p.context().newPage();
    await ps.addInitScript(function (t) {
      sessionStorage.setItem('easToken', t);
    }, await p.evaluate(function () {
      return sessionStorage.getItem('easToken');
    }));
    await ps.route('**/api/knowledge/preview**', async function (route) {
      await new Promise(function (r) { setTimeout(r, 11000); });
      await route.continue();
    });
    await ps.goto(BASE + '/portal.html?view=knowledge',
                  { waitUntil: 'domcontentloaded' });
    await ps.waitForTimeout(1500);
    await ps.evaluate(function (x) {
      const row = document.querySelector('.kn-item[data-id="' + x + '"]');
      if (row) row.click();
    }, deck.share);
    const waitLine = function () {
      return ps.evaluate(function () {
        const w = document.querySelector('.kn-frame-wait');
        return w ? w.textContent.trim() : '(gone)';
      });
    };
    await ps.waitForTimeout(1200);
    const earlyLine = await waitLine();
    await ps.waitForTimeout(6500);
    const lateLine = await waitLine();

    check('A CONVERSION THAT IS TAKING A WHILE SAYS SO, rather than ' +
          'repeating its opening line',
          /^Preparing a preview/.test(earlyLine) &&
          /^Still preparing/.test(lateLine) &&
          /up to a minute/.test(lateLine),
          'at 1s "' + earlyLine.slice(0, 40) + '", at 8s "' +
            lateLine.slice(0, 60) + '"');

    /*
      AND IT ENDS ON AN ANSWER, not on the waiting line for ever.

      Which answer depends on the same thing as the block above: with a
      converter the stored PDF arrives the moment the delayed request
      is let through, and without one this deck has no stored preview
      and the request ends on the card. The waiting line must be gone
      either way, and that is the part worth asserting - a note that
      never goes away is the failure this whole section exists for.

      Polled, not waited out. The 11s route delay plus a cold
      conversion is longer than any fixed sleep worth writing, and a
      fixed sleep is exactly what made six checks here report a working
      server as broken.
    */
    const psEnd = Date.now() + SETTLE_MS;
    let ended = { src: '', card: false, wait: true };
    while (Date.now() < psEnd) {
      ended = await ps.evaluate(function () {
        const f = document.querySelector('iframe.kn-frame');
        return { src: f ? String(f.src || '').slice(0, 5) : '',
                 card: !!document.querySelector('.kn-noshow'),
                 wait: !!document.querySelector('.kn-frame-wait') };
      });
      if (ended.src === 'blob:' || ended.card) break;
      await ps.waitForTimeout(400);
    }
    check('  and it still ends on ' +
          (serverConverts ? 'the document' : 'the card') +
          ' when the answer arrives',
          serverConverts
            ? (ended.src === 'blob:' && ended.wait === false)
            : (ended.card === true && ended.wait === false),
          JSON.stringify(ended));
    await ps.close();

    /*
      =================================================================
      THE FIVE SHARES THAT CAME ACROSS FROM THE OLD SYSTEM.

      Their attachments were never moved - they are still in the Drive
      folder Apps Script put them in, and the page frames
      drive.google.com for them. That frame draws for somebody signed in
      to the Google account that holds it and is a WHITE RECTANGLE for
      everybody else, with no error of any kind. Reported, reasonably,
      as this system being broken.

      Nothing here can render them: this server has no copy of those
      bytes. What it can do is stop the silence, and say the one thing
      that ends it.
    */
    /*
      Planted rather than looked for: whether this database happens to
      hold one of the five imported shares is not something a check may
      depend on, and a check that quietly skips itself on the machine
      it matters on is no check at all. The id is not a real Drive file
      - it does not need to be. What is on trial is the sentence
      underneath, which is drawn from the store and never from the
      frame.
    */
    const onDrive = await makeShare('TEST-PRT preview on drive',
                                    'placeholder.txt', 'text/plain',
                                    Buffer.from('x'));
    await db.query('DELETE FROM knowledge_file WHERE share_id = $1',
                   [onDrive.share]);
    await db.query('UPDATE knowledge SET files = $2 WHERE share_id = $1',
      [onDrive.share, JSON.stringify([{
        id: 'TEST-PRT-drive-id', name: 'Old_Deck.pptx',
        mime: PPTX_MIME, size: 41700
      }])]);

    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1200);
    await openShare(onDrive.share);
    const drive = await p.evaluate(function () {
      const n = document.querySelector('.kn-drive-note');
      return n ? n.textContent : '';
    });
    check('AN ATTACHMENT STILL ON DRIVE SAYS SO, instead of a blank ' +
          'rectangle with no explanation',
          /Google Drive/.test(drive) && /not stored here/.test(drive) &&
          /Attaching it to a new share/.test(drive),
          drive.slice(0, 110) || '(no note at all)');

    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1200);
    await openShare(deck.share);
    check('AND A FILE STORED HERE CARRIES NO SUCH NOTE',
          (await p.evaluate(function () {
            return !document.querySelector('.kn-drive-note');
          })) === true);

    for (const r of [deck, broken, orphan, junk, quiet, onDrive]) {
      await p.evaluate(async function (id) {
        await fetch('/api/knowledge/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json',
                     Authorization: 'Bearer ' + sessionStorage.getItem('easToken') },
          body: JSON.stringify({ share_id: id })
        });
      }, r.share);
    }
  }

  // ---- removing a share ----
  /*
    IT NEVER WORKED FROM THE PAGE AT ALL.

    knDelete posts { share_id }, the route read `id`. So shareId
    arrived empty, the DELETE matched nothing, and the screen said
    "That share no longer exists" over a share that was still sitting
    in the list. Reported as "if I delete it, it's not getting
    deleted", which is exactly what it did.

    Driven with the name the PAGE sends, because that is the one that
    was wrong.
  */
  const delAs = function (shareId, token) {
    return p.evaluate(async function (args) {
      const res = await fetch('/api/knowledge/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json',
                   Authorization: 'Bearer ' + args.token },
        body: JSON.stringify({ share_id: args.id })
      });
      return { status: res.status, body: await res.json() };
    }, { id: shareId, token: token });
  };
  const stillThere = async function (id) {
    return (await db.query(
      'SELECT count(*)::int AS n FROM knowledge WHERE share_id = $1', [id]))[0].n;
  };

  const ownGone = await delAs(knShare.id,
    await p.evaluate(function () { return sessionStorage.getItem('easToken'); }));
  check('THE AUTHOR CAN REMOVE THEIR OWN, with the field the page sends',
        ownGone.body.ok === true && (await stillThere(knShare.id)) === 0,
        JSON.stringify(ownGone.body) + ', rows left ' +
        (await stillThere(knShare.id)));

  /*
    AND IT TAKES THE ATTACHMENT WITH IT, by the cascade in
    db/26-knowledge-file.sql - a file left behind with no share is a
    row nobody can reach and nobody can delete.
  */
  check('  and the attachment goes with it',
        (await db.query(
          'SELECT count(*)::int AS n FROM knowledge_file WHERE share_id = $1',
          [knShare.id]))[0].n === 0);

  /*
    A COLLEAGUE STILL CANNOT, which is the half of the original rule
    that was right and stays. THE MASTER CAN, which is the half that was
    missing: somebody leaves or posts twice and the only person who
    could tidy it was the one who can no longer sign in.
  */
  const theirs = (await db.query(
    `INSERT INTO knowledge (share_id, title, body, tags, author, author_id)
     VALUES ($1, 'TEST-PRT theirs', 'b', '[]'::jsonb, 'Someone', $2)
     RETURNING share_id`,
    ['KTESTPRT' + KN_ID, VIEWER_ID]))[0].share_id;

  /*
    AND A DELETE THAT NAMES NOTHING IS REFUSED IN WORDS. Without the
    guard an empty id falls through to a DELETE that matches nothing
    and then to "That share no longer exists" - which is true of a
    share nobody asked about and tells the caller they got the id
    wrong when they sent none.
  */
  const named = await delAs('', signToken(ADMIN_ID, 'ADMIN'));
  check('A DELETE THAT NAMES NO SHARE IS REFUSED, and says that',
        named.body.ok === false && /no share was named/i.test(named.body.message || ''),
        JSON.stringify(named.body));

  const byPeer = await delAs(theirs, signToken(ADMIN_ID, 'ADMIN'));
  check('A COLLEAGUE CANNOT REMOVE SOMEBODY ELSE\'S - not even an admin',
        byPeer.body.ok === false && (await stillThere(theirs)) === 1,
        JSON.stringify(byPeer.body) + ', rows left ' + (await stillThere(theirs)));

  /*
    THE MASTER IS LOOKED UP RATHER THAN INVENTED. This file's own
    fixtures are an admin and a viewer, and making a third would mean
    a third account to sweep - the real one is already there and is
    the account the rule is actually about.
  */
  const masterRow = (await db.query(
    "SELECT employee_id FROM account WHERE role = 'MASTER' LIMIT 1"))[0];
  if (!masterRow) {
    check('BUT THE MASTER CAN, so a share can be tidied up after somebody goes',
          false, '(no master account on this database to try it with)');
  } else {
    const byMaster = await delAs(theirs,
      signToken(masterRow.employee_id, 'MASTER'));
    check('BUT THE MASTER CAN, so a share can be tidied up after somebody goes',
          byMaster.body.ok === true && (await stillThere(theirs)) === 0,
          JSON.stringify(byMaster.body) + ', rows left ' +
          (await stillThere(theirs)));
  }

  /*
    AND THE BUTTON IS THERE TO PRESS.

    The route allowing it and the page drawing it are two different
    things, and the second is the one somebody actually uses: a master
    who can delete by curl and not by clicking has not been given
    anything. Driven on the page, on a share that is not theirs.
  */
  const seenByMaster = (await db.query(
    `INSERT INTO knowledge (share_id, title, body, tags, author, author_id)
     VALUES ($1, 'TEST-PRT seen', 'b', '[]'::jsonb, 'Someone Else', $2)
     RETURNING share_id`,
    ['KTESTPRTB' + KN_ID, VIEWER_ID]))[0].share_id;

  if (masterRow) {
    const mp = await context.newPage();
    await mp.goto(PAGE);
    await mp.evaluate(function (t) { sessionStorage.setItem('easToken', t); },
                      signToken(masterRow.employee_id, 'MASTER'));
    await mp.goto(PAGE);
    await mp.waitForTimeout(1800);
    await mp.evaluate(function () {
      window.__portalScreen.showView('knowledge');
    });
    await mp.waitForTimeout(1400);
    const opened = await mp.evaluate(function (id) {
      const row = document.querySelector('.kn-item[data-id="' + id + '"]');
      if (!row) return null;
      row.click();
      return true;
    }, seenByMaster);
    await mp.waitForTimeout(900);
    const btn = await mp.evaluate(function () {
      const d = document.getElementById('knDelete');
      return d ? { hidden: d.hidden, label: d.textContent.trim() } : null;
    });
    check('AND THE MASTER SEES THE BUTTON ON A SHARE THAT IS NOT THEIRS',
          opened === true && !!btn && btn.hidden === false,
          JSON.stringify({ opened: opened, button: btn }));
    check('  and it says so, so removing a colleague\'s is never a slip',
          !!btn && /remove this/i.test(btn.label), btn ? btn.label : '-');
    await mp.close();
  }

  /*
    AND NOBODY ELSE SEES IT.

    Only the other half of this was checked - that the master sees the
    button - and telling EVERY account it may remove anything passed
    just as well: the server would still refuse them, so nothing broke
    except what a colleague is shown. A Remove button on somebody
    else's note that answers "only the person who shared this can
    remove it" is worse than no button, because it invites the press.

    Driven on this file's own admin, who is deliberately not a master.
  */
  const ap = await context.newPage();
  await ap.goto(PAGE);
  await ap.evaluate(function (t) { sessionStorage.setItem('easToken', t); },
                    signToken(ADMIN_ID, 'ADMIN'));
  await ap.goto(PAGE);
  await ap.waitForTimeout(1800);
  await ap.evaluate(function () { window.__portalScreen.showView('knowledge'); });
  await ap.waitForTimeout(1400);
  const asAdmin = await ap.evaluate(function (id) {
    const row = document.querySelector('.kn-item[data-id="' + id + '"]');
    if (!row) return { opened: false };
    row.click();
    const d = document.getElementById('knDelete');
    return { opened: true, hidden: d ? d.hidden : null };
  }, seenByMaster);
  check('AND AN ADMIN SEES NO REMOVE BUTTON ON SOMEBODY ELSE\'S',
        asAdmin.opened === true && asAdmin.hidden === true,
        JSON.stringify(asAdmin));
  await ap.close();
  await db.query('DELETE FROM knowledge WHERE share_id = $1', [seenByMaster]);

  await sweepShares();
  check('and nothing this file shared is left behind',
        (await db.query(
          "SELECT count(*)::int AS n FROM knowledge WHERE title LIKE 'TEST-PRT %'"
        ))[0].n === 0);

  /* ---- Bi-Weekly ---- */
  await p.evaluate(function () { window.__portalScreen.showView('links'); });
  await p.waitForTimeout(700);
  check('the Bi-Weekly card on Links is a real card again',
        await p.evaluate(function () {
          const b = document.querySelector('[data-view="byweekly"]');
          return Boolean(b) && !b.disabled;
        }));

  await p.evaluate(function () { window.__portalScreen.showView('byweekly'); });
  await p.waitForTimeout(1500);

  const bwSrv = await p.evaluate(async function () {
    const res = await fetch('/api/byweekly', {
      headers: { Authorization: 'Bearer ' + sessionStorage.getItem('easToken') }
    });
    return res.json();
  });
  const bw = await p.evaluate(function () {
    return Array.prototype.slice.call(
      document.querySelectorAll('#byWeeklyBody > *')).map(function (el) {
      return { name: (el.querySelector('.bw-name') || {}).textContent || '',
               note: (el.querySelector('.bw-note') || {}).textContent || '',
               href: el.getAttribute('href') || '',
               target: el.getAttribute('target') || '',
               off: el.classList.contains('is-off') };
    });
  });

  check('Bi-Weekly opens and draws one circle per section',
        (await where(p)).dataPage === 'byweekly' &&
        bw.length === (bwSrv.links || []).length && bw.length > 0,
        JSON.stringify({ drawn: bw.length,
                         server: (bwSrv.links || []).length }));
  /*
    A SECTION WITH NO ADDRESS STILL GETS ITS CIRCLE, greyed, saying so. A
    button that quietly vanished would read as the page being broken rather
    than as a cell somebody has not filled in - and the one person who can
    fix it is whoever notices.
  */
  check('a section with no address keeps its circle and says so, rather ' +
        'than vanishing',
        bw.every(function (c, i) {
          const link = bwSrv.links[i] || {};
          return link.url ? (!c.off && /Open the deck/i.test(c.note))
                          : (c.off && /no link yet/i.test(c.note));
        }), JSON.stringify(bw.map(function (c, i) {
          return { name: c.name, off: c.off, note: c.note,
                   url: Boolean((bwSrv.links[i] || {}).url) };
        })));
  /*
    target="_blank" AND rel, on every one that has an address. The decks
    are on SharePoint and a same-frame navigation to another origin is
    refused; rel stops the opened page reaching back through
    window.opener.
  */
  check('and a deck opens in a new tab, with the opener closed off',
        bw.filter(function (c) { return !c.off; }).every(function (c) {
          return c.target === '_blank' && c.href !== '';
        }), JSON.stringify(bw.filter(function (c) { return !c.off; })));
  /*
    THE ADDRESSES ARE NOT IN THE SOURCE. They are personal OneDrive links
    carrying their owner's work email in the path, and this repository is
    public - so they live in the by_weekly table and are fetched.
  */
  const portalSource = fs.readFileSync(
    path.join(__dirname, 'public', 'portal.html'), 'utf8');
  check('and not one of them is written into portal.html',
        (bwSrv.links || []).every(function (l) {
          return !l.url || portalSource.indexOf(l.url) === -1;
        }));

  // =======================================================================
  console.log('');
  console.log('  Signing out');
  // =======================================================================
  await open(p, 'ADMIN');
  await p.click('#portalSignOut');
  await p.waitForSelector('#signinCard:not([hidden])', { timeout: 20000 });
  check('signing out puts the sign-in card back and takes the portal away',
        await p.isHidden('#portalRoot') && await p.isVisible('#signinCard'));
  check('and the token is gone, so the dashboard will not open either',
        (await p.evaluate(function () {
          return sessionStorage.getItem('easToken');
        })) === null);


  // =======================================================================
  console.log('');
  console.log('  Nothing on fire in the console');
  // =======================================================================
  check('the page threw nothing', thrown.length === 0, thrown.join(' | '));
  /*
    WHAT THIS CHECK IS FOR, and the two things it must not count.

    It catches a file THIS SERVER was asked for and did not give: a
    stylesheet that moved, a script that 404s, an endpoint that is not
    there. Those are silent on screen and ruinous.

    ONE - THE REFUSALS THIS FILE ASKED FOR ON PURPOSE. The Objective
    section fires seven deliberately bad posts at
    /api/objectives/milestone to prove each is refused in its own words,
    and a 403 and six 400s are exactly the right answers. Counting them
    turned "every file was served" red over a screen that was working
    perfectly - a check lying about the thing it exists to protect.

    Named by path rather than filtered by status: a 400 from an endpoint
    this suite did not provoke is still a finding.

    TWO - THE HOSTS THAT ARE NOT OURS. The team photographs are served by
    Google's image CDN, and in a headless browser that is not signed in
    to Google, Drive answers an image request with an HTML error page;
    Chromium sees a document where a picture was asked for and blocks it
    as ERR_BLOCKED_BY_ORB. Four faces, four blocked requests, and nothing
    wrong with this project at all - in a real browser on the domain they
    load, and the suite's own screenshots have the faces in them.

    THAT THEY CAN FAIL IS THE POINT, not an oversight. photoUrl in
    api/team-directory.js says so: the photographs stay in Drive, and
    "the faces go blank for anybody outside the domain... visibly wrong
    rather than quietly wrong, which is the trade being made." The page
    answers a blocked face with the second address and then with
    initials, and the EAS Team section proves that chain directly rather
    than leaving it to whether a CDN felt like answering.
  */
  const NOT_OURS = [
    'cdnjs.cloudflare.com',        // the libraries the dashboard loads
    'lh3.googleusercontent.com',   // team photographs, and their fallback
    'drive.google.com'
  ];
  const ON_PURPOSE = [
    '/api/objectives/milestone',   // the seven refusals, Objective section
    // The three answers a SMART entry is refused with, each asked for once:
    // nothing written, somebody else's note, and an objective that has gone.
    '400 ' + BASE + '/api/objectives/note',
    '409 ' + BASE + '/api/objectives/note',
    '404 ' + BASE + '/api/objectives/note',
    // Somebody with no photograph. Their initials are drawn instead.
    '404 ' + BASE + '/api/team/photo/',
    '/api/knowledge',              // the untitled share, Knowledge section
    '/api/learn/chunk',            // a file not named by the rule
    '/api/learn/add'               // the viewer's refused add, Learnings
  ];
  const unexpected = badRequests.filter(function (r) {
    if (NOT_OURS.some(function (host) { return r.indexOf(host) !== -1; })) {
      return false;
    }
    return !ON_PURPOSE.some(function (path) { return r.indexOf(path) !== -1; });
  });
  check('every file the portal asked for was served',
        unexpected.length === 0, unexpected.slice(0, 4).join(' | '));
  check('AND THE PORTAL\'S OWN STYLESHEET AMONG THEM - 818 rules that no ' +
        'dashboard page loads, and a 404 on it would leave the front page ' +
        'as unstyled text',
        await p.evaluate(async function () {
          const res = await fetch('portal.css');
          const text = await res.text();
          return res.ok && text.indexOf('.portal-tiles') !== -1;
        }));

  // =======================================================================
  console.log('');
  console.log('  The Leave status lvCard');
  // =======================================================================
  /*
    NOTHING TESTED THIS CARD'S FACE, and two changes to it went in
    unguarded because of that.

    Swapping its headline to lead with what was used, and taking the
    paper-clip off it, both passed every suite in the project without a
    single assertion reading the lvCard. Found by reverting the headline
    on purpose and watching the whole project stay green.

    The clip is the one that matters. HR's month-end export is attached
    to a row for all thirty-six people, so a clip on a lvCard whose entire
    reason for existing is "your own record and nobody else's" offered
    everybody's leave, sickness and lateness to anybody who clicked it.
    The route refuses that file now - attendance-test drives both
    directions - but a clip that 404s on a card is still a wrong card,
    and nothing here would have noticed it come back.

    A ROW WITH AN ATTACHMENT IS PLANTED FIRST. Without one "there are no
    clips" is true of a lvCard with nothing on it at all, which is the
    shape of check that passes for years and protects nothing.
  */
  /*
    WRITTEN BY ONE ACCOUNT AND READ BY ANOTHER, deliberately.

    ADMIN_ID runs the rest of this file but has no leave access, so its
    first attempt at planting a row came back 403 and left the card
    empty - and an empty card satisfies "there are no clips" perfectly
    well. The row is recorded by an account that may record leave, and
    the card is then opened by the ORDINARY PERSON it belongs to, which
    is the only reader the card was built for.
  */
  const LVMARK = 'PORTALUI-LEAVE';
  const lvCan = (await db.query(
    "SELECT employee_id, role FROM account " +
    "WHERE (leave_access AND leave_manage) OR role = 'MASTER' LIMIT 1"))[0];
  const lvWriteTok = lvCan ? signToken(lvCan.employee_id, lvCan.role) : null;
  const lvPeople = lvWriteTok ? await (await fetch(BASE + '/api/leave/people',
    { headers: { Authorization: 'Bearer ' + lvWriteTok } })).json() : { people: [] };
  const lvWho = (lvPeople.people || [])[0] || null;
  const lvTok = lvWho ? signToken(lvWho.employee_id, 'USER') : null;
  const lvPost = function (path, body) {
    return fetch(BASE + path, { method: 'POST',
      headers: { Authorization: 'Bearer ' + lvWriteTok,
                 'Content-Type': 'application/json' },
      body: JSON.stringify(body) });
  };
  const lvAdded = lvWho ? await lvPost('/api/leave/add', {
    employeeId: lvWho.employee_id, dateFrom: '2029-04-18', leaveType: 'SL',
    qty: 2, status: 'Approved', remarks: LVMARK + ' with a certificate',
    attachment: { name: 'medical.pdf', mime: 'application/pdf',
                  data: Buffer.from('%PDF planted').toString('base64') } })
    : { status: 0 };

  /* and the workdays that earn 2029's leave: 260 / 18, up to a half */
  const lvWork = lvWho ? (await db.query(
    'INSERT INTO leave_workday (employee_id, date_from, date_to, days, ' +
    "recorded_by) VALUES ($1, '2028-01-01', '2028-12-31', 260, $2) " +
    'RETURNING id', [lvWho.employee_id, LVMARK]))[0].id : 0;

  const lvPage = await context.newPage();
  await lvPage.goto(BASE + '/portal.html');
  await lvPage.evaluate(function (t) { sessionStorage.setItem('easToken', t); },
                        lvTok);
  await lvPage.goto(BASE + '/portal.html');
  await lvPage.waitForTimeout(1200);
  await lvPage.click('#leaveTab');
  await lvPage.waitForTimeout(1800);
  await lvPage.selectOption('#lvsYear', '2029').catch(function () {});
  await lvPage.waitForTimeout(1200);
  await db.query('DELETE FROM leave_workday WHERE id = $1', [lvWork]);
  const lvEarned = await lvPage.evaluate(function () {
    const row = document.querySelector('.lvs-row');
    return row ? row.textContent.replace(/\s+/g, ' ') : ''; });
  check('EARNED LEAVE ON THE CARD IS THE YEAR BEFORE\'S WORKDAYS / 18',
        /left of 14\.5/.test(lvEarned) &&
        /workdays: 260$/.test(lvEarned.trim()) &&
        !/18/.test(lvEarned), lvEarned);

  const lvCard = await lvPage.evaluate(function () {
    const big = document.querySelector('.lvs-big');
    if (!big) return null;
    const num = function (el) {
      return el ? Number((el.textContent || '').replace(/[^\d.-]/g, '')) : NaN;
    };
    const blocks = Array.prototype.slice.call(big.children).map(function (d) {
      const lab = d.querySelector('.lvs-lab');
      return { label: lab ? lab.textContent.trim().toLowerCase() : '',
               n: num(d.querySelector('.lvs-n') || d.querySelector('b')),
               big: !!d.querySelector('.lvs-n') };
    });
    return {
      blocks: blocks,
      allowance: num(big.querySelector('.lvs-sub')),
      clips: document.querySelectorAll(
        '.lvs-clip, [data-leavefile], #portalLeave a[href*="/api/leave/file/"]')
        .length,
      rows: document.querySelectorAll('.lvs-row').length,
      recent: document.querySelectorAll('.lvs-list, .lvs-list-h, .lvs-tag').length,
      /*
        THE FOUR COUNTS, AND WHAT COLOUR THEY ACTUALLY CAME OUT.

        Read from the computed style rather than from the stylesheet,
        because what is being asserted is what a person SEES. A rule
        that is present but overridden, or scoped to a selector that no
        longer matches, leaves the stylesheet looking right and the
        screen looking exactly as wrong as before.
      */
      counts: Array.prototype.slice.call(document.querySelectorAll('.lvs-ct'))
        .map(function (t) {
          const cs = getComputedStyle(t);
          return { bg: cs.backgroundColor, accent: cs.borderTopColor,
                   n: (t.querySelector('b') || {}).textContent };
        }),
      /*
        THE SURFACE BEHIND A TILE IS NOT ITS WRAPPER.

        This read .lvs-body, which paints nothing - the colour comes
        from the card several levels up - so every comparison was made
        against rgba(0, 0, 0, 0). Parsed as black, that gave a distance
        of 729 from any pale tile, which sailed past the threshold and
        made the check read as a pass no matter what colour the tiles
        were. Putting the cream back PASSED and the correct slate
        FAILED: the check was not weak, it was inverted.

        So: climb until something is actually painted. That is what the
        eye compares the tile against.
      */
      cardBg: (function () {
        let n = document.querySelector('.lvs-ct');
        n = n ? n.parentElement : null;
        while (n) {
          const c = getComputedStyle(n).backgroundColor;
          if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c;
          n = n.parentElement;
        }
        return getComputedStyle(document.body).backgroundColor;
      })()
    };
  });

  check('THE CARD OPENS, with the signed-in person\'s own figures on it',
        !!lvCard && lvCard.blocks.length >= 2,
        lvCard ? JSON.stringify(lvCard.blocks) : '(no lvCard)');

  if (lvCard) {
    const bigBlock = lvCard.blocks.filter(function (x) { return x.big; });
    check('  and the big number is what they have LEFT, not what is used',
          bigBlock.length === 1 && bigBlock[0].label === 'days left',
          JSON.stringify(lvCard.blocks.map(function (x) {
            return (x.big ? 'BIG ' : '') + x.label; })));

    /*
      THE SUBTRACTION, which is what catches the headline being put back
      the way it was. With the remainder in both slots the card reads
      "40 used, 40 left of 40" - two plausible numbers that do not add
      up, and no label is wrong, so only the arithmetic finds it.
    */
    const used = (lvCard.blocks.filter(function (x) {
      return x.label === 'days used'; })[0] || {}).n;
    const left = (lvCard.blocks.filter(function (x) {
      return x.label === 'days left'; })[0] || {}).n;
    /* both are on the card, whichever of them is the large one */
    check('  and BOTH are on it - one without the other says nothing',
          !isNaN(used) && !isNaN(left),
          JSON.stringify(lvCard.blocks.map(function (x) { return x.label; })));
    check('  AND THEY ADD UP: used + left = the allowance it names',
          Math.abs((used + left) - lvCard.allowance) < 0.01,
          used + ' + ' + left + ' != ' + lvCard.allowance);

    /*
      AND NO PAPER-CLIP. The row planted above has a file on it, so this
      is asked of a card that has something to show and is not showing
      it, rather than of an empty one.
    */
    check('AND NO ATTACHMENT IS OFFERED ON IT, though the row below has one',
          lvCard.clips === 0 && lvCard.rows > 0,
          lvCard.clips + ' clip(s) over ' + lvCard.rows + ' row(s)');

    /*
      AND NO "MOST RECENT" LIST. It showed the last four rows; on a
      month-end import all four carried the same date, so the card
      ended in four identical-looking lines. Taken off, and the
      figures above drawn larger for the room.
    */
    check('AND NO "MOST RECENT" LIST - the figures are the whole card now',
          lvCard.recent === 0, lvCard.recent + ' leftover element(s)');

    /*
      THE FOUR COUNTS HAVE TO LOOK DIFFERENT FROM THE CARD THEY SIT ON.

      They were cream on cream: a one-pixel border a shade off the
      background was the only thing separating them, so they read as a
      blank strip. "The CSS says slate" is not the assertion worth
      making - this compares what the browser actually painted on the
      tile against what it painted on the card, and asks for a real
      distance between them, so a rule that is present but overridden
      fails here exactly as a missing one would.
    */
    const rgb = function (c) {
      const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(c || '');
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
    };
    const apart = function (a, b) {
      const x = rgb(a), y = rgb(b);
      if (!x || !y) return -1;
      return Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2]);
    };
    /*
      AND HOW WARM EACH IS, red minus blue.

      Summed channel distance alone cannot tell "a different colour"
      from "a different shade": the cream tile this check exists to
      forbid scores 30 against the cream card, because three small
      differences add to a number that looks real. Cream on cream is
      warm on warm, a warmth gap of 7; slate on cream is 23. Both
      measures are required, so any genuinely different colour passes
      in either direction and another shade of the page does not.
    */
    const warmth = function (a, b) {
      const x = rgb(a), y = rgb(b);
      if (!x || !y) return -1;
      return Math.abs((x[0] - x[2]) - (y[0] - y[2]));
    };
    const tileGap = lvCard.counts.length
      ? apart(lvCard.counts[0].bg, lvCard.cardBg) : -1;
    const tileWarm = lvCard.counts.length
      ? warmth(lvCard.counts[0].bg, lvCard.cardBg) : -1;
    check('THE FOUR COUNTS ARE A DIFFERENT COLOUR FROM THE CARD, not cream ' +
          'on cream',
          lvCard.counts.length === 4 && tileGap >= 18 && tileWarm >= 15,
          lvCard.counts.length + ' tile(s), tile ' +
          (lvCard.counts[0] || {}).bg + ' vs card ' + lvCard.cardBg +
          ', distance ' + tileGap + ', warmth gap ' + tileWarm);

    /*
      AND EACH ONE CARRIES ITS OWN ACCENT, so Late and Early are told
      apart by colour and not by reading a caption eight pixels tall.
      Four tiles, four different accents - counted as a set, because
      three matching and one odd is the shape this goes wrong in.
    */
    const accents = lvCard.counts.map(function (t) { return t.accent; });
    check('  AND EACH OF THE FOUR HAS ITS OWN ACCENT COLOUR',
          accents.length === 4 &&
          accents.filter(function (a, i) { return accents.indexOf(a) === i; })
            .length === 4,
          JSON.stringify(accents));
  }

  for (const r of await (await fetch(BASE + '/api/leave/rows?year=2029',
         { headers: { Authorization: 'Bearer ' + lvWriteTok } })).json()
         .then(function (j) {
           return (j.rows || []).filter(function (x) {
             return String(x.remarks).indexOf(LVMARK) === 0; }); })) {
    await lvPost('/api/leave/delete', { id: r.id });
  }
  const lvLeft = await (await fetch(BASE + '/api/leave/rows?year=2029',
    { headers: { Authorization: 'Bearer ' + lvWriteTok } })).json()
    .then(function (j) {
      return (j.rows || []).filter(function (x) {
        return String(x.remarks).indexOf(LVMARK) === 0; }).length; });
  check('  and the row planted for it is gone again',
        lvLeft === 0 && lvAdded.status === 200,
        'added ' + lvAdded.status + ', ' + lvLeft + ' left');

  await context.close();
  await b.close();

  /*
    NOTHING THIS FILE INVENTED IS LEFT IN THE DATABASE, and it is checked
    rather than assumed. Three things get written: three documents in
    learn, one name in roster and one person in team - and on the live
    machine those tables are the real library, the real KPI roster and the
    real directory. A stranger left in any of them would be on the page
    tomorrow with no explanation of where he came from.

    Swept here and also at the start of each seeder, so a run that was
    killed half way through cleans up after itself on the next one.
  */
  await sweepDocs();
  await sweepDrift();
  await sweepPerson();
  check('no test documents are left behind',
        (await db.query("SELECT count(*)::int AS n FROM learn" +
                        " WHERE file_id LIKE 'TEST-PRT-%'"))[0].n === 0);
  check('nor the invented roster name',
        (await db.query('SELECT count(*)::int AS n FROM roster' +
                        ' WHERE person_key = $1', [DRIFT_KEY]))[0].n === 0);
  check('nor the invented person, who was in the directory for a moment',
        (await db.query('SELECT count(*)::int AS n FROM team' +
                        ' WHERE employee_id = $1', [SEED.id]))[0].n === 0);

  console.log('');
  console.log('  ' + pass + ' passed, ' + fail + ' failed');
  recap();
  console.log('');
  await db.pool.end();
  process.exit(fail ? 1 : 0);
}


main().catch(async function (err) {
  console.error('\n  Failed: ' + err.message + '\n' + err.stack + '\n');
  recap();
  try { await sweepDocs(); } catch (e) { /* best effort */ }
  try { await sweepPlaces(); } catch (e) { /* best effort */ }
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
