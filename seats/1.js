// 八角笼 CUP-08-v8 参赛程序 (选手 B · 修订稿)
//
// =====================================================================
// 第二轮暂停指挥 state.tactic 参数说明（供本队指挥员查阅）
// 所有字段均可选，缺省采用默认值；传入 {"reset": true} 可一键复位默认。
// 注意：第二轮非空 params 会整体替换旧参数，如需保留字段请在 order.json 中一并带上。
//
// - posture: "balanced" | "aggressive" | "defensive" | "hunter" | "opportunist"
//     总体战术姿态（默认 "balanced"）。
//     * balanced: 攻守均衡，中距交火、绕障找线与封走位夹击。
//     * aggressive: 主动前压抢击杀，拉近理想距离、降低开火门槛。
//     * defensive: 保命优先，拉远距离、远离混战与炮口线、只打高把握弹。
//     * hunter: 追猎高分榜首或 focusTeam，积极沿路网绕障寻线。
//     * opportunist: 避开多车混战，优先收割被压制、靠墙或孤立目标。
// - risk: 0.0 ~ 1.0 (默认 0.5)
//     风险偏好。越高越敢贴近交火与积极压制；越低越重避弹裕度与远离人群。
// - focusTeam: -1 | 0..7 (默认 -1 不指定)
//     优先集火/追猎的敌方队伍号（0=A .. 7=H）。
// - avoidTeam: -1 | 0..7 (默认 -1 不指定)
//     尽量避战的敌方队伍号（拉远距离、降低开火倾向，近身自卫除外）。
// - sector: "auto" | "center" | "north" | "south" | "east" | "west" | "ne" | "nw" | "se" | "sw" | "edge"
//     控图方位偏好（默认 "auto"）。服从避弹与缩圈安全。
// - anchor: [x, y] 或 null (默认 null)
//     指定偏好活动坐标锚点（如 [350, 550]），优先级高于 sector，仍服从避弹与缩圈。
// - anchorWeight: 0.0 ~ 1.0 (默认 0.45)
//     向 anchor / sector 靠拢的权重。
// - engageRange: 120 ~ 600 (默认 250)
//     理想交战距离（地图单位）。
// - bankShot: 0.0 ~ 1.0 (默认 0.72)
//     反弹射击积极度（0=偏直射，1=积极打 1~3 跳反弹与交叉夹角弹）。
// - burstTrap: 0.0 ~ 1.0 (默认 0.78)
//     封走位连射与夹击积极度（利用已有在飞弹预判敌方躲避点并封锁逃路）。
// - fireRate: 0.0 ~ 1.0 (默认 0.76)
//     开火倾泻度（越高留弹门槛越低、压制更强；越低越省弹只打高把握机会）。
// - strafeBias: -1 | 0 | 1 (默认 0)
//     侧移绕行方向：-1 偏逆时针，1 偏顺时针，0 自动选开阔侧并按威胁变向。
// - leadMode: "auto" | "direct" | "lead" | "bracket" (默认 "auto")
//     提前量模式：direct=低提前，lead=标准预判，bracket=交替提前破躲避，auto=按敌机动自适应。
// - avoidCenter: true | false (默认 false)
//     非缩圈期是否主动避开中场混战区（开局或八车混战时适用）。
// - holdLead: true | false (默认 true)
//     常规赛尾段分数严格领先时是否自动转稳健保胜。
// - reset: true | false (默认 false)
//     设为 true 时忽略其余字段，全部回退默认。
// =====================================================================

var _TWO_PI = Math.PI * 2;
var _DEG2RAD = Math.PI / 180;
var _RAD2DEG = 180 / Math.PI;
var _TANK_R = 14;
var _BULLET_R = 4;
var _HIT_R = 18;
var _MUZZLE_LEN = 21;
var _TANK_SPEED = 100;
var _ROLL_DT = [0.04, 0.05, 0.06, 0.07, 0.09, 0.11, 0.13, 0.16, 0.19, 0.22, 0.25];
var _GRID_N = 22;
var _GEO_CACHE = { sig: "", geo: null };

function _hypot(x, y) {
  return Math.sqrt(x * x + y * y);
}

function _clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

function _isNum(v) {
  return typeof v === "number" && isFinite(v);
}

function _wrapRad(a) {
  a = a % _TWO_PI;
  if (a > Math.PI) a -= _TWO_PI;
  else if (a <= -Math.PI) a += _TWO_PI;
  return a;
}

function _angDiff(a, b) {
  return _wrapRad(a - b);
}

function _inAngle(deg) {
  return _isNum(deg) ? _wrapRad(deg * _DEG2RAD) : 0;
}

function _outAngle(rad) {
  if (!_isNum(rad)) return 0;
  var d = (rad * _RAD2DEG) % 360;
  if (d < 0) d += 360;
  return d;
}

function _r1(v) {
  return Math.round(v * 10) / 10;
}

function _r2(v) {
  return Math.round(v * 100) / 100;
}

function _ptX(p) {
  return p && _isNum(p.x) ? p.x : (p && _isNum(p[0]) ? p[0] : 0);
}

function _ptY(p) {
  return p && _isNum(p.y) ? p.y : (p && _isNum(p[1]) ? p[1] : 0);
}

function _parseTactic(raw) {
  var t = {
    posture: "balanced",
    risk: 0.5,
    focusTeam: -1,
    avoidTeam: -1,
    sector: "auto",
    anchor: null,
    anchorWeight: 0.45,
    engageRange: 250,
    bankShot: 0.72,
    burstTrap: 0.78,
    fireRate: 0.76,
    strafeBias: 0,
    leadMode: "auto",
    avoidCenter: false,
    holdLead: true
  };
  if (!raw || typeof raw !== "object" || raw.reset === true) return t;
  var postures = { balanced: 1, aggressive: 1, defensive: 1, hunter: 1, opportunist: 1 };
  if (typeof raw.posture === "string" && postures[raw.posture]) t.posture = raw.posture;
  if (_isNum(raw.risk)) t.risk = _clamp(raw.risk, 0, 1);
  if (_isNum(raw.focusTeam)) t.focusTeam = Math.round(raw.focusTeam);
  if (_isNum(raw.avoidTeam)) t.avoidTeam = Math.round(raw.avoidTeam);
  var sectors = { auto: 1, center: 1, north: 1, south: 1, east: 1, west: 1, ne: 1, nw: 1, se: 1, sw: 1, edge: 1 };
  if (typeof raw.sector === "string" && sectors[raw.sector]) t.sector = raw.sector;
  if (Array.isArray(raw.anchor) && raw.anchor.length >= 2 && _isNum(raw.anchor[0]) && _isNum(raw.anchor[1])) {
    t.anchor = [raw.anchor[0], raw.anchor[1]];
  }
  if (_isNum(raw.anchorWeight)) t.anchorWeight = _clamp(raw.anchorWeight, 0, 1);
  if (_isNum(raw.engageRange)) t.engageRange = _clamp(raw.engageRange, 120, 600);
  if (_isNum(raw.bankShot)) t.bankShot = _clamp(raw.bankShot, 0, 1);
  if (_isNum(raw.burstTrap)) t.burstTrap = _clamp(raw.burstTrap, 0, 1);
  if (_isNum(raw.fireRate)) t.fireRate = _clamp(raw.fireRate, 0, 1);
  if (_isNum(raw.strafeBias)) t.strafeBias = raw.strafeBias > 0.2 ? 1 : (raw.strafeBias < -0.2 ? -1 : 0);
  var leads = { auto: 1, direct: 1, lead: 1, bracket: 1 };
  if (typeof raw.leadMode === "string" && leads[raw.leadMode]) t.leadMode = raw.leadMode;
  if (typeof raw.avoidCenter === "boolean") t.avoidCenter = raw.avoidCenter;
  if (typeof raw.holdLead === "boolean") t.holdLead = raw.holdLead;
  return t;
}

function _pointInPoly(poly, x, y) {
  var inside = false;
  var n = poly.length;
  for (var i = 0, j = n - 1; i < n; j = i++) {
    var xi = poly[i].x, yi = poly[i].y;
    var xj = poly[j].x, yj = poly[j].y;
    var intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function _wallClearance(geo, x, y) {
  var best = 1e9;
  var i;
  var edges = geo.edges;
  for (i = 0; i < edges.length; i++) {
    var e = edges[i];
    var proj = _clamp((x - e.ax) * e.ux + (y - e.ay) * e.uy, 0, e.len);
    var qx = e.ax + e.ux * proj;
    var qy = e.ay + e.uy * proj;
    var dSeg = _hypot(x - qx, y - qy) - _TANK_R;
    if (dSeg < best) best = dSeg;
  }
  if (!_pointInPoly(geo.poly, x, y)) {
    best = -Math.abs(best) - _TANK_R;
  }
  var obbs = geo.obbs;
  for (i = 0; i < obbs.length; i++) {
    var o = obbs[i];
    var rx = x - o.cx, ry = y - o.cy;
    var lx = rx * o.cos + ry * o.sin;
    var ly = -rx * o.sin + ry * o.cos;
    var dx = Math.max(Math.abs(lx) - o.hw, 0);
    var dy = Math.max(Math.abs(ly) - o.hh, 0);
    var d = _hypot(dx, dy) - _TANK_R;
    if (dx === 0 && dy === 0) {
      d = -Math.min(o.hw - Math.abs(lx), o.hh - Math.abs(ly)) - _TANK_R;
    }
    if (d < best) best = d;
  }
  return best;
}

function _buildNavGrid(geo) {
  var n = _GRID_N;
  var spanX = Math.max(10, geo.maxX - geo.minX);
  var spanY = Math.max(10, geo.maxY - geo.minY);
  var cellW = spanX / n;
  var cellH = spanY / n;
  var total = n * n;
  var walk = new Array(total);
  var cxArr = new Array(total);
  var cyArr = new Array(total);
  var deg = new Array(total);
  var adj = new Array(total);
  var gx, gy, idx;

  for (gy = 0; gy < n; gy++) {
    for (gx = 0; gx < n; gx++) {
      idx = gy * n + gx;
      var x = geo.minX + (gx + 0.5) * cellW;
      var y = geo.minY + (gy + 0.5) * cellH;
      cxArr[idx] = x;
      cyArr[idx] = y;
      walk[idx] = (_pointInPoly(geo.poly, x, y) && _wallClearance(geo, x, y) >= 2) ? 1 : 0;
      deg[idx] = 0;
      adj[idx] = [];
    }
  }

  var dirs = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1]
  ];
  for (gy = 0; gy < n; gy++) {
    for (gx = 0; gx < n; gx++) {
      idx = gy * n + gx;
      if (!walk[idx]) continue;
      var x1 = cxArr[idx], y1 = cyArr[idx];
      for (var d = 0; d < 8; d++) {
        var nx = gx + dirs[d][0], ny = gy + dirs[d][1];
        if (nx < 0 || nx >= n || ny < 0 || ny >= n) continue;
        var nIdx = ny * n + nx;
        if (!walk[nIdx]) continue;
        var x2 = cxArr[nIdx], y2 = cyArr[nIdx];
        if (d < 4) {
          if (_wallClearance(geo, (x1 + x2) * 0.5, (y1 + y2) * 0.5) >= 1) {
            adj[idx].push(nIdx);
          }
        } else {
          if (_wallClearance(geo, x1 + (x2 - x1) * 0.34, y1 + (y2 - y1) * 0.34) >= 1 &&
              _wallClearance(geo, x1 + (x2 - x1) * 0.66, y1 + (y2 - y1) * 0.66) >= 1) {
            adj[idx].push(nIdx);
          }
        }
      }
      deg[idx] = adj[idx].length;
    }
  }

  return { n: n, cellW: cellW, cellH: cellH, walk: walk, cx: cxArr, cy: cyArr, adj: adj, deg: deg };
}

function _buildMapGeo(state) {
  var W = state && _isNum(state.width) ? state.width : 1100;
  var H = state && _isNum(state.height) ? state.height : 1100;
  var rawPoly = state && Array.isArray(state.polygon) && state.polygon.length >= 3 ? state.polygon : [
    { x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }
  ];
  var walls = state && Array.isArray(state.walls) ? state.walls : [];

  var sig = W + "," + H + "|" + rawPoly.length + ":";
  var i;
  for (i = 0; i < rawPoly.length; i++) {
    sig += _r1(_ptX(rawPoly[i])) + "," + _r1(_ptY(rawPoly[i])) + ";";
  }
  sig += "|" + walls.length + ":";
  for (i = 0; i < walls.length; i++) {
    var ww0 = walls[i];
    if (ww0) {
      sig += _r1(ww0.x || 0) + "," + _r1(ww0.y || 0) + "," + _r1(ww0.w || 0) + "," + _r1(ww0.h || 0) + "," + _r1(ww0.angle || 0) + ";";
    }
  }
  if (_GEO_CACHE.sig === sig && _GEO_CACHE.geo) {
    return _GEO_CACHE.geo;
  }

  var poly = [];
  for (i = 0; i < rawPoly.length; i++) {
    poly.push({ x: _ptX(rawPoly[i]), y: _ptY(rawPoly[i]) });
  }

  var p0, p1;
  var area2 = 0, cx = 0, cy = 0;
  var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (i = 0; i < poly.length; i++) {
    p0 = poly[i];
    p1 = poly[(i + 1) % poly.length];
    area2 += p0.x * p1.y - p1.x * p0.y;
    cx += p0.x;
    cy += p0.y;
    if (p0.x < minX) minX = p0.x;
    if (p0.x > maxX) maxX = p0.x;
    if (p0.y < minY) minY = p0.y;
    if (p0.y > maxY) maxY = p0.y;
  }
  cx /= poly.length;
  cy /= poly.length;
  var cwSign = area2 >= 0 ? 1 : -1;

  var edges = [];
  var mirrors = [];
  for (i = 0; i < poly.length; i++) {
    p0 = poly[i];
    p1 = poly[(i + 1) % poly.length];
    var dx = p1.x - p0.x;
    var dy = p1.y - p0.y;
    var len = _hypot(dx, dy);
    if (len < 1e-4) continue;
    var ux = dx / len, uy = dy / len;
    var nx = cwSign > 0 ? -uy : uy;
    var ny = cwSign > 0 ? ux : -ux;
    edges.push({
      ax: p0.x, ay: p0.y, bx: p1.x, by: p1.y,
      dx: dx, dy: dy, len: len, ux: ux, uy: uy, nx: nx, ny: ny
    });
    mirrors.push({
      px: p0.x + nx * _BULLET_R,
      py: p0.y + ny * _BULLET_R,
      mx: (p0.x + p1.x) * 0.5,
      my: (p0.y + p1.y) * 0.5,
      nx: nx, ny: ny,
      ux: ux, uy: uy, len: len,
      outer: true
    });
  }

  var obbs = [];
  for (i = 0; i < walls.length; i++) {
    var w = walls[i];
    if (!w) continue;
    var ww = _isNum(w.w) ? w.w : 0;
    var wh = _isNum(w.h) ? w.h : 0;
    var wx = _isNum(w.x) ? w.x : 0;
    var wy = _isNum(w.y) ? w.y : 0;
    if (ww <= 0 || wh <= 0) continue;
    var hw = ww * 0.5, hh = wh * 0.5;
    var wcx = wx + hw, wcy = wy + hh;
    var rad = (_isNum(w.angle) ? w.angle : 0) * _DEG2RAD;
    var cos = Math.cos(rad), sin = Math.sin(rad);
    var ex = Math.abs(cos) * hw + Math.abs(sin) * hh;
    var ey = Math.abs(sin) * hw + Math.abs(cos) * hh;
    obbs.push({
      cx: wcx, cy: wcy, hw: hw, hh: hh,
      cos: cos, sin: sin,
      minX: wcx - ex, maxX: wcx + ex, minY: wcy - ey, maxY: wcy + ey
    });

    var hxX = hw * cos, hxY = hw * sin;
    var hyX = -hh * sin, hyY = hh * cos;
    var nx1 = cos, ny1 = sin;
    var nx2 = -sin, ny2 = cos;

    mirrors.push({
      px: wcx + hxX - hyX + nx1 * _BULLET_R,
      py: wcy + hxY - hyY + ny1 * _BULLET_R,
      mx: wcx + hxX, my: wcy + hxY,
      nx: nx1, ny: ny1, ux: nx2, uy: ny2, len: wh, outer: false
    });
    mirrors.push({
      px: wcx - hxX - hyX - nx1 * _BULLET_R,
      py: wcy - hxY - hyY - ny1 * _BULLET_R,
      mx: wcx - hxX, my: wcy - hxY,
      nx: -nx1, ny: -ny1, ux: nx2, uy: ny2, len: wh, outer: false
    });
    mirrors.push({
      px: wcx + hyX - hxX + nx2 * _BULLET_R,
      py: wcy + hyY - hxY + ny2 * _BULLET_R,
      mx: wcx + hyX, my: wcy + hyY,
      nx: nx2, ny: ny2, ux: nx1, uy: ny1, len: ww, outer: false
    });
    mirrors.push({
      px: wcx - hyX - hxX - nx2 * _BULLET_R,
      py: wcy - hyY - hxY - ny2 * _BULLET_R,
      mx: wcx - hyX, my: wcy - hyY,
      nx: -nx2, ny: -ny2, ux: nx1, uy: ny1, len: ww, outer: false
    });
  }

  var geo = {
    W: W, H: H, cx: cx, cy: cy,
    minX: minX, maxX: maxX, minY: minY, maxY: maxY,
    poly: poly, edges: edges, obbs: obbs, mirrors: mirrors,
    grid: null
  };
  geo.grid = _buildNavGrid(geo);
  _GEO_CACHE.sig = sig;
  _GEO_CACHE.geo = geo;
  return geo;
}

function _castRay(geo, ox, oy, dx, dy, maxDist, r) {
  var best = maxDist;
  var hit = false;
  var hnx = 0, hny = 0;
  var i, e, denom, s0, t, px, py, proj;

  var edges = geo.edges;
  for (i = 0; i < edges.length; i++) {
    e = edges[i];
    denom = dx * e.nx + dy * e.ny;
    if (denom < -1e-7) {
      s0 = (ox - e.ax) * e.nx + (oy - e.ay) * e.ny;
      t = (r - s0) / denom;
      if (t >= -1e-3 && t < best) {
        var tt = t < 1e-4 ? 1e-4 : t;
        px = ox + dx * tt;
        py = oy + dy * tt;
        proj = (px - e.ax) * e.ux + (py - e.ay) * e.uy;
        if (proj >= -r - 0.5 && proj <= e.len + r + 0.5) {
          best = tt;
          hit = true;
          hnx = e.nx;
          hny = e.ny;
        }
      }
    }
  }

  var obbs = geo.obbs;
  var r2 = r * r;
  for (i = 0; i < obbs.length; i++) {
    var o = obbs[i];
    var x1 = ox + dx * best;
    var y1 = oy + dy * best;
    var rMinX = ox < x1 ? ox : x1;
    var rMaxX = ox > x1 ? ox : x1;
    var rMinY = oy < y1 ? oy : y1;
    var rMaxY = oy > y1 ? oy : y1;
    if (rMaxX < o.minX - r || rMinX > o.maxX + r || rMaxY < o.minY - r || rMinY > o.maxY + r) continue;

    var rx = ox - o.cx, ry = oy - o.cy;
    var lox = rx * o.cos + ry * o.sin;
    var loy = -rx * o.sin + ry * o.cos;
    var ldx = dx * o.cos + dy * o.sin;
    var ldy = -dx * o.sin + dy * o.cos;

    var hw = o.hw, hh = o.hh;
    var ehw = hw + r, ehh = hh + r;

    var tmin = -1e9, tmax = best;
    if (Math.abs(ldx) < 1e-8) {
      if (lox < -ehw || lox > ehw) continue;
    } else {
      var invX = 1 / ldx;
      var tx1 = (-ehw - lox) * invX;
      var tx2 = (ehw - lox) * invX;
      if (tx1 > tx2) { var tmp = tx1; tx1 = tx2; tx2 = tmp; }
      if (tx1 > tmin) tmin = tx1;
      if (tx2 < tmax) tmax = tx2;
      if (tmin > tmax || tmax < 0) continue;
    }
    if (Math.abs(ldy) < 1e-8) {
      if (loy < -ehh || loy > ehh) continue;
    } else {
      var invY = 1 / ldy;
      var ty1 = (-ehh - loy) * invY;
      var ty2 = (ehh - loy) * invY;
      if (ty1 > ty2) { var tmp2 = ty1; ty1 = ty2; ty2 = tmp2; }
      if (ty1 > tmin) tmin = ty1;
      if (ty2 < tmax) tmax = ty2;
      if (tmin > tmax || tmax < 0) continue;
    }

    var localBest = best;
    var lnx = 0, lny = 0;
    var localHit = false;
    var hx, hy;

    if (ldx > 1e-7) {
      t = (-ehw - lox) / ldx;
      if (t >= -1e-3 && t < localBest) {
        hy = loy + ldy * t;
        if (hy >= -hh && hy <= hh) {
          localBest = t < 1e-4 ? 1e-4 : t;
          lnx = -1; lny = 0; localHit = true;
        }
      }
    } else if (ldx < -1e-7) {
      t = (ehw - lox) / ldx;
      if (t >= -1e-3 && t < localBest) {
        hy = loy + ldy * t;
        if (hy >= -hh && hy <= hh) {
          localBest = t < 1e-4 ? 1e-4 : t;
          lnx = 1; lny = 0; localHit = true;
        }
      }
    }

    if (ldy > 1e-7) {
      t = (-ehh - loy) / ldy;
      if (t >= -1e-3 && t < localBest) {
        hx = lox + ldx * t;
        if (hx >= -hw && hx <= hw) {
          localBest = t < 1e-4 ? 1e-4 : t;
          lnx = 0; lny = -1; localHit = true;
        }
      }
    } else if (ldy < -1e-7) {
      t = (ehh - loy) / ldy;
      if (t >= -1e-3 && t < localBest) {
        hx = lox + ldx * t;
        if (hx >= -hw && hx <= hw) {
          localBest = t < 1e-4 ? 1e-4 : t;
          lnx = 0; lny = 1; localHit = true;
        }
      }
    }

    if (r > 0) {
      for (var c = 0; c < 4; c++) {
        var kx = (c & 1) ? hw : -hw;
        var ky = (c & 2) ? hh : -hh;
        var mx = lox - kx, my = loy - ky;
        var b = mx * ldx + my * ldy;
        if (b >= 0) continue;
        var cc = mx * mx + my * my - r2;
        var disc = b * b - cc;
        if (disc < 0) continue;
        t = -b - Math.sqrt(disc);
        if (t >= -1e-3 && t < localBest) {
          var tc = t < 1e-4 ? 1e-4 : t;
          hx = lox + ldx * tc - kx;
          hy = loy + ldy * tc - ky;
          var nl = _hypot(hx, hy);
          if (nl > 1e-6) {
            localBest = tc;
            lnx = hx / nl;
            lny = hy / nl;
            localHit = true;
          }
        }
      }
    }

    if (localHit) {
      best = localBest;
      hit = true;
      hnx = lnx * o.cos - lny * o.sin;
      hny = lnx * o.sin + lny * o.cos;
    }
  }

  return { hit: hit, dist: best, nx: hnx, ny: hny };
}

function _hasLOS(geo, x1, y1, x2, y2, r) {
  var dx = x2 - x1, dy = y2 - y1;
  var dist = _hypot(dx, dy);
  if (dist < 1e-3) return true;
  var res = _castRay(geo, x1, y1, dx / dist, dy / dist, dist - 1, r);
  return !res.hit;
}

function _resolveTankPos(geo, x, y, enemies, skipId) {
  var iter, i;
  var edges = geo.edges;
  var obbs = geo.obbs;
  var minTankDist = _TANK_R * 2;
  var minTankDist2 = minTankDist * minTankDist;

  for (iter = 0; iter < 2; iter++) {
    for (i = 0; i < edges.length; i++) {
      var e = edges[i];
      var proj = (x - e.ax) * e.ux + (y - e.ay) * e.uy;
      if (proj >= -_TANK_R && proj <= e.len + _TANK_R) {
        var s = (x - e.ax) * e.nx + (y - e.ay) * e.ny;
        if (s < _TANK_R && s > -_TANK_R * 2.5) {
          var push = _TANK_R - s;
          x += e.nx * push;
          y += e.ny * push;
        }
      }
    }

    for (i = 0; i < obbs.length; i++) {
      var o = obbs[i];
      if (x < o.minX - _TANK_R || x > o.maxX + _TANK_R || y < o.minY - _TANK_R || y > o.maxY + _TANK_R) continue;
      var rx = x - o.cx, ry = y - o.cy;
      var lx = rx * o.cos + ry * o.sin;
      var ly = -rx * o.sin + ry * o.cos;
      var qx = _clamp(lx, -o.hw, o.hw);
      var qy = _clamp(ly, -o.hh, o.hh);
      var dx = lx - qx, dy = ly - qy;
      var d2 = dx * dx + dy * dy;
      if (d2 > 1e-8 && d2 < _TANK_R * _TANK_R) {
        var d = Math.sqrt(d2);
        var p = (_TANK_R - d) / d;
        var plx = dx * p, ply = dy * p;
        x += plx * o.cos - ply * o.sin;
        y += plx * o.sin + ply * o.cos;
      } else if (d2 <= 1e-8) {
        var penX = o.hw - Math.abs(lx);
        var penY = o.hh - Math.abs(ly);
        var px2 = 0, py2 = 0;
        if (penX < penY) px2 = (lx >= 0 ? 1 : -1) * (penX + _TANK_R);
        else py2 = (ly >= 0 ? 1 : -1) * (penY + _TANK_R);
        x += px2 * o.cos - py2 * o.sin;
        y += px2 * o.sin + py2 * o.cos;
      }
    }

    if (enemies) {
      for (i = 0; i < enemies.length; i++) {
        var en = enemies[i];
        if (!en || en.id === skipId) continue;
        var ex = x - en.x, ey = y - en.y;
        var ed2 = ex * ex + ey * ey;
        if (ed2 < minTankDist2 && ed2 > 1e-6) {
          var ed = Math.sqrt(ed2);
          var ep = (minTankDist - ed) / ed;
          x += ex * ep;
          y += ey * ep;
        }
      }
    }
  }
  return { x: x, y: y };
}

function _cellIdx(geo, x, y) {
  var g = geo.grid;
  var gx = _clamp(Math.floor((x - geo.minX) / g.cellW), 0, g.n - 1);
  var gy = _clamp(Math.floor((y - geo.minY) / g.cellH), 0, g.n - 1);
  return gy * g.n + gx;
}

function _nearestWalkableCell(geo, x, y) {
  var g = geo.grid;
  var idx = _cellIdx(geo, x, y);
  if (g.walk[idx]) return idx;
  var best = -1, bestD2 = 1e18;
  var total = g.n * g.n;
  for (var i = 0; i < total; i++) {
    if (!g.walk[i]) continue;
    var dx = g.cx[i] - x, dy = g.cy[i] - y;
    var d2 = dx * dx + dy * dy;
    if (d2 < bestD2) { bestD2 = d2; best = i; }
  }
  return best;
}

function _runBFS(geo, seeds) {
  var g = geo.grid;
  var total = g.n * g.n;
  var dist = new Array(total);
  var i;
  for (i = 0; i < total; i++) dist[i] = 9999;
  var queue = [];
  var head = 0;
  for (i = 0; i < seeds.length; i++) {
    var s = seeds[i];
    if (s >= 0 && s < total && g.walk[s] && dist[s] === 9999) {
      dist[s] = 0;
      queue.push(s);
    }
  }
  while (head < queue.length) {
    var u = queue[head++];
    var du = dist[u] + 1;
    var nb = g.adj[u];
    for (i = 0; i < nb.length; i++) {
      var v = nb[i];
      if (dist[v] > du) {
        dist[v] = du;
        queue.push(v);
      }
    }
  }
  return dist;
}

function _buildGoalField(geo, goalMode, targetPt, zoneInfo, idealRange) {
  var g = geo.grid;
  var total = g.n * g.n;
  var seeds = [];
  var i;

  if (goalMode === "zone" && zoneInfo.active) {
    var safeGoalR = Math.max(35, zoneInfo.r - zoneInfo.shrinkRate * 2.0 - 24);
    for (i = 0; i < total; i++) {
      if (!g.walk[i]) continue;
      if (_hypot(g.cx[i] - zoneInfo.x, g.cy[i] - zoneInfo.y) <= safeGoalR) {
        seeds.push(i);
      }
    }
    if (seeds.length === 0) {
      var zc = _nearestWalkableCell(geo, zoneInfo.x, zoneInfo.y);
      if (zc >= 0) seeds.push(zc);
    }
    return _runBFS(geo, seeds);
  }

  if (goalMode === "vantage" && targetPt) {
    var rMin = Math.max(95, idealRange - 90);
    var rMax = idealRange + 130;
    for (i = 0; i < total; i++) {
      if (!g.walk[i]) continue;
      var d = _hypot(g.cx[i] - targetPt.x, g.cy[i] - targetPt.y);
      if (d >= rMin && d <= rMax && _hasLOS(geo, g.cx[i], g.cy[i], targetPt.x, targetPt.y, _BULLET_R)) {
        seeds.push(i);
      }
    }
    if (seeds.length === 0) {
      var tc = _nearestWalkableCell(geo, targetPt.x, targetPt.y);
      if (tc >= 0) seeds.push(tc);
    }
    return _runBFS(geo, seeds);
  }

  if (targetPt) {
    var ptCell = _nearestWalkableCell(geo, targetPt.x, targetPt.y);
    if (ptCell >= 0) seeds.push(ptCell);
    return _runBFS(geo, seeds);
  }

  return null;
}

function _sampleField(geo, field, x, y) {
  if (!field) return 0;
  var g = geo.grid;
  var idx = _cellIdx(geo, x, y);
  var d0 = field[idx];
  if (d0 >= 9000) {
    var nb = g.adj[idx];
    for (var i = 0; i < nb.length; i++) {
      if (field[nb[i]] < d0) d0 = field[nb[i]] + 1;
    }
    if (d0 >= 9000) return 30;
  }
  // Smooth sub-cell progress toward best neighbor
  var bestNb = -1, bestVal = d0;
  var nbs = g.adj[idx];
  for (var j = 0; j < nbs.length; j++) {
    if (field[nbs[j]] < bestVal) {
      bestVal = field[nbs[j]];
      bestNb = nbs[j];
    }
  }
  if (bestNb >= 0) {
    var dx = g.cx[bestNb] - g.cx[idx];
    var dy = g.cy[bestNb] - g.cy[idx];
    var len2 = dx * dx + dy * dy;
    if (len2 > 1) {
      var prog = ((x - g.cx[idx]) * dx + (y - g.cy[idx]) * dy) / len2;
      return d0 - _clamp(prog, -0.5, 0.8);
    }
  }
  return d0;
}

function _fieldBestDir(geo, field, x, y) {
  if (!field) return null;
  var g = geo.grid;
  var idx = _nearestWalkableCell(geo, x, y);
  if (idx < 0) return null;
  var bestNb = -1, bestVal = field[idx];
  var nbs = g.adj[idx];
  for (var i = 0; i < nbs.length; i++) {
    if (field[nbs[i]] < bestVal) {
      bestVal = field[nbs[i]];
      bestNb = nbs[i];
    }
  }
  if (bestNb >= 0) {
    return Math.atan2(g.cy[bestNb] - y, g.cx[bestNb] - x);
  }
  return null;
}

function _predictBullets(geo, state, mem, rules, horizon) {
  var bullets = (state && Array.isArray(state.bullets)) ? state.bullets : [];
  var meId = state && state.me ? state.me.id : -1;
  var now = state && _isNum(state.t) ? state.t : 0;
  var bLife = rules.bulletLife;
  var maxBounces = rules.maxBounces;
  var segments = [];
  var liveIds = {};
  var i;

  if (!mem.bBirth || typeof mem.bBirth !== "object") mem.bBirth = {};

  for (i = 0; i < bullets.length; i++) {
    var b = bullets[i];
    if (!b) continue;
    liveIds[b.id] = 1;
    if (!_isNum(mem.bBirth[b.id])) mem.bBirth[b.id] = now;
    var age = now - mem.bBirth[b.id];
    if (age < 0) age = 0;
    var lifeLeft = _clamp(bLife - age, 0.10, bLife);
    var simMax = lifeLeft < horizon ? lifeLeft : horizon;
    var spd = _hypot(b.vx, b.vy);
    if (spd < 1) continue;

    var dx = b.vx / spd, dy = b.vy / spd;
    var cx = b.x, cy = b.y;
    var curB = _isNum(b.bounces) ? b.bounces : 0;
    var tCur = 0;
    var guard = 0;

    while (tCur < simMax - 1e-4 && guard < 10) {
      guard++;
      var remDist = (simMax - tCur) * spd;
      var hit = _castRay(geo, cx, cy, dx, dy, remDist, _BULLET_R);
      var segDur = hit.dist / spd;
      var tEnd = tCur + segDur;
      var lethal = !(b.owner === meId && curB === 0);

      segments.push({
        x0: cx, y0: cy,
        vx: dx * spd, vy: dy * spd,
        ux: dx, uy: dy, spd: spd,
        t0: tCur, t1: tEnd,
        lethal: lethal,
        owner: b.owner,
        team: b.team,
        bounces: curB,
        id: b.id
      });

      if (!hit.hit || curB >= maxBounces) break;
      var hx = cx + dx * hit.dist;
      var hy = cy + dy * hit.dist;
      var dot = dx * hit.nx + dy * hit.ny;
      dx -= 2 * dot * hit.nx;
      dy -= 2 * dot * hit.ny;
      var nl = _hypot(dx, dy);
      if (nl < 1e-6) break;
      dx /= nl; dy /= nl;
      cx = hx + hit.nx * 0.08;
      cy = hy + hit.ny * 0.08;
      curB++;
      tCur = tEnd;
    }
  }

  var pruned = {};
  for (var k in mem.bBirth) {
    if (liveIds[k]) pruned[k] = mem.bBirth[k];
  }
  mem.bBirth = pruned;

  return segments;
}

function _updateEnemyHistory(state, mem) {
  var enemies = (state && Array.isArray(state.enemies)) ? state.enemies : [];
  var now = state && _isNum(state.t) ? state.t : 0;
  if (!mem.eHist || typeof mem.eHist !== "object") mem.eHist = {};
  var nextHist = {};
  var infoMap = {};

  for (var i = 0; i < enemies.length; i++) {
    var e = enemies[i];
    if (!e) continue;
    var prev = mem.eHist[e.id];
    var vx = 0, vy = 0, svx = 0, svy = 0, turnRate = 0, stillT = 0;
    if (prev && _isNum(prev.t)) {
      var dt = now - prev.t;
      if (dt > 1e-4 && dt < 0.35) {
        vx = (e.x - prev.x) / dt;
        vy = (e.y - prev.y) / dt;
        var spd = _hypot(vx, vy);
        if (spd > _TANK_SPEED * 1.15) {
          vx = vx * _TANK_SPEED / spd;
          vy = vy * _TANK_SPEED / spd;
          spd = _TANK_SPEED * 1.15;
        }
        svx = prev.svx * 0.48 + vx * 0.52;
        svy = prev.svy * 0.48 + vy * 0.52;
        var dv = _hypot(vx - prev.vx, vy - prev.vy);
        turnRate = prev.tr * 0.65 + dv * 0.35;
        stillT = spd < 18 ? (prev.st || 0) + dt : 0;
      }
    }
    var rec = { x: e.x, y: e.y, vx: vx, vy: vy, svx: svx, svy: svy, tr: turnRate, st: stillT, t: now };
    nextHist[e.id] = rec;
    infoMap[e.id] = rec;
  }
  mem.eHist = nextHist;
  return infoMap;
}

function _closestApproach(ax0, ay0, avx, avy, bx0, by0, bvx, bvy, dur) {
  var rx = ax0 - bx0;
  var ry = ay0 - by0;
  var rvx = avx - bvx;
  var rvy = avy - bvy;
  var v2 = rvx * rvx + rvy * rvy;
  var t = 0;
  if (v2 > 1e-6) {
    t = -(rx * rvx + ry * rvy) / v2;
    if (t < 0) t = 0;
    else if (t > dur) t = dur;
  }
  var dx = rx + rvx * t;
  var dy = ry + rvy * t;
  return { dist: _hypot(dx, dy), t: t };
}

function _predictEnemyClamped(geo, e, hist, dt, leadScale) {
  if (!hist || dt <= 0 || leadScale <= 0) return { x: e.x, y: e.y };
  var tr = _isNum(hist.tr) ? hist.tr : 0;
  var damp = dt / (1 + (0.22 + tr * 0.0028) * dt);
  var vx = hist.svx * leadScale;
  var vy = hist.svy * leadScale;
  if (damp <= 0.36) {
    return _resolveTankPos(geo, e.x + vx * damp, e.y + vy * damp, null, e.id);
  }
  var h1 = damp * 0.5;
  var p1 = _resolveTankPos(geo, e.x + vx * h1, e.y + vy * h1, null, e.id);
  return _resolveTankPos(geo, p1.x + vx * h1, p1.y + vy * h1, null, e.id);
}

function _analyzeEnemyThreats(geo, enemies, enemyHist, segs) {
  var traps = {};
  var underFire = {};
  var i, j;

  for (i = 0; i < enemies.length; i++) {
    var e = enemies[i];
    if (!e) continue;
    var h = enemyHist[e.id];
    var bestUrg = 1e9;
    var bestTrap = null;
    var threatCount = 0;

    for (j = 0; j < segs.length; j++) {
      var s = segs[j];
      if (s.owner === e.id && s.bounces === 0) continue;
      if (s.t0 > 1.10) continue;
      var tStart = Math.max(0.05, s.t0);
      var tEnd = Math.min(1.25, s.t1);
      if (tEnd <= tStart + 1e-4) continue;

      var p0 = _predictEnemyClamped(geo, e, h, tStart, 0.85);
      var p1 = _predictEnemyClamped(geo, e, h, tEnd, 0.85);
      var dur = tEnd - tStart;
      var evx = (p1.x - p0.x) / dur;
      var evy = (p1.y - p0.y) / dur;
      var bx0 = s.x0 + s.vx * (tStart - s.t0);
      var by0 = s.y0 + s.vy * (tStart - s.t0);
      var ca = _closestApproach(p0.x, p0.y, evx, evy, bx0, by0, s.vx, s.vy, dur);
      if (ca.dist < _HIT_R + 22) {
        threatCount++;
        var tHit = tStart + ca.t;
        if (tHit < bestUrg) {
          bestUrg = tHit;
          var exAt = p0.x + evx * ca.t;
          var eyAt = p0.y + evy * ca.t;
          var px = -s.uy, py = s.ux;
          var shift = _clamp(34 + tHit * 26, 32, 54);
          var pPlus = _resolveTankPos(geo, exAt + px * shift, eyAt + py * shift, null, e.id);
          var pMinus = _resolveTankPos(geo, exAt - px * shift, eyAt - py * shift, null, e.id);
          var cPlus = _wallClearance(geo, pPlus.x, pPlus.y);
          var cMinus = _wallClearance(geo, pMinus.x, pMinus.y);
          var dPlus = _hypot(pPlus.x - exAt, pPlus.y - eyAt);
          var dMinus = _hypot(pMinus.x - exAt, pMinus.y - eyAt);
          var velDot = h ? (h.svx * px + h.svy * py) : 0;
          var sPlus = cPlus + dPlus * 0.7 + (velDot > 10 ? 12 : 0);
          var sMinus = cMinus + dMinus * 0.7 + (velDot < -10 ? 12 : 0);

          bestTrap = {
            tHit: tHit,
            bulletDir: Math.atan2(s.vy, s.vx),
            primaryPt: sPlus >= sMinus ? pPlus : pMinus,
            altPt: sPlus >= sMinus ? pMinus : pPlus,
            altValid: (sPlus >= sMinus ? dMinus : dPlus) > 22
          };
        }
      }
    }

    underFire[e.id] = threatCount;
    if (bestTrap) traps[e.id] = bestTrap;
  }

  return { traps: traps, underFire: underFire };
}

function _evalPathAgainstBullets(path, segs, zoneInfo) {
  var danger = 0;
  var minDist = 1e9;
  var firstHitT = 1e9;
  var hitCount = 0;
  var i, j;

  for (i = 0; i < path.length - 1; i++) {
    var p0 = path[i], p1 = path[i + 1];
    var dt = p1.t - p0.t;
    if (dt <= 1e-6) continue;
    var tvx = (p1.x - p0.x) / dt;
    var tvy = (p1.y - p0.y) / dt;

    if (zoneInfo.active) {
      var rAt1 = Math.max(0, zoneInfo.r - zoneInfo.shrinkRate * p1.t);
      var dz1 = _hypot(p1.x - zoneInfo.x, p1.y - zoneInfo.y);
      if (dz1 > rAt1 - 4) {
        var overZ = dz1 - (rAt1 - 4);
        danger -= (18000 + overZ * 320) / (p1.t + 0.25);
        if (p1.t < firstHitT) firstHitT = p1.t;
      } else if (dz1 > rAt1 - 22) {
        var fracZ = (dz1 - (rAt1 - 22)) / 18;
        danger -= 620 * fracZ * fracZ / (p1.t + 0.3);
      }
    }

    for (j = 0; j < segs.length; j++) {
      var s = segs[j];
      if (!s.lethal) continue;
      var ts = p0.t > s.t0 ? p0.t : s.t0;
      var te = p1.t < s.t1 ? p1.t : s.t1;
      if (te <= ts + 1e-6) continue;

      var ax0 = p0.x + tvx * (ts - p0.t);
      var ay0 = p0.y + tvy * (ts - p0.t);
      var bx0 = s.x0 + s.vx * (ts - s.t0);
      var by0 = s.y0 + s.vy * (ts - s.t0);
      var ca = _closestApproach(ax0, ay0, tvx, tvy, bx0, by0, s.vx, s.vy, te - ts);
      var tHit = ts + ca.t;
      var d = ca.dist;

      if (d < minDist) minDist = d;
      if (d < _HIT_R + 3.5) {
        hitCount++;
        if (tHit < firstHitT) firstHitT = tHit;
        danger -= 34000 / (tHit + 0.10);
      } else if (d < _HIT_R + 18) {
        var frac = (_HIT_R + 18 - d) / 14.5;
        danger -= 640 * frac * frac / (tHit + 0.20);
      } else if (d < _HIT_R + 36) {
        var frac2 = (_HIT_R + 36 - d) / 18.0;
        danger -= 55 * frac2 * frac2 / (tHit + 0.36);
      }
    }
  }
  return { danger: danger, minDist: minDist, firstHitT: firstHitT, hitCount: hitCount };
}

function _rolloutPath(geo, startX, startY, dir, speed, enemies, stepList, startT) {
  var path = [{ t: startT, x: startX, y: startY }];
  var ux = Math.cos(dir), uy = Math.sin(dir);
  var v = speed * _TANK_SPEED;
  var cx = startX, cy = startY, ct = startT;
  for (var i = 0; i < stepList.length; i++) {
    var dt = stepList[i];
    var nx = cx + ux * v * dt;
    var ny = cy + uy * v * dt;
    var res = _resolveTankPos(geo, nx, ny, enemies, -1);
    cx = res.x;
    cy = res.y;
    ct += dt;
    path.push({ t: ct, x: cx, y: cy });
  }
  return path;
}

function _getZoneInfo(state, geo) {
  var z = state ? state.zone : null;
  if (!z || !z.active) {
    return { active: false, x: geo.cx, y: geo.cy, r: 9999, shrinkRate: 0 };
  }
  var hz = (state.rules && _isNum(state.rules.hz)) ? state.rules.hz : 60;
  var ticksLeft = Math.max(1, (_isNum(z.endTick) ? z.endTick : 5400) - (_isNum(state.tick) ? state.tick : 0));
  var secLeft = ticksLeft / hz;
  var r = _isNum(z.radius) ? z.radius : 600;
  var shrinkRate = r / Math.max(0.4, secLeft);
  return {
    active: true,
    x: _isNum(z.x) ? z.x : geo.cx,
    y: _isNum(z.y) ? z.y : geo.cy,
    r: r,
    shrinkRate: shrinkRate
  };
}

function _getSectorAnchor(tactic, geo) {
  if (tactic.anchor) return { x: tactic.anchor[0], y: tactic.anchor[1] };
  var s = tactic.sector;
  if (s === "auto") return null;
  var cx = geo.cx, cy = geo.cy;
  var rx = (geo.maxX - geo.minX) * 0.28;
  var ry = (geo.maxY - geo.minY) * 0.28;
  if (s === "center") return { x: cx, y: cy };
  if (s === "north") return { x: cx, y: cy - ry };
  if (s === "south") return { x: cx, y: cy + ry };
  if (s === "east") return { x: cx + rx, y: cy };
  if (s === "west") return { x: cx - rx, y: cy };
  if (s === "ne") return { x: cx + rx * 0.75, y: cy - ry * 0.75 };
  if (s === "nw") return { x: cx - rx * 0.75, y: cy - ry * 0.75 };
  if (s === "se") return { x: cx + rx * 0.75, y: cy + ry * 0.75 };
  if (s === "sw") return { x: cx - rx * 0.75, y: cy + ry * 0.75 };
  return null;
}

function _scorePosition(geo, x, y, midX, midY, dir, speed, state, tactic, ctx, zoneInfo, primaryTarget, anchorPt, prevMove, navField, strafePref) {
  var score = 0;
  var enemies = (state && Array.isArray(state.enemies)) ? state.enemies : [];
  var me = state.me;
  var i;

  if (zoneInfo.active) {
    var dzEnd = _hypot(x - zoneInfo.x, y - zoneInfo.y);
    var safeRFut = Math.max(0, zoneInfo.r - zoneInfo.shrinkRate * 2.6 - 22);
    if (dzEnd > safeRFut) {
      var over2 = dzEnd - safeRFut;
      score -= 360 + over2 * 14;
    }
    if (navField) {
      var fdZone = _sampleField(geo, navField, x, y);
      score -= fdZone * 38;
    }
  } else {
    if (state.t > 51 && ctx.myScore <= ctx.maxEnemyScore) {
      var dcLate = _hypot(x - geo.cx, y - geo.cy);
      score -= dcLate * 0.22;
    } else if (tactic.avoidCenter || (state.t < 5 && enemies.length >= 5)) {
      var dcEarly = _hypot(x - geo.cx, y - geo.cy);
      if (dcEarly < 260) {
        score -= (260 - dcEarly) * 0.28;
      }
    }
  }

  var clr = _wallClearance(geo, x, y);
  if (clr < 46) {
    var dcw = 46 - clr;
    score -= dcw * 2.3 + dcw * dcw * 0.045;
  }
  var clrMid = _wallClearance(geo, midX, midY);
  if (clrMid < 22) {
    score -= (22 - clrMid) * 3.8;
  }

  // Prefer cells with higher escape mobility (avoid dead ends)
  var cellIdx = _cellIdx(geo, x, y);
  var cellDeg = geo.grid.deg[cellIdx] || 0;
  if (cellDeg < 4) {
    score -= (4 - cellDeg) * 18;
  }

  // Avoid getting stuck with zero real displacement when throttle > 0
  if (speed > 0.3) {
    var realMove = _hypot(x - me.x, y - me.y);
    if (realMove < 25) {
      score -= (25 - realMove) * 4.5;
    }
  }

  var closeCount = 0;
  var sumUx = 0, sumUy = 0;
  for (i = 0; i < enemies.length; i++) {
    var e = enemies[i];
    if (!e) continue;
    var dx = x - e.x, dy = y - e.y;
    var dist = _hypot(dx, dy);
    var isAvoid = (e.team === tactic.avoidTeam);
    var minSafe = isAvoid ? 330 : (ctx.defensiveMode ? 245 : 138);

    if (dist < minSafe) {
      var pen = (minSafe - dist) / minSafe;
      score -= (isAvoid ? 280 : 220) * pen * pen;
    }
    if (dist < 340 && dist > 1) {
      closeCount++;
      sumUx += dx / dist;
      sumUy += dy / dist;
    }

    var eCd = _isNum(e.cooldown) ? e.cooldown : 0;
    if (eCd <= 0.16 && dist < 560 && dist > 20) {
      var eAimRad = _inAngle(e.aim);
      var ax = Math.cos(eAimRad), ay = Math.sin(eAimRad);
      var ex = midX - e.x, ey = midY - e.y;
      var fwd = ex * ax + ey * ay;
      if (fwd > 0 && fwd < 560) {
        var perp = Math.abs(ex * (-ay) + ey * ax);
        if (perp < 38 && _hasLOS(geo, e.x, e.y, midX, midY, _BULLET_R)) {
          score -= 220 * (1 - perp / 38) * (1 - fwd / 740);
        }
      }
    }
  }

  if (closeCount >= 2) {
    var resLen = _hypot(sumUx, sumUy);
    var pincer = 1 - (resLen / closeCount);
    score -= pincer * closeCount * (ctx.defensiveMode ? 135 : 80);
  }

  if (primaryTarget) {
    var tdx = x - primaryTarget.x;
    var tdy = y - primaryTarget.y;
    var tDist = _hypot(tdx, tdy);
    var ideal = ctx.idealRange;
    var rangeW = ctx.aggressiveMode ? 0.56 : (ctx.defensiveMode ? 0.44 : 0.36);
    score -= Math.abs(tDist - ideal) * rangeW;

    if (!zoneInfo.active && navField && !ctx.defensiveMode) {
      var fdT = _sampleField(geo, navField, x, y);
      var fdNow = _sampleField(geo, navField, me.x, me.y);
      var navW = ctx.aggressiveMode ? 24 : 17;
      score += (fdNow - fdT) * navW;
    }

    if (speed > 0.3 && tDist > 1) {
      var radX = -tdx / tDist, radY = -tdy / tDist;
      var mvX = Math.cos(dir), mvY = Math.sin(dir);
      var cross = radX * mvY - radY * mvX;
      score += Math.abs(cross) * 24;
      if (strafePref !== 0) {
        score += (cross * strafePref) * 20;
      }
    }

    var hasLosEnd = _hasLOS(geo, x, y, primaryTarget.x, primaryTarget.y, _BULLET_R);
    if (!ctx.defensiveMode && hasLosEnd && tDist < 480) {
      score += ctx.needKills ? 58 : 34;
    }
    if (ctx.defensiveMode && tDist < 420 && !hasLosEnd) {
      score += 36;
    }
  }

  if (anchorPt && !zoneInfo.active) {
    var da = _hypot(x - anchorPt.x, y - anchorPt.y);
    score -= da * 0.24 * tactic.anchorWeight;
  } else if (tactic.sector === "edge" && !zoneInfo.active) {
    var dcEdge = _hypot(x - geo.cx, y - geo.cy);
    score += Math.min(dcEdge, 390) * 0.13 * tactic.anchorWeight;
  } else if (!zoneInfo.active && tactic.posture === "opportunist") {
    var dcOpp = _hypot(x - geo.cx, y - geo.cy);
    score -= Math.abs(dcOpp - 295) * 0.12;
  }

  if (_isNum(prevMove)) {
    if (speed > 0.2) {
      score += Math.cos(_angDiff(dir, prevMove)) * 14;
    } else {
      score -= 8;
    }
  }

  return score;
}

function _planMovement(geo, state, mem, segs, tactic, ctx, zoneInfo, primaryTarget) {
  var me = state.me;
  var now = _isNum(state.t) ? state.t : 0;
  var enemies = (state && Array.isArray(state.enemies)) ? state.enemies : [];
  var prevMove = _isNum(mem.prevMoveRad) ? mem.prevMoveRad : _inAngle(me.angle);
  var anchorPt = _getSectorAnchor(tactic, geo);

  // Deterministic strafe-juke rhythm to defeat enemy linear prediction
  var strafePref = tactic.strafeBias;
  if (strafePref === 0) {
    if (!_isNum(mem.strafeDir) || (mem.strafeDir !== 1 && mem.strafeDir !== -1)) {
      mem.strafeDir = ((me.id % 2) === 0) ? 1 : -1;
      mem.lastJukeT = now;
    }
    var jukeInterval = 0.72 + ((me.id * 17) % 5) * 0.08;
    if (now - (mem.lastJukeT || 0) >= jukeInterval) {
      mem.strafeDir = -mem.strafeDir;
      mem.lastJukeT = now;
    }
    strafePref = mem.strafeDir;
  }

  var navField = null;
  if (zoneInfo.active) {
    navField = _buildGoalField(geo, "zone", null, zoneInfo, ctx.idealRange);
  } else if (primaryTarget && !ctx.defensiveMode) {
    navField = _buildGoalField(geo, "vantage", primaryTarget, zoneInfo, ctx.idealRange);
  }

  var dirs = [];
  var i;
  for (i = 0; i < 20; i++) {
    dirs.push(_wrapRad((i * _TWO_PI) / 20));
  }
  if (_isNum(prevMove)) dirs.push(_wrapRad(prevMove));

  var urgent = [];
  for (i = 0; i < segs.length; i++) {
    var s = segs[i];
    if (!s.lethal || s.t0 > 1.0) continue;
    var d0 = _hypot(s.x0 - me.x, s.y0 - me.y);
    var urg = s.t0 + d0 / 270;
    if (urg < 1.25) urgent.push({ s: s, urg: urg });
  }
  urgent.sort(function (u1, u2) { return u1.urg - u2.urg; });
  for (i = 0; i < Math.min(4, urgent.length); i++) {
    var bang = Math.atan2(urgent[i].s.vy, urgent[i].s.vx);
    dirs.push(_wrapRad(bang + Math.PI * 0.5));
    dirs.push(_wrapRad(bang - Math.PI * 0.5));
  }
  if (zoneInfo.active) {
    dirs.push(Math.atan2(zoneInfo.y - me.y, zoneInfo.x - me.x));
  }
  if (navField) {
    var fDir = _fieldBestDir(geo, navField, me.x, me.y);
    if (_isNum(fDir)) dirs.push(_wrapRad(fDir));
  }
  if (primaryTarget) {
    var toT = Math.atan2(primaryTarget.y - me.y, primaryTarget.x - me.x);
    dirs.push(toT);
    dirs.push(_wrapRad(toT + Math.PI * 0.5));
    dirs.push(_wrapRad(toT - Math.PI * 0.5));
  }

  var uniqDirs = [];
  for (i = 0; i < dirs.length; i++) {
    var dup = false;
    for (var j = 0; j < uniqDirs.length; j++) {
      if (Math.abs(_angDiff(dirs[i], uniqDirs[j])) < 0.085) { dup = true; break; }
    }
    if (!dup) uniqDirs.push(dirs[i]);
  }

  var candidates = [];
  candidates.push({ dir: prevMove, speed: 0 });
  for (i = 0; i < uniqDirs.length; i++) {
    candidates.push({ dir: uniqDirs[i], speed: 1.0 });
    if (i < 8) candidates.push({ dir: uniqDirs[i], speed: 0.45 });
  }

  var best = null;
  var evaluated = [];

  for (i = 0; i < candidates.length; i++) {
    var c = candidates[i];
    var path = _rolloutPath(geo, me.x, me.y, c.dir, c.speed, enemies, _ROLL_DT, 0);
    var bEval = _evalPathAgainstBullets(path, segs, zoneInfo);
    var midPt = path[6];
    var endPt = path[path.length - 1];
    var posScore = _scorePosition(geo, endPt.x, endPt.y, midPt.x, midPt.y, c.dir, c.speed, state, tactic, ctx, zoneInfo, primaryTarget, anchorPt, prevMove, navField, strafePref);
    var total = bEval.danger + posScore;
    var item = {
      dir: c.dir, speed: c.speed, path: path,
      danger: bEval.danger, minDist: bEval.minDist, firstHitT: bEval.firstHitT,
      hitCount: bEval.hitCount, posScore: posScore, total: total
    };
    evaluated.push(item);
    if (!best || total > best.total) best = item;
  }

  if (best && (best.hitCount > 0 || best.minDist < _HIT_R + 10)) {
    evaluated.sort(function (x1, x2) {
      if (x2.firstHitT !== x1.firstHitT) return x2.firstHitT - x1.firstHitT;
      return x2.total - x1.total;
    });
    var splitIndices = [2, 4];
    var turnOffsets = [-2.2, -1.4, -0.75, 0.75, 1.4, 2.2];
    var topK = Math.min(5, evaluated.length);

    for (var si = 0; si < splitIndices.length; si++) {
      var splitIdx = splitIndices[si];
      var stage2Dt = _ROLL_DT.slice(splitIdx);
      for (i = 0; i < topK; i++) {
        var base = evaluated[i];
        var pSplit = base.path[splitIdx];
        var prefix = base.path.slice(0, splitIdx + 1);
        for (var k = 0; k <= turnOffsets.length; k++) {
          var dir2 = k < turnOffsets.length ? _wrapRad(base.dir + turnOffsets[k]) : base.dir;
          var spd2 = k < turnOffsets.length ? 1.0 : 0.0;
          var tail = _rolloutPath(geo, pSplit.x, pSplit.y, dir2, spd2, enemies, stage2Dt, pSplit.t);
          var fullPath = prefix.concat(tail.slice(1));
          var bEval2 = _evalPathAgainstBullets(fullPath, segs, zoneInfo);
          var endPt2 = fullPath[fullPath.length - 1];
          var midPt2 = fullPath[6];
          var pos2 = _scorePosition(geo, endPt2.x, endPt2.y, midPt2.x, midPt2.y, base.dir, base.speed, state, tactic, ctx, zoneInfo, primaryTarget, anchorPt, prevMove, navField, strafePref);
          var tot2 = bEval2.danger + pos2 - 12;
          if (tot2 > best.total) {
            best = {
              dir: base.dir, speed: base.speed, path: fullPath,
              danger: bEval2.danger, minDist: bEval2.minDist, firstHitT: bEval2.firstHitT,
              hitCount: bEval2.hitCount, posScore: pos2, total: tot2
            };
          }
        }
      }
    }
  }

  return best;
}

function _solveInterceptAngle(ox, oy, ex, ey, evx, evy, bSpeed) {
  var rx = ex - ox, ry = ey - oy;
  var a = evx * evx + evy * evy - bSpeed * bSpeed;
  var b = 2 * (rx * evx + ry * evy);
  var c = rx * rx + ry * ry;
  var t = 0;
  if (Math.abs(a) < 1e-5) {
    t = Math.abs(b) > 1e-5 ? -c / b : _hypot(rx, ry) / bSpeed;
  } else {
    var disc = b * b - 4 * a * c;
    if (disc >= 0) {
      var sq = Math.sqrt(disc);
      var t1 = (-b - sq) / (2 * a);
      var t2 = (-b + sq) / (2 * a);
      if (t1 > 0 && t2 > 0) t = t1 < t2 ? t1 : t2;
      else if (t1 > 0) t = t1;
      else if (t2 > 0) t = t2;
      else t = _hypot(rx, ry) / bSpeed;
    } else {
      t = _hypot(rx, ry) / bSpeed;
    }
  }
  t = _clamp(t, 0, 2.2);
  var tx = ex + evx * t;
  var ty = ey + evy * t;
  return { aim: Math.atan2(ty - oy, tx - ox), tof: t };
}

function _solveClampedIntercept(geo, ox, oy, e, hist, bSpeed, leadScale) {
  var evx = hist ? hist.svx * leadScale : 0;
  var evy = hist ? hist.svy * leadScale : 0;
  var sol = _solveInterceptAngle(ox, oy, e.x, e.y, evx, evy, bSpeed);
  var t = sol.tof;
  var pred = _predictEnemyClamped(geo, e, hist, t, leadScale);
  t = _clamp(_hypot(pred.x - ox, pred.y - oy) / bSpeed, 0, 2.2);
  pred = _predictEnemyClamped(geo, e, hist, t, leadScale);
  return { aim: Math.atan2(pred.y - oy, pred.x - ox), tof: t, tx: pred.x, ty: pred.y };
}

function _pathPosAt(path, t) {
  if (t <= path[0].t) return path[0];
  var last = path[path.length - 1];
  if (t >= last.t) return last;
  for (var i = 0; i < path.length - 1; i++) {
    if (t <= path[i + 1].t) {
      var dt = path[i + 1].t - path[i].t;
      var f = dt > 1e-6 ? (t - path[i].t) / dt : 0;
      return {
        x: path[i].x + (path[i + 1].x - path[i].x) * f,
        y: path[i].y + (path[i + 1].y - path[i].y) * f
      };
    }
  }
  return last;
}

function _evalShotAngle(geo, state, rules, aimRad, movePath, enemyHist, prioMap, tactic, maxSimBounces, maxSimTime, leadScale, virtualTarget) {
  var me = state.me;
  var enemies = (state && Array.isArray(state.enemies)) ? state.enemies : [];
  var bSpeed = rules.bulletSpeed;
  var dx = Math.cos(aimRad), dy = Math.sin(aimRad);

  var mWall = _castRay(geo, me.x, me.y, dx, dy, _MUZZLE_LEN + 2, _BULLET_R);
  var spawnDist = _MUZZLE_LEN;
  if (mWall.hit && mWall.dist < _MUZZLE_LEN) {
    var headOn = -(dx * mWall.nx + dy * mWall.ny);
    if (mWall.dist < 15 && headOn > 0.35) return null;
    spawnDist = Math.max(4, mWall.dist - 1.0);
  }

  var i;
  for (i = 0; i < enemies.length; i++) {
    var en0 = enemies[i];
    if (!en0 || en0.team === me.team) continue;
    var ex0 = en0.x - me.x, ey0 = en0.y - me.y;
    var fwd0 = ex0 * dx + ey0 * dy;
    if (fwd0 > 0 && fwd0 < spawnDist + _HIT_R) {
      var perp0 = Math.abs(ex0 * (-dy) + ey0 * dx);
      if (perp0 < _HIT_R - 1) {
        return {
          aim: aimRad,
          score: 165 * (prioMap[en0.id] || 1),
          targetId: en0.id,
          bounces: 0,
          tof: Math.max(0.02, fwd0 / bSpeed),
          impactDir: aimRad,
          isTrap: false,
          safe: true
        };
      }
    }
  }

  var cx = me.x + dx * spawnDist;
  var cy = me.y + dy * spawnDist;
  var curB = 0;
  var tCur = 0;
  var bestHit = null;
  var safetyHorizon = Math.min(rules.bulletLife, 2.25);
  var simHorizon = maxSimTime > safetyHorizon ? maxSimTime : safetyHorizon;
  var maxBounces = Math.min(rules.maxBounces, Math.max(maxSimBounces, 3));
  var guard = 0;

  while (tCur < simHorizon - 1e-4 && guard < 8) {
    guard++;
    var remDist = (simHorizon - tCur) * bSpeed;
    var hit = _castRay(geo, cx, cy, dx, dy, remDist, _BULLET_R);
    var segDur = hit.dist / bSpeed;
    var tEnd = tCur + segDur;
    var bvx = dx * bSpeed, bvy = dy * bSpeed;

    if (curB >= 1 && tCur < safetyHorizon) {
      var checkEnd = tEnd < safetyHorizon ? tEnd : safetyHorizon;
      var subSteps = 3;
      var subDur = (checkEnd - tCur) / subSteps;
      if (subDur > 1e-5) {
        for (var st = 0; st < subSteps; st++) {
          var sa = tCur + st * subDur;
          var sb = sa + subDur;
          var mp0 = _pathPosAt(movePath, sa);
          var mp1 = _pathPosAt(movePath, sb);
          var mvx = (mp1.x - mp0.x) / subDur;
          var mvy = (mp1.y - mp0.y) / subDur;
          var bx0 = cx + bvx * (sa - tCur);
          var by0 = cy + bvy * (sa - tCur);
          var caSelf = _closestApproach(mp0.x, mp0.y, mvx, mvy, bx0, by0, bvx, bvy, subDur);
          var tSelf = sa + caSelf.t;
          if (tSelf < 1.25 && caSelf.dist < _HIT_R + 12) return null;
          if (tSelf < safetyHorizon && caSelf.dist < _HIT_R + 6) return null;
        }
      }
      if (tCur < 0.85) {
        var caStatic = _closestApproach(me.x, me.y, 0, 0, cx, cy, bvx, bvy, Math.min(segDur, 0.85 - tCur));
        if (caStatic.dist < _HIT_R + 13) return null;
      }
    }

    if (!bestHit && curB <= maxSimBounces && tCur < maxSimTime) {
      var segCheckDur = Math.min(segDur, maxSimTime - tCur);
      var earliestT = 1e9;
      var earliestHit = null;
      var segDir = Math.atan2(dy, dx);

      for (i = 0; i < enemies.length; i++) {
        var en = enemies[i];
        if (!en) continue;
        var h = enemyHist[en.id];
        var pStart = _predictEnemyClamped(geo, en, h, tCur, leadScale);
        var pEnd = _predictEnemyClamped(geo, en, h, tCur + segCheckDur, leadScale);
        var evx = segCheckDur > 1e-5 ? (pEnd.x - pStart.x) / segCheckDur : 0;
        var evy = segCheckDur > 1e-5 ? (pEnd.y - pStart.y) / segCheckDur : 0;
        var ca = _closestApproach(pStart.x, pStart.y, evx, evy, cx, cy, bvx, bvy, segCheckDur);
        var tImpact = tCur + ca.t;

        if (en.team === me.team) {
          if (ca.dist < _HIT_R + 4) return null;
          continue;
        }

        var effHitR = _HIT_R - 1.2;
        if (ca.dist < effHitR && tImpact < earliestT) {
          earliestT = tImpact;
          var accFactor = 1.0 - 0.32 * (ca.dist / effHitR);
          var timeDecay = 1.0 / (1.0 + tImpact * 0.96);
          var bounceDecay = curB === 0 ? 1.0 : Math.pow(0.82, curB) * (0.50 + 0.80 * tactic.bankShot);
          var sc = 115 * (prioMap[en.id] || 1) * accFactor * timeDecay * bounceDecay;
          earliestHit = {
            aim: aimRad,
            score: sc,
            targetId: en.id,
            bounces: curB,
            tof: tImpact,
            impactDir: segDir,
            isTrap: false,
            safe: true
          };
        }
      }

      // Check virtual dodge-trap destination if provided
      if (!earliestHit && virtualTarget && virtualTarget.targetId) {
        var caV = _closestApproach(virtualTarget.x, virtualTarget.y, 0, 0, cx, cy, bvx, bvy, segCheckDur);
        var tV = tCur + caV.t;
        if (caV.dist < _HIT_R - 1.5 && tV <= maxSimTime) {
          var timeDiff = Math.abs(tV - virtualTarget.targetT);
          if (timeDiff < 0.55) {
            var syncFactor = 1.0 - 0.45 * (timeDiff / 0.55);
            var crossFactor = 1.0 + 0.25 * Math.abs(Math.sin(_angDiff(segDir, virtualTarget.bulletDir)));
            var bounceV = curB === 0 ? 1.0 : Math.pow(0.82, curB) * (0.50 + 0.80 * tactic.bankShot);
            var scV = 98 * (prioMap[virtualTarget.targetId] || 1) * syncFactor * crossFactor * (1.0 / (1.0 + tV * 0.92)) * bounceV * (0.55 + 0.65 * tactic.burstTrap);
            earliestHit = {
              aim: aimRad,
              score: scV,
              targetId: virtualTarget.targetId,
              bounces: curB,
              tof: tV,
              impactDir: segDir,
              isTrap: true,
              safe: true
            };
          }
        }
      }

      if (earliestHit) {
        bestHit = earliestHit;
        break;
      }
    }

    if (!hit.hit || curB >= maxBounces) break;
    var hx = cx + dx * hit.dist;
    var hy = cy + dy * hit.dist;
    var dot = dx * hit.nx + dy * hit.ny;
    dx -= 2 * dot * hit.nx;
    dy -= 2 * dot * hit.ny;
    var nl = _hypot(dx, dy);
    if (nl < 1e-6) break;
    dx /= nl; dy /= nl;
    cx = hx + hit.nx * 0.08;
    cy = hy + hit.ny * 0.08;
    curB++;
    tCur = tEnd;
  }

  return bestHit;
}

function _applyDiversityBonus(shot, state, mem, enemyHist, traps, tactic) {
  if (!shot) return shot;
  var now = _isNum(state.t) ? state.t : 0;
  var recent = Array.isArray(mem.recentShots) ? mem.recentShots : [];
  var h = enemyHist[shot.targetId];
  var eSpd = h ? _hypot(h.svx, h.svy) : 0;

  // Crossfire bonus if target is already forced to dodge an incoming bullet
  var trap = traps[shot.targetId];
  if (trap && !shot.isTrap) {
    var crossSin = Math.abs(Math.sin(_angDiff(shot.impactDir, trap.bulletDir)));
    if (crossSin > 0.35) {
      shot.score *= (1.0 + 0.24 * crossSin * tactic.burstTrap);
    }
  }

  for (var i = 0; i < recent.length; i++) {
    var rs = recent[i];
    if (!rs || rs.targetId !== shot.targetId) continue;
    var age = now - rs.t;
    if (age < 0 || age > 0.55) continue;
    var diff = Math.abs(_angDiff(shot.aim, rs.aim));
    if (diff < 0.05 && age < 0.34 && eSpd > 18 && shot.tof > 0.42) {
      // Discourage firing identical line right behind previous bullet
      shot.score *= 0.58;
    } else if (diff >= 0.07 && diff <= 0.32 && age < 0.45 && tactic.burstTrap > 0.1) {
      // Reward tight bracketing fan on follow-up reload
      shot.score *= (1.0 + 0.14 * tactic.burstTrap);
    } else if (Math.abs(Math.sin(_angDiff(shot.impactDir, rs.impactDir))) > 0.45 && age < 0.50) {
      // Reward cross-angle bank follow-up
      shot.score *= (1.0 + 0.18 * tactic.burstTrap);
    }
  }
  return shot;
}

function _planShot(geo, state, mem, rules, movePath, enemyHist, prioMap, rankedEnemies, traps, tactic, ctx) {
  var me = state.me;
  var bullets = (state && Array.isArray(state.bullets)) ? state.bullets : [];
  var myLive = 0;
  var i, j, k;
  for (i = 0; i < bullets.length; i++) {
    if (bullets[i] && bullets[i].owner === me.id) myLive++;
  }
  var canFire = (_isNum(me.cooldown) ? me.cooldown : 0) <= 0 && myLive < rules.maxLiveShells;
  var spare = rules.maxLiveShells - myLive;

  if (rankedEnemies.length === 0) {
    return { aim: _inAngle(me.aim), fire: false, bestShot: null, canFire: canFire, myLive: myLive };
  }

  var shotAlt = mem.shotAlt || 0;
  var leadScales;
  if (tactic.leadMode === "direct") leadScales = [0.25, 0.0];
  else if (tactic.leadMode === "lead") leadScales = [1.0, 0.72];
  else if (tactic.leadMode === "bracket") leadScales = (shotAlt % 2 === 0) ? [1.0, 0.52, 0.0] : [0.48, 1.0, 0.0];
  else leadScales = (shotAlt % 3 === 2) ? [0.55, 1.0, 0.15] : [1.0, 0.58, 0.15];

  var bestShot = null;
  var consider = function (ev) {
    if (!ev) return;
    _applyDiversityBonus(ev, state, mem, enemyHist, traps, tactic);
    if (!bestShot || ev.score > bestShot.score) bestShot = ev;
  };

  // 1. Direct clamped-intercept shots on all alive enemies
  for (i = 0; i < rankedEnemies.length; i++) {
    var e = rankedEnemies[i];
    var h = enemyHist[e.id];
    var eTr = h ? h.tr : 0;
    var adaptScale = eTr > 45 ? 0.80 : 1.0;
    for (var li = 0; li < leadScales.length; li++) {
      var ls = leadScales[li] * adaptScale;
      var sol = _solveClampedIntercept(geo, me.x, me.y, e, h, rules.bulletSpeed, ls);
      var ev = _evalShotAngle(geo, state, rules, sol.aim, movePath, enemyHist, prioMap, tactic, 0, 2.35, ls, null);
      if (ev) {
        if (li === 0) ev.score *= 1.05;
        consider(ev);
      }
    }

    // 1b. Direct escape-cutting trap shots for enemies under active bullet threat
    if (tactic.burstTrap > 0.1 && traps[e.id] && i < 3) {
      var tr = traps[e.id];
      var pts = tr.altValid ? [tr.primaryPt, tr.altPt] : [tr.primaryPt];
      for (var pi = 0; pi < pts.length; pi++) {
        var tp = pts[pi];
        var aimTrap = Math.atan2(tp.y - me.y, tp.x - me.x);
        var vt = { targetId: e.id, x: tp.x, y: tp.y, targetT: tr.tHit + 0.10, bulletDir: tr.bulletDir };
        var evT = _evalShotAngle(geo, state, rules, aimTrap, movePath, enemyHist, prioMap, tactic, 0, 2.1, 0.7, vt);
        if (evT) {
          if (pi === 0) evT.score *= 1.08;
          consider(evT);
        }
      }
    }
  }

  // 2. Analytical 1-bounce Mirror Image shots (including trap targets)
  var mirrors = geo.mirrors;
  if (tactic.bankShot > 0.08 && (canFire || !bestShot)) {
    var topTargets = Math.min(4, rankedEnemies.length);
    var bankLead = leadScales[0];
    for (i = 0; i < topTargets; i++) {
      var te = rankedEnemies[i];
      var th = enemyHist[te.id];
      for (j = 0; j < mirrors.length; j++) {
        var m = mirrors[j];
        var sm = (me.x - m.px) * m.nx + (me.y - m.py) * m.ny;
        if (sm <= 2) continue;
        var st = (te.x - m.px) * m.nx + (te.y - m.py) * m.ny;
        if (st <= 2) continue;

        var rx1 = te.x - 2 * st * m.nx;
        var ry1 = te.y - 2 * st * m.ny;
        var estDist = _hypot(rx1 - me.x, ry1 - me.y);
        var estTof = estDist / rules.bulletSpeed;
        if (estTof > 2.40) continue;

        var pred = _predictEnemyClamped(geo, te, th, estTof, bankLead);
        var st2 = (pred.x - m.px) * m.nx + (pred.y - m.py) * m.ny;
        if (st2 <= 2) continue;
        var rx2 = pred.x - 2 * st2 * m.nx;
        var ry2 = pred.y - 2 * st2 * m.ny;

        var frac = sm / (sm + st2);
        var ix = me.x + (rx2 - me.x) * frac;
        var iy = me.y + (ry2 - me.y) * frac;
        var proj = (ix - m.px) * m.ux + (iy - m.py) * m.uy;
        if (proj < -_BULLET_R - 5 || proj > m.len + _BULLET_R + 5) continue;

        var aimB = Math.atan2(ry2 - me.y, rx2 - me.x);
        var evB = _evalShotAngle(geo, state, rules, aimB, movePath, enemyHist, prioMap, tactic, 1, 2.40, bankLead, null);
        consider(evB);
      }

      // 1-bounce trap shot if enemy is under fire
      if (tactic.burstTrap > 0.25 && traps[te.id] && i < 2) {
        var tr1 = traps[te.id];
        var tp1 = tr1.primaryPt;
        var vt1 = { targetId: te.id, x: tp1.x, y: tp1.y, targetT: tr1.tHit + 0.12, bulletDir: tr1.bulletDir };
        for (j = 0; j < mirrors.length; j++) {
          var m1 = mirrors[j];
          var sm1 = (me.x - m1.px) * m1.nx + (me.y - m1.py) * m1.ny;
          if (sm1 <= 2) continue;
          var st1 = (tp1.x - m1.px) * m1.nx + (tp1.y - m1.py) * m1.ny;
          if (st1 <= 2) continue;
          var rtx = tp1.x - 2 * st1 * m1.nx;
          var rty = tp1.y - 2 * st1 * m1.ny;
          if (_hypot(rtx - me.x, rty - me.y) / rules.bulletSpeed > 2.2) continue;
          var fr1 = sm1 / (sm1 + st1);
          var ix1 = me.x + (rtx - me.x) * fr1;
          var iy1 = me.y + (rty - me.y) * fr1;
          var pr1 = (ix1 - m1.px) * m1.ux + (iy1 - m1.py) * m1.uy;
          if (pr1 < -_BULLET_R - 5 || pr1 > m1.len + _BULLET_R + 5) continue;
          var evBT = _evalShotAngle(geo, state, rules, Math.atan2(rty - me.y, rtx - me.x), movePath, enemyHist, prioMap, tactic, 1, 2.2, 0.7, vt1);
          consider(evBT);
        }
      }
    }
  }

  // 3. Selective Analytical 2-Bounce Mirror Solver for top 2 targets when no strong shot yet
  if (canFire && tactic.bankShot > 0.25 && spare >= 2 && (!bestShot || bestShot.score < 64)) {
    var top2 = Math.min(2, rankedEnemies.length);
    for (i = 0; i < top2; i++) {
      var e2 = rankedEnemies[i];
      var h2 = enemyHist[e2.id];
      var midX = (me.x + e2.x) * 0.5;
      var midY = (me.y + e2.y) * 0.5;

      // Pick up to 10 most relevant mirrors (outer edges + closest wall faces)
      var mList = [];
      for (j = 0; j < mirrors.length; j++) {
        var mm = mirrors[j];
        var dMid = _hypot(mm.mx - midX, mm.my - midY);
        mList.push({ m: mm, d: mm.outer ? dMid * 0.75 : dMid });
      }
      mList.sort(function (a, b) { return a.d - b.d; });
      var mCount = Math.min(10, mList.length);

      for (j = 0; j < mCount; j++) {
        var mA = mList[j].m;
        var sMA = (me.x - mA.px) * mA.nx + (me.y - mA.py) * mA.ny;
        if (sMA <= 2) continue;

        for (k = 0; k < mCount; k++) {
          if (j === k) continue;
          var mB = mList[k].m;
          var sTB0 = (e2.x - mB.px) * mB.nx + (e2.y - mB.py) * mB.ny;
          if (sTB0 <= 2) continue;
          var tb0x = e2.x - 2 * sTB0 * mB.nx;
          var tb0y = e2.y - 2 * sTB0 * mB.ny;
          var sTBA0 = (tb0x - mA.px) * mA.nx + (tb0y - mA.py) * mA.ny;
          if (sTBA0 <= 2) continue;
          var tba0x = tb0x - 2 * sTBA0 * mA.nx;
          var tba0y = tb0y - 2 * sTBA0 * mA.ny;
          var estTof2 = _hypot(tba0x - me.x, tba0y - me.y) / rules.bulletSpeed;
          if (estTof2 > 2.45) continue;

          // Refine with clamped enemy prediction
          var pred2 = _predictEnemyClamped(geo, e2, h2, estTof2, 0.8);
          var sTB = (pred2.x - mB.px) * mB.nx + (pred2.y - mB.py) * mB.ny;
          if (sTB <= 2) continue;
          var tbx = pred2.x - 2 * sTB * mB.nx;
          var tby = pred2.y - 2 * sTB * mB.ny;
          var sTBA = (tbx - mA.px) * mA.nx + (tby - mA.py) * mA.ny;
          if (sTBA <= 2) continue;
          var tbax = tbx - 2 * sTBA * mA.nx;
          var tbay = tby - 2 * sTBA * mA.ny;

          var f1 = sMA / (sMA + sTBA);
          var p1x = me.x + (tbax - me.x) * f1;
          var p1y = me.y + (tbay - me.y) * f1;
          var prA = (p1x - mA.px) * mA.ux + (p1y - mA.py) * mA.uy;
          if (prA < -_BULLET_R - 6 || prA > mA.len + _BULLET_R + 6) continue;

          var sP1B = (p1x - mB.px) * mB.nx + (p1y - mB.py) * mB.ny;
          if (sP1B <= 2) continue;
          var f2 = sP1B / (sP1B + sTB);
          var p2x = p1x + (tbx - p1x) * f2;
          var p2y = p1y + (tby - p1y) * f2;
          var prB = (p2x - mB.px) * mB.ux + (p2y - mB.py) * mB.uy;
          if (prB < -_BULLET_R - 6 || prB > mB.len + _BULLET_R + 6) continue;

          var aim2 = Math.atan2(tbay - me.y, tbax - me.x);
          var ev2 = _evalShotAngle(geo, state, rules, aim2, movePath, enemyHist, prioMap, tactic, 2, 2.50, 0.8, null);
          consider(ev2);
        }
      }
    }
  }

  // 4. Multi-bounce fine-refined angle sweep fallback (up to 3 bounces)
  if (canFire && tactic.bankShot > 0.2 && spare >= 3 && (!bestShot || bestShot.score < 50)) {
    var sweepN = 48;
    var phase = ((state.tick || 0) % 4) * (_TWO_PI / (sweepN * 4));
    var sweepBest = null;
    for (i = 0; i < sweepN; i++) {
      var sa = _wrapRad(phase + (i * _TWO_PI) / sweepN);
      var evS = _evalShotAngle(geo, state, rules, sa, movePath, enemyHist, prioMap, tactic, 3, 2.55, 0.72, null);
      if (evS) {
        _applyDiversityBonus(evS, state, mem, enemyHist, traps, tactic);
        if (!sweepBest || evS.score > sweepBest.score) sweepBest = evS;
      }
    }
    if (sweepBest) {
      var refine = [-0.032, -0.014, 0.014, 0.032];
      for (i = 0; i < refine.length; i++) {
        var evR = _evalShotAngle(geo, state, rules, _wrapRad(sweepBest.aim + refine[i]), movePath, enemyHist, prioMap, tactic, 3, 2.55, 0.72, null);
        if (evR) {
          _applyDiversityBonus(evR, state, mem, enemyHist, traps, tactic);
          if (evR.score > sweepBest.score) sweepBest = evR;
        }
      }
      if (!bestShot || sweepBest.score > bestShot.score) bestShot = sweepBest;
    }
  }

  // Tiered ammo thresholds
  var baseThresh;
  if (spare >= 6) baseThresh = 20;
  else if (spare >= 4) baseThresh = 30;
  else if (spare >= 2) baseThresh = 44;
  else baseThresh = 64;

  var rateFactor = 1.35 - 0.74 * tactic.fireRate;
  if (ctx.aggressiveMode) rateFactor *= 0.84;
  else if (ctx.defensiveMode) rateFactor *= 1.15;

  var threshold = baseThresh * rateFactor;
  var fire = false;
  var finalAim = Math.atan2(rankedEnemies[0].y - me.y, rankedEnemies[0].x - me.x);

  if (bestShot) {
    finalAim = bestShot.aim;
    if (canFire && (bestShot.score >= threshold || (bestShot.bounces === 0 && bestShot.tof < 0.45))) {
      fire = true;
    }
  } else if (rankedEnemies[0]) {
    var topE = rankedEnemies[0];
    var topH = enemyHist[topE.id];
    var fSol = _solveClampedIntercept(geo, me.x, me.y, topE, topH, rules.bulletSpeed, 0.75);
    finalAim = fSol.aim;
  }

  return { aim: finalAim, fire: fire, bestShot: bestShot, canFire: canFire, myLive: myLive };
}

function decide(state, memory) {
  var mem = (memory && typeof memory === "object") ? memory : {};
  var me = (state && state.me) ? state.me : { id: 1, team: 0, x: 550, y: 550, angle: 0, aim: 0, cooldown: 0 };
  var rulesRaw = (state && state.rules) || {};
  var rules = {
    reload: _isNum(rulesRaw.reload) ? rulesRaw.reload : 0.2,
    bulletSpeed: _isNum(rulesRaw.bulletSpeed) ? rulesRaw.bulletSpeed : 270,
    bulletLife: _isNum(rulesRaw.bulletLife) ? rulesRaw.bulletLife : 5,
    maxBounces: _isNum(rulesRaw.maxBounces) ? rulesRaw.maxBounces : 6,
    maxLiveShells: _isNum(rulesRaw.maxLiveShells) ? rulesRaw.maxLiveShells : 8,
    hz: _isNum(rulesRaw.hz) ? rulesRaw.hz : 60
  };

  var tactic = _parseTactic(state ? state.tactic : null);
  var geo = _buildMapGeo(state || {});
  var enemies = (state && Array.isArray(state.enemies)) ? state.enemies : [];
  var scores = (state && state.scores) || {};
  var now = (state && _isNum(state.t)) ? state.t : 0;

  var myScore = _isNum(scores[me.team]) ? scores[me.team] : 0;
  var maxEnemyScore = -1;
  var i;
  for (i = 0; i < enemies.length; i++) {
    if (!enemies[i]) continue;
    var es = _isNum(scores[enemies[i].team]) ? scores[enemies[i].team] : 0;
    if (es > maxEnemyScore) maxEnemyScore = es;
  }

  var safeLead = tactic.holdLead && enemies.length > 0 && (
    (myScore >= maxEnemyScore + 2 && now > 46) ||
    (myScore > maxEnemyScore && now > 52) ||
    (enemies.length === 1 && myScore > maxEnemyScore && now > 48)
  );
  var trailingLate = enemies.length > 0 && myScore <= maxEnemyScore && now > 30;

  var defensiveMode = (tactic.posture === "defensive") || safeLead;
  var aggressiveMode = !defensiveMode && (tactic.posture === "aggressive" || tactic.posture === "hunter" || trailingLate);
  var needKills = aggressiveMode || (myScore <= maxEnemyScore && now > 18);

  var idealRange = tactic.engageRange;
  if (defensiveMode) idealRange = Math.max(idealRange, 355);
  else if (aggressiveMode) idealRange = Math.min(idealRange, 225);
  idealRange = _clamp(idealRange - (tactic.risk - 0.5) * 90, 130, 520);

  var ctx = {
    myScore: myScore,
    maxEnemyScore: maxEnemyScore,
    defensiveMode: defensiveMode,
    aggressiveMode: aggressiveMode,
    needKills: needKills,
    idealRange: idealRange
  };

  var enemyHist = _updateEnemyHistory(state, mem);
  var segs = _predictBullets(geo, state, mem, rules, 2.35);
  var zoneInfo = _getZoneInfo(state, geo);
  var threatInfo = _analyzeEnemyThreats(geo, enemies, enemyHist, segs);
  var traps = threatInfo.traps;
  var underFire = threatInfo.underFire;

  var prioMap = {};
  var ranked = [];
  for (i = 0; i < enemies.length; i++) {
    var e = enemies[i];
    if (!e) continue;
    var dist = _hypot(e.x - me.x, e.y - me.y);
    var eScore = _isNum(scores[e.team]) ? scores[e.team] : 0;
    var prio = 1.0 + 240 / (dist + 150);

    if (e.team === tactic.focusTeam) prio *= 2.25;
    else if (e.team === tactic.avoidTeam && dist > 190) prio *= 0.45;

    if (eScore >= myScore && now > 18) {
      prio *= (1.28 + Math.min(3, eScore - myScore) * 0.24);
    }
    if (tactic.posture === "hunter" && eScore === maxEnemyScore && maxEnemyScore > 0) {
      prio *= 1.38;
    }

    // Prioritize enemies already forced to dodge bullets (prime kill-steal / trap opportunity)
    if (underFire[e.id] > 0) {
      prio *= (1.16 + Math.min(2, underFire[e.id]) * 0.10);
    }

    var eh = enemyHist[e.id];
    var eSpd = eh ? _hypot(eh.svx, eh.svy) : 0;
    if (eSpd < 26) prio *= 1.22;
    if (_wallClearance(geo, e.x, e.y) < 34) prio *= 1.20;
    var eCell = _cellIdx(geo, e.x, e.y);
    if ((geo.grid.deg[eCell] || 8) <= 3) prio *= 1.15;

    if (tactic.posture === "opportunist") {
      var nearOthers = 0;
      for (var k = 0; k < enemies.length; k++) {
        if (k !== i && enemies[k] && _hypot(e.x - enemies[k].x, e.y - enemies[k].y) < 260) nearOthers++;
      }
      if (nearOthers === 0) prio *= 1.25;
    }

    prioMap[e.id] = prio;
    ranked.push(e);
  }
  ranked.sort(function (a, b) { return (prioMap[b.id] || 0) - (prioMap[a.id] || 0); });
  var primaryTarget = ranked.length > 0 ? ranked[0] : null;

  var movePlan = _planMovement(geo, state, mem, segs, tactic, ctx, zoneInfo, primaryTarget);
  var moveRad = movePlan ? _wrapRad(movePlan.dir) : _inAngle(me.angle);
  var moveSpd = movePlan ? _clamp(movePlan.speed, 0, 1) : 0;
  var movePath = movePlan ? movePlan.path : [{ t: 0, x: me.x, y: me.y }, { t: 1, x: me.x, y: me.y }];

  var shotPlan = _planShot(geo, state, mem, rules, movePath, enemyHist, prioMap, ranked, traps, tactic, ctx);
  var aimRad = _wrapRad(shotPlan.aim);
  var doFire = !!shotPlan.fire;

  var moveOut = _outAngle(moveRad);
  var aimOut = _outAngle(aimRad);

  mem.prevMoveRad = moveRad;
  mem.prevX = me.x;
  mem.prevY = me.y;
  if (doFire) {
    mem.shotAlt = ((mem.shotAlt || 0) + 1) % 100000;
    if (!Array.isArray(mem.recentShots)) mem.recentShots = [];
    if (shotPlan.bestShot) {
      mem.recentShots.push({
        targetId: shotPlan.bestShot.targetId,
        aim: aimRad,
        impactDir: shotPlan.bestShot.impactDir,
        t: now
      });
      if (mem.recentShots.length > 4) mem.recentShots.shift();
    }
  }

  var why = "控图巡航";
  if (movePlan && movePlan.minDist < _HIT_R + 18) {
    why = doFire ? "避弹反击" : "紧急避弹";
  } else if (zoneInfo.active && _hypot(me.x - zoneInfo.x, me.y - zoneInfo.y) > zoneInfo.r - 85) {
    why = "进圈卡位";
  } else if (doFire && shotPlan.bestShot) {
    if (shotPlan.bestShot.isTrap) why = "封路夹击";
    else why = shotPlan.bestShot.bounces > 0 ? "反弹狙击" : "预判直射";
  } else if (safeLead) {
    why = "领先保胜";
  } else if (trailingLate) {
    why = "绕障追击";
  } else if (primaryTarget) {
    why = "寻线压制";
  }

  var fPath = [];
  for (i = 0; i < movePath.length && fPath.length < 14; i++) {
    fPath.push([_r2(movePath[i].t), _r1(movePath[i].x), _r1(movePath[i].y)]);
  }
  var fDanger = [];
  for (i = 0; i < segs.length && fDanger.length < 12; i++) {
    var sg = segs[i];
    if (!sg.lethal || sg.t0 > 0.75) continue;
    var tMid = Math.min(sg.t1, sg.t0 + 0.18);
    var dtS = tMid - sg.t0;
    var dxS = sg.x0 + sg.vx * dtS;
    var dyS = sg.y0 + sg.vy * dtS;
    if (_hypot(dxS - me.x, dyS - me.y) < 300) {
      fDanger.push([_r1(dxS), _r1(dyS), _HIT_R]);
    }
  }

  return {
    move: _isNum(moveOut) ? moveOut : 0,
    speed: _isNum(moveSpd) ? moveSpd : 0,
    aim: _isNum(aimOut) ? aimOut : 0,
    fire: doFire,
    why: why,
    forecast: { path: fPath, danger: fDanger }
  };
}