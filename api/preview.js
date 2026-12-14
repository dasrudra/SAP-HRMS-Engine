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
const TIMEOUT_MS = 60 * 1000;

/* The kinds there is any point converting. learnKind's vocabulary. */
const CONVERTS = ['slide', 'doc', 'sheet'];

/*
  WHERE soffice LIVES.

  On the server it is a Windows install and is NOT on PATH - LibreOffice
  does not put it there. These are the two places its own installer uses,
  64-bit first. SOFFICE_PATH in api\.env overrides both, for an install
  somewhere else.

  Looked up every time rather than cached at require(): the answer changes
  the moment somebody installs LibreOffice, and a server that has to be
  restarted to notice is a server that gets reported as broken.
*/
function sofficePath() {
  const told = String(process.env.SOFFICE_PATH || '').trim();
  if (told) return fs.existsSync(told) ? told : '';

  const tries = process.platform === 'win32'
    ? ['C:\\Program Files\\LibreOffice\\program\\soffice.exe',
       'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe']
    : ['/usr/bin/soffice', '/usr/lib/libreoffice/program/soffice',
       '/opt/libreoffice/program/soffice'];

  for (let i = 0; i < tries.length; i++) {
    if (fs.existsSync(tries[i])) return tries[i];
  }
  return '';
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
 *   { ok: false, off: true,  why: '...' }   no converter on this machine
 *   { ok: false, off: false, why: '...' }   this file will not convert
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
      resolve({ ok: false, off: false,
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
      resolve({ ok: false, off: false,
                why: 'could not write it out to convert: ' + e.message });
      return;
    }

    execFile(soffice, [
      '--headless', '--norestore', '--invisible', '--nolockcheck',
      '-env:UserInstallation=file://' + path.join(dir, 'profile')
        .split(path.sep).join('/'),
      '--convert-to', 'pdf', '--outdir', dir, inFile
    ], { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
    function (err) {
      /*
        THE EXIT CODE IS NOT THE ANSWER. soffice reports success in
        cases where it wrote nothing at all, so what is checked is
        whether the PDF is there and has something in it. err is still
        worth reading, but only for what it can say about WHY.
      */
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
      if (pdf && pdf.length > 0) { resolve({ ok: true, pdf: pdf }); return; }

      const killed = err && (err.killed || err.signal);
      resolve({
        ok: false, off: false,
        why: killed
          ? 'it took longer than ' + Math.round(TIMEOUT_MS / 1000) +
            ' seconds to convert and was stopped'
          : 'LibreOffice produced nothing from it' +
            (err && err.message ? ' (' + String(err.message).split('\n')[0] + ')' : '')
      });
    });
  });
}

module.exports = {
  CONVERTS: CONVERTS,
  TIMEOUT_MS: TIMEOUT_MS,
  sofficePath: sofficePath,
  converterInstalled: converterInstalled,
  convertible: convertible,
  looksLikeDocument: looksLikeDocument,
  MAX_PDF: MAX_PDF,
  toPdf: toPdf
};
