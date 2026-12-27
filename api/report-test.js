/**
 * report-test.js - Download as Report, on every table that offers it.
 * ===========================================================================
 *
 * NEEDS A RUNNING SERVER.
 *
 *     terminal 3:   npm start
 *     terminal 2:   node report-test.js
 *
 * ---------------------------------------------------------------------------
 * WHY THIS FILE EXISTS AT ALL
 * ---------------------------------------------------------------------------
 *
 * The button was missing from every table on six screens, and it was
 * missing invisibly. The card heads already carried data-report, the
 * .report-btn styles already came across with app.css - everything was in
 * place except the script that puts the button on, so nothing appeared and
 * nothing complained. Neither this port nor the original had a single
 * check on any of it.
 *
 * ---------------------------------------------------------------------------
 * IT DRIVES THE WRITER, NOT THE DOWNLOAD
 * ---------------------------------------------------------------------------
 *
 * report.js exposes window.__report for exactly this reason: a headless
 * browser will not hand back a file it has saved, so clicking the button
 * would prove only that clicking it does not throw. buildReport() returns
 * the blob, which can be read, unzipped and looked inside.
 *
 * AND THE NUMBERS ARE THE POINT. A spreadsheet whose figures are text is a
 * picture of a table: nothing in it sums, sorts or charts. "13,313" has to
 * arrive as 13313, "99.57%" as 99.57 under a format that prints the sign,
 * and "+1274" as 1274 rather than as something Excel reads as a formula.
 */

require('dotenv').config();

const auth = require('./auth');

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';

/* Every card head that offers a report, by the page it lives on. */
const PAGES = [
  { file: 'kpi1.html', cards: 3 },
  { file: 'kpi2.html', cards: 3 },
  { file: 'compare.html', cards: 2 },
  { file: 'uploads.html', cards: 1 },
  { file: 'summary.html', cards: 1 },
  { file: 'master.html', cards: 2 }
];

let pass = 0, fail = 0;

function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '   ' + detail : '')); }
}


async function main() {
  let chromium;
  try { chromium = require('playwright').chromium; }
  catch (e) {
    console.error('\n  Playwright is not installed here.\n');
    process.exit(1);
  }

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const token = auth.signToken('20990001', 'MASTER');

  console.log('');
  console.log('  report');

  // =======================================================================
  console.log('');
  console.log('  The button is on every table that offers one');
  // =======================================================================
  /*
    COUNTED AGAINST THE CARD HEADS ON EACH PAGE, not against a number
    written here. A head that gains data-report tomorrow is covered the
    day it is added, and a button that stops appearing is caught whatever
    the total happens to be.
  */
  for (const screen of PAGES) {
    await page.goto(BASE + '/' + screen.file);
    await page.evaluate(function (t) {
      sessionStorage.setItem('easToken', t);
    }, token);
    await page.goto(BASE + '/' + screen.file);
    await page.waitForTimeout(1200);

    const got = await page.evaluate(function () {
      return {
        heads: document.querySelectorAll('.card-head[data-report]').length,
        buttons: document.querySelectorAll('.report-btn').length,
        wired: typeof window.wireReportButtons
      };
    });

    check('  ' + screen.file.padEnd(13) + ' ' + got.heads + ' tables, ' +
          got.buttons + ' buttons',
          got.heads === screen.cards && got.buttons === screen.cards,
          JSON.stringify(got));

    /* and every heading on it is the one green bar */
    const bars = await page.evaluate(function () {
      return [].map.call(
        document.querySelectorAll('.view .card-head, #view-compare .chart-head'),
        function (h) {
          const t = h.querySelector('h2') || h;
          return getComputedStyle(h).backgroundImage + getComputedStyle(t).color;
        });
    });
    check('    and all ' + bars.length + ' headings are the same green',
          bars.length > 0 && bars.every(function (b) {
            return b === 'linear-gradient(95deg, rgb(13, 77, 72) 0%, ' +
                         'rgb(9, 106, 98) 100%)rgb(255, 255, 255)'; }),
          JSON.stringify(bars));

    /* but the charts of KPI 1 and KPI 2 keep a plain title */
    if (/^kpi/.test(screen.file)) {
      const plain = await page.evaluate(function () {
        return [].map.call(document.querySelectorAll('.chart-head'),
          function (h) { return getComputedStyle(h).backgroundImage; });
      });
      check('    and its charts have a plain title',
            plain.join() === 'none,none', JSON.stringify(plain));
    }
  }

  /*
    AND WIRING TWICE DOES NOT GIVE TWO BUTTONS. The screens re-render on
    every filter and call this again; a second button on every card would
    be the obvious way for that to go wrong.
  */
  const twice = await page.evaluate(function () {
    window.wireReportButtons();
    window.wireReportButtons();
    return document.querySelectorAll('.report-btn').length;
  });
  check('WIRING IT AGAIN ADDS NOTHING - the screens re-render constantly',
        twice === 2, String(twice) + ' buttons on master.html, expected 2');

  // =======================================================================
  console.log('');
  console.log('  What the page formatted becomes what a spreadsheet holds');
  // =======================================================================
  await page.goto(BASE + '/kpi1.html');
  await page.waitForTimeout(800);

  const typed = await page.evaluate(function () {
    const t = window.__report.typeCell;
    const out = {};
    ['13,313', '99.57%', '+1274', '-13', '82', '', 'Functional Applications',
     '2026-11', '1234567890123'].forEach(function (raw) {
      out[raw || '(empty)'] = t(raw);
    });
    return out;
  });

  const isNum = function (key, value) {
    const cell = typed[key];
    return cell && cell.t === 'n' && cell.v === value;
  };

  check('a grouped figure loses its commas and stays a number',
        isNum('13,313', 13313), JSON.stringify(typed['13,313']));
  check('A PERCENTAGE KEEPS THE NUMBER THE PAGE SHOWED - 99.57, with a ' +
        'format that prints the sign, not 0.9957',
        isNum('99.57%', 99.57), JSON.stringify(typed['99.57%']));
  check('A LEADING PLUS IS NOT LEFT FOR EXCEL TO READ AS A FORMULA',
        isNum('+1274', 1274), JSON.stringify(typed['+1274']));
  check('a negative stays negative',
        isNum('-13', -13), JSON.stringify(typed['-13']));
  check('a plain figure is a number',
        isNum('82', 82), JSON.stringify(typed['82']));
  check('an empty cell is empty text, not a zero',
        typed['(empty)'].t === 's' && typed['(empty)'].v === '',
        JSON.stringify(typed['(empty)']));
  check('a name is text',
        typed['Functional Applications'].t === 's');
  /*
    A RUN OF DIGITS THAT IS NOT A QUANTITY MUST NOT BE REWRITTEN. A
    thousands format turns an employee id into 20,536,723 and a long
    reference into something unrecognisable.
  */
  check('AND A LONG RUN OF DIGITS STAYS TEXT - an id is not a quantity',
        typed['1234567890123'].t === 's',
        JSON.stringify(typed['1234567890123']));

  // =======================================================================
  console.log('');
  console.log('  Reading the table as it stands on screen');
  // =======================================================================
  /*
    THE BRIEF WAS THAT A FILTERED TABLE DOWNLOADS FILTERED, and reading the
    live DOM is what delivers it: whatever is on screen is what lands in
    the file, in the order it is on screen, because it IS the order.
  */
  const read = await page.evaluate(function () {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML =
      '<div class="card-head" data-report="tCheck">By section</div>' +
      '<table id="tCheck"><thead><tr>' +
        '<th>Section</th><th>Received</th><th>Action</th>' +
      '</tr></thead><tbody>' +
        '<tr><td>Functional Applications</td><td>13,313</td>' +
          '<td><button>Open</button></td></tr>' +
        '<tr hidden><td>Hidden row</td><td>1</td><td></td></tr>' +
        '<tr><td>EAS</td><td>82</td><td><button>Open</button></td></tr>' +
      '</tbody></table>';
    document.body.appendChild(card);
    const out = window.__report.readTable(card.querySelector('#tCheck'));
    card.remove();
    return out;
  });

  check('THE ACTION COLUMN IS DROPPED - its text in a spreadsheet is three ' +
        'button labels run together',
        read.headers.indexOf('Action') === -1,
        JSON.stringify(read.headers));
  check('  and the real columns are kept, in order',
        read.headers.join('|') === 'Section|Received',
        JSON.stringify(read.headers));
  check('the rows come back in the order they are on screen',
        read.rows.length >= 2 &&
        read.rows[0][0].v === 'Functional Applications' &&
        read.rows[read.rows.length - 1][0].v === 'EAS',
        JSON.stringify(read.rows.map(function (r) { return r[0].v; })));

  // =======================================================================
  console.log('');
  console.log('  The file itself');
  // =======================================================================
  const built = await page.evaluate(async function () {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML =
      '<div class="card-head" data-report="tFile">By section</div>' +
      '<table id="tFile"><thead><tr><th>Section</th><th>Received</th>' +
      '<th>Success Rate</th><th>Headroom</th></tr></thead><tbody>' +
      '<tr><td>Functional Applications</td><td>13,313</td><td>99.57%</td>' +
        '<td>+1274</td></tr>' +
      '</tbody></table>';
    document.body.appendChild(card);
    const r = window.__report.buildReport(card, card.querySelector('#tFile'));
    const buf = await r.blob.arrayBuffer();
    card.remove();
    return { name: r.fileName, type: r.blob.type,
             bytes: Array.from(new Uint8Array(buf)) };
  });

  const file = Buffer.from(built.bytes);

  /*
    PK\x03\x04 IS A ZIP, AND AN .xlsx IS A ZIP. Checked on the bytes rather
    than on the name, because a file called .xlsx that is not one opens to
    an error message and a shrug.
  */
  check('IT IS A REAL ZIP, which is what an .xlsx is',
        file[0] === 0x50 && file[1] === 0x4B && file[2] === 0x03 &&
        file[3] === 0x04,
        file.slice(0, 4).toString('hex'));
  check('  and it is offered as a spreadsheet, not as bytes',
        /spreadsheetml/.test(built.type), built.type);

  const text = file.toString('latin1');
  ['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml',
   'xl/worksheets/sheet1.xml'].forEach(function (part) {
    check('  it carries ' + part, text.indexOf(part) !== -1);
  });

  /*
    THE NAME CARRIES THE SCREEN AND THE MOMENT, because three reports in a
    folder called report.xlsx, report(1).xlsx and report(2).xlsx are three
    reports nobody can tell apart a week later.
  */
  check('THE FILE NAME SAYS WHICH TABLE AND WHEN',
        /By-section-\d{8}-\d{4}\.xlsx$/.test(built.name), built.name);

  /*
    AND THE WHOLE POINT, CHECKED IN THE FILE RATHER THAN AT THE DOOR: the
    sheet holds numbers, and three different number formats are declared
    for them. Without the formats the values are right and every column
    reads as a bare decimal.
  */
  check('the sheet holds the figures as numbers',
        /<v>13313<\/v>/.test(text) && /<v>99\.57<\/v>/.test(text) &&
        /<v>1274<\/v>/.test(text));
  check('AND THE FORMATS THAT MAKE THEM READABLE ARE IN THE FILE',
        /#,##0/.test(text) && /0\.00&quot;%&quot;/.test(text) &&
        /&quot;\+&quot;#,##0/.test(text));

  await browser.close();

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
