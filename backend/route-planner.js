/*
 * Route planner for the Chicago parking map: drive from A to the parking spot nearest B,
 * then walk to B. Runs entirely in the browser on data/street_graph.json; no routing
 * service is called.
 *
 * Works as a plain <script> (adds window.RoutePlanner) or with require().
 * Needs parking-spots.js for plan().
 *
 *   const graph = RoutePlanner.load(await fetch('backend/data/street_graph.json').then(r => r.json()));
 *   const spots = ParkingSpots.decode(await fetch('backend/data/parking_spots.json').then(r => r.json()));
 *
 *   const trip = RoutePlanner.plan(graph, spots, '233 S Wacker Dr', '1060 W Addison St');
 *   // trip.spot   the chosen block side
 *   // trip.drive  { meters, minutes, coords: [[lat, lng], ...], steps: [{ text, meters }, ...] }
 *   // trip.walk   same shape, from the spot to the destination
 *
 * Directions follow the street network and one-way rules in the city's centerline data.
 * They know nothing about traffic, turn restrictions, closures or which side you park on.
 */
(function (root) {
  'use strict';

  var FIELDS = 10; // numbers per edge in street_graph.json
  var F_FROM = 0, F_TO = 1, F_METERS = 2, F_CLASS = 3, F_ONEWAY = 4, F_STREET = 5,
    F_LF = 6, F_LT = 7, F_RF = 8, F_RT = 9;

  var MODES = {
    drive: {
      // metres per second by street class; the planner minimises travel time
      speed: { 1: 22.0, 2: 9.7, 3: 8.3, 4: 6.9, 7: 6.9, 9: 11.0 },
      delay: { 1: 0, 2: 4, 3: 4, 4: 4, 7: 4, 9: 0 }, // seconds lost per block (stops, signals)
      oneway: true,
      topSpeed: 22.0
    },
    walk: {
      speed: { 2: 1.33, 3: 1.33, 4: 1.33, 5: 1.33 }, // about 3 mph
      delay: { 2: 0, 3: 0, 4: 0, 5: 0 },
      oneway: false,
      topSpeed: 1.33
    }
  };

  var RAD = Math.PI / 180;
  var M_PER_DEG_LAT = 111320;

  function distanceMeters(a, b) {
    var dLat = (b[0] - a[0]) * RAD, dLng = (b[1] - a[1]) * RAD;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a[0] * RAD) * Math.cos(b[0] * RAD) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 6371000 * 2 * Math.asin(Math.sqrt(h));
  }

  function lineLength(coords) {
    var total = 0;
    for (var i = 1; i < coords.length; i++) total += distanceMeters(coords[i - 1], coords[i]);
    return total;
  }

  /** Part of a polyline between fractions f0 <= f1 of its length. */
  function slice(coords, f0, f1) {
    if (f0 <= 0 && f1 >= 1) return coords.slice();
    var total = lineLength(coords), start = f0 * total, end = f1 * total, walked = 0, out = [];
    for (var i = 1; i < coords.length; i++) {
      var a = coords[i - 1], b = coords[i], seg = distanceMeters(a, b), next = walked + seg;
      if (seg > 0 && next >= start && walked <= end) {
        var t0 = Math.max(0, (start - walked) / seg), t1 = Math.min(1, (end - walked) / seg);
        if (!out.length) out.push([a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0]);
        out.push([a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1]);
      }
      walked = next;
    }
    if (!out.length) out.push(coords[coords.length - 1].slice());
    return out;
  }

  function pointAt(coords, frac) {
    return slice(coords, frac, frac)[0];
  }

  // ------------------------------------------------------------------ loading

  /** Prepare street_graph.json for routing, geocoding and snapping. */
  function load(data) {
    var edgeCount = data.edges.length / FIELDS, nodeCount = data.nodes.length / 2;
    var g = { data: data, edges: data.edges, nodes: data.nodes, streets: data.streets,
      edgeCount: edgeCount, nodeCount: nodeCount };

    // adjacency: for each node, the edges that touch it
    var degree = new Int32Array(nodeCount + 1), e;
    for (e = 0; e < edgeCount; e++) {
      degree[data.edges[e * FIELDS + F_FROM] + 1]++;
      degree[data.edges[e * FIELDS + F_TO] + 1]++;
    }
    for (var n = 0; n < nodeCount; n++) degree[n + 1] += degree[n];
    var fill = degree.slice(0, nodeCount), adjacent = new Int32Array(edgeCount * 2);
    for (e = 0; e < edgeCount; e++) {
      adjacent[fill[data.edges[e * FIELDS + F_FROM]]++] = e;
      adjacent[fill[data.edges[e * FIELDS + F_TO]]++] = e;
    }
    g.adjStart = degree;
    g.adjacent = adjacent;

    // street name -> edges, for geocoding
    g.byStreet = {};
    for (e = 0; e < edgeCount; e++) {
      var name = data.streets[data.edges[e * FIELDS + F_STREET]];
      (g.byStreet[name] || (g.byStreet[name] = [])).push(e);
    }

    // coarse grid of edges, for snapping a point to the nearest street
    g.cell = 0.004;
    g.grid = {};
    for (e = 0; e < edgeCount; e++) {
      var c = edgeCoords(g, e), minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
      for (var i = 0; i < c.length; i++) {
        minLat = Math.min(minLat, c[i][0]); maxLat = Math.max(maxLat, c[i][0]);
        minLng = Math.min(minLng, c[i][1]); maxLng = Math.max(maxLng, c[i][1]);
      }
      for (var y = Math.floor(minLat / g.cell); y <= Math.floor(maxLat / g.cell); y++) {
        for (var x = Math.floor(minLng / g.cell); x <= Math.floor(maxLng / g.cell); x++) {
          var key = y + ':' + x;
          (g.grid[key] || (g.grid[key] = [])).push(e);
        }
      }
    }
    return g;
  }

  function nodeCoord(g, n) {
    return [g.nodes[n * 2], g.nodes[n * 2 + 1]];
  }

  /** Edge geometry as [lat, lng] points, in its drawn (from -> to) direction. */
  function edgeCoords(g, e) {
    var out = [nodeCoord(g, g.edges[e * FIELDS + F_FROM])];
    var shape = g.data.shapes[e];
    if (shape) for (var i = 0; i < shape.length; i += 2) out.push([shape[i], shape[i + 1]]);
    out.push(nodeCoord(g, g.edges[e * FIELDS + F_TO]));
    return out;
  }

  // ---------------------------------------------------------------- geocoding

  var DIRECTIONS = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' };
  var TYPES = { STREET: 'ST', AVENUE: 'AVE', AV: 'AVE', BOULEVARD: 'BLVD', PLACE: 'PL', COURT: 'CT',
    DRIVE: 'DR', ROAD: 'RD', PARKWAY: 'PKWY', TERRACE: 'TER', LANE: 'LN' };
  var KNOWN_TYPES = ['ST', 'AVE', 'BLVD', 'PL', 'CT', 'DR', 'RD', 'PKWY', 'TER', 'LN', 'WAY'];

  function parseAddress(text) {
    if (!text) return null;
    var words = String(text).split(',')[0].toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    if (words.length < 2 || !/^\d+$/.test(words[0])) return null;
    var rest = words.slice(1);
    if (DIRECTIONS[rest[0]] && rest.length > 1) rest[0] = DIRECTIONS[rest[0]];
    var last = rest.length - 1;
    if (last > 0 && TYPES[rest[last]]) rest[last] = TYPES[rest[last]];
    return { number: parseInt(words[0], 10), street: rest.join(' ') };
  }

  function bareName(street) {
    var words = street.split(' ');
    if (words.length > 1 && KNOWN_TYPES.indexOf(words[words.length - 1]) !== -1) words.pop();
    return words.join('');
  }

  /**
   * Chicago street address -> position, using the address ranges on each block.
   * Returns { lat, lng, edge, frac, street, number } or null. Accuracy is within the block.
   */
  function geocode(g, text) {
    var parsed = parseAddress(text);
    if (!parsed) return null;
    var names = [];
    if (g.byStreet[parsed.street]) {
      names.push(parsed.street);
    } else {
      var bare = bareName(parsed.street);
      if (!g.bare) {
        g.bare = {};
        for (var s in g.byStreet) (g.bare[bareName(s)] || (g.bare[bareName(s)] = [])).push(s);
      }
      names = g.bare[bare] || [];
    }
    var even = parsed.number % 2 === 0, best = null;
    for (var i = 0; i < names.length; i++) {
      var list = g.byStreet[names[i]];
      for (var j = 0; j < list.length; j++) {
        var e = list[j], o = e * FIELDS;
        var cls = g.edges[o + F_CLASS];
        if (cls === 9) continue; // ramps carry no addresses worth matching
        var sides = [[g.edges[o + F_LF], g.edges[o + F_LT]], [g.edges[o + F_RF], g.edges[o + F_RT]]];
        for (var k = 0; k < 2; k++) {
          var from = sides[k][0], to = sides[k][1];
          if (!from && !to) continue;
          if (((from || to) % 2 === 0) !== even) continue;
          var lo = Math.min(from, to), hi = Math.max(from, to);
          var gap = Math.max(lo - parsed.number, parsed.number - hi, 0);
          if (best && gap >= best.gap) continue;
          var num = Math.min(hi, Math.max(lo, parsed.number));
          best = { gap: gap, edge: e, street: names[i], frac: from === to ? 0.5 : (num - from) / (to - from) };
        }
      }
    }
    if (!best || best.gap > 60) return null; // more than about half a block outside any numbered range
    var pt = pointAt(edgeCoords(g, best.edge), best.frac);
    var found = { lat: pt[0], lng: pt[1], edge: best.edge, frac: best.frac, street: best.street,
      number: parsed.number, approximate: best.gap > 0 };
    if (g.edges[best.edge * FIELDS + F_CLASS] === 1) {
      // an address on an expressway-class road (Lake Shore Drive): keep the point, but let
      // routing start from the nearest ordinary street instead of the middle of the highway
      delete found.edge;
      delete found.frac;
    }
    return found;
  }

  // ----------------------------------------------------------------- snapping

  function projectOnEdge(g, e, p) {
    var c = edgeCoords(g, e), kx = Math.cos(p[0] * RAD) * M_PER_DEG_LAT, best = null, walked = 0, total = lineLength(c);
    for (var i = 1; i < c.length; i++) {
      var a = c[i - 1], b = c[i], seg = distanceMeters(a, b);
      var ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * M_PER_DEG_LAT;
      var bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * M_PER_DEG_LAT;
      var dx = bx - ax, dy = by - ay, d2 = dx * dx + dy * dy;
      var t = d2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / d2));
      var d = Math.sqrt((ax + t * dx) * (ax + t * dx) + (ay + t * dy) * (ay + t * dy));
      if (!best || d < best.meters) best = { meters: d, frac: total ? (walked + t * seg) / total : 0 };
      walked += seg;
    }
    return best;
  }

  /** Nearest point on the network that `mode` ('drive' or 'walk') may use, within maxMeters. */
  function snap(g, point, mode, maxMeters) {
    var p = [point.lat, point.lng], speeds = MODES[mode].speed, best = null;
    var cy = Math.floor(p[0] / g.cell), cx = Math.floor(p[1] / g.cell);
    for (var y = cy - 1; y <= cy + 1; y++) {
      for (var x = cx - 1; x <= cx + 1; x++) {
        var list = g.grid[y + ':' + x];
        if (!list) continue;
        for (var i = 0; i < list.length; i++) {
          var e = list[i], cls = g.edges[e * FIELDS + F_CLASS];
          // do not start or end a trip in the middle of an expressway or ramp
          if (!speeds[cls] || cls === 1 || cls === 9) continue;
          var hit = projectOnEdge(g, e, p);
          if (!best || hit.meters < best.meters) best = { edge: e, frac: hit.frac, meters: hit.meters };
        }
      }
    }
    if (!best || best.meters > (maxMeters || 300)) return null;
    var pt = pointAt(edgeCoords(g, best.edge), best.frac);
    return { lat: pt[0], lng: pt[1], edge: best.edge, frac: best.frac, meters: best.meters };
  }

  // ------------------------------------------------------------------ routing

  function Heap() { this.keys = []; this.vals = []; }
  Heap.prototype.push = function (key, val) {
    var k = this.keys, v = this.vals, i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      var parent = (i - 1) >> 1;
      if (k[parent] <= key) break;
      k[i] = k[parent]; v[i] = v[parent]; i = parent;
    }
    k[i] = key; v[i] = val;
  };
  Heap.prototype.pop = function () {
    var k = this.keys, v = this.vals, top = v[0], lastK = k.pop(), lastV = v.pop(), n = k.length;
    if (n) {
      var i = 0;
      for (;;) {
        var child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && k[child + 1] < k[child]) child++;
        if (k[child] >= lastK) break;
        k[i] = k[child]; v[i] = v[child]; i = child;
      }
      k[i] = lastK; v[i] = lastV;
    }
    return top;
  };

  function edgeCost(g, e, cfg) {
    var cls = g.edges[e * FIELDS + F_CLASS], speed = cfg.speed[cls];
    return speed ? g.edges[e * FIELDS + F_METERS] / speed + cfg.delay[cls] : Infinity;
  }

  // may `mode` travel along edge e in its drawn direction (forward) or against it?
  function allowed(g, e, forward, cfg) {
    if (!cfg.oneway) return true;
    var oneway = g.edges[e * FIELDS + F_ONEWAY];
    return oneway === 0 || (forward ? oneway === 1 : oneway === 2);
  }

  function resolve(g, where, mode) {
    if (!where) return null;
    if (typeof where === 'string') where = geocode(g, where);
    if (!where) return null;
    var usable = where.edge !== undefined && MODES[mode].speed[g.edges[where.edge * FIELDS + F_CLASS]];
    if (usable) return where;
    var s = snap(g, where, mode);
    return s && { lat: where.lat, lng: where.lng, edge: s.edge, frac: s.frac };
  }

  /**
   * Fastest route between two places for `mode` ('drive' or 'walk'), by A* search.
   * `from` and `to` are addresses, { lat, lng } points, or results of geocode()/snap().
   * Returns { meters, seconds, minutes, coords, steps } or null when no route exists.
   */
  function route(g, from, to, mode) {
    var cfg = MODES[mode || 'drive'];
    var a = resolve(g, from, mode || 'drive'), b = resolve(g, to, mode || 'drive');
    if (!a || !b) return null;

    var E = g.edges, target = pointAt(edgeCoords(g, b.edge), b.frac);
    var costB = edgeCost(g, b.edge, cfg), costA = edgeCost(g, a.edge, cfg);
    var bFrom = E[b.edge * FIELDS + F_FROM], bTo = E[b.edge * FIELDS + F_TO];

    var best = Infinity, bestVia = -1; // bestVia: node we leave the graph from, or -2 for same-edge
    if (a.edge === b.edge) {
      if (b.frac >= a.frac && allowed(g, a.edge, true, cfg)) { best = (b.frac - a.frac) * costA; bestVia = -2; }
      else if (b.frac < a.frac && allowed(g, a.edge, false, cfg)) { best = (a.frac - b.frac) * costA; bestVia = -2; }
    }

    var dist = new Float64Array(g.nodeCount).fill(Infinity);
    var prev = new Int32Array(g.nodeCount).fill(-1); // edge used to reach each node
    var done = new Uint8Array(g.nodeCount);
    var heap = new Heap();
    function h(n) { return distanceMeters(nodeCoord(g, n), target) / cfg.topSpeed; }
    function seed(n, cost) { if (cost < dist[n]) { dist[n] = cost; prev[n] = -1; heap.push(cost + h(n), n); } }
    if (allowed(g, a.edge, true, cfg)) seed(E[a.edge * FIELDS + F_TO], (1 - a.frac) * costA);
    if (allowed(g, a.edge, false, cfg)) seed(E[a.edge * FIELDS + F_FROM], a.frac * costA);

    while (heap.keys.length) {
      if (heap.keys[0] >= best) break; // nothing left can beat the best finish found
      var n = heap.pop();
      if (done[n]) continue;
      done[n] = 1;
      // finishing: step onto the destination edge from one of its ends
      if (n === bFrom && allowed(g, b.edge, true, cfg) && dist[n] + b.frac * costB < best) {
        best = dist[n] + b.frac * costB; bestVia = n;
      }
      if (n === bTo && allowed(g, b.edge, false, cfg) && dist[n] + (1 - b.frac) * costB < best) {
        best = dist[n] + (1 - b.frac) * costB; bestVia = n;
      }
      for (var i = g.adjStart[n]; i < g.adjStart[n + 1]; i++) {
        var e = g.adjacent[i], o = e * FIELDS, forward = E[o + F_FROM] === n;
        var m = forward ? E[o + F_TO] : E[o + F_FROM];
        if (done[m] || !allowed(g, e, forward, cfg)) continue;
        var cost = edgeCost(g, e, cfg);
        if (cost === Infinity) continue;
        var nd = dist[n] + cost;
        if (nd < dist[m]) { dist[m] = nd; prev[m] = e; heap.push(nd + h(m), m); }
      }
    }
    if (best === Infinity) return null;

    // rebuild the path as pieces of edges: { edge, forward, f0, f1 }
    var pieces = [];
    if (bestVia === -2) {
      pieces.push({ edge: a.edge, forward: b.frac >= a.frac, f0: Math.min(a.frac, b.frac), f1: Math.max(a.frac, b.frac) });
    } else {
      var finishForward = bestVia === bFrom;
      pieces.push({ edge: b.edge, forward: finishForward, f0: finishForward ? 0 : b.frac, f1: finishForward ? b.frac : 1 });
      var node = bestVia;
      while (prev[node] !== -1) {
        var pe = prev[node], fwd = E[pe * FIELDS + F_TO] === node;
        pieces.push({ edge: pe, forward: fwd, f0: 0, f1: 1 });
        node = fwd ? E[pe * FIELDS + F_FROM] : E[pe * FIELDS + F_TO];
      }
      var startForward = node === E[a.edge * FIELDS + F_TO];
      pieces.push({ edge: a.edge, forward: startForward, f0: startForward ? a.frac : 0, f1: startForward ? 1 : a.frac });
      pieces.reverse();
    }
    return describe(g, pieces, best, mode || 'drive');
  }

  // --------------------------------------------------------------- directions

  function titleCase(street) {
    return street.toLowerCase().replace(/\b[a-z]/g, function (ch) { return ch.toUpperCase(); });
  }

  function bearing(a, b) {
    var y = (b[1] - a[1]) * Math.cos(a[0] * RAD), x = b[0] - a[0];
    return (Math.atan2(y, x) / RAD + 360) % 360;
  }

  function compass(deg) {
    return ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(deg / 45) % 8];
  }

  /** "400 ft" under a quarter mile, otherwise "0.6 mi". */
  function formatDistance(meters) {
    var feet = meters * 3.28084;
    if (feet < 1000) return Math.max(50, Math.round(feet / 50) * 50) + ' ft';
    return (feet / 5280).toFixed(1) + ' mi';
  }

  function describe(g, pieces, seconds, mode) {
    var coords = [], legs = [];
    for (var i = 0; i < pieces.length; i++) {
      var p = pieces[i], c = slice(edgeCoords(g, p.edge), p.f0, p.f1);
      if (!p.forward) c.reverse();
      var meters = lineLength(c);
      if (c.length < 2 || meters < 0.5) continue;
      // ramps have internal names like "LSD BELMONT AV XR"; call them what a driver would
      var name = g.edges[p.edge * FIELDS + F_CLASS] === 9 ? 'the ramp' : g.streets[g.edges[p.edge * FIELDS + F_STREET]];
      var last = legs[legs.length - 1];
      if (last && last.street === name) {
        last.meters += meters;
        last.endBearing = bearing(c[c.length - 2], c[c.length - 1]);
      } else {
        legs.push({ street: name, meters: meters, startBearing: bearing(c[0], c[1]),
          endBearing: bearing(c[c.length - 2], c[c.length - 1]), start: c[0] });
      }
      for (var j = coords.length ? 1 : 0; j < c.length; j++) coords.push([+c[j][0].toFixed(6), +c[j][1].toFixed(6)]);
    }
    var steps = [];
    for (var k = 0; k < legs.length; k++) {
      var leg = legs[k], text;
      var road = leg.street === 'the ramp' ? leg.street : leg.street ? titleCase(leg.street) : 'the road';
      if (k === 0) {
        text = (mode === 'walk' ? 'Walk ' : 'Head ') + compass(leg.startBearing) + ' on ' + road;
      } else {
        var turn = ((leg.startBearing - legs[k - 1].endBearing + 540) % 360) - 180; // -180..180, right is positive
        var size = Math.abs(turn), dir = turn > 0 ? 'right' : 'left';
        if (size < 25) text = 'Continue onto ' + road;
        else if (size < 60) text = 'Bear ' + dir + ' onto ' + road;
        else if (size < 155) text = 'Turn ' + dir + ' onto ' + road;
        else text = 'Make a U-turn onto ' + road;
      }
      steps.push({ text: text + ' for ' + formatDistance(leg.meters), street: leg.street,
        meters: Math.round(leg.meters), lat: +leg.start[0].toFixed(6), lng: +leg.start[1].toFixed(6) });
    }
    var total = 0;
    for (var s = 0; s < legs.length; s++) total += legs[s].meters;
    return { mode: mode, meters: Math.round(total), seconds: Math.round(seconds),
      minutes: Math.max(1, Math.round(seconds / 60)), distance: formatDistance(total), coords: coords, steps: steps };
  }

  // ------------------------------------------------------------------ planner

  /**
   * Plan a trip: drive from `from` to the parking spot with the shortest walk to `to`,
   * then walk the rest.
   *
   * from, to   addresses ("1060 W Addison St") or { lat, lng }
   * spots      ParkingSpots.decode(parking_spots.json)
   * options    candidates   how many nearby spots to compare by real walking distance (default 8)
   *            plus every ParkingSpots.nearest option: maxMeters, date, overnight, snow,
   *            sweeping, mainStreets, downtown
   *
   * Returns { ok: true, from, to, spot, drive, walk, alternatives } or
   *         { ok: false, reason, message } where reason is 'from_not_found', 'to_not_found',
   *         'no_spot' or 'no_route'.
   */
  function plan(g, spots, from, to, options) {
    var o = options || {};
    var finder = o.ParkingSpots || root.ParkingSpots ||
      (typeof module !== 'undefined' && module.require ? module.require('./parking-spots.js') : null);
    var a = typeof from === 'string' ? geocode(g, from) : from;
    var b = typeof to === 'string' ? geocode(g, to) : to;
    if (!a) return { ok: false, reason: 'from_not_found', message: 'Could not find the starting address.' };
    if (!b) return { ok: false, reason: 'to_not_found', message: 'Could not find the destination address.' };

    var search = {};
    for (var key in o) search[key] = o[key];
    search.limit = o.candidates || 8;
    var near = finder.nearest(spots, { lat: b.lat, lng: b.lng }, search);
    if (!near.length) {
      return { ok: false, reason: 'no_spot', from: a, to: b,
        message: 'No candidate parking within ' + formatDistance(search.maxMeters || 800) + ' of the destination.' };
    }

    // straight-line order is only a shortlist: rank by the walk along real streets
    var ranked = [];
    for (var i = 0; i < near.length; i++) {
      var walk = route(g, near[i], b, 'walk');
      if (walk) ranked.push({ spot: near[i], walk: walk });
    }
    ranked.sort(function (x, y) { return x.walk.meters - y.walk.meters; });

    for (var j = 0; j < ranked.length; j++) {
      var drive = route(g, a, ranked[j].spot, 'drive');
      if (!drive) continue;
      var chosen = ranked[j], others = [];
      for (var k = 0; k < ranked.length; k++) {
        if (k !== j) others.push({ spot: ranked[k].spot, walkMeters: ranked[k].walk.meters, walkMinutes: ranked[k].walk.minutes });
      }
      drive.steps.push({ text: 'Park on ' + chosen.spot.name, street: chosen.spot.street, meters: 0,
        lat: chosen.spot.lat, lng: chosen.spot.lng });
      chosen.walk.steps.push({ text: 'Arrive at ' + (typeof to === 'string' ? to : 'your destination'),
        street: null, meters: 0, lat: b.lat, lng: b.lng });
      return { ok: true, from: a, to: b, spot: chosen.spot, drive: drive, walk: chosen.walk,
        totalMinutes: drive.minutes + chosen.walk.minutes, alternatives: others };
    }
    return { ok: false, reason: 'no_route', from: a, to: b,
      message: 'Found parking near the destination but no driving route to it.' };
  }

  var api = { load: load, geocode: geocode, snap: snap, route: route, plan: plan,
    parseAddress: parseAddress, formatDistance: formatDistance, distanceMeters: distanceMeters };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.RoutePlanner = api; // also a global, so <script> tags and ES module imports both work
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
