/**
 * photos.js - fetching a directory photograph once, and serving it after.
 * ===========================================================================
 *
 * db/23-team-photo.sql holds the reasoning for why these moved out of Drive.
 * The short version: the EAS Team page asks Google for thirty-seven images
 * at once and most of them come back as something that is not an image, so
 * the page turns into initials. This fetches each one ONCE and keeps it.
 *
 * ---------------------------------------------------------------------------
 * THE THUMBNAIL FIRST, AND THAT IS THE WHOLE TRICK
 * ---------------------------------------------------------------------------
 *
 * The originals are full-size PNGs - one is 1.5 MB - for a face drawn at 56
 * pixels. drive.google.com/thumbnail?id=...&sz=w600 is Drive resizing the
 * file for us, which is the one piece of work team-directory.js did not want
 * this server doing. Asking for it at import time rather than per request
 * means it happens thirty-seven times ever, not thirty-seven times a page
 * view, and no image library is needed.
 *
 * lh3.googleusercontent.com/d/<id>=w600 is tried second. It is the sharper
 * address and the less reliable one - it is the one that was failing - but
 * between them one usually answers.
 *
 * ---------------------------------------------------------------------------
 * WHAT COMES BACK IS CHECKED, BECAUSE THAT IS THE FAILURE
 * ---------------------------------------------------------------------------
 *
 * Google does not answer a refused image request with an error status. It
 * answers 200 and an HTML page - a sign-in prompt, a quota notice - which
 * is why the browser reported ORB blocks rather than 403s, and why a naive
 * importer would store thirty-seven HTML pages with image/png written on
 * them and call it done.
 *
 * So: the content type has to start with image/, the body has to be bigger
 * than a few hundred bytes, and its first bytes have to be a format a
 * browser will draw. A response that fails any of those is reported and not
 * stored.
 */

const https = require('https');
const http = require('http');
const { URL } = require('url');

const db = require('./db');

/* The cap in db/23-team-photo.sql. A w600 thumbnail is far under it. */
const MAX_BYTES = 2 * 1024 * 1024;
/* Anything smaller than this is an error page or a spacer, not a face. */
const MIN_BYTES = 256;
/* One slow request must not hang a thirty-seven person import. */
const TIMEOUT_MS = 20000;
/* Google answers a moved image with a redirect to its CDN. */
const MAX_REDIRECTS = 4;


/**
 * The two addresses to try, in order.
 *
 * Exported so the test can hand the importer somewhere it can actually
 * reach - this sandbox cannot talk to Google at all - and so the order is
 * a thing the suite can assert rather than a thing buried in a loop.
 */
function urlsFor(driveId) {
  const id = encodeURIComponent(String(driveId || ''));
  if (!id) return [];
  return [
    'https://drive.google.com/thumbnail?id=' + id + '&sz=w600',
    'https://lh3.googleusercontent.com/d/' + id + '=w600'
  ];
}


/**
 * Whether these bytes are a picture a browser will draw.
 *
 * BY THE BYTES AND NOT BY THE HEADER. The header is what Google gets wrong
 * on a refusal; the first bytes of a file cannot be got wrong. PNG, JPEG,
 * GIF and WebP cover everything a phone or a scanner produces here.
 */
function looksLikeImage(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) {
    return 'image/png';
  }
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf.slice(0, 6).toString('latin1') === 'GIF89a' ||
      buf.slice(0, 6).toString('latin1') === 'GIF87a') return 'image/gif';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' &&
      buf.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return '';
}


/**
 * One GET, following redirects, with a ceiling on what it will read.
 *
 * THE CEILING IS NOT POLITENESS. Without it a wrong id that happens to
 * point at a video would be pulled into memory in full before anything
 * noticed, thirty-seven times over.
 */
function fetchOnce(url, left) {
  return new Promise(function (resolve) {
    let target;
    try { target = new URL(url); } catch (e) {
      return resolve({ ok: false, why: 'that is not an address' });
    }
    const wire = target.protocol === 'http:' ? http : https;

    const req = wire.get(target, { timeout: TIMEOUT_MS }, function (res) {
      const code = res.statusCode || 0;

      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (left <= 0) return resolve({ ok: false, why: 'too many redirects' });
        return resolve(fetchOnce(new URL(res.headers.location, target).href,
                                 left - 1));
      }
      if (code !== 200) {
        res.resume();
        return resolve({ ok: false, why: 'answered ' + code });
      }

      const chunks = [];
      let size = 0;
      let stopped = false;
      res.on('data', function (c) {
        if (stopped) return;
        size += c.length;
        if (size > MAX_BYTES) {
          stopped = true;
          req.destroy();
          return resolve({ ok: false,
                           why: 'bigger than ' + Math.round(MAX_BYTES / 1024) +
                                ' KB' });
        }
        chunks.push(c);
      });
      res.on('end', function () {
        if (stopped) return;
        const body = Buffer.concat(chunks);
        if (body.length < MIN_BYTES) {
          return resolve({ ok: false, why: 'only ' + body.length + ' bytes' });
        }
        const mime = looksLikeImage(body);
        if (!mime) {
          /*
            THIS IS THE ONE THAT ACTUALLY HAPPENS. Google answers a refused
            image with 200 and an HTML page, so the status and the header
            both look fine and the bytes are a web page.
          */
          const head = body.slice(0, 200).toString('latin1').toLowerCase();
          return resolve({ ok: false,
                           why: /<html|<!doctype/.test(head)
                                  ? 'a web page, not an image - Google ' +
                                    'refused it'
                                  : 'not a picture any browser would draw' });
        }
        resolve({ ok: true, mime: mime, bytes: body });
      });
    });

    req.on('timeout', function () {
      req.destroy();
      resolve({ ok: false, why: 'took longer than ' +
                                Math.round(TIMEOUT_MS / 1000) + ' seconds' });
    });
    req.on('error', function (err) {
      resolve({ ok: false, why: err.message });
    });
  });
}


/** Each address in turn, stopping at the first that answers with a picture. */
async function fetchPhoto(driveId, urls) {
  const list = urls || urlsFor(driveId);
  const tried = [];
  for (const url of list) {
    const got = await fetchOnce(url, MAX_REDIRECTS);
    if (got.ok) return { ok: true, mime: got.mime, bytes: got.bytes, from: url };
    tried.push(new URL(url).host + ': ' + got.why);
  }
  return { ok: false, why: tried.join('; ') };
}


/** Stored, replacing whatever was there for that person. */
async function store(employeeId, driveId, mime, bytes) {
  await db.query(
    `INSERT INTO team_photo (employee_id, drive_id, mime, bytes, size)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (employee_id) DO UPDATE
       SET drive_id = EXCLUDED.drive_id,
           mime = EXCLUDED.mime,
           bytes = EXCLUDED.bytes,
           size = EXCLUDED.size,
           fetched_at = now()`,
    [String(employeeId), String(driveId), mime, bytes, bytes.length]);
}


/** One stored photograph, or null. */
async function photoOf(employeeId) {
  const rows = await db.query(
    'SELECT mime, bytes, size FROM team_photo WHERE employee_id = $1',
    [String(employeeId || '')]);
  return rows.length ? rows[0] : null;
}


/**
 * Who has a stored photograph, as a set of employee ids.
 *
 * ONE QUERY FOR THE WHOLE DIRECTORY rather than a join on the bytes.
 * DIRECTORY_SQL already returns thirty-seven rows; joining team_photo into
 * it would carry a megabyte of image data through a query that wants to
 * know one boolean per person.
 */
async function storedIds() {
  const rows = await db.query(
    'SELECT employee_id, drive_id FROM team_photo');
  const out = Object.create(null);
  rows.forEach(function (r) { out[r.employee_id] = String(r.drive_id || ''); });
  return out;
}


module.exports = {
  MAX_BYTES, MIN_BYTES, TIMEOUT_MS,
  urlsFor, looksLikeImage, fetchOnce, fetchPhoto, store, photoOf, storedIds
};
