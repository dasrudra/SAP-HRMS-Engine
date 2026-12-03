/**
 * service-levels.js - what EAS does, and what it has committed to.
 * ===========================================================================
 *
 * Ported from CONFIG.SERVICE_LEVELS, CONFIG.SLA and serviceLayers() in
 * src/Config.gs.
 *
 * ---------------------------------------------------------------------------
 * THREE THINGS, AND ONLY ONE OF THEM IS TYPED OUT
 * ---------------------------------------------------------------------------
 *
 *   SERVICE_LEVELS  what EAS does at 1st, 2nd and 3rd level. A description.
 *   SLA             the response and resolution table. A QUOTATION from a
 *                   signed agreement between Tekvision and Youngone.
 *   layers()        the three service layers, worked out from the KPIs.
 *
 * The third is derived and the first two are not, and that is the original's
 * decision rather than an accident. Config.gs says why the layer titles are
 * written out in SLA even though layers() produces the same three:
 *
 *     "this table is a quotation from an agreement rather than a
 *      description of the system, and a quotation that silently reworded
 *      itself when a KPI moved would be the wrong kind of clever."
 *
 * So the agreement says what it says, the system describes itself, and
 * checkLayers() below reports it if the two ever disagree.
 *
 * ---------------------------------------------------------------------------
 * PLAIN ASCII, WITH THE PUNCTUATION AS ESCAPES
 * ---------------------------------------------------------------------------
 *
 * The en dashes in "P1 - Critical" and the >= in the availability figures
 * are \u escapes, as they are in Config.gs and for the same reason: the
 * whole project is ASCII, enforced by tests/wiring-test.js, "because a
 * stray byte in a paste has taken it down before".
 */

const kpiConfig = require('./kpi-config');


/* CONFIG.SERVICE_LEVELS [Config.gs:843]. */
const SERVICE_LEVELS = {
  intro: 'What EAS does at each level of SAP S/4HANA support.',
  levels: [
    {
      name: '1st level Services',
      items: [
        { text: 'System Administration and Maintenance.',
          sub: ['User ID Creation/Deletion',
                'User Lock/Unlock',
                'User ID Password reset',
                'Roll Authorization'] }
      ]
    },
    {
      name: '2nd level Services',
      items: [
        { text: 'Troubleshooting and Training.' },
        { text: 'Reporting and Analytics Support.' },
        { text: 'Development and Customization.' },
        { text: 'Project Management.' },
        { text: 'Testing and system changes.' },
        { text: 'Process Optimization and Improvement.' },
        { text: 'Coordination with Other Modules & Teams' },
        { text: 'Material Master Data management.' },
        { text: 'BP Master management.' },
        { text: 'E-Accounting Management.' }
      ]
    },
    {
      name: '3rd level Services',
      items: [
        { text: 'System Administration and Maintenance' },
        { text: 'Development and Customization' },
        { text: 'Project Management.' },
        { text: 'Process Optimization and Improvement' }
      ]
    }
  ]
};


/* CONFIG.SLA [Config.gs:897]. A quotation; do not reword it. */
const SLA = {
  intro: 'Response and resolution commitments between Tekvision (BD) Ltd ' +
         'and Youngone, by service layer.',
  columns: {
    category: 'Category',
    definition: 'Definition',
    response: 'Initial Response Time',
    target: 'Target Resolution / Fulfillment Time / Availability'
  },
  layers: [
    {
      layer: 1,
      title: 'Incident & Emergency Management',
      rows: [
        { category: 'P1 \u2013 Critical',
          definition: 'Complete service outage or critical business disruption.',
          response: '30 minutes',
          target: 'Continuous effort until service restoration; status updates ' +
                  'every 2 hours; target restoration within 12 hours where ' +
                  'reasonably achievable.' },
        { category: 'P2 \u2013 High',
          definition: 'Major service impact with workaround available.',
          response: '4 Office Hours',
          target: '1\u20132 Office Days' },
        { category: 'P3 \u2013 Medium',
          definition: 'Partial impact affecting limited users/services.',
          response: '1 Office Day',
          target: '3\u20135 Office Days' },
        { category: 'P4 \u2013 Low',
          definition: 'Minor issue, inquiry or low impact request.',
          response: '2 Office Days',
          target: 'As mutually agreed between the Parties.' }
      ]
    },
    {
      layer: 2,
      title: 'Service Availability',
      rows: [
        { category: 'Core Infrastructure, Network & Internet',
          definition: 'Servers, storage, LAN/WAN, cloud connectivity, Internet.',
          response: 'N/A',
          target: '\u2265 99.5% monthly availability' },
        { category: 'Enterprise & In-house Applications',
          definition: 'SAP, ERP and In-house applications.',
          response: 'N/A',
          target: '\u2265 99.5% monthly availability' },
        { category: 'Email Services',
          definition: 'Corporate email platforms.',
          response: 'N/A',
          target: '\u2265 99.5% monthly availability' },
        { category: 'CCTV, Telephony & Access Control',
          definition: 'Site-based operational systems.',
          response: 'N/A',
          target: '\u2265 97.5% monthly availability' }
      ]
    },
    {
      layer: 3,
      title: 'Service Requests',
      rows: [
        { category: 'Routine Service Requests',
          definition: 'Day-to-day Helpdesk support, user assistance, password ' +
                      'resets, software support, printer issues, email ' +
                      'configuration and similar operational requests.',
          response: 'Within 1 Office Hour',
          target: 'Within 2 office hours' },
        { category: 'Standard Service Requests',
          definition: 'User onboarding/offboarding, access provisioning, email ' +
                      'creation, routine configuration changes and other ' +
                      'pre-defined service requests.',
          response: '1 Office Day',
          target: '1\u20132 Office Days' },
        /*
          The signed table merges the last two cells on this row into one.
          `span` carries that across rather than printing the same sentence
          in both columns or inventing a response time it does not state.
        */
        { category: 'Special Service Requests & Projects',
          definition: 'Requests requiring significant analysis, multiple teams, ' +
                      'custom development, infrastructure changes, integrations, ' +
                      'procurement dependencies or project work.',
          span: true,
          target: 'As mutually agreed between the Parties.' }
      ]
    }
  ]
};


/**
 * The service layers, read off the KPIs.   [serviceLayers, Config.gs:1844]
 *
 * THE LAYERS ARE NOT TYPED ANYWHERE. Each KPI already carries the layer it
 * answers for - it is how the four were matched to their signed definition
 * sheets - so this reads them off the KPIs and cannot drift from the engine
 * behind it.
 */
function layers(list) {
  /*
    THE LIST IS A PARAMETER, defaulting to the real one.

    Two things in here cannot be reached from KPI_LIST, because the real
    data never exercises them: the dedupe below (KPI_LIST holds each KPI
    once) and a disagreement with the signed agreement (today there is
    none). Both were written on purpose and both were invisible to the
    suite - a mutation sweep deleted them and every check still passed.

    Taking the list as an argument is the smallest way to make them
    testable. Nothing in the application passes one.
  */
  const from = list || kpiConfig.KPI_LIST;
  const byLayer = {};

  /*
    KPI_LIST, WHERE THE ORIGINAL WALKS CONFIG.KPI's KEYS.

    They are not the same shape. CONFIG.KPI is keyed by name and holds KPI 1
    twice - RESOLUTION and RESOLUTION_EAS, the same indicator scored against
    two different targets - which is the bug the dedupe below was written
    for. This port keeps the two standards in KPI1_STANDARDS and lists each
    KPI once in KPI_LIST, so the duplicate cannot arise from this source.

    The dedupe stays anyway. It is three lines, and the day somebody walks
    the standards list instead is the day the card says layer 3 has three
    KPIs in it again.
  */
  from.forEach(function (kpi) {
    if (!kpi || !kpi.layer) return;

    if (!byLayer[kpi.layer]) {
      /*
        'Layer 1: Incident & Emergency Management' -> 'Incident & Emergency
        Management'. The number is drawn separately, so repeating it in the
        title would put it on the card twice.
      */
      const after = String(kpi.slaLayer || '').split(':').slice(1).join(':').trim();
      byLayer[kpi.layer] = {
        layer: kpi.layer,
        title: after || ('Layer ' + kpi.layer),
        kpis: []
      };
    }

    /*
      BY ID, NOT BY KEY. KPI 1 is in here twice - RESOLUTION and
      RESOLUTION_EAS are its two standards, the same indicator scored
      against two different targets - so walking the keys lists it twice
      and the card said Layer 3 had three KPIs in it when it has two.
    */
    const already = byLayer[kpi.layer].kpis.some(function (seen) {
      return seen.id === kpi.id;
    });
    if (already) return;

    byLayer[kpi.layer].kpis.push({
      id: kpi.id,
      name: kpi.shortName || kpi.name,
      /*
        policy:false marks the one measure that is NOT in TVL-KPI-001. It is
        labelled INTERNAL everywhere else it appears and must be here too,
        rather than sitting silently beside three approved indicators.
      */
      policy: kpi.policy !== false
    });
  });

  return Object.keys(byLayer)
    .map(Number)
    .sort(function (a, b) { return a - b; })
    .map(function (n) { return byLayer[n]; });
}


/**
 * Whether the agreement and the KPIs still describe the same three layers.
 *                                        [checkSlaLayers, Config.gs]
 *
 * NOT A TEST THAT FAILS A BUILD. It is a reconciliation between a quotation
 * and a derivation, and the right answer when they disagree is for somebody
 * to look - the agreement may have been amended, or a KPI may have been
 * filed under the wrong layer. Returned as data so the suite can assert on
 * it and a person can read it.
 */
function checkLayers(list) {
  const derived = layers(list);
  const quoted = SLA.layers;
  const problems = [];

  if (derived.length !== quoted.length) {
    problems.push('the KPIs describe ' + derived.length + ' layer(s) and the ' +
                  'agreement quotes ' + quoted.length);
  }

  quoted.forEach(function (q) {
    const mine = derived.filter(function (d) { return d.layer === q.layer; })[0];
    if (!mine) {
      problems.push('the agreement quotes layer ' + q.layer +
                    ' and no KPI answers for it');
      return;
    }
    if (mine.title !== q.title) {
      problems.push('layer ' + q.layer + ' is "' + mine.title +
                    '" on the KPIs and "' + q.title + '" in the agreement');
    }
  });

  derived.forEach(function (d) {
    if (!quoted.some(function (q) { return q.layer === d.layer; })) {
      problems.push('layer ' + d.layer + ' (' + d.title + ') has KPIs ' +
                    'answering for it and is not in the agreement');
    }
  });

  return { ok: problems.length === 0, problems: problems };
}


module.exports = { SERVICE_LEVELS, SLA, layers, checkLayers };
