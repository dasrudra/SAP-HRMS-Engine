/**
 * check-files.js - which of these files is not the current one?
 * =============================================================
 *
 *     node check-files.js
 *
 * Every fault that has cost a round this week was the same one: two
 * files on this machine disagreeing, because one was saved and another
 * was not.
 *
 *     content.addKnowledgeChunk is not a function     - four rounds
 *     roles.coversFor is not a function               - three
 *
 * The server now notices the kind that breaks a function call, and says
 * so at startup. It cannot notice the quieter kind: a file that is
 * internally consistent and simply does not have the change in it. That
 * one shows up as a feature that "did not work", days later, with
 * nothing pointing at the cause.
 *
 * So this asks the question directly. It reads files.json - a list of
 * every file and what it should contain, written out of the repository
 * at the same moment the files were sent - and compares it with what is
 * actually on this disk. It names what is missing and what is out of
 * date, and nothing else.
 *
 * It reads. It changes nothing, downloads nothing and talks to nobody.
 *
 * files.json is a snapshot, not a running record: it is only ever right
 * about the batch it came with. An older files.json will report files
 * as out of date that are in fact newer, so use the one that arrived
 * beside it.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');


/**
 * The same bytes however the file arrived.
 *
 * A file saved through a browser on Windows can come back with CRLF
 * where the original had LF. Nothing about the code changes, but every
 * byte after the first newline moves - so a plain hash would report the
 * whole set as out of date and this would be useless on the one machine
 * it is written for. A UTF-8 byte-order mark gets the same treatment.
 */
function normalised(text) {
  return String(text)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n');
}


function hash(text) {
  return crypto.createHash('sha256')
    .update(normalised(text), 'utf8').digest('hex').slice(0, 16);
}


function main() {
  const listAt = path.join(__dirname, 'files.json');
  let list;
  try {
    list = JSON.parse(fs.readFileSync(listAt, 'utf8'));
  } catch (e) {
    console.log('');
    console.log('  There is no files.json beside this script.');
    console.log('  It is sent with the files - save it into the same');
    console.log('  folder as this one:');
    console.log('      ' + listAt);
    console.log('');
    process.exit(1);
  }

  const root = path.resolve(__dirname, '..');
  const missing = [];
  const stale = [];
  let same = 0;

  Object.keys(list.files || {}).sort().forEach(function (rel) {
    const at = path.join(root, rel);
    let text;
    try {
      text = fs.readFileSync(at, 'utf8');
    } catch (e) {
      missing.push(rel);
      return;
    }
    if (hash(text) === list.files[rel]) { same += 1; return; }
    stale.push(rel);
  });

  console.log('');
  console.log('  ============================================================');
  console.log('   ARE THESE FILES THE CURRENT ONES');
  console.log('  ============================================================');
  console.log('');
  if (list.at) console.log('  The list was written ' + list.at);
  if (list.commit) console.log('  from ' + list.commit);
  console.log('');

  if (!missing.length && !stale.length) {
    console.log('  ok    all ' + same + ' are the current ones.');
    console.log('');
    return;
  }

  if (missing.length) {
    console.log('  NOT HERE AT ALL - ' + missing.length + ':');
    missing.forEach(function (f) { console.log('      ' + f); });
    console.log('');
  }
  if (stale.length) {
    console.log('  OLDER THAN THE ONES THAT WERE SENT - ' + stale.length + ':');
    stale.forEach(function (f) { console.log('      ' + f); });
    console.log('');
  }
  console.log('  ok    ' + same + ' other(s) are the current ones.');
  console.log('');
  console.log('  ------------------------------------------------------------');
  console.log('  Ask for these and save them. Copy the lines above as they');
  console.log('  are - the folder each one belongs in is part of the name.');
  console.log('  ------------------------------------------------------------');
  console.log('');
}

if (require.main === module) main();

module.exports = { hash, normalised };
