/**
 * make-files-list.js - write api/files.json, for check-files.js to read.
 * ======================================================================
 *
 *     node make-files-list.js        (run from api\, after committing)
 *
 * A snapshot of what every file should contain, taken at the moment a
 * batch of files is sent out. check-files.js on the other machine reads
 * it and says which ones did not arrive, or arrived and were never
 * saved - which is every fault that has cost a round this week.
 *
 * Only the files that get sent: .js, .html, .css and .cmd under api\.
 * Not .json, so this list is never in its own list.
 */
const fs = require('fs');
const cp = require('child_process');
const { hash } = require('./check-files');

const tracked = cp.execSync('git ls-files api', { encoding: 'utf8', cwd: '..' })
  .trim().split('\n')
  .filter(function (f) {
    return /\.(js|html|css|cmd)$/.test(f) && !/node_modules/.test(f);
  });

const files = {};
tracked.forEach(function (f) { files[f] = hash(fs.readFileSync('../' + f, 'utf8')); });

const out = {
  at: new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
  commit: cp.execSync('git log -1 --format="%h %s"', { encoding: 'utf8', cwd: '..' }).trim(),
  files: files
};
fs.writeFileSync('files.json', JSON.stringify(out, null, 1) + '\n');
console.log('files.json:', Object.keys(files).length, 'files');
