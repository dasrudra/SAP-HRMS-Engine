/*
 * attendance-test.js - HR's month-end file, and the crosscheck it feeds.
 *
 *     node attendance-test.js        with the server running
 *
 * ---------------------------------------------------------------------------
 * THE ONE FACT THE WHOLE DESIGN TURNS ON
 * ---------------------------------------------------------------------------
 *
 * The export has ONE ROW PER PERSON with TOTALS for a period. It says
 * "late six times between January and November". It does not say which
 * six days. So there is no matching an event in the file to an event in
 * the database, and "skip the ones we already have" cannot be written.
 *
 * What the file can settle is a total, and where that disagrees with
 * what was typed, the file wins - it is the attendance machine's own
 * count and the one that will be argued from. The typed rows are UNDONE
 * rather than deleted, so both figures stay visible.
 *
 * Two halves below: the parser and the comparison, driven directly with
 * no server; then the whole thing over HTTP against real rows.
 */

/*
  THE TIMEZONE THIS SYSTEM ACTUALLY RUNS IN, SET BEFORE ANYTHING READS
  A DATE.

  TVL-EAS-0004 is in Dhaka, six hours ahead of UTC, and that is the only
  place the date bug below can be seen: new Date('1/1/2027') is parsed
  in the machine's own timezone and read back in UTC, so in Dhaka the
  first of January becomes the thirty-first of December - while on a UTC
  build server it comes back correct and the test passes.

  A date test that only holds in UTC is a test that passes everywhere
  except the machine it is for. Set here, before the first require, so
  the check bites wherever it is run.
*/
process.env.TZ = 'Asia/Dhaka';

require('dotenv').config();
const attendance = require('./attendance');
const auth = require('./auth');
const db = require('./db');

const B = 'http://127.0.0.1:3000';
let bad = 0, total = 0;
const chk = (t, ok, d) => {
  total++;
  if (!ok) bad++;
  console.log((ok ? '  ok   ' : '  FAIL ') + t + (d !== undefined ? '   ' + d : ''));
};

console.log('');
console.log('  attendance-test');

// =========================================================================
console.log('');
console.log('  The parser, with no server and no database');
// =========================================================================
const SAMPLE = [
  'EmployeeID\tName\tStart Date\tEnd Date\tE/L\tC/L\tS/L\tLWOP\tLate\tEarly',
  '20000011\tOne Person\t1/1/2027\t11/30/2027\t0\t9\t2\t0\t6\t6',
  '20000012\tTwo Person\t1/1/2027\t11/30/2027\t3\t10\t9\t0\t20\t13'
].join('\r\n');

const sample = attendance.parse(SAMPLE);
chk('A TAB SEPARATED FILE IS READ', sample.ok, sample.error || '');
chk('  M/D/YYYY becomes YYYY-MM-DD, without going through Date',
    sample.period.from === '2027-01-01' && sample.period.to === '2027-11-30',
    JSON.stringify(sample.period));

/*
  THE DATE TRAP, ASSERTED. new Date('1/1/2027') is parsed in the
  machine's timezone and read back in UTC, which east of Greenwich turns
  the first of January into the thirty-first of December - and this
  system runs in Dhaka. The parser does it by hand; this is the check
  that it stayed that way.
*/
chk('  AND THE FIRST OF A MONTH DOES NOT SLIDE INTO THE LAST OF THE ONE BEFORE',
    attendance.isoDate('1/1/2027') === '2027-01-01' &&
    attendance.isoDate('12/31/2027') === '2027-12-31',
    attendance.isoDate('1/1/2027') + ' / ' + attendance.isoDate('12/31/2027'));

/*
  AND THE SAME FILE AS A REAL WORKBOOK.

  HR sends this report in two shapes and both have arrived: tab
  separated text with an .xls name, and a genuine .xlsx. In the workbook
  a date is an Excel serial - the first of January 2026 is the number
  46023 - and nothing in the cell says so.

  The browser converts the workbook to tab separated text before it is
  sent, so what reaches the parser differs only in the date columns.
  That is exactly what is driven here.
*/
const SERIAL = [
  'EmployeeID\tName\tStart Date\tEnd Date\tE/L\tC/L\tS/L\tLWOP\tLate\tEarly',
  '20000011\tOne Person\t46023\t46356\t0\t9\t2\t0\t6\t6'
].join('\r\n');

const serial = attendance.parse(SERIAL);
chk('A WORKBOOK\u2019S SERIAL DATES ARE READ AS DATES',
    serial.ok && serial.period.from === '2026-01-01' &&
    serial.period.to === '2026-11-30',
    JSON.stringify(serial.period || serial.error));

/*
  Day zero is 1899-12-30 and not 1900-01-01, because Lotus 1-2-3
  believed 1900 was a leap year and Excel copied the bug on purpose.
  Counting from the 30th absorbs the phantom 29th of February 1900. Off
  by one here is off by one on every date this system will ever import.
*/
chk('  from the right day zero, which is not the first of January 1900',
    attendance.isoDate('46023') === '2026-01-01' &&
    attendance.isoDate('1') === '' &&
    attendance.isoDate('44927') === '2023-01-01',
    attendance.isoDate('44927'));

/*
  THE RANGE CHECK, WHICH IS NOT DECORATION. Nearly every column in this
  file is a small integer - Present is 260, Holiday is 63, Late is 6.
  Without a bound a stray 63 in a date column reads as the fourth of
  March 1900 and quietly becomes the period that gets rewritten.
*/
/*
  A TWO-DIGIT YEAR, WHICH IS HOW THE UPLOAD ACTUALLY FAILED.

  The browser was converting the workbook with sheet_to_csv, which has
  no raw option whatever is passed to it, and writes each cell's
  FORMATTED text. A date under an m/d/yy format came out as "1/1/26",
  the parser wanted four digits, and the entire file was refused with
  "Row 2 has no readable Start Date".

  The conversion hands over the serial now. This is kept because the tab
  separated export is plain text written by the same Excel, and nothing
  stops it carrying two-digit years either.

  The pivot is Excel's own - 00-29 this century, 30-99 the last.
  Guessing is unavoidable with two digits; guessing the same way the
  program that wrote the file guesses is the only defensible choice.
*/
chk('A TWO-DIGIT YEAR IS READ THE WAY EXCEL WROTE IT',
    attendance.isoDate('1/1/26') === '2026-01-01' &&
    attendance.isoDate('11/30/26') === '2026-11-30' &&
    attendance.isoDate('12/31/29') === '2029-12-31' &&
    attendance.isoDate('1/1/30') === '1930-01-01',
    ['1/1/26', '12/31/29', '1/1/30'].map(d => d + '->' +
      attendance.isoDate(d)).join(' '));

chk('  AND A COUNT IS NEVER MISTAKEN FOR A DATE',
    ['63', '260', '0', '6', '1900'].every(n => attendance.isoDate(n) === ''),
    ['63', '260', '0', '6', '1900'].map(n => n + '->' +
      JSON.stringify(attendance.isoDate(n))).join(' '));

chk('  every column maps to a leave type, with half-day derived last',
    sample.types.map(t => t.key).join(',') === 'EL,CL,SL,LWP,LA,EE,HD',
    sample.types.map(t => t.column + '->' + t.key).join(' '));
/*
  AND HALF-DAY IS NOT ONE OF THEM.

  Asserted on the MAPPING TABLE, not on this sample's types. parse()
  only reports columns the file actually has, so a half-day entry added
  to COLUMNS would be invisible here - a sweep that added one left this
  check passing while half-days were being undone in the database.
  COLUMNS is the thing that decides, so COLUMNS is what gets checked.
*/
/*
  HALF-DAY IS NOT A COLUMN, BUT IT IS A TYPE.

  There is no half-day column in the file and there never will be - HR
  writes a half as a fraction of earned or casual leave. So the mapping
  table has no HD entry, and HD still reaches the comparison, derived
  from those fractions. Both halves are asserted, because they are
  easily confused and the difference is the whole mechanism.
*/
chk('  AND HALF-DAY IS NOT A COLUMN in the mapping table',
    !attendance.COLUMNS.some(c => c.key === 'HD'),
    attendance.COLUMNS.map(c => c.key).join(','));
chk('  BUT IT IS A TYPE, because a fraction produces one',
    sample.types.some(t => t.key === 'HD'),
    sample.types.map(t => t.key).join(','));
chk('  the figures come through',
    JSON.stringify(sample.people[0].totals) ===
    JSON.stringify({ EL: 0, CL: 9, SL: 2, LWP: 0, LA: 6, EE: 6, HD: 0 }),
    JSON.stringify(sample.people[0].totals));

const notAFile = attendance.parse('hello\nworld');
chk('SOMETHING THAT IS NOT THE EXPORT IS REFUSED WITH A SENTENCE',
    !notAFile.ok && /no EmployeeID/.test(notAFile.error || ''),
    notAFile.error);

/*
  ONE PERIOD PER FILE. Every row in HR's export carries the same two
  dates. If they ever do not, the file is two reports stapled together,
  and adopting it would overwrite one period with another's figures.
*/
const twoPeriods = attendance.parse([
  'EmployeeID\tStart Date\tEnd Date\tLate',
  '20000011\t1/1/2027\t1/31/2027\t2',
  '20000012\t2/1/2027\t2/28/2027\t3'
].join('\n'));
chk('A FILE COVERING TWO PERIODS KEEPS THE FIRST AND SAYS SO',
    twoPeriods.ok && twoPeriods.people.length === 1 &&
    twoPeriods.problems.length === 1 && /covers/.test(twoPeriods.problems[0]),
    JSON.stringify(twoPeriods.problems));

/*
  HALF A DAY OF EARNED OR CASUAL LEAVE IS A HALF-DAY LEAVE.

  The file writes it as a fraction - C/L 9.5. Stored as it stands, the
  screen showed "Casual Leave 0.5 / 10, taken 9.5" with the Half-day
  tile on zero: true to the file, wrong about what happened. Somebody
  took nine casual days and one half-day.

  Split at PARSE, not at write, and that is the part worth asserting.
  Splitting when the rows were written would leave the comparison
  holding the file's 9.5 against a recorded 9 - a difference every
  single time, and every upload of an unchanged file rewriting the same
  rows for ever.
*/
const HALF = [
  'EmployeeID\tName\tStart Date\tEnd Date\tE/L\tC/L\tS/L\tLWOP\tLate\tEarly',
  '20000021\tCasual Half\t46023\t46356\t4\t9.5\t6\t0\t10\t12',
  '20000022\tEarned Half\t46023\t46356\t8.5\t10\t14\t0\t10\t17',
  '20000023\tNo Halves\t46023\t46356\t3\t10\t1.5\t0\t5\t5'
].join('\r\n');

const half = attendance.parse(HALF);
chk('A HALF IN CASUAL LEAVE BECOMES NINE DAYS AND ONE HALF-DAY',
    half.people[0].totals.CL === 9 && half.people[0].totals.HD === 1,
    JSON.stringify(half.people[0].totals));
chk('  and a half in earned leave does the same',
    half.people[1].totals.EL === 8 && half.people[1].totals.HD === 1,
    JSON.stringify(half.people[1].totals));

/*
  NO FRACTION IS A STATEMENT TOO, and it has to be, or a corrected file
  could never take a half-day back: upload C/L 9.5, get one half-day;
  upload a fixed C/L 7 and the half-day would stay, because a person
  with no HD figure is one the comparison leaves alone. The answer came
  out 7.5 before this.
*/
chk('  AND NO FRACTION MEANS NO HALF-DAYS, not "say nothing"',
    half.people[2].totals.HD === 0 && half.people[2].totals.CL === 10,
    JSON.stringify(half.people[2].totals));

/*
  SICK LEAVE KEEPS ITS FRACTION, which is what was asked for. The
  half-day rule spends casual leave first and earned leave after, so a
  sick half put through it would come out of the wrong allowance.
*/
chk('  while a half in SICK leave stays a fraction',
    half.people[2].totals.SL === 1.5 && half.people[0].totals.SL === 6,
    JSON.stringify(half.people[2].totals.SL));

const roster = [{ employee_id: '20000011', name: 'One Person' }];
const cmp = attendance.compare(sample, { '20000011': { LA: 6, CL: 4 } }, roster);
chk('A MATCHING FIGURE IS NOT A DIFFERENCE',
    !cmp.changes.some(c => c.key === 'LA') &&
    cmp.agreed.some(c => c.key === 'LA'), 'late 6 vs 6');
chk('  and one that differs is',
    cmp.changes.some(c => c.key === 'CL' && c.recorded === 4 && c.file === 9),
    JSON.stringify(cmp.changes.filter(c => c.key === 'CL')));
chk('SOMEBODY IN THE FILE WHO IS NOT ON THE DIRECTORY IS NAMED, NOT IMPORTED',
    cmp.unknown.length === 1 && cmp.unknown[0].employeeId === '20000012',
    JSON.stringify(cmp.unknown));

/*
  AND THE REVERSE. The directory has 36 people; a file could arrive with
  34. Treating the two it does not mention as nil for the period would
  wipe their record, and the file never said that.
*/
const short = attendance.compare(sample, {},
  roster.concat([{ employee_id: '20000099', name: 'Not In It' }]));
chk('SOMEBODY ON THE DIRECTORY WHO IS NOT IN THE FILE IS LEFT UNTOUCHED',
    short.notInFile.length === 1 &&
    short.notInFile[0].employeeId === '20000099' &&
    !short.changes.some(c => c.employeeId === '20000099'),
    JSON.stringify(short.notInFile));

// =========================================================================
console.log('');
console.log('  The whole thing, over HTTP, against real rows');
// =========================================================================
(async()=>{
 /* leave_access alone is now only 'may look at the screen' - these
    suites record rows and read the ledger, so they need the level
    that may do it, or every call comes back 403 and the body they
    read is undefined. */
 const can=(await db.query("SELECT employee_id,role FROM account WHERE leave_access AND leave_manage LIMIT 1"))[0];
 const tok=auth.signToken(can.employee_id,can.role);
 const api=async(m,p,b,t)=>{const r=await fetch(B+p,{method:m,
   headers:Object.assign({Authorization:'Bearer '+(t===undefined?tok:t)},b?{'Content-Type':'application/json'}:{}),
   body:b?JSON.stringify(b):undefined}); let j=null;try{j=await r.json();}catch(e){}
   return {status:r.status,body:j};};

 /*
   HR'S COLUMNS, WRITTEN OUT HERE, AND NOT READ FROM A FILE ON DISK.

   The first version of this read the real export to borrow its header,
   from an absolute path that existed on one machine and nowhere else.
   On TVL-EAS-0004 it died with ENOENT before a single assertion in this
   half had run. A test that needs a file nobody committed is a test
   that only works where it was written.

   So the real thirty-nine columns are a literal, in HR's own order and
   spelling. Fidelity is kept - the parser still has to find its six
   among thirty-nine, in the positions they really occupy - and the
   suite now runs anywhere the repository does.
 */
 const HEAD = ['EmployeeID','Name','Joining','Designation','Company','Unit',
   'Department','Section','S/Section','Floor','WorkingSection',
   'Start Date','End Date','Present','Absent','ADP','Holiday','W/H','D/O',
   'E/L','C/L','S/L','*SL','SPL','LWOP','M/L','LWW','LO','PLO','S',
   'WorkHours','W/Hour','Over Time','OTHours','Late','Early','Grade',
   'Status','Disciplinary Count'];

 const people=(await api('GET','/api/leave/people')).body.people.slice(0,3);
 const col=n=>HEAD.indexOf(n);
 const mk=(id,name,vals)=>{
   const c=HEAD.map(()=> '0');
   c[col('Name')]=name; c[col('EmployeeID')]=id;
   c[col('Present')]=String(((people.filter(p=>p.employee_id===id)[0]||{})
     .workdays||{})[2027]||0);
   c[col('Joining')]='1/1/2020'; c[col('Designation')]='Officer';
   c[col('Company')]='TVL'; c[col('Unit')]='TVL';
   c[col('Department')]='Enterprise Applications Services';
   c[col('Section')]='Enterprise Applications Services';
   c[col('Grade')]='Bank(YO)'; c[col('Status')]='';
   c[col('W/Hour')]='2070:00:00'; c[col('Over Time')]='0:00:00';
   c[col('Start Date')]='1/1/2027'; c[col('End Date')]='11/30/2027';
   Object.keys(vals).forEach(k=>{c[col(k)]=String(vals[k]);});
   return c.join('\t');};
 const lines=[HEAD.join('\t')];

 const MARK='XCHK-TEST';
 const WBATCH=[];       // files whose workdays have to be taken out again
 /*
   ONLY WHAT THIS SUITE WROTE. THIS WAS DANGEROUS.

   The cleanup used to take every row whose remarks began "Attendance
   file" - which is every month-end import anybody has ever adopted.
   Run on the machine that actually keeps the record, it would have
   deleted a year of real figures that nothing here put there, and the
   only sign would have been the numbers going quiet.

   Every adoption this suite makes now signs its own name: the file
   label it sends carries the MARK, which the server copies into the
   remarks of each row it writes. So the sweep can ask for rows this
   run is responsible for, and a real import sitting beside them is
   never in question.
 */
 const MINE = x => String(x.remarks).indexOf(MARK) !== -1;

 /*
   AND THE NARROWER ONE: rows written by an IMPORT this suite made,
   rather than typed by it. The two were briefly the same predicate and
   three assertions broke at once - "nothing was written by looking" is
   about import rows, and the typed rows it sets up as a starting
   position carry the mark too.
 */
 const IMPORTED = x => MINE(x) && /Attendance file/.test(x.remarks);
 await api('POST','/api/leave/add',{employeeId:people[0].employee_id,dateFrom:'2027-03-04',leaveType:'LA',qty:5,status:'Approved',remarks:MARK});
 await api('POST','/api/leave/add',{employeeId:people[1].employee_id,dateFrom:'2027-03-05',leaveType:'CL',qty:2,status:'Approved',remarks:MARK});
 await api('POST','/api/leave/add',{employeeId:people[2].employee_id,dateFrom:'2027-03-06',leaveType:'EE',qty:3,status:'Approved',remarks:MARK});
 // a half-day that must NOT be touched
 await api('POST','/api/leave/add',{employeeId:people[0].employee_id,dateFrom:'2027-03-07',leaveType:'HD',qty:2,status:'Approved',remarks:MARK+' halfday'});

 /*
   THE FILE IS BUILT FROM WHAT IS ACTUALLY RECORDED, NOT FROM NOTHING.

   The first version of this wrote a file of zeros with three figures in
   it and expected everything else to agree - which only holds on an
   empty database. On a machine with a year of leave in it, every one of
   those zeros is a disagreement, and the import correctly undoes a
   year's rows to honour them. The test called that a failure; it was
   the feature.

   So the file states the CURRENT total for every person and every type,
   and then moves exactly three figures. Everything else agrees by
   construction, on any database, including his.
 */
 const PFROM='2027-01-01', PTO='2027-11-30';
 const base = {};
 (await api('GET','/api/leave/rows?year=2027')).body.rows.forEach(r => {
   if (r.status!=='Approved' || r.undone || r.leave_type==='HD') return;
   if (r.date_from < PFROM || r.date_from > PTO) return;
   base[r.employee_id] = base[r.employee_id] || {};
   base[r.employee_id][r.leave_type] = (base[r.employee_id][r.leave_type]||0) + r.qty;
 });
 const COL={EL:'E/L',CL:'C/L',SL:'S/L',LWP:'LWOP',LA:'Late',EE:'Early'};
 const asIs = id => {
   const v={}; Object.keys(COL).forEach(k=>{ v[COL[k]] = (base[id]||{})[k] || 0; });
   return v;
 };
 const have = (id,k) => ((base[id]||{})[k] || 0);

 const f0 = asIs(people[0].employee_id); f0['Late'] = have(people[0].employee_id,'LA') + 3;
 const f1 = asIs(people[1].employee_id);                         // every figure as-is
 const f2 = asIs(people[2].employee_id); f2['Early'] = 0;        // down to nothing

 const file=[lines[0],
   mk(people[0].employee_id,people[0].name,f0),
   mk(people[1].employee_id,people[1].name,f1),
   mk(people[2].employee_id,people[2].name,f2),
   mk('99999999','Somebody Else',asIs('nobody'))
 ].join('\r\n');

 const look=await api('POST','/api/leave/crosscheck',{text:file});
 chk('THE FILE IS READ', look.status===200&&look.body.ok, JSON.stringify(look.body).slice(0,120));
 const r=look.body;
 chk('  the period comes from the file', r.period.from==='2027-01-01'&&r.period.to==='2027-11-30', JSON.stringify(r.period));
 chk('  NOTHING WAS WRITTEN BY LOOKING',
     (await api('GET','/api/leave/rows?year=2027')).body.rows.filter(x=>IMPORTED(x)).length===0);

 const find=(id,k)=>r.changes.filter(c=>c.employeeId===id&&c.key===k)[0];
 chk('A DIFFERENCE IS FOUND where the file is higher',
     !!find(people[0].employee_id,'LA') &&
     find(people[0].employee_id,'LA').difference===3,
     JSON.stringify(find(people[0].employee_id,'LA')));
 chk('AND WHERE THE FILE SAYS NONE and we have three',
     !!find(people[2].employee_id,'EE') && find(people[2].employee_id,'EE').file===0,
     JSON.stringify(find(people[2].employee_id,'EE')));
 chk('A FILE THAT AGREES PRODUCES NO DIFFERENCES AT ALL',
     !r.changes.some(c=>c.employeeId===people[1].employee_id) &&
     r.agreed.filter(a=>a.employeeId===people[1].employee_id).length===8,
     r.changes.filter(c=>c.employeeId===people[1].employee_id).length+' changes for that person');
 chk('SOMEBODY NOT ON THE DIRECTORY IS NAMED, NOT IMPORTED',
     r.unknown.length===1 && r.unknown[0].employeeId==='99999999', JSON.stringify(r.unknown));
 chk('AND THE DIRECTORY PEOPLE NOT IN THE FILE ARE LEFT ALONE',
     r.notInFile.length > 0, r.notInFile.length + ' untouched');
 /*
   HALF-DAYS ARE IN THE COMPARISON NOW, AND THAT IS A CHANGE OF RULE.

   They used to be left alone on the grounds that the file says nothing
   about them. It does: a half of earned or casual leave is written as a
   fraction, and the absence of one says there were none.

   The consequence is worth being plain about - a half-day typed by
   hand inside the period IS undone when a file that shows no fraction
   is adopted, because the file is the attendance machine's own count
   and the file wins. It is undone, not deleted, so it stays in the
   ledger struck through and can be restored.
 */
 chk('HALF-DAYS ARE IN THE COMPARISON, DERIVED FROM THE FRACTIONS',
     r.changes.concat(r.agreed).some(c=>c.key==='HD'),
     'HD rows: ' + r.changes.concat(r.agreed).filter(c=>c.key==='HD').length);

 // apply
 const go=await api('POST','/api/leave/crosscheck/apply',{text:file,name:'EAS_Att_Summary.xls '+MARK});
 chk('ADOPTING ANSWERS', go.status===200&&go.body.ok, JSON.stringify(go.body).slice(0,150));

 const rows=(await api('GET','/api/leave/rows?year=2027')).body.rows;
 const mine=id=>rows.filter(x=>x.employee_id===id);
 const counts=(id,k)=>mine(id).filter(x=>x.leave_type===k&&x.status==='Approved'&&!x.undone)
   .reduce((s,x)=>s+x.qty,0);

 chk('  THE FIGURE IS NOW THE FILE’S', counts(people[0].employee_id,'LA')===8,
     'late = '+counts(people[0].employee_id,'LA'));
 chk('  the typed row is UNDONE, not deleted',
     mine(people[0].employee_id).some(x=>x.remarks===MARK&&x.undone&&x.undone.by===can.employee_id),
     JSON.stringify(mine(people[0].employee_id).filter(x=>x.remarks===MARK).map(x=>x.undone)));
 chk('  A FILE FIGURE OF ZERO WRITES NO ROW, it just undoes',
     counts(people[2].employee_id,'EE')===0 &&
     !mine(people[2].employee_id).some(x=>IMPORTED(x)&&x.leave_type==='EE'),
     'early = '+counts(people[2].employee_id,'EE'));
 chk('  EVERY FIGURE THAT MATCHED WAS LEFT COMPLETELY ALONE',
     counts(people[1].employee_id,'CL')===have(people[1].employee_id,'CL') &&
     mine(people[1].employee_id).every(x=>x.remarks!==MARK||!x.undone),
     'casual = '+counts(people[1].employee_id,'CL')+' vs '+
     have(people[1].employee_id,'CL'));
 chk('  AND A TYPED HALF-DAY IS TAKEN BACK, because the file shows no fraction',
     counts(people[0].employee_id,'HD')===0 &&
     mine(people[0].employee_id).some(x=>/halfday/.test(x.remarks)&&x.undone),
     'half-days = '+counts(people[0].employee_id,'HD') + ', undone rows ' +
     mine(people[0].employee_id).filter(x=>x.undone).length);
 chk('  the whole import is ONE batch, so it can be undone in one press',
     rows.filter(x=>IMPORTED(x)).every(x=>x.batch===go.body.batch) &&
     go.body.batch, 'batch '+go.body.batch);
 chk('  and the official row says where it came from',
     rows.some(x=>/Attendance file 2027-01-01 to 2027-11-30/.test(x.remarks)),
     (rows.filter(x=>/Attendance/.test(x.remarks))[0]||{}).remarks);

 // running it twice must find nothing
 const again=await api('POST','/api/leave/crosscheck',{text:file});
 chk('RUNNING IT AGAIN FINDS NOTHING TO DO', again.body.changes.length===0,
     again.body.changes.length+' differences');

 // =====================================================================
 console.log('');
 console.log('  The same file twice, a corrected one, and the file kept');
 // =====================================================================
 /*
   UPLOADING THE SAME DATA AGAIN MUST DO NOTHING, and uploading
   corrected data must replace what was there - not add to it. Both are
   the difference between a crosscheck and a mess.
 */
 const rwho = people[1];
 const RH = 'EmployeeID\tName\tStart Date\tEnd Date\tE/L\tC/L\tS/L\tLWOP\tLate\tEarly';
 /*
   A YEAR NO REAL FILE WILL EVER COVER.

   These assert absolute figures - nine and a half casual days, one
   half-day - which only hold if nothing else has written for that
   person in that period. On the machine that keeps the record, 2026
   already holds a real month-end import, and a test that happens to
   want the same numbers for the same person silently finds nothing to
   adopt and then asserts against somebody else's data.

   2029 belongs to nobody. 47119 is 2029-01-01 and 47452 is 2029-11-30.
 */
 const rfile = cl => [RH, [rwho.employee_id, rwho.name, 47119, 47452,
   0, cl, 0, 0, 0, 0].join('\t')].join('\r\n');
 const rpos = async () => {
   const q = (await api('GET','/api/leave/person/'+rwho.employee_id+'?year=2029')).body.position;
   return { CL: q.lines.filter(l=>l.key==='CL')[0].spent,
            HD: q.counted.filter(c=>c.key==='HD')[0].total };
 };

 const bytes = Buffer.from('PK\u0003\u0004 a pretend workbook');
 const first = await api('POST','/api/leave/crosscheck/apply',
   { text: rfile(9.5), name: 'Att-Nov.xlsx ' + MARK,
     file: { name: 'Att-Nov.xlsx', mime: 'application/vnd.ms-excel',
             data: bytes.toString('base64') } });
 chk('ADOPTING 9.5 CASUAL GIVES NINE DAYS AND A HALF-DAY',
     first.body.ok && JSON.stringify(await rpos()) === JSON.stringify({CL:9.5,HD:1}),
     JSON.stringify(await rpos()));

 const twice = await api('POST','/api/leave/crosscheck',{ text: rfile(9.5) });
 chk('THE SAME FILE AGAIN FINDS NOTHING TO DO',
     twice.body.changes.length === 0,
     twice.body.changes.map(c=>c.key+' '+c.recorded+'->'+c.file).join(', '));

 await api('POST','/api/leave/crosscheck/apply',{ text: rfile(7), name: 'Att-Nov-fixed.xlsx ' + MARK });
 chk('A CORRECTED FILE REPLACES THE FIGURE, AND TAKES THE HALF-DAY BACK',
     JSON.stringify(await rpos()) === JSON.stringify({CL:7,HD:0}),
     JSON.stringify(await rpos()));
 const settled = await api('POST','/api/leave/crosscheck',{ text: rfile(7) });
 chk('  and it settles there',
     settled.body.changes.length === 0,
     settled.body.changes.length + ' differences');

 /*
   AND THE FILE ITSELF COMES BACK. The rows name it in their remarks,
   which is enough to know where a figure came from and no use at all
   when somebody asks to see it - six months on, the only copy may be
   in a mailbox.
 */
 const kept = (await api('GET','/api/leave/rows?year=2029')).body.rows
   .filter(r => r.batch === first.body.batch && r.file)[0];
 chk('THE UPLOADED FILE IS KEPT AGAINST THE ROWS IT WROTE',
     !!kept && kept.file.name === 'Att-Nov.xlsx',
     kept ? JSON.stringify(kept.file) : '(no attachment)');
 if (kept) {
   const back = await fetch(B + '/api/leave/file/' + kept.file.id,
     { headers: { Authorization: 'Bearer ' + tok } });
   const got = Buffer.from(await back.arrayBuffer());
   chk('  AND DOWNLOADS BYTE FOR BYTE AS IT WAS UPLOADED',
       back.status === 200 && got.equals(bytes),
       back.status + ', ' + got.length + ' of ' + bytes.length + ' bytes');
 }

 // =====================================================================
 console.log('');
 console.log('  December arrives on its own, and adds to the year');
 // =====================================================================
 /*
   HR SENDS DECEMBER AS ITS OWN FILE, not as a fresh Jan-Dec one.

   That makes the period the whole of the safety here. A Jan-Nov file
   writes its official rows dated 2026-11-30, the period end; a
   December file covers 2026-12-01 to 2026-12-31, which does not
   include that date - so the earlier rows are outside it, are not
   undone, and the year total becomes the sum of the two.

   If the undo ever widened beyond the file's own period - to the whole
   year, say - December would silently wipe eleven months the moment it
   was adopted, and the figure left on screen would look perfectly
   reasonable. Hence both halves: December's own figures land, and
   January to November is still there underneath.
 */
 const DHEAD = 'EmployeeID\tName\tStart Date\tEnd Date\tE/L\tC/L\tS/L\tLWOP\tLate\tEarly';
 const drow = (f, to, v) => [dwho.employee_id, dwho.name, f, to,
   v.EL || 0, v.CL || 0, v.SL || 0, 0, v.LA || 0, v.EE || 0].join('\t');
 const dwho = people[0];

 /*
   2029 AGAIN, AND FOR THE SAME REASON. A real Jan-to-Nov import for
   this person in 2026 makes the one below find nothing to adopt, and
   the batch it then asserts about does not exist.

   47119 is 2029-01-01, 47452 is 2029-11-30, 47453 and 47483 December.
 */
 const janNov = [DHEAD, drow(47119, 47452, { CL: 9, SL: 2, LA: 6, EE: 6 })].join('\r\n');
 const janNovGo = await api('POST','/api/leave/crosscheck/apply',
   {text:janNov,name:'Jan-Nov.xlsx '+MARK});

 const decOnly = [DHEAD, drow(47453, 47483, { CL: 1, LA: 3 })].join('\r\n');
 const decLook = await api('POST','/api/leave/crosscheck',{text:decOnly});
 chk('A DECEMBER FILE IS READ AS DECEMBER, NOT AS THE YEAR',
     decLook.body.ok && decLook.body.period.from==='2029-12-01' &&
     decLook.body.period.to==='2029-12-31',
     JSON.stringify(decLook.body.period||decLook.body.error));
 chk('  and only December\u2019s own figures differ',
     decLook.body.changes.length===2 &&
     decLook.body.changes.every(c=>c.recorded===0),
     decLook.body.changes.map(c=>c.key+' '+c.recorded+'->'+c.file).join(', '));

 const decGo = await api('POST','/api/leave/crosscheck/apply',{text:decOnly,name:'Dec.xlsx '+MARK});
 chk('ADOPTING DECEMBER UNDOES NOTHING FROM JANUARY TO NOVEMBER',
     decGo.body.ok && decGo.body.undone===0 && decGo.body.written===2,
     JSON.stringify(decGo.body.message||decGo.body.error));

 const dpos=(await api('GET','/api/leave/person/'+dwho.employee_id+'?year=2029')).body.position;
 const dline=k=>dpos.lines.filter(l=>l.key===k)[0];
 const dct=k=>dpos.counted.filter(c=>c.key===k)[0];
 chk('  SO THE YEAR IS THE TWO FILES ADDED TOGETHER',
     dline('CL').spent===10 && dline('SL').spent===2 &&
     dct('LA').total===9 && dct('EE').total===6,
     'CL '+dline('CL').spent+' SL '+dline('SL').spent+
     ' Late '+dct('LA').total+' Early '+dct('EE').total);

 /*
   THE ROWS THIS SECTION WROTE, AND NOTHING ELSE.

   Narrowed twice, and both times for the same reason: the assertion
   kept catching rows it was never about.

   First it counted every undone row in 2026 and wanted zero - but on a
   database that has had a real file adopted and corrected, 2026 is full
   of other people's superseded rows, which is what undo is for.

   Then it counted every attendance row belonging to THIS person, and
   failed on his machine with "5 undone of 11". Also right: the section
   above this one adopts and corrects files for the same person, so by
   the time December runs he already has undone rows that have nothing
   to do with it.

   The question is one thing only: did adopting December strike out the
   rows the January-to-November file just wrote. So it asks about that
   batch, by its number.
 */
 const dBatch=(await api('GET','/api/leave/rows?year=2029')).body.rows
   .filter(r=>r.batch===janNovGo.body.batch);
 chk('  with the January-to-November batch not struck through',
     dBatch.length>0 && dBatch.filter(r=>r.undone).length===0,
     dBatch.filter(r=>r.undone).length+' undone of '+dBatch.length+
     ' in batch '+janNovGo.body.batch);

 // =====================================================================
 console.log('');
 console.log('  Workdays of one year are the earned leave of the next');
 // =====================================================================
 const wfile = (f, to, days, cl) => ['EmployeeID\tName\tStart Date\tEnd Date\tPresent\tC/L',
   [dwho.employee_id, dwho.name, f, to, days, cl].join('\t')].join('\n');
 const wel = async y => (await api('GET','/api/leave/person/'+dwho.employee_id+
   '?year='+y)).body.position.lines.filter(l=>l.key==='EL')[0];
 const wput = async (...a) => {
   const g = (await api('POST','/api/leave/crosscheck/apply',
     {text:wfile(...a),name:'Work.xls '+MARK})).body;
   if (g.batch) WBATCH.push(g.batch);
   return g; };
 await wput('1/1/2031','11/30/2031',260,3);
 const w1 = await wel(2032);
 chk('260 WORKDAYS TO NOVEMBER ARE 14.5 DAYS NEXT YEAR',
     w1.allowed===14.5 && w1.earned.days===260 && w1.earned.year===2031 &&
     (await wel(2031)).allowed===0, JSON.stringify(w1));
 const w2 = await wput('12/1/2031','12/31/2031',23,0);
 chk('DECEMBER ON ITS OWN IS ADDED TO THEM, though its leave is nil',
     w2.ok && w2.workdays===1 && w2.written===0 &&
     (await wel(2032)).allowed===16 && /2032/.test(w2.message),
     JSON.stringify([w2, await wel(2032)]));
 chk('THE SAME FILE AGAIN CHANGES NOTHING',
     (await api('POST','/api/leave/crosscheck',
       {text:wfile('1/1/2031','11/30/2031',260,3)})).body.changes.length===0);
 const w3 = await wput('1/1/2031','12/31/2031',250,4);
 chk('A FILE FOR THE WHOLE YEAR REPLACES BOTH, and is not added to them',
     (await wel(2032)).earned.days===250 && (await wel(2032)).allowed===14,
     JSON.stringify(await wel(2032)));
 const w4 = await api('POST','/api/leave/crosscheck/apply',
   {text:wfile('11/1/2031','11/30/2031',20,1),name:'x '+MARK});
 chk('ONE MONTH OUT OF THE MIDDLE OF IT IS REFUSED, in a sentence',
     w4.status===400 && /already recorded as one total/.test(w4.body.error) &&
     (await wel(2032)).earned.days===250, JSON.stringify(w4.body));
 await api('POST','/api/leave/undo',{batch:w3.batch});
 chk('UNDOING THAT FILE BRINGS THE TWO BEFORE IT BACK',
     (await wel(2032)).earned.days===283, JSON.stringify(await wel(2032)));
 await api('POST','/api/leave/undo',{batch:w3.batch,restore:true});
 chk('  and restoring it puts it in front again',
     (await wel(2032)).earned.days===250);
 chk('A FILE THAT RUNS OVER NEW YEAR IS REFUSED',
     (await api('POST','/api/leave/crosscheck',
       {text:wfile('12/1/2031','1/31/2032',20,1)})).status===400);

 /*
   AND THE PORTAL CARD CAN REACH THE YEAR. /api/leave/me takes no
   employee id and shows a person only their own record, so the picker
   is built from the years that person really has rows in - otherwise
   a whole year of late arrivals sits there with no way to open it.
 */
 const meTok = auth.signToken(dwho.employee_id, 'USER');
 const me = await api('GET','/api/leave/me?year=2029', undefined, meTok);
 chk('THE LEAVE STATUS CARD IS OFFERED THE YEARS IT CAN SHOW',
     me.status===200 && Array.isArray(me.body.years) &&
     me.body.years.indexOf(2029)!==-1,
     JSON.stringify(me.body.years));

 /*
   CLEANUP SWEEPS EVERY YEAR THIS COULD HAVE TOUCHED, NOT JUST 2027.

   It used to ask only for 2027, the year the suite writes in - which is
   exactly the assumption the check above exists to disprove. A
   crosscheck that lost its period guard writes rows dated the END OF
   WHATEVER PERIOD THE FILE GAVE, which for the file that prompted all
   of this is November 2026.

   Those rows then sat in the database, counted towards nothing, and
   quietly made the next run of this suite AGREE with the very file it
   was supposed to disagree with - so the check reported itself as
   passing. A test that can leave a row behind in a year it never looks
   at is a test that poisons the next run, including its own.
 */
 // =====================================================================
 console.log('');
 console.log('  A file on many people is not one person\u2019s to download');
 // =====================================================================
 /*
   THE LEAK THIS CLOSES.

   The rule was "you may open a file hanging off one of your own rows".
   A month-end import breaks it. HR's export covers the WHOLE COMPANY
   and is attached to a row for every one of the thirty-six people in
   it, so by that rule each of them could fetch it - and with it
   everybody else's leave, sickness and lateness.

   It showed up as a paper-clip on the Leave status card, which exists
   precisely so a person sees their own record and nobody else's.

   So: a file hanging off MORE THAN ONE person's rows is not personal
   data. The owner-of-the-row door is shut on it and only leave_access
   opens it. A file on exactly one person's rows is still theirs.
 */
 const lkWho = people.slice(0, 3);
 const lkText = [DHEAD].concat(lkWho.map((w, i) =>
   [w.employee_id, w.name, 47119, 47452, i, 3, 1, 0, 2, 2].join('\t'))).join('\r\n');
 const lkGo = await api('POST', '/api/leave/crosscheck/apply',
   { text: lkText, name: 'EVERYBODY.xlsx ' + MARK,
     file: { name: 'EVERYBODY.xlsx', mime: 'application/vnd.ms-excel',
             data: Buffer.from('the whole company').toString('base64') } });

 const lkAdd = await api('POST', '/api/leave/add', {
   employeeId: lkWho[0].employee_id, dateFrom: '2029-08-12', leaveType: 'SL',
   qty: 2, status: 'Approved', remarks: MARK + ' own certificate',
   attachment: { name: 'my-certificate.pdf', mime: 'application/pdf',
                 data: Buffer.from('%PDF mine').toString('base64') } });

 const lkRows = (await api('GET', '/api/leave/rows?year=2029')).body.rows;
 const shared = lkRows.filter(r => r.batch === (lkGo.body && lkGo.body.batch) && r.file)[0];
 const personal = lkRows.filter(r => lkAdd.body && (lkAdd.body.ids || []).indexOf(r.id) !== -1 && r.file)[0];
 const asThem = auth.signToken(lkWho[0].employee_id, 'USER');
 const open = async (row, t) => row
   ? (await api('GET', '/api/leave/file/' + row.file.id, null, t)).status : 0;

 chk('A COMPANY-WIDE FILE IS NOT REACHABLE BY SOMEBODY IN IT',
     !!shared && (await open(shared, asThem)) === 404,
     shared ? String(await open(shared, asThem)) : '(no shared file written)');
 chk('  but the two who keep the record can still open it',
     !!shared && (await open(shared, tok)) === 200,
     shared ? String(await open(shared, tok)) : '-');
 chk('  AND A FILE ON ONE PERSON\u2019S ROW IS STILL THEIRS',
     !!personal && (await open(personal, asThem)) === 200,
     personal ? String(await open(personal, asThem)) : '(no personal file written)');

 /*
   BOTH DIRECTIONS, AND THIS IS THE ONE THAT WAS MISSING.

   The three above all ask whether somebody who SHOULD see a file can.
   Cut the rule down to "is this file on exactly one person's rows" and
   every one of them still passed - while a medical certificate on one
   person's row became readable by anybody who asked for it by number.
   Found by removing that half of the rule and watching the suite stay
   green, which is the only way a one-sided check ever gets found.
 */
 /*
   THE STRANGER IS CHOSEN BY PROVING THEY ARE ONE.

   The first draft took the next person in the list, who turned out to
   be one of the two with leave access - so the 200 it got back was
   correct and the assertion was wrong about its own fixture. Picking
   by position cannot tell the difference. This asks the server: a
   stranger is somebody /api/leave/people turns away.
 */
 let asOther = null, otherId = '';
 for (const w of people) {
   if (w.employee_id === lkWho[0].employee_id) continue;
   const t = auth.signToken(w.employee_id, 'USER');
   if ((await api('GET', '/api/leave/people', null, t)).status === 403) {
     asOther = t; otherId = w.employee_id; break;
   }
 }
 chk('  AND A STRANGER CANNOT OPEN THAT ONE PERSON\u2019S CERTIFICATE',
     !!personal && !!asOther && (await open(personal, asOther)) === 404,
     !asOther ? '(nobody in the list is a stranger)'
              : personal ? otherId + ' got ' + (await open(personal, asOther))
                         : '(no personal file written)');

 // =====================================================================
 console.log('');
 console.log('  Two levels of access, and where the line is');
 // =====================================================================
 /*
   SEEING WHERE THE TEAM STANDS IS NOT THE SAME PERMISSION AS CHANGING IT.

   There was one tick, and it carried everything: anybody who could
   open the Annual Leave screen could also upload HR's attendance file
   - which rewrites a year in one press - record rows by hand, and read
   every row of leave, sickness and lateness for all thirty-six people
   with the medical certificates hanging off it.

   Most of the people who need this screen were only ever meant to look
   at it. So: leave_access is "may open the screen", leave_manage is
   the three actions, and this drives the line between them from the
   API rather than from the page. The screen removes three cards for
   somebody without it, but REMOVING A CARD IS NOT A PERMISSION - it is
   a decision about layout, and the only thing that actually holds is
   the answer the server gives when the request arrives anyway.
 */
 /*
   SOMEBODY WITH AN ACCOUNT, and that is not the same list as the
   roster. The first draft of this took the first person off
   /api/leave/people, which is the team directory - most of whom have
   no login at all, so the UPDATE below matched no rows, the token was
   for an account that did not exist, and boot answered 403.

   Which made "the ledger is not in what they are sent" pass on a
   reply that was a refusal: nought rows, for the wrong reason. The
   checks that follow are all of that shape, so the fixture has to be
   right or none of them mean anything.
 */
 const lvView = (await db.query(
   "SELECT a.employee_id FROM account a " +
   "  JOIN team t ON t.employee_id = a.employee_id " +
   " WHERE a.employee_id <> $1 AND a.role <> 'MASTER' " +
   /* ordered, so the same person is chosen on every run - LIMIT 1 with
      no ORDER BY picked a different one each time and made the check
      below pass or fail depending on whose rows it landed on */
   " ORDER BY a.employee_id LIMIT 1",
   [can.employee_id]))[0];
 if (!lvView) {
   console.log('    - skipped: no second account to try this with');
 } else {
   const lvWas = (await db.query(
     'SELECT leave_access, leave_manage FROM account WHERE employee_id = $1',
     [lvView.employee_id]))[0];
   await db.query(
     'UPDATE account SET leave_access = true, leave_manage = false ' +
     ' WHERE employee_id = $1', [lvView.employee_id]);
   const seeTok = auth.signToken(lvView.employee_id, 'USER');

   const may = async function (m, path, body) {
     return (await api(m, path, body || null, seeTok)).status;
   };

   /* what looking at the screen needs */
   const opens = await may('GET', '/api/leave/boot');
   chk('SOMEBODY GIVEN THE SCREEN CAN OPEN IT',
       opens === 200, String(opens));
   chk('  and read the summary and the roster',
       (await may('GET', '/api/leave/summary')) === 200 &&
       (await may('GET', '/api/leave/people')) === 200);

   /*
     AND THE LEDGER IS NOT IN WHAT THEY ARE SENT.

     Not merely hidden: fetched only for somebody who may read it, so
     it is not in the payload at all. A screen that ships every row and
     declines to draw them is one devtools tab from handing the lot
     over.
   */
   /*
     ASKED FOR A YEAR THAT HOLDS SOMETHING, AND NOT THE DEFAULT.

     boot opens on the year we are in. This suite writes into 2029, so
     the default year came back empty for BOTH accounts and the check
     compared nought rows against nought rows - which it refused, and
     was right to: that comparison would pass just as well with the
     guard deleted.

     A row is planted here rather than relying on an earlier section
     still having one, because the point of the check is the gap
     between the two replies and there has to be something in the gap.
   */
   await api('POST', '/api/leave/add', {
     employeeId: can.employee_id, dateFrom: '2029-02-14', leaveType: 'CL',
     qty: 1, status: 'Approved', remarks: MARK + ' level' });

   const bootSee = await api('GET', '/api/leave/boot?year=2029', null, seeTok);
   const bootAll = await api('GET', '/api/leave/boot?year=2029');
   chk('AND THE LEDGER IS NOT IN WHAT THEY ARE SENT, not merely hidden',
       (bootSee.body.rows || []).length === 0 &&
       (bootAll.body.rows || []).length > 0,
       'view got ' + (bootSee.body.rows || []).length + ' row(s), the ' +
       'operator got ' + (bootAll.body.rows || []).length);
   chk('  and the page is told which level it holds',
       bootSee.body.canManageLeave === false &&
       bootAll.body.canManageLeave === true,
       JSON.stringify([bootSee.body.canManageLeave,
                       bootAll.body.canManageLeave]));
   chk('  but they still get everybody\u2019s figures, which is the point',
       (bootSee.body.summary.people || []).length ===
       (bootAll.body.summary.people || []).length,
       (bootSee.body.summary.people || []).length + ' vs ' +
       (bootAll.body.summary.people || []).length);

   /*
     AND EVERY ROUTE THAT CHANGES OR EXPOSES THE RECORD REFUSES THEM.

     Driven as a list rather than one or two of them, because the way
     this breaks is a route added later that nobody remembers to guard
     - and the half of it that matters is the half nobody tested.
   */
   const shut = [
     ['GET',  '/api/leave/rows?year=2029', null],
     ['POST', '/api/leave/preview', { employeeId: lvView.employee_id,
        dateFrom: '2029-03-01', leaveType: 'EL', qty: 1, status: 'Approved' }],
     ['POST', '/api/leave/add', { employeeId: lvView.employee_id,
        dateFrom: '2029-03-01', leaveType: 'EL', qty: 1, status: 'Approved',
        remarks: MARK + ' REFUSED' }],
     ['POST', '/api/leave/crosscheck', { text: DHEAD }],
     ['POST', '/api/leave/crosscheck/apply', { text: DHEAD }],
     ['POST', '/api/leave/undo', { id: 1 }],
     ['POST', '/api/leave/delete', { id: 1 }]
   ];
   const open = [];
   for (const [m, path, body] of shut) {
     if ((await may(m, path, body)) !== 403) open.push(m + ' ' + path);
   }
   chk('UPLOADING, RECORDING AND THE LEDGER ALL REFUSE THEM',
       open.length === 0, 'still open: ' + JSON.stringify(open));

   /*
     AND NOTHING OF THEIRS WAS WRITTEN ON THE WAY THROUGH.

     Counted on the remark THESE attempts carry and nothing else. It
     used to count every row of this suite's for that person, and
     other sections write plenty - so whether it passed depended on
     which account the unordered query above happened to pick. It
     failed about one run in four, saying "11 row(s) got through" when
     none had.
   */
   const stray = (await api('GET', '/api/leave/rows?year=2029')).body.rows
     .filter(function (r) { return r.employee_id === lvView.employee_id &&
                                   /REFUSED/.test(String(r.remarks)); });
   chk('  and none of those attempts wrote anything',
       stray.length === 0, stray.length + ' row(s) got through');

   /*
     RAISED TO THE SECOND LEVEL, THE SAME ACCOUNT GETS THROUGH.

     Without this the checks above pass just as well on a route that
     refuses everybody, which is the shape a guard takes when it is
     wired to the wrong column.
   */
   await db.query(
     'UPDATE account SET leave_manage = true WHERE employee_id = $1',
     [lvView.employee_id]);
   const nowOpen = await may('GET', '/api/leave/rows?year=2029');
   chk('AND THE SAME ACCOUNT, RAISED, READS THE LEDGER',
       nowOpen === 200, String(nowOpen));

   /*
     AND THE TWO LEVELS CANNOT COME APART. "May upload the file, may
     not open the screen it is uploaded from" is the one state that
     makes no sense, so taking the screen away takes the three actions
     with it.
   */
   await api('POST', '/api/leave/access',
             { employeeId: lvView.employee_id, on: false, manage: true });
   const shutAgain = await may('GET', '/api/leave/rows?year=2029');
   const lvRow = (await db.query(
     'SELECT leave_access, leave_manage FROM account WHERE employee_id = $1',
     [lvView.employee_id]))[0];
   chk('TAKING THE SCREEN AWAY TAKES THE THREE ACTIONS WITH IT',
       shutAgain === 403 && lvRow.leave_access === false &&
       lvRow.leave_manage === false,
       shutAgain + ' ' + JSON.stringify(lvRow));

   /* put them back exactly as they were found */
   await db.query(
     'UPDATE account SET leave_access = $2, leave_manage = $3 ' +
     ' WHERE employee_id = $1',
     [lvView.employee_id, !!lvWas.leave_access, !!lvWas.leave_manage]);
 }

 const YEARS = [2026, 2027, 2029, 2031];

 for (const y of YEARS) {
   for (const x of (await api('GET','/api/leave/rows?year='+y)).body.rows.filter(MINE)) {
     if (x.batch) WBATCH.push(x.batch);
     await api('POST','/api/leave/delete',{id:x.id});
   }
 }
 let left = 0;
 for (const y of YEARS) {
   left += (await api('GET','/api/leave/rows?year='+y)).body.rows.filter(MINE).length;
 }
 await db.query('DELETE FROM leave_workday WHERE batch_id = ANY($1::bigint[])',[WBATCH]);
 chk('nothing this run made is left behind', left===0, left+' rows');
 console.log(''); console.log('  '+(total-bad)+' passed, '+bad+' failed');
 await db.pool.end(); process.exit(bad?1:0);
})();
