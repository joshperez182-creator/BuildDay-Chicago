/*
 * Nearest candidate parking spots for the Chicago permit parking map.
 *
 * A "spot" is one side of one block where no residential permit zone and no meter is
 * on record. It is a candidate, not a guarantee: signs, hydrants, driveways and loading
 * zones are not in the data.
 *
 * Works as a plain <script> (adds window.ParkingSpots) or with require().
 *
 *   const spots = ParkingSpots.decode(await fetch('backend/data/parking_spots.json').then(r => r.json()));
 *   const sweeping = await fetch('backend/data/sweeping_schedule.json').then(r => r.json()); // optional
 *
 *   const best = ParkingSpots.nearest(spots, { lat: 41.9484, lng: -87.6553 }, { limit: 5, sweeping });
 *   // [{ id: 's1234', name: '3600-3658 N Sheffield Ave (even side)', lat, lng,
 *   //    meters: 140, walkMinutes: 2, streetClass: 'local', warnings: [] }, ...]
 */
(function (root) {
  'use strict';

  var MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july',
    'august', 'september', 'october', 'november', 'december'];
  var WALK_DETOUR = 1.3;        // straight-line distance x 1.3 approximates walking a street grid
  var WALK_METERS_PER_MIN = 80; // about 3 mph

  function titleCase(street) {
    return street.toLowerCase().replace(/\b[a-z]/g, function (ch) { return ch.toUpperCase(); })
      .replace(/^([NSEW])\b/i, function (ch) { return ch.toUpperCase(); });
  }

  /** Turn the compact parking_spots.json table into an array of spot objects. */
  function decode(table) {
    var bits = table.flag_bits;
    return table.rows.map(function (r, i) {
      var street = table.streets[r[2]];
      var side = table.side_values[r[5]];
      var range = r[3] === r[4] ? String(r[3]) : r[3] + '-' + r[4];
      return {
        id: 's' + i,
        name: range + ' ' + titleCase(street) + ' (' + side + ' side)',
        lat: r[0],
        lng: r[1],
        street: street,
        low: r[3],
        high: r[4],
        side: side,
        streetClass: table.class_values[String(r[6])],
        winterOvernightBan: (r[7] & bits.winter_overnight_ban) !== 0,
        snowRoute: (r[7] & bits.snow_route) !== 0,
        bufferBlock: (r[7] & bits.buffer_block) !== 0,
        downtown: (r[7] & bits.downtown) !== 0,
        sweepSection: r[8] < 0 ? null : table.sweep_sections[r[8]]
      };
    });
  }

  function distanceMeters(a, b) {
    var rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad;
    var dLng = (b.lng - a.lng) * rad;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 6371000 * 2 * Math.asin(Math.sqrt(h));
  }

  /** The overnight ban runs December 1 to April 1 (3-7 a.m.). */
  function isWinterBanSeason(date) {
    var m = date.getMonth();
    return m === 11 || m <= 2;
  }

  /** True when the spot's street sweeping section is scheduled for that date. */
  function isSweepingDay(spot, sweeping, date) {
    if (!sweeping || !spot.sweepSection) return false;
    var section = sweeping[spot.sweepSection];
    var days = section && section[MONTHS[date.getMonth()]];
    return !!days && days.indexOf(date.getDate()) !== -1;
  }

  /**
   * Nearest spots to a point, closest first.
   *
   * options:
   *   limit         how many to return (default 5)
   *   maxMeters     ignore spots farther than this in a straight line (default 800)
   *   date          Date the car will be parked (default now)
   *   overnight     car stays overnight; in season, skips winter overnight ban streets (default true)
   *   snow          2+ inches of snow on the ground; skips snow routes (default false)
   *   sweeping      contents of sweeping_schedule.json; skips blocks being swept on `date`
   *   mainStreets   also offer arterials and collectors (default false: local streets only,
   *                 because unmetered main streets are often signed no-parking)
   *   downtown      also offer blocks in the Central Business District (default false:
   *                 kerb space there is almost all metered or no-parking)
   *
   * Spots that are kept but carry a seasonal rule get a note in `warnings`.
   */
  function nearest(spots, point, options) {
    var o = options || {};
    var limit = o.limit || 5;
    var maxMeters = o.maxMeters || 800;
    var date = o.date || new Date();
    var overnight = o.overnight !== false;
    var winter = isWinterBanSeason(date);

    // cheap box test first so the exact distance is only computed for nearby rows
    var dLat = maxMeters / 111320;
    var dLng = maxMeters / (111320 * Math.cos(point.lat * Math.PI / 180));
    var out = [];
    for (var i = 0; i < spots.length; i++) {
      var s = spots[i];
      if (Math.abs(s.lat - point.lat) > dLat || Math.abs(s.lng - point.lng) > dLng) continue;
      if (!o.mainStreets && s.streetClass !== 'local') continue;
      if (!o.downtown && s.downtown) continue;
      if (s.winterOvernightBan && winter && overnight) continue;
      if (s.snowRoute && o.snow) continue;
      if (isSweepingDay(s, o.sweeping, date)) continue;
      var meters = distanceMeters(point, s);
      if (meters > maxMeters) continue;

      var warnings = [];
      if (s.winterOvernightBan && winter) warnings.push('No parking 3-7 a.m. (winter overnight ban, Dec 1 - Apr 1)');
      if (s.snowRoute) warnings.push('Snow route: no parking when 2+ inches of snow are on the ground');
      if (s.streetClass !== 'local') warnings.push('Main street: often signed no-parking or rush-hour restricted, check signs');
      if (s.downtown) warnings.push('Downtown: free kerb parking is rare here, check signs');
      if (s.bufferBlock) warnings.push('Permit zone buffer block: open to all, expect competition from zone residents');

      var hit = { meters: Math.round(meters), walkMinutes: Math.max(1, Math.round(meters * WALK_DETOUR / WALK_METERS_PER_MIN)), warnings: warnings };
      for (var k in s) hit[k] = s[k];
      out.push(hit);
    }
    out.sort(function (a, b) { return a.meters - b.meters; });
    return out.slice(0, limit);
  }

  var api = {
    decode: decode, nearest: nearest, distanceMeters: distanceMeters,
    isWinterBanSeason: isWinterBanSeason, isSweepingDay: isSweepingDay
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ParkingSpots = api; // also a global, so <script> tags and ES module imports both work
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
