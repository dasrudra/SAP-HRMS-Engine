/**
 * deploy-check.js - is this machine actually ready to run TVL-EAS.
 * ===========================================================================
 *
 *     cd api
 *     node deploy-check.js
 *
 * Nothing is changed. It looks at this machine and says, in order, what is
 * ready and what is not, and for anything that is not it prints the exact
 * command that fixes it.
 *
 * ---------------------------------------------------------------------------
 * WHY A PROGRAM AND NOT A CHECKLIST
 * ---------------------------------------------------------------------------
 *
 * A checklist says "make sure JWT_SECRET is strong". This says "JWT_SECRET
 * is still the line from env.example, and here is the command". A checklist
 * cannot tell the difference and a checklist is never re-read six weeks
 * later, which is exactly when a machine drifts: a password changes, a
 * service gets set to Manual, a scheduled task gets deleted by somebody
 * tidying up.
 *
 * Run it before showing this to anybody, and run it again any time the
 * system is behaving oddly on one machine and fine on another.
 *
 * ---------------------------------------------------------------------------
 * THREE LEVELS, AND THE DIFFERENCE MATTERS
 * ---------------------------------------------------------------------------
 *
 *   STOP   this does not work, or it works and is unsafe. Exit code 1.
 *   WARN   it works, and something will bite later.
 *   ok     checked, and fine.
 *   ..     could not be checked here, and it says why rather than
 *          claiming a pass. Most of these are the Windows checks seen
 *          from somewhere that is not Windows.
 *
 * NOTHING IS REPORTED AS ok THAT WAS NOT ACTUALLY LOOKED AT. A readiness
 * tool that guesses is worse than no readiness tool, because it is believed.
 */

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const net = require('net');
const dns = require('dns');
const firewall = require('./firewall');
const preview = require('./preview');
const { execFileSync } = require('child_process');

const db = require('./db');
const migrations = require('./migrations');
const backup = require('./backup');
const vendor = require('./vendor');

const WINDOWS = process.platform === 'win32';
const PORT = Number(process.env.PORT || 3000);
const HERE = __dirname;

/* The placeholder values env.example ships with. Finding one of these in a
   real .env means that line was never filled in. */
const PLACEHOLDERS = [
  'put-your-postgres-password-here',
  'run-the-command-above-and-paste-the-result-here'
];

const results = [];
let section = '';


function head(name) { section = name; results.push({ head: name }); }

function add(level, line, fix) {
  results.push({ level: level, line: line, fix: fix, section: section });
}

const ok = (line) => add('ok', line);
const warn = (line, fix) => add('WARN', line, fix);
const stop = (line, fix) => add('STOP', line, fix);
const skip = (line) => add('..', line);


/** A command, or '' if it cannot be run. Never throws. */
/*
  RUNNING A WINDOWS COMMAND, AND KNOWING WHICH OF THREE THINGS HAPPENED.

  This used to return '' for every kind of failure, so a command that was
  REFUSED looked exactly like a command that found nothing. That is how
  this file came to print "no boot task" on a machine where restart-eas
  had said, a minute earlier and in the same folder, that the task was
  installed. schtasks exits non-zero both when the task is absent and
  when a window that is not Administrator is told it may not look - and
  the sentence saying which went to stderr, which was discarded along
  with the exit code.

  Three answers, not one:
    ran false            - the command never ran: not found, or timed out
    ran true, code 0     - it answered, and out is the answer
    ran true, code != 0  - it refused, and err says why

  sh() keeps its old contract - the text, or '' - because nine callers
  read it that way and a partial answer is not an answer. Anything that
  turns a failure into a claim about this machine uses run() instead.
*/
function run(file, args) {
  try {
    const out = execFileSync(file, args,
      { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ran: true, code: 0, out: String(out), err: '' };
  } catch (e) {
    /*
      e.status is the exit code when the command ran and failed. It is
      null when the command never ran at all, and those are not the same
      thing: one is an answer you did not like, the other is no answer.
    */
    const ran = e && typeof e.status === 'number';
    return { ran: !!ran,
             code: ran ? e.status : -1,
             out: e && e.stdout ? String(e.stdout) : '',
             err: e && e.stderr ? String(e.stderr) : '',
             why: String((e && e.code) || (e && e.message) || '') };
  }
}

function sh(file, args) {
  const r = run(file, args);
  return r.code === 0 ? r.out : '';
}


/** Whether something is already answering on a port of this machine. */
function portBusy(port) {
  return new Promise(function (resolve) {
    const probe = net.connect({ host: '127.0.0.1', port: port });
    const done = function (answer) {
      probe.destroy();
      resolve(answer);
    };
    probe.setTimeout(2000);
    probe.on('connect', function () { done(true); });
    probe.on('timeout', function () { done(false); });
    probe.on('error', function () { done(false); });
  });
}


/*
  IS THIS ADDRESS FIXED, OR DOES THE ROUTER LEND IT?

  THE ONE LINK FOR EVERYBODY depends entirely on the answer. The machine
  name cannot be that link - NetBIOS does not cross between sites, which
  is the whole of the Dhaka problem. So the shared link has to be either
  a DNS name somebody at IT creates, or this machine's number.

  A number is only a durable link if it stays this machine's number. On
  DHCP it does not: the router lends it for a few days and is free to
  lend a different one after a reboot, and every bookmark then points at
  whatever machine was handed it next. That is worse than a dead link.

  So this reads the Windows setting rather than guessing from the
  address, because 10.x and 192.168.x are used for both and the range
  says nothing about who assigned it.

  Returns a map of card name -> true (DHCP, lent) / false (static, fixed),
  and {} where it cannot be read - on which nothing is claimed either way.
*/
function dhcpByCard() {
  if (!WINDOWS) return {};
  const out = {};
  const text = sh('netsh', ['interface', 'ip', 'show', 'config']);
  if (!text) return {};

  let card = '';
  String(text).split(/\r?\n/).forEach(function (line) {
    const named = /Configuration for interface "([^"]+)"/.exec(line);
    if (named) { card = named[1]; return; }
    if (!card) return;
    const dhcp = /DHCP enabled:\s*(Yes|No)/i.exec(line);
    if (dhcp) out[card] = /yes/i.test(dhcp[1]);
  });
  return out;
}

/*
  IS THIS PC ON A WINDOWS DOMAIN, AND WHAT IS ITS FULL NAME?

  Worth asking before anybody raises a ticket. The short name
  TVL-EAS-0004 is resolved by NetBIOS, which is why it dies at the site
  boundary. But a domain-joined PC also has a FULL name - 
  tvl-eas-0004.<domain> - and that one is in the domain's DNS, which IS
  site-wide. Where that holds, the other plant can use the full name
  today, the link is the same string everywhere, and nothing has to be
  set up by anybody.

  Reported and not assumed: plenty of machines are in a WORKGROUP, and
  on those this is simply not available. Returns '' when there is no
  domain, when Windows will not say, or when this is not Windows.
*/
/*
  WHICH OF THE THREE NAMES IS THE LINK TO CIRCULATE.

  Separated out and exported because getting it wrong does not look like
  a bug: it looks like a confident line of output telling somebody to
  send the other plant an address that stops being this machine on
  Wednesday. That is what happened, so it is driven in deploy-test with
  fixed inputs rather than by whatever this machine resolves to today.

    'name'      the full name is in DNS AND points at this machine. It
                reaches other sites and Windows keeps it pointing here
                when the router changes the number. The link.
    'stale'     it is in DNS and points SOMEWHERE ELSE. The worst shape:
                the number still works, so the system looks fine from
                here while the name opens another machine.
    'absent'    there is a full name but DNS has never heard of it.
    'none'      this PC has no full name at all.

  A machine with two cards is the ordinary case and only one of them
  need match: DNS carries one address, the request arrives on whichever
  card it arrives on, and the server answers on all of them.
*/
function linkToGive(full, mine, inDns) {
  if (!full) return 'none';
  if (!inDns || !inDns.length) return 'absent';
  return inDns.some(function (ip) { return mine.indexOf(ip) !== -1; })
    ? 'name' : 'stale';
}


/*
  IS THE BOOT TASK THERE - AND IF NOT, IS IT ABSENT OR WAS I REFUSED?

  schtasks exits 1 for both, and the only thing that separates them is
  the line it writes to stderr. Reading the exit code alone made this
  file print "no boot task" at a machine whose task had started the
  server a minute earlier, and send its owner off to install a second
  one. Two tasks on one port is a worse state than the one it was
  wrongly reporting.

  Four answers, and 'unknown' is a real one. A window that is not
  Administrator may be told it cannot look, and this check is normally
  run from the VS Code terminal while restart-eas is run from an
  elevated one - so the two disagreeing is the expected case, not a
  strange one.
*/
function bootTaskVerdict(asked, name) {
  const a = asked || {};
  const want = name || 'TVL-EAS';
  const said = String(a.err || '') + String(a.out || '');
  if (a.code === 0) {
    return String(a.out || '').indexOf(want) !== -1 ? 'present' : 'unknown';
  }
  if (!a.ran) return 'unknown';
  if (/denied|privilege/i.test(said)) return 'refused';
  if (/cannot find|does not exist|no such|not found/i.test(said)) return 'absent';
  return 'unknown';
}


/*
  WHY IS THE BACKUP STALE - and the two answers want opposite fixes.

  This used to say "Older than 36 hours. Run it by hand and read the
  error", for three weeks, while the error sat in the database where
  backupHealth() had already read it and the caller threw it away.

  A run that FAILED is a broken backup, and its own message names what
  broke. A run that SUCCEEDED and was never repeated is a backup that
  works perfectly and that nothing is starting - running one by hand
  fixes nothing there, it is stale again tomorrow. One sentence cannot
  be right about both.

  Pure, and handed the task verdict rather than asking for it, so the
  whole diagnosis can be driven on a machine that has no scheduler.
*/
function backupWhy(health, taskVerdict, staleHours) {
  const h = health || {};
  const why = h.last
    ? ['Older than ' + staleHours + ' hours. A dropped table or a dead disk',
       'now costs everything recorded since then.']
    : ['BACKUP_SCHEDULED is set, so this machine believes backups are',
       'being taken, and not one ever has.'];

  if (h.last && h.lastOk === false) {
    why.push('THE LAST RUN FAILED. What it recorded:');
    why.push('    ' + (h.message || '(it recorded no reason)'));
  } else if (h.last) {
    why.push('The last run SUCCEEDED - ' +
             (h.bytes ? Math.round(h.bytes / 1024) + ' KB' : 'a file') +
             ' written, and ' + (h.count || 0) + ' kept in the folder.');
    why.push('So the backup itself is not broken. Nothing has started');
    why.push('one since, which is a different fault with a different fix.');
  }

  /*
    AND WHETHER ANYTHING IS MEANT TO BE STARTING THEM. backup.js
    --install does not create the task - it PRINTS the schtasks line to
    paste, the same as run-on-boot.js. Setting BACKUP_SCHEDULED=yes and
    never pasting that line leaves exactly this: a machine that believes
    it is backed up nightly and is backed up when somebody remembers.
  */
  if (taskVerdict === 'absent') {
    why.push('AND THERE IS NO NIGHTLY TASK - no "TVL-EAS backup" is');
    why.push('installed, so nothing was ever going to start one. That is');
    why.push('the cause, and running one by hand does not fix it:');
    why.push('    node backup.js --install');
    why.push('then paste the schtasks line it prints, as Administrator.');
  } else if (taskVerdict === 'present') {
    why.push('The nightly task "TVL-EAS backup" does exist, so it is');
    why.push('running and failing, or not running at all. Its last result:');
    why.push('    schtasks /query /tn "TVL-EAS backup" /v /fo list');
  } else if (taskVerdict === 'refused') {
    why.push('Whether a nightly task exists could not be checked from this');
    why.push('window - schtasks says access is denied. Run this again in a');
    why.push('PowerShell opened as Administrator.');
  }

  why.push('To take one now and watch it:');
  why.push('    node backup.js');
  return why;
}


/*
  THE THREE WAYS TO NAME THIS MACHINE - AND THEY ARE ONE MACHINE.

  THE THING TO BE CLEAR ABOUT FIRST, because it is the question that
  actually got asked: these are not three systems. There is one Node
  process, one set of files in api\\public, and one PostgreSQL database.
  A name is only how a browser finds its way to that process. Change a
  page and every name shows the change at once, because there is
  nothing to copy and nothing to keep in step.

  THE SHORT NAME IS THE LINK. It is what has been circulated and what
  everybody at this plant uses, and an earlier version of this file
  told somebody to hand out something else after that had happened,
  which is worse advice than printing nothing. A link already in
  people's hands is a fact; the job here is to say whether it works
  everywhere and what it costs to make it, not to replace it.

  The other two are printed under it as the SAME machine, because they
  are useful for exactly one thing: telling apart "this server is
  down" from "that name did not resolve here". If the number opens and
  the short name does not, nothing is wrong with the system.

  Pure, and exported, so the order can be asserted rather than looked
  at. Returns [{ label, url, note }] with the circulated link first.
*/
function linksFor(verdict, full, cards, bare, port, page) {
  const at = function (host) { return 'http://' + host + ':' + port + page; };
  const out = [{ label: 'THE LINK', url: at(bare),
                 note: 'the one in circulation' }];

  if (full) {
    out.push({ label: 'same machine', url: at(full),
               note: verdict === 'name'
                 ? 'the long way round, for a site where the short one '
                   + 'will not resolve'
                 : 'not resolving yet - see below' });
  }
  cards.forEach(function (n) {
    out.push({ label: 'same machine', url: at(n.address),
               note: n.card + ', lent by the router and it will change' });
  });
  return out;
}


/*
  WHAT DNS ANSWERS FOR A NAME, FROM THIS MACHINE.

  resolve4 and not lookup: lookup asks Windows, which answers from its
  own cache, from the hosts file, and from NetBIOS - none of which the
  other plant has. resolve4 asks the DNS SERVER, which is what a machine
  at the other site would ask, so it is the answer worth reporting.

  Two seconds and then nothing. This runs beside twenty other checks and
  a DNS server that is not answering must not hold the whole report up;
  the caller treats a null as "not in DNS", which is what it looks like
  from everywhere else too.

  Returns an array of addresses, or null if the name is not there or DNS
  did not answer in time.
*/
async function dnsAddresses(name) {
  const resolver = new dns.promises.Resolver({ timeout: 2000, tries: 1 });
  try {
    const found = await resolver.resolve4(String(name));
    return (found && found.length) ? found : null;
  } catch (e) {
    return null;
  }
}


function domainSuffix() {
  if (!WINDOWS) return '';

  /*
    Set by Windows at sign-in on a domain-joined machine. deploy-check
    runs in the person's own Administrator window, so it is there to be
    read; the server itself runs as SYSTEM, where it may not be, which
    is why this is asked here and not at startup.
  */
  const fromEnv = String(process.env.USERDNSDOMAIN || '').trim();
  if (fromEnv) return fromEnv.toLowerCase();

  /* And a second way to ask, for the case where it is not set. */
  const said = sh('powershell', ['-NoProfile', '-Command',
    '(Get-CimInstance Win32_ComputerSystem).Domain']);
  const domain = String(said || '').trim().toLowerCase();
  if (!domain || domain === 'workgroup' || domain.indexOf('.') === -1) return '';
  return domain;
}

function lanAddresses() {
  const cards = require('os').networkInterfaces();
  const out = [];
  Object.keys(cards).forEach(function (card) {
    (cards[card] || []).forEach(function (n) {
      if ((n.family === 'IPv4' || n.family === 4) && !n.internal) {
        out.push({ card: card, address: n.address });
      }
    });
  });
  return out;
}


// ===========================================================================
// Node and the files
// ===========================================================================
function checkBasics() {
  head('THIS MACHINE');

  const major = Number(String(process.versions.node).split('.')[0]);
  if (major >= 18) {
    ok('Node ' + process.versions.node + ' on ' + process.platform);
  } else {
    stop('Node ' + process.versions.node + ' is too old',
         ['Node 18 or newer is needed. Install the current LTS from',
          'nodejs.org, then run this again.']);
  }

  const env = path.join(HERE, '.env');
  if (!fs.existsSync(env)) {
    stop('there is no api\\.env, so nothing can start',
         ['In Terminal 2:',
          '    copy .env.example .env',
          'then open .env and fill in the two values it asks for.']);
    return;
  }
  ok('api\\.env is there');

  /*
    IS THE SECRET IN GIT. The repository is public, so a tracked .env is
    not a worry about tidiness - it is the database password and the token
    signing key published on the internet. .gitignore already covers it;
    this is the check that it is actually working.
  */
  const tracked = sh('git', ['-C', HERE, 'ls-files', '--', '.env']).trim();
  if (tracked) {
    stop('api\\.env IS TRACKED BY GIT - the secrets are published',
         ['    git -C . rm --cached api/.env',
          '    git commit -m "stop tracking api/.env"',
          'Then change the PostgreSQL password and JWT_SECRET, because',
          'both have been public and both are in the history.']);
  } else if (tracked === '' && sh('git', ['-C', HERE, 'rev-parse', '--git-dir'])) {
    ok('api\\.env is not tracked by git, so the secrets stay on this machine');
  } else {
    skip('whether api\\.env is tracked: git did not answer');
  }
}


// ===========================================================================
// The database
// ===========================================================================
async function checkDatabase() {
  /*
    IS ANY MODULE BEING SHADOWED BY A FILE WITH NO EXTENSION.

    require('./content') tries ./content as an exact filename BEFORE
    ./content.js. So a file called `content`, no extension, beside
    content.js is the one that runs - silently, for as long as it is
    there. Editing content.js then changes nothing and every reading
    of the code is correct about a file nobody is running.

    It happened: an api\content dated a week before its .js, and six
    rounds went into an attachment bug whose whole cause was that one
    extra file. It is a second to check and it is checked here too,
    because this is the tool somebody runs when a thing will not work.
  */
  const ghosts = fs.readdirSync(__dirname)
    .filter(function (f) { return f.indexOf('.') === -1; })
    .filter(function (f) {
      try { return fs.statSync(path.join(__dirname, f)).isFile(); }
      catch (e) { return false; }
    })
    .filter(function (f) { return fs.existsSync(path.join(__dirname, f + '.js')); });

  if (ghosts.length) {
    stop(ghosts.length + ' file(s) with no extension are hiding a .js beside them: ' +
         ghosts.join(', '),
         ['Node loads an exact filename before it tries .js, so these are',
          'what runs and the .js files next to them are ignored. Editing',
          'the .js changes nothing at all. Delete them:'].concat(
            ghosts.map(function (f) { return '    del "' + path.join(__dirname, f) + '"'; })));
  } else {
    ok('no stray file is hiding a .js module beside it');
  }

  head('THE DATABASE');

  const where = (process.env.PGHOST || '127.0.0.1') + ':' +
                (process.env.PGPORT || 5432);

  let rows;
  try {
    rows = await db.query(
      'SELECT version() AS v, current_database() AS d, current_user AS u');
  } catch (e) {
    stop('cannot reach PostgreSQL at ' + where + ' - ' + e.message,
         ['Open pgAdmin. If the server will not connect there either, it is',
          'not running: Windows key, "services", find postgresql-x64-NN and',
          'Start it.',
          'If pgAdmin connects but this does not, the port or the password in',
          'api\\.env is wrong. In pgAdmin: right-click the server,',
          'Properties, Connection, and read the port off it.']);
    return false;
  }

  const v = String(rows[0].v).split(' ').slice(0, 2).join(' ');
  ok(v + ' at ' + where + ', database ' + rows[0].d + ', as ' + rows[0].u);

  /*
    IS THE SCHEMA CURRENT. Named tables rather than a count, because a
    count cannot say WHICH migration was missed, and "run them all again"
    is not advice anybody should act on against a live database.
  */
  /*
    THIS LIST STOPPED AT 23 AND SIX MIGRATIONS WENT BY.

    The whole point of naming tables rather than counting them is to say
    WHICH file was missed - and it only knew about three. So when
    db/26-knowledge-file.sql was never run on the machine this checks,
    this said "25 tables, and the three newest are all there" and meant
    it: the three it knew about were there. Every attachment failed for
    weeks and the one tool whose job is to catch exactly that reported
    all clear.

    Everything from 21 onwards is here now, and anything added after
    this belongs here on the same day it is written.
  */
  /*
    WHAT THE DATABASE MUST HOLD, from migrations.js - the same list the
    server reads at startup and the same one fail() blames when a screen
    will not load. It used to be written out twice, which is exactly how
    32-objective-track.sql came to be missing from this copy: a list
    nobody else reads is a list nobody notices is stale.
  */
  const needed = migrations.needed;
  const neededColumns = migrations.neededColumns;

  const have = (await db.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public'`)).map(function (r) { return r.table_name; });

  const missing = Object.keys(needed).filter(function (t) {
    return have.indexOf(t) === -1;
  });
  if (missing.length) {
    stop(missing.length + ' table(s) are missing: ' + missing.join(', '),
         ['In pgAdmin, signed in as postgres: Query Tool, Open File, pick',
          'each of these in order, F5 after each one:'].concat(
            missing.map(function (t) { return '    ' + needed[t]; })));
  } else {
    ok(have.length + ' tables, and every migration\u2019s own table is there');
  }

  /* ---- and the columns the later migrations added ---- */
  const cols = await db.query(
    `SELECT table_name || '.' || column_name AS c
       FROM information_schema.columns WHERE table_schema = 'public'`);
  const haveCols = cols.map(function (r) { return r.c; });
  const missingCols = Object.keys(neededColumns).filter(function (c) {
    return haveCols.indexOf(c) === -1;
  });
  if (missingCols.length) {
    stop(missingCols.length + ' column(s) are missing: ' + missingCols.join(', '),
         ['In pgAdmin, signed in as postgres: Query Tool, Open File, pick',
          'each of these in order, F5 after each one:'].concat(
            missingCols.map(function (c) { return '    ' + neededColumns[c]; })));
  } else {
    ok('and every column the later migrations added');
  }

  /*
    ---- CAN THE API ACCOUNT ACTUALLY WRITE TO THEM ----

    A table can be there and still be unusable. This server connects as
    tvl_api and the tables are created by postgres, so a migration run
    without its GRANT leaves a table that exists, that postgres can read
    in pgAdmin, and that the API cannot write a byte to. The failure
    then arrives as a 500 from somewhere else entirely.

    Asked rather than assumed, of the stores that take uploads.
  */
  const writable = [];
  for (const t of ['knowledge_file', 'leave_file', 'leave_workday',
                   'leave_el',
                   'learn_file',
                   'learn_file_part', 'work_item', 'work_person',
                   'work_step', 'work_note', 'work_file']) {
    if (have.indexOf(t) === -1) continue;
    const may = await db.query(
      `SELECT has_table_privilege($1, $2, 'INSERT') AS ins,
              has_table_privilege($1, $2, 'SELECT') AS sel`,
      [process.env.PGUSER || 'postgres', t]);
    if (!may[0] || !may[0].ins || !may[0].sel) writable.push(t);
  }
  const asWho = process.env.PGUSER || 'postgres';
  if (writable.length) {
    stop(asWho + ' cannot write to: ' + writable.join(', '),
         ['The table is there but this server may not use it, so every',
          'upload fails with a message about something else. Run the',
          'GRANT at the end of the matching db\\*.sql as postgres.']);
  } else {
    /*
      THE ACCOUNT IS NAMED, because that is the whole of the question.
      pgAdmin connects as postgres and the server connects as tvl_api,
      so "the table is there" can be true in one window and useless in
      the other - and a check that does not say whose permission it
      asked about invites exactly that confusion.
    */
    ok('and ' + asWho + ' may write to the attachment stores');
  }

  // ---- is there anything in it ------------------------------------------
  const counts = {};
  for (const table of ['ticket', 'team', 'account', 'learn']) {
    if (have.indexOf(table) === -1) continue;
    try {
      counts[table] = (await db.query(
        'SELECT count(*)::int AS n FROM ' + table))[0].n;
    } catch (e) { /* reported by the missing-table check above */ }
  }
  const loaded = Object.keys(counts).map(function (t) {
    return counts[t] + ' ' + t;
  }).join(', ');

  if (!counts.ticket) {
    warn('the ticket table is empty' + (loaded ? ' (' + loaded + ')' : ''),
         ['Nothing is broken, but every KPI screen will read zero. Load the',
          'data with the importers in api\\ - node import-tickets.js and',
          'the others - or restore a dump with node backup.js --restore.']);
  } else {
    ok(loaded);
  }

  // ---- is there somebody who can administer it --------------------------
  if (have.indexOf('account') !== -1) {
    const masters = (await db.query(
      "SELECT count(*)::int AS n FROM account WHERE role = 'MASTER'"))[0].n;
    if (!masters) {
      stop('no account has the MASTER role',
           ['Nobody can open the Master screen, change roles, or open sign',
            '-ups. Promote yourself in pgAdmin:',
            "    UPDATE account SET role = 'MASTER' WHERE employee_id = '<yours>';"]);
    } else {
      ok(masters + ' account(s) can administer the system');
    }
  }

  // ---- does PostgreSQL come back by itself after a reboot ---------------
  if (!WINDOWS) {
    skip('whether PostgreSQL starts with Windows: this is ' + process.platform);
  } else {
    const services = sh('sc', ['query', 'state=', 'all']);
    const names = (services.match(/SERVICE_NAME:\s*(postgresql[^\r\n]*)/gi) || [])
      .map(function (l) { return l.split(':')[1].trim(); });

    if (!names.length) {
      warn('no PostgreSQL Windows service found',
           ['If PostgreSQL was installed by the normal installer there should',
            'be one. Without it the database does not come back after a',
            'reboot and this system starts to nothing.']);
    } else {
      const auto = names.filter(function (n) {
        return /AUTO_START/i.test(sh('sc', ['qc', n]));
      });
      if (auto.length) {
        ok(auto.join(', ') + ' starts automatically with Windows');
      } else {
        stop(names.join(', ') + ' is NOT set to start automatically',
             ['After the next reboot the database will not be running and',
              'every screen will fail. In a Command Prompt opened as',
              'Administrator:',
              '    sc config ' + names[0] + ' start= auto']);
      }
    }
  }

  return true;
}


// ===========================================================================
// Secrets
// ===========================================================================
function checkSecrets() {
  head('SIGN-IN AND SECRETS');

  const secret = String(process.env.JWT_SECRET || '');
  const generate = 'node -e "console.log(require(\'crypto\')' +
                   '.randomBytes(48).toString(\'base64\'))"';

  if (!secret) {
    stop('JWT_SECRET is not set, so the server refuses to start',
         ['Generate one and paste it into api\\.env as JWT_SECRET=',
          '    ' + generate]);
  } else if (PLACEHOLDERS.indexOf(secret) !== -1) {
    stop('JWT_SECRET IS STILL THE LINE FROM env.example',
         ['That line is in the public repository. Anybody who reads it can',
          'mint a token that says they are an ADMIN, sign in as nobody, and',
          'read the whole directory. Replace it before one colleague uses',
          'this:',
          '    ' + generate,
          'Everybody signed in now will be asked to sign in once more. That',
          'is the whole cost.']);
  } else if (secret.length < 32) {
    stop('JWT_SECRET is only ' + secret.length + ' characters',
         ['Short enough to guess offline. 32 is the floor the server',
          'enforces; 64 costs nothing:',
          '    ' + generate]);
  } else {
    ok('JWT_SECRET is set, ' + secret.length + ' characters');
  }

  const pw = String(process.env.PGPASSWORD || '');
  if (!pw) {
    warn('PGPASSWORD is not set',
         ['It works if PostgreSQL is trusting local connections, and it',
          'stops working the moment this moves to a server.']);
  } else if (PLACEHOLDERS.indexOf(pw) !== -1) {
    stop('PGPASSWORD is still the placeholder from env.example',
         ['Put the real postgres password in api\\.env.']);
  } else {
    ok('PGPASSWORD is set');
  }

  const origins = String(process.env.ALLOWED_ORIGINS || '');
  if (origins.indexOf('*') !== -1) {
    stop('ALLOWED_ORIGINS contains * - any website can read this API',
         ['Name the sites instead, comma separated:',
          '    ALLOWED_ORIGINS=https://tvl-eas.blogspot.com,http://localhost:' +
          PORT]);
  } else if (!origins) {
    warn('ALLOWED_ORIGINS is not set',
         ['Only matters for the pages embedded in the Blogger site; the',
          'screens served by this system are same-origin and unaffected.']);
  } else {
    ok('ALLOWED_ORIGINS names ' + origins.split(',').length + ' site(s), no *');
  }

  /*
    HTTPS PAGES CANNOT CALL AN HTTP API, AND THIS IS AN HTTP API.

    tvl-eas.blogspot.com is served over HTTPS by Google and cannot be served
    any other way. A browser refuses outright to let an HTTPS page fetch
    from an http:// address - it is called mixed content, it is not a
    warning, and it is not something a setting on this side can allow.

    So while this runs on a PC with no certificate, the Blogger pages
    cannot reach it. The screens this system serves itself are unaffected:
    they are HTTP pages calling an HTTP API on the same address, which is
    ordinary same-origin traffic.

    Worth saying out loud because the symptom is a dead screen with a
    console message nobody is looking at, and because the obvious guess -
    that CORS is misconfigured - sends you to the one setting that cannot
    fix it.
  */
  const secure = origins.split(',')
    .map(function (s) { return s.trim(); })
    .filter(function (s) { return /^https:\/\//i.test(s); });

  if (secure.length) {
    warn(secure.length + ' allowed origin(s) are https, and this server is ' +
         'plain http',
         ['A browser blocks an HTTPS page from calling an HTTP API outright,',
          'so these cannot reach this machine whatever CORS says:'].concat(
            secure.map(function (s) { return '    ' + s; }),
            ['It matters the day the Blogger site is meant to read from',
             'here, and the only fix then is a certificate, which is a job',
             'for the IT team and a real domain name.',
             'See THE DOWNLOADS entry below for what http costs TODAY.']));
  }
}


// ===========================================================================
// Who can reach it
// ===========================================================================
async function checkReach() {
  head('WHO CAN REACH IT');

  const host = process.env.HOST || '0.0.0.0';
  const lan = lanAddresses();

  if (host !== '0.0.0.0') {
    warn('HOST is ' + host + ', so this machine is the only one that can ' +
         'reach it',
         ['Right while testing alone. Remove the HOST line from api\\.env',
          'when colleagues need to use it.']);
  } else if (!lan.length) {
    warn('no network address found, so nobody else can reach this machine',
         ['Plug in the cable or join the office wi-fi.']);
  } else {
    ok('answers on every network card');
    /*
      ONE LINK FOR EVERY SITE, which is what was actually asked for.

      There are three ways to name this machine and only one of them is
      the link to circulate:

        the number        10.203.x.y - resolves nowhere, so it needs no
                          DNS at all, and that is its only virtue. It is
                          LENT BY THE ROUTER. It has already changed
                          three times while this was being built, and
                          the one handed to the other plant on Monday
                          was pointing at a different machine by
                          Wednesday. That is the whole of "they cannot
                          reach it": the address was not this machine
                          any more.

        the short name    TVL-EAS-0004 - resolved by NetBIOS, which does
                          not cross between sites. Perfect in this
                          building, DNS_PROBE_FINISHED_NXDOMAIN at the
                          other plant, and it reads as the server being
                          down.

        the full name     tvl-eas-0004.<domain> - in the company's DNS,
                          which IS site-wide, and which Windows updates
                          itself every time the router hands this PC a
                          different number. It is the only one of the
                          three that survives both problems at once.

      So where the full name exists AND DNS has the right address for
      it, it is the link, and the number is demoted to a fallback. Where
      it does not, the number leads and the reason is printed.

      Checked rather than assumed, because the one way this goes wrong
      is silent: Windows registers its address in DNS when it joins a
      network, and on a card where that is turned off it does not. The
      name then resolves to whatever it had last time, which is the same
      failure as the lent number, wearing a name that looks permanent.
    */
    const dhcp = dhcpByCard();
    const bare = require('os').hostname();
    const dom = domainSuffix();
    const full = dom ? bare.toLowerCase() + '.' + dom : '';
    const mine = lan.map(function (n) { return n.address; });
    const inDns = full ? await dnsAddresses(full) : null;
    const verdict = linkToGive(full, mine, inDns);
    const dnsRight = verdict === 'name';

    /*
      THE PAGE, NOT THE BARE ADDRESS. http://<name>:3000 on its own
      lands on KPI 1 - the root has redirected there since long before
      the portal existed. The link people were given ends in
      /portal.html, so that is what this prints, or the list here and
      the link in everybody's bookmarks would not be the same thing.
    */
    const PAGE = '/portal.html';
    linksFor(verdict, full, lan, bare, PORT, PAGE).forEach(function (l) {
      ok('  ' + (l.label + '          ').slice(0, 17) + l.url +
         (l.note ? '   (' + l.note + ')' : ''));
    });
    skip('all of those are ONE server, one set of files, one database -');
    skip('a name is only how a browser finds it. Change a page and every');
    skip('one of them shows the change at once; there is nothing to copy');

    /*
      WHETHER THE SHORT NAME CAN WORK AT ANOTHER SITE.

      It is not resolved by NetBIOS alone. A domain-joined PC takes a
      single-label name, appends its own DNS suffix and asks DNS - so
      TVL-EAS-0004 becomes tvl-eas-0004.<domain> on the asking machine
      and is answered site-wide. That is why the short link works here
      and it is what has to be true at the other plant too.

      Two things have to hold, and only one of them is on this machine:

        this end    DNS has to carry the right address for this PC.
                    Checked below, because Windows does not always
                    register it - on a card with that tick box off it
                    does not, and then the name resolves nowhere.

        their end   their PCs have to append the same suffix. That is
                    their DHCP or group policy, one line, and once it
                    is set the link already in circulation works at
                    their site with nobody changing a bookmark.
    */
    if (verdict === 'name') {
      ok('  DNS carries the right address for this machine, so the short ' +
         'name can resolve anywhere the suffix is set');
      skip('if the other plant still cannot open it, it is their end: the');
      skip('short name needs ' + dom + ' in their DNS suffix search list');
      skip('(DHCP option 015, or group policy), OR a GlobalNames entry for');
      skip(bare.toLowerCase() + ' in the company DNS. Either is one line,');
      skip('set once by IT, and then the circulated link works everywhere');
      skip('meanwhile the second link above reaches the same page today');
    }

    if (verdict === 'stale') {
      stop('DNS HAS THE WRONG ADDRESS FOR ' + full + ': it says ' +
           inDns.join(', ') + ' and this machine is ' + mine.join(', '),
           ['So the full name opens somebody else\u2019s machine, or',
            'nothing, while the number still works - which is the most',
            'confusing shape this can take.',
            'Windows did not register its new address, which is a tick box',
            'per network card. On this PC:',
            '    ipconfig /registerdns',
            'then run this again. If it is still wrong, the card has',
            '"Register this connection\u2019s addresses in DNS" turned off:',
            '    Network Connections > the card > Properties > IPv4 >',
            '    Advanced > DNS > tick it, then ipconfig /registerdns']);
    } else if (verdict === 'absent') {
      warn('DNS HAS NO ADDRESS FOR THIS MACHINE, so the short name can ' +
           'only work in this building',
           ['A PC at another site turns ' + bare + ' into ' + full + ' and',
            'asks DNS. DNS has never heard of it, so the link fails there',
            'however their network is set up - and it fails here the',
            'moment NetBIOS is not available either.',
            'On this PC, in a Command Prompt as Administrator:',
            '    ipconfig /registerdns',
            'THEN WAIT. That command only ASKS - Windows itself says any',
            'error turns up in the Event Viewer in 15 minutes - so running',
            'this check straight afterwards proves nothing. Give it a few',
            'minutes and run it again.',
            'If it still does not appear, one of two things. The card has',
            '"Register this connection\u2019s addresses in DNS" turned off:',
            '    Network Connections > the card > Properties > IPv4 >',
            '    Advanced > DNS > tick it, then ipconfig /registerdns',
            'Or the ' + dom + ' zone does not accept updates from PCs at',
            'all, which is common and is not something this machine can',
            'change. Either way the end of it is the same ask to IT:',
            '    an A record for ' + bare.toLowerCase() + ' at ' +
              (mine[0] || 'this machine'),
            'one record, set once, and the link already in circulation',
            'then works at every plant with nobody changing a bookmark.']);
    } else if (verdict === 'none' && WINDOWS) {
      skip('this PC is not on a Windows domain, so there is no DNS name');
      skip('for it at all and the short name is NetBIOS only - which is');
      skip('this building. Another site needs the number, and the number');
      skip('is lent. Joining the domain is what makes one link possible.');
    }

    /*
      AND WHETHER THAT LINK WILL STILL BE RIGHT NEXT WEEK.

      A lent address that everybody has bookmarked is a failure that
      arrives later, with no cause anybody can see, and lands as "the
      system is down". It has already happened here: the number given to
      the other plant on Monday was somebody else's by Wednesday.

      BUT IT IS ONLY A STOP WHILE THE NUMBER IS THE LINK. Once the full
      name is in DNS and pointing here, Windows moves that record itself
      every time the router changes the number, and a bookmark on the
      name simply follows. Still worth a reservation one day; not worth
      raising a ticket over, and certainly not worth a STOP on a list
      where two other things genuinely are.
    */
    const lent = lan.filter(function (n) { return dhcp[n.card] === true; });
    const fixed = lan.filter(function (n) { return dhcp[n.card] === false; });

    if (fixed.length) {
      ok('  ' + fixed[0].address + ' is set on this machine, so it stays ' +
         'this machine\u2019s');
    }
    if (lent.length && dnsRight) {
      ok('  the number is lent and will change - the name above will ' +
         'follow it');
    } else if (lent.length) {
      /*
        A WARN AND NOT A STOP, AND THE DIFFERENCE MATTERS.

        This said THE LINK PEOPLE BOOKMARK WILL BREAK. The link people
        here have bookmarked is a NAME, and a name is looked up again on
        every single visit - so the router handing this PC a different
        number does not break it. What a changing number breaks is a
        bookmark of the NUMBER, which is why the number is not the thing
        to hand out, and that is worth saying plainly rather than
        shouting about a link that is fine.

        A STOP on this list means the system does not work. Calling
        something a STOP when the thing it names is still working is how
        a list like this stops being read - and it was crowding out the
        one real STOP underneath it.
      */
      const several = lan.length > 1;
      warn('the number above is lent by the router and will change - hand ' +
           'out the name, not the number',
           ['DHCP is on for ' + lent.map(function (n) { return n.card; })
              .join(' and ') + '. The router may hand this PC a different',
            'number after a reboot. It has already changed more than once.',
            'THE LINK IN CIRCULATION IS NOT AFFECTED. It is a name, and a',
            'name is looked up fresh on every visit, so it follows this',
            'machine to whatever number the router gives it. Only a',
            'bookmark of the number breaks - which is the reason to send',
            'people the first link above and never this one.']
             .concat(several
               ? ['AND THIS MACHINE HAS ' + lan.length + ' NETWORK CARDS - ' +
                    lan.map(function (n) { return n.card; }).join(', ') + ' -',
                  'each with its own number from the router, so the number',
                  'also changes when the cable goes in or comes out. A',
                  'reservation would have to be asked for on each card. The',
                  'name covers all of them for nothing.']
               : [])
             .concat(['To pin it anyway, ask IT for ONE of these:',
                      '    a DHCP reservation for ' + lent[0].address +
                        ' on ' + require('os').hostname(),
                      '    or a DNS name, e.g. tvl-eas, pointing at ' +
                        lent[0].address]));
    }
    if (!lent.length && !fixed.length) {
      skip('whether that address is fixed or lent: Windows did not say');
    }

    /*
      WHY THE NAME IS NOT THE LINK TO CIRCULATE.

      This came in as "a user from Dhaka cannot connect", and then as
      "they should use the same link as ours". Both have the same cause
      and the same answer, and it is said here because this is the list
      people copy an address out of.
    */
    skip('EVERYBODY HERE reaches this machine without anything being');
    skip('routed - same building, same network, and the short name is');
    skip('answered locally. The other plant is a different site: their');
    skip('request has to cross between the two AND the name has to');
    skip('resolve at their end. That is the whole difference between the');
    skip('two zones - not a setting here and not a fault in the system.');
    skip('TO SEPARATE THE TWO, in PowerShell at that site, in this order:');
    skip('    Resolve-DnsName ' + (full || bare));
    skip('    Test-NetConnection ' +
         (lan[0] ? lan[0].address : 'this-machine') + ' -Port ' + PORT);
    skip('the first failing and the second working is a NAME problem at');
    skip('their end, which is the suffix line above and nothing to do');
    skip('with this machine. Both failing is a routing job for IT.');
    /*
      AND NOT ping, WHICH ANSWERS A DIFFERENT QUESTION.

      Plenty of company networks drop ICMP while routing TCP perfectly
      well, so a ping that times out says nothing about whether this
      server is reachable - and sends somebody off hunting a routing
      fault that is not there. Test-NetConnection opens the actual port.
    */
    skip('TcpTestSucceeded False there is an IT routing job, not a');
    skip('setting on this machine. ping is no use - it tests ICMP, which');
    skip('many company networks drop while routing this port fine');
    /*
      AND THE THIRD ANSWER, WHICH IS NEITHER OF THE OTHER TWO.

      Test-NetConnection goes straight out; a browser on a company PC
      usually goes through a proxy, and a proxy asked for an address
      inside the building answers with its own refusal page. So the port
      opening while the browser does not is not a contradiction and not
      this machine - it is one line in their proxy bypass list. Named
      because otherwise it reads as the test disagreeing with the
      screen, which sends everybody back to the server.
    */
    skip('TcpTestSucceeded True and the browser still failing is their');
    skip('proxy, not this machine - their IT adds this address to the');
    skip('proxy bypass list, or they open it in a browser set to direct');
    skip('and if it says the name could not be resolved, their site\u2019s');
    skip('DNS does not carry this record - ask IT to publish it there,');
    skip('which is one record and not a network change');
    /*
      AND WHERE EACH OF THEM STOPS WORKING.

      The name is resolved by NetBIOS, which does not cross between
      sites: a colleague at another plant types the name, their own
      network has never heard of it, and Chrome says
      DNS_PROBE_FINISHED_NXDOMAIN - which reads like the server is down
      when it is answering perfectly for everybody in this building.

      That came in as "a user from Dhaka cannot connect", and the
      answer is not a setting on this machine. It is said here because
      this is the list people copy the address out of.
    */

  }

  /*
    AND WHAT PLAIN http COSTS EVERY DAY, WHICH IS DOWNLOADS.

    Chrome treats a download as insecure when the PAGE THAT STARTS IT is
    http - however the file itself is fetched. So every attachment saved
    from this system is met with "Insecure download blocked", and the
    page is told nothing: the click succeeds, no error is raised, and
    from the screen's side it simply worked. That is why this came in as
    "the content isn't showing" rather than as a download problem.

    Said as a WARN and not a STOP: the file is not lost. Chrome puts a
    Keep beside it and pressing that saves it. It is a warning with an
    override, not a refusal.
  */
  warn('this server is plain http, so Chrome warns before saving any ' +
       'attachment',
       ['"Insecure download blocked", with a Keep beside it - pressing Keep',
        'saves the file. Nothing is lost, and the page cannot tell that it',
        'happened, so the screens say so themselves.',
        'To stop the prompt on one PC, in that Chrome:',
        '    Settings > Privacy and security > Site settings >',
        '    Insecure content > Allow > add  http://' +
          require('os').hostname() + ':' + PORT,
        'To stop it everywhere, this server needs https - a certificate',
        'and a real name, which is a job for the IT team.']);

  const busy = await portBusy(PORT);
  if (busy) {
    ok('something is answering on port ' + PORT +
       ' - the server is already running');
  } else {
    warn('nothing is answering on port ' + PORT + ' yet',
         ['Expected if you have not started it. In Terminal 3:',
          '    npm start']);
  }

  if (!WINDOWS) {
    skip('the Windows firewall: this is ' + process.platform);
  } else {
    const rule = sh('netsh', ['advfirewall', 'firewall', 'show', 'rule',
                              'name=TVL-EAS', 'verbose']);
    if (!/TVL-EAS/.test(rule)) {
      warn('no firewall rule named TVL-EAS',
           ['Windows blocks incoming connections by default, so colleagues',
            'will get nothing while localhost on this machine works fine.',
            'In a Command Prompt opened as Administrator:',
            '    netsh advfirewall firewall add rule name="TVL-EAS"' +
            ' dir=in action=allow protocol=TCP localport=' + PORT,
            'This cannot be verified from this machine - connecting to your',
            'own address does not go through the firewall. The real test is',
            'somebody else opening the address above.']);
    } else {
      ok('a firewall rule named TVL-EAS exists');
      firewallReach(rule);
    }
  }
}


/*
  ===========================================================================
   AND WHETHER THAT RULE REACHES ANOTHER SITE
  ===========================================================================

  Somebody at the other plant could not open the system. The address
  worked in this building, the server was up, and this check said "a
  firewall rule named TVL-EAS exists" - which was true and told nobody
  anything.

  firewall.js says what the rule ADMITS. The three ways it can exist and
  still shut another site out, and why each one is invisible from here,
  are written out at the top of that file.

  NOTHING HERE PROVES THE OTHER END WILL WORK. The network between the
  two sites cannot be seen from this machine: if the plants are not
  routed to each other, or an access list on the link drops the port,
  every line below is green and this machine is blameless. That is said
  in the fix text rather than left to be inferred from a row of ticks.
*/
function firewallReach(text) {
  const rules = firewall.readRules(text);

  if (!firewall.readable(rules).length) {
    skip('the rule\u2019s own settings could not be read on this Windows');
    return;
  }

  const serving = firewall.servingRules(rules, PORT);
  if (!serving.length) {
    stop('the rule named TVL-EAS does not admit TCP ' + PORT + ' inbound',
         ['It exists, but it is outbound, a Block rule, or on another',
          'port - so it is doing nothing for anybody. Write it again, in',
          'a Command Prompt opened as Administrator:',
          '    netsh advfirewall firewall delete rule name="TVL-EAS"',
          '    netsh advfirewall firewall add rule name="TVL-EAS"' +
          ' dir=in action=allow protocol=TCP localport=' + PORT]);
    return;
  }

  const live = firewall.enabledRules(rules, PORT);
  if (!live.length) {
    stop('the TVL-EAS rule is there but DISABLED, so nobody else gets in',
         ['In a Command Prompt opened as Administrator:',
          '    netsh advfirewall firewall set rule name="TVL-EAS"' +
          ' new enable=yes']);
    return;
  }

  const narrow = firewall.remoteScopes(live);
  if (!narrow.length) {
    ok('  and it admits TCP ' + PORT + ' from any address, so another ' +
       'plant is not shut out by this machine');
  } else {
    stop('THE RULE ONLY ADMITS ' + narrow.join(', ') +
         ', so another site can never reach this',
         ['LocalSubnet means this building and nothing else. Everybody',
          'here is served and every other plant is refused, which looks',
          'exactly like the server being down.',
          'In a Command Prompt opened as Administrator:',
          '    netsh advfirewall firewall set rule name="TVL-EAS"' +
          ' new remoteip=any']);
  }

  const cards = firewall.readProfiles(sh('powershell', ['-NoProfile', '-Command',
    'Get-NetConnectionProfile | ForEach-Object ' +
    '{ $_.InterfaceAlias + "=" + $_.NetworkCategory }']));

  if (!cards.length) {
    skip('which profile each network card is on could not be read');
    return;
  }

  const outside = firewall.cardsNotCovered(live, cards);
  if (!outside.length) {
    ok('  and it is in force on ' +
       cards.map(function (c) { return c.card + ' (' + c.profile + ')'; })
         .join(', '));
  } else {
    stop('THE RULE IS NOT IN FORCE ON ' +
         outside.map(function (c) {
           return c.card + ', which Windows calls ' + c.profile;
         }).join('; '),
         ['The rule names ' +
          live.map(function (r) { return r.profiles; }).join(', ') + '.',
          'Windows applies a rule only on the profiles it names, and it',
          'classifies each connection on its own - so this one is',
          'switched off for the very card people are told to connect to.',
          'In a Command Prompt opened as Administrator:',
          '    netsh advfirewall firewall set rule name="TVL-EAS"' +
          ' new profile=any']);
  }
}


// ===========================================================================
// The two browser libraries
// ===========================================================================
async function checkVendor() {
  /*
    CAN THIS MACHINE DRAW A PRESENTATION?

    The Apps Script version framed drive.google.com/file/d/<id>/preview
    and Drive rendered the .pptx on its own servers. The bytes are here
    now, which is the point of the migration - but nothing here or in any
    browser draws a presentation, a document or a spreadsheet.

    LibreOffice converts all three to PDF, once per file, and Chrome's
    own PDF viewer then gives back the pages, the page number and the
    zoom. Without it the portal still works and still hands the file
    over: it shows the card with the name and a Download it button, which
    is what it did before any of this. So this is a WARN, not a STOP -
    nothing is broken without it, one thing is missing.
  */
  head('SHOWING A PRESENTATION OR A DOCUMENT');

  const soffice = preview.sofficePath();
  if (soffice) {
    ok('LibreOffice is here, so .pptx, .docx and .xlsx are shown as pages');
    skip('  ' + soffice);
    /*
      WHICH OF THE TWO WINDOWS BINARIES, because they do not behave the
      same. soffice.exe is the windowed launcher: handed a conversion it
      can pass the job to a LibreOffice that is already running and exit
      at once having written nothing, reporting success. soffice.com is
      the console build of the same program and waits. preview.js picks
      the .com where there is one, so this only has something to say
      when SOFFICE_PATH was set by hand.
    */
    if (process.platform === 'win32' && !/soffice\.com$/i.test(soffice)) {
      warn('that is the windowed launcher, not soffice.com',
           ['It can hand a conversion to a LibreOffice that is already',
            'running and exit having converted nothing. If soffice.com is',
            'in the same folder, point SOFFICE_PATH at it in api\\.env.']);
    }
  } else {
    warn('LibreOffice is NOT installed, so Office files show as a card ' +
         'with a Download button',
         ['Attachments still work and still download. What is missing is',
          'the page-by-page preview the Drive version used to give.',
          'To turn it on, on THIS machine only:',
          '    1. libreoffice.org/download - the Windows 64-bit installer',
          '    2. install it with the defaults',
          '    3. .\\restart-eas.cmd',
          'Nothing else changes, and nobody else has to install anything.',
          'Files already marked unviewable are retried once it is there.']);
  }

  /*
    AND HOW MANY ARE WAITING ON IT. 'off' means a preview was asked for
    while there was no converter - about the machine, not the file - so
    these all come good the moment LibreOffice is installed. Worth
    counting, because it is the difference between "a thing to set up
    one day" and "six people have already hit this".
  */
  try {
    const waiting = await db.query(
      "SELECT count(*)::int AS n FROM knowledge_file WHERE preview_state = 'off'");
    const stuck = await db.query(
      "SELECT count(*)::int AS n FROM knowledge_file WHERE preview_state = 'cannot'");
    if (Number(waiting[0].n) > 0) {
      warn(waiting[0].n + ' attachment(s) were opened while there was no ' +
           'converter and are waiting for one',
           ['They are not broken. Installing LibreOffice and restarting',
            'makes each of them render the next time somebody opens it.']);
    } else if (soffice) {
      ok('no attachment is waiting on a converter');
    }
    if (Number(stuck[0].n) > 0) {
      skip(stuck[0].n + ' attachment(s) are marked as impossible to render');
      skip('  To see what each one actually says, and to clear any that');
      skip('  were written off by a converter that was misconfigured:');
      skip('      node check-preview.js');
      skip('      node check-preview.js --retry');
    }
  } catch (e) {
    skip('how many attachments are waiting on a converter: ' +
         'db/30-knowledge-preview.sql has not been run');
  }

  head('THE BROWSER LIBRARIES');

  const missing = [];
  vendor.WANTED.forEach(function (w) {
    const file = path.join(vendor.OUT, w.name);
    if (!fs.existsSync(file)) {
      missing.push(w);
      return;
    }
    const body = fs.readFileSync(file);
    const wrong = vendor.checkBody(body, w.marker);
    if (wrong) {
      stop(w.what + ' is there but is not the library: ' + wrong,
           ['Delete it and download it again:',
            '    del public\\vendor\\' + w.name,
            '    node vendor.js']);
    } else {
      ok(w.what + ' is served by this system, ' +
         Math.round(body.length / 1024) + ' KB');
    }
  });

  /*
    ONE WARNING FOR THE ONE FIX. Reported per library this said the same
    thing three times over and inflated the count at the bottom, which is
    the number deciding whether anybody reads any of it.
  */
  if (missing.length) {
    warn(missing.map(function (w) { return w.what; }).join(' and ') +
         ' still come from the internet, so ' +
         missing.map(function (w) { return w.used; }).join(' and ') +
         ' need cdnjs.cloudflare.com',
         ['Nothing is broken today. It breaks the day the company network',
          'blocks cdnjs, and it breaks quietly: the chart cards render as',
          'empty white boxes with their headings still on them, and a',
          'dropped .xlsx is simply never read. One command fixes it:',
          '    node vendor.js']);
  }
}


// ===========================================================================
// Staying up
// ===========================================================================
function checkStaysUp() {
  head('STAYING UP');

  if (!WINDOWS) {
    skip('the boot task: this is ' + process.platform);
    skip('whether this machine sleeps: this is ' + process.platform);
    return;
  }

  /*
    DOES THIS MACHINE GO TO SLEEP.

    A desktop with the factory power plan asleep after thirty minutes idle
    is not a server, and the way it fails is the worst kind: the system
    works all day while somebody is at the keyboard and is unreachable
    every evening and every lunchtime, which reads as "the system is
    flaky" rather than "the PC is asleep".

    0x00000000 is never. Read off the AC line specifically - what the
    machine does on battery does not matter for a desktop, and for a
    laptop on a desk it is the plugged-in setting that is in force.
  */
  const sleepCfg = sh('powercfg', ['/query', 'SCHEME_CURRENT', 'SUB_SLEEP',
                                   'STANDBYIDLE']);
  const ac = sleepCfg.match(/Current AC Power Setting Index:\s*(0x[0-9a-f]+)/i);
  if (!ac) {
    skip('whether this machine sleeps: powercfg did not answer');
  } else if (Number(ac[1]) === 0) {
    ok('this machine never sleeps on mains power');
  } else {
    stop('this machine sleeps after ' + Math.round(Number(ac[1]) / 60) +
         ' minutes idle',
         ['While it is asleep nobody can reach the system, and it will look',
          'like the system is at fault rather than the PC. In a Command',
          'Prompt opened as Administrator:',
          '    powercfg /change standby-timeout-ac 0',
          '    powercfg /change hibernate-timeout-ac 0',
          'The screen can still turn off - that is a different setting and',
          'it does not stop the server:',
          '    powercfg /change monitor-timeout-ac 10']);
  }

  /*
    IS THE BOOT TASK THERE - AND IF NOT, IS IT ABSENT OR WAS I REFUSED?

    schtasks exits 1 for both, and the only thing that separates them is
    the line it writes to stderr. Reading just the exit code made this
    print "no boot task" at a machine whose task had started the server
    a minute before, and send its owner off to install a second one.

    A window that is not Administrator may be told it cannot look, so
    the two answers are both ordinary here: deploy-check is run from the
    VS Code terminal and restart-eas from an elevated one.
  */
  const asked = run('schtasks', ['/query', '/tn', 'TVL-EAS']);
  const task = asked.out;
  const said = String(asked.err || '') + String(asked.out || '');
  const verdict = bootTaskVerdict(asked);

  if (verdict === 'refused') {
    warn('THIS WINDOW MAY NOT ASK WHETHER THE BOOT TASK EXISTS',
         ['schtasks answered "' + said.trim().split('\n')[0] + '".',
          'That is this window, not the task - a task that runs as SYSTEM',
          'is not always readable from an ordinary one. Run this again in',
          'a PowerShell opened as Administrator and it will say whether',
          'the task is there. Do NOT run run-on-boot --install on the',
          'strength of this line: if the task does exist you end up with',
          'two of them, fighting over port 3000.']);
  } else if (verdict === 'unknown') {
    warn('COULD NOT ASK WHETHER THE BOOT TASK EXISTS',
         ['schtasks ' + (asked.ran ? 'exited ' + asked.code : 'would not run') +
          (said.trim() ? ': ' + said.trim().split('\n')[0] : '') + '.',
          'So this says nothing either way, and nothing here should be',
          'acted on. Run it by hand to see:',
          '    schtasks /query /tn "TVL-EAS"']);
  } else if (verdict === 'present') {
    ok('the TVL-EAS task exists, so this starts with Windows');
    if (/Disabled/i.test(task)) {
      stop('...but the TVL-EAS task is DISABLED',
           ['    schtasks /change /tn "TVL-EAS" /enable']);
    }

    /*
      AND IT IS ALLOWED TO RUN ON BATTERY.

      This is the one that took the system down overnight and left nothing
      to find. Task Scheduler defaults to refusing to start a task on
      battery AND to stopping one that is already running the moment the
      machine is unplugged. Nothing fails, so no log says anything: the
      lid closes and the system is simply gone until the next full
      restart.

      Read out of the task's own XML rather than assumed, because the
      whole point is that the setting is invisible unless you look.
    */
    const xml = sh('schtasks', ['/query', '/tn', 'TVL-EAS', '/xml']);
    if (!/<Task/.test(xml)) {
      skip('whether the task may run on battery: schtasks gave no XML');
    } else {
      const refuses = /<DisallowStartIfOnBatteries>\s*true/i.test(xml);
      const stops = /<StopIfGoingOnBatteries>\s*true/i.test(xml);
      if (refuses || stops) {
        stop('THE TASK IS SET TO STOP ON BATTERY, so closing the lid ' +
             'unplugged kills the system',
             ['Windows stops it without an error, so nothing in eas.log',
              'explains the outage. Rewrite the task with the settings that',
              'turn both off:',
              '    node run-on-boot.js --install',
              'then run the schtasks line it prints, as Administrator.']);
      } else {
        ok('and it may run on battery, so a closed lid does not stop it');
      }
      if (/<ExecutionTimeLimit>\s*PT72H/i.test(xml)) {
        warn('the task has the default three-day time limit',
             ['Windows ends it after 72 hours as a hung task. Same fix:',
              '    node run-on-boot.js --install']);
      }
    }
  } else if (verdict === 'absent') {
    warn('no boot task, so this runs only while a terminal is open',
         ['Close the terminal, log out or reboot and the system is gone,',
          'with no sign of why. To set it up:',
          '    node run-on-boot.js --install']);
  }
}


// ===========================================================================
// Backups
// ===========================================================================
async function checkBackups() {
  head('BACKUPS');

  let health;
  try {
    health = await backup.backupHealth();
  } catch (e) {
    warn('could not read the backup folder: ' + e.message);
    return;
  }

  const folder = health.folder || '(unset)';
  if (backup.insideRepo(folder)) {
    warn('backups are going into the repository, on the same disk as the ' +
         'database',
         ['That survives a dropped table and nothing else - not a dead',
          'disk, not a stolen laptop. Point BACKUP_DIR in api\\.env at a',
          'synced folder or the file server:',
          '    BACKUP_DIR=G:\\My Drive\\TVL-EAS Backups']);
  } else {
    ok('backups go to ' + folder);
  }

  if (!health.on) {
    warn('BACKUP_SCHEDULED is not set, so the Summary screen does not ' +
         'expect backups',
         ['Create the nightly task, then set BACKUP_SCHEDULED=yes:',
          '    node backup.js --install']);
  } else if (!health.last || health.stale) {
    /*
      THE DIAGNOSIS IS backupWhy's, not this function's, so it can be
      driven without a scheduler. All that happens here is asking the
      one question that needs this machine: is anything scheduled.
    */
    const nightly = WINDOWS
      ? bootTaskVerdict(run('schtasks', ['/query', '/tn', 'TVL-EAS backup']),
                        'TVL-EAS backup')
      : '';
    stop(health.last ? 'the newest backup is stale: ' + health.last
                     : 'backups are declared scheduled but none has ever run',
         backupWhy(health, nightly, backup.BACKUP_STALE_HOURS));
  } else {
    ok('newest backup ' + health.last + ', ' + health.count + ' kept');
  }
}


// ===========================================================================
// Printing
// ===========================================================================
function report() {
  const pad = { 'ok': '  ok  ', 'WARN': '  WARN', 'STOP': '  STOP', '..': '  ..  ' };

  console.log('');
  console.log('  ============================================================');
  console.log('   TVL-EAS - is this machine ready');
  console.log('  ============================================================');

  results.forEach(function (r) {
    if (r.head) {
      console.log('');
      console.log('  ' + r.head);
      return;
    }
    console.log(pad[r.level] + '  ' + r.line);
  });

  const stops = results.filter(function (r) { return r.level === 'STOP'; });
  const warns = results.filter(function (r) { return r.level === 'WARN'; });
  const todo = stops.concat(warns).filter(function (r) { return r.fix; });

  console.log('');
  console.log('  ------------------------------------------------------------');
  if (!stops.length && !warns.length) {
    console.log('   Ready. Nothing to fix.');
    console.log('  ------------------------------------------------------------');
    console.log('');
    return 0;
  }
  console.log('   ' + (stops.length
    ? stops.length + ' thing(s) will stop this working'
    : 'nothing is broken') +
    (warns.length ? ', ' + warns.length + ' worth fixing' : '') + '.');
  console.log('  ------------------------------------------------------------');

  todo.forEach(function (r) {
    console.log('');
    console.log('  ' + r.level + '  ' + r.line);
    r.fix.forEach(function (line) { console.log('        ' + line); });
  });

  console.log('');
  return stops.length ? 1 : 0;
}


async function main() {
  checkBasics();
  const up = await checkDatabase();
  checkSecrets();
  await checkReach();
  await checkVendor();
  checkStaysUp();
  if (up) await checkBackups();

  const code = report();
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(code);
}


module.exports = { linkToGive: linkToGive, linksFor: linksFor,
                   dnsAddresses: dnsAddresses,
                   bootTaskVerdict: bootTaskVerdict,
                   backupWhy: backupWhy,
                   run: run, sh: sh };

/*
  RUN ONLY WHEN RUN. deploy-test requires this file to drive linkToGive
  with fixed inputs, and requiring a file must never start a twenty-check
  run against the live database.
*/
if (require.main === module) {
main().catch(async function (err) {
  console.error('');
  console.error('  deploy-check itself failed: ' + err.message);
  console.error('  ' + err.stack);
  console.error('');
  try { await db.pool.end(); } catch (e) { /* best effort */ }
  process.exit(1);
});
}
