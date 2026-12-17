/**
 * wiring.js - is every function a module calls on another module there?
 * =====================================================================
 *
 * This answers one question, and it has now been asked twice the hard
 * way:
 *
 *     content.addKnowledgeChunk is not a function
 *     roles.coversFor is not a function
 *
 * Both reached the screen as a sentence about something else. The first
 * came out as "could not attach that file", and four rounds went on the
 * database - the table, the columns, the privileges, a diagnostic
 * written to prove it was none of those - before the real message was
 * made to surface. The second came out as "could not read the
 * objectives", and then as
 *
 *     TypeError: Cannot read properties of undefined (reading 'list')
 *
 * in a test file, pointing at a line doing nothing wrong.
 *
 * Neither is a hard bug. Both are two files disagreeing: one saved, one
 * not. Nothing could see that, because nothing was looking - the check
 * that existed read server.js only, against a list of four module names
 * written out by hand, and the call that broke was in another file
 * entirely, on a module nobody had added to the list.
 *
 * So the list is gone. This walks the modules the server actually
 * loads, starting at server.js, and for every `thing.method(` where
 * `thing` came from a require of a local file, asks that module whether
 * it has one. A list has to be remembered; a walk cannot forget.
 *
 * It reads source and asks `typeof`. It changes nothing, and a fault in
 * it must never be the reason a server will not start - so every caller
 * wraps it, and it returns [] rather than throwing on anything it does
 * not understand.
 */

const fs = require('fs');
const path = require('path');


/**
 * The same source with comments taken out.
 *
 * The comments in this project quote the very sentences being guarded
 * against - "content.addKnowledgeChunk is not a function" is written
 * out a few lines up - so leaving them in would report a fault that
 * exists only in prose. That is not hypothetical: an earlier guard
 * elsewhere was satisfied by its own comment, and the real entry could
 * be deleted without anything noticing.
 */
function bare(src) {
  return String(src || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .filter(function (l) { return !/^\s*\/\//.test(l); })
    .join('\n');
}


/**
 * And with string literals emptied as well, for finding CALLS.
 *
 * Kept apart from bare() because a require path IS a string literal:
 * emptying them first turns require('./objectives-read') into
 * require(''), every binding is lost, and the walk then reports
 * nothing missing because it is looking at nothing at all. It did
 * exactly that on the first run here, and reported a clean sweep - a
 * check that cannot see is worse than no check, because it answers.
 */
function noStrings(src) {
  return String(src || '')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
}


/**
 * Local requires in this source, as the names the file calls them by.
 *
 * A path, not a package: it has to start with a dot or a slash, or a
 * drive letter on Windows. `require('express')` is somebody else's code
 * and none of this file's business.
 */
function bindings(src) {
  const out = {};
  const re = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*'((?:\.|\/|[A-Za-z]:\/)[^']*)'\s*\)/g;
  let m;
  while ((m = re.exec(src)) !== null) out[m[1]] = m[2];
  return out;
}


/**
 * Every call on a required module that the module does not have.
 *
 * Each entry: { from, callerPath, as, fn, file, resolved } - the file
 * making the call and where it is, the name it knows the module by, the
 * function, the module's path as written, and where that resolved to.
 *
 * Both paths, because either file could be the stale half: a function
 * called and not exported means two copies disagree, and which one was
 * never saved is answered by the timestamps, not by this.
 */
function missing(entry) {
  const walked = {};
  const out = [];
  const seen = {};

  const walk = function (file) {
    if (walked[file]) return;
    walked[file] = true;

    let src, calls;
    try {
      src = bare(fs.readFileSync(file, 'utf8'));
      calls = noStrings(src);
    } catch (e) { return; }

    const here = path.dirname(file);
    const binds = bindings(src);

    Object.keys(binds).forEach(function (as) {
      let resolved, mod;
      try {
        resolved = require.resolve(path.resolve(here, binds[as]));
      } catch (e) { return; }
      try {
        mod = require(resolved);
      } catch (e) {
        /*
          A module that will not load is a different fault with a louder
          message of its own - require would already have thrown where
          it is used. Nothing to add here.
        */
        return;
      }
      if (!mod || (typeof mod !== 'object' && typeof mod !== 'function')) {
        return;
      }

      /*
        NOT PRECEDED BY A DOT.

        \b alone sits happily between the '.' and the 'm' of
        `result.modules.push(`, so a PROPERTY that shares a module's
        name is read as the module - and kpi-read.js has exactly that,
        a `modules` array on its result beside `const modules =
        require('./modules')`. Two confident reports of functions that
        were never called on anything. A check that cries wolf is
        deleted by the third person who meets it, so the name has to
        start a term to count.
      */
      const callRe = new RegExp('(?<![.\\w$])' + as +
                                '\\.([A-Za-z_$][\\w$]*)\\s*\\(', 'g');
      let c;
      while ((c = callRe.exec(calls)) !== null) {
        const fn = c[1];
        if (typeof mod[fn] !== 'undefined') continue;
        const key = path.basename(file) + '|' + as + '.' + fn;
        if (seen[key]) continue;
        seen[key] = true;
        out.push({ from: path.basename(file), callerPath: file,
                   as: as, fn: fn,
                   file: binds[as], resolved: resolved });
      }

      walk(resolved);
    });
  };

  try { walk(entry); } catch (e) { return []; }
  return out;
}


/**
 * When was a file last written, and is something shadowing it?
 *
 * require('./content') tries ./content as an EXACT filename before it
 * tries ./content.js, so a file called `content` with no extension,
 * sitting beside content.js, is loaded instead of it - silently, and
 * for as long as it is there. Editing content.js then changes nothing,
 * grep finds the export in a file nobody is running, and every reading
 * of the code is correct about a file that is not being used. That is
 * exactly what happened once, and six rounds went on it.
 */
function about(resolved) {
  const out = { path: resolved, when: '', shadow: '' };
  try {
    out.when = fs.statSync(resolved).mtime
      .toISOString().replace('T', ' ').slice(0, 19);
  } catch (e) { /* the path is the useful half */ }
  if (!/\.(js|json|node)$/i.test(resolved)) out.shadow = resolved;
  return out;
}


module.exports = { missing, about, bare, noStrings, bindings };
