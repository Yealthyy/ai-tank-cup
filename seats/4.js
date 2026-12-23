// 八角笼 E 队 bot.js 终稿
// state.tactic 可为空对象或缺省；字段说明（供第二轮指挥员使用）：
// range(120..600 理想交战距离，默认205), risk(0..1 越低越回避，默认0.42),
// aggression(0..1 默认0.58), dodge(0..1.6 默认1.08), expose(0..0.4 默认0.10),
// cover(0..1 越高越贴掩体), fire(0..1 越高越积极开火，默认0.55),
// bounce(0..1 越高越接受反弹，默认0.18), stance("kite"|"rush"|"turtle"|"hold"),
// approach("left"|"right"|"none"), retreat(true 保守拉开), reset(true 恢复默认)。
var _PI = Math.PI;
var _D2R = _PI / 180;
var _R2D = 180 / _PI;

function _clamp(v, a, b) {
  return v < a ? a : (v > b ? b : v);
}

function _normDeg(d) {
  var x = d % 360;
  if (x < 0) x += 360;
  return x;
}

function _addSeg(segs, ax, ay, bx, by) {
  var dx = bx - ax, dy = by - ay;
  var len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1e-6) return;
  segs.push({
    ax: ax, ay: ay, bx: bx, by: by,
    sx: dx, sy: dy,
    nx: -dy / len, ny: dx / len,
    len: len
  });
}

function _buildGeom(state) {
  var segs = [], rects = [];
  var walls = state.walls || [];
  var i, k;
  for (i = 0; i < walls.length; i++) {
    var w = walls[i];
    if (!w) continue;
    var ww = +w.w, hh = +w.h;
    if (!(ww > 0) || !(hh > 0)) continue;
    var cx = (+w.x) + ww / 2;
    var cy = (+w.y) + hh / 2;
    var ang = (+w.angle || 0) * _D2R;
    var c = Math.cos(ang), s = Math.sin(ang);
    var hw = ww / 2, hh2 = hh / 2;
    var lx = [-hw, hw, hw, -hw];
    var ly = [-hh2, -hh2, hh2, hh2];
    var px = [], py = [];
    for (k = 0; k < 4; k++) {
      px.push(cx + lx[k] * c - ly[k] * s);
      py.push(cy + lx[k] * s + ly[k] * c);
    }
    for (k = 0; k < 4; k++) {
      var n = (k + 1) % 4;
      _addSeg(segs, px[k], py[k], px[n], py[n]);
    }
    rects.push({ cx: cx, cy: cy, c: c, s: s, hw: hw, hh: hh2 });
  }
  var poly = state.polygon;
  if (!(poly && poly.length >= 3)) {
    var wmap = +state.width;
    if (!(wmap > 0)) wmap = 1100;
    var hmap = +state.height;
    if (!(hmap > 0)) hmap = 1100;
    poly = [
      { x: 0, y: 0 }, { x: wmap, y: 0 },
      { x: wmap, y: hmap }, { x: 0, y: hmap }
    ];
  }
  for (i = 0; i < poly.length; i++) {
    var a = poly[i];
    var b = poly[(i + 1) % poly.length];
    _addSeg(segs, +a.x, +a.y, +b.x, +b.y);
  }
  var ccx = 0, ccy = 0;
  for (i = 0; i < poly.length; i++) {
    ccx += +poly[i].x;
    ccy += +poly[i].y;
  }
  ccx /= poly.length;
  ccy /= poly.length;
  return { segs: segs, rects: rects, poly: poly, cx: ccx, cy: ccy };
}

function _raycast(ox, oy, dx, dy, geom, maxT) {
  var segs = geom.segs;
  var best = maxT + 1e-9;
  var bx = 0, by = 0, bnx = 0, bny = 0;
  var found = false;
  for (var i = 0; i < segs.length; i++) {
    var s = segs[i];
    var den = dx * s.sy - dy * s.sx;
    if (den > -1e-10 && den < 1e-10) continue;
    var qx = s.ax - ox;
    var qy = s.ay - oy;
    var t = (qx * s.sy - qy * s.sx) / den;
    if (t <= 1e-5 || t > maxT + 1e-7) continue;
    var u = (qx * dy - qy * dx) / den;
    if (u < -1e-7 || u > 1 + 1e-7) continue;
    if (t < best) {
      best = t;
      bnx = s.nx;
      bny = s.ny;
      bx = ox + dx * t;
      by = oy + dy * t;
      found = true;
    }
  }
  if (found) return { hit: true, t: best, x: bx, y: by, nx: bnx, ny: bny };
  return { hit: false, t: maxT };
}

function _pointInPoly(x, y, poly) {
  var inside = false;
  for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    var xi = +poly[i].x, yi = +poly[i].y;
    var xj = +poly[j].x, yj = +poly[j].y;
    if (((yi > y) !== (yj > y)) &&
        (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function _segDist(x, y, ax, ay, bx, by) {
  var dx = bx - ax, dy = by - ay;
  var l2 = dx * dx + dy * dy;
  if (l2 < 1e-9) {
    var ux = x - ax, uy = y - ay;
    return Math.sqrt(ux * ux + uy * uy);
  }
  var t = ((x - ax) * dx + (y - ay) * dy) / l2;
  t = _clamp(t, 0, 1);
  var qx = ax + t * dx, qy = ay + t * dy;
  var ex = x - qx, ey = y - qy;
  return Math.sqrt(ex * ex + ey * ey);
}

function _polyEdgeDist(x, y, poly) {
  var best = 1e18;
  for (var i = 0; i < poly.length; i++) {
    var a = poly[i];
    var b = poly[(i + 1) % poly.length];
    var d = _segDist(x, y, +a.x, +a.y, +b.x, +b.y);
    if (d < best) best = d;
  }
  return best;
}

function _rectDist(x, y, r) {
  var dx = x - r.cx, dy = y - r.cy;
  var lx = dx * r.c + dy * r.s;
  var ly = -dx * r.s + dy * r.c;
  var qx = _clamp(lx, -r.hw, r.hw);
  var qy = _clamp(ly, -r.hh, r.hh);
  var ex = lx - qx, ey = ly - qy;
  return Math.sqrt(ex * ex + ey * ey);
}

function _obstacleDist(x, y, geom) {
  var best = _polyEdgeDist(x, y, geom.poly);
  for (var i = 0; i < geom.rects.length; i++) {
    var d = _rectDist(x, y, geom.rects[i]);
    if (d < best) best = d;
  }
  return best;
}

function _canOccupy(x, y, state, geom) {
  if (!isFinite(x) || !isFinite(y)) return false;
  if (!_pointInPoly(x, y, geom.poly)) return false;
  if (_polyEdgeDist(x, y, geom.poly) < 7) return false;
  for (var i = 0; i < geom.rects.length; i++) {
    if (_rectDist(x, y, geom.rects[i]) < 14.6) return false;
  }
  var en = state.enemies || [];
  for (i = 0; i < en.length; i++) {
    var dx = x - en[i].x;
    var dy = y - en[i].y;
    if (dx * dx + dy * dy < 28.4 * 28.4) return false;
  }
  return true;
}

function _futureFree(x, y, geom) {
  if (!isFinite(x) || !isFinite(y)) return false;
  if (!_pointInPoly(x, y, geom.poly)) return false;
  if (_polyEdgeDist(x, y, geom.poly) < 4) return false;
  for (var i = 0; i < geom.rects.length; i++) {
    if (_rectDist(x, y, geom.rects[i]) < 11) return false;
  }
  return true;
}

function _hasLOS(x1, y1, x2, y2, geom) {
  var dx = x2 - x1, dy = y2 - y1;
  var d = Math.sqrt(dx * dx + dy * dy);
  if (d < 1) return true;
  var ux = dx / d, uy = dy / d;
  var w = _raycast(x1, y1, ux, uy, geom, d - 0.5);
  return !w.hit;
}

function _getRules(state) {
  var r = state.rules || {};
  var out = {};
  out.bulletSpeed = (r.bulletSpeed > 0) ? +r.bulletSpeed : 270;
  out.bulletLife = (r.bulletLife > 0) ? +r.bulletLife : 5;
  out.maxBounces = (r.maxBounces != null) ? +r.maxBounces : 6;
  out.maxLiveShells = (r.maxLiveShells > 0) ? +r.maxLiveShells : 8;
  out.hz = (r.hz > 0) ? +r.hz : 60;
  out.reload = (r.reload != null) ? +r.reload : 0.2;
  return out;
}

function _getParams(state) {
  var P = {
    range: 205, risk: 0.42, aggression: 0.58, dodge: 1.08,
    expose: 0.10, fire: 0.55, bounce: 0.18,
    approach: "", stance: ""
  };
  var t = state.tactic;
  if (!t || typeof t !== "object") return P;
  if (t.reset === true) return P;
  var stance = (typeof t.stance === "string") ? t.stance.toLowerCase() : "";
  P.stance = stance;
  if (stance === "turtle" || stance === "defend") {
    P.range = 330; P.aggression = 0.2; P.dodge = 1.15; P.expose = 0.14;
    P.bounce = 0.08;
  } else if (stance === "rush" || stance === "attack") {
    P.range = 150; P.aggression = 0.9; P.dodge = 0.92; P.expose = 0.06;
    P.bounce = 0.28;
  } else if (stance === "kite") {
    P.range = 285; P.aggression = 0.35; P.dodge = 1.1; P.expose = 0.10;
    P.bounce = 0.12;
  } else if (stance === "hold") {
    P.range = 260; P.aggression = 0.4; P.dodge = 1.1; P.expose = 0.13;
    P.bounce = 0.16;
  }
  var hasRange = false, hasAgg = false, hasDodge = false;
  if (typeof t.aggression === "number" && isFinite(t.aggression)) {
    P.aggression = _clamp(t.aggression, 0, 1);
    hasAgg = true;
  }
  if (typeof t.range === "number" && isFinite(t.range)) {
    P.range = _clamp(t.range, 120, 600);
    hasRange = true;
  }
  if (hasAgg && !hasRange) {
    P.range = _clamp(340 - 200 * P.aggression, 120, 600);
  }
  if (typeof t.risk === "number" && isFinite(t.risk)) {
    P.risk = _clamp(t.risk, 0, 1);
  }
  if (typeof t.dodge === "number" && isFinite(t.dodge)) {
    P.dodge = _clamp(t.dodge, 0, 1.6);
    hasDodge = true;
  }
  if (typeof t.cover === "number" && isFinite(t.cover)) {
    P.expose = _clamp(0.02 + 0.18 * (1 - _clamp(t.cover, 0, 1)), 0, 0.3);
  }
  if (typeof t.expose === "number" && isFinite(t.expose)) {
    P.expose = _clamp(t.expose, 0, 0.4);
  }
  if (typeof t.fire === "number" && isFinite(t.fire)) {
    P.fire = _clamp(t.fire, 0, 1);
  }
  if (typeof t.bounce === "number" && isFinite(t.bounce)) {
    P.bounce = _clamp(t.bounce, 0, 1);
  }
  if (typeof t.approach === "string") {
    P.approach = t.approach.toLowerCase();
  }
  if (t.retreat === true) {
    if (!hasRange) P.range = 450;
    else if (P.range < 380) P.range = 380;
    if (P.aggression > 0.1) P.aggression = 0.1;
    if (!hasDodge && P.dodge < 1.15) P.dodge = 1.15;
    if (P.expose < 0.14) P.expose = 0.14;
    if (P.bounce > 0.10) P.bounce = 0.10;
  }
  return P;
}

function _updateBulletMemory(state, memory) {
  var bt = memory.bt || {};
  var seen = {};
  var bl = state.bullets || [];
  for (var i = 0; i < bl.length; i++) {
    var id = bl[i].id;
    if (!bt[id]) bt[id] = { tick: state.tick };
    seen[id] = 1;
  }
  for (var k in bt) {
    if (!seen[k]) delete bt[k];
  }
  memory.bt = bt;
}

function _updateEnemies(state, memory, hz) {
  var oldMap = memory.e || {};
  var newMap = {};
  var en = state.enemies || [];
  var tick = state.tick;
  for (var i = 0; i < en.length; i++) {
    var e = en[i];
    if (!e) continue;
    var old = oldMap[e.id];
    var oldVx = old ? (+old.vx || 0) : 0;
    var oldVy = old ? (+old.vy || 0) : 0;
    var hist = (old && old.hist) ? old.hist.slice() : [];
    if (hist.length && hist[hist.length - 1].t === tick) {
      hist[hist.length - 1] = { t: tick, x: +e.x, y: +e.y };
    } else {
      hist.push({ t: tick, x: +e.x, y: +e.y });
    }
    var resetVel = false;
    if (hist.length >= 2) {
      var hA = hist[hist.length - 2];
      var hB = hist[hist.length - 1];
      var dtj = (hB.t - hA.t) / hz;
      if (dtj > 1e-6) {
        var jx = hB.x - hA.x, jy = hB.y - hA.y;
        if (Math.sqrt(jx * jx + jy * jy) > 130 * dtj + 2.5) {
          hist = [hB];
          resetVel = true;
        }
      }
    }
    while (hist.length > 6) hist.shift();
    var vx = 0, vy = 0;
    var haveRaw = false;
    if (hist.length >= 2) {
      var h0 = hist[0];
      var h1 = hist[hist.length - 1];
      var dt = (h1.t - h0.t) / hz;
      if (dt > 1e-5) {
        var rawx = (h1.x - h0.x) / dt;
        var rawy = (h1.y - h0.y) / dt;
        var rsp = Math.sqrt(rawx * rawx + rawy * rawy);
        if (rsp > 125) {
          rawx = rawx * 125 / rsp;
          rawy = rawy * 125 / rsp;
        }
        vx = rawx;
        vy = rawy;
        haveRaw = true;
      }
    }
    if (resetVel) {
      vx = 0;
      vy = 0;
      haveRaw = true;
    }
    if (haveRaw) {
      var span = (hist.length >= 2) ?
        (hist[hist.length - 1].t - hist[0].t) / hz : 0;
      var alpha = span >= 0.05 ? 0.78 : (span >= 0.02 ? 0.55 : 0.3);
      if (resetVel) alpha = 1;
      vx = vx * alpha + oldVx * (1 - alpha);
      vy = vy * alpha + oldVy * (1 - alpha);
    } else {
      vx = oldVx * 0.9;
      vy = oldVy * 0.9;
    }
    var fsp = Math.sqrt(vx * vx + vy * vy);
    if (fsp > 105) {
      vx = vx * 105 / fsp;
      vy = vy * 105 / fsp;
    }
    newMap[e.id] = {
      x: +e.x, y: +e.y, t: tick,
      vx: vx, vy: vy, hist: hist
    };
  }
  memory.e = newMap;
  return newMap;
}

function _hitMovingTank(px, py, vx, vy, t0, segT, ex, ey, evx, evy, R) {
  var rx = ex + evx * t0 - px;
  var ry = ey + evy * t0 - py;
  var c = rx * rx + ry * ry - R * R;
  if (c <= 0) return 0;
  var rvx = evx - vx;
  var rvy = evy - vy;
  var a = rvx * rvx + rvy * rvy;
  if (a < 1e-9) return -1;
  var b = 2 * (rx * rvx + ry * rvy);
  if (b >= 0) return -1;
  var D = b * b - 4 * a * c;
  if (D < 0) return -1;
  var sq = Math.sqrt(D);
  var s = (-b - sq) / (2 * a);
  if (s >= -1e-6 && s <= segT + 1e-6) {
    return s < 0 ? 0 : s;
  }
  return -1;
}

function _pathSegments(angle, me, state, geom, rules, maxT) {
  var bs = rules.bulletSpeed;
  var dx = Math.cos(angle), dy = Math.sin(angle);
  var mlen = 21;
  var w0 = _raycast(me.x, me.y, dx, dy, geom, 21.5);
  if (w0.hit) {
    var ml = w0.t - 4;
    if (ml < 0) ml = 0;
    if (ml < mlen) mlen = ml;
  }
  var en = state.enemies || [];
  for (var i = 0; i < en.length; i++) {
    var e2 = en[i];
    if (!e2) continue;
    var rx = e2.x - me.x, ry = e2.y - me.y;
    var proj = rx * dx + ry * dy;
    if (proj > 0 && proj < mlen + 18) {
      var perp2 = rx * rx + ry * ry - proj * proj;
      if (perp2 < 18 * 18) {
        var lim = proj - Math.sqrt(18 * 18 - perp2) - 1;
        if (lim < mlen) mlen = lim > 0 ? lim : 0;
      }
    }
  }
  var px = me.x + dx * mlen;
  var py = me.y + dy * mlen;
  var vx = dx * bs, vy = dy * bs;
  var t = 0, bounces = 0;
  var life = rules.bulletLife;
  var maxB = rules.maxBounces;
  var limit = (maxT != null) ? Math.min(life, maxT) : life;
  var segs = [];
  for (var it = 0; it < 16 && t < limit - 1e-5; it++) {
    var ux = vx / bs, uy = vy / bs;
    var rem = limit - t;
    if (rem <= 1e-6) break;
    var w = _raycast(px, py, ux, uy, geom, bs * rem);
    var dist = w.hit ? w.t : bs * rem;
    var dt = dist / bs;
    if (dt < 1e-7) {
      if (!w.hit) break;
      if (bounces >= maxB) break;
      var dot0 = vx * w.nx + vy * w.ny;
      vx -= 2 * dot0 * w.nx;
      vy -= 2 * dot0 * w.ny;
      bounces++;
      px = w.x + (vx / bs) * 0.05;
      py = w.y + (vy / bs) * 0.05;
      t += 0.05 / bs;
      continue;
    }
    segs.push({
      x0: px, y0: py,
      x1: px + ux * dist, y1: py + uy * dist,
      t0: t, t1: t + dt,
      vx: vx, vy: vy, b: bounces
    });
    t += dt;
    if (!w.hit) break;
    if (bounces >= maxB) break;
    var dot = vx * w.nx + vy * w.ny;
    vx -= 2 * dot * w.nx;
    vy -= 2 * dot * w.ny;
    bounces++;
    px = w.x + (vx / bs) * 0.05;
    py = w.y + (vy / bs) * 0.05;
    t += 0.05 / bs;
  }
  return segs;
}

function _hitScenario(segs, sx, sy, svx, svy, R) {
  var best = null;
  for (var i = 0; i < segs.length; i++) {
    var g = segs[i];
    var st = _hitMovingTank(g.x0, g.y0, g.vx, g.vy,
      g.t0, g.t1 - g.t0, sx, sy, svx, svy, R);
    if (st >= 0) {
      var tt = g.t0 + st;
      if (best === null || tt < best.t) {
        best = { t: tt, b: g.b };
      }
    }
  }
  return best;
}

function _leadAngle(px, py, ex, ey, evx, evy, bs) {
  var ddx = ex - px, ddy = ey - py;
  var t = Math.sqrt(ddx * ddx + ddy * ddy) / bs;
  for (var i = 0; i < 3; i++) {
    var qx = ex + evx * t;
    var qy = ey + evy * t;
    var dx = qx - px, dy = qy - py;
    t = Math.sqrt(dx * dx + dy * dy) / bs;
  }
  return Math.atan2(ey + evy * t - py, ex + evx * t - px);
}

function _pushScenario(scens, e, geom, sx, sy, w) {
  var sp = Math.sqrt(sx * sx + sy * sy);
  if (sp > 105) {
    sx = sx * 105 / sp;
    sy = sy * 105 / sp;
  }
  var v1 = _futureFree(e.x + sx * 0.35, e.y + sy * 0.35, geom);
  var v2 = _futureFree(e.x + sx * 0.85, e.y + sy * 0.85, geom);
  if (!v1) w *= 0.25;
  if (!v2) w *= 0.55;
  if (w > 0.002) scens.push({ vx: sx, vy: sy, w: w });
}

function _buildTargets(state, me, geom, velMap) {
  var en = state.enemies || [];
  var out = [];
  var scores = state.scores || [];
  for (var i = 0; i < en.length; i++) {
    var e = en[i];
    if (!e) continue;
    var vel = velMap[e.id] || { vx: 0, vy: 0 };
    var vx = +vel.vx || 0, vy = +vel.vy || 0;
    var sp0 = Math.sqrt(vx * vx + vy * vy);
    if (sp0 < 9) {
      vx = 0;
      vy = 0;
    }
    var rx = +e.x - me.x, ry = +e.y - me.y;
    var rl = Math.sqrt(rx * rx + ry * ry);
    var px, py;
    if (rl > 1e-3) {
      px = -ry / rl;
      py = rx / rl;
    } else {
      px = 1;
      py = 0;
    }
    var scens = [];
    _pushScenario(scens, e, geom, vx, vy, 0.42);
    _pushScenario(scens, e, geom, vx + px * 85, vy + py * 85, 0.15);
    _pushScenario(scens, e, geom, vx - px * 85, vy - py * 85, 0.15);
    _pushScenario(scens, e, geom, px * 100, py * 100, 0.08);
    _pushScenario(scens, e, geom, -px * 100, -py * 100, 0.08);
    _pushScenario(scens, e, geom, 0, 0, 0.07);
    _pushScenario(scens, e, geom, -vx * 0.5, -vy * 0.5, 0.05);
    if (!scens.length) {
      scens.push({ vx: vx, vy: vy, w: 0.5 });
    }
    var pri = 1;
    var est = (scores && scores[e.team] != null) ? +scores[e.team] : 0;
    if (isFinite(est)) {
      if (est > 5) est = 5;
      pri += 0.15 * est;
    }
    var eaim = +e.aim;
    if (isFinite(eaim) && (+e.cooldown || 0) <= 0.25) {
      var toMe = _normDeg(Math.atan2(me.y - e.y, me.x - e.x) * _R2D);
      var df = Math.abs(_normDeg(toMe - eaim));
      if (df > 180) df = 360 - df;
      if (df < 15) pri += 0.18;
    }
    if (rl < 150) pri += 0.06;
    out.push({ e: e, scens: scens, pri: pri });
  }
  return out;
}

function _evalShot(segs, targets, me, P) {
  var bounceBase = 0.85 - 0.30 * P.bounce;
  if (bounceBase < 0.4) bounceBase = 0.4;
  if (bounceBase > 0.95) bounceBase = 0.95;
  var score = 0, bestT = 1e9, bestE = null;
  var i, j;
  for (i = 0; i < targets.length; i++) {
    var td = targets[i];
    var contrib = 0, hitT = 1e9;
    for (j = 0; j < td.scens.length; j++) {
      var sc = td.scens[j];
      if (sc.w <= 0.002) continue;
      var h = _hitScenario(segs, td.e.x, td.e.y, sc.vx, sc.vy, 18.2);
      if (h) {
        var dec = Math.exp(-h.t * 1.35);
        var bf = Math.pow(bounceBase, h.b);
        contrib += sc.w * dec * bf;
        if (h.t < hitT) hitT = h.t;
      }
    }
    if (contrib > 0) {
      score += contrib * td.pri;
      if (hitT < bestT) {
        bestT = hitT;
        bestE = td.e;
      }
    }
  }
  if (score <= 0) return { score: 0, time: 99, enemy: null };
  var selfPen = 1;
  for (i = 0; i < segs.length; i++) {
    var g = segs[i];
    if (g.b >= 1 && g.t0 < 1.6) {
      var d = _segDist(me.x, me.y, g.x0, g.y0, g.x1, g.y1);
      if (d < 25) {
        if (g.t0 < 0.55) selfPen = Math.min(selfPen, 0.16);
        else selfPen = Math.min(selfPen, 0.50);
      }
    }
  }
  score *= selfPen;
  if (score > 1.6) score = 1.6;
  return { score: score, time: bestT, enemy: bestE };
}

function _cheapAim(state, me, velMap, rules) {
  var en = state.enemies || [];
  if (!en.length) return 0;
  var best = en[0], bd2 = 1e18;
  for (var i = 0; i < en.length; i++) {
    var dx = en[i].x - me.x, dy = en[i].y - me.y;
    var d2 = dx * dx + dy * dy;
    if (d2 < bd2) {
      bd2 = d2;
      best = en[i];
    }
  }
  var vel = velMap[best.id] || { vx: 0, vy: 0 };
  return _leadAngle(me.x, me.y, best.x, best.y,
    +vel.vx || 0, +vel.vy || 0, rules.bulletSpeed);
}

function _chooseAim(state, geom, me, P, velMap, rules, canFire, mine, memory) {
  var en = state.enemies || [];
  if (!en.length) return { angle: 0, fire: false, score: 0 };
  if (!canFire) {
    return {
      angle: _cheapAim(state, me, velMap, rules),
      fire: false, score: 0
    };
  }
  var cache = memory.aimCache;
  if (cache && cache.tick != null && state.tick - cache.tick < 2 &&
      cache.fire === false && isFinite(cache.angle)) {
    return { angle: cache.angle, fire: false, score: cache.score || 0 };
  }
  var targets = _buildTargets(state, me, geom, velMap);
  if (!targets.length) {
    return { angle: 0, fire: false, score: 0 };
  }
  var bs = rules.bulletSpeed;
  var maxT = Math.min(rules.bulletLife, 1.75);
  var cands = [], seen = {};
  var i, j;
  function addCand(a) {
    if (!isFinite(a)) return;
    var k = Math.round(a * 200);
    if (seen[k]) return;
    seen[k] = 1;
    cands.push(a);
  }
  for (i = 0; i < targets.length; i++) {
    var td = targets[i];
    var e = td.e;
    for (j = 0; j < td.scens.length; j++) {
      var sc = td.scens[j];
      addCand(_leadAngle(me.x, me.y, e.x, e.y, sc.vx, sc.vy, bs));
    }
    addCand(Math.atan2(e.y - me.y, e.x - me.x));
  }
  for (var deg = 0; deg < 360; deg += 5) {
    addCand(deg * _D2R);
  }
  var results = [];
  for (i = 0; i < cands.length; i++) {
    var ang = cands[i];
    var segs = _pathSegments(ang, me, state, geom, rules, maxT);
    if (!segs.length) continue;
    var r = _evalShot(segs, targets, me, P);
    r.angle = ang;
    results.push(r);
  }
  if (!results.length) {
    var dA = Math.atan2(en[0].y - me.y, en[0].x - me.x);
    memory.aimCache = { tick: state.tick, angle: dA, score: 0, fire: false };
    return { angle: dA, fire: false, score: 0 };
  }
  results.sort(function (a, b) { return b.score - a.score; });
  var baseN = Math.min(3, results.length);
  var refine = [];
  var offs = [-4, -2.5, -1.2, 1.2, 2.5, 4];
  for (var q = 0; q < baseN; q++) {
    var ba = results[q].angle;
    for (var oi = 0; oi < offs.length; oi++) {
      var na = ba + offs[oi] * _D2R;
      var sg = _pathSegments(na, me, state, geom, rules, maxT);
      if (!sg.length) continue;
      var rr = _evalShot(sg, targets, me, P);
      rr.angle = na;
      refine.push(rr);
    }
  }
  for (i = 0; i < refine.length; i++) results.push(refine[i]);
  var best = results[0];
  for (i = 1; i < results.length; i++) {
    if (results[i].score > best.score) best = results[i];
  }
  if (best.score <= 0) {
    best.angle = Math.atan2(en[0].y - me.y, en[0].x - me.x);
  }
  var th = 0.055;
  if (mine >= 7) th = 0.27;
  else if (mine >= 6) th = 0.19;
  else if (mine >= 5) th = 0.135;
  else if (mine >= 4) th = 0.095;
  else if (mine >= 3) th = 0.070;
  th *= (1.35 - 0.65 * P.fire);
  var fire = (best.score > th && best.time < 1.65);
  memory.aimCache = {
    tick: state.tick, angle: best.angle,
    score: best.score, fire: fire
  };
  return { angle: best.angle, fire: fire, score: best.score };
}

function _predictBulletSegs(b, geom, rules, age, H) {
  var vx = +b.vx, vy = +b.vy;
  var spd = Math.sqrt(vx * vx + vy * vy);
  if (spd < 1e-6) return [];
  var life = rules.bulletLife - age;
  if (life <= 1e-4) return [];
  var maxT = Math.min(H, life);
  var px = +b.x, py = +b.y;
  var t = 0;
  var bounces = b.bounces || 0;
  var maxB = rules.maxBounces;
  var out = [];
  for (var it = 0; it < 12 && t < maxT - 1e-6; it++) {
    var rem = Math.min(life - t, maxT - t);
    if (rem <= 1e-5) break;
    var ux = vx / spd, uy = vy / spd;
    var maxDist = spd * rem;
    var w = _raycast(px, py, ux, uy, geom, maxDist);
    var dist = w.hit ? w.t : maxDist;
    var dt = dist / spd;
    if (dt < 1e-7) {
      if (!w.hit) break;
      if (bounces >= maxB) break;
      var dot0 = vx * w.nx + vy * w.ny;
      vx -= 2 * dot0 * w.nx;
      vy -= 2 * dot0 * w.ny;
      bounces++;
      px = w.x + (vx / spd) * 0.05;
      py = w.y + (vy / spd) * 0.05;
      t += 0.05 / spd;
      continue;
    }
    out.push({
      x0: px, y0: py,
      x1: px + ux * dist, y1: py + uy * dist,
      t0: t, t1: t + dt, b: bounces
    });
    t += dt;
    if (!w.hit) break;
    if (bounces >= maxB) break;
    var dot = vx * w.nx + vy * w.ny;
    vx -= 2 * dot * w.nx;
    vy -= 2 * dot * w.ny;
    bounces++;
    px = w.x + (vx / spd) * 0.05;
    py = w.y + (vy / spd) * 0.05;
    t += 0.05 / spd;
  }
  return out;
}

function _sampleThreats(state, geom, me, memory, rules, H, dt) {
  var N = Math.round(H / dt);
  var byK = [];
  for (var k = 0; k <= N; k++) byK.push([]);
  var bl = state.bullets || [];
  var bt = memory.bt || {};
  var hz = rules.hz;
  for (var i = 0; i < bl.length; i++) {
    var b = bl[i];
    if (!b) continue;
    var rec = bt[b.id];
    var age = 0;
    if (rec && rec.tick != null) age = (state.tick - rec.tick) / hz;
    if (age < 0) age = 0;
    if (age > rules.bulletLife + 0.01) continue;
    var segs = _predictBulletSegs(b, geom, rules, age, H);
    if (!segs.length) continue;
    var own = (b.owner === me.id);
    var sameTeam = (b.team === me.team);
    for (k = 0; k <= N; k++) {
      var tt = k * dt;
      var posx = 0, posy = 0, bc = 0, ok = false;
      for (var s = 0; s < segs.length; s++) {
        var g = segs[s];
        if (tt >= g.t0 - 1e-5 && tt <= g.t1 + 1e-5) {
          var span = g.t1 - g.t0;
          var f = span > 1e-9 ? (tt - g.t0) / span : 0;
          if (f < 0) f = 0;
          if (f > 1) f = 1;
          posx = g.x0 + (g.x1 - g.x0) * f;
          posy = g.y0 + (g.y1 - g.y0) * f;
          bc = g.b;
          ok = true;
          break;
        }
      }
      if (!ok) continue;
      var dangerous;
      if (own) dangerous = (bc >= 1);
      else if (sameTeam) dangerous = true;
      else dangerous = true;
      if (dangerous) byK[k].push({ x: posx, y: posy });
    }
  }
  return { byK: byK, N: N, dt: dt };
}

function _evalMove(dx, dy, speed, state, geom, me, P, threat,
                   strafeSide, strafeW) {
  var x = me.x, y = me.y;
  var pen = 0, blocked = 0;
  var dt = threat.dt;
  var N = threat.N;
  var byK = threat.byK;
  var safety = 30 + 12 * (1 - P.risk);
  var dodgeW = P.dodge * (0.70 + 0.70 * (1 - P.risk));
  var danger2 = 18.5 * 18.5;
  var k, i;
  for (k = 0; k <= N; k++) {
    if (k > 0 && speed > 0) {
      var step = 100 * speed * dt;
      var nx = x + dx * step;
      var ny = y + dy * step;
      if (_canOccupy(nx, ny, state, geom)) {
        x = nx;
        y = ny;
      } else {
        blocked++;
      }
    }
    var arr = byK[k];
    for (i = 0; i < arr.length; i++) {
      var q = arr[i];
      var vx = x - q.x, vy = y - q.y;
      var d2 = vx * vx + vy * vy;
      if (d2 < safety * safety) {
        var d = Math.sqrt(d2);
        var tt = (safety - d) / safety;
        pen += tt * tt * tt * 110 * dodgeW;
        if (d2 < danger2) pen += 480 * dodgeW;
      }
    }
  }
  pen += blocked * 0.9;
  var en = state.enemies || [];
  var bestD2 = 1e18, nearest = null;
  for (i = 0; i < en.length; i++) {
    var ex = x - en[i].x, ey = y - en[i].y;
    var d2e = ex * ex + ey * ey;
    if (d2e < bestD2) {
      bestD2 = d2e;
      nearest = en[i];
    }
  }
  if (nearest) {
    var dmin = Math.sqrt(bestD2);
    var df = (dmin - P.range) / 160;
    pen += df * df * (0.55 + 0.45 * P.aggression);
    if (dmin < 70) {
      pen += ((70 - dmin) / 70) * (0.9 - 0.4 * P.aggression);
    }
    if (strafeW > 0 && strafeSide) {
      var rrx = me.x - nearest.x;
      var rry = me.y - nearest.y;
      var rrn = Math.sqrt(rrx * rrx + rry * rry) || 1;
      var tx = -rry / rrn * strafeSide;
      var ty = rrx / rrn * strafeSide;
      var disp = (x - me.x) * tx + (y - me.y) * ty;
      pen -= disp * strafeW;
    }
  }
  var dwall = _obstacleDist(x, y, geom);
  if (dwall < 50) {
    var wq = (50 - dwall) / 50;
    pen += wq * wq * 0.55;
  }
  if (en.length) {
    var exposed = 0, aimed = 0;
    for (i = 0; i < en.length; i++) {
      var e = en[i];
      if (_hasLOS(x, y, e.x, e.y, geom)) {
        exposed++;
        var aimv = +e.aim;
        if (isFinite(aimv) && (+e.cooldown || 0) <= 0.25) {
          var ang = _normDeg(Math.atan2(y - e.y, x - e.x) * _R2D);
          var diff = Math.abs(_normDeg(ang - aimv));
          if (diff > 180) diff = 360 - diff;
          if (diff < 12) aimed++;
        }
      }
    }
    if (P.expose > 0 && exposed > 1) {
      pen += (exposed - 1) * P.expose;
    }
    if (aimed > 0) pen += aimed * 0.12;
    if (exposed === 0) pen += 0.10;
  }
  var z = state.zone;
  if (z && z.active) {
    var zx = +z.x, zy = +z.y;
    if (!isFinite(zx)) zx = (+state.width || 1100) / 2;
    if (!isFinite(zy)) zy = (+state.height || 1100) / 2;
    var zr = (z.radius != null && isFinite(+z.radius)) ? +z.radius : 900;
    var dzx = x - zx, dzy = y - zy;
    var dz = Math.sqrt(dzx * dzx + dzy * dzy);
    var safe = Math.max(0, zr - 18);
    if (dz > safe) {
      var qz = (dz - safe) / 18;
      pen += 6 + qz * qz * 8;
    } else {
      pen += (dz / Math.max(1, zr)) * 0.04;
    }
  }
  pen += (1 - speed) * 0.008;
  return pen;
}

function _chooseMove(state, geom, me, P, threat) {
  var en = state.enemies || [];
  var dirs = [];
  var i;
  for (var deg = 0; deg < 360; deg += 15) {
    dirs.push({
      x: Math.cos(deg * _D2R),
      y: Math.sin(deg * _D2R)
    });
  }
  function addAngle(ang) {
    if (!isFinite(ang)) return;
    dirs.push({ x: Math.cos(ang), y: Math.sin(ang) });
  }
  var z = state.zone;
  if (z && z.active) {
    addAngle(Math.atan2((+z.y || 0) - me.y, (+z.x || 0) - me.x));
  }
  var nearest = null, nd2 = 1e18;
  for (i = 0; i < en.length; i++) {
    var ddx = en[i].x - me.x, ddy = en[i].y - me.y;
    var dd = ddx * ddx + ddy * ddy;
    if (dd < nd2) {
      nd2 = dd;
      nearest = en[i];
    }
  }
  if (nearest) {
    var ang = Math.atan2(nearest.y - me.y, nearest.x - me.x);
    addAngle(ang);
    addAngle(ang + _PI);
    addAngle(ang + _PI / 2);
    addAngle(ang - _PI / 2);
    if (P.approach === "left") addAngle(ang + _PI / 2);
    else if (P.approach === "right") addAngle(ang - _PI / 2);
  }
  if (_obstacleDist(me.x, me.y, geom) < 70) {
    addAngle(Math.atan2(geom.cy - me.y, geom.cx - me.x));
  }
  var bl = state.bullets || [];
  var cnt = 0;
  for (i = 0; i < bl.length && cnt < 6; i++) {
    var b = bl[i];
    if (!b) continue;
    if (b.owner === me.id && (b.bounces || 0) < 1) continue;
    var bdx = me.x - b.x, bdy = me.y - b.y;
    if (bdx * bdx + bdy * bdy < 300 * 300) {
      addAngle(Math.atan2(bdy, bdx));
      var va = Math.atan2(+b.vy || 0, +b.vx || 0);
      addAngle(va + _PI / 2);
      addAngle(va - _PI / 2);
      cnt++;
    }
  }
  var strafeSide = 1, strafeW = 0.0012;
  if (P.approach === "left") {
    strafeSide = 1;
    strafeW = 0.0022;
  } else if (P.approach === "right") {
    strafeSide = -1;
    strafeW = 0.0022;
  } else if (P.approach === "none" || P.approach === "off") {
    strafeSide = 0;
    strafeW = 0;
  } else {
    var sec = Math.floor((+state.t) || 0);
    var h = ((sec * 2654435761 + (me.id || 1) * 97 +
      Math.round(me.x) * 3 + Math.round(me.y) * 5) >>> 0);
    strafeSide = (h & 1) ? 1 : -1;
  }
  var bestScore = _evalMove(0, 0, 0, state, geom, me, P, threat,
    strafeSide, strafeW);
  var bestAng = 0, bestSpd = 0;
  var speeds = [1, 0.5];
  for (var d = 0; d < dirs.length; d++) {
    var ux = dirs[d].x, uy = dirs[d].y;
    for (var si = 0; si < speeds.length; si++) {
      var sp = speeds[si];
      var sc = _evalMove(ux, uy, sp, state, geom, me, P, threat,
        strafeSide, strafeW);
      if (sc < bestScore) {
        bestScore = sc;
        bestAng = Math.atan2(uy, ux);
        bestSpd = sp;
      }
    }
  }
  return { angle: bestAng, speed: bestSpd, score: bestScore };
}

function decide(state, memory) {
  if (!memory || typeof memory !== "object") memory = {};
  var me = state.me;
  if (!me) return { move: 0, speed: 0, aim: 0, fire: false };
  var rules = _getRules(state);
  var P = _getParams(state);
  var geom = _buildGeom(state);
  _updateBulletMemory(state, memory);
  var velMap = _updateEnemies(state, memory, rules.hz);
  var threat = _sampleThreats(state, geom, me, memory, rules, 0.8, 0.04);
  var mv = _chooseMove(state, geom, me, P, threat);
  var mine = 0;
  var bl = state.bullets || [];
  for (var i = 0; i < bl.length; i++) {
    if (bl[i].owner === me.id) mine++;
  }
  var canFire = ((me.cooldown || 0) <= 0 && mine < rules.maxLiveShells);
  var aim = _chooseAim(state, geom, me, P, velMap, rules,
    canFire, mine, memory);
  return {
    move: _normDeg(mv.angle * _R2D),
    speed: _clamp(mv.speed, 0, 1),
    aim: _normDeg(aim.angle * _R2D),
    fire: !!aim.fire
  };
}