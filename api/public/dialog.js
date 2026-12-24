/**
 * dialog.js - the one modal, for every screen that has to ask something.
 * ===========================================================================
 *
 * confirmDialog from src/App.html, lifted out of the Uploads screen so the
 * Accounts screen does not get a second copy of it. Same markup, same ids,
 * same classes, same behaviour - app.css already dresses it, because
 * app.css is Styles.html copied whole.
 *
 * WHY THIS IS A FILE AND NOT SIXTY COPIED LINES. Two screens ask people
 * things, and both ask in ways that matter: "Remove the login for 20990025?"
 * and "Delete this upload?" are the two most destructive buttons in the
 * system. A dialog that behaves slightly differently on one of them -
 * Escape not working, Enter landing on Delete, the backdrop not closing -
 * is a difference nobody would notice until it mattered.
 *
 * THE MARKUP INJECTS ITSELF on first use rather than being pasted into
 * every page. A page that never asks anything never grows the element.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.easDialog = api;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MARKUP =
    '<div class="modal-backdrop" id="modalBackdrop" hidden>' +
      '<div class="modal" id="modal" role="alertdialog" aria-modal="true" ' +
           'aria-labelledby="modalTitle" aria-describedby="modalBody">' +
        '<div class="modal-head">' +
          '<span class="modal-icon" id="modalIcon" aria-hidden="true"></span>' +
          '<div>' +
            '<h2 id="modalTitle"></h2>' +
            '<p class="modal-sub" id="modalSub"></p>' +
          '</div>' +
        '</div>' +
        '<div class="modal-body" id="modalBody"></div>' +
        '<div class="modal-foot">' +
          '<button class="btn btn-ghost" id="modalCancel">Cancel</button>' +
          '<button class="btn btn-danger" id="modalConfirm">Delete</button>' +
        '</div>' +
      '</div>' +
    '</div>';

  const BIN =
    '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13"/>' +
    '<path d="M10 11v5M14 11v5"/></svg>';

  const INFO =
    '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/>' +
    '<path d="M12 11v5M12 8h.01"/></svg>';


  /** Puts the markup on the page if it is not there already. */
  function ensure() {
    if (document.getElementById('modalBackdrop')) return true;
    if (!document.body) return false;
    const holder = document.createElement('div');
    holder.innerHTML = MARKUP;
    document.body.appendChild(holder.firstChild);
    return true;
  }


  /**
   * Asks, and resolves true or false.
   *
   * @param {Object} opts
   *   title        the question
   *   subtitle     a line under it, optional
   *   target       HTML shown above the body - what is being acted on
   *   body         HTML
   *   confirmLabel the word on the button that does it
   *   tone         'info' for anything that is not destructive. NOT
   *                decoration: the dialog wears a bin icon and a red button
   *                unless told otherwise, and "Make admin" wearing a bin is
   *                a sentence the screen did not mean to say.
   *   oneButton    true to drop Cancel, for a dialog that only informs
   */
  /** Every named field inside the dialog body, as { name: value }. */
  function readFields() {
    const out = {};
    const body = document.getElementById('modalBody');
    if (!body) return out;
    Array.prototype.forEach.call(body.querySelectorAll('[name]'),
      function (el) {
        out[el.getAttribute('name')] =
          el.type === 'checkbox' ? el.checked : String(el.value || '').trim();
      });
    return out;
  }


  function ask(opts) {
    const o = opts || {};
    if (!ensure()) return Promise.resolve(window.confirm(o.title));

    const backdrop = document.getElementById('modalBackdrop');
    const box = document.getElementById('modal');
    const danger = o.tone !== 'info';

    box.className = 'modal' + (danger ? '' : ' is-info');
    document.getElementById('modalIcon').innerHTML = danger ? BIN : INFO;
    document.getElementById('modalTitle').textContent = o.title || 'Are you sure?';
    document.getElementById('modalSub').textContent = o.subtitle || '';
    document.getElementById('modalBody').innerHTML =
      (o.target || '') + (o.body || '');

    const confirm = document.getElementById('modalConfirm');
    const cancel = document.getElementById('modalCancel');
    confirm.textContent = o.confirmLabel || 'Delete';
    confirm.className = 'btn ' + (danger ? 'btn-danger' : 'btn-primary');
    confirm.disabled = false;
    cancel.hidden = Boolean(o.oneButton);

    backdrop.hidden = false;
    // Cancel takes focus, not Delete - Enter should not destroy anything.
    // Unless there is no Cancel, which is the one-button form.
    (cancel.hidden ? confirm : cancel).focus();

    return new Promise(function (resolve) {
      function close(answer) {
        backdrop.hidden = true;
        /*
          THE FIELDS ARE READ BEFORE THE BODY IS EMPTIED, and the order is
          the whole reason this is here rather than in the caller.

          A caller cannot read them after the promise resolves: the next
          few lines wipe #modalBody, deliberately, so a password shown once
          is not left sitting in the page. So a dialog that ASKS for
          something - as opposed to asking whether - has to take its
          answers on the way out.

          Only with `collect`, so every existing caller keeps resolving a
          plain boolean and nothing has to change.
        */
        const values = o.collect ? readFields() : null;
        /*
          AND THE BODY IS EMPTIED, which is not tidiness.

          Two dialogs in this system show a password exactly once - a reset
          and an invitation - and both say "it is shown here and nowhere
          else". That was very nearly true: hiding the backdrop leaves the
          markup in the page, so the password sat in the DOM until the next
          dialog happened to overwrite it, readable by anything that could
          read the page. A test asked whether the sentence was true and it
          was not.

          Cleared on the way out rather than on the way in, so it is gone
          the moment the dialog is dismissed rather than whenever the next
          one opens.
        */
        document.getElementById('modalBody').innerHTML = '';
        document.getElementById('modalTitle').textContent = '';
        document.getElementById('modalSub').textContent = '';
        confirm.removeEventListener('click', onYes);
        cancel.removeEventListener('click', onNo);
        backdrop.removeEventListener('mousedown', onOutside);
        document.removeEventListener('keydown', onKey);
        resolve(o.collect ? { ok: answer, values: values } : answer);
      }
      function onYes() { close(true); }
      function onNo() { close(false); }
      function onOutside(e) { if (e.target === backdrop) close(false); }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); close(false); }
      }
      confirm.addEventListener('click', onYes);
      cancel.addEventListener('click', onNo);
      backdrop.addEventListener('mousedown', onOutside);
      document.addEventListener('keydown', onKey);
    });
  }


  /**
   * Says something and waits to be dismissed. One button, never red.
   *
   * Used for the two places a password is shown once and cannot be shown
   * again - a reset and an invitation - where there is nothing to confirm
   * and the only thing that matters is that it was read.
   */
  function tell(opts) {
    const o = opts || {};
    return ask({
      title: o.title,
      subtitle: o.subtitle,
      body: o.body,
      tone: 'info',
      oneButton: true,
      confirmLabel: o.confirmLabel || 'Close'
    });
  }


  /**
   * A dialog that asks FOR something rather than whether.
   *
   * The body is markup the caller builds, carrying inputs with `name`
   * attributes. Resolves with those values as an object, or null if it was
   * cancelled - so `if (!got) return;` is the whole cancel path.
   *
   * It does not validate. The caller knows what the fields mean, and a
   * dialog that refuses to close while something is wrong needs somewhere
   * to put the complaint; re-asking with what was typed already in the
   * boxes says the same thing with no new furniture.
   */
  function form(opts) {
    const o = opts || {};
    return ask({
      title: o.title,
      subtitle: o.subtitle,
      body: o.body,
      tone: 'info',
      confirmLabel: o.confirmLabel || 'Add',
      collect: true
    }).then(function (r) { return r && r.ok ? r.values : null; });
  }


  /**
   * "Choose a password" - the card somebody lands on when the password
   * they just used was set for them by somebody else.
   *
   * IT LIVES HERE BECAUSE THERE ARE TWO SHELLS AND BOTH NEED IT.
   *
   * It was written inside shell.js, which the dashboard pages load and
   * the PORTAL does not - the portal is its own shell. So for everybody
   * whose first screen is the portal, and that is everybody, a reset
   * password led to no card at all: they signed in on the word the
   * master read down the phone and were never asked to replace it.
   *
   * Reported as "a new password setting option didn't appear", which is
   * exactly what it was.
   *
   * dialog.js is loaded by both shells and is already the home of every
   * modal in the system, so the card moved here and shell.js calls it.
   * One copy, because two would have drifted the first time either was
   * touched.
   *
   * @param opts.token    the bearer token to change the password with
   * @param opts.onDone   called once it is set, for whatever the shell
   *                      wants to say afterwards
   */
  function mustChange(opts) {
    const o = opts || {};
    const byId = function (id) { return document.getElementById(id); };
    if (byId('shellMustChange')) return;

    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.id = 'shellMustChange';
    wrap.innerHTML =
      '<div class="modal is-info" role="dialog" aria-modal="true" ' +
           'aria-labelledby="mcTitle">' +
        '<div class="modal-head">' +
          '<span class="modal-icon" aria-hidden="true">' +
            '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" ' +
                 'height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>' +
            '</svg>' +
          '</span>' +
          '<div>' +
            '<h2 id="mcTitle">Choose a password</h2>' +
            '<p class="modal-sub">The one you just used was set for you.</p>' +
          '</div>' +
        '</div>' +
        '<div class="modal-body">' +
          '<p>It was chosen by somebody else and they still know it, so it ' +
             'is only good for getting you this far. Pick one of your own ' +
             'and it stops working.</p>' +
          '<label class="mc-label" for="mcCurrent">The password you just used</label>' +
          '<input class="mc-input" id="mcCurrent" type="password" ' +
                 'autocomplete="current-password">' +
          '<label class="mc-label" for="mcNext">A new password</label>' +
          '<input class="mc-input" id="mcNext" type="password" ' +
                 'autocomplete="new-password">' +
          '<label class="mc-label" for="mcConfirm">The same one again</label>' +
          '<input class="mc-input" id="mcConfirm" type="password" ' +
                 'autocomplete="new-password">' +
          '<p class="mc-why" id="mcWhy"></p>' +
        '</div>' +
        '<div class="modal-foot">' +
          '<button class="btn btn-primary" id="mcGo">Set my password</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(wrap);

    if (!byId('shellMustChangeCss')) {
      const css = document.createElement('style');
      css.id = 'shellMustChangeCss';
      css.textContent =
        '#shellMustChange .mc-label { display: block; font-size: 12px;' +
        ' color: var(--text-dim); margin: 14px 0 4px; }' +
        /*
          --border AND --surface, which app.css actually defines.

          This asked for --line and --card. Neither exists, so the
          border resolved to nothing and was never drawn and the
          background fell through to transparent: three boxes, and only
          the focused one visible. It had been that way since the card
          was written and nobody had seen it, because the card was
          never shown - the portal, where everybody lands, did not call
          it at all.

          Two bugs hiding each other. The second is why the first
          lasted.
        */
        '#shellMustChange .mc-input { width: 100%; padding: 9px 11px;' +
        ' border: 1px solid var(--border); border-radius: 8px; font: inherit;' +
        ' background: var(--surface); color: var(--text); box-sizing: border-box; }' +
        '#shellMustChange .mc-input:focus { outline: none;' +
        ' border-color: var(--blue-500); box-shadow: 0 0 0 3px rgba(37,99,235,.14); }' +
        '#shellMustChange .mc-why { color: var(--red); font-size: 13px;' +
        ' margin: 12px 0 0; min-height: 18px; }';
      document.head.appendChild(css);
    }

    const why = byId('mcWhy');
    const go = byId('mcGo');
    byId('mcCurrent').focus();

    async function save() {
      why.textContent = '';
      go.disabled = true;
      try {
        const res = await fetch('/api/password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + (o.token || '')
          },
          body: JSON.stringify({ current: byId('mcCurrent').value,
                                 next: byId('mcNext').value,
                                 confirm: byId('mcConfirm').value })
        });
        const data = await res.json().catch(function () { return null; });
        if (!res.ok || !data || data.ok === false) {
          throw new Error((data && data.error) ||
                          ('the server answered ' + res.status));
        }
        wrap.remove();
        if (typeof o.onDone === 'function') {
          o.onDone('Your password is set. The old one has stopped working.');
        }
      } catch (err) {
        why.textContent = err.message;
        go.disabled = false;
      }
    }

    go.addEventListener('click', save);
    ['mcCurrent', 'mcNext', 'mcConfirm'].forEach(function (id) {
      byId(id).addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); save(); }
      });
    });
  }


  /*
    AND THE CARD LETS ITSELF IN, because otherwise nothing could.

    must_change is a lock on the server now, not a label: an account
    that has not chosen its own password gets 403 from every route but
    /api/password. That is what makes a shared reset word safe, and it
    has one consequence - the page cannot load either. Every screen
    begins with a boot call, boot answers 403, and the screen that was
    supposed to show the card never gets as far as drawing it.

    Ten pages fetch, each through its own small helper, and putting the
    same recovery in all ten is ten chances to miss one - and the one
    missed is a person locked out with no way to act.

    So it is done once, here, where the card lives. fetch is wrapped and
    watches for exactly one thing: a 403 whose body says mustChange. The
    token is taken from the request that was refused, which is the right
    token by construction - it is the one that needs changing.

    Narrow on purpose. It reads the body of a 403 and nothing else, it
    clones the response so the caller still gets its own, and anything
    unexpected is swallowed so a page can still show its own error.
  */
  function watchForMustChange() {
    if (typeof window === 'undefined' || !window.fetch) return;
    if (window.__easMustChangeWatch) return;
    window.__easMustChangeWatch = true;

    const real = window.fetch.bind(window);
    window.fetch = function (input, init) {
      return real(input, init).then(function (res) {
        if (res.status !== 403) return res;
        const copy = res.clone();
        copy.json().then(function (body) {
          if (!body || body.mustChange !== true) return;
          let token = '';
          try {
            const h = (init && init.headers) || {};
            const got = h.Authorization || h.authorization ||
                        (typeof h.get === 'function' ? h.get('Authorization') : '');
            token = String(got || '').replace(/^Bearer /, '');
          } catch (e) { /* no header to read */ }
          mustChange({
            token: token,
            onDone: function () {
              /*
                THE TOKEN GOES BACK BEFORE THE RELOAD.

                Every page treats a 403 as "you are signed out" and
                clears easToken - a fair reading in general, and wrong
                for this one, because the token is perfectly good and
                it is the ACCOUNT that was held back. So by the time
                the password was set the page had already thrown it
                away, the reload found nothing, and somebody who had
                just done exactly what was asked of them landed on the
                sign-in card.

                This one was captured off the refused request, it is
                still valid - a changed password does not invalidate it
                - and the only thing wrong with it a second ago has
                just been fixed. So it is put back.
              */
              if (token) {
                try { sessionStorage.setItem('easToken', token); }
                catch (e) { /* private window; the sign-in card is the
                               fallback and it still works */ }
              }
              window.location.reload();
            }
          });
        }).catch(function () { /* not JSON, or already read - not ours */ });
        return res;
      });
    };
  }

  watchForMustChange();


  /*
    A PAGE LEFT OPEN OVER AN UPDATE goes on being the old page, drawing what
    the new server sends it. So each one asks which version is running, and
    loads itself again when that changes.

    NEVER UNDER SOMEBODY'S HANDS. It waits for a minute without a key or the
    mouse, and for as long as something is being written, a question is on
    the screen, or a document is open to read: the mouse over a document is
    not seen from here.
  */
  const ASK_MS = 30 * 1000;
  const QUIET_MS = 60 * 1000;
  const FILE_MS = 30 * 60 * 1000;   /* a file was picked and may not be sent */

  function watchForNewVersion() {
    if (typeof window === 'undefined' || !window.fetch) return null;
    let had = '', waiting = false;
    let lastTouch = Date.now(), lastFile = -FILE_MS;
    const was = new Map();          /* a box, and what was in it before */

    const seen = function (n) {
      return n.isConnected && n.getClientRects().length > 0; };
    const any = function (sel) {
      return Array.prototype.some.call(document.querySelectorAll(sel), seen); };

    ['pointermove', 'pointerdown', 'keydown', 'wheel', 'input']
      .forEach(function (kind) {
        document.addEventListener(kind, function () {
          lastTouch = Date.now(); }, { capture: true, passive: true });
      });
    document.addEventListener('focusin', function (e) {
      const n = e.target;
      if (n && n.tagName === 'INPUT' && n.type !== 'search' && !was.has(n)) {
        was.set(n, n.value);
      }
    }, true);
    document.addEventListener('change', function (e) {
      if (e.target && e.target.type === 'file') lastFile = Date.now(); }, true);
    document.addEventListener('drop', function () {
      lastFile = Date.now(); }, true);

    const busy = function (now) {
      if (now - lastTouch < QUIET_MS || now - lastFile < FILE_MS) return true;
      let writing = false;
      was.forEach(function (before, n) {
        if (!n.isConnected) was.delete(n);
        else if (seen(n) && n.value !== before) writing = true;
      });
      return writing || any('.modal-backdrop, iframe, #pwForm') ||
        Array.prototype.some.call(document.querySelectorAll('textarea'),
          function (n) { return seen(n) && n.value.trim() !== ''; });
    };

    const look = function (at) {
      const now = typeof at === 'number' ? at : Date.now();
      if (document.hidden) return Promise.resolve(false);
      const go = function () {
        if (!waiting || busy(now)) return false;
        waiting = false;
        window.location.reload();
        return true;
      };
      if (waiting) return Promise.resolve(go());
      return window.fetch('/api/version', { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : {}; })
        .then(function (d) {
          if (!d.version) return false;
          if (!had) had = d.version;
          waiting = d.version !== had;
          return go();
        }).catch(function () { return false; /* it is being restarted */ });
    };

    look();
    setInterval(look, ASK_MS);
    document.addEventListener('visibilitychange', look);
    return look;
  }

  const lookForNewVersion = watchForNewVersion();


  return { confirm: ask, tell: tell, form: form, mustChange: mustChange,
           lookForNewVersion: lookForNewVersion };
}));
