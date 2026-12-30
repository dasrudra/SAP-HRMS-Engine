/*
  THE MESSENGER BAR - signed in and signed out.
  ===========================================================================

  Ported from the msgr block of src/Index.html and from loadMessenger,
  showQueryList, showQuery, paintThread, sendFromMessenger, pollMessenger,
  openMessenger, msgrUnread and paintFaq in src/App.html.

  ---------------------------------------------------------------------------
  WHAT THIS IS FOR
  ---------------------------------------------------------------------------

  Index.html: it "is the only way an ordinary viewer can reach the team:
  they have no Help & FAQ screen, because that screen is the team's inbox."

  And on the sign-in page it is more than that - it is the only way anybody
  reaches the team AT ALL. Somebody who has forgotten their password cannot
  sign in to ask why they cannot sign in.

  ---------------------------------------------------------------------------
  TWO DIFFERENT THINGS WEARING THE SAME COAT
  ---------------------------------------------------------------------------

  Index.html says it plainly: "Signed in, this is a conversation - their
  messages and the team's replies, one thread, going back as far as it goes.
  On the sign-in page nobody is signed in, so there is no conversation to
  show and no way to show a reply; it collects an employee ID and one
  message, and says so plainly rather than implying an answer will appear
  here."

                     SIGNED OUT              SIGNED IN
    reads            /api/faq                /api/messages/boot
    shows            the FAQ, one box        the FAQ, every query of theirs
    asks for         name AND employee ID    a name only until the account
                                             has one; never an ID, which
                                             comes from the token
    subject box      no - nowhere to put it  yes, on a NEW query only
    paperclip        no                      yes
    sends to         /api/messages/signin    /api/messages/send
    a reply          cannot come back here   arrives in the thread

  The employee ID box is the sharp edge. Signed in there is deliberately no
  field for it, so a message cannot be sent in somebody else's name - the
  server takes it from the session. Signed out both halves are only what
  somebody typed, which is what the UNVERIFIED mark on the inbox card is
  about.

  ---------------------------------------------------------------------------
  WHY IT IS ABOVE THE SIGN-IN SCREEN
  ---------------------------------------------------------------------------

  app.css says why it had to be:

      "ABOVE THE SIGN-IN SCREEN, WHICH IS z-index 200 AND COVERS THE
       VIEWPORT. At 60 this bar was perfectly correct and completely
       invisible on the one screen it matters most on - the person who
       cannot sign in is the person it was put there for."

  All of that styling was ported months ago. Only the markup was missing.
*/
(function () {
  'use strict';

  /* How often it asks whether there is anything new, open and shut. */
  var LOOK_MS = 3000;
  var LOOK_SHUT_MS = 15000;
  /* CHAT_MAX_IMAGE / CHAT_MAX_IMAGES in api/messenger-write.js. */
  var SHOT_MAX = 3 * 1024 * 1024;
  var SHOT_MAX_N = 3;

  var SIGNED_IN = false;
  var FAQ_LOADED = false;
  var NAME_ON_ACCOUNT = false;
  var THREADS = [];
  var OPEN_ID = '';
  var PICKED = [];
  var TIMER = null;
  var STAMP = null;           // what the messages here were read at

  function byId(id) { return document.getElementById(id); }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function show(id, on) { var el = byId(id); if (el) el.hidden = !on; }
  function note(text) { var el = byId('msgrNote'); if (el) el.textContent = text || ''; }

  function token() {
    try { return sessionStorage.getItem('easToken') || ''; }
    catch (e) { return ''; }
  }

  /** An ISO timestamp as something a person reads. */
  function whenText(iso) {
    if (!iso) return '';
    var at = new Date(iso);
    if (isNaN(at.getTime())) return String(iso);
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return at.getFullYear() + '-' + pad(at.getMonth() + 1) + '-' +
           pad(at.getDate()) + ' ' + pad(at.getHours()) + ':' +
           pad(at.getMinutes());
  }

  /** Who signed a team line. Both shapes, as help.html reads them. */
  function byline(m) {
    if (m.by) return m.by;
    if (!m.author && !m.authorName) return '';
    return m.authorName ? m.authorName + ' (' + m.author + ')' : m.author;
  }


  function barHtml() {
    return (
      '<button class="msgr-bar" id="msgrBar" type="button" ' +
        'aria-expanded="false" aria-controls="msgrPanel">' +
        /*
          The mark is drawn by the stylesheet as a background image rather
          than an <img> here, so it travels inside the page and needs
          nothing hosted anywhere.
        */
        '<span class="msgr-bar-icon" role="img" aria-label="Messages"></span>' +
        '<span class="msgr-bar-label" id="msgrBarLabel">Messages</span>' +
        '<span class="msgr-dot" id="msgrDot" hidden aria-label="unread"></span>' +
        '<span class="msgr-chevron" aria-hidden="true">' +
          '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" ' +
            'stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
            'stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/>' +
          '</svg>' +
        '</span>' +
      '</button>' +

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
          TWO VIEWS IN ONE PANEL, like the team's inbox on the Help screen.
          The list is what opens first: one row per query, so somebody with
          four running conversations can see which one has been answered.

          "It used to be a single endless thread - every question anybody
          ever asked, in one run, with no way to tell where one ended and
          the next began."
        */
        '<div class="msgr-list" id="msgrList"></div>' +

        '<div class="msgr-one" id="msgrOne" hidden>' +
          '<button type="button" class="msgr-back" id="msgrBack">' +
            '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" ' +
              'stroke="currentColor" stroke-width="2.4" stroke-linecap="round" ' +
              'stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/>' +
            '</svg>' +
            '<span id="msgrOneTitle">All queries</span>' +
          '</button>' +
          '<div class="msgr-thread" id="msgrThread"></div>' +
        '</div>' +

        '<form class="msgr-compose" id="msgrCompose">' +
          '<div class="msgr-who">' +
            /*
              WHAT YOU ARE CALLED, NOT WHO YOU ARE. The name is a courtesy -
              an employee ID is a poor thing to open a reply with - and it
              is never identification.

              Asked only while the account has no name on it. Everybody
              signing up from now on gives one on the card where they
              choose a password; what is typed here is written onto their
              account rather than onto the message, so they are not asked
              again tomorrow.
            */
            '<label class="msgr-field" id="msgrNameWrap">' +
              '<span>Your name</span>' +
              '<input type="text" id="msgrName" maxlength="60" ' +
                'autocomplete="name" placeholder="What to call you">' +
            '</label>' +
            /*
              ONLY ON THE SIGN-IN PAGE, where there is no session to take
              an ID from. Signed in there is deliberately no field for it,
              so a message cannot be sent in somebody else's name.
            */
            '<label class="msgr-field" id="msgrIdWrap" hidden>' +
              '<span>Employee ID</span>' +
              '<input type="text" id="msgrId" maxlength="40" ' +
                'autocomplete="username" ' +
                'placeholder="The ID you sign in with">' +
            '</label>' +
            /*
              Beside the name rather than under it: both are short, the
              panel is 352px wide, and every stacked label pushes the
              message box further down it. Only on a NEW query - a reply
              belongs to the subject it is already under.
            */
            '<label class="msgr-field" id="msgrSubjectWrap" hidden>' +
              '<span>Subject <i>optional</i></span>' +
              '<input type="text" id="msgrSubject" maxlength="80" ' +
                'placeholder="What it is about">' +
            '</label>' +
          '</div>' +

          /*
            PICKED SCREENSHOTS, ABOVE THE BOX. Shown before sending and not
            after, "because the moment to notice you attached the wrong
            window is while you can still take it off".
          */
          '<div class="msgr-shots" id="msgrShots"></div>' +

          '<div class="msgr-compose-row">' +
            /*
              A paperclip, not a visible file input: browsers style that
              control themselves and will not be talked out of it, so the
              real input is hidden and the button presses it. `accept` is
              a hint to the picker and nothing more - the server checks
              the type again.
            */
            '<input type="file" id="msgrFiles" accept="image/*" multiple hidden>' +
            '<button type="button" class="msgr-clip" id="msgrClip" hidden ' +
              'aria-label="Attach a screenshot" title="Attach a screenshot">' +
              '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" ' +
                'stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
                'stroke-linejoin="round"><path d="M21.4 11.1l-8.5 8.5a5.5 5.5 ' +
                '0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 ' +
                '0 0 1-2.6-2.6l7.8-7.8"/></svg>' +
            '</button>' +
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


  // =======================================================================
  // THE FAQ
  // =======================================================================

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
   * The published questions, signed out, fetched once.
   *
   * ON FIRST OPEN AND NOT ON PAGE LOAD. Nobody sees the FAQ until they
   * press the bar, and most people never do - the sign-in page is a place
   * people pass through. Signed in it arrives with the boot instead, which
   * is one round trip for everything.
   */
  function loadFaq() {
    if (FAQ_LOADED || SIGNED_IN) return;
    FAQ_LOADED = true;
    fetch('/api/faq')
      .then(function (r) { return r.json(); })
      .then(function (j) { paintFaq((j && j.faq) || []); })
      .catch(function () {
        // Not worth an error over the whole panel - the message box
        // underneath still works, and that is what somebody came for.
        FAQ_LOADED = false;
        paintFaq([]);
      });
  }


  // =======================================================================
  // THE CONVERSATIONS
  // =======================================================================

  /** The unread dot on the collapsed bar. */
  function unread(n) {
    var dot = byId('msgrDot');
    if (dot) dot.hidden = !(Number(n) > 0);
  }


  /**
   * One run of messages as chat bubbles.
   *
   * "us" here is the person reading, so their own lines sit on the right.
   * The Help screen passes the other way round, because there the team is
   * reading its own inbox - one function served both with the same answer
   * once, and people saw their own words arriving from the other side of
   * their own screen.
   */
  function bubbles(messages) {
    return messages.map(function (m) {
      var mine = m.side !== 'TEAM';
      var by = mine ? '' : (byline(m) ? escapeHtml(byline(m)) + ' \u00b7 ' : '');

      var shots = (m.files || []).map(function (f) {
        return '<span class="bubble-shot" data-shot-msg="' +
          escapeHtml(m.id) + '" data-shot-id="' + escapeHtml(f.id) +
          '" title="' + escapeHtml(f.name) + '">' +
          escapeHtml(f.name) + '</span>';
      }).join('');

      return '<div class="bubble bubble-' + (mine ? 'mine' : 'theirs') + '">' +
               '<p>' + escapeHtml(m.text) + '</p>' +
               (shots ? '<span class="bubble-shots">' + shots + '</span>' : '') +
               '<time>' + by + escapeHtml(whenText(m.at)) + '</time>' +
             '</div>';
    }).join('');
  }


  /**
   * Fetches the images on a message and puts them in the bubble.
   *
   * One call per image, on demand. The endpoint checks who is asking
   * before it hands over a byte, and an <img src> cannot carry the bearer
   * token that check is based on. Marked as it goes, so the poll's redraw
   * does not ask twice.
   */
  function wireShots(root) {
    (root || document).querySelectorAll('.bubble-shot[data-shot-id]')
      .forEach(function (slot) {
        if (slot.dataset.asked) return;
        slot.dataset.asked = '1';

        fetch('/api/chat/image?message=' +
              encodeURIComponent(slot.getAttribute('data-shot-msg') || '') +
              '&file=' + encodeURIComponent(slot.getAttribute('data-shot-id') || ''),
              { headers: { Authorization: 'Bearer ' + token() } })
          .then(function (r) { return r.json(); })
          .then(function (got) {
            if (!got || !got.ok) {
              slot.textContent = (got && got.message) || 'Image unavailable.';
              slot.classList.add('is-gone');
              return;
            }
            var img = document.createElement('img');
            img.src = got.uri;
            img.alt = got.name || 'Screenshot';
            img.loading = 'lazy';
            slot.textContent = '';
            slot.appendChild(img);
            slot.classList.add('is-ready');
            slot.addEventListener('click', function () {
              var w = window.open();
              if (!w) return;
              w.document.title = got.name || 'Screenshot';
              var full = w.document.createElement('img');
              full.src = got.uri;
              full.alt = got.name || 'Screenshot';
              full.style.maxWidth = '100%';
              w.document.body.style.margin = '0';
              w.document.body.style.background = '#111';
              w.document.body.appendChild(full);
            });
          })
          .catch(function () {
            slot.textContent = 'Image unavailable.';
            slot.classList.add('is-gone');
          });
      });
  }


  function scrollThread() {
    var box = byId('msgrThread');
    if (box) box.scrollTop = box.scrollHeight;
  }


  /**
   * The list of this person's queries - the panel's front page.
   *
   * Signed out there is nothing to list: no session, no identity, nothing
   * of anybody's to show. That state gets the compose box and the honest
   * note about where a reply can and cannot go.
   */
  function showList() {
    OPEN_ID = '';
    show('msgrOne', false);
    show('msgrList', true);

    // A subject belongs to a new query, so it is here and not in a reply.
    show('msgrSubjectWrap', SIGNED_IN);
    var box = byId('msgrText');
    if (box) {
      box.placeholder = SIGNED_IN ? 'Ask something new\u2026'
                                  : 'Write a message\u2026';
    }

    var list = byId('msgrList');
    if (!list) return;

    if (!SIGNED_IN) {
      /*
        Index.html says this state should "say so plainly rather than
        implying an answer will appear here". The original says it in the
        note AFTER sending; said here instead, it is read by somebody
        deciding whether to write at all - and it fills the space that
        otherwise reads as a panel that failed to load.
      */
      list.innerHTML = '<p class="msgr-empty">You are not signed in, so ' +
        'there is no conversation here. Leave your employee ID and a ' +
        'message and the EAS team will contact you directly - the reply ' +
        'cannot come back to this box.</p>';
      return;
    }

    if (!THREADS.length) {
      list.innerHTML = '<p class="msgr-empty">Nothing yet. Ask us anything ' +
        'about the dashboard or your login - each question gets its own ' +
        'conversation here.</p>';
      return;
    }

    list.innerHTML = THREADS.map(function (t) {
      var all = t.messages || [];
      var last = all[all.length - 1];
      var peek = last ? last.text : '';
      // Who said the last thing, so a list of four queries says which the
      // team has come back on without opening any of them.
      var from = !last ? ''
        : last.side === 'TEAM'
          ? '<span class="msgr-q-by">' + escapeHtml(byline(last) || 'EAS team') +
            '</span> '
          : '<span class="msgr-q-by">You</span> ';

      return '<button type="button" class="msgr-q' +
               (t.unread ? ' is-unread' : '') +
               '" data-query="' + escapeHtml(t.id) + '">' +
          '<span class="msgr-q-head">' +
            '<span class="msgr-q-topic">' +
              escapeHtml(t.topic || 'Query') + '</span>' +
            (t.unread ? '<span class="msgr-q-dot" aria-label="unread"></span>'
                      : '') +
            '<span class="msgr-q-when">' + escapeHtml(whenText(t.lastAt)) +
              '</span>' +
          '</span>' +
          '<span class="msgr-q-peek">' + from + escapeHtml(peek) + '</span>' +
        '</button>';
    }).join('');

    list.querySelectorAll('[data-query]').forEach(function (row) {
      row.addEventListener('click', function () {
        showOne(row.getAttribute('data-query'));
      });
    });
  }


  /** One conversation, with a way back. */
  function showOne(id) {
    var thread = THREADS.filter(function (t) { return t.id === id; })[0];
    if (!thread) return showList();

    OPEN_ID = id;
    show('msgrList', false);
    show('msgrOne', true);

    var title = byId('msgrOneTitle');
    if (title) title.textContent = thread.topic || 'Query';

    // A reply belongs to the subject it sits under, so the subject box goes.
    show('msgrSubjectWrap', false);
    var box = byId('msgrText');
    if (box) box.placeholder = 'Reply\u2026';

    paintThread(thread.messages || []);
    scrollThread();

    /*
      OPENING IT IS READING IT - but only the one that was opened. Clearing
      every dot when the panel opens would hide a reply nobody has looked
      at yet, which is why this is here and not in openPanel.
    */
    if (thread.unread) markRead(thread);
  }


  function markRead(thread) {
    fetch('/api/messages/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
                 Authorization: 'Bearer ' + token() },
      body: JSON.stringify({ thread_id: thread.id })
    }).catch(function () { /* the dot comes back on the next poll */ });
    thread.unread = 0;
    unread(THREADS.reduce(function (n, t) { return n + (t.unread || 0); }, 0));
  }


  function paintThread(messages) {
    var box = byId('msgrThread');
    if (!box) return;
    box.innerHTML = messages.length ? bubbles(messages) : '';
    wireShots(box);
  }


  // =======================================================================
  // WHAT IS PICKED BUT NOT YET SENT
  // =======================================================================

  function readImage(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('could not be read')); };
      reader.onload = function () {
        var text = String(reader.result || '');
        var comma = text.indexOf(',');
        resolve({ name: file.name || 'screenshot.png',
                  mime: file.type || 'image/png',
                  data: comma === -1 ? '' : text.slice(comma + 1) });
      };
      reader.readAsDataURL(file);
    });
  }


  function drawShots() {
    var tray = byId('msgrShots');
    if (!tray) return;
    tray.innerHTML = PICKED.map(function (f, i) {
      return '<span class="shot-chip">' +
        '<img src="data:' + escapeHtml(f.mime) + ';base64,' +
          escapeHtml(f.data) + '" alt="">' +
        '<span>' + escapeHtml(f.name) + '</span>' +
        '<button type="button" class="shot-x" data-shot-at="' + i + '" ' +
          'aria-label="Take off ' + escapeHtml(f.name) + '">\u00d7</button>' +
      '</span>';
    }).join('');

    tray.querySelectorAll('[data-shot-at]').forEach(function (x) {
      x.addEventListener('click', function () {
        PICKED.splice(Number(x.getAttribute('data-shot-at')), 1);
        drawShots();
      });
    });
  }


  function wireClip() {
    var clip = byId('msgrClip');
    var input = byId('msgrFiles');
    if (!clip || !input) return;

    clip.addEventListener('click', function () { input.click(); });

    input.addEventListener('change', async function () {
      var chosen = Array.prototype.slice.call(input.files || []);
      // Emptied straight away, so picking the same file twice in a row
      // still fires a change event the second time.
      input.value = '';
      if (!chosen.length) return;

      var refused = [];
      for (var i = 0; i < chosen.length; i++) {
        var file = chosen[i];
        if (PICKED.length >= SHOT_MAX_N) {
          refused.push(file.name + ' (only ' + SHOT_MAX_N + ' at a time)');
          continue;
        }
        if (!/^image\//i.test(file.type || '')) {
          refused.push(file.name + ' (not a picture)');
          continue;
        }
        if (file.size > SHOT_MAX) {
          refused.push(file.name + ' (over 3 MB)');
          continue;
        }
        try { PICKED.push(await readImage(file)); }
        catch (e) { refused.push(file.name + ' (could not be read)'); }
      }

      drawShots();
      // Said once, listing them: a dialog per refused file is how somebody
      // who dragged in a folder gets six dialogs.
      if (refused.length) note(refused.join('; '));
    });
  }


  // =======================================================================
  // SENDING
  // =======================================================================

  function sendSignedOut(send) {
    var body = {
      employee_id: (byId('msgrId').value || '').trim(),
      name: (byId('msgrName').value || '').trim(),
      text: byId('msgrText').value || ''
    };

    return fetch('/api/messages/signin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
      .then(function (r) { return r.json(); })
      .then(function (out) {
        /*
          THE SERVER'S OWN SENTENCE, including "the reply cannot come back
          to this box, because you are not signed in". A cheerful one of
          ours would leave somebody waiting for an answer.
        */
        note((out && out.message) ||
             (out && out.ok ? 'Sent to the EAS team.' : 'That did not send.'));
        if (out && out.ok) byId('msgrText').value = '';
        send.disabled = false;
      });
  }


  function sendSignedIn(send) {
    var body = {
      thread_id: OPEN_ID,
      topic: OPEN_ID ? '' : (byId('msgrSubject').value || '').trim(),
      text: byId('msgrText').value || '',
      name: (byId('msgrName').value || '').trim(),
      images: PICKED
    };

    return fetch('/api/messages/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
                 Authorization: 'Bearer ' + token() },
      body: JSON.stringify(body)
    })
      .then(function (r) { return r.json(); })
      .then(function (out) {
        if (!out || out.ok !== true) {
          note((out && out.message) || 'That did not send.');
          send.disabled = false;
          return;
        }

        note(out.message && out.message !== 'Sent.' ? out.message : '');
        byId('msgrText').value = '';
        byId('msgrSubject').value = '';
        PICKED = [];
        drawShots();

        /*
          THE NAME BOX GOES ONCE THE ACCOUNT HAS ONE. The server writes
          what was typed onto the account, and says whether it is there -
          so a box that keeps asking for something already answered is
          how the same person ends up stored three different ways.
        */
        if (out.nameOnAccount) {
          NAME_ON_ACCOUNT = true;
          show('msgrNameWrap', false);
        }

        /*
          RE-READ RATHER THAN SPLICED IN BY HAND. The server decided the
          id, the timestamp and the thread; a local copy that differs in
          any of those is a panel that disagrees with itself on the next
          poll. The thread it landed in is opened, which is also the one
          the reply will come back to.
        */
        var into = out.threadId || OPEN_ID;
        return refresh().then(function () {
          if (into && THREADS.some(function (t) { return t.id === into; })) {
            showOne(into);
          } else {
            showList();
          }
          send.disabled = false;
        });
      });
  }


  function wireCompose() {
    var form = byId('msgrCompose');
    if (!form) return;

    var go = function () {
      var send = byId('msgrSend');
      if (!send || send.disabled) return;
      note('');
      send.disabled = true;
      var done = SIGNED_IN ? sendSignedIn(send) : sendSignedOut(send);
      done.catch(function (err) {
        note((err && err.message) || 'That did not send.');
        send.disabled = false;
      });
    };

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      go();
    });

    /*
      Enter sends, Shift+Enter makes a new line - what every messenger
      does, and what fingers expect before they have thought about it.
    */
    var text = byId('msgrText');
    if (text) {
      text.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(); }
      });
      text.addEventListener('input', function () {
        text.style.height = 'auto';
        text.style.height = Math.min(text.scrollHeight, 140) + 'px';
      });
    }
  }


  // =======================================================================
  // LOADING AND POLLING
  // =======================================================================

  /** Everything the panel needs, in one round trip. */
  function refresh() {
    return fetch('/api/messages/boot',
                 { headers: { Authorization: 'Bearer ' + token() } })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || j.ok !== true) return;
        STAMP = j.stamp;
        paintFaq(j.faq || []);
        THREADS = j.threads || [];
        NAME_ON_ACCOUNT = Boolean(j.nameOnAccount);
        unread(Number(j.unread) || 0);

        var name = byId('msgrName');
        if (name && !name.value) name.value = j.name || '';
        show('msgrNameWrap', !NAME_ON_ACCOUNT);
        show('msgrIdWrap', false);
        show('msgrClip', true);
      });
  }


  /** The messages again, onto whatever is showing. */
  function poll() {
    if (!SIGNED_IN) return;
    refresh().then(function () {
      if (OPEN_ID) {
        var still = THREADS.filter(function (t) { return t.id === OPEN_ID; })[0];
        if (still) {
          paintThread(still.messages || []);
          if (still.unread && !byId('msgrPanel').hidden) {
            scrollThread();
            markRead(still);
          }
          return;
        }
      }
      showList();
    }).catch(function () { /* the next look tries again */ });
  }


  /**
   * Whether anything has been written, and only then the messages. Shut, it is
   * for the dot. A tab nobody is looking at waits until somebody is.
   */
  function look() {
    if (!SIGNED_IN || document.hidden || STAMP === null) return;
    fetch('/api/messages/stamp',
          { headers: { Authorization: 'Bearer ' + token() } })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.ok === true && j.stamp !== STAMP) poll();
      })
      .catch(function () { /* the next look tries again */ });
  }

  function watch(open) {
    if (TIMER) { clearInterval(TIMER); TIMER = null; }
    if (SIGNED_IN) TIMER = setInterval(look, open ? LOOK_MS : LOOK_SHUT_MS);
  }


  function openPanel(on) {
    var bar = byId('msgrBar');
    var panel = byId('msgrPanel');
    var shell = byId('msgr');
    if (!bar || !panel) return;
    panel.hidden = !on;
    bar.setAttribute('aria-expanded', on ? 'true' : 'false');

    /*
      RE-CLAMPED THE MOMENT IT OPENS, because the panel grows UPWARD out
      of the pill and the pill can now be anywhere.

      Dragged near the top of the window, there is no room above it: the
      panel opens off the top of the screen and its close button goes
      with it, so the only way out is a reload. Found by a test that
      dragged the head to the top left corner and then could not click
      Close.

      clampDock measures the whole dock, and with the panel showing that
      is the panel's height too - so one call here pulls it down far
      enough to fit. Collapsing again leaves it where the person put it.
    */
    if (on && shell) clampDock(shell);
    /*
      AND THE PILL GOES WHILE THE PANEL IS UP. openMessenger in App.html
      toggles this class and app.css already has the rule it drives -
      `.msgr.is-open .msgr-bar { display: none }`. Missing it left the
      collapsed pill floating above the open panel, which is what it
      looked like: two of the same thing.
    */
    if (shell) shell.classList.toggle('is-open', Boolean(on));

    watch(on);
    if (!on) return;
    look();

    loadFaq();
    var box = byId('msgrText');
    if (box) box.focus();
    scrollThread();
  }


  /**
   * Which of the two panels this is.
   *
   * WATCHED RATHER THAN SET ONCE. Every page hides and shows #signinCard
   * as people sign in and out without reloading, and a panel decided at
   * load would be wrong from the first sign-out onwards.
   */
  function follow() {
    document.addEventListener('visibilitychange', look);
    var card = byId('signinCard');
    var shell = byId('msgr');
    if (!shell) return;

    var sync = function () {
      /*
        A TOKEN AS WELL AS A HIDDEN CARD.

        #signinCard starts hidden in the markup of every page and is only
        shown once that page has looked at its stored token - so for the
        first moment of every page load "the card is hidden" is true and
        means nothing. Reading it alone, this asked /api/messages/boot
        before there was a token to send and got a 401 on every single
        page view.
      */
      var nowIn = Boolean(card) && card.hidden && Boolean(token());
      if (nowIn === SIGNED_IN && shell.hidden === false) return;

      SIGNED_IN = nowIn;
      shell.hidden = false;
      OPEN_ID = '';
      PICKED = [];
      drawShots();
      note('');

      if (SIGNED_IN) {
        show('msgrIdWrap', false);
        show('msgrClip', true);
        refresh().then(showList).catch(function () { showList(); });
        watch(!byId('msgrPanel').hidden);
      } else {
        /*
          BACK TO THE SIGN-IN PANEL, AND EMPTIED. Somebody else may be in
          front of this screen now - leaving the last person's queries in
          a panel on the sign-in page would be showing them to whoever
          signs in next.
        */
        THREADS = [];
        STAMP = null;
        FAQ_LOADED = false;
        NAME_ON_ACCOUNT = false;
        unread(0);
        openPanel(false);
        /*
          AND THE CONVERSATION ITSELF, EMPTIED AND NOT JUST HIDDEN.

          showList() puts #msgrOne away, which is enough while somebody is
          moving between their own queries - but hidden is not gone, and
          after a sign-out the last person's thread was still sitting in
          the page for whoever opened the panel next. Found by the check
          that says so, which only caught it because it counted the
          bubbles rather than asking whether the view was visible.
        */
        var thread = byId('msgrThread');
        if (thread) thread.innerHTML = '';
        var list = byId('msgrList');
        if (list) list.innerHTML = '';
        show('msgrIdWrap', true);
        show('msgrNameWrap', true);
        show('msgrClip', false);
        /*
          EMPTIED, NOT PAINTED WITH THE EMPTY STATE. paintFaq([]) writes
          "Nothing published yet", which would be the panel answering a
          question nobody has asked - the signed-out FAQ is not fetched
          until somebody opens the bar, and saying nothing is published
          before looking is worse than saying nothing at all.
        */
        var faq = byId('msgrFaq');
        if (faq) faq.innerHTML = '';
        var name = byId('msgrName');
        if (name) name.value = '';
        showList();
      }
    };

    sync();
    if (card && window.MutationObserver) {
      new MutationObserver(sync).observe(
        card, { attributes: true, attributeFilter: ['hidden'] });
    }
  }


  /*
    =========================================================================
    THE CHAT HEAD MOVES
    =========================================================================

    It is fixed to the bottom right, which is the right place for it until
    something it is sitting on top of matters more - and on the Annual
    Leave screen it sits exactly over the Delete and Undo buttons of the
    last row in the ledger. Scrolling does not help: it is fixed, so it
    follows.

    So it is draggable, the way the Messenger bubble and Assistive Touch
    are. Grab the pill, put it somewhere else, and it stays there - across
    pages and across sessions.

    DRAGGED BY ITS OFFSETS, NOT BY left AND top. The dock is anchored
    right and bottom so the panel grows upward out of the pill and stays
    glued to the corner. Switching to left/top to move it would re-anchor
    the whole thing and the panel would open downwards off the screen.
    Moving `right` and `bottom` instead keeps the layout exactly as it is.

    A DRAG IS NOT A CLICK. Without this, letting go after moving it opens
    the panel, every time. Four pixels of movement is the line: below
    that it is a click with a shaky hand, above it the click that follows
    is swallowed.
  */
  var DRAG_KEY = 'easMsgrPos';
  var DRAG_MIN = 4;

  function clampDock(shell) {
    var box = shell.getBoundingClientRect();
    var maxRight = Math.max(0, window.innerWidth - box.width);
    var maxBottom = Math.max(0, window.innerHeight - box.height);
    var right = parseFloat(shell.style.right);
    var bottom = parseFloat(shell.style.bottom);
    if (!isFinite(right) || !isFinite(bottom)) return;
    shell.style.right = Math.min(Math.max(0, right), maxRight) + 'px';
    shell.style.bottom = Math.min(Math.max(0, bottom), maxBottom) + 'px';
  }

  function makeDraggable(shell, handle) {
    if (!shell || !handle) return;

    /* where it was left last time */
    try {
      var saved = JSON.parse(window.localStorage.getItem(DRAG_KEY) || 'null');
      if (saved && isFinite(saved.right) && isFinite(saved.bottom)) {
        shell.style.right = saved.right + 'px';
        shell.style.bottom = saved.bottom + 'px';
        clampDock(shell);
      }
    } catch (err) { /* private window, or somebody cleared it */ }

    handle.style.touchAction = 'none';

    var from = null;
    var moved = false;

    handle.addEventListener('pointerdown', function (e) {
      /* the left button, or a finger - not a right-click menu */
      if (e.button !== undefined && e.button !== 0) return;
      var box = shell.getBoundingClientRect();
      from = {
        x: e.clientX,
        y: e.clientY,
        right: window.innerWidth - box.right,
        bottom: window.innerHeight - box.bottom
      };
      moved = false;
      handle.setPointerCapture(e.pointerId);
    });

    handle.addEventListener('pointermove', function (e) {
      if (!from) return;
      var dx = e.clientX - from.x;
      var dy = e.clientY - from.y;
      if (!moved && Math.abs(dx) < DRAG_MIN && Math.abs(dy) < DRAG_MIN) return;
      moved = true;
      shell.style.right = (from.right - dx) + 'px';
      shell.style.bottom = (from.bottom - dy) + 'px';
      clampDock(shell);
      e.preventDefault();
    });

    function letGo(e) {
      if (!from) return;
      from = null;
      try { handle.releasePointerCapture(e.pointerId); } catch (err) { /* gone */ }
      if (!moved) return;
      clampDock(shell);
      try {
        window.localStorage.setItem(DRAG_KEY, JSON.stringify({
          right: parseFloat(shell.style.right),
          bottom: parseFloat(shell.style.bottom)
        }));
      } catch (err) { /* nothing to do about it */ }
    }

    handle.addEventListener('pointerup', letGo);
    handle.addEventListener('pointercancel', letGo);

    /* the click that follows a drag, swallowed before it opens the panel */
    handle.addEventListener('click', function (e) {
      if (!moved) return;
      moved = false;
      e.stopImmediatePropagation();
      e.preventDefault();
    }, true);

    /*
      A SMALLER WINDOW MUST NOT STRAND IT. Dragged to the far left on a
      wide screen and then opened on a laptop, it would otherwise sit
      off the edge with no way to reach it.
    */
    window.addEventListener('resize', function () { clampDock(shell); });
  }


  function build() {
    if (byId('msgr')) return;

    var shell = document.createElement('div');
    shell.className = 'msgr';
    shell.id = 'msgr';
    shell.hidden = true;
    shell.innerHTML = barHtml();
    document.body.appendChild(shell);

    byId('msgrBar').addEventListener('click', function () {
      openPanel(byId('msgrPanel').hidden);
    });

    makeDraggable(shell, byId('msgrBar'));
    byId('msgrClose').addEventListener('click', function (e) {
      e.stopPropagation();
      openPanel(false);
    });
    byId('msgrBack').addEventListener('click', showList);

    wireClip();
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
  window.easMessenger = {
    open: openPanel, loadFaq: loadFaq, paintFaq: paintFaq,
    refresh: refresh, showList: showList, showOne: showOne,
    threads: function () { return THREADS; },
    signedIn: function () { return SIGNED_IN; }
  };
}());
