/*
  THE SIGN-IN SCREEN - the front door, on every page that has one.
  ===========================================================================

  Ported from the login-screen and setupCard blocks of src/Index.html, and
  from loginPeek, showSetup and the sign-up handling in src/App.html.

  ---------------------------------------------------------------------------
  WHY THIS IS ONE FILE AND NOT EIGHT
  ---------------------------------------------------------------------------

  The original is a single-page app: one <div class="login-screen"> in
  Index.html served every screen in the system. This port is eight separate
  pages, and each of them carried its own copy of a bare card - a heading,
  two labels, two inputs, an error line and a button, pasted eight times.

  So the whole screen went missing in the same way eight times over: no
  brand, no company line, no way to see what you typed, and no way in for
  somebody who has never been here. Rebuilding it page by page would have
  been eight copies to keep in step, which is how the eight bare ones came
  about. This is the one copy, and every page gets it by adding one script
  tag.

  ---------------------------------------------------------------------------
  IT UPGRADES THE CARD IN PLACE, AND THAT IS THE POINT
  ---------------------------------------------------------------------------

  Each page already owns its sign-in: its own signIn() reads #employeeId and
  #password, posts to /api/login, stores a token the way that page stores
  tokens, and calls its own start(). Its signedOut() puts #signinCard back.
  Eight different flows, all of them working.

  None of that is touched. This finds #signinCard, keeps its id, and
  replaces what is inside it - keeping the four ids the pages depend on:

      employeeId   password   signinWhy   signinGo

  So every page's existing code goes on working unchanged, and gets the
  whole screen around it.

  ---------------------------------------------------------------------------
  ENTER, AND WHY IT DOES NOT SIGN YOU IN TWICE
  ---------------------------------------------------------------------------

  The inputs are inside a real <form>, which is what gets a browser and a
  password manager to offer to fill and save the pair. Most pages also bind
  Enter on the two inputs themselves. Both would fire.

  They do not collide, because signIn() disables the button synchronously
  before its first await: keydown runs first and disables it, then submit
  runs and finds it disabled and does nothing. On a page with no keydown
  binding the button is still enabled when submit arrives, and the form is
  what sends it. Checked both ways in the test.
*/
(function () {
  'use strict';

  /*
    CONFIG.APP_NAME and APP_VERSION [Config.gs:55]. Written here rather than
    fetched: every other screen reads them from the boot payload, and the
    boot payload needs a token - which is precisely what the person looking
    at this card does not have. shell.js already carries the same pair as
    its fallback for the same reason.
  */
  var APP_NAME = 'TVL-EAS Database';
  var APP_VERSION = 'v0.1';
  var COMPANY = 'Tekvision (BD) Ltd \u00b7 Youngone Holdings';

  var EYE_OPEN =
    '<svg class="on" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" ' +
      'aria-hidden="true">' +
      '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/>' +
      '<circle cx="12" cy="12" r="3"/>' +
    '</svg>';
  var EYE_SHUT =
    '<svg class="off" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" ' +
      'aria-hidden="true">' +
      '<path d="M2 12s3.6-7 10-7c2 0 3.7.7 5.1 1.6M22 12s-3.6 7-10 7c-2 ' +
        '0-3.7-.7-5.1-1.6"/>' +
      '<path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>' +
      '<path d="M3 3l18 18"/>' +
    '</svg>';

  function brandHtml() {
    return '<div class="login-brand">' +
             '<div class="brand-mark">EAS</div>' +
             '<div><strong>' + APP_NAME + '</strong>' +
                  '<span>' + APP_VERSION + '</span></div>' +
           '</div>' +
           '<p class="login-sub">' + COMPANY + '</p>';
  }

  /*
    A BUTTON AND NOT A CHECKBOX, carrying type="button" so that pressing it
    never submits the form - a submit here would spend one of the sign-in
    attempts the server counts.

    tabindex="-1" on the sign-in card only: Tab goes employee ID, password,
    Sign in, "because revealing a password is a thing you reach for, not a
    step on the way". On the create-login card it is reachable, as in the
    original, because somebody choosing a password has a better reason to
    check it.
  */
  function peekHtml(forId, skipTab) {
    return '<button type="button" class="peek" data-peek="' + forId + '" ' +
             'aria-label="Show password" aria-pressed="false"' +
             (skipTab ? ' tabindex="-1"' : '') + '>' +
             EYE_OPEN + EYE_SHUT +
           '</button>';
  }

  /** The drawing at the start of a field: who, a letter, a badge, a lock. */
  function iconHtml(paths) {
    return '<svg class="login-ico" viewBox="0 0 24 24" fill="none" ' +
             'stroke="currentColor" stroke-width="1.7" ' +
             'stroke-linecap="round" stroke-linejoin="round" ' +
             'aria-hidden="true">' + paths + '</svg>';
  }
  var ICO_WHO = iconHtml('<circle cx="12" cy="8" r="3.8"/>' +
                         '<path d="M4.8 20a7.2 7.2 0 0 1 14.4 0"/>');
  var ICO_MAIL = iconHtml('<rect x="3" y="5.5" width="18" height="13" rx="2.2"/>' +
                          '<path d="M3.6 7l8.4 6 8.4-6"/>');
  var ICO_ID = iconHtml('<rect x="3" y="5" width="18" height="14" rx="2.2"/>' +
                        '<circle cx="8.6" cy="11" r="1.9"/>' +
                        '<path d="M5.6 16a3 3 0 0 1 6 0M14.6 10h3.6M14.6 14h3.6"/>');
  var ICO_LOCK = iconHtml('<rect x="5" y="10.5" width="14" height="9.5" rx="2.2"/>' +
                          '<path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>');
  var ARROW = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" ' +
                'stroke="currentColor" stroke-width="1.9" ' +
                'stroke-linecap="round" stroke-linejoin="round" ' +
                'aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4"/></svg>';

  /*
    ONE PANE OF GLASS WITH TWO HALVES, and a slanted lit panel over one.

    What is typed is on the dark half, and whose system it is, with the way
    to the other card, is on the lit one. Creating a login is the same pane
    the other way round. The panel crosses the whole of it to get there:
    its left edge leaves on the left, and its right edge comes in from the
    right. The words of one go out as it starts and of the other come in as
    it lands. All of that is in app.css, off `is-up` and `hidden`.
  */
  function cardHtml() {
    return (
      '<div class="login-glass" id="signinGlass">' +
      '<div class="login-lit" aria-hidden="true"></div>' +
      // ---- signing in --------------------------------------------------
      '<div class="login-card" id="signinMain">' +
        '<h1>Sign in</h1>' +
        /*
          Why you are looking at this card, when that is not obvious.
          Amber rather than red, and above the form: the person reading it
          has something to go and do, not another password to try.
        */
        '<div class="login-alert" id="signinAlert"></div>' +
        '<form id="signinForm" autocomplete="on">' +
          '<label class="login-field">' +
            '<span>Employee ID</span>' +
            ICO_WHO +
            '<input type="text" id="employeeId" name="username" ' +
              'autocomplete="username" inputmode="numeric" ' +
              'autocapitalize="none" spellcheck="false" required>' +
          '</label>' +
          '<label class="login-field login-secret">' +
            '<span>Password</span>' +
            ICO_LOCK +
            '<input type="password" id="password" name="password" ' +
              'autocomplete="current-password" required>' +
            peekHtml('password', true) +
          '</label>' +
          /*
            KEPT AS #signinWhy, because eight pages write to it by that
            name. .login-error:empty draws nothing, so clearing it to ''
            - which every one of them does before a retry - leaves no bar
            behind.
          */
          '<p class="login-error" id="signinWhy"></p>' +
          '<button type="submit" class="btn btn-primary login-go" ' +
            'id="signinGo">Sign in</button>' +
        '</form>' +
      '</div>' +
      '<div class="login-hello" id="signinHello">' +
        brandHtml() +
        /*
          THE WAY IN FOR SOMEBODY WHO HAS NEVER BEEN HERE, and the reason
          the master's switch exists. Hidden while sign-ups are closed
          rather than shown saying no: "a button that only ever says no is
          worse than no button."
        */
        '<p class="login-note" id="signinSignupLine" hidden>' +
          '<span>First time here?</span>' +
          '<button type="button" class="login-turn" id="signinSignup">' +
            'Create your login' + ARROW + '</button>' +
        '</p>' +
        '<p class="login-note" id="signinClosedLine" hidden>' +
          'Sign in with your employee ID. New logins are closed - ask the ' +
          'EAS team to add your employee ID and you will be able to set a ' +
          'password.' +
        '</p>' +
      '</div>' +

      // ---- creating one ------------------------------------------------
      '<div class="login-card" id="setupCard" hidden>' +
        '<h1>Create your login</h1>' +
        /*
          THE ORDER IS NAME, EMAIL, ID, PASSWORD - who you are, then how to
          reach you, then how you sign in. The secret sits at the bottom.
        */
        '<form id="setupForm" autocomplete="on">' +
          '<label class="login-field">' +
            '<span>Name</span>' +
            ICO_WHO +
            '<input type="text" id="setupName" name="name" ' +
              'autocomplete="name" maxlength="60" required>' +
          '</label>' +
          /*
            Optional, and it does nothing for most people: only admins are
            emailed when a query comes in. Collected from everybody anyway
            because the day somebody is made an admin is not the day you
            want to be chasing them for an address.
          */
          '<label class="login-field">' +
            '<span>Email <em class="field-hint">optional</em></span>' +
            ICO_MAIL +
            '<input type="email" id="setupEmail" name="email" ' +
              'maxlength="120" autocapitalize="off" spellcheck="false">' +
          '</label>' +
          '<label class="login-field">' +
            '<span>Employee ID <em class="field-hint">your username ' +
              'from now on</em></span>' +
            ICO_ID +
            '<input type="text" id="setupId" name="username" ' +
              'inputmode="numeric" autocomplete="username" ' +
              'autocapitalize="off" spellcheck="false" required>' +
          '</label>' +
          /*
            No "type it again" box. It was there to catch a typo in
            something you cannot see - and the eye button lets you read
            back what you typed, which catches the same typo and costs one
            field instead of two on a card people fill in on a phone.
          */
          '<label class="login-field login-secret">' +
            '<span>Password</span>' +
            ICO_LOCK +
            '<input type="password" id="setupPass" name="new-password" ' +
              'autocomplete="new-password" minlength="6" required>' +
            peekHtml('setupPass', false) +
          '</label>' +
          '<p class="login-error" id="setupError"></p>' +
          '<button type="submit" class="btn btn-primary login-go" ' +
            'id="setupGo">Create my login</button>' +
        '</form>' +
      '</div>' +
      '<div class="login-hello" id="setupHello" hidden>' +
        brandHtml() +
        '<p class="login-note">' +
          'Your employee ID is your username from now on, and it has to be ' +
          'one the EAS directory already knows - this creates a login for ' +
          'somebody on the team, not a new person. The password is yours: ' +
          'at least six characters, and nobody can read it back, so keep ' +
          'it somewhere safe. If you forget it, ask for it to be reset.' +
        '</p>' +
        '<button type="button" class="login-turn" id="setupBack">' +
          'Back to sign in' + ARROW + '</button>' +
      '</div>' +
      '</div>');
  }


  function byId(id) { return document.getElementById(id); }

  function show(id, on) {
    var el = byId(id);
    if (el) el.hidden = !on;
  }

  function say(id, text) {
    var el = byId(id);
    if (el) el.textContent = text || '';
  }


  /** Both cards' reveal buttons, from one handler. */
  function wirePeek(root) {
    root.querySelectorAll('[data-peek]').forEach(function (button) {
      button.addEventListener('click', function () {
        var input = byId(button.getAttribute('data-peek'));
        if (!input) return;
        var showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        button.classList.toggle('is-on', !showing);
        button.setAttribute('aria-pressed', showing ? 'false' : 'true');
        button.setAttribute('aria-label',
                            showing ? 'Show password' : 'Hide password');
        /*
          THE CURSOR GOES BACK WHERE IT WAS. Changing an input's type moves
          the caret to the start in every browser, so somebody who presses
          the eye half way through typing and carries on types the rest of
          their password into the front of it.
        */
        var at = input.value.length;
        input.focus();
        try { input.setSelectionRange(at, at); } catch (e) { /* fine */ }
      });
    });
  }


  /** Which of the two cards is on screen. */
  function showSetup(on) {
    show('signinMain', !on);
    show('signinHello', !on);
    show('setupCard', on);
    show('setupHello', on);
    byId('signinGlass').classList.toggle('is-up', on);
    say('setupError', '');
    if (on) {
      // Carried across, because somebody who typed their ID and then
      // realised they have no login should not type it again.
      var typed = byId('employeeId');
      var into = byId('setupId');
      if (typed && into && !into.value) into.value = typed.value.trim();
      var first = byId('setupName');
      if (first) first.focus();
    } else {
      var back = byId('employeeId');
      if (back) back.focus();
    }
  }


  /**
   * Whether to offer "First time here?".
   *
   * ASKED EVERY TIME THE SCREEN IS BUILT, with no token, through the one
   * endpoint that answers without one. A page that offered the line for an
   * hour after the master closed the door is the failure a cache would
   * introduce.
   *
   * NEITHER LINE IS SHOWN UNTIL THE ANSWER ARRIVES. Drawing "new logins are
   * closed" on the way to "create your login" is worse than drawing
   * nothing for a moment, and if the request fails neither appears - the
   * sign-in form is complete on its own.
   */
  function askSignups() {
    fetch('/api/signups')
      .then(function (r) { return r.json(); })
      .then(function (j) {
        show('signinSignupLine', Boolean(j && j.open));
        show('signinClosedLine', !(j && j.open));
      })
      .catch(function () { /* neither line; the form still works */ });
  }


  /**
   * Creating a login, then using it.
   *
   * ON SUCCESS IT FILLS THE SIGN-IN CARD AND PRESSES ITS BUTTON rather than
   * doing anything with the token it was handed. That is deliberate: what
   * happens after a sign-in differs on all eight pages - which token store,
   * which start(), which first screen - and all eight already do it
   * correctly from that button. Driving the page's own path costs one extra
   * round trip that nobody sees and removes any chance of this file being
   * right on seven pages and wrong on the eighth.
   */
  function wireSetup() {
    var form = byId('setupForm');
    if (!form) return;

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var go = byId('setupGo');
      if (!go || go.disabled) return;

      var body = {
        employee_id: (byId('setupId').value || '').trim(),
        full_name: (byId('setupName').value || '').trim(),
        email: (byId('setupEmail').value || '').trim(),
        password: byId('setupPass').value || ''
      };

      say('setupError', '');
      go.disabled = true;

      fetch('/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
        .then(function (r) { return r.json(); })
        .then(function (out) {
          if (!out || out.ok !== true) {
            /*
              THE SERVER'S SENTENCE, NOT A STATUS CODE. Every refusal here
              is something the person has to read and act on - the door is
              closed, that ID is taken, you are not in the directory - which
              is why the endpoint answers 200 with a message.
            */
            say('setupError', (out && out.message) ||
                              'That login could not be created.');
            go.disabled = false;
            return;
          }
          var user = byId('employeeId');
          var pass = byId('password');
          if (user) user.value = body.employee_id;
          if (pass) pass.value = body.password;
          byId('setupPass').value = '';
          showSetup(false);
          go.disabled = false;
          var signIn = byId('signinGo');
          if (signIn) signIn.click();
        })
        .catch(function (err) {
          say('setupError', (err && err.message) ||
                            'That login could not be created.');
          go.disabled = false;
        });
    });

    var back = byId('setupBack');
    if (back) back.addEventListener('click', function () { showSetup(false); });
  }


  function build() {
    var card = document.getElementById('signinCard');
    if (!card) return;

    /*
      THE SAME ELEMENT, KEPT. Eight pages hide and show #signinCard by id,
      so it stays where it is and only changes clothes: the bare `card
      signin` becomes the full-screen `login-screen` the stylesheet has
      been carrying all along, picture background and all.
    */
    card.className = 'login-screen';
    card.innerHTML = cardHtml();

    wirePeek(card);
    wireSetup();

    var signup = byId('signinSignup');
    if (signup) {
      signup.addEventListener('click', function () { showSetup(true); });
    }

    /*
      Enter, without signing in twice - see the note at the top of this
      file. The button is already disabled by the page's own keydown
      handler by the time this runs, on the pages that have one.
    */
    var form = byId('signinForm');
    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var go = byId('signinGo');
        if (go && !go.disabled) go.click();
      });
    }

    askSignups();
  }


  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }

  /*
    For the pages and the test. setAlert is the amber box above the form -
    "why you are looking at this card" - which is a different thing from
    the red one below it saying what went wrong with what you just typed.
  */
  window.easSignin = {
    setAlert: function (text) { say('signinAlert', text); },
    showSetup: showSetup,
    refresh: askSignups
  };
}());
