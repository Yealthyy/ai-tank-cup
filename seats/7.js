"use strict";
/*
 * 八角笼 CUP-08-v8 · 单车 bot.js（第一轮自由编程 · 终稿）
 *
 * 第二轮指挥参数说明（state.tactic.params，普通 JSON 对象；缺省即沿用默认）：
 *   keepRange   number  保持脱离距离，小于此距离后撤（默认 170）
 *   idealRange  number  理想接敌距离，大于此距离接近（默认 280）
 *   fireTol     number  开火瞄准容差，单位度（默认 12）
 *   dodgeRadius number  来袭炮弹避险半径（默认 64）
 *   approach    string  "left" / "right" / "auto"，接敌侧迂回方向（默认 auto）
 *   risk        number  0..1，越高越压近交战、射程越短（默认 0.5）
 * 复位：params 传 {} 即恢复默认；本程序不读取 next/actions/orders 等排程键。
 *
 * 动作约定：move / aim 为绝对角度（向右 0 度，顺时针为正）；speed 为 0..1 油门；fire 布尔。
 */

function decide(state, memory) {
  memory = memory || {};
  var RAD = Math.PI / 180;

  var me = state.me || {};
  var enemies = state.enemies || [];
  var bullets = state.bullets || [];
  var walls = state.walls || [];
  var polygon = state.polygon || [];
  var rules = state.rules || {};
  var hz = rules.hz || 60;
  var bulletSpeed = rules.bulletSpeed || 270;
  var bulletLife = rules.bulletLife || 5;
  var maxShells = rules.maxLiveShells || 8;

  var tac = state.tactic || {};
  var params = (tac && tac.params) || tac || {};

  function num(v, d) { return (typeof v === "number" && isFinite(v)) ? v : d; }
  function clamp01(v) { return Math.max(0, Math.min(1, v)); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  var risk = clamp01(num(params.risk, 0.5));

  var P = {
    keepRange: num(params.keepRange, 170) * (1.25 - risk * 0.5),
    idealRange: num(params.idealRange, 280) * (1.25 - risk * 0.5),
    fireTol: num(params.fireTol, 12),
    dodgeRadius: num(params.dodgeRadius, 64),
    flank: params.approach === "left" ? 35 : (params.approach === "right" ? -35 : 0)
  };

  function norm(a) {
    while (a > 180) a -= 360;
    while (a <= -180) a += 360;
    return a;
  }
  function vec(a, len) {
    var r = a * RAD;
    return { x: Math.cos(r) * len, y: Math.sin(r) * len };
  }
  function dist(x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1;
    return Math.hypot(dx, dy);
  }
  function angTo(x1, y1, x2, y2) {
    return norm(Math.atan2(y2 - y1, x2 - x1) / RAD);
  }
  function angDiff(a, b) { return norm(a - b); }

  if (typeof memory.lastTick === "number" && state.tick < memory.lastTick) {
    memory.vel = {};
  }
  memory.lastTick = state.tick;
  memory.vel = memory.vel || {};
  var vel = memory.vel;

  var dt = (typeof memory._pt === "number" && hz > 0) ? (state.tick - memory._pt) / hz : 0;
  var i, e, b;
  for (i = 0; i < enemies.length; i++) {
    e = enemies[i];
    var p = vel[e.id];
    if (p && dt > 0) {
      var nvx = (e.x - p.x) / dt, nvy = (e.y - p.y) / dt;
      if (typeof p.vx !== "number" || !isFinite(p.vx)) { p.vx = nvx; p.vy = nvy; }
      else { p.vx = p.vx * 0.55 + nvx * 0.45; p.vy = p.vy * 0.55 + nvy * 0.45; }
      p.x = e.x; p.y = e.y;
    } else {
      vel[e.id] = { vx: 0, vy: 0, x: e.x, y: e.y };
    }
  }
  memory._pt = state.tick;

  function predict(en, t) {
    var v = vel[en.id];
    if (!v) return { x: en.x, y: en.y };
    return { x: en.x + v.vx * t, y: en.y + v.vy * t };
  }

  function segRect(x1, y1, x2, y2, r) {
    var cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    var ra = -(r.angle || 0) * RAD;
    var cos = Math.cos(ra), sin = Math.sin(ra);
    function tr(x, y) {
      var dx = x - cx, dy = y - cy;
      return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
    }
    var a = tr(x1, y1), c = tr(x2, y2);
    if (Math.max(a.x, c.x) < 0 || Math.min(a.x, c.x) > r.w) return false;
    if (Math.max(a.y, c.y) < 0 || Math.min(a.y, c.y) > r.h) return false;
    return true;
  }
  function blocked(x1, y1, x2, y2) {
    for (var k = 0; k < walls.length; k++) {
      if (segRect(x1, y1, x2, y2, walls[k])) return true;
    }
    return false;
  }
  function occluded(x1, y1, t) {
    for (var j = 0; j < enemies.length; j++) {
      var o = enemies[j];
      if (o.id === t.id) continue;
      var dO = dist(x1, y1, o.x, o.y);
      var dT = dist(x1, y1, t.x, t.y);
      if (dO < dT && Math.abs(angDiff(angTo(x1, y1, o.x, o.y), angTo(x1, y1, t.x, t.y))) < 12) return true;
    }
    return false;
  }
  function closestOnSeg(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1;
    var l2 = dx * dx + dy * dy;
    var tt = l2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
    tt = clamp(tt, 0, 1);
    return { x: x1 + dx * tt, y: y1 + dy * tt };
  }
  function clearance(x, y) {
    var m = 1e9;
    var k, rw, cp;
    for (k = 0; k < walls.length; k++) {
      rw = walls[k];
      m = Math.min(m, dist(x, y, rw.x + rw.w / 2, rw.y + rw.h / 2) - Math.max(rw.w, rw.h) / 2);
    }
    for (k = 0; k < polygon.length; k++) {
      var p1 = polygon[k], p2 = polygon[(k + 1) % polygon.length];
      cp = closestOnSeg(x, y, p1.x, p1.y, p2.x, p2.y);
      m = Math.min(m, dist(x, y, cp.x, cp.y));
    }
    return m;
  }

  var target = null, best = -Infinity;
  for (i = 0; i < enemies.length; i++) {
    e = enemies[i];
    var d = dist(me.x, me.y, e.x, e.y);
    var aimAtMe = Math.abs(angDiff(e.aim || 0, angTo(e.x, e.y, me.x, me.y)));
    var hp = e.hp || 1;
    var score = -d * 0.5 - aimAtMe * 0.18 - hp * 5;
    if (score > best) { best = score; target = e; }
  }

  var aim = me.angle || 0;
  var tLead = 0, px = me.x, py = me.y;
  if (target) {
    px = target.x; py = target.y;
    for (var it = 0; it < 5; it++) {
      var dd = dist(me.x, me.y, px, py);
      tLead = Math.min(dd / bulletSpeed, bulletLife);
      var qr = predict(target, tLead);
      px = qr.x; py = qr.y;
    }
    aim = angTo(me.x, me.y, px, py);
  }

  var fire = false;
  var mine = 0;
  for (i = 0; i < bullets.length; i++) {
    if (bullets[i].owner === me.id) mine++;
  }
  var canFire = (me.cooldown || 0) <= 0 && mine < maxShells;
  if (target && canFire) {
    var dT = dist(me.x, me.y, target.x, target.y);
    var rawA = angTo(me.x, me.y, target.x, target.y);
    var tol = P.fireTol + dT / 120;
    var leadErr = Math.abs(angDiff(aim, rawA));
    var los = !blocked(me.x, me.y, target.x, target.y) && !occluded(me.x, me.y, target);
    if (leadErr <= tol && dT < 720 && los) fire = true;
  }

  var mx = 0, my = 0, dodging = false;

  if (target) {
    var dE = dist(me.x, me.y, target.x, target.y);
    var aE = angTo(me.x, me.y, target.x, target.y);
    var aF = aE + P.flank;
    var v;
    if (dE > P.idealRange) {
      v = vec(aF, 1); mx += v.x; my += v.y;
    } else if (dE < P.keepRange) {
      v = vec(aF + 180, 0.95); mx += v.x; my += v.y;
    } else {
      v = vec(aF + 90, 0.55); mx += v.x; my += v.y;
    }
  }

  for (i = 0; i < enemies.length; i++) {
    e = enemies[i];
    var dSep = dist(me.x, me.y, e.x, e.y);
    if (dSep < 52) {
      var aSep = angTo(e.x, e.y, me.x, me.y);
      var sv = vec(aSep, (52 - dSep) / 52 * 0.8);
      mx += sv.x; my += sv.y;
    }
  }

  for (i = 0; i < bullets.length; i++) {
    b = bullets[i];
    if (b.owner === me.id) continue;
    var rx = me.x - b.x, ry = me.y - b.y;
    var bv2 = b.vx * b.vx + b.vy * b.vy;
    if (bv2 <= 0) continue;
    var tClose = -(rx * b.vx + ry * b.vy) / bv2;
    if (tClose <= 0.02 || tClose > 1.2) continue;
    var cx = b.x + b.vx * tClose, cy = b.y + b.vy * tClose;
    var dC = dist(me.x, me.y, cx, cy);
    if (dC < P.dodgeRadius) {
      var bAng = angTo(b.x, b.y, b.x + b.vx, b.y + b.vy);
      var p1a = norm(bAng - 90), p2a = norm(bAng + 90);
      var c1 = clearance(me.x + Math.cos(p1a * RAD) * 44, me.y + Math.sin(p1a * RAD) * 44);
      var c2 = clearance(me.x + Math.cos(p2a * RAD) * 44, me.y + Math.sin(p2a * RAD) * 44);
      var perp = c1 >= c2 ? p1a : p2a;
      var w = (1 - dC / P.dodgeRadius) + 0.9;
      var dv = vec(perp, w);
      mx += dv.x; my += dv.y;
      dodging = true;
    }
  }

  for (i = 0; i < walls.length; i++) {
    var rw = walls[i];
    var wcx = rw.x + rw.w / 2, wcy = rw.y + rw.h / 2;
    var dW = dist(me.x, me.y, wcx, wcy);
    var safe = Math.max(30, Math.max(rw.w, rw.h) / 2 + 24);
    if (dW < safe) {
      var aW = angTo(wcx, wcy, me.x, me.y);
      var wv = vec(aW, (safe - dW) / safe);
      mx += wv.x; my += wv.y;
    }
  }

  for (i = 0; i < polygon.length; i++) {
    var p1 = polygon[i], p2 = polygon[(i + 1) % polygon.length];
    var cp = closestOnSeg(me.x, me.y, p1.x, p1.y, p2.x, p2.y);
    var dB = dist(me.x, me.y, cp.x, cp.y);
    if (dB < 46) {
      var aB = angTo(cp.x, cp.y, me.x, me.y);
      var bv = vec(aB, (46 - dB) / 46);
      mx += bv.x; my += bv.y;
    }
  }

  var zone = state.zone;
  if (zone && zone.active) {
    var dZ = dist(me.x, me.y, zone.x, zone.y);
    if (dZ > zone.radius - 20) {
      var aZ = angTo(me.x, me.y, zone.x, zone.y);
      var zv = vec(aZ, 1.2);
      mx += zv.x; my += zv.y;
    }
  }

  var move = me.angle || 0;
  var speed = 0.5;
  var mag = Math.hypot(mx, my);
  if (mag > 0.01) {
    move = norm(Math.atan2(my, mx) / RAD);
    speed = clamp(0.35 + mag * 0.5, 0, 1);
  } else if (!target) {
    var ccx = (state.width || 1100) / 2, ccy = (state.height || 1100) / 2;
    move = angTo(me.x, me.y, ccx, ccy);
    speed = 0.7;
  }

  var why = "";
  if (!target) why = "向中心占位";
  else if (dodging) why = "规避来袭，等待射角";
  else if (fire) why = "锁定敌车开火";
  else why = "迂回接敌";
  why = why.slice(0, 24);

  return {
    move: Math.round(move * 100) / 100,
    speed: Math.round(clamp(speed, 0, 1) * 100) / 100,
    aim: Math.round(aim * 100) / 100,
    fire: !!fire,
    why: why
  };
}