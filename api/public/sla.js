/*
  THE SLA BUTTON - what EAS does, and what it has committed to.
  ===========================================================================

  Ported from the sla-fab and sla-sheet blocks of src/Index.html, and from
  slaMenuOpen, openSlaSheet, closeSlaSheet, serviceLevelsHtml, slaTableHtml
  and renderServiceLayers in src/App.html.

  ---------------------------------------------------------------------------
  WHAT IT IS
  ---------------------------------------------------------------------------

  Index.html: "A round button that floats over every screen, in the pattern
  people already know from Grammarly's bubble and the iPhone's accessibility
  button: always reachable, never part of the page under it."

  It is a disclosure, not a menu bar: pressing it reveals two choices and
  pressing either opens a sheet. Both choices are real buttons with real
  labels rather than icons, "because 'Service levels' and 'SLA' are not
  things an icon can say".

  OPPOSITE CORNER FROM MESSAGES, which is not a style choice. Both are
  floating circles over the same scroll area; in the same corner one would
  cover the other, and the one underneath would be unreachable at exactly
  the moment somebody wanted it. app.css puts this one bottom-left and the
  messenger bottom-right.

  ---------------------------------------------------------------------------
  SIGNED IN ONLY
  ---------------------------------------------------------------------------

  App.html hides this on sign-out and gives the reason: these are internal
  documents, and "leaving it over the sign-in card would hand them to
  somebody who has just been locked out". /api/service requires a token for
  the same reason - a signed agreement between two companies is not
  something to serve to anybody who asks.

  So this is the mirror of messenger.js, which shows only while somebody is
  signed OUT. Between them the two corners are occupied in both states and
  never at the same time.

  ---------------------------------------------------------------------------
  IT ALSO FILLS THE HOME PAGE'S LAST CARD
  ---------------------------------------------------------------------------

  The Service layers card on the portal's front page has been an empty box
  since the port began: portal.html draws the frame and says it is "drawn by
  renderServiceLayers() in App.html", which was never ported. It wants the
  same three layers this button already has, so it is filled from the same
  answer rather than fetched again.

  The layers are not typed anywhere. Each KPI carries the layer it answers
  for, and api/service-levels.js groups them - so the card "cannot drift
  from the engine behind it".
*/
(function () {
  'use strict';

  var DATA = null;
  var returnFocus = null;

  function byId(id) { return document.getElementById(id); }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }


  function fabHtml() {
    return (
      '<div class="sla-menu" id="slaMenu" hidden>' +
        '<button class="sla-choice" type="button" data-sheet="levels">' +
          '<span class="sla-choice-no">1</span>Service levels' +
        '</button>' +
        '<button class="sla-choice" type="button" data-sheet="sla">' +
          '<span class="sla-choice-no">2</span>SLA' +
        '</button>' +
      '</div>' +
      '<button class="sla-btn" id="slaBtn" type="button" aria-expanded="false" ' +
        'aria-controls="slaMenu" ' +
        'aria-label="Service levels and the Service Level Agreement" ' +
        'title="Service levels and the Service Level Agreement">' +
        /*
          The wordmark. Index.html: "The handshake artwork was tried here
          and taken out: at 54px the drawing reads as a smudge, where three
          letters stay legible."
        */
        '<span class="sla-btn-mark" aria-hidden="true">SLA</span>' +
      '</button>');
  }

  /*
    ONE SHEET FOR BOTH CHOICES, filled from whichever was pressed - "two
    near-identical overlays would have been two places to fix a focus trap
    or a scroll lock".
  */
  function sheetHtml() {
    return (
      '<div class="sla-sheet" role="dialog" aria-modal="true" ' +
        'aria-labelledby="slaSheetTitle">' +
        '<header class="sla-sheet-head">' +
          '<div>' +
            '<h2 id="slaSheetTitle"></h2>' +
            '<p class="sla-sheet-sub" id="slaSheetSub"></p>' +
          '</div>' +
          '<button class="sla-sheet-close" id="slaSheetClose" type="button" ' +
            'aria-label="Close">' +
            '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" ' +
              'stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
              'aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>' +
          '</button>' +
        '</header>' +
        '<div class="sla-sheet-body" id="slaSheetBody"></div>' +
      '</div>');
  }


  /** What EAS does at each level. */
  function serviceLevelsHtml() {
    var data = (DATA && DATA.levels) || {};
    var levels = data.levels || [];

    if (!levels.length) {
      return { title: 'Service levels', sub: '',
               html: '<p class="sla-empty">No service levels are ' +
                     'configured.</p>' };
    }

    var cards = levels.map(function (level, index) {
      var items = (level.items || []).map(function (item) {
        var sub = (item.sub || []).length
          ? '<ul class="lvl-sub">' + item.sub.map(function (line) {
              return '<li>' + escapeHtml(line) + '</li>';
            }).join('') + '</ul>'
          : '';
        return '<li>' + escapeHtml(item.text) + sub + '</li>';
      }).join('');

      return '<section class="lvl" data-level="' + (index + 1) + '">' +
        '<h3 class="lvl-head">' + escapeHtml(level.name) + '</h3>' +
        '<ul class="lvl-list">' + items + '</ul>' +
      '</section>';
    }).join('');

    return {
      title: 'Service levels',
      sub: data.intro || '',
      html: '<div class="lvl-grid">' + cards + '</div>'
    };
  }


  /** The agreement table, one block per layer. */
  function slaTableHtml() {
    var data = (DATA && DATA.sla) || {};
    var layers = data.layers || [];
    var cols = data.columns || {};

    if (!layers.length) {
      return { title: 'Service Level Agreement', sub: '',
               html: '<p class="sla-empty">No agreement is configured.</p>' };
    }

    /*
      One cell. The label is drawn alongside and hidden on wide screens,
      where the headings row above carries it instead - the same markup
      stacking differently rather than two layouts to keep in step.
    */
    var cell = function (label, value, extra) {
      return '<div' + (extra ? ' class="' + extra + '"' : '') + '>' +
        '<span class="sla-row-label">' + escapeHtml(label) + '</span>' +
        value + '</div>';
    };

    var blocks = layers.map(function (layer) {
      var head =
        '<div class="sla-row is-head">' +
          '<div>' + escapeHtml(cols.category || 'Category') + '</div>' +
          '<div>' + escapeHtml(cols.definition || 'Definition') + '</div>' +
          '<div>' + escapeHtml(cols.response || 'Initial response') + '</div>' +
          '<div>' + escapeHtml(cols.target || 'Target') + '</div>' +
        '</div>';

      var rows = (layer.rows || []).map(function (row) {
        var category = cell(cols.category || 'Category',
                            '<b>' + escapeHtml(row.category) + '</b>');
        var definition = cell(cols.definition || 'Definition',
                              escapeHtml(row.definition || ''));

        /*
          The signed table merges the last two cells on one row, so the
          page does too rather than printing the same sentence twice or
          inventing a response time the agreement does not give.
        */
        if (row.span) {
          return '<div class="sla-row">' + category + definition +
            cell(cols.target || 'Target', escapeHtml(row.target || ''),
                 'is-span') +
          '</div>';
        }

        return '<div class="sla-row">' + category + definition +
          cell(cols.response || 'Initial response',
               escapeHtml(row.response || '')) +
          cell(cols.target || 'Target', escapeHtml(row.target || '')) +
        '</div>';
      }).join('');

      return '<section class="sla-layer">' +
        '<div class="sla-layer-head">' +
          '<span class="sla-layer-no">' + escapeHtml(String(layer.layer)) +
            '</span>' +
          '<h3>' + escapeHtml(layer.title) + '</h3>' +
        '</div>' +
        '<div class="sla-rows">' + head + rows + '</div>' +
      '</section>';
    }).join('');

    return {
      title: 'Service Level Agreement',
      sub: data.intro || '',
      html: blocks
    };
  }


  /**
   * The three layers, on the Home page's last card.
   *
   * Only on the page that has the card; everywhere else this does nothing.
   */
  function renderLayers() {
    var host = byId('layerStack');
    if (!host) return;

    var list = (DATA && DATA.layers) || [];
    if (!list.length) {
      host.innerHTML = '<p class="ptile-foot">No KPI layers are configured.</p>';
      return;
    }

    host.innerHTML = list.map(function (layer) {
      var names = (layer.kpis || []).map(function (kpi) {
        /*
          INTERNAL is marked here as it is everywhere else. KPI 2 is not in
          the approved policy, and a front page listing it silently beside
          three that are would be the page overstating what is signed off.

          Its own tag rather than text glued onto the name: appended, it
          wrapped as 'Training Feedback -' on one line and 'internal' on
          the next, which reads as a second KPI.
        */
        return '<span class="layer-kpi">' + escapeHtml(kpi.name) + '</span>' +
               (kpi.policy ? '' : '<span class="layer-flag">internal</span>');
      }).join('');

      return '<div class="layer-row">' +
        '<span class="layer-no">' + escapeHtml(String(layer.layer)) + '</span>' +
        '<span class="layer-text">' +
          '<b>' + escapeHtml(layer.title) + '</b>' +
          '<span class="layer-kpis">' + names + '</span>' +
        '</span>' +
      '</div>';
    }).join('');
  }


  function menuOpen(on) {
    var menu = byId('slaMenu');
    var button = byId('slaBtn');
    if (!menu || !button) return;
    menu.hidden = !on;
    button.setAttribute('aria-expanded', on ? 'true' : 'false');
  }


  function openSheet(kind) {
    var wrap = byId('slaSheet');
    var body = byId('slaSheetBody');
    if (!wrap || !body) return;

    var drawn = kind === 'levels' ? serviceLevelsHtml() : slaTableHtml();
    byId('slaSheetTitle').textContent = drawn.title;
    byId('slaSheetSub').textContent = drawn.sub;
    body.innerHTML = drawn.html;
    body.scrollTop = 0;

    menuOpen(false);
    wrap.hidden = false;
    /*
      THE PAGE BEHIND A MODAL MUST NOT SCROLL WITH IT. Without this,
      spinning the wheel over the sheet scrolls the page underneath and
      the sheet appears to be stuck to something moving.
    */
    document.body.style.overflow = 'hidden';

    returnFocus = byId('slaBtn');
    var close = byId('slaSheetClose');
    if (close) close.focus();
  }


  function closeSheet() {
    var wrap = byId('slaSheet');
    if (!wrap || wrap.hidden) return;
    wrap.hidden = true;
    document.body.style.overflow = '';
    // Focus goes back to the button that opened it, which is where
    // somebody not using a mouse left off.
    if (returnFocus) { returnFocus.focus(); returnFocus = null; }
  }


  /**
   * Shown only while somebody is signed in - the mirror of messenger.js.
   *
   * Watched rather than set once, because every page signs in and out
   * without reloading.
   */
  function follow() {
    var card = byId('signinCard');
    var fab = byId('slaFab');
    if (!fab) return;

    var sync = function () {
      var signedIn = !card || card.hidden;
      fab.hidden = !signedIn;
      if (!signedIn) {
        /*
          Both are closed on the way out, not just hidden. App.html does
          the same: a sheet left open behind the sign-in card is an
          internal document sitting on screen for whoever is in front of
          it next.
        */
        closeSheet();
        menuOpen(false);
        return;
      }
      load();
    };

    sync();
    if (card && window.MutationObserver) {
      new MutationObserver(sync).observe(
        card, { attributes: true, attributeFilter: ['hidden'] });
    }
  }


  /**
   * The three constants, once per page.
   *
   * ON SIGN-IN RATHER THAN ON PAGE LOAD, because the endpoint needs a
   * token - and the Service layers card wants the same answer, so it is
   * filled from this rather than asking again.
   */
  function load() {
    if (DATA) { renderLayers(); return; }

    var token = '';
    try { token = sessionStorage.getItem('easToken') || ''; } catch (e) { token = ''; }
    if (!token) return;

    fetch('/api/service', { headers: { Authorization: 'Bearer ' + token } })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || j.ok !== true) return;
        DATA = j;
        renderLayers();
      })
      .catch(function () {
        /*
          A button that cannot read its own documents is worth less than
          no button, so it goes. The page behind it is unaffected.
        */
        var fab = byId('slaFab');
        if (fab) fab.hidden = true;
      });
  }


  function build() {
    if (byId('slaFab')) return;

    var fab = document.createElement('div');
    fab.className = 'sla-fab';
    fab.id = 'slaFab';
    fab.hidden = true;
    fab.innerHTML = fabHtml();
    document.body.appendChild(fab);

    var sheet = document.createElement('div');
    sheet.className = 'sla-sheet-wrap';
    sheet.id = 'slaSheet';
    sheet.hidden = true;
    sheet.innerHTML = sheetHtml();
    document.body.appendChild(sheet);

    byId('slaBtn').addEventListener('click', function () {
      menuOpen(byId('slaMenu').hidden);
    });
    fab.querySelectorAll('[data-sheet]').forEach(function (choice) {
      choice.addEventListener('click', function () {
        openSheet(choice.getAttribute('data-sheet'));
      });
    });
    byId('slaSheetClose').addEventListener('click', closeSheet);

    // Pressing the backdrop closes it; pressing the sheet inside does not.
    sheet.addEventListener('click', function (event) {
      if (event.target === sheet) closeSheet();
    });

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      if (!byId('slaSheet').hidden) { closeSheet(); return; }
      if (!byId('slaMenu').hidden) menuOpen(false);
    });

    // Pressing anywhere else puts the two choices away again.
    document.addEventListener('click', function (event) {
      if (byId('slaMenu').hidden) return;
      if (byId('slaFab').contains(event.target)) return;
      menuOpen(false);
    });

    follow();
  }


  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }

  window.easSla = { open: openSheet, close: closeSheet, menu: menuOpen,
                    data: function () { return DATA; } };
}());
