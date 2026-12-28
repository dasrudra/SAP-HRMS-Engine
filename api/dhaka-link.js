/**
 * ---------------------------------------------------------------------------
 *  dhaka-link.js - a link that finds this PC, whatever its number is today.
 * ---------------------------------------------------------------------------
 *
 *   node dhaka-link.js
 *
 * The other plant cannot find this PC by its name, and the number it can find
 * it by is lent by the router and changes. So there is one small page on
 * Netlify that sends the browser on to the number, and this keeps the number
 * on it right. Nothing else is on Netlify: no data goes there.
 *
 * In api\.env:
 *   NETLIFY_TOKEN   a personal access token of the Netlify account
 *   NETLIFY_SITE    the site's name, tvl-eas for https://tvl-eas.netlify.app
 *
 * The server runs watch(), which does nothing without the token. Run by hand,
 * this makes the site if it is not there and says what the link is.
 *
 * EVERY PUBLISH COSTS NETLIFY CREDITS, out of a monthly allowance the
 * account's other sites may live on. So the page is published only when its
 * number is wrong, and by itself no more than MOST times in thirty days.
 */
const crypto = require('crypto');
const dgram = require('dgram');

const API = 'https://api.netlify.com/api/v1';
const MARK = 'Opening TVL-EAS...';
const MOST = 8;
const EVERY = 60 * 1000;

const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;


/** The number of the card this PC uses for the network. Sends nothing. */
function address() {
  return new Promise(function (resolve) {
    const s = dgram.createSocket('udp4');
    const done = function (a) { try { s.close(); } catch (e) { /* shut */ } resolve(a); };
    s.on('error', function () { done(''); });
    s.connect(9, '10.0.0.1', function () {
      const a = s.address().address;
      done(PRIVATE.test(a) ? a : '');
    });
  });
}


function page(number, port) {
  return '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<meta name="robots" content="noindex">\n<title>TVL-EAS</title>\n' +
    '<script>location.replace(\'http://' + number + ':' + port +
    '/portal.html\');</script>\n' +
    '<style>body { margin: 0; min-height: 100vh; display: grid; ' +
    'place-items: center; background: #0a2150; color: #fff; ' +
    'font: 600 18px system-ui, sans-serif; }</style>\n</head>\n<body>' +
    MARK + '</body>\n</html>\n';
}


async function ask(o, method, path, body, type) {
  let res;
  try {
    res = await fetch((o.api || API) + path, {
      method: method,
      signal: AbortSignal.timeout(20000),
      headers: Object.assign({ Authorization: 'Bearer ' + o.token },
        body ? { 'Content-Type': type || 'application/json' } : {}),
      body: body ? (type ? body : JSON.stringify(body)) : undefined
    });
  } catch (e) {
    throw new Error('This PC could not reach Netlify (' +
      ((e.cause && e.cause.code) || e.name) + '). Its internet may be off or ' +
      'the company network may be blocking it.');
  }
  if (res.status === 401) {
    throw new Error('Netlify did not accept NETLIFY_TOKEN. Make a new one and ' +
                    'put it in api\\.env.');
  }
  const out = await res.json().catch(function () { return null; });
  return { status: res.status, ok: res.ok, body: out };
}


/** What is on the link now: { code, text }. */
async function live(o) {
  const res = await fetch((o.url || 'https://' + o.site + '.netlify.app') + '/', {
    signal: AbortSignal.timeout(20000), cache: 'no-store' });
  return { code: res.status, text: await res.text() };
}


/** The site, made if this account has none of that name and `make` is set. */
async function site(o, make) {
  const got = await ask(o, 'GET', '/sites/' + encodeURIComponent(o.site) +
                                  '.netlify.app');
  if (got.ok) return got.body;
  if (got.status !== 404) {
    throw new Error('Netlify answered ' + got.status + ' about ' + o.site + '.');
  }
  if (!make) throw new Error('There is no Netlify site called ' + o.site + '.');
  const made = await ask(o, 'POST', '/sites', { name: o.site });
  if (!made.ok) {
    throw new Error('The name ' + o.site + ' is taken by somebody else on ' +
      'Netlify. Put another one after NETLIFY_SITE= in api\\.env.');
  }
  return made.body;
}


/**
 * Puts the number on the link, if it is not on it already.
 *   { link, changed, number }
 */
async function publish(o, number, byHand) {
  const link = 'https://' + o.site + '.netlify.app';
  const html = page(number, o.port);
  const s = await site(o, byHand);

  /*
    NEVER OVER A SITE THAT IS SOMETHING ELSE. The token opens every site the
    account has, and one wrong name in api\.env would put this page where
    somebody's own site was.
  */
  if (s.published_deploy) {
    const now = await live(o);
    if (now.text.indexOf('http://' + number + ':' + o.port + '/portal') > 0) {
      return { link: link, changed: false, number: number };
    }
    if (now.code !== 200 || now.text.indexOf('TVL-EAS') === -1 ||
        now.text.indexOf('location.replace(') === -1) {
      throw new Error(link + ' is already a different site, so it was left ' +
        'alone. Put another name after NETLIFY_SITE= in api\\.env.');
    }
  }

  if (!byHand) {
    const all = await ask(o, 'GET', '/sites/' + s.id + '/deploys?per_page=50');
    const since = Date.now() - 30 * 86400000;
    if (!all.ok || all.body.filter(function (d) {
      return Date.parse(d.created_at) > since; }).length >= MOST) {
      throw new Error('The link has been updated ' + MOST + ' times in thirty ' +
        'days, so this one is left to you: node dhaka-link.js');
    }
  }

  const sha = crypto.createHash('sha1').update(html).digest('hex');
  const d = await ask(o, 'POST', '/sites/' + s.id + '/deploys',
                      { files: { '/index.html': sha } });
  if (!d.ok) {
    throw new Error('Netlify did not take the update (' + d.status + '). Its ' +
      'free credits for this month may be used up.');
  }
  if ((d.body.required || []).indexOf(sha) !== -1) {
    const put = await ask(o, 'PUT', '/deploys/' + d.body.id + '/files/index.html',
                          html, 'application/octet-stream');
    if (!put.ok) throw new Error('Netlify did not take the page (' + put.status + ').');
  }
  for (let i = 0; i < 20; i++) {
    const is = await ask(o, 'GET', '/deploys/' + d.body.id);
    if (is.ok && is.body.state === 'ready') {
      return { link: link, changed: true, number: number };
    }
    if (is.ok && is.body.state === 'error') break;
    await new Promise(function (r) { setTimeout(r, o.wait || 2000); });
  }
  throw new Error('Netlify took the page and has not put it up yet. Try ' +
                  link + ' in a few minutes.');
}


function settings() {
  return { token: String(process.env.NETLIFY_TOKEN || '').trim(),
           site: String(process.env.NETLIFY_SITE || 'tvl-eas').trim()
             .toLowerCase().replace(/^https?:\/\//, '')
             .replace(/\.netlify\.app.*$/, ''),
           port: process.env.PORT || 3000 };
}


/**
 * One look, for watch(). A number has to be the same on two looks running
 * before it is used, so that a cable pulled out and put back costs nothing;
 * and one that is right, or could not be put up, is not asked about again
 * for an hour.
 */
async function look(o, state) {
  const now = await (o.address || address)();
  const steady = now && now === state.seen;
  state.seen = now;
  if (!steady) return;
  if (state.tried === now && Date.now() - state.at < 60 * EVERY) return;
  state.tried = now;
  state.at = Date.now();
  try {
    const out = await publish(o, now, false);
    if (out.changed) o.say('[link] ' + out.link + ' now opens ' + now);
  } catch (e) {
    o.say('[link] ' + e.message);
  }
}


function watch() {
  const o = settings();
  if (!o.token) return;
  o.say = console.log;
  const state = {};
  let busy = false;
  setInterval(function () {
    if (busy) return;
    busy = true;
    look(o, state).catch(function (e) { o.say('[link] ' + e.message); })
      .then(function () { busy = false; });
  }, EVERY).unref();
}


async function byHand() {
  require('dotenv').config({ path: require('path').join(__dirname, '.env'),
                             quiet: true });
  const o = settings();
  if (!o.token) {
    throw new Error('There is no NETLIFY_TOKEN in api\\.env yet.');
  }
  const number = await address();
  if (!number) throw new Error('This PC is not on the company network.');
  const out = await publish(o, number, true);
  console.log('');
  console.log('  ' + (out.changed ? 'Updated.' : 'Already right.'));
  console.log('');
  console.log('  The link     ' + out.link);
  console.log('  It opens     http://' + number + ':' + o.port + '/portal.html');
  console.log('');
}

module.exports = { address, page, publish, look, watch, MOST };

if (require.main === module) {
  byHand().catch(function (e) {
    console.log('');
    console.log('  NOT DONE. ' + e.message);
    console.log('');
    process.exitCode = 1;
  });
}
