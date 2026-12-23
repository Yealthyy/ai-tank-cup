/*
 * Octagon Cage (CUP-08-v8) Bot - Contestant D (Draft 3 - Final)
 *
 * Round 2 Commander Guide - Supported state.tactic fields (all optional):
 *   mode:         "balanced" | "hunt" | "survive" | "kite" | "brawl" | "flank"
 *                 Preset weighting profile. Default "balanced".
 *   aggression:   0..1  Fire eagerness & pressure weight. Higher shoots more often.
 *   risk:         0..1  Tolerance for tighter bullet clearance & self-rebound margin.
 *   approach:     "auto" | "left" | "right" | "direct"
 *                 Preferred lateral strafe/flank/push direction relative to target.
 *   targetTeam:   0..7 or null  Extra priority bonus on specified team (e.g. leader).
 *   avoidTeam:    0..7 or null  Extra spacing repulsion away from specified team.
 *   focusLeader:  boolean       If true, prioritizes the current highest-score alive team.
 *   holdRange:    120..700      Preferred engagement distance to target/nearest enemy.
 *   preferX:      number|null   Soft map anchor X coordinate (0..width).
 *   preferY:      number|null   Soft map anchor Y coordinate (0..height).
 *   bankBias:     0..1          Preference/threshold multiplier for 1- & 2-bounce shots.
 *   shellReserve: 0..6          Minimum live shells reserved for close defense/sure kills.
 *   reset:        boolean       If true, ignores other fields and reverts to defaults.
 *
 * Non-finite numbers and invalid types are safely clamped or ignored.
 * No scheduling fields are read. Pure deterministic function; no Math.random or clock.
 */

function decide(state, memory) {
  "use strict";

  var DEG = Math.PI / 180;
  var RAD = 180 / Math.PI;
  var TANK_R = 14;
  var BULLET_R = 4;
  var HIT_R = TANK_R + BULLET_R;
  var MUZZLE_LEN = 21;
  var TANK_SPEED = 100;

  function isFin(v) {
    return typeof v === "number" && isFinite(v);
  }

  function isInt(v) {
    return isFin(v) && Math.floor(v) === v;
  }

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function hypot(x, y) {
    return Math.sqrt(x * x + y * y);
  }

  function num(v, fallback) {
    return isFin(v) ? v : fallback;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function normAngleDeg(a) {
    if (!isFin(a)) return 0;
    var r = a % 360;
    if (r >= 180) r -= 360;
    if (r < -180) r += 360;
    return r;
  }

  function angleDiffDeg(a, b) {
    return normAngleDeg(a - b);
  }

  function pointToSegDist(px, py, x0, y0, x1, y1) {
    var dx = x1 - x0;
    var dy = y1 - y0;
    var lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-8) return hypot(px - x0, py - y0);
    var t = clamp(((px - x0) * dx + (py - y0) * dy) / lenSq, 0, 1);
    return hypot(px - (x0 + dx * t), py - (y0 + dy * t));
  }

  function round1(v) {
    return isFin(v) ? Math.round(v * 10) / 10 : 0;
  }

  function round2(v) {
    return isFin(v) ? Math.round(v * 100) / 100 : 0;
  }

  function round3(v) {
    return isFin(v) ? Math.round(v * 1000) / 1000 : 0;
  }

  function sanitizeWhy(s) {
    return String(s || "").replace(/[<>\r\n]/g, "").slice(0, 24);
  }

  function parseTactic(raw, width, height) {
    var def = {
      mode: "balanced",
      aggression: 0.62,
      risk: 0.28,
      approach: "auto",
      targetTeam: null,
      avoidTeam: null,
      focusLeader: false,
      holdRange: 300,
      preferX: null,
      preferY: null,
      bankBias: 0.60,
      shellReserve: 2,
      hasCustomHoldRange: false
    };
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.reset === true) {
      return def;
    }

    var mode = typeof raw.mode === "string" ? raw.mode : "balanced";
    if (mode === "hunt") {
      def.aggression = 0.80; def.risk = 0.44; def.holdRange = 225; def.bankBias = 0.70; def.shellReserve = 1;
    } else if (mode === "survive") {
      def.aggression = 0.36; def.risk = 0.14; def.holdRange = 450; def.bankBias = 0.46; def.shellReserve = 4;
    } else if (mode === "kite") {
      def.aggression = 0.54; def.risk = 0.22; def.holdRange = 410; def.bankBias = 0.66; def.shellReserve = 3;
    } else if (mode === "brawl") {
      def.aggression = 0.86; def.risk = 0.50; def.holdRange = 175; def.bankBias = 0.48; def.shellReserve = 1;
    } else if (mode === "flank") {
      def.aggression = 0.66; def.risk = 0.32; def.holdRange = 285; def.bankBias = 0.74; def.shellReserve = 2;
    }
    def.mode = mode;

    if (isFin(raw.aggression)) def.aggression = clamp(raw.aggression, 0, 1);
    if (isFin(raw.risk)) def.risk = clamp(raw.risk, 0, 1);
    if (raw.approach === "left" || raw.approach === "right" || raw.approach === "direct" || raw.approach === "auto") {
      def.approach = raw.approach;
    }
    if (isInt(raw.targetTeam) && raw.targetTeam >= 0 && raw.targetTeam <= 7) {
      def.targetTeam = raw.targetTeam;
    }
    if (isInt(raw.avoidTeam) && raw.avoidTeam >= 0 && raw.avoidTeam <= 7) {
      def.avoidTeam = raw.avoidTeam;
    }
    if (typeof raw.focusLeader === "boolean") {
      def.focusLeader = raw.focusLeader;
    }
    if (isFin(raw.holdRange)) {
      def.holdRange = clamp(raw.holdRange, 120, 700);
      def.hasCustomHoldRange = true;
    }
    if (isFin(raw.preferX)) def.preferX = clamp(raw.preferX, 0, width);
    if (isFin(raw.preferY)) def.preferY = clamp(raw.preferY, 0, height);
    if (isFin(raw.bankBias)) def.bankBias = clamp(raw.bankBias, 0, 1);
    if (isFin(raw.shellReserve)) def.shellReserve = clamp(Math.round(raw.shellReserve), 0, 6);

    return def;
  }

  function buildEnv(rawWalls, rawPoly, width, height, br) {
    var walls = [];
    var faces = [];

    if (Array.isArray(rawWalls)) {
      for (var i = 0; i < rawWalls.length; i++) {
        var w = rawWalls[i];
        if (!w || !isFin(w.x) || !isFin(w.y) || !isFin(w.w) || !isFin(w.h)) continue;
        if (w.w <= 0 || w.h <= 0) continue;
        var hw = w.w * 0.5;
        var hh = w.h * 0.5;
        var cx = w.x + hw;
        var cy = w.y + hh;
        var rad = (isFin(w.angle) ? w.angle : 0) * DEG;
        var cos = Math.cos(rad);
        var sin = Math.sin(rad);
        walls.push({ cx: cx, cy: cy, hw: hw, hh: hh, cos: cos, sin: sin });

        var ux = cos, uy = sin;
        var vx = -sin, vy = cos;
        faces.push({ cx: cx + ux * (hw + br), cy: cy + uy * (hw + br), nx: ux, ny: uy, tx: vx, ty: vy, hl: hh + br });
        faces.push({ cx: cx - ux * (hw + br), cy: cy - uy * (hw + br), nx: -ux, ny: -uy, tx: vx, ty: vy, hl: hh + br });
        faces.push({ cx: cx + vx * (hh + br), cy: cy + vy * (hh + br), nx: vx, ny: vy, tx: ux, ty: uy, hl: hw + br });
        faces.push({ cx: cx - vx * (hh + br), cy: cy - vy * (hh + br), nx: -vx, ny: -vy, tx: ux, ty: uy, hl: hw + br });
      }
    }

    var poly = [];
    if (Array.isArray(rawPoly) && rawPoly.length >= 3) {
      for (var pi = 0; pi < rawPoly.length; pi++) {
        var pt = rawPoly[pi];
        if (pt && isFin(pt.x) && isFin(pt.y)) {
          poly.push({ x: pt.x, y: pt.y });
        }
      }
    }
    if (poly.length < 3) {
      poly = [
        { x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }
      ];
    }

    var area2 = 0;
    for (var j = 0; j < poly.length; j++) {
      var a = poly[j];
      var b = poly[(j + 1) % poly.length];
      area2 += a.x * b.y - b.x * a.y;
    }
    var cw = area2 >= 0;

    var edges = [];
    for (var k = 0; k < poly.length; k++) {
      var p0 = poly[k];
      var p1 = poly[(k + 1) % poly.length];
      var ex = p1.x - p0.x;
      var ey = p1.y - p0.y;
      var len = hypot(ex, ey);
      if (len < 1e-6) continue;
      var tx = ex / len;
      var ty = ey / len;
      var nx = cw ? -ty : ty;
      var ny = cw ? tx : -tx;
      edges.push({
        ax: p0.x, ay: p0.y,
        tx: tx, ty: ty, nx: nx, ny: ny, len: len
      });
      var mx = (p0.x + p1.x) * 0.5 + nx * br;
      var my = (p0.y + p1.y) * 0.5 + ny * br;
      faces.push({ cx: mx, cy: my, nx: nx, ny: ny, tx: tx, ty: ty, hl: len * 0.5 });
    }

    return { walls: walls, edges: edges, faces: faces, br: br };
  }

  function pointToFaceDist(px, py, f) {
    var rx = px - f.cx;
    var ry = py - f.cy;
    var proj = clamp(rx * f.tx + ry * f.ty, -f.hl, f.hl);
    var cx = f.cx + f.tx * proj;
    var cy = f.cy + f.ty * proj;
    return hypot(px - cx, py - cy);
  }

  function raycastEnv(ox, oy, dx, dy, maxDist, env, radiusPad) {
    var bestT = maxDist;
    var hit = false;
    var hnx = 0, hny = 0;

    var walls = env.walls;
    for (var i = 0; i < walls.length; i++) {
      var w = walls[i];
      var rx = ox - w.cx;
      var ry = oy - w.cy;
      var lox = rx * w.cos + ry * w.sin;
      var loy = -rx * w.sin + ry * w.cos;
      var ldx = dx * w.cos + dy * w.sin;
      var ldy = -dx * w.sin + dy * w.cos;
      var ehw = w.hw + radiusPad;
      var ehh = w.hh + radiusPad;

      var tmin = -1e9;
      var tmax = bestT;
      var axis = -1;
      var sign = 0;

      if (Math.abs(ldx) < 1e-9) {
        if (lox < -ehw || lox > ehw) continue;
      } else {
        var invX = 1 / ldx;
        var t1x = (-ehw - lox) * invX;
        var t2x = (ehw - lox) * invX;
        var s1x = -1;
        if (t1x > t2x) { var tmpx = t1x; t1x = t2x; t2x = tmpx; s1x = 1; }
        if (t1x > tmin) { tmin = t1x; axis = 0; sign = s1x; }
        if (t2x < tmax) tmax = t2x;
        if (tmin > tmax || tmax < 0) continue;
      }

      if (Math.abs(ldy) < 1e-9) {
        if (loy < -ehh || loy > ehh) continue;
      } else {
        var invY = 1 / ldy;
        var t1y = (-ehh - loy) * invY;
        var t2y = (ehh - loy) * invY;
        var s1y = -1;
        if (t1y > t2y) { var tmpy = t1y; t1y = t2y; t2y = tmpy; s1y = 1; }
        if (t1y > tmin) { tmin = t1y; axis = 1; sign = s1y; }
        if (t2y < tmax) tmax = t2y;
        if (tmin > tmax || tmax < 0) continue;
      }

      if (tmin >= 0 && tmin < bestT && axis !== -1) {
        var lnx = axis === 0 ? sign : 0;
        var lny = axis === 1 ? sign : 0;
        bestT = tmin;
        hnx = lnx * w.cos - lny * w.sin;
        hny = lnx * w.sin + lny * w.cos;
        hit = true;
      } else if (tmin < 0 && tmax >= 0) {
        var penX = ehw - Math.abs(lox);
        var penY = ehh - Math.abs(loy);
        var lnx2 = 0, lny2 = 0;
        if (penX < penY) lnx2 = lox >= 0 ? 1 : -1;
        else lny2 = loy >= 0 ? 1 : -1;
        if (ldx * lnx2 + ldy * lny2 < -1e-6 && 0 < bestT) {
          bestT = 0;
          hnx = lnx2 * w.cos - lny2 * w.sin;
          hny = lnx2 * w.sin + lny2 * w.cos;
          hit = true;
        }
      }
    }

    var edges = env.edges;
    for (var j = 0; j < edges.length; j++) {
      var e = edges[j];
      var denom = dx * e.nx + dy * e.ny;
      if (denom >= -1e-7) continue;
      var distFromLine = (ox - e.ax) * e.nx + (oy - e.ay) * e.ny;
      var t = (radiusPad - distFromLine) / denom;
      if (t < -0.5 || t >= bestT) continue;
      var clampedT = t < 0 ? 0 : t;
      var hx = ox + dx * clampedT;
      var hy = oy + dy * clampedT;
      var proj = (hx - e.ax) * e.tx + (hy - e.ay) * e.ty;
      if (proj < -radiusPad - 2 || proj > e.len + radiusPad + 2) continue;
      bestT = clampedT;
      hnx = e.nx;
      hny = e.ny;
      hit = true;
    }

    return hit ? { t: bestT, nx: hnx, ny: hny } : null;
  }

  function predictBullet(x, y, vx, vy, startBounces, maxBounces, maxTime, env, maxSegs) {
    var segs = [];
    var speed = hypot(vx, vy);
    if (speed < 1e-3 || maxTime <= 1e-4) return segs;
    var cx = x, cy = y;
    var cvx = vx, cvy = vy;
    var b = startBounces;
    var tNow = 0;
    var limitSegs = maxSegs || 6;

    while (tNow < maxTime && b <= maxBounces && segs.length < limitSegs) {
      var remT = maxTime - tNow;
      var maxDist = speed * remT;
      var dx = cvx / speed;
      var dy = cvy / speed;
      var hit = raycastEnv(cx, cy, dx, dy, maxDist, env, env.br);

      if (!hit) {
        segs.push({
          x0: cx, y0: cy,
          x1: cx + cvx * remT, y1: cy + cvy * remT,
          vx: cvx, vy: cvy,
          t0: tNow, t1: maxTime, b: b
        });
        break;
      }

      var dt = hit.t / speed;
      var hx = cx + dx * hit.t;
      var hy = cy + dy * hit.t;
      if (dt > 1e-5) {
        segs.push({
          x0: cx, y0: cy, x1: hx, y1: hy,
          vx: cvx, vy: cvy,
          t0: tNow, t1: tNow + dt, b: b
        });
      }

      tNow += dt;
      b += 1;
      if (b > maxBounces) break;

      var vn = cvx * hit.nx + cvy * hit.ny;
      if (vn < 0) {
        cvx = cvx - 2 * vn * hit.nx;
        cvy = cvy - 2 * vn * hit.ny;
      }
      cx = hx + hit.nx * 0.08;
      cy = hy + hit.ny * 0.08;
    }

    return segs;
  }

  function hasLineOfSight(ax, ay, bx, by, env, pad) {
    var dx = bx - ax, dy = by - ay;
    var d = hypot(dx, dy);
    if (d < 1e-4) return true;
    return raycastEnv(ax, ay, dx / d, dy / d, d, env, pad) === null;
  }

  function pushOutTank(x, y, env, tracked, selfId, tankR) {
    var px = x, py = y;

    var walls = env.walls;
    for (var i = 0; i < walls.length; i++) {
      var w = walls[i];
      var rx = px - w.cx;
      var ry = py - w.cy;
      var lx = rx * w.cos + ry * w.sin;
      var ly = -rx * w.sin + ry * w.cos;
      var clx = clamp(lx, -w.hw, w.hw);
      var cly = clamp(ly, -w.hh, w.hh);
      var dlx = lx - clx;
      var dly = ly - cly;
      var dSq = dlx * dlx + dly * dly;
      if (dSq < tankR * tankR) {
        var nlx = 0, nly = 0, push = 0;
        if (dSq > 1e-8) {
          var d = Math.sqrt(dSq);
          nlx = dlx / d; nly = dly / d; push = tankR - d;
        } else {
          var penX = w.hw - Math.abs(lx);
          var penY = w.hh - Math.abs(ly);
          if (penX < penY) { nlx = lx >= 0 ? 1 : -1; push = penX + tankR; }
          else { nly = ly >= 0 ? 1 : -1; push = penY + tankR; }
        }
        px += (nlx * w.cos - nly * w.sin) * push;
        py += (nlx * w.sin + nly * w.cos) * push;
      }
    }

    var edges = env.edges;
    for (var j = 0; j < edges.length; j++) {
      var e = edges[j];
      var dist = (px - e.ax) * e.nx + (py - e.ay) * e.ny;
      if (dist < tankR) {
        var pushE = tankR - dist;
        px += e.nx * pushE;
        py += e.ny * pushE;
      }
    }

    var minSep = tankR * 2;
    var minSepSq = minSep * minSep;
    for (var k = 0; k < tracked.length; k++) {
      var t = tracked[k];
      if (t.id === selfId) continue;
      var dx = px - t.x;
      var dy = py - t.y;
      var dSq2 = dx * dx + dy * dy;
      if (dSq2 < minSepSq && dSq2 > 1e-6) {
        var d2 = Math.sqrt(dSq2);
        var pushT = minSep - d2;
        px += (dx / d2) * pushT;
        py += (dy / d2) * pushT;
      }
    }

    return { x: px, y: py };
  }

  function simulateTankPath(sx, sy, angDeg, speed, duration, stepDt, env, tracked, selfId, tankR, tankSpeed, tOffset) {
    var startT = tOffset || 0;
    var rad = angDeg * DEG;
    var reqVx = Math.cos(rad) * tankSpeed * speed;
    var reqVy = Math.sin(rad) * tankSpeed * speed;
    var reqStep = tankSpeed * speed * stepDt;
    var cx = sx, cy = sy;
    var t = 0;
    var blockedSum = 0;
    var stepCount = 0;
    var steps = [];

    while (t < duration - 1e-5) {
      var dt = Math.min(stepDt, duration - t);
      var p = pushOutTank(cx + reqVx * dt, cy + reqVy * dt, env, tracked, selfId, tankR);
      var vx = (p.x - cx) / dt;
      var vy = (p.y - cy) / dt;
      if (reqStep > 1e-4) {
        var actual = hypot(p.x - cx, p.y - cy);
        var expected = tankSpeed * speed * dt;
        blockedSum += clamp(1 - actual / Math.max(1e-4, expected), 0, 1);
      }
      steps.push({
        ax: cx, ay: cy, bx: p.x, by: p.y,
        vx: vx, vy: vy,
        t0: startT + t, t1: startT + t + dt
      });
      cx = p.x;
      cy = p.y;
      t += dt;
      stepCount++;
    }

    return {
      endX: cx,
      endY: cy,
      steps: steps,
      blockedRatio: stepCount > 0 ? blockedSum / stepCount : 0
    };
  }

  function buildManeuverPath(sx, sy, vx0, vy0, maxTime, stepDt, env, tankR) {
    var steps = [];
    var cx = sx, cy = sy;
    var t = 0;
    while (t < maxTime - 1e-5) {
      var dt = Math.min(stepDt, maxTime - t);
      var p = pushOutTank(cx + vx0 * dt, cy + vy0 * dt, env, [], -1, tankR);
      steps.push({
        ax: cx, ay: cy,
        vx: (p.x - cx) / dt, vy: (p.y - cy) / dt,
        t0: t, t1: t + dt
      });
      cx = p.x;
      cy = p.y;
      t += dt;
    }
    return steps;
  }

  function segMinDistInfo(ax, ay, pvx, pvy, pT0, seg, pT1) {
    var endT = pT1 !== undefined ? Math.min(pT1, seg.t1) : seg.t1;
    var u0 = Math.max(pT0, seg.t0);
    if (endT < u0) return { dist: 1e9, t: 1e9 };
    var rx = (ax + pvx * (u0 - pT0)) - (seg.x0 + seg.vx * (u0 - seg.t0));
    var ry = (ay + pvy * (u0 - pT0)) - (seg.y0 + seg.vy * (u0 - seg.t0));
    var dvx = pvx - seg.vx;
    var dvy = pvy - seg.vy;
    var du = endT - u0;
    var denom = dvx * dvx + dvy * dvy;
    var s = denom > 1e-9 ? -(rx * dvx + ry * dvy) / denom : 0;
    if (s < 0) s = 0;
    else if (s > du) s = du;
    var ex = rx + dvx * s;
    var ey = ry + dvy * s;
    return { dist: Math.sqrt(ex * ex + ey * ey), t: u0 + s };
  }

  function evaluatePathThreat(steps, threatSegs, hitR, padSafe, maxCheckT) {
    var penalty = 0;
    var minClear = 1e9;
    var hit = false;
    var earliestHit = 1e9;
    var coreR = hitR + 0.6;
    var hardR = hitR + 2.6;
    var softR = hitR + padSafe;
    var warnR = hitR + padSafe + 30;
    var tCap = maxCheckT !== undefined ? maxCheckT : 1e9;

    for (var i = 0; i < steps.length; i++) {
      var st = steps[i];
      if (st.t0 > tCap) break;
      var stEnd = Math.min(st.t1, tCap);
      for (var j = 0; j < threatSegs.length; j++) {
        var seg = threatSegs[j];
        if (seg.t1 < st.t0 || seg.t0 > stEnd) continue;
        var info = segMinDistInfo(st.ax, st.ay, st.vx, st.vy, st.t0, seg, stEnd);
        if (info.dist < minClear) minClear = info.dist;

        var tWeight = 1 / (0.18 + info.t);
        if (info.dist < hardR) {
          hit = true;
          if (info.t < earliestHit) earliestHit = info.t;
          var coreExtra = info.dist < coreR ? 90000 * tWeight + (coreR - info.dist) * 4000 : 0;
          penalty -= 210000 * tWeight + (hardR - info.dist) * 2800 + coreExtra;
        } else if (info.dist < softR) {
          var ratio = (softR - info.dist) / Math.max(1, softR - hardR);
          penalty -= 1800 * ratio * ratio * tWeight;
        } else if (info.dist < warnR) {
          var ratio2 = (warnR - info.dist) / 30;
          penalty -= 130 * ratio2 * ratio2 * tWeight;
        }
      }
    }

    return { penalty: penalty, minClear: minClear, hit: hit, earliestHit: earliestHit };
  }

  function evaluatePosition(x, y, tFuture, ctx, blockedRatio, moveAng, moveSpeed) {
    var score = 0;
    var env = ctx.env;
    var tracked = ctx.tracked;
    var tactic = ctx.tactic;

    if (ctx.zone) {
      var remTicks = Math.max(1, ctx.zone.endTick - ctx.tick);
      var futureR = Math.max(0, ctx.zone.radius * (1 - (tFuture * ctx.hz) / remTicks));
      var dCenter = hypot(x - ctx.zone.x, y - ctx.zone.y);
      var margin = dCenter - futureR;
      if (margin > -5) {
        score -= 135000 + margin * 3900;
      } else if (margin > -80) {
        var k = (margin + 80) / 75;
        score -= 1150 * k * k;
      } else {
        score -= dCenter * 0.16;
      }
    }

    score -= blockedRatio * ((ctx.mem.stuckTicks || 0) >= 6 ? 140 : 62);

    var minWall = 999;
    var openSum = 0;
    var openDirs = 0;
    for (var i = 0; i < 8; i++) {
      var a = i * (Math.PI / 4);
      var hit = raycastEnv(x, y, Math.cos(a), Math.sin(a), 130, env, ctx.TANK_R);
      var d = hit ? hit.t : 130;
      if (d < minWall) minWall = d;
      if (d >= 65) openDirs++;
      openSum += d;
    }
    score += openSum * 0.14;
    if (openDirs <= 2) score -= (3 - openDirs) * 65;
    if (minWall < 22) score -= (22 - minWall) * 7.2;
    else if (minWall < 44) score -= (44 - minWall) * 1.25;

    if (tracked.length > 0) {
      var nearestDist = 1e9;
      var nearest = null;
      var closeCount = 0;
      var anchorEnemy = null;
      var enemyVecs = [];

      for (var j = 0; j < tracked.length; j++) {
        var e = tracked[j];
        var ex = e.x - x;
        var ey = e.y - y;
        var de = hypot(ex, ey);
        if (de < nearestDist) {
          nearestDist = de;
          nearest = e;
        }
        if (tactic.targetTeam !== null && e.team === tactic.targetTeam) {
          anchorEnemy = e;
        } else if (!anchorEnemy && (tactic.focusLeader || ctx.needKills) && ctx.maxEnemyScore > 0 && num(ctx.scores[e.team], 0) >= ctx.maxEnemyScore) {
          anchorEnemy = e;
        }
        if (de < 245) closeCount++;
        if (tactic.avoidTeam !== null && e.team === tactic.avoidTeam && de < 480) {
          score -= (480 - de) * 0.95;
        }
        if (de < 140) {
          score -= (140 - de) * 2.8;
        }
        if (de < 620 && de > 1) {
          enemyVecs.push({ ux: ex / de, uy: ey / de, w: (620 - de) / 620 });
        }
      }

      if (enemyVecs.length >= 2) {
        var pinch = 0;
        var vn = Math.min(6, enemyVecs.length);
        for (var p1 = 0; p1 < vn; p1++) {
          for (var p2 = p1 + 1; p2 < vn; p2++) {
            var dot = enemyVecs[p1].ux * enemyVecs[p2].ux + enemyVecs[p1].uy * enemyVecs[p2].uy;
            if (dot < -0.2) {
              pinch += (-dot - 0.2) * enemyVecs[p1].w * enemyVecs[p2].w;
            }
          }
        }
        score -= Math.min(260, pinch * 135);
      }

      if (ctx.aliveCount >= 4 && !ctx.needKills) {
        var losCount = 0;
        var checkN = Math.min(4, ctx.nearEnemyList.length);
        for (var lc = 0; lc < checkN; lc++) {
          var ce = ctx.nearEnemyList[lc];
          if (hypot(ce.x - x, ce.y - y) < 660 && hasLineOfSight(ce.x, ce.y, x, y, env, ctx.BULLET_R)) {
            losCount++;
          }
        }
        if (losCount === 0) score += 26;
        else if (losCount === 1) score += 12;
        else score -= (losCount - 1) * 34;
      }

      if (!anchorEnemy) anchorEnemy = nearest;
      if (anchorEnemy) {
        var dTarget = hypot(x - anchorEnemy.x, y - anchorEnemy.y);
        var rangeWeight = ctx.needKills ? 0.36 : 0.28;
        score -= Math.abs(dTarget - ctx.holdRange) * rangeWeight;

        if (moveSpeed > 0.2) {
          var angToEnemy = Math.atan2(anchorEnemy.y - ctx.me.y, anchorEnemy.x - ctx.me.x) * RAD;
          if (tactic.approach !== "auto") {
            var desiredAng = tactic.approach === "left"
              ? angToEnemy - 78
              : (tactic.approach === "right" ? angToEnemy + 78 : angToEnemy);
            var diffAng = Math.abs(angleDiffDeg(moveAng, desiredAng));
            score += (180 - diffAng) * 0.14;
          } else if (nearestDist < 580) {
            var jukeAng = angToEnemy + ctx.strafeSign * 90;
            var jukeDiff = Math.abs(angleDiffDeg(moveAng, jukeAng));
            var perpDiff = Math.abs(Math.abs(angleDiffDeg(moveAng, angToEnemy)) - 90);
            score += (90 - perpDiff) * 0.18 + (180 - jukeDiff) * 0.11;
          }
        }
      }

      if (moveSpeed < 0.25) {
        score -= nearestDist < 580 ? 64 : 24;
      }
      if (closeCount >= 2) score -= (closeCount - 1) * 68;
    }

    for (var ai = 0; ai < ctx.aimLines.length; ai++) {
      var al = ctx.aimLines[ai];
      var rx = x - al.ex;
      var ry = y - al.ey;
      var proj = rx * al.ax + ry * al.ay;
      if (proj < 0 || proj > al.dist + 90) continue;
      var perp = Math.abs(rx * -al.ay + ry * al.ax);
      if (perp < 40) {
        score -= (40 - perp) * 4.5 * al.weight;
      }
    }

    if (ctx.meSpeed > 25 && ctx.leadWatch.length > 0) {
      for (var lw = 0; lw < ctx.leadWatch.length; lw++) {
        var watch = ctx.leadWatch[lw];
        var frac = clamp(watch.tFlight / Math.max(0.1, tFuture), 0.15, 1.0);
        var sx = lerp(ctx.me.x, x, frac);
        var sy = lerp(ctx.me.y, y, frac);
        var distToLin = hypot(sx - watch.predX, sy - watch.predY);
        if (distToLin < 34) {
          score -= (34 - distToLin) * 2.1 * watch.weight;
        }
      }
    }

    if (moveSpeed > 0.2 && ctx.hasLastMove) {
      var contDiff = Math.abs(angleDiffDeg(moveAng, ctx.lastMoveAngle));
      score += Math.cos(contDiff * DEG) * 14;
    }

    var cx = ctx.width * 0.5, cy = ctx.height * 0.5;
    var distFromCenter = hypot(x - cx, y - cy);
    if (!ctx.zone && ctx.aliveCount >= 5) {
      if (distFromCenter < 210) score -= (210 - distFromCenter) * 0.28;
      else if (distFromCenter > 470) score -= (distFromCenter - 470) * 0.24;
    } else if (!ctx.zone && distFromCenter > 495) {
      score -= (distFromCenter - 495) * 0.22;
    }

    if (tactic.preferX !== null && tactic.preferY !== null) {
      var dAnchor = hypot(x - tactic.preferX, y - tactic.preferY);
      score -= Math.min(260, dAnchor * 0.18);
    }

    return score;
  }

  function computeMuzzle(x, y, aimRad, env, tracked, selfId, maxLen, br) {
    var dx = Math.cos(aimRad);
    var dy = Math.sin(aimRad);
    var len = maxLen;
    var hitWall = raycastEnv(x, y, dx, dy, maxLen, env, br + 0.05);
    if (hitWall) len = Math.min(len, Math.max(0, hitWall.t));
    for (var i = 0; i < tracked.length; i++) {
      var e = tracked[i];
      if (e.id === selfId) continue;
      var rx = e.x - x, ry = e.y - y;
      var proj = rx * dx + ry * dy;
      if (proj <= 0 || proj > maxLen + 14) continue;
      var perpSq = rx * rx + ry * ry - proj * proj;
      if (perpSq < 18 * 18) {
        var hitD = Math.max(0, proj - Math.sqrt(Math.max(0, 18 * 18 - perpSq)));
        if (hitD < len) len = hitD;
      }
    }
    return { x: x + dx * len, y: y + dy * len, len: len, wallDist: hitWall ? hitWall.t : 999 };
  }

  function calcWallPin(tx, ty, meX, meY, env, tankR) {
    var dx = tx - meX;
    var dy = ty - meY;
    var d = hypot(dx, dy);
    if (d < 1e-3) return 0;
    var px = -dy / d;
    var py = dx / d;
    var hL = raycastEnv(tx, ty, px, py, 74, env, tankR);
    var hR = raycastEnv(tx, ty, -px, -py, 74, env, tankR);
    var dL = hL ? hL.t : 74;
    var dR = hR ? hR.t : 74;
    var minD = Math.min(dL, dR);
    var pin = clamp((68 - minD) / 50, 0, 1);
    if (dL < 34 && dR < 34) pin = 1.0;
    return pin;
  }

  function calcZonePin(tx, ty, zone) {
    if (!zone) return 0;
    var d = hypot(tx - zone.x, ty - zone.y);
    var rem = zone.radius - d;
    if (rem > 65) return 0;
    return clamp((65 - rem) / 65, 0, 1);
  }

  function isSelfSafeShot(segs, hitTargetTime, bounces, finalPath, meX, meY, hitR, risk, zone) {
    var zonePad = (zone && zone.radius < 240) ? 2.5 : 0;
    var pathPad = lerp(12.5, 6.5, risk) + zonePad;
    var selfSafeR = hitR + pathPad;
    var isPointBlank = bounces === 0 && hitTargetTime < 0.30;
    var stopCheck = isPointBlank
      ? Math.min(Math.max(hitTargetTime + 0.42, 0.85), 1.05)
      : Math.min(Math.max(hitTargetTime + 0.25, 1.95), 2.85);
    var endStep = finalPath.length > 0 ? finalPath[finalPath.length - 1] : null;

    if (bounces >= 1 && segs.length > 0 && segs[0].t1 < 0.08) {
      return false;
    }

    for (var i = 0; i < segs.length; i++) {
      var seg = segs[i];
      if (seg.b < 1) continue;
      if (seg.t0 > stopCheck) break;

      for (var k = 0; k < finalPath.length; k++) {
        var st = finalPath[k];
        if (st.t1 < seg.t0 || st.t0 > seg.t1) continue;
        var info = segMinDistInfo(st.ax, st.ay, st.vx, st.vy, st.t0, seg, st.t1);
        if (info.t <= stopCheck && info.dist < selfSafeR) return false;
      }

      if (endStep && seg.t1 > endStep.t1 && seg.t0 < stopCheck) {
        var tailInfo = segMinDistInfo(endStep.bx, endStep.by, 0, 0, endStep.t1, seg, stopCheck);
        if (tailInfo.dist < selfSafeR - 2.5) return false;
      }

      if (seg.b === 1 && seg.t0 < 1.05) {
        var curCap = isPointBlank ? Math.min(0.75, stopCheck) : Math.min(1.05, stopCheck);
        var curInfo = segMinDistInfo(meX, meY, 0, 0, 0, seg, curCap);
        if (curInfo.dist < hitR + 7.5) return false;
      }
    }
    return true;
  }

  function sampleEnemyPath(path, t, fallbackX, fallbackY) {
    if (!path || path.length === 0) return { x: fallbackX, y: fallbackY };
    for (var i = 0; i < path.length; i++) {
      var s = path[i];
      if (t <= s.t1 || i === path.length - 1) {
        var dt = clamp(t - s.t0, 0, s.t1 - s.t0);
        return { x: s.ax + s.vx * dt, y: s.ay + s.vy * dt };
      }
    }
    return { x: fallbackX, y: fallbackY };
  }

  function predictEnemyEvadeVec(target, allBulletSegs, env, tankR, meX, meY) {
    var bestT = 0.95;
    var threatSeg = null;
    for (var i = 0; i < allBulletSegs.length; i++) {
      var bs = allBulletSegs[i];
      if (bs.owner === target.id) continue;
      for (var s = 0; s < bs.segs.length; s++) {
        var seg = bs.segs[s];
        if (seg.t0 > bestT) break;
        var info = segMinDistInfo(target.x, target.y, 0, 0, 0, seg, Math.min(bestT, 0.95));
        if (info.dist < HIT_R + 28 && info.t < bestT) {
          bestT = info.t;
          threatSeg = seg;
        }
      }
    }

    var ax, ay;
    if (threatSeg) {
      var sp = hypot(threatSeg.vx, threatSeg.vy);
      if (sp > 1e-3) {
        ax = -threatSeg.vy / sp;
        ay = threatSeg.vx / sp;
      } else {
        ax = 1; ay = 0;
      }
    } else {
      var dx = target.x - meX;
      var dy = target.y - meY;
      var d = hypot(dx, dy);
      if (d < 1e-3) return { vx: 0, vy: 0 };
      ax = -dy / d;
      ay = dx / d;
    }

    var hPos = raycastEnv(target.x, target.y, ax, ay, 95, env, tankR);
    var hNeg = raycastEnv(target.x, target.y, -ax, -ay, 95, env, tankR);
    var dPos = hPos ? hPos.t : 95;
    var dNeg = hNeg ? hNeg.t : 95;
    var sign = 1;
    if (dNeg > dPos + 8) {
      sign = -1;
    } else if (Math.abs(dPos - dNeg) <= 8) {
      var dotV = target.predVx * ax + target.predVy * ay;
      if (dotV < -5) sign = -1;
    }
    var evadeSp = threatSeg ? 86 : 74;
    return { vx: ax * sign * evadeSp, vy: ay * sign * evadeSp };
  }

  function buildTargetHypotheses(target, maxTime, stepDt, env, tankR, allBulletSegs, meX, meY) {
    var evade = predictEnemyEvadeVec(target, allBulletSegs, env, tankR, meX, meY);
    var eSp = hypot(target.predVx, target.predVy);
    var straight = target.straightness;

    var w0, w1, w2, w3;
    if (eSp < 12) {
      w0 = 0.08; w1 = 0.07; w2 = 0.60; w3 = 0.25;
    } else if (straight >= 0.72) {
      w0 = 0.36; w1 = 0.24; w2 = 0.16; w3 = 0.24;
    } else if (straight <= 0.48) {
      w0 = 0.16; w1 = 0.22; w2 = 0.34; w3 = 0.28;
    } else {
      w0 = 0.26; w1 = 0.24; w2 = 0.24; w3 = 0.26;
    }

    var revScale = (eSp > 30 && straight < 0.52) ? -0.40 : 0.0;
    return [
      { name: "lead",  w: w0, path: buildManeuverPath(target.x, target.y, target.predVx, target.predVy, maxTime, stepDt, env, tankR) },
      { name: "damp",  w: w1, path: buildManeuverPath(target.x, target.y, target.predVx * 0.42, target.predVy * 0.42, maxTime, stepDt, env, tankR) },
      { name: "hold",  w: w2, path: buildManeuverPath(target.x, target.y, target.predVx * revScale, target.predVy * revScale, maxTime, stepDt, env, tankR) },
      { name: "evade", w: w3, path: buildManeuverPath(target.x, target.y, evade.vx, evade.vy, maxTime, stepDt, env, tankR) }
    ];
  }

  function evaluateShotAgainstHypotheses(aimDeg, target, hyps, ctx, maxTime, maxAllowedBounces, ownActiveSegs) {
    var me = ctx.me;
    var rad = aimDeg * DEG;
    var muzzle = computeMuzzle(me.x, me.y, rad, ctx.env, ctx.tracked, me.id, ctx.MUZZLE_LEN, ctx.BULLET_R);
    var distToTarget = hypot(target.x - me.x, target.y - me.y);
    if (muzzle.wallDist < 6 && distToTarget > 38) return null;

    var vx = Math.cos(rad) * ctx.bulletSpeed;
    var vy = Math.sin(rad) * ctx.bulletSpeed;
    var segs = predictBullet(muzzle.x, muzzle.y, vx, vy, 0, ctx.maxBounces, Math.min(ctx.bulletLife, 2.85), ctx.env, 6);
    var hitThresh = ctx.HIT_R - 0.5;

    var primaryHit = null;
    var weightedProb = 0;
    var partialCov = 0;
    var hitCount = 0;

    for (var hi = 0; hi < hyps.length; hi++) {
      var h = hyps[hi];
      var bestD = 1e9;
      var bestT = 1e9;
      var bestB = 0;

      for (var s = 0; s < segs.length; s++) {
        var seg = segs[s];
        if (seg.b > maxAllowedBounces || seg.t0 > maxTime) break;
        for (var p = 0; p < h.path.length; p++) {
          var ep = h.path[p];
          if (ep.t1 < seg.t0) continue;
          if (ep.t0 > seg.t1) break;
          var info = segMinDistInfo(ep.ax, ep.ay, ep.vx, ep.vy, ep.t0, seg, Math.min(ep.t1, maxTime));
          if (info.dist < bestD && info.t >= 0 && info.t <= maxTime) {
            bestD = info.dist;
            bestT = info.t;
            bestB = seg.b;
          }
        }
      }

      if (bestD <= hitThresh) {
        weightedProb += h.w;
        hitCount++;
        if (!primaryHit || bestT < primaryHit.t) {
          primaryHit = { t: bestT, b: bestB, missDist: bestD };
        }
      } else if (bestD < hitThresh + 18) {
        partialCov += h.w * ((hitThresh + 18 - bestD) / 18) * 0.45;
      }
    }

    if (!primaryHit) return null;
    if (!isSelfSafeShot(segs, primaryHit.t, primaryHit.b, ctx.finalPath, me.x, me.y, ctx.HIT_R, ctx.risk, ctx.zone)) {
      return null;
    }

    var coordBonus = 0;
    if (ownActiveSegs.length > 0 && distToTarget > 140) {
      var hitPt = sampleEnemyPath(hyps[0].path, primaryHit.t, target.x, target.y);
      var sawOverlap = false;
      var sawPincer = false;
      for (var oi = 0; oi < ownActiveSegs.length; oi++) {
        var oseg = ownActiveSegs[oi];
        if (oseg.t1 < primaryHit.t - 0.55 || oseg.t0 > primaryHit.t + 0.55) continue;
        var dtSample = clamp(primaryHit.t, oseg.t0, oseg.t1);
        var ox = oseg.x0 + oseg.vx * (dtSample - oseg.t0);
        var oy = oseg.y0 + oseg.vy * (dtSample - oseg.t0);
        var sepToOwn = hypot(ox - hitPt.x, oy - hitPt.y);
        var oAng = Math.atan2(oseg.vy, oseg.vx) * RAD;
        var aDiff = Math.abs(angleDiffDeg(aimDeg, oAng));
        if (Math.abs(dtSample - primaryHit.t) < 0.24 && sepToOwn < 30 && aDiff < 12) {
          sawOverlap = true;
        } else if (sepToOwn < 110 && sepToOwn >= 26 && aDiff >= 22) {
          sawPincer = true;
        }
      }
      if (sawOverlap) coordBonus -= 28;
      else if (sawPincer) coordBonus += 24;
    }

    return {
      aim: normAngleDeg(aimDeg),
      t: primaryHit.t,
      bounces: primaryHit.b,
      missDist: primaryHit.missDist,
      targetId: target.id,
      dist: distToTarget,
      prob: weightedProb,
      partial: partialCov,
      hitCount: hitCount,
      coordBonus: coordBonus
    };
  }

  function solveAimAndFire(ctx) {
    var me = ctx.me;
    var tracked = ctx.tracked;
    if (tracked.length === 0) {
      return { aim: normAngleDeg(me.aim || 0), fire: false, bounces: 0, dist: 999, targetId: null };
    }

    var ranked = [];
    for (var i = 0; i < tracked.length; i++) {
      var e = tracked[i];
      var d = hypot(e.x - me.x, e.y - me.y);
      var hasLOS = d < 820 && hasLineOfSight(me.x, me.y, e.x, e.y, ctx.env, ctx.BULLET_R);
      var pin = d < 560 ? calcWallPin(e.x, e.y, me.x, me.y, ctx.env, ctx.TANK_R) : 0;
      var zPin = calcZonePin(e.x, e.y, ctx.zone);
      var prio = 1200 - d + (pin + zPin * 0.8) * 160;
      if (hasLOS) prio += 360;
      if (d < 225) prio += 340;
      if (ctx.tactic.targetTeam !== null && e.team === ctx.tactic.targetTeam) prio += 360;
      if (ctx.mem.lastTargetId === e.id) prio += 85;
      if ((ctx.tactic.focusLeader || ctx.timeNow > 28) && num(ctx.scores[e.team], 0) >= ctx.maxEnemyScore && ctx.maxEnemyScore > 0) prio += 160;
      var angToUs = Math.atan2(me.y - e.y, me.x - e.x) * RAD;
      if (Math.abs(angleDiffDeg(e.aim, angToUs)) < 25 && hasLOS) prio += 200;
      ranked.push({ e: e, d: d, hasLOS: hasLOS, pin: pin, zPin: zPin, prio: prio });
    }
    ranked.sort(function (a, b) { return b.prio - a.prio; });

    var spare = ctx.spareShells;
    var reserve = ctx.shellReserve;
    var maxDirectCap = spare >= 6 ? 1.24 : (spare >= 4 ? 0.96 : 0.74);
    var maxBankCap = spare >= 6 ? 1.15 : (spare >= 4 ? 0.92 : 0.74);
    if (ctx.agg > 0.74) {
      maxDirectCap += 0.18;
      maxBankCap += 0.14;
    }

    var sinceLastGlobal = (ctx.tick - (ctx.mem.lastFireTick !== undefined ? ctx.mem.lastFireTick : -999)) / ctx.hz;
    var maxCheck = Math.min(3, ranked.length);
    var candidates = [];
    var faces = ctx.env.faces;

    for (var r = 0; r < maxCheck; r++) {
      var target = ranked[r].e;
      var dist = ranked[r].d;
      var pinVal = Math.min(1, ranked[r].pin + ranked[r].zPin * 0.85);
      var targetBonus = (ctx.tactic.targetTeam !== null && target.team === ctx.tactic.targetTeam) ? 18 : 0;
      if ((ctx.tactic.focusLeader || ctx.needKills) && ctx.maxEnemyScore > 0 && num(ctx.scores[target.team], 0) >= ctx.maxEnemyScore) {
        targetBonus += 10;
      }
      var pinBonus = pinVal * 28;
      var eSpeed = hypot(target.predVx, target.predVy);
      var maxDirectT = Math.min(ctx.bulletLife, dist < 240 ? Math.max(0.98, maxDirectCap) : maxDirectCap + pinVal * 0.22);

      var hyps = buildTargetHypotheses(target, Math.max(maxDirectT, maxBankCap) + 0.25, 0.14, ctx.env, ctx.TANK_R, ctx.allBulletSegs, me.x, me.y);

      var triedAims = [];
      function pushAimIfNew(aDeg) {
        var na = normAngleDeg(aDeg);
        for (var ti = 0; ti < triedAims.length; ti++) {
          if (Math.abs(angleDiffDeg(na, triedAims[ti])) < 2.2) return;
        }
        triedAims.push(na);
      }

      for (var hi = 0; hi < hyps.length; hi++) {
        var hp = hyps[hi].path;
        var tx = target.x, ty = target.y;
        for (var it = 0; it < 2; it++) {
          var dt = hypot(tx - me.x, ty - me.y) / ctx.bulletSpeed;
          var sp = sampleEnemyPath(hp, dt, target.x, target.y);
          tx = sp.x; ty = sp.y;
        }
        pushAimIfNew(Math.atan2(ty - me.y, tx - me.x) * RAD);
      }

      for (var ai = 0; ai < triedAims.length; ai++) {
        var res = evaluateShotAgainstHypotheses(triedAims[ai], target, hyps, ctx, maxDirectT, 0, ctx.ownActiveSegs);
        if (res && res.bounces === 0) {
          var timePen = res.t * 52 + Math.max(0, res.t - 0.62) * 85;
          var score = 92 + res.prob * 95 + res.partial * 25 - timePen - res.missDist * 0.8 + pinBonus + targetBonus + res.coordBonus;
          if (spare >= 6) score += 16;
          candidates.push({
            aim: res.aim, t: res.t, bounces: 0,
            prob: res.prob, pin: pinVal,
            targetId: res.targetId, dist: res.dist, score: score
          });
        }
      }

      if (ctx.maxBounces >= 1 && r <= 1 && (r === 0 || !ranked[r].hasLOS)) {
        var maxBankT = Math.min(ctx.bulletLife, maxBankCap + pinVal * 0.20 + (eSpeed < 12 ? 0.20 : 0));
        var faceCands = [];
        for (var fi = 0; fi < faces.length; fi++) {
          var face = faces[fi];
          var dM = (me.x - face.cx) * face.nx + (me.y - face.cy) * face.ny;
          if (dM <= 2) continue;
          var dE0 = (target.x - face.cx) * face.nx + (target.y - face.cy) * face.ny;
          if (dE0 <= 2) continue;
          var dFaceM = pointToFaceDist(me.x, me.y, face);
          if (dFaceM > 420) continue;
          var dFaceE = pointToFaceDist(target.x, target.y, face);
          if (dFaceM + dFaceE > ctx.bulletSpeed * maxBankT + 80) continue;
          faceCands.push({ f: face, d: dFaceM + dFaceE });
        }
        faceCands.sort(function (a, b) { return a.d - b.d; });
        var maxFaces = Math.min(14, faceCands.length);
        var bankHyps = r === 0 ? [hyps[0], hyps[2]] : [hyps[0]];
        var triedBankAims = [];

        for (var fc = 0; fc < maxFaces; fc++) {
          var f = faceCands[fc].f;
          var dM2 = (me.x - f.cx) * f.nx + (me.y - f.cy) * f.ny;
          for (var bh = 0; bh < bankHyps.length; bh++) {
            var btx = target.x, bty = target.y;
            var dT = (btx - f.cx) * f.nx + (bty - f.cy) * f.ny;
            var rx = btx - 2 * dT * f.nx;
            var ry = bty - 2 * dT * f.ny;
            var bdt = hypot(rx - me.x, ry - me.y) / ctx.bulletSpeed;
            var bp = sampleEnemyPath(bankHyps[bh].path, bdt, target.x, target.y);
            btx = bp.x; bty = bp.y;
            dT = (btx - f.cx) * f.nx + (bty - f.cy) * f.ny;
            if (dT <= 2) continue;
            rx = btx - 2 * dT * f.nx;
            ry = bty - 2 * dT * f.ny;

            var frac = dM2 / (dM2 + dT);
            var hx = me.x + (rx - me.x) * frac;
            var hy = me.y + (ry - me.y) * frac;
            var segProj = (hx - f.cx) * f.tx + (hy - f.cy) * f.ty;
            if (Math.abs(segProj) > f.hl + 4) continue;
            if (hypot(rx - me.x, ry - me.y) > ctx.bulletSpeed * (maxBankT - 0.04)) continue;

            var bAim = normAngleDeg(Math.atan2(ry - me.y, rx - me.x) * RAD);
            var dupBank = false;
            for (var tb = 0; tb < triedBankAims.length; tb++) {
              if (Math.abs(angleDiffDeg(bAim, triedBankAims[tb])) < 2.2) { dupBank = true; break; }
            }
            if (dupBank) continue;
            triedBankAims.push(bAim);

            var bRes = evaluateShotAgainstHypotheses(bAim, target, hyps, ctx, maxBankT, 1, ctx.ownActiveSegs);
            if (bRes && bRes.bounces === 1) {
              var bankMult = 0.74 + ctx.bankBias * 0.34;
              var hiddenBonus = ranked[r].hasLOS ? -8 : 32;
              var bTimePen = bRes.t * 50 + Math.max(0, bRes.t - 0.62) * 75;
              var bScore = (86 + bRes.prob * 95 + bRes.partial * 25 - bTimePen + hiddenBonus + pinBonus + targetBonus + bRes.coordBonus) * bankMult;
              if (spare >= 6) bScore += 14;
              candidates.push({
                aim: bRes.aim, t: bRes.t, bounces: 1,
                prob: bRes.prob, pin: pinVal,
                targetId: bRes.targetId, dist: bRes.dist, score: bScore
              });
            }
          }
        }

        if (ctx.canFire && r === 0 && candidates.length === 0 && ctx.maxBounces >= 2 && spare >= Math.max(4, reserve + 2) && !ranked[r].hasLOS) {
          var max2T = Math.min(ctx.bulletLife, 1.30);
          var fEnemy = [];
          var fMe = [];
          for (var f2i = 0; f2i < faces.length; f2i++) {
            var ff = faces[f2i];
            var de2 = pointToFaceDist(target.x, target.y, ff);
            if (de2 < 260 && (target.x - ff.cx) * ff.nx + (target.y - ff.cy) * ff.ny > 2) {
              fEnemy.push({ f: ff, d: de2 });
            }
            var dm2 = pointToFaceDist(me.x, me.y, ff);
            if (dm2 < 260 && (me.x - ff.cx) * ff.nx + (me.y - ff.cy) * ff.ny > 2) {
              fMe.push({ f: ff, d: dm2 });
            }
          }
          fEnemy.sort(function (a, b) { return a.d - b.d; });
          fMe.sort(function (a, b) { return a.d - b.d; });
          var nE = Math.min(4, fEnemy.length);
          var nM = Math.min(4, fMe.length);

          for (var ei = 0; ei < nE; ei++) {
            var f1 = fEnemy[ei].f;
            var d1 = (target.x - f1.cx) * f1.nx + (target.y - f1.cy) * f1.ny;
            var t1x = target.x - 2 * d1 * f1.nx;
            var t1y = target.y - 2 * d1 * f1.ny;
            for (var mi = 0; mi < nM; mi++) {
              var f2 = fMe[mi].f;
              if (f1 === f2) continue;
              var d2 = (t1x - f2.cx) * f2.nx + (t1y - f2.cy) * f2.ny;
              if (d2 <= 2) continue;
              var t2x = t1x - 2 * d2 * f2.nx;
              var t2y = t1y - 2 * d2 * f2.ny;
              if (hypot(t2x - me.x, t2y - me.y) > ctx.bulletSpeed * (max2T - 0.06)) continue;
              var aim2 = Math.atan2(t2y - me.y, t2x - me.x) * RAD;
              var res2 = evaluateShotAgainstHypotheses(aim2, target, hyps, ctx, max2T, 2, ctx.ownActiveSegs);
              if (res2 && res2.bounces === 2) {
                var sc2 = (74 + res2.prob * 85 - res2.t * 48 + pinBonus + targetBonus + res2.coordBonus) * (0.70 + ctx.bankBias * 0.34);
                candidates.push({
                  aim: res2.aim, t: res2.t, bounces: 2,
                  prob: res2.prob, pin: pinVal,
                  targetId: res2.targetId, dist: res2.dist, score: sc2
                });
              }
            }
          }
        }
      }
    }

    candidates.sort(function (a, b) { return b.score - a.score; });

    if (candidates.length > 0) {
      var bestC = candidates[0];
      if (!ctx.canFire) {
        return { aim: bestC.aim, fire: false, bounces: bestC.bounces, dist: bestC.dist, targetId: bestC.targetId };
      }

      var threshold = lerp(124, 62, ctx.agg);
      if (spare <= reserve) threshold += 44;
      else if (spare <= reserve + 1) threshold += 16;

      var sureKill = (bestC.bounces === 0 && bestC.t <= 0.52) ||
                     (bestC.bounces === 0 && bestC.t <= 0.72 && (bestC.prob >= 0.50 || bestC.pin > 0.45));
      if (sureKill) threshold = 0;

      var sameAngle = Math.abs(angleDiffDeg(bestC.aim, ctx.mem.lastFireAngle || 0)) < 4.5;
      if (sinceLastGlobal < 0.26 && sameAngle && bestC.targetId === ctx.mem.lastFireTargetId && bestC.dist > 165) {
        for (var ci = 1; ci < candidates.length; ci++) {
          var alt = candidates[ci];
          if (Math.abs(angleDiffDeg(alt.aim, ctx.mem.lastFireAngle || 0)) >= 5.5 && alt.score >= threshold) {
            return { aim: alt.aim, fire: true, bounces: alt.bounces, dist: alt.dist, targetId: alt.targetId };
          }
        }
        if (spare <= reserve + 3 && !sureKill) {
          return { aim: bestC.aim, fire: false, bounces: bestC.bounces, dist: bestC.dist, targetId: bestC.targetId };
        }
      }

      return {
        aim: bestC.aim,
        fire: bestC.score >= threshold,
        bounces: bestC.bounces,
        dist: bestC.dist,
        targetId: bestC.targetId
      };
    }

    var fallbackTarget = ranked[0].e;
    var fallbackAim = Math.atan2(fallbackTarget.y - me.y, fallbackTarget.x - me.x) * RAD;
    return {
      aim: fallbackAim,
      fire: false,
      bounces: 0,
      dist: ranked[0].d,
      targetId: fallbackTarget.id
    };
  }

  function updateTracking(enemies, mem, tick, hz, maxSpeed) {
    var prevMap = mem.enemies || {};
    var nextMap = {};
    var tracked = [];

    for (var i = 0; i < enemies.length; i++) {
      var e = enemies[i];
      var key = String(e.id);
      var prev = hasOwn(prevMap, key) ? prevMap[key] : null;
      var vx = 0, vy = 0;
      var hist = [];

      if (prev && tick > prev.tick) {
        var dt = (tick - prev.tick) / hz;
        if (dt > 0 && dt <= 0.5) {
          var rvx = (e.x - prev.x) / dt;
          var rvy = (e.y - prev.y) / dt;
          var sp = hypot(rvx, rvy);
          if (sp > maxSpeed * 1.15) {
            rvx = (rvx / sp) * maxSpeed;
            rvy = (rvy / sp) * maxSpeed;
            sp = maxSpeed;
          } else if (sp < 4) {
            rvx = 0;
            rvy = 0;
            sp = 0;
          }

          var pvx = num(prev.vx, 0);
          var pvy = num(prev.vy, 0);
          var psp = hypot(pvx, pvy);
          var alpha = 0.65;
          if (psp > 25 && sp < 14) alpha = 0.88;
          else if (psp > 20 && sp > 20) {
            var cosTurn = (pvx * rvx + pvy * rvy) / (psp * sp);
            if (cosTurn < 0.72) alpha = 0.82;
          }
          vx = lerp(pvx, rvx, alpha);
          vy = lerp(pvy, rvy, alpha);
        }
        if (Array.isArray(prev.h)) {
          for (var hi = 0; hi < prev.h.length; hi++) {
            var smp = prev.h[hi];
            if (Array.isArray(smp) && smp.length === 3 && tick - smp[0] <= Math.round(hz * 0.36)) {
              hist.push(smp);
            }
          }
        }
      }

      var lastSmp = hist.length > 0 ? hist[hist.length - 1] : null;
      if (!lastSmp || tick - lastSmp[0] >= Math.max(2, Math.round(hz / 15))) {
        hist.push([tick, round1(e.x), round1(e.y)]);
        if (hist.length > 4) hist.shift();
      }

      var straightness = 1.0;
      var predVx = vx;
      var predVy = vy;
      if (hist.length >= 2) {
        var oldest = hist[0];
        var mDt = (tick - oldest[0]) / hz;
        if (mDt >= 0.08) {
          var pathLen = 0;
          for (var pi = 0; pi < hist.length - 1; pi++) {
            pathLen += hypot(hist[pi + 1][1] - hist[pi][1], hist[pi + 1][2] - hist[pi][2]);
          }
          pathLen += hypot(e.x - hist[hist.length - 1][1], e.y - hist[hist.length - 1][2]);
          var mDx = e.x - oldest[1];
          var mDy = e.y - oldest[2];
          var netDist = hypot(mDx, mDy);
          var mvx = mDx / mDt;
          var mvy = mDy / mDt;
          var msp = hypot(mvx, mvy);
          if (msp > maxSpeed * 1.1) {
            mvx = (mvx / msp) * maxSpeed;
            mvy = (mvy / msp) * maxSpeed;
          }
          if (pathLen > 6) {
            straightness = clamp(netDist / pathLen, 0, 1);
          }
          if (straightness < 0.48 && hypot(vx, vy) > 35) {
            predVx = lerp(mvx, vx, 0.35);
            predVy = lerp(mvy, vy, 0.35);
          } else if (straightness > 0.78) {
            predVx = lerp(mvx, vx, 0.65);
            predVy = lerp(mvy, vy, 0.65);
          } else {
            predVx = lerp(mvx, vx, 0.50);
            predVy = lerp(mvy, vy, 0.50);
          }
        }
      }

      var pSp = hypot(predVx, predVy);
      if (pSp > maxSpeed) {
        predVx = (predVx / pSp) * maxSpeed;
        predVy = (predVy / pSp) * maxSpeed;
      }

      nextMap[key] = {
        x: round2(e.x), y: round2(e.y),
        vx: round2(vx), vy: round2(vy),
        h: hist,
        tick: tick
      };
      tracked.push({
        id: e.id,
        team: e.team,
        x: e.x,
        y: e.y,
        vx: vx,
        vy: vy,
        predVx: predVx,
        predVy: predVy,
        straightness: straightness,
        angle: num(e.angle, 0),
        aim: num(e.aim, 0),
        hp: num(e.hp, 1),
        cooldown: num(e.cooldown, 0)
      });
    }
    mem.enemies = nextMap;
    return tracked;
  }

  // ---- Main decide flow ----

  if (!state || !state.me) {
    return { move: 0, speed: 0, aim: 0, fire: false, why: "等待状态" };
  }

  var mem = memory && typeof memory === "object" ? memory : {};
  var rules = state.rules || {};
  var hz = Math.max(1, num(rules.hz, 60));
  var reload = num(rules.reload, 0.2);
  var bulletSpeed = Math.max(1, num(rules.bulletSpeed, 270));
  var bulletLife = Math.max(0.1, num(rules.bulletLife, 5));
  var maxBounces = isFin(rules.maxBounces) ? Math.max(0, rules.maxBounces | 0) : 6;
  var maxLiveShells = isFin(rules.maxLiveShells) ? Math.max(1, rules.maxLiveShells | 0) : 8;
  var tick = num(state.tick, 0);
  var width = Math.max(1, num(state.width, 1100));
  var height = Math.max(1, num(state.height, 1100));
  var me = state.me;
  var rawEnemies = Array.isArray(state.enemies) ? state.enemies : [];
  var enemies = [];
  for (var ei = 0; ei < rawEnemies.length; ei++) {
    var re = rawEnemies[ei];
    if (re && re.team !== me.team && isFin(re.x) && isFin(re.y)) {
      enemies.push(re);
    }
  }
  var bullets = Array.isArray(state.bullets) ? state.bullets : [];
  var scores = Array.isArray(state.scores) ? state.scores : [];
  var zone = state.zone && state.zone.active && isFin(state.zone.x) && isFin(state.zone.y) && isFin(state.zone.radius) ? state.zone : null;
  var tactic = parseTactic(state.tactic, width, height);

  if (typeof mem.lastTick === "number" && tick < mem.lastTick) {
    mem.enemies = {};
    mem.bulletBirth = {};
    mem.meVel = null;
    mem.lastPos = null;
    mem.stuckTicks = 0;
    mem.lastTargetId = null;
    mem.lastFireTick = -999;
    mem.lastFireAngle = 0;
    mem.lastFireTargetId = null;
    mem.lastMoveAngle = num(me.angle, 0);
    mem.hasLastMove = false;
    mem.strafeSign = (num(me.id, 1) % 2 === 0) ? 1 : -1;
    mem.flipCount = 0;
    mem.nextFlipTick = 0;
  }
  if (!mem.enemies || typeof mem.enemies !== "object") mem.enemies = {};
  if (!mem.bulletBirth || typeof mem.bulletBirth !== "object") mem.bulletBirth = {};
  if (mem.strafeSign !== 1 && mem.strafeSign !== -1) {
    mem.strafeSign = (num(me.id, 1) % 2 === 0) ? 1 : -1;
  }
  mem.lastTick = tick;

  var meVx = 0, meVy = 0;
  if (mem.meVel && tick > mem.meVel.tick) {
    var mdt = (tick - mem.meVel.tick) / hz;
    if (mdt > 0 && mdt <= 0.5) {
      meVx = lerp(num(mem.meVel.vx, 0), (me.x - mem.meVel.x) / mdt, 0.6);
      meVy = lerp(num(mem.meVel.vy, 0), (me.y - mem.meVel.y) / mdt, 0.6);
    }
  }
  mem.meVel = { x: round2(me.x), y: round2(me.y), vx: round2(meVx), vy: round2(meVy), tick: tick };
  var meSpeed = hypot(meVx, meVy);

  if (mem.lastPos && tick > mem.lastPos.tick) {
    var posDt = (tick - mem.lastPos.tick) / hz;
    var moved = hypot(me.x - mem.lastPos.x, me.y - mem.lastPos.y);
    if (posDt >= 0.08) {
      if (moved < 2.2) mem.stuckTicks = Math.min(60, (mem.stuckTicks || 0) + 1);
      else mem.stuckTicks = 0;
      mem.lastPos = { x: me.x, y: me.y, tick: tick };
    }
  } else {
    mem.lastPos = { x: me.x, y: me.y, tick: tick };
    mem.stuckTicks = 0;
  }

  if (tick >= num(mem.nextFlipTick, 0) || (mem.stuckTicks || 0) >= 6) {
    mem.strafeSign = -mem.strafeSign;
    mem.flipCount = ((mem.flipCount || 0) + 1) % 1000;
    var flipSec = 0.46 + ((num(me.id, 1) * 7 + mem.flipCount * 13) % 5) * 0.07;
    mem.nextFlipTick = tick + Math.max(12, Math.round(hz * flipSec));
  }

  var env = buildEnv(state.walls, state.polygon, width, height, BULLET_R);
  var tracked = updateTracking(enemies, mem, tick, hz, TANK_SPEED);

  var myScore = num(scores[me.team], 0);
  var maxEnemyScore = 0;
  for (var si = 0; si < enemies.length; si++) {
    var sc = num(scores[enemies[si].team], 0);
    if (sc > maxEnemyScore) maxEnemyScore = sc;
  }
  var timeNow = num(state.t, tick / hz);
  var aliveCount = enemies.length + 1;
  var needKills = (timeNow > 30 && myScore <= maxEnemyScore) || aliveCount <= 2;
  var isUniqueLeader = timeNow > 36 && myScore > maxEnemyScore;

  var agg = tactic.aggression;
  var risk = tactic.risk;
  var holdRange = tactic.holdRange;
  var bankBias = tactic.bankBias;
  var shellReserve = tactic.shellReserve;
  if (tactic.mode === "balanced" && !tactic.hasCustomHoldRange) {
    if (aliveCount >= 6) holdRange = clamp(holdRange + 95, 140, 620);
    else if (aliveCount >= 4) holdRange = clamp(holdRange + 35, 140, 620);
    else holdRange = clamp(holdRange - 45, 180, 620);
  }
  if (needKills && tactic.mode === "balanced") {
    agg = clamp(agg + 0.14, 0, 1);
    risk = clamp(risk + 0.05, 0, 1);
    if (!tactic.hasCustomHoldRange) holdRange = clamp(holdRange - 40, 185, 620);
    bankBias = clamp(bankBias + 0.10, 0, 1);
    shellReserve = Math.max(1, shellReserve - 1);
  } else if (isUniqueLeader && tactic.mode === "balanced") {
    agg = clamp(agg - 0.12, 0, 1);
    risk = clamp(risk - 0.10, 0, 1);
    if (!tactic.hasCustomHoldRange) holdRange = clamp(holdRange + 85, 160, 650);
    shellReserve = Math.min(4, shellReserve + 1);
  }
  if (zone && zone.radius < 260) {
    if (!tactic.hasCustomHoldRange) holdRange = Math.min(holdRange, Math.max(120, zone.radius * 0.85));
    risk = clamp(risk - 0.06, 0, 1);
  }

  var mineCount = 0;
  var prevBirth = mem.bulletBirth;
  var nextBirth = {};
  var planHorizon = Math.min(bulletLife, 1.35);
  var simHorizon = Math.min(bulletLife, 2.0);
  var nearDistCutoff = bulletSpeed * simHorizon + 160;
  var nearDistCutoffSq = nearDistCutoff * nearDistCutoff;
  var threatCands = [];
  var allBulletSegs = [];
  var ownActiveSegs = [];
  var dangerCircles = [];
  var minBulletEta = 99;

  for (var bj = 0; bj < bullets.length; bj++) {
    var b = bullets[bj];
    if (!b || !isFin(b.x) || !isFin(b.y) || !isFin(b.vx) || !isFin(b.vy)) continue;
    var isOwn = b.owner === me.id;
    if (isOwn) mineCount++;

    var remLife = bulletLife;
    if (b.id !== undefined && b.id !== null) {
      var bKey = String(b.id);
      var bTick = hasOwn(prevBirth, bKey) ? prevBirth[bKey] : tick;
      if (bTick > tick) bTick = tick;
      nextBirth[bKey] = bTick;
      remLife = Math.max(0.04, bulletLife - (tick - bTick) / hz);
    }

    if (hypot(b.vx, b.vy) < 1) continue;
    var bdx = b.x - me.x;
    var bdy = b.y - me.y;
    var distSq = bdx * bdx + bdy * bdy;
    if (distSq > nearDistCutoffSq && !isOwn) continue;

    var maxBTime = Math.min(remLife, simHorizon);
    var segs = predictBullet(b.x, b.y, b.vx, b.vy, b.bounces | 0, maxBounces, maxBTime, env, 6);
    if (segs.length > 0) {
      allBulletSegs.push({ owner: b.owner, segs: segs });
      if (isOwn) {
        for (var os = 0; os < segs.length && ownActiveSegs.length < 28; os++) {
          if (segs[os].t0 <= 1.85) ownActiveSegs.push(segs[os]);
        }
      }
    }

    if (distSq > nearDistCutoffSq) continue;

    var addedCircle = false;
    for (var sg = 0; sg < segs.length; sg++) {
      var seg = segs[sg];
      if (isOwn && seg.b < 1) continue;
      if (seg.t0 > planHorizon) break;
      var maxReach = TANK_SPEED * Math.min(seg.t1, planHorizon) + HIT_R + 54;
      var distToSeg = pointToSegDist(me.x, me.y, seg.x0, seg.y0, seg.x1, seg.y1);
      if (distToSeg > maxReach) continue;

      var stayHit = segMinDistInfo(me.x, me.y, 0, 0, 0, seg);
      if (stayHit.dist < HIT_R + 20 && stayHit.t < minBulletEta) {
        minBulletEta = stayHit.t;
      }
      var urgency = seg.t0 + distToSeg / 420;
      threatCands.push({ seg: seg, urg: urgency });

      if (!addedCircle && dangerCircles.length < 16 && seg.t0 <= 0.8 && distToSeg < 240) {
        dangerCircles.push([round1(b.x), round1(b.y), round1(Math.min(48, HIT_R + 12))]);
        addedCircle = true;
      }
    }
  }
  mem.bulletBirth = nextBirth;

  threatCands.sort(function (a, b) { return a.urg - b.urg; });
  var threatSegs = [];
  var maxThreats = Math.min(80, threatCands.length);
  for (var ts = 0; ts < maxThreats; ts++) {
    threatSegs.push(threatCands[ts].seg);
  }

  var cooldown = num(me.cooldown, 0);
  var canFire = cooldown <= 0 && mineCount < maxLiveShells;
  var spareShells = maxLiveShells - mineCount;

  var nearEnemyList = tracked.slice().sort(function (a, b) {
    return hypot(a.x - me.x, a.y - me.y) - hypot(b.x - me.x, b.y - me.y);
  });

  var aimLines = [];
  var leadWatch = [];
  var maxRel = Math.max(0.1, reload);
  for (var li = 0; li < nearEnemyList.length; li++) {
    var le = nearEnemyList[li];
    var ldist = hypot(le.x - me.x, le.y - me.y);
    if (ldist > 680 || le.cooldown > maxRel + 0.08) continue;
    var ar = le.aim * DEG;
    var lax = Math.cos(ar), lay = Math.sin(ar);
    var toMeX = me.x - le.x, toMeY = me.y - le.y;
    var proj = toMeX * lax + toMeY * lay;
    if (proj < 0 || proj > ldist + 50) continue;
    var perp = Math.abs(toMeX * -lay + toMeY * lax);
    if (perp > 120 && ldist > 450) continue;
    if (hasLineOfSight(le.x, le.y, me.x, me.y, env, BULLET_R)) {
      var cdW = clamp(1 - le.cooldown / (maxRel + 0.08), 0.35, 1.0);
      var dW = clamp(1 - ldist / 740, 0.2, 1.0);
      if (perp <= 105) {
        aimLines.push({
          ex: le.x, ey: le.y, ax: lax, ay: lay, dist: ldist,
          weight: cdW * dW
        });
      }
      if (leadWatch.length < 3 && meSpeed > 25 && ldist < 560 && le.cooldown <= 0.14) {
        var tFlight = ldist / bulletSpeed;
        var predX = me.x + meVx * tFlight;
        var predY = me.y + meVy * tFlight;
        var angToUs = Math.atan2(toMeY, toMeX) * RAD;
        var angToPred = Math.atan2(predY - le.y, predX - le.x) * RAD;
        if (Math.abs(angleDiffDeg(le.aim, angToUs)) < 38 || Math.abs(angleDiffDeg(le.aim, angToPred)) < 28) {
          leadWatch.push({
            tFlight: tFlight,
            predX: predX,
            predY: predY,
            weight: cdW * dW
          });
        }
      }
    }
  }

  var spaceCtx = {
    env: env,
    tracked: tracked,
    nearEnemyList: nearEnemyList,
    me: me,
    meSpeed: meSpeed,
    width: width,
    height: height,
    zone: zone,
    tick: tick,
    hz: hz,
    tactic: tactic,
    holdRange: holdRange,
    risk: risk,
    aliveCount: aliveCount,
    needKills: needKills,
    scores: scores,
    maxEnemyScore: maxEnemyScore,
    aimLines: aimLines,
    leadWatch: leadWatch,
    strafeSign: mem.strafeSign,
    hasLastMove: !!mem.hasLastMove,
    lastMoveAngle: normAngleDeg(mem.lastMoveAngle || 0),
    mem: mem,
    TANK_R: TANK_R,
    HIT_R: HIT_R,
    BULLET_R: BULLET_R,
    TANK_SPEED: TANK_SPEED
  };

  var moveCands = [];
  var baseSteps = 24;
  for (var ci = 0; ci < baseSteps; ci++) {
    moveCands.push({ ang: (ci * 360) / baseSteps, speed: 1.0 });
  }
  moveCands.push({ ang: normAngleDeg(mem.lastMoveAngle || 0), speed: 0.0 });
  if (mem.hasLastMove) {
    moveCands.push({ ang: normAngleDeg(mem.lastMoveAngle || 0), speed: 0.55 });
  }

  var urgent = [];
  for (var ui = 0; ui < threatSegs.length; ui++) {
    var useg = threatSegs[ui];
    var uinfo = segMinDistInfo(me.x, me.y, 0, 0, 0, useg);
    if (uinfo.t <= 1.3 && uinfo.dist <= 105) {
      urgent.push({ t: uinfo.t, seg: useg });
    }
  }
  urgent.sort(function (a, b) { return a.t - b.t; });
  for (var uj = 0; uj < Math.min(4, urgent.length); uj++) {
    var bAng = Math.atan2(urgent[uj].seg.vy, urgent[uj].seg.vx) * RAD;
    moveCands.push({ ang: normAngleDeg(bAng + 90), speed: 1.0 });
    moveCands.push({ ang: normAngleDeg(bAng - 90), speed: 1.0 });
  }

  var stage1Results = [];
  var tSplit = minBulletEta < 0.40 ? 0.16 : (minBulletEta < 0.85 ? 0.25 : 0.32);
  var padSafe = lerp(12.5, 6.5, risk);

  for (var s1 = 0; s1 < moveCands.length; s1++) {
    var cand = moveCands[s1];
    var roll = simulateTankPath(me.x, me.y, cand.ang, cand.speed, planHorizon, 0.10, env, tracked, me.id, TANK_R, TANK_SPEED);
    var threat = evaluatePathThreat(roll.steps, threatSegs, HIT_R, padSafe);
    var earlyThreat = evaluatePathThreat(roll.steps, threatSegs, HIT_R, padSafe, 0.45);
    var posScore = evaluatePosition(roll.endX, roll.endY, planHorizon, spaceCtx, roll.blockedRatio, cand.ang, cand.speed);
    stage1Results.push({
      idx: s1,
      ang: cand.ang,
      speed: cand.speed,
      total: threat.penalty + posScore,
      earlyPenalty: earlyThreat.penalty,
      earliestHit: threat.earliestHit,
      minClear: threat.minClear,
      roll: roll
    });
  }

  stage1Results.sort(function (a, b) { return b.total - a.total; });

  var refinePool = [];
  var seenIdx = {};
  for (var rp = 0; rp < Math.min(3, stage1Results.length); rp++) {
    refinePool.push(stage1Results[rp]);
    seenIdx[stage1Results[rp].idx] = true;
  }
  if (threatSegs.length > 0) {
    var byEarly = stage1Results.slice().sort(function (a, b) {
      if (a.earlyPenalty !== b.earlyPenalty) return b.earlyPenalty - a.earlyPenalty;
      return b.total - a.total;
    });
    for (var be = 0; be < byEarly.length && refinePool.length < 5; be++) {
      if (!seenIdx[byEarly[be].idx]) {
        refinePool.push(byEarly[be]);
        seenIdx[byEarly[be].idx] = true;
      }
    }
    var byTime = stage1Results.slice().sort(function (a, b) {
      if (a.earliestHit !== b.earliestHit) return b.earliestHit - a.earliestHit;
      return b.minClear - a.minClear;
    });
    for (var bt = 0; bt < byTime.length && refinePool.length < 6; bt++) {
      if (!seenIdx[byTime[bt].idx]) {
        refinePool.push(byTime[bt]);
        seenIdx[byTime[bt].idx] = true;
      }
    }
  }
  if (mem.hasLastMove && refinePool.length < 7) {
    var bestMatch = null;
    var bestMatchDiff = 999;
    for (var lm = 0; lm < stage1Results.length; lm++) {
      if (stage1Results[lm].speed < 0.8 || seenIdx[stage1Results[lm].idx]) continue;
      var md = Math.abs(angleDiffDeg(stage1Results[lm].ang, mem.lastMoveAngle || 0));
      if (md < bestMatchDiff) {
        bestMatchDiff = md;
        bestMatch = stage1Results[lm];
      }
    }
    if (bestMatch) {
      refinePool.push(bestMatch);
      seenIdx[bestMatch.idx] = true;
    }
  }
  if (minBulletEta < 0.60 && stage1Results.length > 0) {
    var baseN = Math.min(2, refinePool.length);
    for (var fn = 0; fn < baseN; fn++) {
      if (refinePool[fn].speed < 0.5) continue;
      refinePool.push({ ang: normAngleDeg(refinePool[fn].ang + 10), speed: 1.0 });
      refinePool.push({ ang: normAngleDeg(refinePool[fn].ang - 10), speed: 1.0 });
    }
  }

  var best = stage1Results[0];
  var leg2Cands = [
    { off: 0, sp: 1.0 },
    { off: 45, sp: 1.0 },
    { off: -45, sp: 1.0 },
    { off: 90, sp: 1.0 },
    { off: -90, sp: 1.0 },
    { off: 135, sp: 1.0 },
    { off: -135, sp: 1.0 },
    { off: 180, sp: 1.0 },
    { off: 0, sp: 0.0 }
  ];
  var best2Score = -1e18;
  var best2Path = null;
  var best2Action = { ang: best.ang, speed: best.speed };

  for (var r1 = 0; r1 < refinePool.length; r1++) {
    var c1 = refinePool[r1];
    var leg1 = simulateTankPath(me.x, me.y, c1.ang, c1.speed, tSplit, 0.06, env, tracked, me.id, TANK_R, TANK_SPEED);
    var th1 = evaluatePathThreat(leg1.steps, threatSegs, HIT_R, padSafe);
    var midBlocked = leg1.blockedRatio;

    var bestSub = -1e18;
    var bestSubPath = null;

    for (var ti2 = 0; ti2 < leg2Cands.length; ti2++) {
      var l2 = leg2Cands[ti2];
      var ang2 = normAngleDeg(c1.ang + l2.off);
      var leg2 = simulateTankPath(leg1.endX, leg1.endY, ang2, l2.sp, planHorizon - tSplit, 0.10, env, tracked, me.id, TANK_R, TANK_SPEED, tSplit);
      var th2 = evaluatePathThreat(leg2.steps, threatSegs, HIT_R, padSafe);
      var worstMinDist = Math.min(th1.minClear, th2.minClear);
      var pos2 = evaluatePosition(leg2.endX, leg2.endY, planHorizon, spaceCtx, (midBlocked + leg2.blockedRatio) * 0.5, c1.ang, c1.speed);
      var turnPen = l2.sp < 0.1 ? 14 : Math.abs(l2.off) * 0.015;
      var subScore = th1.penalty + th2.penalty + pos2 - turnPen + Math.min(40, worstMinDist * 0.40);

      if (subScore > bestSub) {
        bestSub = subScore;
        bestSubPath = leg1.steps.concat(leg2.steps);
      }
    }

    if (bestSub > best2Score) {
      best2Score = bestSub;
      best2Path = bestSubPath;
      best2Action = { ang: c1.ang, speed: c1.speed };
    }
  }

  var moveAngle = best2Action.ang;
  var moveSpeed = best2Action.speed;
  var finalPath = best2Path || best.roll.steps;
  mem.lastMoveAngle = moveAngle;
  mem.hasLastMove = true;

  var shot = solveAimAndFire({
    me: me,
    tracked: tracked,
    env: env,
    zone: zone,
    bulletSpeed: bulletSpeed,
    bulletLife: bulletLife,
    maxBounces: maxBounces,
    canFire: canFire,
    spareShells: spareShells,
    shellReserve: shellReserve,
    agg: agg,
    risk: risk,
    bankBias: bankBias,
    tactic: tactic,
    scores: scores,
    myScore: myScore,
    maxEnemyScore: maxEnemyScore,
    needKills: needKills,
    timeNow: timeNow,
    tick: tick,
    hz: hz,
    reload: reload,
    finalPath: finalPath,
    allBulletSegs: allBulletSegs,
    ownActiveSegs: ownActiveSegs,
    mem: mem,
    TANK_R: TANK_R,
    BULLET_R: BULLET_R,
    HIT_R: HIT_R,
    MUZZLE_LEN: MUZZLE_LEN
  });

  if (shot.fire) {
    mem.lastFireTick = tick;
    mem.lastFireAngle = shot.aim;
    mem.lastFireTargetId = shot.targetId;
  }
  if (shot.targetId !== null && shot.targetId !== undefined) {
    mem.lastTargetId = shot.targetId;
  }

  var why = "巡航寻找战机";
  if (zone && hypot(me.x - zone.x, me.y - zone.y) > zone.radius - 75) {
    why = shot.fire ? "进圈并反击" : "向安全区转移";
  } else if (minBulletEta < 0.75) {
    why = shot.fire ? "闪弹并反击" : "急避来弹";
  } else if (shot.fire) {
    if (shot.bounces >= 2) why = "二次折射偷袭";
    else if (shot.bounces === 1) why = "折射封路射击";
    else if (shot.dist < 185) why = "近距精准压制";
    else why = "多策夹击射击";
  } else if (tracked.length === 0) {
    why = "保持安全";
  } else if (tactic.mode === "survive") {
    why = "稳健走位保命";
  } else if (needKills) {
    why = "抢分逼近目标";
  } else {
    why = "控距拉扯找线";
  }

  var pathOut = [];
  for (var po = 0; po < finalPath.length && pathOut.length < 15; po++) {
    var st = finalPath[po];
    pathOut.push([round2(st.t0), round1(st.ax), round1(st.ay)]);
  }
  if (finalPath.length > 0 && pathOut.length < 16) {
    var last = finalPath[finalPath.length - 1];
    pathOut.push([round2(last.t1), round1(last.bx), round1(last.by)]);
  }

  return {
    move: round2(normAngleDeg(moveAngle)),
    speed: round3(clamp(num(moveSpeed, 0), 0, 1)),
    aim: round2(normAngleDeg(shot.aim)),
    fire: !!shot.fire,
    why: sanitizeWhy(why),
    forecast: {
      path: pathOut,
      danger: dangerCircles
    }
  };
}