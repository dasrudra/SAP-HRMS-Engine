/**
 * firewall.js - reading what a Windows firewall rule actually admits.
 * ===========================================================================
 *
 * WHY THIS IS A FILE AND NOT SIX LINES INSIDE deploy-check.
 *
 * Somebody at the other plant could not open the system. The address
 * worked perfectly in this building, the server was up, deploy-check said
 * "a firewall rule named TVL-EAS exists", and that was the end of what
 * anybody could find out without asking them to try again tomorrow.
 *
 * A rule EXISTING is not the question. These are:
 *
 *   RemoteIP      a rule written with remoteip=LocalSubnet admits this
 *                 machine's own subnet and NOTHING ELSE. Everybody here
 *                 is served and every other site is refused, and the
 *                 refusal is indistinguishable from the server being
 *                 down. This is the commonest cause by a distance,
 *                 because LocalSubnet is what the Windows dialog offers
 *                 first and it reads like the safe choice.
 *
 *   Profiles      a rule is in force only on the profiles it names, and
 *                 Windows classifies each connection separately. A rule
 *                 that names Private, on a machine whose wi-fi Windows
 *                 has decided is Public, is not in force at all - on the
 *                 very card people are being told to connect to.
 *
 *   Enabled       a rule can exist, be disabled, and still be found by a
 *                 check that only looks for the name. So can a Block
 *                 rule, and so can a rule on the wrong port.
 *
 * All of it is readable on the machine itself, which is the point: the
 * alternative is asking somebody at the other site to try again, which
 * costs a day and tells you nothing at all when it fails again.
 *
 * WHAT NONE OF THIS CAN SEE, and the reason it is never reported as
 * proof that the other end will work: the network between the two sites.
 * If the plants are not routed to each other, or an access list on the
 * link drops the port, this machine is blameless and every line here is
 * green. That belongs in the fix text, not in an inference.
 *
 * Pure text in, plain objects out, so it can be tested against real netsh
 * output rather than against a machine that happens to be configured one
 * way on the day.
 */

'use strict';


/**
 * Parses `netsh advfirewall firewall show rule name=X verbose`.
 *
 * netsh prints one block per matching rule and there can be several
 * under a single name - the Windows dialog writes one per protocol, and
 * running the add command twice writes two more.
 *
 * Returns an array of plain objects keyed by the lower-cased label:
 * { enabled, direction, profiles, localip, remoteip, protocol, localport,
 *   action, ... }. Fields this Windows did not print are simply absent,
 * which is the case that matters - see readable().
 */
function readRules(text) {
  const out = [];
  let now = null;

  String(text || '').split(/\r?\n/).forEach(function (line) {
    if (/^Rule Name:/i.test(line)) {
      now = {};
      out.push(now);
    }
    if (!now) return;
    /*
      "Edge traversal" and "Rule source" have a space in them, so the
      label is everything up to the colon. The value is everything after
      the run of spaces, trimmed - "Grouping:" with nothing after it
      yields no pair at all, which is right: it is not set.
    */
    const pair = /^([A-Za-z][A-Za-z ]*?):\s+(\S.*?)\s*$/.exec(line);
    if (pair) now[pair[1].trim().toLowerCase()] = pair[2].trim();
  });

  return out;
}


/**
 * Whether the labels came through at all.
 *
 * A NON-ENGLISH WINDOWS SAYS ALL THE SAME THINGS IN OTHER WORDS, and
 * none of them are these. Nothing may be claimed from a block that did
 * not parse: reporting "admits any address" because a field was absent
 * would put a green line exactly where the cause is.
 */
function readable(rules) {
  return rules.filter(function (r) {
    return r.direction && r.action && r.protocol;
  });
}


/**
 * Whether a netsh LocalPort field admits one port.
 *
 * The field is a list and may hold ranges: "3000", "80,443,3000",
 * "2990-3010", or "Any". RPC and similar keywords are not numbers and
 * are not this port, which is the right answer for them.
 */
function portIn(field, port) {
  const want = Number(port);
  const said = String(field == null ? '' : field).trim();
  if (/^any$/i.test(said)) return true;

  return said.split(',').some(function (part) {
    const span = /^(\d+)\s*-\s*(\d+)$/.exec(part.trim());
    if (span) return want >= Number(span[1]) && want <= Number(span[2]);
    const one = /^(\d+)$/.exec(part.trim());
    return !!one && Number(one[1]) === want;
  });
}


/** The rules that could admit this port inbound at all. */
function servingRules(rules, port) {
  return readable(rules).filter(function (r) {
    return /^in$/i.test(r.direction) &&
           /allow/i.test(r.action) &&
           /tcp/i.test(r.protocol) &&
           portIn(r.localport, port);
  });
}


/** Of those, the ones Windows is actually applying. */
function enabledRules(rules, port) {
  return servingRules(rules, port).filter(function (r) {
    return /^yes$/i.test(String(r.enabled || ''));
  });
}


/**
 * The addresses a set of rules admits, as netsh spells them.
 *
 * 'Any' from any one of them is the whole answer, because the rules are
 * OR-ed: one permissive rule admits everybody however narrow the others
 * are. Returns [] for that case, and otherwise the narrow scopes, which
 * are then worth printing because they are what is shutting the other
 * site out.
 */
function remoteScopes(rules) {
  const scopes = rules.map(function (r) {
    return String(r.remoteip || 'Any').trim();
  });
  if (scopes.some(function (s) { return /^any$/i.test(s); })) return [];
  return scopes;
}


/**
 * Parses `Get-NetConnectionProfile`, one `alias=category` per line.
 *
 * Per card rather than per machine, which is the form that is useful
 * here: this is served over wi-fi, and it is the wi-fi's classification
 * that decides whether the rule applies, not the machine's.
 *
 * DomainAuthenticated is what the cmdlet calls it and Domain is what
 * netsh calls it. One name out, or the comparison never matches.
 */
function readProfiles(text) {
  const out = [];
  String(text || '').split(/\r?\n/).forEach(function (line) {
    const pair = /^(.+?)=(\w+)\s*$/.exec(String(line).trim());
    if (!pair) return;
    out.push({ card: pair[1].trim(),
               profile: /domain/i.test(pair[2]) ? 'Domain' : pair[2].trim() });
  });
  return out;
}


/**
 * The connected cards whose profile no rule here covers.
 *
 * The field is a comma list, so it is split on commas rather than
 * searched as a string. That is the right model of it and not a bug
 * being prevented: Domain, Private and Public share no substrings, so
 * searching would give the same answer for every real value. What the
 * list DOES settle is 'Any', which is a value in it and not a profile -
 * a rule carrying it covers whatever Windows decides a card is, today
 * or after somebody rejoins the wi-fi.
 */
function cardsNotCovered(rules, cards) {
  const named = [];
  rules.forEach(function (r) {
    String(r.profiles || '').split(',').forEach(function (word) {
      const w = word.trim().toLowerCase();
      if (w) named.push(w);
    });
  });
  if (named.indexOf('any') !== -1) return [];

  return cards.filter(function (c) {
    return named.indexOf(String(c.profile).toLowerCase()) === -1;
  });
}


module.exports = {
  readRules: readRules,
  readable: readable,
  portIn: portIn,
  servingRules: servingRules,
  enabledRules: enabledRules,
  remoteScopes: remoteScopes,
  readProfiles: readProfiles,
  cardsNotCovered: cardsNotCovered
};
