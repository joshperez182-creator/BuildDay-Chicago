/*
 * Address search for Chicago permit parking zones.
 *
 * Works as a plain <script> (adds window.PermitLookup) or with require().
 *
 *   const lookup = await fetch('backend/data/permit_lookup.json').then(r => r.json());
 *   const hit = PermitLookup.find(lookup, '1040 W Monroe St');
 *   // -> { low: 1000, high: 1098, side: 'even', zone: '2235', kind: 'permit_required',
 *   //      drawn: true, row_id: '15135', street: 'W MONROE ST', number: 1040 }
 *   // -> null when the address is not in any permit zone or buffer
 */
(function (root) {
  'use strict';

  var DIRECTIONS = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' };
  var TYPES = {
    STREET: 'ST', AVENUE: 'AVE', AV: 'AVE', BOULEVARD: 'BLVD', PLACE: 'PL', COURT: 'CT',
    DRIVE: 'DR', ROAD: 'RD', PARKWAY: 'PKWY', TERRACE: 'TER', LANE: 'LN'
  };
  var KNOWN_TYPES = ['ST', 'AVE', 'BLVD', 'PL', 'CT', 'DR', 'RD', 'PKWY', 'TER', 'LN', 'WAY'];

  /** "1040 West Monroe Street, Chicago, IL" -> { number: 1040, street: "W MONROE ST" } */
  function parseAddress(text) {
    if (!text) return null;
    var first = String(text).split(',')[0].toUpperCase().replace(/[^A-Z0-9 ]/g, ' ');
    var words = first.split(/\s+/).filter(Boolean);
    if (words.length < 2 || !/^\d+$/.test(words[0])) return null;
    var number = parseInt(words[0], 10);
    var rest = words.slice(1);
    if (DIRECTIONS[rest[0]] && rest.length > 1) rest[0] = DIRECTIONS[rest[0]];
    var last = rest.length - 1;
    // "LINCOLN PARK WEST" keeps its trailing WEST; only the street type is shortened
    if (last > 0 && TYPES[rest[last]]) rest[last] = TYPES[rest[last]];
    return { number: number, street: rest.join(' ') };
  }

  function stripType(street) {
    var words = street.split(' ');
    if (words.length > 1 && KNOWN_TYPES.indexOf(words[words.length - 1]) !== -1) words.pop();
    return words.join(' ');
  }

  // "LASALLE" and "LA SALLE" are the same street
  function squash(name) {
    return name.replace(/ /g, '');
  }

  function matchIn(entries, number) {
    var side = number % 2 === 0 ? 'even' : 'odd';
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (e.side === side && number >= e.low && number <= e.high) return e;
    }
    return null;
  }

  /**
   * Find the permit record covering an address, or null.
   * `kind` on the result is "permit_required" or "buffer" (buffer = anyone may park there).
   */
  function find(lookup, address) {
    var parsed = typeof address === 'string' ? parseAddress(address) : address;
    if (!parsed || !lookup) return null;
    var streets = [];
    if (lookup[parsed.street]) {
      streets.push(parsed.street);
    } else {
      // street type missing or different ("1040 W Monroe", "La Salle Dr" vs "La Salle St")
      var bare = stripType(parsed.street);
      for (var key in lookup) {
        if (squash(stripType(key)) === squash(bare)) streets.push(key);
      }
    }
    for (var i = 0; i < streets.length; i++) {
      var hit = matchIn(lookup[streets[i]], parsed.number);
      if (hit) {
        var out = { street: streets[i], number: parsed.number };
        for (var k in hit) out[k] = hit[k];
        return out;
      }
    }
    return null;
  }

  var api = { find: find, parseAddress: parseAddress };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PermitLookup = api; // also a global, so <script> tags and ES module imports both work
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
