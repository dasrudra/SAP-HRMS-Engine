// Assembles the Apps Script project into one standalone HTML file, with the
// server replaced by fixtures, so the real interface can be driven in a real
// browser.
//
// DELIBERATELY SMALL. An earlier harness stubbed every endpoint and generated
// nine months of tickets; it lived outside version control and was lost with
// the machine it sat on. This one covers what the committed suites actually
// drive, and it is in the repository. Add to it when a suite needs more,
// rather than rebuilding it all at once.
//
//   node tests/harness/build.js        ->  tests/harness/page.html
const fs = require('fs'), path = require('path'), vm = require('vm');

// Overridable so a mutation run can build a deliberately broken copy of the
// source to a scratch page, and check that the suite actually fails on it.
// A test that cannot be made to fail is not testing anything.
const SRC = process.env.EAS_SRC || path.join(__dirname, '..', '..', 'src');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');


// Config.gs is the one source of truth for names, targets and formulas, so the
// fixture reads it rather than carrying its own copy. The copy is how the last
// harness came to be showing a target the engine had stopped using.
const cfgBox = {
  console, Object, String, Number, Array, Math, JSON, RegExp, Date,
  isFinite, Boolean, Error, parseInt, parseFloat
};
cfgBox.globalThis = cfgBox;
vm.createContext(cfgBox);
vm.runInContext(read('Config.gs'), cfgBox);
const CONFIG = vm.runInContext('CONFIG', cfgBox);

/*
  JSON with nothing but ASCII in it, the same way Config.gs's jsonAscii()
  does for the page itself.

  The harness writes page.html and nothing writes a charset in front of it,
  so a literal UTF-8 byte in here is read back as Latin-1 and the KPI
  formula renders as mojibake - which is a fault in the HARNESS that looks
  exactly like a fault in the product, and the worst kind of time to lose.
  The deployed app is served as UTF-8 and never had the problem; this keeps
  the two looking the same.
*/
const jsonA = (value) => JSON.stringify(value)
  .replace(/[^\x20-\x7e]/g, (ch) =>
    '\\u' + ('000' + ch.charCodeAt(0).toString(16)).slice(-4));
const K1 = CONFIG.KPI.RESOLUTION;
// Both of KPI 1's standards, read from Config.gs rather than written out
// here: the point of the toggle is that two targets score the same counts
// differently, and a fixture carrying its own copy of those targets would
// still pass if Config.gs changed underneath it.
const K1_STANDARDS = [CONFIG.KPI.RESOLUTION, CONFIG.KPI.RESOLUTION_EAS];

// ---------------------------------------------------------------------------
// the fixture
// ---------------------------------------------------------------------------
// Invented people. This repository is public, and a fixture that hung a bad
// month on a real colleague's name would read as a claim about their work.
//
// Built so that ONE PERSON SPANS TWO MODULES and their two figures disagree -
// which is the whole reason the module filter re-reads rather than hides.
const PEOPLE = [
  { name: 'Ayesha Rahman',  department: 'Sales Applications',         received: 8, delayed: 1 },
  { name: 'Bilal Hossain',  department: 'Supply Chain Applications',  received: 3, delayed: 0 },
  { name: 'Carim Uddin',    department: 'Manufacturing Applications', received: 2, delayed: 2 },
  // A second name in a section, so "filter to a section" is distinguishable
  // from "filter to one person".
  { name: 'Dina Karim',     department: 'Sales Applications',         received: 5, delayed: 0 }
];

// Which module each person's tickets fell into. No screen reads this any more
// - it is here so the module TOTALS can be worked out the way the By module
// table gets them, and as a reminder that Ayesha's work is split across two.
const PAIRS = [
  { module: 'PP', name: 'Ayesha Rahman', received: 6, delayed: 1 },
  { module: 'MM', name: 'Ayesha Rahman', received: 2, delayed: 0 },
  { module: 'MM', name: 'Bilal Hossain', received: 3, delayed: 0 },
  { module: 'PP', name: 'Carim Uddin',   received: 2, delayed: 2 },
  { module: 'SD', name: 'Dina Karim',    received: 5, delayed: 0 }
];

function score(row) {
  const completed = row.received;
  const successful = completed - row.delayed;
  const rate = completed ? (successful / completed) * 100 : 0;
  return Object.assign({}, row, {
    completed: completed,
    successful: successful,
    rate: rate,
    achievement: completed ? (rate / K1.target) * 100 : 0,
    band: !completed ? 'NO DATA'
      : rate >= K1.target ? 'GREEN' : (rate >= K1.yellowFloor ? 'YELLOW' : 'RED'),
    headroom: completed ? successful - Math.ceil((K1.target / 100) * completed) : 0
  });
}

const MODULES = ['PP', 'MM'].map(function (name) {
  const mine = PAIRS.filter((p) => p.module === name);
  return score({
    name: name,
    received: mine.reduce((a, p) => a + p.received, 0),
    delayed: mine.reduce((a, p) => a + p.delayed, 0)
  });
});

const KPI1 = score({
  name: 'EAS',
  received: PEOPLE.reduce((a, p) => a + p.received, 0),
  delayed: PEOPLE.reduce((a, p) => a + p.delayed, 0)
});

const FIXTURE = {
  month: '2026-08',
  total: KPI1,
  people: PEOPLE.map(score),
  modules: MODULES,
  departments: [],
  parts: [],
  sources: []
};

// ---------------------------------------------------------------------------
// the page
// ---------------------------------------------------------------------------
let html = read('Index.html');
html = html.replace("<?!= include('Styles'); ?>", () => read('Styles.html'));
html = html.replace("<?!= include('PortalStyles'); ?>", () => read('PortalStyles.html'));
html = html.replace("<?!= include('Portal'); ?>", () => read('Portal.html'));
// 2,900 lines of encoded photograph, and nothing any suite looks at.
html = html.replace("<?!= include('Bg'); ?>", () => '');
html = html.replace("<?!= include('App'); ?>", () => read('App.html'));
html = html.replace("<?!= include('Report'); ?>", () => read('Report.html'));
// EVERY include HAS TO HAVE BEEN REPLACED BY NOW.
//
// These are matched as exact strings, so adding a file to Index.html without
// adding it here leaves the scriptlet sitting in the page as text: the file
// is simply absent, nothing throws, and every browser suite goes on passing
// against a page missing a part of the product. That is the quietest way this
// harness can lie, so it is checked rather than remembered.
const missed = html.match(/<\?!=\s*include\([^)]*\)\s*;?\s*\?>/g);
if (missed) {
  throw new Error('build: Index.html includes a file this harness does not ' +
                  'assemble: ' + missed.join(', ') +
                  '\n       Add a line for it beside the others above.');
}

html = html.replace(/<\?=\s*appName\s*\?>/g, () => CONFIG.APP_NAME);
html = html.replace(/<\?=\s*appVersion\s*\?>/g, () => CONFIG.APP_VERSION);
html = html.replace(/<\?=\s*CONFIG\.([A-Z0-9_]+)\s*\?>/g, (whole, key) => {
  const hit = new RegExp('^\\s*' + key + ":\\s*'([^']*)'", 'm').exec(read('Config.gs'));
  if (!hit) throw new Error('build: Index.html wants CONFIG.' + key +
                            ', which is not a plain string in Config.gs');
  return hit[1];
});

// Anything Index.html prints as JSON - the About us and Partners wording, the
// service layers. EVALUATED IN THE SAME SANDBOX Config.gs was just loaded
// into, rather than pulled out with a regex, so a value that is worked out by
// a function is resolved the same way a constant is. serviceLayers() derives
// the three SLA layers from the four KPIs, and a harness that could only read
// constants would have needed its own copy of the answer - which is the copy
// that goes stale.
//
// Nothing but Config.gs is in that sandbox, so this runs the project's own
// code and no more.
html = html.replace(/<\?!=\s*((?:jsonAscii|JSON\.stringify)\([A-Za-z0-9_.()]*\))\s*\?>/g,
  (whole, expr) => {
    let value;
    try {
      value = vm.runInContext(expr, cfgBox);
    } catch (e) {
      throw new Error('build: Index.html prints ' + expr + ', which Config.gs ' +
                      'could not evaluate: ' + e.message);
    }
    if (value === undefined) {
      throw new Error('build: Index.html prints ' + expr + ', which came back ' +
                      'undefined - Config.gs does not define it');
    }
    return value;
  });

// EVERY BACKSLASH IN HERE HAS TO BE DOUBLED.
//
// This is a template literal, so \s is not an escape JavaScript knows and the
// backslash is simply dropped on the way through: a regex written /\s+/g
// arrives in the built page as /s+/g, which matches the letter s. It is not a
// syntax error and nothing warns - the stub just quietly tests something else.
// The check after this block catches it if it happens again.
const stub = `
<script>
(function () {
  var FIXTURE = ${jsonA(FIXTURE)};

  /*
    THE OBJECTIVE STORE, and the arithmetic that goes with it.

    Written out rather than canned because the Objectives page is the one
    screen whose headline number is DERIVED from what is below it. A fixture
    that returned a fixed score could show 67 out of 100 above a list of
    milestones nobody had touched, and the suite would pass.

    November 2026 opens on a Sunday and has 22 working days; 8 of them have
    gone by the 10th, which is the day the fixture is pinned to. Those are
    the numbers the server works out from CONFIG.OBJECTIVE.WORK_DAYS, and
    they are repeated here so the page can be checked against them.
  */
  var OBJ_PERIODS = ['2026-10', '2026-11', '2026-12',
                     '2027-01', '2027-02', '2027-03'];
  var OBJ_NOW = '2026-11';
  /*
    AND THE CLOCK THAT GOES WITH IT.

    OBJ_NOW pins which month the page believes it is in. Every mark also
    carries WHEN it was made, and when is what tells green from yellow -
    so a stamp taken from the real clock means the fixture's own month
    silently goes late the moment the real calendar leaves it.

    It did. Three assertions about November turned yellow on the first of
    December, on a page nobody had touched, and stayed that way. A test
    that fails by the calendar gets read as broken and then stops being
    run at all.

    The 10th at 09:00 - inside the month, and far enough from either edge
    that a time zone cannot push it out.
  */
  var OBJ_CLOCK = new Date(Number(OBJ_NOW.slice(0, 4)),
                           Number(OBJ_NOW.slice(5, 7)) - 1,
                           10, 9, 0, 0, 0).getTime();
  var OBJ_PERIOD = OBJ_NOW;
  var OBJ_LOG = {};

  // Working days per month, and how many had gone by the fixture's today.
  var OBJ_WORK = { '2026-10': 21, '2026-11': 22, '2026-12': 23,
                   '2027-01': 21, '2027-02': 20, '2027-03': 23 };
  var OBJ_DAYS = { '2026-10': 31, '2026-11': 30, '2026-12': 31,
                   '2027-01': 31, '2027-02': 28, '2027-03': 31 };

  /* Which dates of the month count. Sunday to Thursday, like the server. */
  function objWorkDays(period) {
    var y = Number(String(period).slice(0, 4));
    var m = Number(String(period).slice(5, 7));
    var out = [];
    for (var d = 1; d <= (OBJ_DAYS[period] || 30); d++) {
      var day = new Date(y, m - 1, d).getDay();
      if (day !== 5) out.push(d);          // Friday alone is the weekend
    }
    return out;
  }

  function objSlots(period, freq) {
    var f = String(freq || '').toUpperCase();
    if (f === 'DAILY') return OBJ_WORK[period] || 0;
    if (f === 'WEEKLY') return Math.ceil((OBJ_DAYS[period] || 30) / 7);
    if (f === 'QUARTERLY') {
      var m = Number(String(period).slice(5, 7));
      return (m === 3 || m === 6 || m === 9 || m === 12) ? 1 : 0;
    }
    return 1;
  }

  function objElapsed(period, freq) {
    var slots = objSlots(period, freq);
    if (!slots) return 0;
    if (period < OBJ_NOW) return slots;
    if (period > OBJ_NOW) return 0;
    var f = String(freq || '').toUpperCase();
    // CLOSED, not merely begun. It is the 10th: the 1st to the 5th and the
    // 7th to the 9th are behind us (the 6th was a Friday), and the 10th is
    // still being worked. Week two is likewise still running.
    if (f === 'DAILY') return 8;
    if (f === 'WEEKLY') return 1;
    return 0;
  }

  /* How many slots may be pressed now - one more than elapsed, today. */
  function objOpen(period, freq) {
    var slots = objSlots(period, freq);
    if (!slots) return 0;
    if (period < OBJ_NOW) return slots;
    if (period > OBJ_NOW) return 0;
    var f = String(freq || '').toUpperCase();
    if (f === 'DAILY') return 9;            // through the 10th
    if (f === 'WEEKLY') return 2;           // day 10 is inside block two
    return slots;
  }

  function objMarks(s, slots) {
    var out = String(s || '').replace(/[^YN.]/g, '').slice(0, slots);
    while (out.length < slots) out += '.';
    return out;
  }

  function objCount(marks, mark, upto) {
    var n = 0;
    for (var i = 0; i < Math.min(upto, marks.length); i++) {
      if (marks.charAt(i) === mark) n++;
    }
    return n;
  }

  /* The last moment a slot could be marked and still count as on time. */
  function objSlotEnd(period, freq, slot) {
    var y = Number(String(period).slice(0, 4));
    var m = Number(String(period).slice(5, 7));
    var days = OBJ_DAYS[period] || 30;
    var f = String(freq || '').toUpperCase();
    var last = days;
    if (f === 'DAILY') last = objWorkDays(period)[slot] || days;
    else if (f === 'WEEKLY') last = Math.min((slot + 1) * 7, days);
    return new Date(y, m - 1, last, 23, 59, 59, 999).getTime();
  }

  /*
    done / late / missed / pending per slot, the way the server works it
    out. Late is the one that cannot be read off the marks - green and
    yellow are the same mark, and only WHEN it was made tells them apart.
  */
  /*
    A MILESTONE'S MONTH, in the same four states as a square on the other
    sheet. Recording it is the mark; the month it was recorded in is what
    tells green from yellow. See objPlanMonthState on the server.
  */
  function objPlanMonth(m, entry, period, fraction) {
    if (m.auto) {
      // Coloured by what was counted, not by whether counting worked.
      if (period > OBJ_NOW) return { state: 'pending', at: 0 };
      var got = Number(fraction) || 0;
      return { state: got >= 1 ? 'done' : (got > 0 ? 'part' : 'missed'),
               at: 0 };
    }
    // THE MARK IS THE WHOLE ANSWER. A figure left behind by an un-tick
    // must not keep the square lit - see objPlanMonthState on the server.
    if (!entry || entry.marks !== 'Y') {
      return { state: period < OBJ_NOW ? 'missed' : 'pending', at: 0 };
    }
    var at = Number((entry.markedAt || {})['0']) || 0;
    var late = at > 0 && at > objSlotEnd(period, 'Monthly', 0);
    return { state: late ? 'late' : 'done', at: at };
  }

  /*
    THE TWO CARDS' FIGURES: the squares, counted. Mirrors objProgressAll
    and the three helpers under it on the server, including leaving the
    four KPIs out of the task side - nobody ticks those.
  */
  function objTally() { return { onTime: 0, late: 0, notDone: 0 }; }

  function objCountState(tally, state) {
    if (state === 'done') tally.onTime++;
    else if (state === 'late') tally.late++;
    else tally.notDone++;      // missed, part and pending: not done yet
  }

  function objTallyShare(t) {
    var total = t.onTime + t.late + t.notDone;
    if (!total) {
      return { onTime: 0, late: 0, notDone: 0, done: 0, ticked: 0,
               total: 0, onTimeN: 0, lateN: 0 };
    }
    var late = Math.round((t.late / total) * 100);
    var undone = Math.round((t.notDone / total) * 100);
    var on = Math.max(0, 100 - late - undone);
    return { onTime: on, late: late, notDone: undone,
             done: Math.min(100, on + late),
             ticked: t.onTime + t.late, total: total,
             onTimeN: t.onTime, lateN: t.late };
  }

  function objTaskSquares(period, tally) {
    OBJ_TASK.forEach(function (t) {
      if (t.kpi) return;
      var slots = objSlots(period, t.frequency);
      if (!slots) return;
      var e = OBJ_LOG[period + '|TASK|' + t.id];
      var marks = objMarks(e ? e.marks : '', slots);
      var st = objCells(t, period, marks, objElapsed(period, t.frequency),
                        e ? e.markedAt : null);
      st.cells.forEach(function (c) { objCountState(tally, c.state); });
    });
    return tally;
  }

  function objPlanSquares(period, tally) {
    OBJ_PLAN.forEach(function (row) {
      row.milestones.forEach(function (m) {
        var pe = OBJ_LOG[period + '|PLAN|' + m.id];
        objCountState(tally,
          objPlanMonth(m, pe, period, objFraction(m, period)).state);
      });
    });
    return tally;
  }

  function objProgressAll(want) {
    var upto = OBJ_PERIODS.filter(function (p) { return p <= OBJ_NOW; });
    var planAll = objTally();
    var taskAll = objTally();
    upto.forEach(function (p) {
      objPlanSquares(p, planAll);
      objTaskSquares(p, taskAll);
    });
    return {
      months: upto.length,
      plan: {
        base: OBJ_PLAN.reduce(function (n, r) {
          return n + r.milestones.length; }, 0),
        month: objTallyShare(objPlanSquares(want, objTally())),
        overall: objTallyShare(planAll)
      },
      tasks: {
        base: OBJ_TASK.filter(function (t) { return !t.kpi; }).length,
        month: objTallyShare(objTaskSquares(want, objTally())),
        overall: objTallyShare(taskAll)
      }
    };
  }

  /* One character per slot, as the server sends them. See objStateChars. */
  var OBJ_STATE_CHAR = { done: 'y', late: 'l', missed: 'n', pending: '.' };
  function objStateChars(cells) {
    var out = '';
    (cells || []).forEach(function (c) { out += OBJ_STATE_CHAR[c.state] || '.'; });
    return out;
  }
  function objCellTimes(cells) {
    var out = {};
    (cells || []).forEach(function (c) { if (c.at) out[String(c.slot)] = c.at; });
    return out;
  }

  function objCells(t, period, marks, elapsed, when) {
    var out = [], late = 0;
    for (var i = 0; i < marks.length; i++) {
      var ch = marks.charAt(i);
      var at = (when || {})[String(i)] || 0;
      if (ch === 'Y') {
        var isLate = at > 0 && at > objSlotEnd(period, t.frequency, i);
        if (isLate) late++;
        out.push({ slot: i, state: isLate ? 'late' : 'done', at: at });
      } else if (i < elapsed) {
        out.push({ slot: i, state: 'missed', at: 0 });
      } else {
        out.push({ slot: i, state: 'pending', at: 0 });
      }
    }
    return { cells: out, late: late };
  }

  /* The month a quarterly objective with no slot this month is next due. */
  function objDueIn(t, period) {
    if (objSlots(period, t.frequency)) return '';
    var at = OBJ_PERIODS.indexOf(period);
    for (var i = at + 1; i < OBJ_PERIODS.length; i++) {
      if (objSlots(OBJ_PERIODS[i], t.frequency)) return OBJ_PERIODS[i];
    }
    return '';
  }

  /* The ninety, counted the way the Operation milestone counts them. */
  function objUnique(period) {
    // OUT OF WHAT IS DUE, like the server. An objective whose slot has not
    // come round is counted as waiting, not as a win - see
    // objUniqueRolesScore.
    var on = 0, due = 0, waiting = 0, total = 0, kpiOn = 0, kpiDue = 0;
    OBJ_TASK.forEach(function (t) {
      var slots = objSlots(period, t.frequency);
      if (!slots) return;
      total++;
      var e = OBJ_LOG[period + '|TASK|' + t.id];
      var elapsed = objElapsed(period, t.frequency);
      var marks = objMarks(e ? e.marks : '', slots);
      if (!elapsed) { waiting++; return; }
      due++;
      if (t.kpi) kpiDue++;
      if (objCount(marks, 'Y', elapsed) === elapsed) {
        on++;
        if (t.kpi) kpiOn++;
      }
    });
    return { fraction: due ? on / due : 1, on: on, due: due,
             waiting: waiting, total: total, kpiOn: kpiOn, kpiDue: kpiDue,
             processOn: on - kpiOn, processDue: due - kpiDue };
  }

  function objAutoValue(m, period) {
    if (m.auto === 'UNIQUE_ROLES') return objUnique(period).fraction * m.target;
    if (m.auto === 'KNOWLEDGE') return period === OBJ_NOW ? 2 : 0;
    if (m.auto === 'LEARN') return period === OBJ_NOW ? 3 : 0;
    return 0;
  }

  function objFraction(m, period) {
    if (m.auto) {
      return Math.max(0, Math.min(1, objAutoValue(m, period) / (m.target || 1)));
    }
    var e = OBJ_LOG[period + '|PLAN|' + m.id];
    if (!e) return 0;
    if (m.countType === 'DONE') return e.status === 'DONE' ? 1 : 0;
    if (m.per === 'PERIOD') {
      var sum = 0;
      for (var i = 0; i <= OBJ_PERIODS.indexOf(period); i++) {
        var p = OBJ_LOG[OBJ_PERIODS[i] + '|PLAN|' + m.id];
        if (p && p.value) sum += p.value;
      }
      return Math.max(0, Math.min(1, sum / (m.target || 1)));
    }
    return Math.max(0, Math.min(1,
      (e.value || 0) / (m.target || (m.countType === 'PERCENT' ? 100 : 1))));
  }

  /* Six categories, nine weighted rows, weighting 100 - as the sheet has it. */
  var OBJ_PLAN = [
    { rowId: 'OP', category: 'Operation', weight: 20, milestones: [
      { id: 'OBJ-001', objective: 'Ensure stable and responsive SAP support.',
        milestone: 'Monitor 86 SAP processes, maintain >= 99.5% SLA ' +
          'achievement, and review 4 KPI results monthly.',
        countType: 'PERCENT', target: 100, per: 'MONTH',
        auto: 'UNIQUE_ROLES' },
      { id: 'OBJ-002', objective: 'Identify recurring SAP issues.',
        milestone: 'Complete at least 2 RCA / preventive actions every month.',
        countType: 'NUMBER', target: 2, per: 'MONTH', auto: '' }
    ] },
    { rowId: 'DEV', category: 'Development Work & Project', weight: 10,
      milestones: [
      { id: 'OBJ-003', objective: 'Deliver approved SAP enhancements.',
        milestone: 'Complete at least 6 development initiatives during ' +
          'the period.',
        countType: 'NUMBER', target: 6, per: 'PERIOD', auto: '' }
    ] },
    { rowId: 'PO1', category: 'People & Organization', weight: 10,
      milestones: [
      { id: 'OBJ-004', objective: 'Share SAP knowledge across the team.',
        milestone: 'Conduct at least 1 knowledge-sharing session per month.',
        countType: 'NUMBER', target: 1, per: 'MONTH', auto: 'KNOWLEDGE' }
    ] },
    { rowId: 'PO2', category: 'People & Organization', weight: 5,
      milestones: [
      { id: 'OBJ-005', objective: 'Improve business users understanding.',
        milestone: 'Conduct at least 1 user training / awareness session ' +
          'per month.',
        countType: 'NUMBER', target: 1, per: 'MONTH', auto: '' }
    ] },
    { rowId: 'PO3', category: 'People & Organization', weight: 10,
      milestones: [
      { id: 'OBJ-006', objective: 'Maintain clear SOPs and user guides.',
        milestone: 'Complete or update at least 2 documents per month.',
        countType: 'NUMBER', target: 2, per: 'MONTH', auto: 'LEARN' }
    ] },
    { rowId: 'PO4', category: 'People & Organization', weight: 5,
      milestones: [
      { id: 'OBJ-007', objective: 'Promote TVL culture and ethics.',
        milestone: 'Commit and practice strong adherence to TVL culture.',
        countType: 'DONE', target: 1, per: 'PERIOD', auto: '' }
    ] },
    { rowId: 'COM', category: 'Commercial', weight: 20, milestones: [
      { id: 'OBJ-008', objective: 'The Go-to-Market strategy for EAS services.',
        milestone: 'SAP self-paced learning through learning.sap.com, ' +
          'module-wise.',
        countType: 'DONE', target: 1, per: 'PERIOD', auto: '' }
    ] },
    { rowId: 'LEAD', category: 'Leadership', weight: 10, milestones: [
      { id: 'OBJ-009', objective: 'Ensure SAP activities comply with ITSM.',
        milestone: 'Maintain 100% compliance with applicable SAP governance.',
        countType: 'PERCENT', target: 100, per: 'MONTH', auto: '' }
    ] },
    { rowId: 'XF', category: 'Cross-Functional', weight: 10, milestones: [
      { id: 'OBJ-010', objective: 'Work closely with the business functions.',
        milestone: 'Complete at least 1 cross-functional initiative per month.',
        countType: 'NUMBER', target: 1, per: 'MONTH', auto: '' }
    ] }
  ];

  /* Twelve of the ninety: the four KPIs and eight processes. */
  var OBJ_TASK = (function () {
    var t = function (id, name, group, kpi, freq, area, target) {
      return { id: id, category: group + ' Process Execution', name: name,
               group: group, area: area || 'RMG/MG', kpi: kpi,
               description: 'Checks ' + name.toLowerCase() + '.',
               target: target || 1, method: 'Data from the system using ' +
               'layout & inform the users to minimize it.', frequency: freq };
    };
    return [
      t('OJT-001', 'SAP Incident & Emergency Management', 'All', true,
        'Monthly', 'RMG/MG', '>= 99.90%'),
      t('OJT-002', 'SAP Server Availability', 'All', true, 'Monthly',
        'RMG/MG', '>= 99.50%'),
      t('OJT-003', 'User Training Feedback analysis', 'All', true,
        'Quarterly', 'RMG/MG', '>= 90%'),
      t('OJT-004', 'Error/Issue Resolution Time', 'All', true, 'Monthly',
        'RMG/MG', '>= 90%'),
      t('OJT-005', 'Unnecessary delivery order monitoring', 'SD', false,
        'Monthly'),
      t('OJT-006', 'GI vs. POD check', 'SD', false, 'Weekly'),
      t('OJT-007', 'Proof of delivery (POD) vs. Billing', 'SD', false,
        'Daily'),
      t('OJT-008', 'Commercial Invoice check', 'SD', false, 'Weekly'),
      t('OJT-009', 'Delivery challan status check', 'SD', false, 'Daily', 'MG'),
      t('OJT-010', 'Requisition-based GI Status check', 'MM', false,
        'Monthly', 'RMG'),
      t('OJT-011', 'Weekly RM Leftover Declaration', 'MM', false, 'Weekly',
        'RMG', 0.9),
      t('OJT-012', 'Plan Cost & Activity Monitoring', 'CO', false, 'Monthly')
    ];
  })();

  /*
    A month that has been partly worked, so the page does not open on a
    clean slate - a screen where nothing has happened hides every bug about
    showing what has.
  */
  OBJ_LOG['2026-11|TASK|OJT-007'] = { marks: 'YYNYYYY...............',
    by: 'Bilal Hossain', at: OBJ_CLOCK - 86400000, history: [],
    /*
      A NOTE AGAINST ONE DAY, not against the month. Slot 2 is the 3rd of
      November, which is the square the page draws red - so the panel has
      something real to show when that square is double-clicked, and the
      corner dot has somewhere to appear.
    */
    notes: { '2': { t: 'POD report did not generate. Raised with SD, ' +
                       'ticket INC-4471.',
                    by: 'Bilal Hossain', id: '20000012',
                    at: OBJ_CLOCK - 86400000, made: OBJ_CLOCK - 86400000,
                    n: 1 } } };
  /*
    TWO OF THESE WERE CAUGHT UP ON, not kept up with.

    Slots 0 and 1 are the 1st and 2nd of November and both were marked on
    the 10th, after their own days had closed - so they are the yellow
    "done, recorded late" squares, and the only DELAYED ticks the current
    month has. The SMART sheet cannot have one: a milestone's square is
    the whole month and cannot close before the month does, so without
    these the month's figures could never tell "ticked" from "ticked on
    time" and a card printing one in place of the other would go unseen.
  */
  OBJ_LOG['2026-11|TASK|OJT-009'] = { marks: 'YYYYYYYY..............',
    markedAt: { '0': new Date(2026, 10, 10, 9, 30).getTime(),
                '1': new Date(2026, 10, 10, 9, 31).getTime() },
    by: 'Bilal Hossain', at: OBJ_CLOCK - 3600000, history: [] };
  OBJ_LOG['2026-11|TASK|OJT-006'] = { marks: 'YY...',
    by: 'Bilal Hossain', at: OBJ_CLOCK - 7200000, history: [] };
  OBJ_LOG['2026-11|PLAN|OBJ-002'] = { value: 1, status: 'ON_TRACK',
    marks: 'Y', markedAt: { '0': OBJ_CLOCK - 172800000 },
    notes: { '0': { t: 'RCA done for the repeated GI posting failure in ' +
                       'MM. The second is in progress with the FI team.',
                    by: 'Rudra Das', id: '20000001',
                    at: OBJ_CLOCK - 172800000, made: OBJ_CLOCK - 172800000,
                    n: 1 } },
    by: 'Rudra Das', at: OBJ_CLOCK - 172800000,
    history: [{ at: OBJ_CLOCK - 600000000, by: 'Ayesha Rahman', value: 0,
                status: 'AT_RISK', note: 'Nothing closed yet this month.' }] };
  /*
    OCTOBER, RECORDED IN NOVEMBER. The month closed on the 31st and this
    was written on the 2nd, so its square is the yellow one on the SMART
    side - the same "done, recorded late" the ninety have had.
  */
  OBJ_LOG['2026-10|PLAN|OBJ-002'] = { value: 2, status: 'ON_TRACK',
    marks: 'Y', markedAt: { '0': new Date(2026, 10, 2, 11, 0).getTime() },
    by: 'Ayesha Rahman', at: OBJ_CLOCK - 900000000, history: [] };
  OBJ_LOG['2026-11|PLAN|OBJ-009'] = { value: 100, status: 'ON_TRACK',
    note: '', by: 'Rudra Das', at: OBJ_CLOCK - 200000000, history: [] };

  /*
    The store, where a test can read it.

    Reading the CARD back after a save proves nothing: this fixture answers
    with whatever it was sent, so a card showing 2 means only that the page
    can draw a 2. What has to be checked is what crossed the wire, and this
    is where it landed.
  */
  window.__OBJ_LOG__ = OBJ_LOG;

  // The Knowledge Share store, which is a real one: see getKnowledge below.
  // Starts with one share so the page has something to draw before anybody
  // posts, and so "the feed is empty" is a state a test has to create
  // rather than the one it happens to start in.
  var KN_SEQ = 0;
  var KN_PARTS = {};
  var KN_STORE = [{
    id: 'KA', title: 'Two screenshots, side by side',
    body: 'The before and the after.',
    tags: [], author: 'Ayesha Rahman', authorId: '20000001',
    created: '4 Nov 2026', stamp: 2, edited: false,
    files: [
      { id: 'FA1', name: 'before.png', mime: 'image/png', size: 1024,
        kind: 'image', sizeText: '1 KB',
        preview: 'about:blank#FA1/preview', open: 'about:blank#FA1/view',
        download: 'about:blank#FA1/download' },
      { id: 'FA2', name: 'after.png', mime: 'image/png', size: 2048,
        kind: 'image', sizeText: '2 KB',
        preview: 'about:blank#FA2/preview', open: 'about:blank#FA2/view',
        download: 'about:blank#FA2/download' }
    ]
  }, {
    id: 'K0', title: 'GRN posts but the material document is missing',
    body: 'Happens when the movement type is set before the plant.\\n\\n' +
          '1. Clear the line\\n2. Set the plant first\\n3. Then the movement type',
    tags: ['MM', 'GRN'], author: 'Bilal Hossain', authorId: '20000003',
    created: '2 Nov 2026', stamp: 1, edited: false, files: []
  }];

  var EMPTY = Object.assign({}, FIXTURE, {
    hasData: false, people: [], peopleByModule: [], modules: []
  });

  // KPI 1'S TWO STANDARDS, scored in the browser rather than baked in at
  // build time. The server re-bands the same stored counts against whichever
  // target is asked for, so a stub that answered with one set of bands
  // whatever it was handed would let the toggle be wired to nothing at all
  // and this suite would never know.
  var STANDARDS = ${jsonA(K1_STANDARDS)};

  function standardOf(code) {
    return String(code || '').trim().toUpperCase() === 'EAS'
      ? STANDARDS[1] : STANDARDS[0];
  }

  function rescore(row, kpi) {
    var completed = row.completed === undefined ? row.received : row.completed;
    var successful = completed - (row.delayed || 0);
    var rate = completed ? (successful / completed) * 100 : 0;
    return Object.assign({}, row, {
      rate: rate,
      achievement: completed ? (rate / kpi.target) * 100 : 0,
      band: !completed ? 'NO DATA'
        : rate >= kpi.target ? 'GREEN'
        : (rate >= kpi.yellowFloor ? 'YELLOW' : 'RED'),
      headroom: completed
        ? successful - Math.ceil((kpi.target / 100) * completed) : 0
    });
  }

  function kpi1(standard) {
    var kpi = standardOf(standard);
    var k = Object.assign({ hasData: true, allMonths: false, monthsCovered: 1,
                            target: kpi.target, yellowFloor: kpi.yellowFloor,
                            standard: kpi.standard,
                            standardLabel: kpi.standardLabel,
                            standardNote: kpi.standardNote,
                            basis: null }, FIXTURE);
    k.total = rescore(FIXTURE.total, kpi);
    k.people = FIXTURE.people.map(function (p) { return rescore(p, kpi); });
    k.modules = FIXTURE.modules.map(function (m) { return rescore(m, kpi); });
    return k;
  }

  // ?role=USER drives the page as a viewer. The role has to be a knob, not a
  // constant, because the thing worth testing about the Help screen is what a
  // viewer canNOT see - the inbox and the answer boxes - and MASTER sees
  // everything.
  var ROLE = new URLSearchParams(location.search).get('role') || 'MASTER';

  // ?signedout=1 drives the page the way the sign-in screen does: the panel has
  // no conversation and an employee ID field, and the endpoint behind it is the
  // one that takes no token.
  var SIGNED_IN = new URLSearchParams(location.search).get('signedout') !== '1';

  /*
    ?signin=1 starts the page with NOBODY signed in, so the sign-in card comes
    up and the test can drive the form.

    Worth the trouble because it is the only way to reach a bug that lived for
    two releases: the message panel was loaded once, from onSession, and
    signing in through the FORM does not go back through onSession. Every
    suite arrived with a token already in hand, took the one path that
    happened to work, and saw nothing.

    SIGNED_IN flips to true once login() succeeds, exactly as the server's
    answer would change.
  */
  var MUST_SIGN_IN = new URLSearchParams(location.search).get('signin') === '1';
  var HAS_SIGNED_IN = !MUST_SIGN_IN;

  // Three conversations: an ordinary one waiting on a reply, one from the
  // sign-in page that nobody has proved anything about, and the signed-in
  // person's own with an unread reply on it.
  var ME = '20000000';
  // What the signed-in person's ACCOUNT says they are called, and the switch
  // for the one case that still has to be asked.
  var NO_NAME = new URLSearchParams(location.search).get('noname') === '1';
  // ?impostor=1 adds a sign-in-page message carrying the signed-in person's
  // own employee ID. Nobody proved anything to send it, and the inbox must
  // not gather it into that person's card. Off by default, so every other
  // assertion in the suites keeps the four conversations it was written for.
  var IMPOSTOR = new URLSearchParams(location.search).get('impostor') === '1';
  /*
    ?presignin=1 - A SIGN-IN-PAGE QUERY FROM SOMEBODY WHO HAS SINCE ENROLLED.

    The case the Attach button exists for, and the one the fixture had no
    example of: every unverified thread here belonged to an ID with no
    account, so every such card drew the red alarm and is-presignin -
    the quiet card for a person the accounts list CAN now identify - was
    reachable by nothing. 20990012 is in ACCOUNTS below, which is what
    makes this one of those rather than another alarm.

    Behind a flag because an extra card shifts the counts the rest of this
    fixture's assertions are written against.
  */
  var PRESIGNIN = new URLSearchParams(location.search).get('presignin') === '1';
  /*
    ?twoqueries=1 - ONE PERSON WAITING ON TWO THINGS AT ONCE.

    Without it the inbox has one unanswered query per person, so "threads
    nobody has answered" and "people nobody has got back to" are the same
    number and a badge counting the wrong one looks right. That is exactly
    how three different definitions of waiting lived in this page at the
    same time. This is the fixture that tells them apart.
  */
  var TWOQUERIES = new URLSearchParams(location.search).get('twoqueries') === '1';
  // ?signups=closed drives the sign-in page with the door shut.
  var SIGNUPS_OPEN =
    new URLSearchParams(location.search).get('signups') !== 'closed';
  // Makes every guarded call refuse the token from now on, the way the
  // server does once a session is over.
  window.__expireSession = function () { window.__sessionDead = true; };
  var MY_NAME = NO_NAME ? '' : 'Rudra Das';
  var ACCOUNTS = [
    { username: '20990011', role: 'USER', created: '2026-10-05T06:46:00.000Z',
      lastSignIn: '2026-10-05T06:46:00.000Z', signIns: 1, mustChange: false,
      fullName: 'Ayesha Rahman', email: 'ayesha@example.com' },
    { username: '20990012', role: 'MASTER', created: '2026-10-04T09:15:00.000Z',
      lastSignIn: '2026-10-18T02:19:00.000Z', signIns: 29, mustChange: false,
      fullName: 'Rudra Das', email: 'rudra@example.com' },
    { username: '20990013', role: 'ADMIN', created: '2026-10-15T06:49:00.000Z',
      lastSignIn: '2026-10-17T02:20:00.000Z', signIns: 3, mustChange: false,
      fullName: '', email: '' },
    { username: '20900001', role: 'USER', created: '2026-10-16T04:00:00.000Z',
      lastSignIn: '', signIns: 0, mustChange: true, fullName: '', email: '' },
    { username: '20990014', role: 'ADMIN', created: '2026-10-04T09:33:00.000Z',
      lastSignIn: '2026-10-15T03:17:00.000Z', signIns: 17, mustChange: false,
      fullName: 'Pritam Saha', email: '' },
    // Deliberately the MOST RECENT date in the list. With an empty one it
    // sank to the bottom whether the bootstrap rule worked or not, so the
    // rule was untested - removing it changed nothing the suite could see.
    { username: 'user', role: 'USER', bootstrap: true, created: '',
      lastSignIn: '2026-10-18T09:00:00.000Z', signIns: 0, mustChange: false }
  ];

  var THREADS = [
    { id: 'T1', person: '20000042', name: 'Ayesha Rahman', verified: true, topic: 'KPI 1',
      startedAt: '2026-08-02T09:15:00.000Z', lastAt: '2026-08-02T09:15:00.000Z',
      lastBy: 'USER', status: 'OPEN', waiting: 1,
      messages: [ { id: 'M1', at: '2026-08-02T09:15:00.000Z', side: 'USER',
                    text: 'Why is my section showing a delayed ticket?' } ] },
    // AN ID WITH NO ACCOUNT, and that now matters. This is the
    // sign-in-page card - the one that should wear the red NOT VERIFIED
    // and the amber alarm - and it only does while nobody has enrolled
    // under that ID. It used to say 20990012, which is in ACCOUNTS above,
    // so the moment the inbox started asking the accounts list the alarm
    // card quietly became the quiet one and three assertions about the
    // warning had nothing to find.
    { id: 'T2', person: '20990020', name: 'Rudra', verified: false, topic: '',
      startedAt: '2026-08-02T10:02:00.000Z', lastAt: '2026-08-02T10:02:00.000Z',
      lastBy: 'USER', status: 'OPEN', waiting: 1,
      messages: [ { id: 'M2', at: '2026-08-02T10:02:00.000Z', side: 'USER',
                    text: 'I am locked out, please reset my password.' } ] },
    { id: 'T4', person: ME, name: 'Rudra Das', verified: true, unread: 0,
      topic: 'Affiliate table',
      startedAt: '2026-08-03T04:00:00.000Z', lastAt: '2026-08-03T04:05:00.000Z',
      lastBy: 'USER', status: 'OPEN', waiting: 1,
      messages: [
        { id: 'M5', at: '2026-08-03T04:00:00.000Z', side: 'USER',
          text: 'Could you add an affiliate-wise table?' },
        { id: 'M6', at: '2026-08-03T04:05:00.000Z', side: 'USER',
          text: 'No rush on it.' } ] },
    { id: 'T3', person: ME, name: 'Rudra Das', verified: true, topic: 'September export', unread: 1,
      startedAt: '2026-08-01T08:00:00.000Z', lastAt: '2026-08-01T08:30:00.000Z',
      lastBy: 'TEAM', status: 'OPEN', waiting: 0,
      messages: [
        { id: 'M3', at: '2026-08-01T08:00:00.000Z', side: 'USER',
          text: 'Can I get the September export?' },
        { id: 'M4', at: '2026-08-01T08:30:00.000Z', side: 'TEAM',
          by: 'Pritam Saha (20990014)',
          text: 'Sent it to you just now.' } ] }
  ];

  // The claimed-ID message, only when asked for. No name on it: nobody typed
  // one, and the point of the test it serves is that the card must not borrow
  // the name sitting on the proven conversation with the same employee ID.
  if (IMPOSTOR) {
    THREADS.push(
      { id: 'T9', person: ME, name: '', verified: false, topic: '',
        startedAt: '2026-08-04T06:00:00.000Z', lastAt: '2026-08-04T06:00:00.000Z',
        lastBy: 'USER', status: 'OPEN', waiting: 1,
        messages: [ { id: 'M9', at: '2026-08-04T06:00:00.000Z', side: 'USER',
                      text: 'Hi, this is Rudra - please reset my password.' } ] });
  }

  /*
    THE LOCKED-OUT COLLEAGUE WHO THEN GOT AN ACCOUNT.

    Wrote from the sign-in page because they could not get in, which is
    what that box is for, and enrolled under the same ID afterwards. The
    team can identify them, so the card is the quiet one - and until
    somebody attaches it, every reply typed into it reaches nobody.
  */
  if (PRESIGNIN) {
    THREADS.push(
      { id: 'T8', person: '20990012', name: 'Jowel', verified: false, topic: '',
        startedAt: '2026-08-05T04:25:00.000Z', lastAt: '2026-08-05T04:29:00.000Z',
        lastBy: 'TEAM', status: 'OPEN', waiting: 0, unread: 1,
        messages: [
          { id: 'M7', at: '2026-08-05T04:25:00.000Z', side: 'USER',
            text: 'Forgot my password, please reset it.' },
          { id: 'M8', at: '2026-08-05T04:29:00.000Z', side: 'TEAM',
            by: 'Rudra Das (20990012)', text: 'Try with this one.' } ] });
  }

  /*
    SHE ASKED TWO THINGS AND WE ANSWERED THE SECOND.

    The exact shape the three counts disagree about. Her first query still
    carries an unanswered line, so any rule reading the per-thread
    counters says she is waiting - but the last word between us was ours,
    so she is not, and the badge that said 1 for ever said it about this.

    One card, two queries, nothing owed. Change the reply here and the
    assertions that depend on it should move together.
  */
  if (TWOQUERIES) {
    THREADS.push(
      { id: 'T7', person: '20000042', name: 'Ayesha Rahman', verified: true,
        topic: 'Export timing',
        startedAt: '2026-08-02T11:00:00.000Z', lastAt: '2026-08-02T11:05:00.000Z',
        lastBy: 'TEAM', status: 'OPEN', waiting: 0, unread: 1,
        messages: [
          { id: 'M10', at: '2026-08-02T11:00:00.000Z', side: 'USER',
            text: 'And when does the export run?' },
          { id: 'M11', at: '2026-08-02T11:05:00.000Z', side: 'TEAM',
            by: 'Rudra Das (20990012)', text: 'Half past six, every night.' } ] });
  }

  // Every query of this person's, newest activity first. The panel lists these
  // and opens one; the single-thread version it replaced could not show that a
  // person with four running questions has an answer to the second.
  function myThreadList() {
    return THREADS
      .filter(function (t) { return t.person === ME && t.verified; })
      .map(function (t) {
        return { id: t.id, topic: t.topic, startedAt: t.startedAt,
                 lastAt: t.lastAt, lastBy: t.lastBy,
                 waiting: t.waiting || 0, unread: t.unread || 0,
                 messages: t.messages.slice() };
      })
      .sort(function (a, b) { return String(b.lastAt).localeCompare(String(a.lastAt)); });
  }
  function myThread() {
    return THREADS.filter(function (t) { return t.person === ME && t.verified; })[0];
  }
  function waitingCount() {
    return THREADS.filter(function (t) { return t.waiting > 0; }).length;
  }
  function faq() {
    return [
      { order: 1, question: 'How do I sign in for the first time?',
        answer: 'Use the starting login your team gave you.' },
      { order: 2, question: 'What do GREEN, YELLOW and RED mean?',
        answer: 'They are the ratings in the approved KPI policy.' }
    ];
  }

  /*
    PRESENCE, as the script cache would hold it.

    Stateful on purpose. The feature is a two-button state machine, and a
    stub that answered with a constant would let the Away button be wired to
    nothing at all - or to the wrong person - and still pass every assertion
    about the colour of a dot.

    Seeded with all three states already on the page, because a fixture where
    everybody is active only ever exercises the one branch. 20000000 is the
    username getSession hands back below, so it is the signed-in person AND
    the department head in the getTeam fixture: pressing Away has to change a
    card in the directory as well as the dot in the top bar, which is the
    join between the two halves of this feature and the thing most likely to
    be wrong.
  */
  /*
    ?beatlate=1 - THE SERVER HAS NOT HEARD FROM ME YET.

    Opening the team page fires the beat that writes my state and the read
    that fetches everybody's, at the same time, and on Apps Script each is a
    second or two. When the read is answered first it answers from BEFORE
    the write, so the server has no entry for me and says OFFLINE - while I
    am sitting there looking at my own grey dot.

    That is a race, and a race is not a thing to write a test against. This
    is its outcome, made permanent: the map simply never mentions me. My own
    card must still read ACTIVE, because the page knows my state without
    asking - see presenceStateOf.
  */
  var BEAT_LATE = new URLSearchParams(location.search).get('beatlate') === '1';

  var PRESENCE = {
    '20000000': 'ACTIVE',   // me - the department head
    '20000001': 'ACTIVE',   // Ayesha, head of Sales
    '20000002': 'AWAY',     // Carim, signed in but stepped away
    '20000003': 'OFFLINE'   // Bilal, not signed in
    // 20000004 is absent entirely, which is what the server really returns
    // for somebody with no cache entry. A page that only ever saw the string
    // 'OFFLINE' would pass while being unable to cope with a missing key.
  };


  var HANDLERS = {
    getSession: function () {
      return { signedIn: HAS_SIGNED_IN, role: ROLE, username: '20000000',
               mode: 'EXEC' };
    },

    /*
      The four section decks. THREE ADDRESSES AND ONE GAP, deliberately:
      the page has to draw a section whose link nobody has pasted yet as a
      greyed circle that says so, and a fixture where everything is filled
      in never exercises that.

      Not real addresses. The real ones are personal OneDrive links on the
      BY_WEEKLY tab, and this file is in a public repository.
    */
    getByWeeklyLinks: function () {
      return { ok: true, links: [
        { key: 'SCA',  name: 'Supply Chain',     accent: '#4cc9f0',
          url: 'https://example.invalid/sca.pptx' },
        { key: 'SDMM', name: 'Sales & Customer', accent: '#5b9cf8',
          url: 'https://example.invalid/sdmm.pptx' },
        { key: 'PP',   name: 'Manufacturing',    accent: '#9d7bef',
          url: '' },
        { key: 'FICO', name: 'Financial',        accent: '#7b86f0',
          url: 'https://example.invalid/fico.pptx' }
      ] };
    },

    // IT HAS TO REFUSE AN EMPLOYEE ID NOBODY HAS USED, and say which of the
    // two things went wrong. Signing anybody in whatever they typed meant the
    // sign-in card's own error states could not be driven at all - including
    // the one somebody actually hits: never having signed up, typing their ID
    // and an invented password, and being told the two "do not match".
    login: function (username, password) {
      var name = String(username || '').trim().toLowerCase();
      if (!name || !password) {
        return { ok: false, message: 'That username and password do not match.' };
      }
      var hit = ACCOUNTS.filter(function (a) { return a.username === name; })[0];
      if (!hit || name === 'user') {
        return { ok: false, message: SIGNUPS_OPEN
          ? 'There is no login for that employee ID yet. Choose "Create your ' +
            'login" below to make one.'
          : 'There is no login for that employee ID. Ask the EAS team to add ' +
            'it, and you will be able to set a password.' };
      }
      if (hit.mustChange) {
        return { ok: true, setup: true, role: '', username: name, token: '',
                 setupToken: 'setup-' + name,
                 needsName: !hit.fullName, needsEmail: !hit.email, message: '' };
      }
      HAS_SIGNED_IN = true;
      // A fresh session. Without this, signing back in after a sign-out would
      // leave every later call refused, which is not what the server does.
      window.__sessionDead = false;
      return { ok: true, setup: false, role: ROLE, username: name,
               token: 'harness', message: '' };
    },
    getBootstrap: function () {
      return {
        ok: true, configured: true,
        appName: ${jsonA(CONFIG.APP_NAME)},
        appVersion: ${jsonA(CONFIG.APP_VERSION)},
        role: ROLE, username: '20000000', mode: 'EXEC',
        // The screen the server remembers. ?last=objective sets it, which
        // is how a test reproduces a reload landing back where it was.
        lastView: new URLSearchParams(location.search).get('last') || '',
        departments: ${jsonA(CONFIG.DEPARTMENTS)},
        kpiList: ${jsonA(CONFIG.KPI_ORDER.map((k) => CONFIG.KPI[k]))},
        // ?nopolicy=1 empties the approved policy's address, which is what
        // a fresh installation looks like before anybody has pointed
        // KPI_CONFIG at the PDF. The Summary screen has to leave the
        // document button out entirely in that state rather than drawing
        // one that opens nothing, and there is no other way to reach it
        // from a page whose code is inside a closure. Same arrangement as
        // ?drop= above, and for the same reason.
        kpiPolicy: (function () {
          var p = ${jsonA(CONFIG.POLICY)};
          if (new URLSearchParams(location.search).has('nopolicy')) {
            p = Object.assign({}, p, { url: '' });
          }
          return p;
        })(),
        kpi1Standards: STANDARDS,
        teamSize: ${CONFIG.TEAM_SIZE},
        kpiLinks: {},
        questionsWaiting: waitingCount(),
        availableMonths: ['2026-09', '2026-08'],
        ticketColumns: ${jsonA(CONFIG.TICKET_COLUMNS)},
        feedbackMonths: [], uploads: [], backup: { on: false },
        ticketFrom: '2026-08-01', ticketTo: '2026-08-31'
      };
    },
    // The token comes first, exactly as it does on the server - callServer
    // injects it into every call. Bound as a bare reference before the
    // standard existed, which would have made the token the standard and
    // every reading score as the company's.
    getKpi1: function (token, month, standard) { return kpi1(standard); },

    // The messenger. The threads live in the stub rather than on the page, so
    // sending one and then listing them exercises the round trip rather than a
    // hard-coded array.
    faqEntries: faq,

    // THIS ONE READS THE TOKEN IT IS GIVEN, and so must any stub standing in
    // for a server function whose answer depends on one. The first version
    // ignored it and reported SIGNED_IN from the query string, which meant a
    // page calling this BEFORE the token had been read looked perfectly
    // correct here and shipped broken: everybody signed in got the signed-out
    // panel. A stub more generous than the server it stands for is not a
    // simplification, it is a blind spot.
    messengerBoot: function (token) {
      var signedIn = SIGNED_IN && HAS_SIGNED_IN && Boolean(token);
      var list = signedIn ? myThreadList() : [];
      var t = myThread();
      // The name comes off the ACCOUNT now, so the stub answers from the
      // same place the server does rather than from a thread. ?noname=1
      // gives this person an account with no name on it - which is every
      // account that existed before the column did, and the one case where
      // the panel still has to ask for one.
      var onAccount = signedIn ? MY_NAME : '';
      return {
        signedIn: signedIn, faq: faq(),
        threads: list,
        unread: list.reduce(function (n, x) { return n + (x.unread || 0); }, 0),
        name: onAccount || (signedIn && t ? (t.name || '') : ''),
        nameOnAccount: Boolean(onAccount),
        canAnswer: signedIn && ROLE !== 'USER',
        canDelete: signedIn && ROLE === 'MASTER'
      };
    },
    myMessages: function () {
      var list = myThreadList();
      return { threads: list,
               unread: list.reduce(function (n, x) { return n + (x.unread || 0); }, 0) };
    },
    markMyMessagesRead: function (token, id) {
      var t = THREADS.filter(function (x) { return x.id === id; })[0];
      if (t) t.unread = 0;
      return { ok: Boolean(t) };
    },
    sendMessage: function (token, threadId, topic, text, name) {
      if (!SIGNED_IN || !HAS_SIGNED_IN) {
        return { ok: false, message: 'Your session has ended.' };
      }
      if (!text || String(text).trim().length < 2) {
        return { ok: false, message: 'Write the message first.' };
      }
      var t = threadId
        ? THREADS.filter(function (x) {
            return x.id === threadId && x.person === ME && x.verified;
          })[0]
        : null;
      if (threadId && !t) {
        return { ok: false, message: 'That conversation is no longer there.' };
      }
      if (!t) {
        t = { id: 'T' + (THREADS.length + 9), person: ME, name: name || '',
              verified: true, topic: String(topic || ''), unread: 0,
              startedAt: new Date().toISOString(), lastAt: new Date().toISOString(),
              lastBy: 'USER', status: 'OPEN', waiting: 0, messages: [] };
        THREADS.unshift(t);
      }
      t.messages.push({ id: 'M' + (t.messages.length + 9),
                        at: new Date().toISOString(), side: 'USER',
                        text: String(text) });
      t.waiting = (t.waiting || 0) + 1;
      t.lastAt = new Date().toISOString();
      // A name typed by somebody whose account has none is kept ON THE
      // ACCOUNT, which is what stops the panel asking again tomorrow. The
      // server does this through setMyName; the stub does the same thing to
      // MY_NAME so the panel sees the same answer come back.
      if (name && !MY_NAME) { MY_NAME = String(name); NO_NAME = false; }
      if (name) t.name = String(name);
      return { ok: true, message: 'Sent.', emailed: true,
               name: MY_NAME || t.name,
               nameOnAccount: Boolean(MY_NAME),
               threadId: t.id, threads: myThreadList() };
    },
    sendUnverifiedMessage: function (token, employeeId, text, name) {
      if (!/^[A-Za-z0-9._-]{3,40}$/.test(String(employeeId || ''))) {
        return { ok: false, message: 'Put your employee ID in first - the one ' +
                                     'you sign in with.' };
      }
      if (!text || String(text).trim().length < 2) {
        return { ok: false, message: 'Write the message first.' };
      }
      return { ok: true, message: 'Sent to the EAS team. They will contact you ' +
                                  'directly - the reply cannot come back to ' +
                                  'this box, because you are not signed in.' };
    },
    deleteThread: function (token, id) {
      if (ROLE !== 'MASTER') {
        throw new Error('That action needs the master login.');
      }
      const at = THREADS.findIndex(function (t) { return t.id === id; });
      if (at === -1) return { ok: false, message: 'That conversation is no longer there.' };
      THREADS.splice(at, 1);
      return { ok: true, message: 'Conversation deleted.' };
    },
    /*
      WORKED OUT, NOT WRITTEN DOWN - owed and enrolled especially.

      These used to be fixed fields on each THREADS entry, which made the
      fixture agree with whatever the page happened to do. owed in
      particular is the thing the page is now built around, and a canned
      value meant the first screenshot of the finished inbox showed three
      cards whose last line was the asker's and not one WAITING pill -
      the page was right and the stub was lying to it.

      So it is computed here the way the server computes it: by card, on
      whether the last thing said between us was said by them.
    */
    listThreads: function () {
      if (ROLE === 'USER') throw new Error('That action needs the admin login.');

      var enrolled = {};
      ACCOUNTS.forEach(function (a) {
        enrolled[String(a.username).toLowerCase()] = true;
      });

      var spoke = {};
      var keyOf = function (t) {
        return enrolled[String(t.person).toLowerCase()]
          ? 'P|' + t.person : (t.verified ? 'YES|' : 'NO|') + t.person;
      };
      THREADS.forEach(function (t) {
        var seen = spoke[keyOf(t)] || (spoke[keyOf(t)] = { user: '', team: '' });
        (t.messages || []).forEach(function (m) {
          var side = m.side === 'TEAM' ? 'team' : 'user';
          if (String(m.at) > seen[side]) seen[side] = String(m.at);
        });
      });

      return THREADS.map(function (t) {
        var s = spoke[keyOf(t)];
        return Object.assign({}, t, {
          enrolled: Boolean(enrolled[String(t.person).toLowerCase()]),
          owed: Boolean(s && s.user && s.user > s.team)
        });
      }).sort(function (a, b) {
        if (a.owed !== b.owed) return a.owed ? -1 : 1;
        return String(b.lastAt).localeCompare(String(a.lastAt));
      });
    },
    /*
      ATTACHING A SIGN-IN-PAGE CONVERSATION TO ITS ACCOUNT.

      The real one flips Verified on the row; here flipping the field is
      the whole of it, and that is enough to be worth testing - because
      myThreadList() filters on exactly that field, so the asker's own
      panel picks the conversation up the moment it changes. The point
      of the feature is that the reply stops reaching nobody, and that
      is the path this lets a test walk.
    */
    attachSignInThread: function (token, id) {
      if (ROLE === 'USER') throw new Error('That action needs the admin login.');

      var enrolled = {};
      ACCOUNTS.forEach(function (a) {
        enrolled[String(a.username).toLowerCase()] = true;
      });

      var t = THREADS.filter(function (x) { return x.id === id; })[0];
      if (!t) return { ok: false, message: 'That conversation is no longer there.' };
      if (t.verified) {
        return { ok: false, message: 'That one is already on their account.' };
      }
      if (!enrolled[String(t.person).toLowerCase()]) {
        return { ok: false,
                 message: 'Nobody has opened an account under ' + t.person +
                          ' yet, so there is nothing to attach it to.' };
      }
      t.verified = true;
      return { ok: true,
               message: (t.name || t.person) +
                        ' can see this conversation now, replies included.' };
    },

    replyToThread: function (token, id, text) {
      if (ROLE === 'USER') throw new Error('That action needs the admin login.');
      var t = THREADS.filter(function (x) { return x.id === id; })[0];
      if (!t) return { ok: false, message: 'That conversation is no longer there.' };
      if (!text || String(text).trim().length < 2) {
        return { ok: false, message: 'Write the message first.' };
      }
      t.messages.push({ id: 'R' + t.messages.length, at: new Date().toISOString(),
                        side: 'TEAM', by: 'Rudra Das (20000000)',
                        text: String(text) });
      t.waiting = 0; t.lastBy = 'TEAM'; t.lastAt = new Date().toISOString();
      return { ok: true, message: 'Replied.', messages: t.messages.slice() };
    },
    // Accounts, deliberately out of order by last sign-in and with two edge
    // cases in it: somebody who has never signed in, and the shared starting
    // login, which is not a person and has no sign-in of its own.
    // Names and emails are deliberately PATCHY: one admin with both, one
    // admin with neither, a viewer carrying an address that is stored and
    // never written to. A fixture where everybody had both would not show
    // what an unanswered cell looks like, which is most of this screen's job.
    masterListAccounts: function () {
      return ACCOUNTS.map(function (a) {
        var alerted = (a.role === 'ADMIN' || a.role === 'MASTER');
        return { username: a.username, role: a.role, created: a.created,
                 lastSignIn: a.lastSignIn, signIns: a.signIns,
                 mustChange: a.mustChange, bootstrap: Boolean(a.bootstrap),
                 fullName: a.fullName || '', email: a.email || '',
                 alerted: alerted && Boolean(a.email) };
      });
    },
    // The real one tidies a name, refuses an address that is not one, and
    // reads null as "leave that field alone". A stub that simply said yes
    // would let the screen look right while storing anything at all.
    masterSetDetails: function (token, employeeId, fullName, email) {
      var hit = ACCOUNTS.filter(function (a) {
        return a.username === String(employeeId);
      })[0];
      if (!hit) throw new Error('No account for employee ID ' + employeeId + '.');

      if (fullName !== undefined && fullName !== null) {
        hit.fullName = String(fullName).replace(/\\s+/g, ' ').trim().slice(0, 60);
      }
      if (email !== undefined && email !== null) {
        var address = String(email).trim();
        if (address && !/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(address)) {
          throw new Error('That does not look like an email address: ' + address);
        }
        hit.email = address;
      }
      return { ok: true, username: hit.username, fullName: hit.fullName || '',
               email: hit.email || '',
               alerted: (hit.role === 'ADMIN' || hit.role === 'MASTER') &&
                        Boolean(hit.email) };
    },
    // Long on purpose: the point of the capped table is what happens when
    // there are more rows than fit, and an empty log proves nothing.
    masterAuditLog: function () {
      var out = [];
      for (var i = 0; i < 120; i++) {
        out.push({ when: new Date(Date.UTC(2026, 9, 18, 9, 0) - i * 36e5).toISOString(),
                   username: i % 3 ? '20990012' : '20990014',
                   event: 'SIGNIN', role: i % 3 ? 'MASTER' : 'ADMIN', detail: '' });
      }
      return out;
    },
    messagesWaiting: function () {
      if (ROLE === 'USER') throw new Error('That action needs the admin login.');
      return waitingCount();
    },

    // Affiliates. FIXTURE's people carry a ticket count; here they are split
    // across two affiliates so a filtered figure is visibly a DIFFERENT number
    // from the unfiltered one - which is the whole point of this filter and
    // the thing most worth being able to see go wrong.
    listAffiliates: function () {
      return [{ name: 'KSL', tickets: 9 }, { name: 'TVL', tickets: 6 },
              { name: '(none given)', tickets: 2 }];
    },
    getPeopleByAffiliate: function (token, month, affiliate, standard) {
      var kpi = standardOf(standard);
      var share = affiliate === 'KSL' ? 0.6 : affiliate === 'TVL' ? 0.3 : 0.1;
      var people = FIXTURE.people.map(function (p) {
        var received = Math.max(1, Math.round(p.received * share));
        var delayed = Math.min(received, Math.round((p.delayed || 0) * share));
        // Banded through the same rescore() the rest of the page uses, and
        // against the standard that was asked for. It used to hardcode a
        // bare rate-over-90 test, which is the company target spelled out by
        // hand - the one thing that must not be written down twice now that
        // there are two of them.
        return rescore({ name: p.name, department: p.department,
                         received: received, completed: received, open: 0,
                         delayed: delayed,
                         successful: received - delayed }, kpi);
      });
      return { affiliate: affiliate, hasData: people.length > 0, people: people,
               affiliates: [{ name: 'KSL', tickets: 9 }, { name: 'TVL', tickets: 6 },
                            { name: '(none given)', tickets: 2 }] };
    },

    // THE TWO DOORS, and the switch in front of one of them.
    //
    // SIGNUPS_OPEN is a knob rather than a constant because the thing worth
    // testing about the sign-in page is what it offers when the door is SHUT:
    // no "create your login", and a line saying who to ask instead.
    signupsAreOpen: function () { return SIGNUPS_OPEN; },
    masterSetSignups: function (token, open) {
      SIGNUPS_OPEN = Boolean(open);
      return { ok: true, open: SIGNUPS_OPEN };
    },
    createAccount: function (employeeId, fullName, email, password) {
      if (!SIGNUPS_OPEN) {
        return { ok: false, message: 'Sign-ups are closed. Ask the EAS team ' +
                                     'to add your employee ID.' };
      }
      if (!/^[0-9]{4,12}$/.test(String(employeeId || ''))) {
        return { ok: false, message: 'An employee ID is digits only.' };
      }
      if (!String(fullName || '').trim()) {
        return { ok: false, message: 'Put your name in - it is what your ' +
                                     'messages are signed with.' };
      }
      if (String(password || '').length < 6) {
        return { ok: false, message: 'Choose a password of at least 6 characters.' };
      }
      if (ACCOUNTS.filter(function (a) { return a.username === String(employeeId); }).length) {
        return { ok: false, message: 'There is already a login for employee ID ' +
                                     employeeId + '.' };
      }
      ACCOUNTS.push({ username: String(employeeId), role: 'USER',
                      created: new Date().toISOString(),
                      lastSignIn: new Date().toISOString(), signIns: 1,
                      mustChange: false,
                      fullName: String(fullName).replace(/\\s+/g, ' ').trim(),
                      email: String(email || '').trim() });
      return { ok: true, setup: false, role: 'USER',
               username: String(employeeId), token: 'tok-' + employeeId };
    },

    /*
      THE COMPARISON SCREEN, which had no stub at all - so no browser test
      had ever opened it, and the one thing it got wrong went unseen: the
      caption under the KPI selector read the policy's target while the chart
      under it drew the EAS one, on the same screen at the same time.

      Sales Applications in September is the row that matters: 99 of 100, so
      99.00% - GREEN against the policy's 90% and YELLOW against the team's
      99.50%. Everything else clears both, so exactly one cell moves and the
      test cannot pass by accident.
    */
    getKpiComparison: function (token, periods, standard) {
      var kpi = standardOf(standard);
      var want = (periods || []).slice().sort();
      var DATA = {
        '2026-08': { 'Sales Applications': [800, 2],
                     'Functional Applications': [1200, 1] },
        '2026-09': { 'Sales Applications': [100, 1],
                     'Functional Applications': [1000, 2] }
      };

      var out = {
        periods: want, sections: [], totals: {}, bySection: {},
        target: kpi.target, standard: kpi.standard,
        standardLabel: kpi.standardLabel,
        kpi: 'KPI1', name: kpi.name, unit: '%',
        periodKind: 'MONTH', periodLabel: 'Month', periodLabelPlural: 'months',
        sectionLabel: 'Section', rateLabel: 'Success Rate',
        volumeKey: 'completed', volumeLabel: 'Tickets completed',
        measures: [{ key: 'received', label: 'Received' },
                   { key: 'completed', label: 'Completed' },
                   { key: 'open', label: 'Open' },
                   { key: 'delayed', label: 'Delayed' },
                   { key: 'successful', label: 'Successful' }]
      };

      want.forEach(function (month) {
        var rows = DATA[month];
        if (!rows) return;
        var whole = { received: 0, completed: 0, delayed: 0, successful: 0 };

        Object.keys(rows).forEach(function (section) {
          var completed = rows[section][0], delayed = rows[section][1];
          var entry = rescore({ received: completed, completed: completed,
                                open: 0, delayed: delayed,
                                successful: completed - delayed }, kpi);
          if (out.sections.indexOf(section) === -1) out.sections.push(section);
          out.bySection[section] = out.bySection[section] || {};
          out.bySection[section][month] = entry;

          whole.received += completed;
          whole.completed += completed;
          whole.delayed += delayed;
          whole.successful += completed - delayed;
        });

        out.totals[month] = rescore(Object.assign({ open: 0 }, whole), kpi);
      });

      return out;
    },

    /*
      THE TEAM DIRECTORY. Invented people with invented numbers - the real
      directory is thirty-seven colleagues' mobile numbers and has no business
      in a test fixture any more than it has in the source.

      Deliberately NOT a clean fixture: Ayesha has no photo and no extension,
      so the card has to cope with missing cells, and 'Nobody In Roster' is in
      the sheet but not in CONFIG.ROSTER so the drift notice has something to
      report. A fixture where everything is filled in tests the one case that
      never happens.
    */
    /*
      THE LEARNINGS LIBRARY.

      Shaped like readLearn()'s return and NOT produced by it: this suite
      drives the page, and learn-test.js drives the server. What matters
      here is that the shape carries every case the page has to draw.

        Common has no business          so a card with two tags has to look
                                        right beside one with three
        a video sits beside the PDFs    different icon, and the preview is
                                        the same iframe
        one document is a Document      the fallback type, which still has
                                        to get a chip and a colour
        two modules, four types         enough for the chips to group and
                                        for a filter to be provably wrong

      Addresses are about:blank. A real Drive address in a test fixture
      means every run of this suite reaches out to Google, which is slow,
      flaky and quietly dependent on somebody's file still being shared.
      The suite asserts WHICH address the frame was given, not what came
      back from it.
    */
    getLearning: function () {
      var doc = function (title, type, mod, biz, kind, size, id) {
        return {
          title: title, type: type, module: mod, business: biz, kind: kind,
          size: size, updated: '18 Oct 2026', stamp: 1792000000000,
          path: mod + (biz ? ' / ' + biz : ''), id: id,
          preview: 'about:blank#' + id + '/preview',
          open: 'about:blank#' + id + '/view',
          download: 'about:blank#' + id + '/download'
        };
      };
      return {
        filled: true, count: 7, quarter: 3,
        types: [
          { name: 'SOP', accent: 0 },
          { name: 'User Guideline', accent: 1 },
          { name: 'Policy', accent: 2 },
          { name: 'Training', accent: 3 },
          { name: 'Document', accent: 3 }
        ],
        modules: [
          { name: 'Common', accent: 3, split: false },
          { name: 'MM', accent: 0, split: true },
          { name: 'SD', accent: 1, split: true }
        ],
        businesses: ['RMG', 'MG'],
        docs: [
          doc('Password and Access Policy', 'Policy', 'Common', '', 'pdf', '180 KB', 'd1'),
          doc('EAS Service Catalogue', 'Document', 'Common', '', 'pdf', '420 KB', 'd2'),
          doc('Basic Principle of Amortization', 'SOP', 'MM', 'RMG', 'pdf', '7.2 MB', 'd3'),
          doc('Destruction Process in SAP', 'SOP', 'MM', 'RMG', 'pdf', '915 KB', 'd4'),
          doc('SAP S4HANA MM Purchase Cycle', 'User Guideline', 'MM', 'RMG',
              'pdf', '27.1 MB', 'd5'),
          doc('Stock Transfer', 'SOP', 'MM', 'MG', 'pdf', '150 KB', 'd6'),
          doc('S4HANA Sales Overview', 'Training', 'SD', 'RMG', 'video', '88 MB', 'd7')
        ]
      };
    },

    /*
      KNOWLEDGE SHARE, with a store that actually stores.

      Not a canned list: this page POSTS, and a fixture that answers a
      create with a fixed object tests the drawing and nothing about the
      round trip. The three calls below keep a real array, so a share made
      in a test is in the next getKnowledge, an attachment lands on the
      share it was sent to, and a delete removes it.

      Chunked uploads are assembled here the way the server assembles them,
      so the suite can prove the browser sends every piece in order rather
      than merely that it sends something.
    */
    getKnowledge: function (token) {
      return {
        shares: KN_STORE.slice().sort(function (a, b) { return b.stamp - a.stamp; }),
        count: KN_STORE.length, filled: true,
        // NO admin FLAG. Removing is the author's alone - see
        // deleteKnowledge - so the page is told who is looking and
        // nothing else.
        me: '20000000',
        // 64KB rather than the server's 4MB, so the suite's fixture
        // file arrives in several pieces without being four megabytes -
        // and big enough that base64'ing a chunk in ONE
        // String.fromCharCode.apply would overflow the stack, which is
        // the bug the blocked helper exists to avoid. At 64 bytes a
        // chunk the mutation that removes the blocking passed happily.
        maxFile: 20 * 1024 * 1024, maxFiles: 10, chunk: 65536
      };
    },
    createKnowledge: function (token, draft) {
      var d = draft || {};
      if (!String(d.title || '').trim()) throw new Error('A share needs a title.');
      var share = {
        id: 'K' + (++KN_SEQ), title: String(d.title).trim(),
        body: String(d.body || ''),
        tags: String(d.tags || '').split(',').map(function (t) { return t.trim(); })
                .filter(Boolean),
        author: 'Utpal Biswas', authorId: '20000000',
        created: '5 Nov 2026', stamp: Date.now() + KN_SEQ,
        edited: false, files: []
      };
      KN_STORE.push(share);
      return share;
    },
    addKnowledgeChunk: function (token, shareId, part) {
      var p = part || {};
      var share = KN_STORE.filter(function (s) { return s.id === shareId; })[0];
      if (!share) throw new Error('That share no longer exists.');

      KN_PARTS[p.uploadId] = KN_PARTS[p.uploadId] || {};
      KN_PARTS[p.uploadId][p.index] = p.data;
      if (p.index < p.total - 1) return null;

      // Every piece, by index, exactly as the server reassembles them.
      var joined = '';
      for (var i = 0; i < p.total; i++) {
        if (KN_PARTS[p.uploadId][i] === undefined) {
          throw new Error('That upload lost piece ' + i + '.');
        }
        joined += atob(KN_PARTS[p.uploadId][i]);
      }
      delete KN_PARTS[p.uploadId];

      var file = {
        id: 'F' + (++KN_SEQ), name: p.name, mime: p.mime,
        size: joined.length, kind: (/pdf$/i.test(p.name) ? 'pdf'
          : /\.(png|jpe?g|gif|webp)$/i.test(p.name) ? 'image'
          : /\.(pptx?)$/i.test(p.name) ? 'slide' : 'file'),
        sizeText: joined.length + ' B',
        preview: 'about:blank#a' + KN_SEQ + '/preview',
        open: 'about:blank#a' + KN_SEQ + '/view',
        download: 'about:blank#a' + KN_SEQ + '/download',
        // Not sent by the real server. Here so the suite can prove the
        // bytes arrived whole and in order rather than merely counting them.
        __text: joined
      };
      share.files.push(file);
      return file;
    },
    deleteKnowledge: function (token, id) {
      var at = -1;
      KN_STORE.forEach(function (s, i) { if (s.id === id) at = i; });
      if (at === -1) throw new Error('That share no longer exists.');
      // The author and nobody else, the way the server has it.
      if (KN_STORE[at].authorId !== '20000000') {
        throw new Error('Only the person who shared this can remove it.');
      }
      KN_STORE.splice(at, 1);
      return { ok: true };
    },

    /*
      OBJECTIVES, with a store that stores, for the same reason Knowledge
      Share has one: this page writes. A fixture that answers a save with a
      canned payload would prove the card draws and nothing about whether
      the figure it drew is the figure that was sent.

      THE SCORING IS DONE HERE THE WAY THE SERVER DOES IT - the mean of a
      row's milestones, times its weight. A fixture that returned a fixed
      score would let the page show 67 out of 100 above a list of untouched
      milestones, which is exactly the bug that would be worth catching.
      Ask getObjectives again after a save and the number has moved.
    */
    getObjectives: function (token, period) {
      var want = String(period || '') || OBJ_PERIOD;
      OBJ_PERIOD = want;

      var rows = OBJ_PLAN.map(function (r) {
        return {
          rowId: r.rowId, category: r.category, weight: r.weight,
          milestones: r.milestones.map(function (m) {
            var e = OBJ_LOG[want + '|PLAN|' + m.id] || null;
            var f = objFraction(m, want);
            return {
              id: m.id, rowId: r.rowId, category: r.category,
              weight: r.weight, objective: m.objective,
              milestone: m.milestone, outcome: '',
              countType: m.countType, target: m.target, per: m.per,
              owner: 'EAS Team', auto: m.auto || '',
              value: e ? e.value : (m.auto ? objAutoValue(m, want) : 0),
              fraction: f,
              status: e ? e.status : '', note: e ? e.note : '',
              recorded: Boolean(e && e.value !== null && e.value !== undefined),
              by: e ? e.by : '', at: e ? e.at : 0,
              history: e ? (e.history || []) : [],
              months: OBJ_PERIODS.map(function (p) {
                var pe = OBJ_LOG[p + '|PLAN|' + m.id];
                var ms = objPlanMonth(m, pe, p, objFraction(m, p));
                return { period: p, recorded: Boolean(pe),
                         fraction: objFraction(m, p),
                         status: pe ? pe.status : '',
                         state: ms.state, at: ms.at,
                         says: m.auto ? (Math.round(objFraction(m, p) * 100) +
                                         '% counted') : '',
                         note: (pe && pe.notes && pe.notes['0']) || null };
              })
            };
          })
        };
      });

      var unique = objUnique(want);
      var score = 0;
      rows.forEach(function (r) {
        var sum = 0;
        r.milestones.forEach(function (m) { sum += m.fraction; });
        score += (r.milestones.length ? sum / r.milestones.length : 0) * r.weight;
      });

      return {
        period: want, periods: OBJ_PERIODS.slice(),
        periodLabel: 'October 2026 to March 2027',
        monthIndex: OBJ_PERIODS.indexOf(want),
        current: OBJ_NOW,
        closed: want < OBJ_NOW,
        // The month as a calendar, so a daily objective is drawn by
        // date with the days that do not count shown and inert.
        days: { count: OBJ_DAYS[want] || 30, work: objWorkDays(want) },
        plan: { rows: rows, weight: 100, filled: true,
                count: OBJ_PLAN.reduce(function (n, r) {
                  return n + r.milestones.length; }, 0) },
        tasks: {
          list: OBJ_TASK.map(function (t) {
            var e = OBJ_LOG[want + '|TASK|' + t.id];
            var slots = objSlots(want, t.frequency);
            var elapsed = objElapsed(want, t.frequency);
            var marks = objMarks(e ? e.marks : '', slots);
            var done = objCount(marks, 'Y', elapsed);
            var missed = objCount(marks, 'N', elapsed);
            var st = objCells(t, want, marks, elapsed, e ? e.markedAt : null);
            return {
              states: objStateChars(st.cells), times: objCellTimes(st.cells),
              late: st.late, dueIn: objDueIn(t, want),
              id: t.id, category: t.category, name: t.name, group: t.group,
              area: t.area, kpi: t.kpi, description: t.description,
              target: t.target, frequency: t.frequency,
              marks: marks, slots: slots, elapsed: elapsed,
              done: done, missed: missed,
              silent: Math.max(0, elapsed - done - missed),
              marked: objCount(marks, 'Y', slots),
              open: objOpen(want, t.frequency),
              onSchedule: elapsed === 0 ? true : done === elapsed,
              due: objOpen(want, t.frequency) > 0 &&
                   marks.charAt(objOpen(want, t.frequency) - 1) === '.',
              // The four KPIs are nobody's, and this account owns SD.
              mine: !t.kpi && (t.group === 'SD' || t.group === 'MM'),
              notes: (e && e.notes) || {},
              note: e ? (e.note || '') : '', by: e ? e.by : '',
              at: e ? e.at : 0
            };
          }),
          count: OBJ_TASK.length,
          groups: ['All', 'SD', 'MM', 'PP', 'FI', 'CO'],
          filled: true
        },
        unique: unique,
        score: { period: want, score: Math.round(score * 10) / 10,
                 outOf: 100, rows: [] },
        progress: objProgressAll(want),
        me: { id: '20000000', name: 'Utpal Biswas', admin: true,
              // ?planner=0 is somebody who may read the SMART objective
              // and not record against it - a team member rather than a
              // section head. The squares still open their notes.
              planner: new URLSearchParams(location.search)
                .get('planner') !== '0',
              groups: ['SD', 'MM'], all: true, reason: '' }
      };
    },

    recordObjMilestone: function (token, id, period, update) {
      var key = period + '|PLAN|' + id;
      var had = OBJ_LOG[key];
      var history = had ? (had.history || []).slice() : [];
      if (had && had.at) {
        history.unshift({ at: had.at, by: had.by, value: had.value,
                          status: had.status, note: had.note });
      }
      var u = update || {};
      // Recording it IS the mark, and the first recording keeps the date -
      // a correction in December is not a late record of November.
      OBJ_LOG[key] = {
        value: u.value === undefined ? (had ? had.value : 0) : Number(u.value),
        status: had ? had.status : '',
        note: had ? had.note : '',
        notes: (had && had.notes) || {},
        // The figure only. The mark is the square - see recordObjMilestone.
        marks: (had && had.marks) || '',
        markedAt: (had && had.markedAt) || {},
        by: 'Utpal Biswas', at: Date.now(), history: history.slice(0, 20)
      };
      return { ok: true, at: OBJ_LOG[key].at, by: 'Utpal Biswas' };
    },

    tickObjTask: function (token, id, period, slot, mark) {
      /*
        ?refuse=tick makes every tick fail, which is the one path a test
        cannot otherwise reach: the page only draws a Mark button on rows
        the server will accept, so a refusal in normal use comes from a
        race - somebody's module changed, the month rolled over - and the
        page still has to put the square back and say what happened.
      */
      if ((new URLSearchParams(location.search).get('refuse') || '')
            .split(',').indexOf('tick') !== -1) {
        throw new Error('That objective belongs to the FI module. You can ' +
                        'tick the ones for your own module.');
      }
      var t = null;
      OBJ_TASK.forEach(function (x) { if (x.id === id) t = x; });
      if (!t) throw new Error('There is no objective with that id.');
      if (t.kpi) {
        throw new Error('That one is a KPI. Its figure comes from the KPI ' +
                        'engine and is not ticked by hand.');
      }
      if (t.group !== 'SD' && t.group !== 'MM') {
        throw new Error('That objective belongs to the ' + t.group +
                        ' module. You can tick the ones for your own module.');
      }
      var slots = objSlots(period, t.frequency);
      var i = Number(slot);
      if (!(i >= 0) || i >= slots) {
        throw new Error('There is no slot ' + slot + ' in ' + period + '.');
      }
      var key = period + '|TASK|' + id;
      var had = OBJ_LOG[key] || {};
      var marks = objMarks(had.marks || '', slots);
      var ch = (mark === 'Y' || mark === 'N') ? mark : '.';
      marks = marks.slice(0, i) + ch + marks.slice(i + 1);

      // WHEN, as well as whether - it is what tells green from yellow.
      var when = {};
      Object.keys(had.markedAt || {}).forEach(function (k) {
        when[k] = had.markedAt[k];
      });
      // THE PINNED CLOCK, not the real one - see OBJ_CLOCK. A press in
      // the fixture's own month has to land inside it, in any month of
      // any year that the suite happens to be run in.
      if (ch === 'Y') { when[String(i)] = OBJ_CLOCK; }
      else { delete when[String(i)]; }

      OBJ_LOG[key] = { marks: marks, note: had.note || '',
                       notes: had.notes || {},
                       by: 'Utpal Biswas', at: OBJ_CLOCK, history: [],
                       markedAt: when };
      // Everything the page needs to redraw that one row. A tick used to be
      // followed by a whole getObjectives to change one square's colour.
      var elapsed = objElapsed(period, t.frequency);
      var done = objCount(marks, 'Y', elapsed);
      var missed = objCount(marks, 'N', elapsed);
      var st = objCells(t, period, marks, elapsed, when);
      return {
        states: objStateChars(st.cells), times: objCellTimes(st.cells),
        late: st.late,
        ok: true, id: t.id, marks: marks, slots: slots, elapsed: elapsed,
        done: done, missed: missed,
        silent: Math.max(0, elapsed - done - missed),
        marked: objCount(marks, 'Y', slots),
        open: objOpen(period, t.frequency),
        onSchedule: elapsed === 0 ? true : done === elapsed,
        due: objOpen(period, t.frequency) > 0 &&
             marks.charAt(objOpen(period, t.frequency) - 1) === '.',
        by: 'Utpal Biswas', at: Date.now()
      };
    },

    /*
      A MILESTONE'S MONTH IS A SQUARE, pressed like a day on the other
      sheet. ?refuse=mtick makes every press fail, which is the path
      where the square has to go back and say why.
    */
    /*
      WHICH SCREEN SOMEBODY WAS LAST ON. Fire and forget on the page, so
      the stub only has to exist and remember - a test reads it back to
      check the page tells the server where it is.
    */
    rememberView: function (token, view) {
      window.__LAST_VIEW__ = String(view || '');
      return { ok: true };
    },

    tickObjMilestone: function (token, id, period, mark) {
      if ((new URLSearchParams(location.search).get('refuse') || '')
            .split(',').indexOf('mtick') !== -1) {
        throw new Error('Marking the SMART objective is for section heads ' +
                        'and the department head.');
      }
      var found = null;
      OBJ_PLAN.forEach(function (r) {
        r.milestones.forEach(function (m) { if (m.id === id) found = m; });
      });
      if (!found) throw new Error('There is no milestone with that id.');
      if (found.auto) {
        throw new Error('That milestone is counted by the portal itself, ' +
                        'so there is nothing to tick.');
      }
      var key = period + '|PLAN|' + id;
      var had = OBJ_LOG[key] || { notes: {} };
      var marks = (mark === 'Y') ? 'Y' : '.';
      var when = {};
      // The pinned clock, as on the other sheet - see OBJ_CLOCK.
      if (marks === 'Y') when['0'] = OBJ_CLOCK;
      had.marks = marks;
      had.markedAt = when;
      had.by = 'Utpal Biswas';
      had.at = OBJ_CLOCK;
      OBJ_LOG[key] = had;
      var st = objPlanMonth(found, had, period);
      return { ok: true, id: id, period: period, marks: marks,
               state: st.state, at: st.at, by: 'Utpal Biswas' };
    },

    /*
      ONE NOTE PER PERIOD, on either sheet. ?refuse=note makes every save
      fail, which is how a test reaches the path where the panel has to
      say why rather than quietly keeping what was typed.
    */
    saveObjSlotNote: function (token, kind, ref, period, slot, note) {
      if ((new URLSearchParams(location.search).get('refuse') || '')
            .split(',').indexOf('note') !== -1) {
        throw new Error('That objective belongs to the FI module. You can ' +
                        'write notes on the ones for your own module.');
      }
      var k = String(kind || '').toUpperCase();
      var i = Number(slot);
      var slots;

      if (k === 'PLAN') {
        var found = null;
        OBJ_PLAN.forEach(function (r) {
          r.milestones.forEach(function (m) { if (m.id === ref) found = m; });
        });
        if (!found) throw new Error('There is no milestone with that id.');
        slots = 1;
      } else {
        var t = null;
        OBJ_TASK.forEach(function (x) { if (x.id === ref) t = x; });
        if (!t) throw new Error('There is no objective with that id.');
        if (t.kpi || (t.group !== 'SD' && t.group !== 'MM')) {
          throw new Error('That objective belongs to the ' + t.group +
                          ' module. You can write notes on the ones for ' +
                          'your own module.');
        }
        slots = objSlots(period, t.frequency);
      }

      if (!(i >= 0) || i >= slots) {
        throw new Error('There is no such period in ' + period +
                        ' to write against.');
      }
      var text = String(note === null || note === undefined ? '' : note).trim();
      if (text.length > 1000) {
        throw new Error('That note is too long - 1000 characters at most, ' +
                        'and this one is ' + text.length + '.');
      }

      var key = period + '|' + k + '|' + ref;
      var had = OBJ_LOG[key] || { marks: '', markedAt: {}, notes: {} };
      had.notes = had.notes || {};
      var before = had.notes[String(i)];
      var at = Date.now();
      if (!text) {
        delete had.notes[String(i)];
      } else {
        had.notes[String(i)] = {
          t: text, by: 'Utpal Biswas', id: '20000000', at: at,
          made: (before && before.made) || at,
          n: ((before && before.n) || 0) + 1
        };
      }
      had.by = 'Utpal Biswas';
      had.at = at;
      OBJ_LOG[key] = had;
      return { ok: true, kind: k, id: ref, period: period, slot: i,
               note: had.notes[String(i)] || null };
    },

    createObjMilestone: function (token, draft) {
      var d = draft || {};
      var row = null;
      OBJ_PLAN.forEach(function (r) { if (r.rowId === d.rowId) row = r; });
      if (!row) throw new Error('There is no category with that id.');
      if (!String(d.milestone || '').trim()) {
        throw new Error('A milestone needs its measure - what has to happen.');
      }
      var n = 0;
      OBJ_PLAN.forEach(function (r) { n += r.milestones.length; });
      var id = 'OBJ-' + ('00' + (n + 1)).slice(-3);
      row.milestones.push({
        id: id, objective: String(d.objective || ''),
        milestone: String(d.milestone), countType: d.countType || 'NUMBER',
        target: Number(d.target) || 1, per: d.per || 'MONTH', auto: ''
      });
      return { ok: true, id: id, rowId: row.rowId, category: row.category,
               weight: row.weight, sharedAcross: row.milestones.length };
    },

    getTeam: function () {
      var utpal = { name: 'Utpal Biswas', id: '20000000', title: 'Senior Manager',
                    // The department head reads like every other head:
                    // his Module cell is what his card prints. It used to be
                    // overridden to the department, which put "Senior
                    // Manager - EAS" at the head of a row of "Manager - SD".
                    module: 'MM', moduleLabel: 'MM', dept: 'EAS',
                    section: 'ALL', office: 'TVL HQ', ext: '2428',
                    phone: '01700000000', email: 'utpal@example.test',
                    blood: 'A+',
                    photo: '', note: '', leads: 'Supply Chain Applications' };
      var ayesha = { name: 'Ayesha Rahman', id: '20000001', title: 'Manager',
                     module: 'SD', moduleLabel: 'SD', dept: 'EAS',
                     section: 'Sales Applications', office: 'TVL HQ', ext: '',
                     phone: '01700000001', email: 'ayesha@example.test',
                     blood: 'B+',
                     photo: '', note: '', leads: 'Yes' };
      return {
        filled: true,
        count: 5,
        // The department head, lifted out of the sections - his row says ALL,
        // which is not a section anybody is in.
        lead: utpal,
        sections: [
          // Supply Chain first and led by somebody who is not in it: that is
          // what interim means here, and it is the one case the ordering and
          // the labelling both have to get right.
          { name: 'Supply Chain Applications', count: 2, head: utpal, interim: true,
            members: [
              { name: 'Bilal Hossain', id: '20000003', title: 'Deputy Manager',
                module: 'MM', moduleLabel: 'MM', dept: 'EAS',
                section: 'Supply Chain Applications', office: 'YCL', ext: '2222',
                // A long address on purpose: the real team's worst case is
                // a 31-character address, and this one
                // is 36. If it fits on a card, theirs do.
                phone: '01700000003',
                email: 'bilal.hossain@tekvision.example.test',
                blood: 'O+',
                // A PHOTOGRAPH, and the only one in this fixture. Until the
                // real ones arrived every card in every suite rendered
                // initials, so the <img> half of teamCard() - the half that
                // is actually on screen now - had never been drawn in a
                // browser once. Portrait-shaped and with its subject in the
                // upper third, like a real one, so that a crop which lost
                // the face would be visible rather than merely passing.
                photo: 'data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22' +
                       'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D' +
                       '%220%200%20200%20300%22%3E%3Crect%20width%3D%22200%22' +
                       '%20height%3D%22300%22%20fill%3D%22%23cfe0f7%22%2F%3E' +
                       '%3Ccircle%20cx%3D%22100%22%20cy%3D%22110%22%20r%3D' +
                       '%2255%22%20fill%3D%22%232563eb%22%2F%3E%3C%2Fsvg%3E',
                note: '', leads: '' }
            ] },
          { name: 'Sales Applications', count: 2, head: ayesha, interim: false,
            members: [
              { name: 'Carim Uddin', id: '20000002', title: 'Senior Officer',
                module: 'SD', moduleLabel: 'SD', dept: 'EAS',
                section: 'Sales Applications', office: 'TVL HQ', ext: '1234',
                phone: '01700000002', email: 'carim@example.test',
                blood: 'AB+',
                // A FIRST ADDRESS THAT WILL NOT LOAD, and a second that
                // will. lh3 is the sharper route and the less documented
                // one; this is the fixture that proves the page survives it
                // going away, rather than turning every face on the
                // directory into a broken icon at once.
                photo: 'data:image/png;base64,QUJD',
                photoAlt: 'data:image/svg+xml;charset=UTF-8,%3Csvg%20xmlns%3D%22' +
                       'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D' +
                       '%220%200%20200%20300%22%3E%3Crect%20width%3D%22200%22' +
                       '%20height%3D%22300%22%20fill%3D%22%23cfe0f7%22%2F%3E' +
                       '%3Ccircle%20cx%3D%22100%22%20cy%3D%22110%22%20r%3D' +
                       '%2255%22%20fill%3D%22%232563eb%22%2F%3E%3C%2Fsvg%3E',
                note: '', leads: '' }
            ] },
          // Nobody marked as its head, so it falls to the department head -
          // the arrangement the real team is in for Supply Chain.
          { name: 'Financial Applications', count: 2, head: utpal, interim: true,
            members: [
              { name: 'Nobody In Roster', id: '20000004', title: 'Officer',
                module: 'FI', moduleLabel: 'FI', dept: 'EAS',
                section: 'Financial Applications', office: 'YCL', ext: '3333',
                phone: '01700000004', email: 'nobody@example.test',
                // No blood group on this one, on purpose: the card has to
                // show nothing rather than an empty pill.
                blood: '',
                // And a photograph that will not load with nowhere to go
                // after it - a picture hosted off Drive has no second
                // address. The card has to land on initials rather than on
                // a broken-image icon, which on a directory reads as a
                // broken page.
                photo: 'data:image/png;base64,QUJD',
                note: '', leads: '' }
            ] }
        ],
        drift: { missing: ['Dilruba Khatun'], unknown: ['Nobody In Roster'] }
      };
    },

    /*
      THE BEAT. Reads the token it is given, and reads 'away' as a parameter,
      exactly as the server does - and writes the state of 20000000 and
      nobody else, which is the one thing about the real endpoint worth
      modelling: whose state it sets is not something the caller gets to say.
    */
    presenceTick: function (token, away) {
      if (!token) {
        throw new Error('Your session has ended. Reload the page and sign in again.');
      }
      PRESENCE['20000000'] = away ? 'AWAY' : 'ACTIVE';
      return { me: PRESENCE['20000000'] };
    },

    getPresence: function (token) {
      if (!token) {
        throw new Error('Your session has ended. Reload the page and sign in again.');
      }
      // A copy. Handing the page the object the stub keeps its state in
      // would let a bug that mutated the answer pass unnoticed, and the
      // server returns a fresh object every time.
      var copy = {};
      Object.keys(PRESENCE).forEach(function (key) { copy[key] = PRESENCE[key]; });
      /*
        THE READ IS ANSWERED FROM BEFORE THE WRITE - see BEAT_LATE. Deleting
        the seed instead was not enough: the beat the page sends on load
        writes me straight back in, which is faithful and defeats the point.
        Omitted HERE, so no number of beats makes the map mention me.
      */
      if (BEAT_LATE) delete copy['20000000'];
      return copy;
    },

    presenceClear: function (token) {
      if (!token) return { me: 'OFFLINE' };
      delete PRESENCE['20000000'];
      return { me: 'OFFLINE' };
    },

    getKpi2: function () { return { hasData: false }; },
    getUploads: function () { return []; },
    getOrgChart: function () { return { sections: [] }; },
    renewToken: function () { return { ok: true, token: 't', role: ROLE }; },
    logout: function () { window.__sessionDead = true; return { ok: true }; }
  };

  /*
    ENDPOINTS THAT READ A SPREADSHEET, AND ROUGHLY WHAT THAT COSTS.

    Every stub here used to answer in the same tick, in the order the page
    asked - which is not how the real server behaves and hid a bug that was
    plainly visible on the live site. The Accounts screen fires three calls
    at once: one reads a script property, two read sheets. The property
    always wins, and the line it paints reads the accounts the slower call
    has not delivered yet, so it said "0 of 37 signed up" above a table of
    thirteen people.

    In this harness all three landed in issue order, the accounts arrived
    first, and the count was right. The fix passed and so did the bug.

    These delays are not a simulation of Google's latency - they are only
    big enough to put the calls in the order the real server puts them in,
    which is what the race needs to exist at all.
  */
  var SHEET_READS = {
    masterListAccounts: 150,
    masterAuditLog: 120,
    getTeam: 80,
    getUploads: 80,
    getLearning: 60,
    getKnowledge: 50,
    getByWeeklyLinks: 60
  };

  // google.script.run, as Apps Script presents it: chainable handlers, then a
  // call. Asynchronous on purpose - code that happens to work only because a
  // fixture answered instantly would not work in production.
  window.google = { script: { run: (function () {
    function make(onOk, onFail) {
      var api = {
        withSuccessHandler: function (fn) { return make(fn, onFail); },
        withFailureHandler: function (fn) { return make(onOk, fn); }
      };
      // ?drop=listThreads removes a handler, which is what a project with a
      // half-pasted set of files looks like from the page: the HTML asks for
      // something the deployed script does not have. There is no other way to
      // test that path, and it is the one a person actually hits.
      var DROPPED = (new URLSearchParams(location.search).get('drop') || '')
                      .split(',').filter(Boolean);

      Object.keys(HANDLERS).filter(function (name) {
        return DROPPED.indexOf(name) === -1;
      }).forEach(function (name) {
        api[name] = function () {
          var args = arguments;
          // A CALL THAT HAS NOT COME BACK YET. window.__slowNext = ms holds
          // the next dispatch open for that long, which is the only way to
          // reproduce what actually goes wrong on this page: a poll sent
          // before Sign out was pressed, landing after it, carrying a token
          // the server has just forgotten.
          var hold = window.__slowNext || SHEET_READS[name] || 0;
          window.__slowNext = 0;
          setTimeout(function () {
            // HOW MANY TIMES EACH ENDPOINT WAS ASKED. Some of what the page
            // has to do is re-FETCH rather than re-draw - changing KPI 1's
            // standard has to go back for the affiliate slice as well, or it
            // keeps the bands it was given under the other target - and a
            // test reading the table cannot tell a stale answer from a fresh
            // one that happens to look the same.
            window.__calls = window.__calls || {};
            window.__calls[name] = (window.__calls[name] || 0) + 1;

            // A TOKEN THE SERVER NO LONGER ACCEPTS. Set by a test through
            // window.__expireSession(), because the page's answer to this
            // depends on WHY it happened - an hour of nothing, an account
            // removed, or the person having just pressed Sign out - and none
            // of those could be driven from a stub that always said yes.
            if (window.__sessionDead && name !== 'logout' &&
                name !== 'login' && name !== 'createAccount' &&
                name !== 'signupsAreOpen') {
              if (onFail) onFail(new Error('Your session has ended. Reload ' +
                                           'the page and sign in again.'));
              return;
            }

            /*
              THE ANSWER IS A COPY, as it is across the real boundary.

              google.script.run serialises what the server returns, so the
              page can never hold a live reference into the server's own
              state. This fixture used to hand back the very objects in
              its store, which quietly made some bugs invisible: a page
              that forgot to keep what a save returned still showed the
              new text, because the object it was drawing from WAS the
              stored one and had changed underneath it.
            */
            try {
              if (onOk) {
                /*
                  EVERY CALL IS COUNTED. "How many times does pressing this
                  button ask the server" is not a question the page can be
                  asked afterwards, and it is exactly the question behind
                  a screen that feels slow - a save that writes and then
                  reads the whole page back is two waits for one press.
                */
                window.__CALLS__ = window.__CALLS__ || {};
                window.__CALLS__[name] = (window.__CALLS__[name] || 0) + 1;
                var got = HANDLERS[name].apply(null, args);
                onOk(got === undefined ? got
                     : JSON.parse(JSON.stringify(got)));
              }
            } catch (e) { if (onFail) onFail(e); }
          }, hold || 4);
        };
      });
      // A name the real google.script.run does not have is UNDEFINED, not a
      // function that quietly does nothing. That is worth copying exactly: it
      // is how a project whose HTML and .gs files are from different versions
      // announces itself, and the page now turns it into a sentence that says
      // so. A harness that handed back a working stub for every name could
      // never have shown that.
      return new Proxy(api, {
        get: function (target, prop) {
          if (prop in target) return target[prop];
          if (typeof prop !== 'string') return undefined;
          console.error('harness: no stub for google.script.run.' + prop);
          return undefined;
        }
      });
    }
    return make(null, null);
  })(),
    // getLocation is how the page reads ?view= and ?month= inside the Apps
    // Script sandbox, where it cannot see its own address bar. Without it the
    // page always opened on KPI 1 and no suite could reach another screen.
    url: {
      /*
        COUNTED, and answered as slowly as ?slowurl= asks for.

        The page used to call this twice on every load - once for the
        token and again for the screen - and on the Blogger embed the
        second one took twelve seconds, so the page drew Home and jumped
        later. Both halves are reachable from here: how many times it is
        asked, and what happens when the answer is slow.
      */
      getLocation: function (cb) {
        window.__URL_CALLS = (window.__URL_CALLS || 0) + 1;
        var p = {};
        new URLSearchParams(location.search).forEach(function (v, k) { p[k] = v; });
        var slow = Number(p.slowurl || 0) || 2;
        setTimeout(function () { cb({ parameter: p, hash: '' }); }, slow);
      }
    },
    history: { replace: function () {} }, host: { close: function () {} } } };

  // The page reads its token from the address bar.
  if (location.search.indexOf('token=') === -1) {
    try {
      history.replaceState(null, '', location.pathname + location.search +
        (location.search ? '&' : '?') + 'token=harness');
    } catch (e) { /* file:// may refuse; the stub answers regardless */ }
  }
})();
</script>
`;

// A FUNCTION replacement: the app contains `$&` inside a regex escape, and in
// a string replacement `$&` means "the matched text", which silently corrupts
// the output and shows up much later as a syntax error.
html = html.replace(read('App.html'), () => stub + read('App.html'));

const leftover = (html.match(/<\?[\s\S]*?\?>/g) || [])
  .filter((s) => !/^<\?=\s*devToken\s*\?>$/.test(s));
if (leftover.length) {
  throw new Error('build: unresolved scriptlet(s): ' + leftover.join(', '));
}

// A BACKSLASH THAT DID NOT SURVIVE THE TEMPLATE LITERAL.
//
// The stub above is a template literal, where \s is not an escape JavaScript
// recognises and the backslash is dropped without a word. A regex written
// /\s+/g arrives as /s+/g - still valid, still silent, and now matching the
// letter s instead of whitespace. It cost an afternoon once; it is two lines
// to notice.
//
// Checked by looking for the mangled forms rather than the correct ones, so
// this keeps working when the stub grows new regexes of its own.
const mangled = ['/s+/', '/d+/', '/w+/', '[^@s]', '/S+/', '/D+/', '/W+/']
  .filter((bad) => html.indexOf(bad) !== -1);
if (mangled.length) {
  throw new Error(
    'build: a backslash was eaten by the stub template literal - ' +
    mangled.join(', ') + ' should be \\s, \\d, \\w and so on. Double every ' +
    'backslash inside the `stub` template.');
}

const out = process.env.EAS_PAGE || path.join(__dirname, 'page.html');
fs.writeFileSync(out, html);
console.log('wrote ' + out + '  (' + html.length + ' bytes)');
