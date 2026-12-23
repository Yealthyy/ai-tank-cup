// 八角笼 选手F bot.js (CUP-08-v8, 单车自由编程) 终稿
// ===== state.tactic 字段说明（第二轮指挥员用；全部可选，非法值忽略，缺省或空对象=默认）=====
//  mode: "hunt"(默认，追击目标) | "camp"(守点，见 home) | "evade"(远离所有敌车，仍会开火)
//  aggression: 0..1，默认 0.6；越大交战距离越近（自动距离 = 340-150*aggression）
//  dist: 期望交战路径距离（像素，0..900）；>0 时覆盖 aggression 推算值
//  margin: 避弹安全余量 0..40，默认 8
//  bounces: 本车炮弹允许规划的最大反弹次数 0..6，默认 3（0=只打直射）
//  shotTime: 规划弹道最长飞行秒数 0.2..3，默认 1.5
//  target: "nearest"(默认) | "far" | "leader"(敌方击毁数最高的队) | 数字 0..7（优先该队）
//  spare: [team,...] 不瞄准、且不打可能先命中这些队的弹道；其余敌人全灭后自动失效
//  hold: true 停火
//  strict: true 只在"移动预测"与"静止假设"都命中同一敌车时开火（省弹、更准），默认 false
//  center: 0..1 向地图中心靠拢的强度，默认 0.15
//  home: [x,y] camp 模式守点坐标，缺省为出生点
//  reset: true 全部恢复默认（忽略其它字段）
// 例: {"params":{"mode":"hunt","aggression":0.8,"target":"leader"}}
var G = null;
function num(v, d) { return (typeof v === "number" && isFinite(v)) ? v : d; }
function clampN(v, lo, hi, d) { if (typeof v !== "number" || !isFinite(v)) return d; return v < lo ? lo : (v > hi ? hi : v); }
function norm(a) { a = a % 360; if (a < 0) a += 360; return a; }
function inPoly(g, x, y) { var p = g.poly, n = p.length, c = false; for (var i = 0, j = n - 1; i < n; j = i++) { var a = p[i], b = p[j]; if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) c = !c; } return c; }
function edgeDist(g, x, y) { var es = g.edges, m = 1e18; for (var i = 0; i < es.length; i++) { var e = es[i]; var t = ((x - e.ax) * e.ex + (y - e.ay) * e.ey) / e.L2; if (t < 0) t = 0; else if (t > 1) t = 1; var dx = x - e.ax - t * e.ex, dy = y - e.ay - t * e.ey, d = dx * dx + dy * dy; if (d < m) m = d; } return Math.sqrt(m); }
function wallHit(w, x, y, r) { var dx = x - w.cx, dy = y - w.cy, q = w.br + r; if (dx > q || dx < -q || dy > q || dy < -q) return false; var lx = dx * w.c + dy * w.s, ly = -dx * w.s + dy * w.c; var qx = lx < -w.hw ? -w.hw : (lx > w.hw ? w.hw : lx), qy = ly < -w.hh ? -w.hh : (ly > w.hh ? w.hh : ly); var ex = lx - qx, ey = ly - qy; return ex * ex + ey * ey < r * r; }
function anyWall(g, x, y, r) { var ws = g.walls; for (var i = 0; i < ws.length; i++) if (wallHit(ws[i], x, y, r)) return true; return false; }
function tankFree(g, x, y, r) { if (!inPoly(g, x, y)) return false; if (edgeDist(g, x, y) < r) return false; return !anyWall(g, x, y, r); }
function bulletFree(g, x, y) { return inPoly(g, x, y) && edgeDist(g, x, y) >= 4 && !anyWall(g, x, y, 4); }
function los(g, x1, y1, x2, y2) { var dx = x2 - x1, dy = y2 - y1, L = Math.sqrt(dx * dx + dy * dy), n = Math.ceil(L / 8); for (var i = 1; i < n; i++) { if (anyWall(g, x1 + dx * i / n, y1 + dy * i / n, 3)) return false; } return true; }
function buildGeo(state) {
  var W = num(state.width, 1100), H = num(state.height, 1100), ws = [], src = state.walls || [], i;
  for (i = 0; i < src.length; i++) { var w = src[i]; if (!w) continue; var ww = num(w.w, 0), hh = num(w.h, 0), a = num(w.angle, 0) * Math.PI / 180; ws.push({ cx: num(w.x, 0) + ww / 2, cy: num(w.y, 0) + hh / 2, hw: ww / 2, hh: hh / 2, c: Math.cos(a), s: Math.sin(a), br: Math.sqrt(ww * ww + hh * hh) / 2 }); }
  var poly = state.polygon; if (!poly || poly.length < 3) poly = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  var n = poly.length, area = 0, p, q;
  for (i = 0; i < n; i++) { p = poly[i]; q = poly[(i + 1) % n]; area += p.x * q.y - q.x * p.y; }
  var sg = area >= 0 ? 1 : -1, edges = [];
  for (i = 0; i < n; i++) { p = poly[i]; q = poly[(i + 1) % n]; var ex = q.x - p.x, ey = q.y - p.y, L = Math.sqrt(ex * ex + ey * ey); if (L < 1e-6) continue; edges.push({ ax: p.x, ay: p.y, ex: ex, ey: ey, L2: L * L, nx: -sg * ey / L, ny: sg * ex / L }); }
  var g = { W: W, H: H, walls: ws, edges: edges, poly: poly };
  var cs = 20, gx = Math.ceil(W / cs), gy = Math.ceil(H / cs), pass = new Array(gx * gy);
  for (var yy = 0; yy < gy; yy++) for (var xx = 0; xx < gx; xx++) pass[yy * gx + xx] = tankFree(g, (xx + 0.5) * cs, (yy + 0.5) * cs, 15) ? 1 : 0;
  g.cs = cs; g.gx = gx; g.gy = gy; g.pass = pass;
  return g;
}
function bstep(g, b, dt) {
  var nx = b.x + b.vx * dt, ny = b.y + b.vy * dt, Nx = 0, Ny = 0, hit = false, ws = g.walls, i;
  for (i = 0; i < ws.length; i++) {
    var w = ws[i], dx = nx - w.cx, dy = ny - w.cy, q = w.br + 4; if (dx > q || dx < -q || dy > q || dy < -q) continue;
    var lx = dx * w.c + dy * w.s, ly = -dx * w.s + dy * w.c, qx = lx < -w.hw ? -w.hw : (lx > w.hw ? w.hw : lx), qy = ly < -w.hh ? -w.hh : (ly > w.hh ? w.hh : ly), ex = lx - qx, ey = ly - qy, d2 = ex * ex + ey * ey;
    if (d2 < 16) { var ux, uy; if (d2 > 1e-9) { var dd = Math.sqrt(d2); ux = ex / dd; uy = ey / dd; } else if (w.hw - Math.abs(lx) < w.hh - Math.abs(ly)) { ux = lx < 0 ? -1 : 1; uy = 0; } else { ux = 0; uy = ly < 0 ? -1 : 1; }
      Nx = ux * w.c - uy * w.s; Ny = ux * w.s + uy * w.c; hit = true; break; }
  }
  if (!hit) { var es = g.edges, best = 4; for (i = 0; i < es.length; i++) { var e = es[i], side = (nx - e.ax) * e.nx + (ny - e.ay) * e.ny; if (side < best) { var t = ((nx - e.ax) * e.ex + (ny - e.ay) * e.ey) / e.L2; if (t > -0.02 && t < 1.02) { best = side; Nx = e.nx; Ny = e.ny; hit = true; } } } }
  if (hit) { var dot = b.vx * Nx + b.vy * Ny; if (dot < 0) { b.vx -= 2 * dot * Nx; b.vy -= 2 * dot * Ny; b.n++; return; } }
  b.x = nx; b.y = ny;
}
function bulletTraj(g, b, steps, dt, maxB, left) { var s = { x: b.x, y: b.y, vx: num(b.vx, 0), vy: num(b.vy, 0), n: num(b.bounces, 0) }, out = [], lim = Math.min(steps, left); for (var k = 0; k < lim; k++) { bstep(g, s, dt); if (s.n > maxB) break; out.push(s.x, s.y, s.n); } return out; }
function bfs(g, tx, ty) {
  var gx = g.gx, gy = g.gy, N = gx * gy, cs = g.cs, d = new Int32Array(N), q = new Int32Array(N), h = 0, t = 0, i;
  for (i = 0; i < N; i++) d[i] = -1;
  var cx = Math.floor(tx / cs), cy = Math.floor(ty / cs);
  for (var r = 0; r <= 3 && t === 0; r++) for (var yy = cy - r; yy <= cy + r; yy++) for (var xx = cx - r; xx <= cx + r; xx++) { if (xx < 0 || yy < 0 || xx >= gx || yy >= gy) continue; var id = yy * gx + xx; if (g.pass[id] && d[id] < 0) { d[id] = 0; q[t++] = id; } }
  while (h < t) { var c = q[h++], x = c % gx, y = (c - x) / gx, dv = d[c] + 1;
    for (var oy = -1; oy <= 1; oy++) for (var ox = -1; ox <= 1; ox++) { if (!ox && !oy) continue; var nx = x + ox, ny = y + oy; if (nx < 0 || ny < 0 || nx >= gx || ny >= gy) continue; var nid = ny * gx + nx; if (!g.pass[nid] || d[nid] >= 0) continue; if (ox && oy && (!g.pass[y * gx + nx] || !g.pass[ny * gx + x])) continue; d[nid] = dv; q[t++] = nid; } }
  return d;
}
function fieldAt(g, d, x, y) {
  var cx = Math.floor(x / g.cs), cy = Math.floor(y / g.cs), best = -1;
  for (var oy = -1; oy <= 1; oy++) for (var ox = -1; ox <= 1; ox++) { var nx = cx + ox, ny = cy + oy; if (nx < 0 || ny < 0 || nx >= g.gx || ny >= g.gy) continue; var v = d[ny * g.gx + nx]; if (v >= 0) { v += (ox || oy) ? 1 : 0; if (best < 0 || v < best) best = v; } }
  return best < 0 ? 99999 : best * g.cs * 1.15;
}
function leadAngle(sx, sy, e, bs) { var dx = e.x - sx, dy = e.y - sy, a = e.vx * e.vx + e.vy * e.vy - bs * bs, b = 2 * (dx * e.vx + dy * e.vy), c = dx * dx + dy * dy, t = 0, disc = b * b - 4 * a * c; if (disc >= 0 && a < 0) { t = (-b - Math.sqrt(disc)) / (2 * a); if (t < 0) t = 0; if (t > 1.5) t = 1.5; } return norm(Math.atan2(dy + e.vy * t, dx + e.vx * t) * 180 / Math.PI); }
function parseTactic(t) {
  var o = { mode: "hunt", agg: 0.6, dist: 0, margin: 8, bounces: 3, shotTime: 1.5, target: "nearest", spare: [], hold: false, strict: false, center: 0.15, home: null };
  if (!t || typeof t !== "object" || t.reset === true) return o;
  if (t.mode === "hunt" || t.mode === "camp" || t.mode === "evade") o.mode = t.mode;
  o.agg = clampN(t.aggression, 0, 1, o.agg); o.dist = clampN(t.dist, 0, 900, 0); o.margin = clampN(t.margin, 0, 40, 8);
  o.bounces = Math.round(clampN(t.bounces, 0, 6, 3)); o.shotTime = clampN(t.shotTime, 0.2, 3, 1.5);
  if (t.target === "nearest" || t.target === "far" || t.target === "leader") o.target = t.target;
  else if (typeof t.target === "number" && isFinite(t.target)) o.target = Math.round(t.target);
  if (Array.isArray(t.spare)) for (var i = 0; i < t.spare.length && i < 8; i++) if (typeof t.spare[i] === "number") o.spare.push(t.spare[i]);
  o.hold = t.hold === true; o.strict = t.strict === true; o.center = clampN(t.center, 0, 1, 0.15);
  if (Array.isArray(t.home) && typeof t.home[0] === "number" && typeof t.home[1] === "number" && isFinite(t.home[0]) && isFinite(t.home[1])) o.home = [t.home[0], t.home[1]];
  return o;
}
function decide(state, memory) {
  var me = state && state.me;
  if (!me) return { move: 0, speed: 0, aim: 0, fire: false };
  var key = num(state.width, 1100) + "|" + num(state.height, 1100) + "|" + JSON.stringify(state.walls || []) + "|" + JSON.stringify(state.polygon || []);
  if (!G || G.key !== key) { G = buildGeo(state); G.key = key; }
  var g = G, R = state.rules || {}, i, j, k;
  var hz = num(R.hz, 60); if (hz <= 0) hz = 60; var dt = 1 / hz;
  var bs = num(R.bulletSpeed, 270), life = num(R.bulletLife, 5), maxB = num(R.maxBounces, 6), maxLive = num(R.maxLiveShells, 8);
  var tick = num(state.tick, 0);
  if (typeof memory.lt === "number" && memory.lt > tick) { for (var mk in memory) delete memory[mk]; }
  memory.lt = tick;
  var T = parseTactic(state.tactic);
  if (!memory.home) memory.home = [me.x, me.y];
  var home = T.home || memory.home;
  var mvx = 0, mvy = 0, mp = memory.mp;
  if (mp && tick > mp[2] && tick - mp[2] <= 10) { var f0 = hz / (tick - mp[2]); mvx = (me.x - mp[0]) * f0; mvy = (me.y - mp[1]) * f0; }
  memory.mp = [me.x, me.y, tick];
  var ev = memory.ev || {}, nev = {}, enemies = state.enemies || [], ens = [];
  for (i = 0; i < enemies.length; i++) {
    var e = enemies[i]; if (!e || e.id === me.id) continue;
    var o = ev[e.id], vx = 0, vy = 0;
    if (o && tick > o[4] && tick - o[4] <= 10) { var f = hz / (tick - o[4]); vx = o[2] * 0.4 + (e.x - o[0]) * f * 0.6; vy = o[3] * 0.4 + (e.y - o[1]) * f * 0.6; var sp = Math.sqrt(vx * vx + vy * vy); if (sp > 110) { vx *= 110 / sp; vy *= 110 / sp; } }
    nev[e.id] = [e.x, e.y, vx, vy, tick];
    ens.push({ id: e.id, team: e.team, x: e.x, y: e.y, vx: vx, vy: vy, aim: num(e.aim, 0), cd: num(e.cooldown, 1), spare: T.spare.indexOf(e.team) >= 0 && e.team !== me.team, P: null });
  }
  memory.ev = nev;
  var allSpare = true; for (i = 0; i < ens.length; i++) if (!ens[i].spare) allSpare = false;
  if (allSpare) for (i = 0; i < ens.length; i++) ens[i].spare = false;
  var ba = memory.ba || {}, nba = {}, bl = state.bullets || [], mine = 0;
  for (i = 0; i < bl.length; i++) { var bk = String(bl[i].id); nba[bk] = (typeof ba[bk] === "number") ? ba[bk] : tick; if (bl[i].owner === me.id) mine++; }
  memory.ba = nba;
  var maxK = Math.min(Math.round(T.shotTime * hz), Math.round(life * hz)), damp = Math.round(0.9 * hz);
  for (i = 0; i < ens.length; i++) {
    var en = ens[i], P = [], x = en.x, y = en.y, evx = en.vx, evy = en.vy;
    for (k = 1; k <= maxK; k++) { if (k <= damp && (evx || evy)) { var nx = x + evx * dt, ny = y + evy * dt; if (tankFree(g, nx, ny, 13)) { x = nx; y = ny; } else { evx = 0; evy = 0; } } P.push(x, y); }
    en.P = P;
  }
  function simShot(ang) {
    var a = ang * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), lens = [21, 15, 9], mx = 0, my = 0, ok = false;
    for (var li = 0; li < 3; li++) { mx = me.x + c * lens[li]; my = me.y + s * lens[li]; if (bulletFree(g, mx, my)) { ok = true; break; } }
    if (!ok) return null;
    var b = { x: mx, y: my, vx: c * bs, vy: s * bs, n: 0 }, hm = null, hs = -2;
    for (var kk = 1; kk <= maxK; kk++) {
      bstep(g, b, dt);
      if (b.n > maxB || b.n > T.bounces) break;
      var jj, ddx, ddy;
      if (!hm) {
        for (jj = 0; jj < ens.length; jj++) { var Q = ens[jj].P, ix = (kk - 1) * 2; ddx = b.x - Q[ix]; ddy = b.y - Q[ix + 1]; if (ddx * ddx + ddy * ddy < 225) { if (ens[jj].spare) return null; hm = { k: kk, n: b.n, id: ens[jj].id, both: false }; break; } }
      }
      if (hs === -2) {
        for (jj = 0; jj < ens.length; jj++) { ddx = b.x - ens[jj].x; ddy = b.y - ens[jj].y; if (ddx * ddx + ddy * ddy < 225) { hs = ens[jj].id; break; } }
      }
      if (hm && hs !== -2) break;
      if (!hm && b.n >= 1) { var tt = Math.min(kk * dt, 0.4), sx = me.x + mvx * tt, sy = me.y + mvy * tt, d1 = (b.x - sx) * (b.x - sx) + (b.y - sy) * (b.y - sy), d2 = (b.x - me.x) * (b.x - me.x) + (b.y - me.y) * (b.y - me.y); if (d1 < 784 || d2 < 784) return null; }
    }
    if (!hm) return null;
    hm.both = hs === hm.id;
    return hm;
  }
  var sc = state.scores || {}, tgt = null, bestT = -1e18;
  var pool = []; for (i = 0; i < ens.length; i++) if (!ens[i].spare) pool.push(ens[i]);
  if (typeof T.target === "number") { var p2 = []; for (i = 0; i < pool.length; i++) if (pool[i].team === T.target) p2.push(pool[i]); if (p2.length) pool = p2; }
  for (i = 0; i < pool.length; i++) {
    var pe = pool[i], d = Math.sqrt((pe.x - me.x) * (pe.x - me.x) + (pe.y - me.y) * (pe.y - me.y)), same = memory.tg === pe.id, sv;
    if (T.target === "far") sv = d * (same ? 1.2 : 1); else if (T.target === "leader") sv = num(sc[pe.team], 0) * 10000 - d * (same ? 0.8 : 1); else sv = -d * (same ? 0.8 : 1);
    if (sv > bestT) { bestT = sv; tgt = pe; }
  }
  memory.tg = tgt ? tgt.id : null;
  var cool = num(me.cooldown, 0), curAim = num(me.aim, 0), ammoOk = mine < maxLive && !T.hold;
  var ready = cool <= 0 && ammoOk, soon = cool <= 3 * dt && ammoOk;
  var fire = false, aim = curAim, why = "";
  if (ready && pool.length) { var r0 = simShot(curAim); if (r0 && (r0.both || !T.strict)) { fire = true; why = r0.n ? "bank shot" : "fire"; } }
  if (!fire) {
    var bestS = null, r, cst;
    if (soon && pool.length) {
      for (i = 0; i < pool.length; i++) {
        var la = leadAngle(me.x, me.y, pool[i], bs), da = norm(Math.atan2(pool[i].y - me.y, pool[i].x - me.x) * 180 / Math.PI), mid = norm(la + (((da - la + 540) % 360) - 180) / 2), cA = [la, mid, da];
        for (j = 0; j < 3; j++) { r = simShot(cA[j]); if (r) { cst = r.k + 25 * r.n - (r.both ? 30 : 0); if (!bestS || cst < bestS.c) bestS = { a: cA[j], c: cst }; } }
      }
      if (!bestS) {
        var NA = 120, hits = [];
        for (i = 0; i < NA; i++) hits.push(simShot(i * 3));
        for (i = 0; i < NA; i++) { r = hits[i]; if (!r) continue; var nb = 0; for (j = -2; j <= 2; j++) { if (!j) continue; var hh = hits[(i + j + NA) % NA]; if (hh && hh.id === r.id) nb++; } cst = r.k + 25 * r.n - 4 * nb - (r.both ? 30 : 0); if (!bestS || cst < bestS.c) bestS = { a: i * 3, c: cst }; }
      }
    }
    if (bestS) { aim = bestS.a; why = "aim"; } else if (tgt) aim = leadAngle(me.x, me.y, tgt, bs);
  }
  var H = 45, trajs = [], reach = bs * H * dt + 60;
  for (i = 0; i < bl.length; i++) {
    var b0 = bl[i], ddx0 = b0.x - me.x, ddy0 = b0.y - me.y; if (ddx0 * ddx0 + ddy0 * ddy0 > reach * reach) continue;
    var left = Math.round(life * hz) - (tick - nba[String(b0.id)]); if (left <= 0) continue;
    trajs.push({ tr: bulletTraj(g, b0, H, dt, maxB, left), own: b0.owner === me.id });
  }
  var startFree = tankFree(g, me.x, me.y, 14.5), fr = startFree ? 14.5 : 12;
  function freeAt(x, y) { if (!tankFree(g, x, y, fr)) return false; for (var q = 0; q < ens.length; q++) { var dx = x - ens[q].x, dy = y - ens[q].y; if (dx * dx + dy * dy < 841) return false; } return true; }
  var zone = state.zone, zr = -1, zx = g.W / 2, zy = g.H / 2, zrate = 0;
  if (zone && zone.active) { zx = num(zone.x, zx); zy = num(zone.y, zy); zr = num(zone.radius, 99999); var et = num(zone.endTick, tick); if (et > tick) zrate = zr / (et - tick); }
  var fd = (T.mode === "hunt" && tgt) ? bfs(g, tgt.x, tgt.y) : null;
  var losNow = tgt ? los(g, me.x, me.y, tgt.x, tgt.y) : false;
  var d0 = T.dist > 0 ? T.dist : 340 - 150 * T.agg;
  var lm = typeof memory.lm === "number" ? memory.lm : 0;
  var cands = [{ a: lm, s: 0 }];
  for (i = 0; i < 16; i++) { cands.push({ a: i * 22.5, s: 1 }); cands.push({ a: i * 22.5, s: 0.5 }); }
  var hard2 = 19.5 * 19.5, soft = 18 + T.margin, best = null, bestScore = -1e18, bestCost = 0, bestPath = null;
  for (var ci = 0; ci < cands.length; ci++) {
    var cd = cands[ci], ar = cd.a * Math.PI / 180, stp = cd.s * 100 * dt, cx = Math.cos(ar) * stp, cy = Math.sin(ar) * stp, px = me.x, py = me.y, path = [];
    for (k = 0; k < H; k++) { if (cd.s > 0) { var qx = px + cx, qy = py + cy; if (freeAt(qx, qy)) { px = qx; py = qy; } else if (freeAt(qx, py)) px = qx; else if (freeAt(px, qy)) py = qy; } path.push(px, py); }
    var cost = 0;
    for (var ti = 0; ti < trajs.length; ti++) {
      var tr = trajs[ti].tr, own = trajs[ti].own, mind = 1e18, hard = -1, len = Math.min(tr.length / 3, H);
      for (k = 0; k < len; k++) { if (own && tr[k * 3 + 2] < 1) continue; var bx = tr[k * 3] - path[k * 2], by = tr[k * 3 + 1] - path[k * 2 + 1], dd2 = bx * bx + by * by; if (dd2 < hard2) { hard = k; break; } if (dd2 < mind) mind = dd2; }
      if (hard >= 0) cost += 4000 + 60 * (H - hard); else { var md = Math.sqrt(mind); if (md < soft) cost += (soft - md) * 25; }
    }
    var ex = path[(H - 1) * 2], ey = path[(H - 1) * 2 + 1];
    if (zr >= 0) { var ks = [Math.floor(H / 2), H - 1]; for (j = 0; j < 2; j++) { var kz = ks[j], zxd = path[kz * 2] - zx, zyd = path[kz * 2 + 1] - zy, zd = Math.sqrt(zxd * zxd + zyd * zyd), allow = zr - zrate * (kz + 1) - 6; if (zd > allow) cost += 2000 + (zd - allow) * 20; } }
    var gs = 0;
    if (T.mode === "hunt" && tgt) {
      var eu = Math.sqrt((ex - tgt.x) * (ex - tgt.x) + (ey - tgt.y) * (ey - tgt.y)), l = los(g, ex, ey, tgt.x, tgt.y), pd = l ? eu : Math.max(eu, fieldAt(g, fd, ex, ey));
      gs -= Math.abs(pd - d0) * 0.6; if (l) gs += 40;
      if (losNow && cd.s > 0) { var at = Math.atan2(tgt.y - me.y, tgt.x - me.x); gs += 20 * Math.abs(Math.sin(ar - at)) * cd.s; }
    } else if (T.mode === "camp") gs -= Math.sqrt((ex - home[0]) * (ex - home[0]) + (ey - home[1]) * (ey - home[1])) * 0.6;
    else { var mn = 450; for (j = 0; j < ens.length; j++) { var de = Math.sqrt((ex - ens[j].x) * (ex - ens[j].x) + (ey - ens[j].y) * (ey - ens[j].y)); if (de < mn) mn = de; } gs += mn * 0.6; }
    gs -= T.center * Math.sqrt((ex - g.W / 2) * (ex - g.W / 2) + (ey - g.H / 2) * (ey - g.H / 2)) * 0.3;
    if (zr >= 0) { var zc = Math.sqrt((ex - zx) * (ex - zx) + (ey - zy) * (ey - zy)); if (zc > zr * 0.5) gs -= (zc - zr * 0.5); }
    for (j = 0; j < ens.length; j++) {
      var en2 = ens[j], rx = ex - en2.x, ry = ey - en2.y, dn = Math.sqrt(rx * rx + ry * ry);
      if (dn < 90) gs -= (90 - dn) * 2;
      if (en2.cd <= 0.25) { var ea = en2.aim * Math.PI / 180, evx2 = Math.cos(ea), evy2 = Math.sin(ea), tp = rx * evx2 + ry * evy2; if (tp > 0 && tp < 600 && Math.abs(rx * evy2 - ry * evx2) < 24) gs -= 30; }
    }
    if (cd.s > 0) gs += 10 * Math.cos((cd.a - lm) * Math.PI / 180); else gs -= 8;
    var score = gs - cost;
    if (score > bestScore) { bestScore = score; best = cd; bestCost = cost; bestPath = path; }
  }
  var move = best ? best.a : lm, spd = best ? best.s : 0;
  if (bestCost >= 100 && !fire) why = "dodge";
  if (!why) why = T.mode;
  memory.lm = move;
  var fp = [];
  if (bestPath) { var pk = [9, 19, 29, H - 1]; for (i = 0; i < pk.length; i++) fp.push([Math.round((pk[i] + 1) * dt * 1000) / 1000, Math.round(bestPath[pk[i] * 2] * 10) / 10, Math.round(bestPath[pk[i] * 2 + 1] * 10) / 10]); }
  return { move: norm(move), speed: spd, aim: norm(aim), fire: fire, why: why.slice(0, 24), forecast: { path: fp } };
}