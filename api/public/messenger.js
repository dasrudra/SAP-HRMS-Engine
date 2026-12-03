/*
  THE MESSENGER BAR - on the sign-in page, for somebody who cannot get in.
  ===========================================================================

  Ported from the msgr block of src/Index.html and from loadMessenger,
  showQueryList, paintFaq and the compose handling in src/App.html.

  ---------------------------------------------------------------------------
  WHAT THIS IS FOR
  ---------------------------------------------------------------------------

  Index.html: it "is the only way an ordinary viewer can reach the team: they
  have no Help & FAQ screen, because that screen is the team's inbox."

  And on the sign-in page it is more than that - it is the only way anybody
  reaches the team AT ALL. Somebody who has forgotten their password, or
  whose account was never created, has no other route: they cannot sign in
  to ask why they cannot sign in. Until now this port had nothing there,
  so the answer to "I am locked out" was to find somebody's phone number.

  ---------------------------------------------------------------------------
  THE SIGN-IN STATE ONLY, AND THAT IS DELIBERATE
  ---------------------------------------------------------------------------

  The same widget serves two different things in the original. Signed in it
  is a conversation: every query of theirs, the team's replies, one thread
  at a time, with a paperclip and a subject line. Signed out there is no
  session, no identity and nothing of anybody's to show - so it collects an
  employee ID and one message, and says plainly that the reply cannot come
  back here.

  THIS BUILDS THE SECOND ONE. The signed-in widget needs the thread list,
  the conversation view and the unread count, and none of that is here yet -
  so rather than draw the parts and leave them inert, which is the mistake
  this port has already made twice (an attachment chip that fetched nothing,
  a paperclip that could not attach), the bar shows while the sign-in card
  is on screen and goes away when somebody signs in.

  So nothing here is a button that does not work. What is missing is
  missing visibly: signed in, there is no bar yet.

  ---------------------------------------------------------------------------
  WHY IT IS ABOVE THE SIGN-IN SCREEN
  ---------------------------------------------------------------------------

  It is not, by default. app.css already says why it had to be fixed:

      "ABOVE THE SIGN-IN SCREEN, WHICH IS z-index 200 AND COVERS THE
       VIEWPORT. At 60 this bar was perfectly correct and completely
       invisible on the one screen it matters most on - the person who
       cannot sign in is the person it was put there for."

  All of that styling was ported months ago. Only the markup was missing.
*/
(function () {
  'use strict';

  var FAQ_LOADED = false;

  function byId(id) { return document.getElementById(id); }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }


  function barHtml() {
    return (
      // ---- collapsed: the pill ------------------------------------------
      '<button class="msgr-bar" id="msgrBar" type="button" ' +
        'aria-expanded="false" aria-controls="msgrPanel">' +
        /*
          The mark is drawn by the stylesheet as a background image rather
          than an <img> here, so it travels inside the page and needs
          nothing hosted anywhere.
        */
        '<span class="msgr-bar-icon" role="img" aria-label="Messages"></span>' +
        '<span class="msgr-bar-label" id="msgrBarLabel">Messages</span>' +
        '<span class="msgr-chevron" aria-hidden="true">' +
          '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" ' +
            'stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
            'stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/>' +
          '</svg>' +
        '</span>' +
      '</button>' +

      // ---- expanded ------------------------------------------------------
      '<section class="msgr-panel" id="msgrPanel" hidden aria-label="Messages">' +
        '<header class="msgr-head">' +
          '<h2><span class="msgr-head-avatar" aria-hidden="true"></span>' +
            'Messages</h2>' +
          '<button class="msgr-close" id="msgrClose" type="button" ' +
            'aria-label="Close messages">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" ' +
              'stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
              'stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/>' +
            '</svg>' +
          '</button>' +
        '</header>' +

        /*
          THE FAQ, COLLAPSED, ABOVE THE CONVERSATION. "Most people's
          question is already answered here, and one they answer
          themselves is one nobody has to answer twice."
        */
        '<details class="msgr-faq" id="msgrFaqWrap">' +
          '<summary>Common questions</summary>' +
          '<div class="msgr-faq-list" id="msgrFaq"></div>' +
        '</details>' +

        /*
          WHERE THE CONVERSATION WOULD BE.

          Signed in this is the list of somebody's queries. Signed out
          there is nothing to list, and App.html empties it - which
          leaves a tall blank panel between the FAQ and the message box.

          Index.html says what this state is supposed to do: it "collects
          an employee ID and one message, and says so plainly rather than
          implying an answer will appear here". The original says it in
          the note AFTER sending. Said here instead, it is read by
          somebody deciding whether to write at all, which is when it
          matters - and it fills the space that otherwise reads as a
          panel that failed to load.
        */
        '<div class="msgr-list" id="msgrList">' +
          '<p class="msgr-empty">You are not signed in, so there is no ' +
          'conversation here. Leave your employee ID and a message and the ' +
          'EAS team will contact you directly - the reply cannot come back ' +
          'to this box.</p>' +
        '</div>' +

        '<form class="msgr-compose" id="msgrCompose">' +
          '<div class="msgr-who">' +
            /*
              WHAT YOU ARE CALLED, NOT WHO YOU ARE. The name is a
              courtesy - an employee ID is a poor thing to open a reply
              with - and it is never identification.

              The employee ID box is here because there is no session to
              take one from and the team would otherwise have no way to
              find the account. Both halves are then only what somebody
              typed, which is what the UNVERIFIED mark on the inbox card
              is about.
            */
            '<label class="msgr-field" id="msgrNameWrap">' +
              '<span>Your name</span>' +
              '<input type="text" id="msgrName" maxlength="60" ' +
                'autocomplete="name" placeholder="What to call you">' +
            '</label>' +
            '<label class="msgr-field" id="msgrIdWrap">' +
              '<span>Employee ID</span>' +
              '<input type="text" id="msgrId" maxlength="40" ' +
                'autocomplete="username" ' +
                'placeholder="The ID you sign in with">' +
            '</label>' +
            /*
              NO SUBJECT BOX HERE. showQueryList hides it while signed
              out, and sendUnverifiedMessage takes an employee ID, a
              message and a name - there is nowhere for a subject to go.
              A box whose contents are thrown away is worse than no box.
            */
          '</div>' +

          '<div class="msgr-compose-row">' +
            '<textarea id="msgrText" rows="2" maxlength="2000" ' +
              'placeholder="Write a message\u2026"></textarea>' +
            '<button type="submit" class="msgr-send" id="msgrSend" ' +
              'aria-label="Send">' +
              '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" ' +
                'stroke="currentColor" stroke-width="2" ' +
                'stroke-linecap="round" stroke-linejoin="round">' +
                '<line x1="22" y1="2" x2="11" y2="13"/>' +
                '<polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>' +
            '</button>' +
          '</div>' +
          '<p class="msgr-note" id="msgrNote"></p>' +
        '</form>' +
      '</section>');
  }


  /** Same shape as the Help screen's, so the two lists read alike. */
  function paintFaq(rows) {
    var list = byId('msgrFaq');
    if (!list) return;
    if (!rows.length) {
      list.innerHTML = '<p class="msgr-empty">Nothing published yet.</p>';
      return;
    }
    list.innerHTML = rows.map(function (e) {
      return '<details class="faq-item">' +
               '<summary>' + escapeHtml(e.question) + '</summary>' +
               '<div class="faq-answer">' + escapeHtml(e.answer) + '</div>' +
             '</details>';
    }).join('');
  }


  /**
   * The published questions, fetched once.
   *
   * ON FIRST OPEN AND NOT ON PAGE LOAD. Nobody sees the FAQ until they
   * press the bar, and most people never do - the sign-in page is a place
   * people pass through. Fetching it on load would be a request on every
   * page view of the whole system for a list almost nobody reads.
   *
   * NO TOKEN. /api/faq is public, and has to be: the people who need it
   * most are the ones who cannot sign in. An empty faq table answers with
   * the built-in list rather than nothing, so this is never blank in
   * practice.
   */
  function loadFaq() {
    if (FAQ_LOADED) return;
    FAQ_LOADED = true;
    fetch('/api/faq')
      .then(function (r) { return r.json(); })
      .then(function (j) { paintFaq((j && j.faq) || []); })
      .catch(function () {
        /*
          The FAQ failing is not worth an error over the whole panel - the
          message box underneath it still works, and that is the part
          somebody came here for. It is allowed to be asked for again.
        */
        FAQ_LOADED = false;
        paintFaq([]);
      });
  }


  function openPanel(on) {
    var bar = byId('msgrBar');
    var panel = byId('msgrPanel');
    if (!bar || !panel) return;
    panel.hidden = !on;
    bar.setAttribute('aria-expanded', on ? 'true' : 'false');
    if (on) {
      loadFaq();
      var box = byId('msgrText');
      if (box) box.focus();
    }
  }


  function note(text) {
    var el = byId('msgrNote');
    if (el) el.textContent = text || '';
  }


  /**
   * Sends one message from somebody who is not signed in.
   *
   * IT SAYS WHERE THE REPLY GOES, AND WHERE IT DOES NOT. The server's own
   * answer carries that sentence - "the reply cannot come back to this
   * box, because you are not signed in" - and it is shown as sent rather
   * than replaced with a cheerful one. Somebody who believes an answer
   * will appear here is somebody who sits waiting for it.
   */
  function wireCompose() {
    var form = byId('msgrCompose');
    if (!form) return;

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var send = byId('msgrSend');
      if (!send || send.disabled) return;

      var body = {
        employee_id: (byId('msgrId').value || '').trim(),
        name: (byId('msgrName').value || '').trim(),
        text: byId('msgrText').value || ''
      };

      note('');
      send.disabled = true;

      fetch('/api/messages/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
        .then(function (r) { return r.json(); })
        .then(function (out) {
          note((out && out.message) ||
               (out && out.ok ? 'Sent to the EAS team.'
                              : 'That did not send.'));
          /*
            THE BOX IS EMPTIED ONLY ON A SEND THAT WORKED. A refusal that
            cleared it would lose what somebody wrote - and the refusals
            here are things they can act on: no employee ID, a message
            that is too long, the hourly cap.
          */
          if (out && out.ok) {
            byId('msgrText').value = '';
          }
          send.disabled = false;
        })
        .catch(function (err) {
          note((err && err.message) || 'That did not send.');
          send.disabled = false;
        });
    });
  }


  /**
   * The bar follows the sign-in card.
   *
   * SHOWN WHILE SOMEBODY IS SIGNED OUT, hidden the moment they are in.
   * The signed-in widget is a different thing - a thread list, a
   * conversation, an unread count - and none of it is built yet, so
   * leaving the bar up after a sign-in would offer a message box that
   * posts to the sign-in endpoint and lands in the inbox marked
   * unverified. Better no bar than a wrong one.
   *
   * WATCHED RATHER THAN SET ONCE. Every page hides and shows #signinCard
   * as people sign in and out without reloading, and a bar decided at
   * load would be wrong from the first sign-out onwards.
   */
  function follow() {
    var card = byId('signinCard');
    var shell = byId('msgr');
    if (!shell) return;

    var sync = function () {
      var signedOut = Boolean(card) && !card.hidden;
      shell.hidden = !signedOut;
      if (!signedOut) openPanel(false);
    };

    sync();
    if (card && window.MutationObserver) {
      new MutationObserver(sync).observe(
        card, { attributes: true, attributeFilter: ['hidden'] });
    }
  }


  function build() {
    if (byId('msgr')) return;

    var shell = document.createElement('div');
    shell.className = 'msgr';
    shell.id = 'msgr';
    shell.hidden = true;
    shell.innerHTML = barHtml();
    document.body.appendChild(shell);

    var bar = byId('msgrBar');
    if (bar) {
      bar.addEventListener('click', function () {
        openPanel(byId('msgrPanel').hidden);
      });
    }
    var close = byId('msgrClose');
    if (close) {
      close.addEventListener('click', function () { openPanel(false); });
    }

    wireCompose();
    follow();
  }


  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }

  /*
    paintFaq is exposed for the browser suite, which hands it a question
    with markup in it to prove it is escaped. The FAQ is edited in a
    spreadsheet and shown on a page anybody can reach without signing in,
    so "a question is text, not markup" is worth holding in place - and
    with real questions, which contain no angle brackets, taking the
    escaping out changes nothing anybody can see.
  */
  window.easMessenger = { open: openPanel, loadFaq: loadFaq,
                          paintFaq: paintFaq };
}());
