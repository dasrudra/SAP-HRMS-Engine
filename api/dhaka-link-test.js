/** node dhaka-link-test.js - against a stand-in for Netlify, on this machine. */
const http = require('http');
const crypto = require('crypto');
const link = require('./dhaka-link');

let passed = 0, failed = 0;
function chk(name, ok, why) {
  if (ok) { passed++; console.log('  ok   ' + name); }
  else { failed++; console.log('  FAIL ' + name + '   ' + (why || '')); }
}

const N = { site: null, taken: false, deploys: [], page: '', pending: '', id: 0 };
const srv = http.createServer(function (q, r) {
  let body = '';
  q.on('data', function (c) { body += c; });
  q.on('end', function () {
    const say = function (code, o) {
      r.writeHead(code, { 'Content-Type': 'application/json' });
      r.end(JSON.stringify(o)); };
    if (q.url === '/live/') { r.end(N.page); return; }
    if (q.headers.authorization !== 'Bearer good') return say(401, {});
    const at = q.method + ' ' + q.url.split('?')[0];
    if (at === 'GET /sites/zed.netlify.app') {
      return N.site ? say(200, N.site) : say(404, {}); }
    if (at === 'POST /sites') {
      if (N.taken) return say(422, {});
      N.site = { id: 's1', name: JSON.parse(body).name }; return say(201, N.site); }
    if (at === 'GET /sites/s1/deploys') return say(200, N.deploys);
    if (at === 'POST /sites/s1/deploys') {
      N.sha = JSON.parse(body).files['/index.html'];
      N.deploys.push({ created_at: new Date().toISOString() });
      return say(200, { id: 'd1', required: [N.sha] }); }
    if (at === 'PUT /deploys/d1/files/index.html') {
      if (crypto.createHash('sha1').update(body).digest('hex') !== N.sha) {
        return say(422, {}); }
      N.page = body; N.site.published_deploy = { id: 'd1' }; return say(200, {}); }
    if (at === 'GET /deploys/d1') return say(200, { state: 'ready' });
    say(500, {});
  });
});

(async function () {
  await new Promise(function (r) { srv.listen(0, '127.0.0.1', r); });
  const base = 'http://127.0.0.1:' + srv.address().port;
  const said = [];
  const o = { api: base, url: base + '/live', token: 'good', site: 'zed',
              port: 3000, wait: 5, say: function (t) { said.push(t); } };
  const no = async function (p) {
    try { await p; return ''; } catch (e) { return e.message; } };

  chk('this PC has a number, or says it has none',
      /^$|^(10|172|192)\./.test(await link.address()));
  chk('without the site it is not made behind anybody\'s back',
      /no Netlify site/.test(await no(link.publish(o, '10.1.1.1', false))));
  const one = await link.publish(o, '10.1.1.1', true);
  chk('BY HAND THE SITE IS MADE AND SENDS PEOPLE TO THE NUMBER', one.changed &&
      N.page.indexOf("location.replace('http://10.1.1.1:3000/portal.html')") > 0);
  chk('the same number again publishes nothing',
      !(await link.publish(o, '10.1.1.1', false)).changed && N.deploys.length === 1);

  let now = '10.1.1.2';
  o.address = async function () { return now; };
  const state = {};
  await link.look(o, state);
  chk('a new number seen once is not used yet', N.deploys.length === 1);
  await link.look(o, state);
  chk('SEEN TWICE IT IS PUT ON THE LINK, WITH NOBODY DOING ANYTHING',
      N.page.indexOf('10.1.1.2:3000') > 0 && N.deploys.length === 2, said.join());
  await link.look(o, state);
  now = '';
  await link.look(o, state);
  await link.look(o, state);
  chk('off the network, or unchanged, it costs nothing', N.deploys.length === 2);

  while (N.deploys.length < link.MOST) {
    N.deploys.push({ created_at: new Date().toISOString() }); }
  chk('IT STOPS BY ITSELF BEFORE THE MONTH\'S CREDITS ARE GONE',
      /left to you/.test(await no(link.publish(o, '10.1.1.3', false))) &&
      N.page.indexOf('10.1.1.2:3000') > 0);

  N.page = '<html><title>Somebody\'s portfolio</title></html>';
  chk('A SITE THAT IS SOMETHING ELSE IS NEVER WRITTEN OVER, by hand either',
      /different site/.test(await no(link.publish(o, '10.1.1.3', true))) &&
      /portfolio/.test(N.page));
  chk('a token that is wrong is said to be', /NETLIFY_TOKEN/.test(
      await no(link.publish(Object.assign({}, o, { token: 'bad' }), '10.1.1.3', true))));
  N.site = null; N.taken = true;
  chk('and so is a name somebody else has',
      /taken/.test(await no(link.publish(o, '10.1.1.3', true))));
  srv.close();
  chk('and no internet', /could not reach/.test(
      await no(link.publish(o, '10.1.1.3', true))));

  console.log('\n  ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
