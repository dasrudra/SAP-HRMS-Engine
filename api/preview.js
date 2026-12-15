/**
 * preview.js - turn an Office file into a PDF, so a browser can draw it.
 * ===========================================================================
 *
 * WHAT THIS IS FOR.
 *
 * The Apps Script version framed drive.google.com/file/d/<id>/preview and
 * Drive rendered the .pptx on its own servers. Moving the bytes here was
 * the point of the whole migration, but it took the renderer away with
 * the dependency: no browser draws a presentation, a document or a
 * spreadsheet, and there is nothing to point an iframe at.
 *
 * LibreOffice converts all three to PDF, and Chrome draws PDFs - pages, a
 * page number, zoom, the same reading experience Drive gave - from a file
 * that never leaves this machine.
 *
 * WHY A SEPARATE FILE AND NOT FOUR LINES IN content.js.
 *
 * Everything here is about an external program: finding it, not letting it
 * hang, not letting two copies collide, and cleaning up after it whatever
 * happens. content.js is about rows. Mixing the two would put a process
 * tree and a temp directory in the middle of the database layer.
 *
 * SECURITY, SAID ONCE AND PLAINLY.
 *
 * This hands a file somebody uploaded to a document parser, which is a
 * large piece of C++. That is a real attack surface and it is worth
 * knowing about. It is accepted here because every uploader is a signed-in
 * colleague on an internal system, and it is narrowed as far as it goes:
 * only the three Office kinds are ever converted, never arbitrary bytes;
 * --norestore and a throwaway profile, so nothing is carried between runs;
 * and a hard timeout, so a file that makes it spin does not hold a
 * request open for ever. Macros do not run in a headless convert.
 */

const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

/*
  HOW LONG ONE FILE MAY TAKE.

  A six-slide deck converts in under a second. Sixty is not a guess at
  the slowest honest file - it is the point past which something has gone
  wrong and the request should say so rather than hold a browser open.
*/
const TIMEOUT_MS = Math.max(
  1000, Number(process.env.PREVIEW_TIMEOUT_MS) || 60 * 1000);

/* The kinds there is any point converting. learnKind's vocabulary. */
const CONVERTS = ['slide', 'doc', 'sheet'];

/*
  WHERE soffice LIVES.

  On the server it is a Windows install and is NOT on PATH - LibreOffice
  does not put it there. These are the places its own installer uses,
  64-bit first. SOFFICE_PATH in api\.env overrides them, for an install
  somewhere else.

  ON WINDOWS THERE ARE TWO OF IT, AND THE OBVIOUS ONE IS THE WRONG ONE.

  soffice.exe is the windowed launcher. Started with --convert-to it may
  hand the job to a LibreOffice that is already running and exit at once,
  reporting success having written nothing; and whatever it prints goes
  nowhere a parent process can read, so there is no reason to show for
  the empty folder it leaves behind.

  soffice.com, in the same directory, is the console build of the same
  program: it stays until the conversion is finished and its output
  comes back down the pipe. It is the one to run from a server, and it
  is tried first.

  Looked up every time rather than cached at require(): the answer changes
  the moment somebody installs LibreOffice, and a server that has to be
  restarted to notice is a server that gets reported as broken.
*/
function candidates(platform) {
  return platform === 'win32'
    ? ['C:\\Program Files\\LibreOffice\\program\\soffice.com',
       'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
       'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.com',
       'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe']
    : ['/usr/bin/soffice', '/usr/lib/libreoffice/program/soffice',
       '/opt/libreoffice/program/soffice'];
}

function sofficePath() {
  const told = String(process.env.SOFFICE_PATH || '').trim();
  if (told) return fs.existsSync(told) ? preferConsole(told) : '';

  const tries = candidates(process.platform);
  for (let i = 0; i < tries.length; i++) {
    if (fs.existsSync(tries[i])) return tries[i];
  }
  return '';
}

/*
  Somebody who sets SOFFICE_PATH will set it to the .exe, because that is
  the one with the icon. If the console build is sitting beside it, that
  is what was meant.
*/
function preferConsole(p) {
  if (process.platform !== 'win32') return p;
  if (!/soffice\.exe$/i.test(p)) return p;
  const com = p.replace(/soffice\.exe$/i, 'soffice.com');
  return fs.existsSync(com) ? com : p;
}


/*
  A PATH IS NOT A URL, AND ON WINDOWS THE DIFFERENCE IS THREE SLASHES.

  LibreOffice takes -env:UserInstallation as a URL. A local path written
  as a URL needs file:// and then an absolute path that itself starts
  with a slash - so file:///tmp/x on Linux, and file:///C:/Temp/x on
  Windows, with three.

  Gluing 'file://' onto a Windows path gives file://C:/Temp/x, which is
  a URL for the path /Temp/x on a HOST CALLED "C:". LibreOffice cannot
  make a profile there, so the throwaway profile quietly does not
  happen and the run falls back to the shared one - which is the lock
  the throwaway profile existed to avoid.

  On Linux the path already begins with a slash, so the same glue came
  out right by luck. That is exactly why this worked on the machine it
  was written on and not on the machine it runs on.
*/
function fileUrl(p) {
  const slashed = String(p).split(path.sep).join('/');
  return 'file://' + (slashed.charAt(0) === '/' ? '' : '/') + slashed;
}

/** Whether this machine can convert anything at all. */
function converterInstalled() {
  return sofficePath() !== '';
}

/** Whether this kind of file is worth handing to it. */
function convertible(kind) {
  return CONVERTS.indexOf(String(kind || '')) !== -1;
}


/*
  AND WHETHER THE BYTES ARE REALLY THAT KIND OF FILE.

  LibreOffice has a last-resort import filter that reads ANYTHING as
  plain text, and it does not tell you it used it. Four kilobytes of
  random bytes named .pptx came back as a 516 KB PDF of pages of
  mojibake, and an empty file came back as a blank page - both reported
  as successful conversions, both then stored and framed as though they
  were the document.

  So the container is checked first. Every modern Office and
  OpenDocument file is a zip and starts PK\x03\x04; the older binary
  ones are OLE2 compound files with a fixed eight-byte signature; RTF
  announces itself in its first five characters. Anything else is not a
  document whatever it is called, and is refused here - before a parser
  written in C++ is handed bytes somebody uploaded, which is the cheaper
  place to say no in both senses.

  The extension is not consulted. It is the only thing a renamed file
  gets right.
*/
const OLE2 = Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]);
const ZIP = Buffer.from([0x50, 0x4B, 0x03, 0x04]);
const RTF = Buffer.from('{\\rtf', 'latin1');

function looksLikeDocument(bytes) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (b.length < 8) return false;
  return b.slice(0, 4).equals(ZIP) ||
         b.slice(0, 8).equals(OLE2) ||
         b.slice(0, 5).equals(RTF);
}


/*
  AND A CEILING ON WHAT COMES BACK.

  Guarded as well as the input, not instead of it: a 20 MB spreadsheet
  of dense cells can legitimately render to something large, but a PDF
  past this is not a preview anybody is going to read, and it would sit
  in the database for ever being fetched by everybody who opens that
  share.
*/
const MAX_PDF = 25 * 1024 * 1024;

/**
 * Bytes in, PDF bytes out.
 *
 * Resolves - it does not throw. A conversion failing is an ordinary
 * outcome with a sentence attached, not an exception: the caller records
 * it against the file so the next viewer is not made to wait for the
 * same failure.
 *
 *   { ok: true,  pdf: <Buffer> }
 *   { ok: false, off: true,  why: '...' }   something about THIS MACHINE
 *   { ok: false, off: false, why: '...' }   something about THIS FILE
 *
 * WHICH OF THE TWO IS A DECISION, NOT A DESCRIPTION.
 *
 * off is written down and tried again later. A file-shaped failure is
 * written down as final and never tried again. So the line between them
 * is not "what went wrong" but "could installing something, or fixing
 * something, or simply running it again, change the answer".
 *
 * Getting that backwards in the cautious direction costs one retry.
 * Getting it backwards the other way is permanent: a file marked final
 * by a converter that was misconfigured at the time stays unviewable
 * for ever, including after the configuration is fixed, and nothing on
 * the screen suggests why. So only three things are final - it is not a
 * document inside, it renders to something too big to serve, or its
 * kind was never convertible. Everything else, timeouts included, is
 * about the machine.
 */
function toPdf(bytes, filename) {
  return new Promise(function (resolve) {
    const soffice = sofficePath();
    if (!soffice) {
      resolve({ ok: false, off: true,
                why: 'LibreOffice is not installed on this server' });
      return;
    }

    if (!looksLikeDocument(bytes)) {
      resolve({ ok: false, off: false,
                why: 'this is not a document inside, whatever it is called' });
      return;
    }

    /*
      A DIRECTORY OF ITS OWN, AND A PROFILE OF ITS OWN.

      Two conversions at once sharing one LibreOffice profile is the
      classic way this breaks: the second finds the first's lock and
      exits without converting anything, reporting success. A throwaway
      UserInstallation per run makes them independent. It costs a few
      milliseconds and removes a whole class of "it works until two
      people open a share at the same time".
    */
    let dir = '';
    try {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eas-preview-'));
    } catch (e) {
      resolve({ ok: false, off: true,
                why: 'could not make a working folder: ' + e.message });
      return;
    }

    const tidy = function () {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* going anyway */ }
    };

    /*
      THE NAME MATTERS - IT IS HOW THE CONVERTER KNOWS THE FORMAT.

      LibreOffice picks its import filter from the extension. Written
      out rather than passed through, because the uploaded name is not
      ours: a path separator or a quote in it would be a command line
      somebody else wrote. Only the extension is kept, and only if it
      looks like one.
    */
    const ext = (/\.([A-Za-z0-9]{1,8})$/.exec(String(filename || '')) ||
                 ['', 'bin'])[1].toLowerCase();
    const inFile = path.join(dir, 'in.' + ext);
    const outFile = path.join(dir, 'in.pdf');

    try {
      fs.writeFileSync(inFile, bytes);
    } catch (e) {
      tidy();
      resolve({ ok: false, off: true,
                why: 'could not write it out to convert: ' + e.message });
      return;
    }

    const args = [
      '--headless', '--norestore', '--invisible', '--nolockcheck',
      '-env:UserInstallation=' + fileUrl(path.join(dir, 'profile')),
      '--convert-to', 'pdf', '--outdir', dir, inFile
    ];

    /*
      Read here and not at require(), so a test can shorten it and so a
      slow machine can be given longer in api\.env without a code change.
    */
    const limit = Math.max(1000, Number(process.env.PREVIEW_TIMEOUT_MS) ||
                                 60 * 1000);

    const began = Date.now();
    const child = execFile(soffice, args,
      { timeout: limit, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
    function (err, stdout, stderr) {
      /*
        THE EXIT CODE IS NOT THE ANSWER. soffice reports success in
        cases where it wrote nothing at all, so what is checked is
        whether the PDF is there and has something in it. err is still
        worth reading, but only for what it can say about WHY.
      */
      const took = Date.now() - began;
      let pdf = null;
      try {
        if (fs.existsSync(outFile)) pdf = fs.readFileSync(outFile);
      } catch (e) { /* treated as nothing produced */ }

      tidy();

      if (pdf && pdf.length > MAX_PDF) {
        resolve({ ok: false, off: false,
                  why: 'it renders to ' + Math.round(pdf.length / (1024 * 1024)) +
                       ' MB, which is past the ' +
                       Math.round(MAX_PDF / (1024 * 1024)) + ' MB a preview may be' });
        return;
      }
      if (pdf && pdf.length > 0) { resolve({ ok: true, pdf: pdf, ms: took }); return; }

      if (err && (err.killed || err.signal)) killTree(child);

      const said = String(stderr || stdout || '').split('\n')
        .map(function (l) { return l.trim(); })
        .filter(Boolean)[0] || '';

      const v = verdict(err, said, took, limit);
      resolve({ ok: false, off: v.off, why: v.why, ms: took });
    });
  });
}


/*
  NOTHING CAME OUT - WHICH KIND OF NOTHING, AND WHOSE FAULT.

  Pulled out of the callback so it can be asked directly. It was inside
  it, and the mutation sweep showed that nothing checked the timeout
  branch at all: an attempt to force one by pointing the converter at a
  program that exits immediately lands HERE instead, in the
  produced-nothing branch, and since both answer "the machine" the
  check passed without once reaching the line it was written for.

  Every answer is off: true. None of these is evidence about the file -
  see toPdf's note on which way round to be wrong - and the sentence is
  the only thing that differs.

  A run that ends in well under a second having written no file is the
  signature of the windowed launcher handing the job to a LibreOffice
  that is already running. Saying so costs one line and saves the
  afternoon that "LibreOffice produced nothing from it" otherwise costs.
*/
function verdict(err, said, took, limit) {
  if (err && (err.killed || err.signal)) {
    const secs = Math.max(1, Math.round(limit / 1000));
    return { off: true,
             why: 'LibreOffice did not finish within ' + secs +
                  (secs === 1 ? ' second' : ' seconds') + ' and was stopped' };
  }
  return {
    off: true,
    why: 'LibreOffice produced nothing from it' +
         (took < 1500 && !said
           ? ' - it exited after ' + took + 'ms, which usually means ' +
             'another LibreOffice is already running and this one handed ' +
             'the job to it'
           : '') +
         (said ? ' (' + said + ')'
               : (err && err.message
                   ? ' (' + String(err.message).split('\n')[0] + ')' : ''))
  };
}


/*
  AND WHEN IT IS STOPPED, STOP ALL OF IT.

  soffice is a launcher with a soffice.bin behind it. Node's timeout
  ends the one it started and leaves the other running - and a
  leftover soffice.bin is itself the thing that makes the NEXT
  conversion exit immediately having done nothing. One stuck file
  would quietly take every file after it.
*/
function killTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'],
               { windowsHide: true }, function () { /* best effort */ });
    } else {
      process.kill(child.pid, 'SIGKILL');
    }
  } catch (e) { /* best effort - it may already be gone */ }
}

module.exports = {
  CONVERTS: CONVERTS,
  TIMEOUT_MS: TIMEOUT_MS,
  candidates: candidates,
  verdict: verdict,
  fileUrl: fileUrl,
  sofficePath: sofficePath,
  converterInstalled: converterInstalled,
  convertible: convertible,
  looksLikeDocument: looksLikeDocument,
  MAX_PDF: MAX_PDF,
  toPdf: toPdf
};
