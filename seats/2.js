/*
 * 八角笼 (Octagon) - 选手 C 原创参战程序 (CUP-08-v8)
 *
 * ==================== 第二轮暂停指挥 state.tactic 字段说明 ====================
 * 指挥员在第二轮可通过 order.json 的 params 传入以下普通 JSON 字段（空对象沿用当前值）：
 *
 * 1. reset (boolean)
 *    - true: 复位所有已存战术参数，恢复默认自适应策略。
 *
 * 2. mode (string)
 *    - "auto"       : (默认) 按存活队数、比分领先/落后关系、剩余时间与缩圈状态自动切换
 *    - "aggressive" : 激进猎杀，压近交战距离，积极倾泻火力，适合比分落后追分或残局强吃
 *    - "balanced"   : 均衡控场，维持中距离与掩体 1v1 射界切割
 *    - "survival"   : 生存优先，拉大距离、藏入掩体阴影、多留自卫弹，适合唯一领先保胜到点
 *    - "center"     : 抢占场地内圈，适合平分临近 60 秒即将进入缩圈加时
 *    - "edge"       : 外环游走清边，适合开局多车混战避免中心腹背受敌
 *
 * 3. focusTeam (number, 0..7 或 -1) / focusTeams (number[])
 *    - 指定优先集火猎杀的敌方队伍编号（0~7 对应 A~H），-1 表示自动按威胁与比分选择。
 *
 * 4. avoidTeam (number, 0..7 或 -1) / avoidTeams (number[])
 *    - 指定尽量拉开距离、规避正面硬拼的敌方队伍编号，-1 表示不刻意规避特定队。
 *
 * 5. preferredRange (number, 130..720)
 *    - 期望与主目标维持的交战距离（地图单位）。未指定时按模式自动调节（约 220~430）。
 *
 * 6. risk (number, 0..1)
 *    - 风险与火力压制偏好：0 极稳健避弹惜弹，0.5 默认均衡，1 高进攻与远程弹幕压制。
 *
 * 7. approach (string)
 *    - 绕敌与游走旋向偏好："auto" (默认) | "left" (逆时针迂回) | "right" (顺时针迂回)。
 *
 * 8. anchor (object | null)
 *    - 战略驻留锚点：{ "x": 320, "y": 550, "weight": 0.5 }，weight 范围 0..1，引导向指定掩体区靠拢。
 *
 * 9. bankShot (boolean)
 *    - 默认 true，是否启用外框与内墙多阶几何反弹盲狙。
 *
 * 10. reserveAmmo (number, 0..4)
 *     - 保留的近身自卫炮弹槽位数（未指定时按局势自动保留 1~2 发防贴脸突袭）。
 *
 * 11. fireBias (number, 0.5..1.8)
 *     - 开火积极度倍率，默认 1.0；>1 更积极远射压制，<1 更严格要求高命中率。
 * ============================================================================
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const R_TANK = 14;
const R_BULLET = 4;
const R_HIT = R_TANK + R_BULLET; // 18
const BARREL_LEN = 21;
const DEFAULT_TANK_SPEED = 100;

let cachedMap = null;

function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : (v > hi ? hi : v);
}

function normDeg(deg) {
  if (!Number.isFinite(deg)) return 0;
  let d = deg % 360;
  if (d >= 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

function cleanWhy(text) {
  if (!text) return "";
  return String(text).replace(/[<>\r\n]/g, "").slice(0, 24);
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function resolveActiveTacticObject(rawTactic, mem) {
  if (!mem.savedTactic || typeof mem.savedTactic !== "object") {
    mem.savedTactic = {};
  }
  if (rawTactic && typeof rawTactic === "object" && !Array.isArray(rawTactic)) {
    const keys = Object.keys(rawTactic);
    if (keys.length > 0) {
      if (rawTactic.reset === true) {
        mem.savedTactic = {};
      } else {
        const copy = {};
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
          copy[k] = rawTactic[k];
        }
        mem.savedTactic = copy;
      }
    }
  }
  return mem.savedTactic;
}

function parseTeamSet(singleVal, listVal) {
  const map = {};
  let hasAny = false;
  if (Number.isFinite(singleVal) && singleVal >= 0 && singleVal <= 7) {
    map[Math.floor(singleVal)] = true;
    hasAny = true;
  }
  if (Array.isArray(listVal)) {
    for (let i = 0; i < listVal.length; i++) {
      const v = listVal[i];
      if (Number.isFinite(v) && v >= 0 && v <= 7) {
        map[Math.floor(v)] = true;
        hasAny = true;
      }
    }
  }
  return hasAny ? map : null;
}

function parseTactic(t, state, me, enemies) {
  const isReset = Boolean(t.reset);

  let mode = "auto";
  if (!isReset && typeof t.mode === "string") {
    const m = t.mode.toLowerCase();
    if (m === "auto" || m === "aggressive" || m === "balanced" || m === "survival" || m === "center" || m === "edge") {
      mode = m;
    }
  }

  const focusMap = isReset ? null : parseTeamSet(t.focusTeam, t.focusTeams);
  const avoidMap = isReset ? null : parseTeamSet(t.avoidTeam, t.avoidTeams);

  let approach = "auto";
  if (!isReset && typeof t.approach === "string") {
    const ap = t.approach.toLowerCase();
    if (ap === "left" || ap === "counter") approach = "left";
    else if (ap === "right" || ap === "clockwise") approach = "right";
  }

  let anchor = null;
  if (!isReset && t.anchor && typeof t.anchor === "object" && Number.isFinite(t.anchor.x) && Number.isFinite(t.anchor.y)) {
    anchor = {
      x: clamp(t.anchor.x, 0, state.width || 1100),
      y: clamp(t.anchor.y, 0, state.height || 1100),
      weight: Number.isFinite(t.anchor.weight) ? clamp(t.anchor.weight, 0, 1) : 0.45
    };
  }

  const bankShot = (!isReset && typeof t.bankShot === "boolean") ? t.bankShot : true;
  const fireBias = (!isReset && Number.isFinite(t.fireBias)) ? clamp(t.fireBias, 0.5, 1.8) : 1.0;

  // 统计场上存活各队比分与领先态势
  const scores = Array.isArray(state.scores) ? state.scores : [];
  const myScore = Number.isFinite(scores[me.team]) ? scores[me.team] : 0;
  const seenTeams = {};
  let enemyTeamCount = 0;
  let maxEnemyScore = -1;
  let topEnemyTeam = -1;

  for (let i = 0; i < enemies.length; i++) {
    const et = enemies[i].team;
    if (!seenTeams[et]) {
      seenTeams[et] = true;
      enemyTeamCount++;
    }
    const sc = Number.isFinite(scores[et]) ? scores[et] : 0;
    if (sc > maxEnemyScore) {
      maxEnemyScore = sc;
      topEnemyTeam = et;
    }
  }
  if (maxEnemyScore < 0) maxEnemyScore = 0;

  const gameTime = Number.isFinite(state.t) ? state.t : 0;
  const zoneActive = Boolean(state.zone && state.zone.active);
  const soleLeader = enemyTeamCount > 0 && myScore > maxEnemyScore;
  const trailing = enemyTeamCount > 0 && myScore < maxEnemyScore;
  const tiedTop = enemyTeamCount > 0 && myScore === maxEnemyScore;

  let effectiveMode = mode;
  if (effectiveMode === "auto") {
    if (zoneActive) {
      effectiveMode = "center";
    } else if (trailing && gameTime >= 35) {
      // 常规 60 秒结束时落后队直接淘汰，必须提早主动追分或击杀榜首车
      effectiveMode = "aggressive";
    } else if (soleLeader && gameTime >= 34) {
      // 唯一最高分活到 60 秒直接获胜，切入稳健控场保活
      effectiveMode = "survival";
    } else if (tiedTop && gameTime >= 50) {
      // 平分临近加时缩圈，提前抢占中心有利位置
      effectiveMode = "center";
    } else if (enemyTeamCount >= 4 && gameTime < 44) {
      effectiveMode = "edge";
    } else if (enemyTeamCount === 1) {
      effectiveMode = (soleLeader && gameTime >= 44) ? "balanced" : "aggressive";
    } else {
      effectiveMode = "balanced";
    }
  }

  let risk = 0.52;
  if (!isReset && Number.isFinite(t.risk)) {
    risk = clamp(t.risk, 0, 1);
  } else {
    if (effectiveMode === "aggressive") {
      risk = (trailing && gameTime >= 48) ? 0.86 : 0.74;
    } else if (effectiveMode === "survival") {
      risk = 0.24;
    } else if (effectiveMode === "edge") {
      risk = 0.48;
    } else {
      risk = 0.54;
    }
  }

  let defaultRange = 305;
  if (effectiveMode === "aggressive") defaultRange = (trailing && gameTime >= 48) ? 215 : 245;
  else if (effectiveMode === "survival") defaultRange = 425;
  else if (effectiveMode === "edge") defaultRange = 345;
  else if (effectiveMode === "center") defaultRange = 280;

  const preferredRange = (!isReset && Number.isFinite(t.preferredRange))
    ? clamp(t.preferredRange, 130, 720)
    : defaultRange;

  let defaultReserve = enemyTeamCount >= 4 ? 2 : 1;
  if (effectiveMode === "survival") defaultReserve = 2;
  if (effectiveMode === "aggressive" && (enemyTeamCount <= 2 || (trailing && gameTime >= 50))) {
    defaultReserve = 1;
  }
  const reserveAmmo = (!isReset && Number.isFinite(t.reserveAmmo))
    ? Math.round(clamp(t.reserveAmmo, 0, 4))
    : defaultReserve;

  return {
    mode: effectiveMode,
    rawMode: mode,
    risk,
    focusMap,
    avoidMap,
    preferredRange,
    approach,
    anchor,
    bankShot,
    reserveAmmo,
    fireBias,
    myScore,
    maxEnemyScore,
    topEnemyTeam,
    soleLeader,
    trailing,
    tiedTop,
    enemyTeamCount
  };
}

function buildMapSignature(state) {
  const w = state.width || 1100;
  const h = state.height || 1100;
  const poly = Array.isArray(state.polygon) ? state.polygon : [];
  const walls = Array.isArray(state.walls) ? state.walls : [];
  let sig = w + "x" + h + "|p" + poly.length;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    sig += ";" + Math.round((p.x || 0) * 10) + "," + Math.round((p.y || 0) * 10);
  }
  sig += "|w" + walls.length;
  for (let i = 0; i < walls.length; i++) {
    const wl = walls[i];
    if (!wl) continue;
    sig += ";" + Math.round((wl.x || 0) * 10) + "," + Math.round((wl.y || 0) * 10) +
      "," + Math.round((wl.w || 0) * 10) + "," + Math.round((wl.h || 0) * 10) +
      "," + Math.round((wl.angle || 0) * 10);
  }
  return sig;
}

function getMap(state) {
  const sig = buildMapSignature(state);
  if (cachedMap && cachedMap.sig === sig) return cachedMap;

  const width = state.width || 1100;
  const height = state.height || 1100;
  const rawPoly = (Array.isArray(state.polygon) && state.polygon.length >= 3)
    ? state.polygon
    : [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];

  const poly = [];
  let cxSum = 0;
  let cySum = 0;
  for (let i = 0; i < rawPoly.length; i++) {
    const px = Number(rawPoly[i].x) || 0;
    const py = Number(rawPoly[i].y) || 0;
    poly.push({ x: px, y: py });
    cxSum += px;
    cySum += py;
  }
  const centerX = poly.length > 0 ? cxSum / poly.length : width * 0.5;
  const centerY = poly.length > 0 ? cySum / poly.length : height * 0.5;

  // 有向面积严格确定任意简单多边形的内部朝向
  let area2 = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area2 += a.x * b.y - b.x * a.y;
  }
  const orient = area2 >= 0 ? 1 : -1;

  const edges = [];
  const mirrorPlanes = [];
  let crossSign = 0;
  let isConvex = true;

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const c = poly[(i + 2) % poly.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const tx = dx / len;
    const ty = dy / len;
    const nx = orient > 0 ? -ty : ty;
    const ny = orient > 0 ? tx : -tx;
    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5;

    edges.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, tx, ty, len, nx, ny });
    mirrorPlanes.push({
      px: midX,
      py: midY,
      nx,
      ny,
      tx,
      ty,
      halfLen: len * 0.5,
      isOuter: true
    });

    const dx2 = c.x - b.x;
    const dy2 = c.y - b.y;
    const cr = dx * dy2 - dy * dx2;
    if (Math.abs(cr) > 1e-3) {
      const s = cr > 0 ? 1 : -1;
      if (crossSign === 0) crossSign = s;
      else if (crossSign !== s) isConvex = false;
    }
  }

  const rawWalls = Array.isArray(state.walls) ? state.walls : [];
  const walls = [];
  for (let i = 0; i < rawWalls.length; i++) {
    const rw = rawWalls[i];
    if (!rw) continue;
    const w = Number(rw.w) || 0;
    const h = Number(rw.h) || 0;
    if (w <= 0 || h <= 0) continue;
    const x = Number(rw.x) || 0;
    const y = Number(rw.y) || 0;
    const angle = Number(rw.angle) || 0;
    const rad = angle * DEG2RAD;
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    const vx = -Math.sin(rad);
    const vy = Math.cos(rad);
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const hw = w * 0.5;
    const hh = h * 0.5;
    const diag = Math.hypot(hw, hh);
    walls.push({ cx, cy, hw, hh, ux, uy, vx, vy, diag });

    mirrorPlanes.push(
      { px: cx + hw * ux, py: cy + hw * uy, nx: ux, ny: uy, tx: vx, ty: vy, halfLen: hh, isOuter: false },
      { px: cx - hw * ux, py: cy - hw * uy, nx: -ux, ny: -uy, tx: vx, ty: vy, halfLen: hh, isOuter: false },
      { px: cx + hh * vx, py: cy + hh * vy, nx: vx, ny: vy, tx: ux, ty: uy, halfLen: hw, isOuter: false },
      { px: cx - hh * vx, py: cy - hh * vy, nx: -vx, ny: -vy, tx: ux, ty: uy, halfLen: hw, isOuter: false }
    );
  }

  cachedMap = {
    sig,
    width,
    height,
    centerX,
    centerY,
    poly,
    edges,
    isConvex,
    walls,
    mirrorPlanes
  };
  return cachedMap;
}

function pointInPolygon(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = ((yi > py) !== (yj > py)) &&
      (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function minWallDistance(px, py, map) {
  let minD = 1e9;
  const edges = map.edges;
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (map.isConvex) {
      const sd = (px - e.ax) * e.nx + (py - e.ay) * e.ny;
      if (sd < minD) minD = sd;
    } else {
      const proj = clamp((px - e.ax) * e.tx + (py - e.ay) * e.ty, 0, e.len);
      const qx = e.ax + e.tx * proj;
      const qy = e.ay + e.ty * proj;
      const d = Math.hypot(px - qx, py - qy);
      if (d < minD) minD = d;
    }
  }
  if (!map.isConvex && !pointInPolygon(px, py, map.poly)) {
    minD = -Math.abs(minD);
  }

  const walls = map.walls;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const rdx = px - w.cx;
    const rdy = py - w.cy;
    if (Math.abs(rdx) > w.diag + 180 || Math.abs(rdy) > w.diag + 180) continue;
    const lx = rdx * w.ux + rdy * w.uy;
    const ly = rdx * w.vx + rdy * w.vy;
    const qx = clamp(lx, -w.hw, w.hw);
    const qy = clamp(ly, -w.hh, w.hh);
    const dlx = lx - qx;
    const dly = ly - qy;
    if (dlx !== 0 || dly !== 0) {
      const d = Math.hypot(dlx, dly);
      if (d < minD) minD = d;
    } else {
      const penX = w.hw - Math.abs(lx);
      const penY = w.hh - Math.abs(ly);
      const d = -Math.min(penX, penY);
      if (d < minD) minD = d;
    }
  }
  return minD;
}

function resolveCirclePosition(px, py, radius, map, obstacles) {
  let x = px;
  let y = py;

  for (let iter = 0; iter < 2; iter++) {
    const edges = map.edges;
    if (map.isConvex) {
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const sd = (x - e.ax) * e.nx + (y - e.ay) * e.ny;
        if (sd < radius) {
          const push = radius - sd;
          x += e.nx * push;
          y += e.ny * push;
        }
      }
    } else {
      const inside = pointInPolygon(x, y, map.poly);
      if (!inside) {
        let bestD = 1e9;
        let bx = x, by = y;
        for (let i = 0; i < edges.length; i++) {
          const e = edges[i];
          const proj = clamp((x - e.ax) * e.tx + (y - e.ay) * e.ty, 0, e.len);
          const qx = e.ax + e.tx * proj;
          const qy = e.ay + e.ty * proj;
          const d = Math.hypot(x - qx, y - qy);
          if (d < bestD) {
            bestD = d;
            bx = qx + e.nx * radius;
            by = qy + e.ny * radius;
          }
        }
        x = bx;
        y = by;
      } else {
        for (let i = 0; i < edges.length; i++) {
          const e = edges[i];
          const proj = clamp((x - e.ax) * e.tx + (y - e.ay) * e.ty, 0, e.len);
          const qx = e.ax + e.tx * proj;
          const qy = e.ay + e.ty * proj;
          const dx = x - qx;
          const dy = y - qy;
          const d = Math.hypot(dx, dy);
          if (d < radius) {
            if (d > 1e-6) {
              x = qx + (dx / d) * radius;
              y = qy + (dy / d) * radius;
            } else {
              x += e.nx * radius;
              y += e.ny * radius;
            }
          }
        }
      }
    }

    const walls = map.walls;
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      const rdx = x - w.cx;
      const rdy = y - w.cy;
      const maxR = w.diag + radius + 2;
      if (rdx * rdx + rdy * rdy > maxR * maxR) continue;
      const lx = rdx * w.ux + rdy * w.uy;
      const ly = rdx * w.vx + rdy * w.vy;
      const qx = clamp(lx, -w.hw, w.hw);
      const qy = clamp(ly, -w.hh, w.hh);
      const dlx = lx - qx;
      const dly = ly - qy;
      if (dlx !== 0 || dly !== 0) {
        const d = Math.hypot(dlx, dly);
        if (d < radius && d > 1e-8) {
          const push = (radius - d) / d;
          const nlx = dlx * push;
          const nly = dly * push;
          x += nlx * w.ux + nly * w.vx;
          y += nlx * w.uy + nly * w.vy;
        }
      } else {
        const penX = w.hw - Math.abs(lx);
        const penY = w.hh - Math.abs(ly);
        if (penX < penY) {
          const sx = lx >= 0 ? 1 : -1;
          const push = penX + radius;
          x += sx * push * w.ux;
          y += sx * push * w.uy;
        } else {
          const sy = ly >= 0 ? 1 : -1;
          const push = penY + radius;
          x += sy * push * w.vx;
          y += sy * push * w.vy;
        }
      }
    }

    if (obstacles && obstacles.length > 0) {
      for (let i = 0; i < obstacles.length; i++) {
        const ob = obstacles[i];
        const minDist = radius + (ob.r || R_TANK);
        const dx = x - ob.x;
        const dy = y - ob.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minDist * minDist) {
          const d = Math.sqrt(d2);
          if (d > 1e-6) {
            const push = (minDist - d) / d;
            x += dx * push;
            y += dy * push;
          } else {
            x += minDist;
          }
        }
      }
    }
  }

  return { x, y };
}

function raycastWalls(ox, oy, dx, dy, maxDist, r, map) {
  let bestDist = maxDist;
  let hit = false;
  let bestNx = 0;
  let bestNy = 0;

  const edges = map.edges;
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const denom = dx * e.nx + dy * e.ny;
    if (denom < -1e-6) {
      const distFromLine = (ox - e.ax) * e.nx + (oy - e.ay) * e.ny - r;
      if (distFromLine <= 0 && distFromLine > -r - 3.0) {
        const proj0 = (ox - e.ax) * e.tx + (oy - e.ay) * e.ty;
        if (proj0 >= -r && proj0 <= e.len + r) {
          bestDist = 0;
          bestNx = e.nx;
          bestNy = e.ny;
          hit = true;
          break;
        }
      }
      const s = -distFromLine / denom;
      if (s >= 0 && s < bestDist) {
        const hx = ox + dx * s;
        const hy = oy + dy * s;
        const proj = (hx - e.ax) * e.tx + (hy - e.ay) * e.ty;
        if (proj >= 0 && proj <= e.len) {
          bestDist = s;
          bestNx = e.nx;
          bestNy = e.ny;
          hit = true;
        }
      }
    }
  }

  if (!map.isConvex && bestDist > 0) {
    const poly = map.poly;
    for (let i = 0; i < poly.length; i++) {
      const v = poly[i];
      const fx = ox - v.x;
      const fy = oy - v.y;
      const b = fx * dx + fy * dy;
      if (b >= 0) continue;
      const c = fx * fx + fy * fy - r * r;
      if (c <= 0) {
        bestDist = 0;
        const d = Math.hypot(fx, fy) || 1;
        bestNx = fx / d;
        bestNy = fy / d;
        hit = true;
        break;
      }
      const disc = b * b - c;
      if (disc >= 0) {
        const s = -b - Math.sqrt(disc);
        if (s >= 0 && s < bestDist) {
          bestDist = s;
          const hx = ox + dx * s - v.x;
          const hy = oy + dy * s - v.y;
          const d = Math.hypot(hx, hy) || 1;
          bestNx = hx / d;
          bestNy = hy / d;
          hit = true;
        }
      }
    }
  }

  const walls = map.walls;
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i];
    const relX = ox - w.cx;
    const relY = oy - w.cy;
    const lox = relX * w.ux + relY * w.uy;
    const loy = relX * w.vx + relY * w.vy;
    const ldx = dx * w.ux + dy * w.uy;
    const ldy = dy * w.vx + dy * w.vy;

    const ehw = w.hw + r;
    const ehh = w.hh + r;

    let tmin = 0;
    let tmax = bestDist;
    if (Math.abs(ldx) < 1e-8) {
      if (lox < -ehw || lox > ehw) continue;
    } else {
      let t1 = (-ehw - lox) / ldx;
      let t2 = (ehw - lox) / ldx;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    if (Math.abs(ldy) < 1e-8) {
      if (loy < -ehh || loy > ehh) continue;
    } else {
      let t1 = (-ehh - loy) / ldy;
      let t2 = (ehh - loy) / ldy;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }

    const qx0 = clamp(lox, -w.hw, w.hw);
    const qy0 = clamp(loy, -w.hh, w.hh);
    const dlx0 = lox - qx0;
    const dly0 = loy - qy0;
    const d0Sq = dlx0 * dlx0 + dly0 * dly0;
    if (d0Sq <= r * r + 1e-4) {
      let lnx = 0, lny = 0;
      if (d0Sq > 1e-8) {
        const d0 = Math.sqrt(d0Sq);
        lnx = dlx0 / d0;
        lny = dly0 / d0;
      } else {
        const px = w.hw - Math.abs(lox);
        const py = w.hh - Math.abs(loy);
        if (px < py) lnx = lox >= 0 ? 1 : -1;
        else lny = loy >= 0 ? 1 : -1;
      }
      if (ldx * lnx + ldy * lny < -1e-6) {
        bestDist = 0;
        bestNx = lnx * w.ux + lny * w.vx;
        bestNy = lnx * w.uy + lny * w.vy;
        hit = true;
        break;
      }
    }

    if (ldx > 1e-6) {
      const s = (-ehw - lox) / ldx;
      if (s >= 0 && s < bestDist) {
        const yy = loy + ldy * s;
        if (yy >= -w.hh && yy <= w.hh) {
          bestDist = s;
          bestNx = -w.ux;
          bestNy = -w.uy;
          hit = true;
        }
      }
    } else if (ldx < -1e-6) {
      const s = (ehw - lox) / ldx;
      if (s >= 0 && s < bestDist) {
        const yy = loy + ldy * s;
        if (yy >= -w.hh && yy <= w.hh) {
          bestDist = s;
          bestNx = w.ux;
          bestNy = w.uy;
          hit = true;
        }
      }
    }

    if (ldy > 1e-6) {
      const s = (-ehh - loy) / ldy;
      if (s >= 0 && s < bestDist) {
        const xx = lox + ldx * s;
        if (xx >= -w.hw && xx <= w.hw) {
          bestDist = s;
          bestNx = -w.vx;
          bestNy = -w.vy;
          hit = true;
        }
      }
    } else if (ldy < -1e-6) {
      const s = (ehh - loy) / ldy;
      if (s >= 0 && s < bestDist) {
        const xx = lox + ldx * s;
        if (xx >= -w.hw && xx <= w.hw) {
          bestDist = s;
          bestNx = w.vx;
          bestNy = w.vy;
          hit = true;
        }
      }
    }

    for (let cxSign = -1; cxSign <= 1; cxSign += 2) {
      const kx = cxSign * w.hw;
      for (let cySign = -1; cySign <= 1; cySign += 2) {
        const ky = cySign * w.hh;
        const fx = lox - kx;
        const fy = loy - ky;
        const b = fx * ldx + fy * ldy;
        if (b >= 0) continue;
        const c = fx * fx + fy * fy - r * r;
        const disc = b * b - c;
        if (disc >= 0) {
          const s = -b - Math.sqrt(disc);
          if (s >= 0 && s < bestDist) {
            bestDist = s;
            const hx = fx + ldx * s;
            const hy = fy + ldy * s;
            const hd = Math.hypot(hx, hy) || 1;
            const lnx = hx / hd;
            const lny = hy / hd;
            bestNx = lnx * w.ux + lny * w.vx;
            bestNy = lnx * w.uy + lny * w.vy;
            hit = true;
          }
        }
      }
    }
  }

  return { hit, dist: bestDist, nx: bestNx, ny: bestNy };
}

function hasLineOfSight(x1, y1, x2, y2, clearance, map) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-4) return true;
  const res = raycastWalls(x1, y1, dx / dist, dy / dist, dist, clearance, map);
  return !res.hit;
}

function computeMuzzlePoint(mx, my, cosA, sinA, map, tanks) {
  let maxD = BARREL_LEN;
  let blockedByWall = false;
  const wallHit = raycastWalls(mx, my, cosA, sinA, BARREL_LEN, R_BULLET, map);
  if (wallHit.hit && wallHit.dist < maxD) {
    maxD = Math.max(0, wallHit.dist - 0.25);
    if (wallHit.dist < BARREL_LEN - 0.5) blockedByWall = true;
  }
  if (tanks) {
    for (let i = 0; i < tanks.length; i++) {
      const tk = tanks[i];
      const fx = mx - tk.x;
      const fy = my - tk.y;
      const b = fx * cosA + fy * sinA;
      const c = fx * fx + fy * fy - R_HIT * R_HIT;
      if (c <= 0) {
        maxD = 0;
        break;
      }
      if (b < 0) {
        const disc = b * b - c;
        if (disc >= 0) {
          const s = -b - Math.sqrt(disc);
          if (s >= 0 && s < maxD) maxD = Math.max(0, s - 0.25);
        }
      }
    }
  }
  return {
    x: mx + cosA * maxD,
    y: my + sinA * maxD,
    dist: maxD,
    blockedByWall
  };
}

function traceBullet(x0, y0, vx0, vy0, remLife, startBounces, maxBounces, map) {
  const segs = [];
  const speed = Math.hypot(vx0, vy0);
  if (speed < 1e-3 || remLife <= 0) return segs;

  let cx = x0;
  let cy = y0;
  let vx = vx0;
  let vy = vy0;
  let curT = 0;
  let leftT = remLife;
  let bounces = startBounces | 0;
  const maxSegs = Math.max(1, (maxBounces - bounces) + 1);

  for (let step = 0; step < maxSegs && leftT > 1e-4; step++) {
    const dx = vx / speed;
    const dy = vy / speed;
    const maxDist = speed * leftT;
    const res = raycastWalls(cx, cy, dx, dy, maxDist, R_BULLET, map);

    const segDist = res.hit ? res.dist : maxDist;
    const dt = segDist / speed;
    const nx1 = cx + dx * segDist;
    const ny1 = cy + dy * segDist;

    if (dt > 1e-6 || !res.hit) {
      segs.push({
        t0: curT,
        t1: curT + dt,
        x0: cx,
        y0: cy,
        x1: nx1,
        y1: ny1,
        vx,
        vy,
        bounces
      });
    }

    if (!res.hit) break;
    if (bounces >= maxBounces) break;

    bounces++;
    curT += dt;
    leftT -= dt;
    const dotVN = vx * res.nx + vy * res.ny;
    vx = vx - 2 * dotVN * res.nx;
    vy = vy - 2 * dotVN * res.ny;
    cx = nx1 + res.nx * 0.08;
    cy = ny1 + res.ny * 0.08;
  }

  return segs;
}

function spaceTimeMinDist(ta, tb, xa, ya, vtx, vty, seg) {
  const tStart = ta > seg.t0 ? ta : seg.t0;
  const tEnd = tb < seg.t1 ? tb : seg.t1;
  if (tStart > tEnd) return null;

  const dt = tEnd - tStart;
  const dta = tStart - ta;
  const dts = tStart - seg.t0;
  const dx0 = (xa + vtx * dta) - (seg.x0 + seg.vx * dts);
  const dy0 = (ya + vty * dta) - (seg.y0 + seg.vy * dts);
  const rvx = vtx - seg.vx;
  const rvy = vty - seg.vy;

  let u = 0;
  if (dt > 1e-6) {
    const rv2 = rvx * rvx + rvy * rvy;
    if (rv2 > 1e-8) {
      u = -(dx0 * rvx + dy0 * rvy) / rv2;
      if (u < 0) u = 0;
      else if (u > dt) u = dt;
    }
  }
  const mx = dx0 + rvx * u;
  const my = dy0 + rvy * u;
  return {
    distSq: mx * mx + my * my,
    t: tStart + u
  };
}

function updateMemoryTrackers(state, mem, rules, me, enemies) {
  const now = Number.isFinite(state.t) ? state.t : 0;
  const hz = rules.hz || 60;
  const maxTankSpeed = rules.tankSpeed || rules.maxSpeed || DEFAULT_TANK_SPEED;

  if (!mem.inited || (Number.isFinite(state.tick) && state.tick === 0) || now < (mem.lastT || 0) - 0.001) {
    mem.inited = true;
    mem.lastT = now;
    if (!mem.savedTactic || typeof mem.savedTactic !== "object") mem.savedTactic = {};
    mem.bulletBirth = {};
    mem.enemyTrack = {};
    mem.lastMoveDeg = Number.isFinite(me.angle) ? me.angle : 0;
    mem.lastAimDeg = Number.isFinite(me.aim) ? me.aim : 0;
    mem.strafeDir = (me.id % 2 === 0) ? 1 : -1;
    mem.nextStrafeFlip = now + 0.82;
    mem.lastFlipT = now;
    mem.zonePrevR = null;
    mem.zonePrevT = null;
    mem.zoneShrinkRate = 0;
  }

  const dt = now - (mem.lastT || 0);

  // 1. 追踪场上子弹出生时刻以推算精确剩余弹寿
  if (!mem.bulletBirth || typeof mem.bulletBirth !== "object") mem.bulletBirth = {};
  const aliveBulletIds = {};
  const bullets = Array.isArray(state.bullets) ? state.bullets : [];
  for (let i = 0; i < bullets.length; i++) {
    const b = bullets[i];
    if (!b || b.id === undefined) continue;
    aliveBulletIds[b.id] = true;
    if (mem.bulletBirth[b.id] === undefined) {
      mem.bulletBirth[b.id] = Math.max(0, now - (dt > 0 && dt < 0.2 ? dt * 0.5 : 0));
    }
  }
  const bKeys = Object.keys(mem.bulletBirth);
  for (let i = 0; i < bKeys.length; i++) {
    const k = bKeys[i];
    if (!aliveBulletIds[k]) delete mem.bulletBirth[k];
  }

  // 2. 双尺度敌车速度追踪（快响应速度 fvx/fvy + 抗蛇皮慢趋势速度 svx/svy）
  if (!mem.enemyTrack || typeof mem.enemyTrack !== "object") mem.enemyTrack = {};
  const aliveEnemyIds = {};
  const alphaFast = (dt > 0 && dt < 0.5) ? clamp(dt / (0.042 + dt), 0.26, 0.82) : 0.6;
  const alphaSlow = (dt > 0 && dt < 0.5) ? clamp(dt / (0.20 + dt), 0.07, 0.38) : 0.25;

  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    aliveEnemyIds[e.id] = true;
    const prev = mem.enemyTrack[e.id];
    if (!prev || dt <= 1e-5 || dt > 1.0) {
      mem.enemyTrack[e.id] = {
        x: e.x,
        y: e.y,
        fvx: prev ? prev.fvx : 0,
        fvy: prev ? prev.fvy : 0,
        svx: prev ? prev.svx : 0,
        svy: prev ? prev.svy : 0,
        juke: prev ? prev.juke : 0,
        prevCooldown: e.cooldown || 0
      };
    } else {
      let ivx = (e.x - prev.x) / dt;
      let ivy = (e.y - prev.y) / dt;
      const spd = Math.hypot(ivx, ivy);
      const cap = maxTankSpeed * 1.15;
      if (spd > cap) {
        ivx = (ivx / spd) * cap;
        ivy = (ivy / spd) * cap;
      }
      const fvx = prev.fvx + alphaFast * (ivx - prev.fvx);
      const fvy = prev.fvy + alphaFast * (ivy - prev.fvy);
      const svx = prev.svx + alphaSlow * (ivx - prev.svx);
      const svy = prev.svy + alphaSlow * (ivy - prev.svy);

      const diffSpd = Math.hypot(fvx - svx, fvy - svy);
      const instantJuke = clamp(diffSpd / (maxTankSpeed * 0.95), 0, 1.2);
      const juke = clamp(prev.juke * 0.82 + instantJuke * 0.18, 0, 1);

      // 检测敌车刚向我方开火，触发横移折返假动作
      const aimToMe = Math.atan2(me.y - e.y, me.x - e.x) * RAD2DEG;
      const aimDiff = Math.abs(normDeg((e.aim || 0) - aimToMe));
      const distMe = Math.hypot(me.x - e.x, me.y - e.y);
      if (distMe < 480 && aimDiff < 24 && (e.cooldown || 0) > prev.prevCooldown + 0.08) {
        if (now - (mem.lastFlipT || 0) > 0.28) {
          mem.strafeDir = -mem.strafeDir;
          mem.lastFlipT = now;
          mem.nextStrafeFlip = now + 0.72;
        }
      }

      mem.enemyTrack[e.id] = {
        x: e.x,
        y: e.y,
        fvx,
        fvy,
        svx,
        svy,
        juke,
        prevCooldown: e.cooldown || 0
      };
    }
  }
  const eKeys = Object.keys(mem.enemyTrack);
  for (let i = 0; i < eKeys.length; i++) {
    const k = eKeys[i];
    if (!aliveEnemyIds[k]) delete mem.enemyTrack[k];
  }

  // 3. 缩圈精确收缩速率计算
  if (state.zone && state.zone.active && Number.isFinite(state.zone.radius)) {
    const zr = state.zone.radius;
    if (Number.isFinite(state.zone.endTick) && Number.isFinite(state.tick) && state.zone.endTick > state.tick) {
      const remSec = (state.zone.endTick - state.tick) / hz;
      mem.zoneShrinkRate = zr / Math.max(0.05, remSec);
    } else if (mem.zonePrevR !== null && dt > 1e-4 && zr <= mem.zonePrevR) {
      const instRate = (mem.zonePrevR - zr) / dt;
      mem.zoneShrinkRate = mem.zoneShrinkRate > 0
        ? mem.zoneShrinkRate * 0.7 + instRate * 0.3
        : instRate;
    } else if (mem.zoneShrinkRate <= 0) {
      mem.zoneShrinkRate = Math.max(18, zr / 30);
    }
    mem.zonePrevR = zr;
    mem.zonePrevT = now;
  } else {
    mem.zonePrevR = null;
    mem.zonePrevT = null;
    mem.zoneShrinkRate = 0;
  }

  // 4. 确定性周期横移变向
  if (now >= (mem.nextStrafeFlip || 0)) {
    const phase = ((state.tick || 0) * 7 + me.id * 13 + bullets.length * 5) % 11;
    mem.strafeDir = -mem.strafeDir;
    mem.nextStrafeFlip = now + 0.66 + phase * 0.055;
    mem.lastFlipT = now;
  }

  mem.lastT = now;
}

function stepEnemyWithVel(x0, y0, vx, vy, dt, map) {
  if (dt <= 0) return { x: x0, y: y0 };
  const spd = Math.hypot(vx, vy);
  if (spd < 1.8) return { x: x0, y: y0 };

  const steps = dt <= 0.45 ? 2 : (dt <= 1.2 ? 3 : 4);
  const subDt = dt / steps;
  let px = x0;
  let py = y0;
  for (let s = 0; s < steps; s++) {
    px += vx * subDt;
    py += vy * subDt;
    const res = resolveCirclePosition(px, py, R_TANK, map, null);
    px = res.x;
    py = res.y;
  }
  return { x: px, y: py };
}

function getEnemyHypotheses(track) {
  const fvx = track ? track.fvx : 0;
  const fvy = track ? track.fvy : 0;
  const svx = track ? track.svx : 0;
  const svy = track ? track.svy : 0;
  const juke = track ? (track.juke || 0) : 0;
  const fastSpd = Math.hypot(fvx, fvy);
  const slowSpd = Math.hypot(svx, svy);

  if (fastSpd < 6 && slowSpd < 6) {
    return [{ vx: 0, vy: 0, w: 1.0, tag: "direct" }];
  }

  const w1 = clamp(0.60 * (1 - 0.52 * juke), 0.24, 0.64);
  const w2 = clamp(0.27 + 0.22 * juke, 0.22, 0.48);
  const w3 = Math.max(0.10, 1.0 - w1 - w2);

  return [
    { vx: fvx, vy: fvy, w: w1, tag: "lead" },
    { vx: 0.30 * fvx + 0.58 * svx, vy: 0.30 * fvy + 0.58 * svy, w: w2, tag: "trend" },
    { vx: -0.18 * fvx + 0.22 * svx, vy: -0.18 * fvy + 0.22 * svy, w: w3, tag: "cutback" }
  ];
}

function buildEnemyProfiles(state, me, enemies, mem, tactic, map) {
  const scores = Array.isArray(state.scores) ? state.scores : [];
  const gameTime = Number.isFinite(state.t) ? state.t : 0;
  const profiles = [];

  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    const track = mem.enemyTrack[e.id] || { fvx: 0, fvy: 0, svx: 0, svy: 0, juke: 0 };
    const dx = e.x - me.x;
    const dy = e.y - me.y;
    const dist = Math.hypot(dx, dy);
    const los = hasLineOfSight(me.x, me.y, e.x, e.y, R_BULLET + 1.2, map);
    const aimToMe = Math.atan2(-dy, -dx) * RAD2DEG;
    const aimDiff = Math.abs(normDeg((e.aim || 0) - aimToMe));
    const aimingAtMe = aimDiff < 26;

    // 归一化战略价值系数（约 1.0 ~ 3.2）
    let targetValue = 1.0 + 0.42 / (1.0 + dist / 280);
    if (los) targetValue *= 1.18;
    if (dist < 220) targetValue *= 1.24;
    if (aimingAtMe && (e.cooldown || 0) < 0.14) targetValue *= 1.16;

    const eScore = Number.isFinite(scores[e.team]) ? scores[e.team] : 0;
    if (eScore > 0 && e.team === tactic.topEnemyTeam) {
      // 击毁存活榜首队可直接瓦解其到点获胜优势
      if (tactic.trailing && gameTime >= 25) targetValue *= 1.45;
      else if (gameTime >= 20) targetValue *= 1.22;
    }

    if (tactic.focusMap && tactic.focusMap[e.team]) {
      targetValue *= 1.95;
    }
    if (tactic.avoidMap && tactic.avoidMap[e.team] && dist > 175) {
      targetValue *= 0.52;
    }

    const wallClear = minWallDistance(e.x, e.y, map);
    if (wallClear < 34) {
      targetValue *= 1.12;
    }

    const sortScore = targetValue * (1000 / (140 + dist)) * (los ? 1.25 : 1.0);

    profiles.push({
      enemy: e,
      track,
      hyps: getEnemyHypotheses(track),
      dist,
      los,
      aimingAtMe,
      targetValue,
      priority: sortScore
    });
  }

  profiles.sort((a, b) => b.priority - a.priority);
  return profiles;
}

function buildDangerField(state, me, enemies, mem, rules, map) {
  const bullets = Array.isArray(state.bullets) ? state.bullets : [];
  const bulletLife = rules.bulletLife || 5;
  const maxBounces = rules.maxBounces !== undefined ? rules.maxBounces : 6;
  const now = Number.isFinite(state.t) ? state.t : 0;

  const dangerSegs = [];
  const myRecentAngles = [];
  const myBulletTraces = [];
  let myLiveShells = 0;

  for (let i = 0; i < bullets.length; i++) {
    const b = bullets[i];
    if (!b) continue;
    const isMine = b.owner === me.id;
    if (isMine) {
      myLiveShells++;
      if ((b.bounces || 0) === 0) {
        const dMe = Math.hypot(b.x - me.x, b.y - me.y);
        if (dMe < 115) {
          myRecentAngles.push(Math.atan2(b.vy, b.vx) * RAD2DEG);
        }
      }
    }

    const birth = (mem.bulletBirth && mem.bulletBirth[b.id] !== undefined) ? mem.bulletBirth[b.id] : null;
    const age = birth !== null ? Math.max(0, now - birth) : 0;
    const remLife = clamp(bulletLife - age, 0.06, bulletLife);

    const horizon = Math.min(remLife, 2.45);
    const segs = traceBullet(b.x, b.y, b.vx, b.vy, horizon, b.bounces || 0, maxBounces, map);
    if (isMine && segs.length > 0) {
      myBulletTraces.push(segs);
    }

    for (let s = 0; s < segs.length; s++) {
      const seg = segs[s];
      if (isMine && seg.bounces === 0) continue;
      dangerSegs.push({
        t0: seg.t0,
        t1: seg.t1,
        x0: seg.x0,
        y0: seg.y0,
        x1: seg.x1,
        y1: seg.y1,
        vx: seg.vx,
        vy: seg.vy,
        bounces: seg.bounces,
        isGhost: false,
        ghostWeight: 0
      });
    }
  }

  // 枪口预警：由于 aim 可瞬时转向，对可视且即将冷却完毕的近中距敌车同时建立当前瞄准线与直指预警线
  const bSpeed = rules.bulletSpeed || 270;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    const dist = Math.hypot(me.x - e.x, me.y - e.y);
    const cd = e.cooldown || 0;
    if (dist > 440 || cd > 0.14) continue;
    if (!hasLineOfSight(e.x, e.y, me.x, me.y, R_BULLET, map)) continue;

    const toMeRad = Math.atan2(me.y - e.y, me.x - e.x);
    const toMeDeg = toMeRad * RAD2DEG;
    const tFlight = Math.min(1.15, dist / bSpeed + 0.22);
    const delay = Math.max(0, cd);

    if (Math.abs(normDeg((e.aim || 0) - toMeDeg)) < 28) {
      const aimRad = (e.aim || 0) * DEG2RAD;
      const ca = Math.cos(aimRad);
      const sa = Math.sin(aimRad);
      const sx = e.x + ca * BARREL_LEN;
      const sy = e.y + sa * BARREL_LEN;
      dangerSegs.push({
        t0: delay,
        t1: delay + tFlight,
        x0: sx,
        y0: sy,
        x1: sx + ca * bSpeed * tFlight,
        y1: sy + sa * bSpeed * tFlight,
        vx: ca * bSpeed,
        vy: sa * bSpeed,
        bounces: 0,
        isGhost: true,
        ghostWeight: 1.5
      });
    } else if (cd <= 0.06 && dist < 370) {
      const ca = Math.cos(toMeRad);
      const sa = Math.sin(toMeRad);
      const sx = e.x + ca * BARREL_LEN;
      const sy = e.y + sa * BARREL_LEN;
      dangerSegs.push({
        t0: delay,
        t1: delay + tFlight,
        x0: sx,
        y0: sy,
        x1: sx + ca * bSpeed * tFlight,
        y1: sy + sa * bSpeed * tFlight,
        vx: ca * bSpeed,
        vy: sa * bSpeed,
        bounces: 0,
        isGhost: true,
        ghostWeight: 1.0
      });
    }
  }

  return { dangerSegs, myLiveShells, myRecentAngles, myBulletTraces };
}

function planMovement(state, me, profiles, allies, dangerSegs, mem, rules, tactic, map) {
  const maxSpeed = rules.tankSpeed || rules.maxSpeed || DEFAULT_TANK_SPEED;
  const primary = profiles.length > 0 ? profiles[0] : null;
  const gameTime = Number.isFinite(state.t) ? state.t : 0;

  let currentlyExposed = false;
  for (let i = 0; i < profiles.length; i++) {
    if (profiles[i].los && profiles[i].dist < 580) {
      currentlyExposed = true;
      break;
    }
  }

  const candidates = [];
  const usedAngles = [];

  function pushCand(deg, spd, deg2, spd2, splitStep) {
    const nd = normDeg(deg);
    const isTwoStage = splitStep > 0 && splitStep < 8;
    if (!isTwoStage && spd > 0.05) {
      for (let i = 0; i < usedAngles.length; i++) {
        if (Math.abs(usedAngles[i].spd - spd) < 0.15 && Math.abs(normDeg(usedAngles[i].deg - nd)) < 3.5) {
          return;
        }
      }
      usedAngles.push({ deg: nd, spd });
    }
    candidates.push({
      deg: nd,
      spd,
      deg2: isTwoStage ? normDeg(deg2) : nd,
      spd2: isTwoStage ? spd2 : spd,
      splitStep: isTwoStage ? splitStep : 8,
      isTwoStage
    });
  }

  for (let i = 0; i < 24; i++) {
    pushCand(-180 + i * 15, 1.0, 0, 1.0, 8);
  }

  const urgentBaseAngles = [];
  for (let i = 0; i < dangerSegs.length; i++) {
    const sg = dangerSegs[i];
    if (sg.isGhost || sg.t0 > 0.85) continue;
    const dx = me.x - sg.x0;
    const dy = me.y - sg.y0;
    if (dx * dx + dy * dy < 340 * 340) {
      const bDeg = Math.atan2(sg.vy, sg.vx) * RAD2DEG;
      urgentBaseAngles.push(bDeg + 90, bDeg - 90);
      pushCand(bDeg + 90, 1.0, 0, 1.0, 8);
      pushCand(bDeg - 90, 1.0, 0, 1.0, 8);
      pushCand(bDeg + 74, 1.0, 0, 1.0, 8);
      pushCand(bDeg - 74, 1.0, 0, 1.0, 8);
      pushCand(bDeg + 106, 1.0, 0, 1.0, 8);
      pushCand(bDeg - 106, 1.0, 0, 1.0, 8);
      if (urgentBaseAngles.length >= 8) break;
    }
  }

  // 近距弹雨下激活两段式折线闪避（前 0.48s 极速横闪脱靶，后 0.80s 折转或急停避开交叉弹道）
  const maxUrgentTwoStage = Math.min(urgentBaseAngles.length, 6);
  for (let i = 0; i < maxUrgentTwoStage; i++) {
    const uDeg = urgentBaseAngles[i];
    pushCand(uDeg, 1.0, uDeg + 78, 1.0, 3);
    pushCand(uDeg, 1.0, uDeg - 78, 1.0, 3);
    pushCand(uDeg, 1.0, uDeg, 0.0, 3);
  }

  for (let i = 0; i < 8; i++) {
    pushCand(-180 + i * 45, 0.55, 0, 0.55, 8);
  }
  pushCand(mem.lastMoveDeg || 0, 0, 0, 0, 8);

  let strafeSign = mem.strafeDir || 1;
  if (tactic.approach === "left") strafeSign = -1;
  else if (tactic.approach === "right") strafeSign = 1;

  const stepCount = 8;
  const stepDt = 0.16; // 总前瞻 1.28 秒
  const obstaclesAtStep = [];
  for (let k = 1; k <= stepCount; k++) {
    const tk = k * stepDt;
    const list = [];
    for (let i = 0; i < profiles.length; i++) {
      const p = profiles[i];
      const ep = stepEnemyWithVel(p.enemy.x, p.enemy.y, p.track.svx * 0.7, p.track.svy * 0.7, tk, map);
      list.push({ x: ep.x, y: ep.y, r: R_TANK });
    }
    if (allies) {
      for (let i = 0; i < allies.length; i++) {
        list.push({ x: allies[i].x, y: allies[i].y, r: R_TANK });
      }
    }
    obstaclesAtStep.push(list);
  }

  const zone = state.zone;
  const zoneActive = Boolean(zone && zone.active && Number.isFinite(zone.radius));
  const zoneCx = (zone && Number.isFinite(zone.x)) ? zone.x : map.centerX;
  const zoneCy = (zone && Number.isFinite(zone.y)) ? zone.y : map.centerY;
  const zoneR0 = zoneActive ? zone.radius : 1e9;
  const shrinkRate = mem.zoneShrinkRate || 0;

  let bestCand = candidates[0];
  let bestScore = -1e15;
  let bestPath = null;

  for (let c = 0; c < candidates.length; c++) {
    const cand = candidates[c];
    const rad1 = cand.deg * DEG2RAD;
    const cmdVx1 = Math.cos(rad1) * (cand.spd * maxSpeed);
    const cmdVy1 = Math.sin(rad1) * (cand.spd * maxSpeed);
    const rad2 = cand.deg2 * DEG2RAD;
    const cmdVx2 = Math.cos(rad2) * (cand.spd2 * maxSpeed);
    const cmdVy2 = Math.sin(rad2) * (cand.spd2 * maxSpeed);

    let px = me.x;
    let py = me.y;
    let score = cand.isTwoStage ? -14 : 0;
    const path = [[0, round1(px), round1(py)]];

    let minRealClearance = 1e9;
    let earliestDangerT = 10;

    for (let k = 1; k <= stepCount; k++) {
      const ta = (k - 1) * stepDt;
      const tb = k * stepDt;
      const cvx = k <= cand.splitStep ? cmdVx1 : cmdVx2;
      const cvy = k <= cand.splitStep ? cmdVy1 : cmdVy2;
      const nx = px + cvx * stepDt;
      const ny = py + cvy * stepDt;
      const resolved = resolveCirclePosition(nx, ny, R_TANK, map, obstaclesAtStep[k - 1]);
      const actualVx = (resolved.x - px) / stepDt;
      const actualVy = (resolved.y - py) / stepDt;

      // 1. 连续时间子弹碰撞与排斥势场
      for (let s = 0; s < dangerSegs.length; s++) {
        const sg = dangerSegs[s];
        if (tb < sg.t0 || ta > sg.t1) continue;
        const hitInfo = spaceTimeMinDist(ta, tb, px, py, actualVx, actualVy, sg);
        if (!hitInfo) continue;

        const d = Math.sqrt(hitInfo.distSq);
        if (sg.isGhost) {
          if (d < 34) {
            score -= (34 - d) * (sg.ghostWeight || 1.2) / (0.22 + hitInfo.t);
          }
        } else {
          if (d < minRealClearance) {
            minRealClearance = d;
            earliestDangerT = hitInfo.t;
          }
          if (d < R_HIT + 2.4) {
            score -= 1.6e7 / (0.05 + hitInfo.t) + (R_HIT + 3.5 - d) * 6e5;
          } else if (d < 56) {
            const ratio = (56 - d) / (56 - (R_HIT + 2.4));
            score -= 10000 * ratio * ratio * ratio / (0.12 + hitInfo.t);
          }
        }
      }

      // 2. 缩圈边界守护（自适应小圈比例缓冲）
      if (zoneActive) {
        const predZoneR = Math.max(0, zoneR0 - shrinkRate * tb);
        const distCenter = Math.hypot(resolved.x - zoneCx, resolved.y - zoneCy);
        if (distCenter > predZoneR - 2.0) {
          score -= 6e6 + (distCenter - predZoneR + 3) * 4.5e4;
        } else {
          const safeMargin = Math.min(44, predZoneR * 0.35);
          if (distCenter > predZoneR - safeMargin) {
            const pen = distCenter - (predZoneR - safeMargin);
            score -= pen * pen * 3.8;
          }
        }
      }

      px = resolved.x;
      py = resolved.y;
      path.push([round1(tb), round1(px), round1(py)]);
    }

    if (minRealClearance < 90) {
      score += minRealClearance * (16 / (0.18 + earliestDangerT));
    } else {
      score += 90 * 12;
    }

    // 3. 终点墙距安全空间
    const endWallDist = minWallDistance(px, py, map);
    if (endWallDist < R_TANK + 8) {
      score -= (R_TANK + 8 - endWallDist) * 26;
    } else if (endWallDist < R_TANK + 20) {
      score -= (R_TANK + 20 - endWallDist) * 5.5;
    }

    // 4. 主目标距离控制与切向环绕机动
    if (primary) {
      const epEnd = stepEnemyWithVel(primary.enemy.x, primary.enemy.y, primary.track.svx * 0.6, primary.track.svy * 0.6, 0.55, map);
      const dPrimary = Math.hypot(px - epEnd.x, py - epEnd.y);
      const rangeDiff = Math.abs(dPrimary - tactic.preferredRange);
      score -= rangeDiff * (0.42 + 0.28 * tactic.risk);

      const minSafeEnemyDist = (zoneActive && zoneR0 < 95) ? 42 : 122;
      if (dPrimary < minSafeEnemyDist) {
        score -= (minSafeEnemyDist - dPrimary) * 8.5;
      }

      const toEnemyDx = epEnd.x - me.x;
      const toEnemyDy = epEnd.y - me.y;
      const toEnemyLen = Math.hypot(toEnemyDx, toEnemyDy) || 1;
      const tanX = (-toEnemyDy / toEnemyLen) * strafeSign;
      const tanY = (toEnemyDx / toEnemyLen) * strafeSign;
      const moveDispX = px - me.x;
      const moveDispY = py - me.y;
      const moveDispLen = Math.hypot(moveDispX, moveDispY);
      if (moveDispLen > 8) {
        const tanAlign = (moveDispX * tanX + moveDispY * tanY) / moveDispLen;
        score += tanAlign * 44;
      }
    }

    // 5. 掩体 1v1 射界切割与反交叉夹击
    let exposedCount = 0;
    const exposedDirs = [];
    for (let i = 0; i < profiles.length; i++) {
      const p = profiles[i];
      const d = Math.hypot(px - p.enemy.x, py - p.enemy.y);
      if (tactic.avoidMap && tactic.avoidMap[p.enemy.team] && d < 370) {
        score -= (370 - d) * 0.95;
      }
      if (d < 620 && hasLineOfSight(px, py, p.enemy.x, p.enemy.y, R_BULLET + 2, map)) {
        exposedCount++;
        exposedDirs.push({ dx: (p.enemy.x - px) / (d || 1), dy: (p.enemy.y - py) / (d || 1) });
      }
    }

    const readyToFight = (me.cooldown || 0) <= 0.09;
    if (tactic.mode === "survival") {
      score -= exposedCount * 96;
    } else if (tactic.mode === "aggressive" && tactic.trailing && gameTime >= 42) {
      if (exposedCount >= 1 && exposedCount <= 2) score += 65;
      else if (exposedCount === 0) score -= 45;
      else if (exposedCount >= 3) score -= (exposedCount - 2) * 70;
    } else {
      if (exposedCount === 1 && readyToFight) {
        score += 78;
      } else if (exposedCount === 0 && !readyToFight) {
        score += 52;
      } else if (exposedCount >= 2) {
        score -= (exposedCount - 1) * 90;
      }
    }

    if (exposedDirs.length >= 2) {
      let worstDot = 1;
      for (let i = 0; i < exposedDirs.length; i++) {
        for (let j = i + 1; j < exposedDirs.length; j++) {
          const dot = exposedDirs[i].dx * exposedDirs[j].dx + exposedDirs[i].dy * exposedDirs[j].dy;
          if (dot < worstDot) worstDot = dot;
        }
      }
      if (worstDot < -0.32) {
        score += (worstDot + 0.32) * 185;
      }
    }

    // 6. 全局空间策略与锚点
    const distMapCenter = Math.hypot(px - map.centerX, py - map.centerY);
    if (zoneActive && zoneR0 < 160) {
      const distZoneCenter = Math.hypot(px - zoneCx, py - zoneCy);
      score -= distZoneCenter * 1.15;
    } else if (tactic.mode === "center" || (!zoneActive && !tactic.soleLeader && gameTime >= 50)) {
      score -= distMapCenter * 0.26;
    } else if (tactic.mode === "edge" && profiles.length >= 3 && !zoneActive && gameTime < 46) {
      if (distMapCenter < 215) {
        score -= (215 - distMapCenter) * 0.42;
      }
    }

    if (tactic.anchor && (!zoneActive || zoneR0 > 260)) {
      const dAnchor = Math.hypot(px - tactic.anchor.x, py - tactic.anchor.y);
      score -= dAnchor * (0.65 * tactic.anchor.weight);
    }

    // 7. 开局无保护脱离出生点与暴露态全速机动激励
    if (gameTime < 1.6 && cand.spd < 0.9) {
      score -= 42;
    }
    if (currentlyExposed && profiles.length > 0) {
      if (cand.spd < 0.1) score -= 65;
      else if (cand.spd < 0.85) score -= 26;
    } else if (cand.spd === 0 && profiles.length > 0) {
      score -= 22;
    }

    if (cand.spd > 0.1 && mem.lastMoveDeg !== undefined) {
      const turn = Math.abs(normDeg(cand.deg - mem.lastMoveDeg));
      score -= turn * 0.08;
    }

    if (score > bestScore) {
      bestScore = score;
      bestCand = cand;
      bestPath = path;
    }
  }

  return {
    move: bestCand.deg,
    speed: clamp(bestCand.spd, 0, 1),
    path: bestPath || [[0, round1(me.x), round1(me.y)]],
    inDanger: bestScore < -2000
  };
}

function computeInFlightCoverage(profiles, myBulletTraces, map) {
  const coverage = {};
  if (!myBulletTraces || myBulletTraces.length === 0) return coverage;

  const checkN = Math.min(profiles.length, 4);
  for (let i = 0; i < checkN; i++) {
    const p = profiles[i];
    const e = p.enemy;
    const hyps = p.hyps;
    const hypCovered = [];

    for (let h = 0; h < hyps.length; h++) {
      const hyp = hyps[h];
      let covered = false;
      for (let b = 0; b < myBulletTraces.length && !covered; b++) {
        const segs = myBulletTraces[b];
        for (let s = 0; s < segs.length; s++) {
          const sg = segs[s];
          if (sg.t0 > 1.85) break;
          const tEnd = Math.min(sg.t1, 1.85);
          if (tEnd <= sg.t0) continue;
          const ep0 = stepEnemyWithVel(e.x, e.y, hyp.vx, hyp.vy, sg.t0, map);
          const ep1 = stepEnemyWithVel(e.x, e.y, hyp.vx, hyp.vy, tEnd, map);
          const dt = Math.max(1e-4, tEnd - sg.t0);
          const evx = (ep1.x - ep0.x) / dt;
          const evy = (ep1.y - ep0.y) / dt;
          const hit = spaceTimeMinDist(sg.t0, tEnd, ep0.x, ep0.y, evx, evy, sg);
          if (hit && hit.distSq <= (R_HIT - 2.2) * (R_HIT - 2.2)) {
            covered = true;
            break;
          }
        }
      }
      hypCovered.push(covered);
    }
    coverage[e.id] = hypCovered;
  }
  return coverage;
}

function planFireAndAim(state, me, profiles, allies, dangerInfo, movePlan, mem, rules, tactic, map) {
  const maxShells = rules.maxLiveShells || 8;
  const myLiveShells = dangerInfo.myLiveShells;
  const myRecentAngles = dangerInfo.myRecentAngles;
  const canFire = (me.cooldown <= 0) && (myLiveShells < maxShells);
  const bSpeed = rules.bulletSpeed || 270;
  const bLife = rules.bulletLife || 5;
  const maxBounces = rules.maxBounces !== undefined ? rules.maxBounces : 6;

  if (profiles.length === 0) {
    return { aim: mem.lastAimDeg || 0, fire: false, shotNote: "巡航戒备" };
  }

  // 分层弹药管制：兼顾中远距火力压制与近战救命弹储备
  const freeSlots = maxShells - myLiveShells;
  let maxAllowedTof = 2.85;
  let maxAllowedBounces = tactic.bankShot ? Math.min(3, maxBounces) : 0;
  let minUtility = 0.16;

  if (freeSlots <= 1 && tactic.reserveAmmo >= 1) {
    maxAllowedTof = 0.58;
    maxAllowedBounces = 0;
    minUtility = 0.55;
  } else if (freeSlots <= tactic.reserveAmmo) {
    maxAllowedTof = 0.94 + 0.18 * tactic.risk;
    maxAllowedBounces = tactic.bankShot ? 1 : 0;
    minUtility = 0.42;
  } else if (myLiveShells >= 4) {
    maxAllowedTof = 1.70 + 0.35 * tactic.risk;
    maxAllowedBounces = tactic.bankShot ? Math.min(2, maxBounces) : 0;
    minUtility = 0.27 - 0.06 * tactic.risk;
  } else {
    maxAllowedTof = 2.85 + 0.45 * tactic.risk;
    maxAllowedBounces = tactic.bankShot ? Math.min(3, maxBounces) : 0;
    minUtility = 0.16 - 0.05 * tactic.risk;
  }
  minUtility = clamp(minUtility / tactic.fireBias, 0.08, 0.85);

  const coverageMap = computeInFlightCoverage(profiles, dangerInfo.myBulletTraces, map);

  const allOtherTanks = [];
  for (let i = 0; i < profiles.length; i++) allOtherTanks.push(profiles[i].enemy);
  if (allies) {
    for (let i = 0; i < allies.length; i++) allOtherTanks.push(allies[i]);
  }

  const candAngles = [];
  const seen = [];
  function addAimCandidate(deg, tag) {
    const nd = normDeg(deg);
    for (let i = 0; i < seen.length; i++) {
      if (Math.abs(normDeg(seen[i] - nd)) < 0.48) return;
    }
    seen.push(nd);
    candAngles.push({ deg: nd, tag });
  }

  // 1. 直瞄多假设预判候选族
  const topN = Math.min(profiles.length, 4);
  for (let i = 0; i < topN; i++) {
    const p = profiles[i];
    const e = p.enemy;
    const hyps = p.hyps;

    for (let h = 0; h < hyps.length; h++) {
      const hyp = hyps[h];
      let tof = Math.max(0.02, (p.dist - BARREL_LEN) / bSpeed);
      let pred = { x: e.x, y: e.y };
      for (let it = 0; it < 3; it++) {
        pred = stepEnemyWithVel(e.x, e.y, hyp.vx, hyp.vy, tof, map);
        const d = Math.hypot(pred.x - me.x, pred.y - me.y);
        tof = Math.max(0.02, (d - BARREL_LEN) / bSpeed);
      }
      const baseAng = Math.atan2(pred.y - me.y, pred.x - me.x) * RAD2DEG;
      addAimCandidate(baseAng, hyp.tag);
      if (h === 0 && p.dist < 460) {
        addAimCandidate(baseAng + 2.0, "lead");
        addAimCandidate(baseAng - 2.0, "lead");
      }
    }
    const rawAng = Math.atan2(e.y - me.y, e.x - me.x) * RAD2DEG;
    addAimCandidate(rawAng, "direct");
  }

  // 2. 精确一阶墙壁镜像反弹狙击候选族 + 72 向多阶反射粗扫
  if (tactic.bankShot && maxAllowedBounces >= 1) {
    const bankTargets = Math.min(profiles.length, 3);
    const planes = map.mirrorPlanes;
    for (let tIdx = 0; tIdx < bankTargets; tIdx++) {
      const p = profiles[tIdx];
      const e = p.enemy;
      const hypCount = Math.min(p.hyps.length, 2);

      for (let pi = 0; pi < planes.length; pi++) {
        const pl = planes[pi];
        const q0x = pl.px + R_BULLET * pl.nx;
        const q0y = pl.py + R_BULLET * pl.ny;

        const distM = (me.x - q0x) * pl.nx + (me.y - q0y) * pl.ny;
        if (distM <= R_TANK * 0.5) continue;

        const distE0 = (e.x - q0x) * pl.nx + (e.y - q0y) * pl.ny;
        if (distE0 <= R_BULLET) continue;

        const roughTof = (Math.hypot(e.x - pl.px, e.y - pl.py) + Math.hypot(me.x - pl.px, me.y - pl.py)) / bSpeed;
        if (roughTof > maxAllowedTof + 0.4) continue;

        for (let h = 0; h < hypCount; h++) {
          const hyp = p.hyps[h];
          let estTof = roughTof;
          let validMirror = false;
          let aimDeg = 0;

          for (let it = 0; it < 2; it++) {
            const ep = stepEnemyWithVel(e.x, e.y, hyp.vx, hyp.vy, estTof, map);
            const distT = (ep.x - q0x) * pl.nx + (ep.y - q0y) * pl.ny;
            if (distT <= R_BULLET) { validMirror = false; break; }

            const mirX = ep.x - 2 * distT * pl.nx;
            const mirY = ep.y - 2 * distT * pl.ny;
            const rdx = mirX - me.x;
            const rdy = mirY - me.y;
            const totalLen = Math.hypot(rdx, rdy);
            if (totalLen < 22) { validMirror = false; break; }

            const dirX = rdx / totalLen;
            const dirY = rdy / totalLen;
            const dotDN = dirX * pl.nx + dirY * pl.ny;
            if (dotDN >= -0.09) { validMirror = false; break; }

            const sHit = distM / (-dotDN);
            const hx = me.x + dirX * sHit;
            const hy = me.y + dirY * sHit;
            const proj = (hx - pl.px) * pl.tx + (hy - pl.py) * pl.ty;
            if (Math.abs(proj) > pl.halfLen - 1.2) { validMirror = false; break; }

            estTof = Math.max(0.05, (totalLen - BARREL_LEN) / bSpeed);
            aimDeg = Math.atan2(dirY, dirX) * RAD2DEG;
            validMirror = true;
          }

          if (validMirror && estTof <= maxAllowedTof + 0.15) {
            addAimCandidate(aimDeg, "bank");
          }
        }
      }
    }

    if (maxAllowedBounces >= 2 && (!profiles[0].los || myLiveShells <= 3)) {
      const baseToP = Math.atan2(profiles[0].enemy.y - me.y, profiles[0].enemy.x - me.x) * RAD2DEG;
      for (let k = 0; k < 72; k++) {
        addAimCandidate(baseToP + k * 5, "scan");
      }
    }
  }

  const myPlannedPath = movePlan.path;
  const maxSimTime = Math.min(bLife, Math.max(maxAllowedTof + 0.25, 2.0));

  let bestFireUtility = 0;
  let bestFireAim = null;
  let bestFireMeta = null;
  const nearMissBounces = [];

  function evaluateCandidate(deg, tag, recordNearMiss) {
    const rad = deg * DEG2RAD;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);

    const muzzle = computeMuzzlePoint(me.x, me.y, cosA, sinA, map, allOtherTanks);
    if (muzzle.blockedByWall && muzzle.dist < R_HIT + 1.5) {
      // 严禁贴墙缩管开炮自爆
      return;
    }

    const segs = traceBullet(muzzle.x, muzzle.y, cosA * bSpeed, sinA * bSpeed, maxSimTime, 0, maxBounces, map);
    if (segs.length === 0) return;

    // 1. 自伤与友军误伤一票否决
    const firstSeg = segs[0];
    const firstLen = Math.hypot(firstSeg.x1 - firstSeg.x0, firstSeg.y1 - firstSeg.y0);
    if (segs.length >= 2 && firstLen < 44) {
      const seg1 = segs[1];
      const toMeX = me.x - seg1.x0;
      const toMeY = me.y - seg1.y0;
      const toMeD = Math.hypot(toMeX, toMeY) || 1;
      const dotBack = (seg1.vx * toMeX + seg1.vy * toMeY) / (bSpeed * toMeD);
      if (dotBack > 0.38) return;
    }

    for (let s = 0; s < segs.length; s++) {
      const sg = segs[s];
      if (allies && allies.length > 0 && sg.t0 <= 2.0) {
        for (let ai = 0; ai < allies.length; ai++) {
          const al = allies[ai];
          const hitAl = spaceTimeMinDist(sg.t0, Math.min(sg.t1, 2.0), al.x, al.y, 0, 0, sg);
          if (hitAl && hitAl.distSq < (R_HIT + 8) * (R_HIT + 8)) return;
        }
      }

      if (sg.bounces < 1 || sg.t0 > 1.95) continue;

      for (let pk = 0; pk < myPlannedPath.length - 1; pk++) {
        const pa = myPlannedPath[pk];
        const pb = myPlannedPath[pk + 1];
        const ta = pa[0], tb = pb[0];
        if (tb < sg.t0 || ta > sg.t1) continue;
        const dtP = Math.max(1e-4, tb - ta);
        const vtx = (pb[1] - pa[1]) / dtP;
        const vty = (pb[2] - pa[2]) / dtP;
        const hitMe = spaceTimeMinDist(ta, tb, pa[1], pa[2], vtx, vty, sg);
        if (hitMe) {
          const safeR = hitMe.t <= 0.65 ? (R_HIT + 13) : (R_HIT + 7);
          if (hitMe.distSq < safeR * safeR) return;
        }
      }

      const lastPt = myPlannedPath[myPlannedPath.length - 1];
      if (sg.t1 > lastPt[0] && sg.t0 < 1.95) {
        const hitLate = spaceTimeMinDist(Math.max(lastPt[0], sg.t0), Math.min(1.95, sg.t1), lastPt[1], lastPt[2], 0, 0, sg);
        if (hitLate && hitLate.distSq < (R_HIT + 3.5) * (R_HIT + 3.5)) return;
      }
    }

    // 2. 防刚出膛极近共线重叠
    let isCollinearStream = false;
    for (let r = 0; r < myRecentAngles.length; r++) {
      if (Math.abs(normDeg(deg - myRecentAngles[r])) < 2.2) {
        isCollinearStream = true;
        break;
      }
    }

    // 3. 多假设概率加权期望效用评估
    let primaryUtil = 0;
    let secondaryUtil = 0;
    let bestTargetMeta = null;
    let minBounceApproach = 1e9;

    for (let ei = 0; ei < profiles.length; ei++) {
      const p = profiles[ei];
      const e = p.enemy;
      if (isCollinearStream && p.dist > 155) continue;

      const hyps = p.hyps;
      const cov = coverageMap[e.id];
      let enemyExpectedUtil = 0;
      let bestHypB = 0;
      let bestHypTof = 0;

      for (let h = 0; h < hyps.length; h++) {
        const hyp = hyps[h];
        const uncovFactor = (cov && cov[h] && p.dist > 155) ? 0.22 : 1.0;
        let bestSegUtilForHyp = 0;
        let hitB = 0;
        let hitT = 0;

        for (let s = 0; s < segs.length; s++) {
          const sg = segs[s];
          if (sg.bounces > maxAllowedBounces) break;
          if (sg.t0 > maxAllowedTof) break;
          const evalEndT = Math.min(sg.t1, maxAllowedTof);
          if (evalEndT <= sg.t0) continue;

          const ep0 = stepEnemyWithVel(e.x, e.y, hyp.vx, hyp.vy, sg.t0, map);
          const ep1 = stepEnemyWithVel(e.x, e.y, hyp.vx, hyp.vy, evalEndT, map);
          const segDt = Math.max(1e-4, evalEndT - sg.t0);
          const evx = (ep1.x - ep0.x) / segDt;
          const evy = (ep1.y - ep0.y) / segDt;

          const hitInfo = spaceTimeMinDist(sg.t0, evalEndT, ep0.x, ep0.y, evx, evy, sg);
          if (!hitInfo) continue;

          const minDist = Math.sqrt(hitInfo.distSq);
          if (recordNearMiss && sg.bounces >= 1 && ei < 3 && h === 0 && minDist < minBounceApproach) {
            minBounceApproach = minDist;
          }

          const tol = clamp(R_HIT - 0.5 - hitInfo.t * 1.55, 11.8, 17.5);
          if (minDist <= tol) {
            const centering = 1.0 - 0.34 * (minDist / tol);
            const timeFactor = 1.0 / (1.0 + 0.52 * hitInfo.t);
            const bounceFactor = sg.bounces > 0 ? Math.pow(0.88, sg.bounces) : 1.0;
            const u = p.targetValue * centering * timeFactor * bounceFactor * uncovFactor;
            if (u > bestSegUtilForHyp) {
              bestSegUtilForHyp = u;
              hitB = sg.bounces;
              hitT = hitInfo.t;
            }
          }
        }

        if (bestSegUtilForHyp > 0) {
          enemyExpectedUtil += hyp.w * bestSegUtilForHyp;
          if (h === 0 || bestHypTof === 0) {
            bestHypB = hitB;
            bestHypTof = hitT;
          }
        }
      }

      if (enemyExpectedUtil > primaryUtil) {
        secondaryUtil = primaryUtil;
        primaryUtil = enemyExpectedUtil;
        bestTargetMeta = {
          targetId: e.id,
          targetTeam: e.team,
          bounces: bestHypB,
          tof: bestHypTof,
          tag
        };
      } else if (enemyExpectedUtil > secondaryUtil) {
        secondaryUtil = enemyExpectedUtil;
      }
    }

    if (recordNearMiss && minBounceApproach < 44) {
      nearMissBounces.push({ deg, dist: minBounceApproach });
    }

    const totalUtility = primaryUtil + 0.18 * secondaryUtil;
    if (totalUtility > bestFireUtility && bestTargetMeta) {
      bestFireUtility = totalUtility;
      bestFireAim = deg;
      bestFireMeta = bestTargetMeta;
    }
  }

  for (let c = 0; c < candAngles.length; c++) {
    evaluateCandidate(candAngles[c].deg, candAngles[c].tag, true);
  }

  // 对接近命中的 Top-3 多阶反弹峰值角做 0.65° 分辨率二次精修
  if (nearMissBounces.length > 0) {
    nearMissBounces.sort((a, b) => a.dist - b.dist);
    const refinedCenters = [];
    for (let i = 0; i < nearMissBounces.length && refinedCenters.length < 3; i++) {
      const d = nearMissBounces[i].deg;
      let tooClose = false;
      for (let j = 0; j < refinedCenters.length; j++) {
        if (Math.abs(normDeg(refinedCenters[j] - d)) < 3.0) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) refinedCenters.push(d);
    }

    const offsets = [-2.6, -1.3, -0.65, 0.65, 1.3, 2.6];
    for (let i = 0; i < refinedCenters.length; i++) {
      const base = refinedCenters[i];
      for (let k = 0; k < offsets.length; k++) {
        evaluateCandidate(normDeg(base + offsets[k]), "bank", false);
      }
    }
  }

  const p0 = profiles[0];
  const h0 = p0.hyps[0];
  const defaultTof = Math.max(0.02, (p0.dist - BARREL_LEN) / bSpeed);
  const defaultPred = stepEnemyWithVel(p0.enemy.x, p0.enemy.y, h0.vx, h0.vy, defaultTof, map);
  const trackingAim = Math.atan2(defaultPred.y - me.y, defaultPred.x - me.x) * RAD2DEG;

  const shouldFire = canFire && bestFireAim !== null && bestFireUtility >= minUtility;
  const finalAim = bestFireAim !== null ? bestFireAim : normDeg(trackingAim);

  let shotNote = "";
  if (shouldFire && bestFireMeta) {
    const teamChar = String.fromCharCode(65 + clamp(bestFireMeta.targetTeam, 0, 7));
    if (bestFireMeta.bounces > 0) {
      shotNote = "反弹狙击" + teamChar + "队";
    } else if (bestFireMeta.tag === "cutback" || bestFireMeta.tag === "trend") {
      shotNote = "扇面封锁" + teamChar + "队";
    } else {
      shotNote = "预判锁定" + teamChar + "队";
    }
  } else if (bestFireAim !== null) {
    shotNote = "蓄势锁定";
  } else {
    shotNote = "卡位游走";
  }

  return {
    aim: finalAim,
    fire: Boolean(shouldFire),
    shotNote
  };
}

function buildForecast(me, movePlan, dangerSegs) {
  const path = movePlan.path.slice(0, 12);
  const danger = [];
  for (let i = 0; i < dangerSegs.length && danger.length < 10; i++) {
    const sg = dangerSegs[i];
    if (sg.isGhost || sg.t0 > 1.2) continue;
    const mx = (sg.x0 + sg.x1) * 0.5;
    const my = (sg.y0 + sg.y1) * 0.5;
    if (Math.hypot(mx - me.x, my - me.y) < 380) {
      const dt = Math.min(0.25, sg.t1 - sg.t0);
      danger.push([round1(sg.x0 + sg.vx * dt), round1(sg.y0 + sg.vy * dt), R_HIT]);
    }
  }
  return { path, danger };
}

function decide(state, memory) {
  const mem = (memory && typeof memory === "object") ? memory : {};
  try {
    if (!state || !state.me) {
      return { move: 0, speed: 0, aim: 0, fire: false };
    }

    const me = state.me;
    const rules = (state.rules && typeof state.rules === "object") ? state.rules : {};
    const rawEnemies = Array.isArray(state.enemies) ? state.enemies : [];
    const enemies = [];
    const allies = [];

    for (let i = 0; i < rawEnemies.length; i++) {
      const e = rawEnemies[i];
      if (!e || e.id === me.id) continue;
      if (e.hp !== undefined && e.hp <= 0) continue;
      if (e.team !== undefined && me.team !== undefined && e.team === me.team) {
        allies.push(e);
      } else {
        enemies.push(e);
      }
    }

    const map = getMap(state);
    updateMemoryTrackers(state, mem, rules, me, enemies);
    const activeTacticObj = resolveActiveTacticObject(state.tactic, mem);
    const tactic = parseTactic(activeTacticObj, state, me, enemies);
    const profiles = buildEnemyProfiles(state, me, enemies, mem, tactic, map);
    const dangerInfo = buildDangerField(state, me, enemies, mem, rules, map);

    const movePlan = planMovement(state, me, profiles, allies, dangerInfo.dangerSegs, mem, rules, tactic, map);
    const firePlan = planFireAndAim(
      state,
      me,
      profiles,
      allies,
      dangerInfo,
      movePlan,
      mem,
      rules,
      tactic,
      map
    );

    mem.lastMoveDeg = movePlan.move;
    mem.lastAimDeg = firePlan.aim;

    let modeLabel = "";
    if (state.zone && state.zone.active) modeLabel = "缩圈控场·";
    else if (movePlan.inDanger) modeLabel = "机动避弹·";
    else if (tactic.mode === "survival") modeLabel = "领先保胜·";
    else if (tactic.mode === "aggressive") modeLabel = "追猎突击·";
    else if (tactic.mode === "edge") modeLabel = "外环清边·";
    else if (tactic.mode === "center") modeLabel = "抢占内圈·";

    const why = cleanWhy(modeLabel + firePlan.shotNote);
    const forecast = buildForecast(me, movePlan, dangerInfo.dangerSegs);

    return {
      move: Number.isFinite(movePlan.move) ? movePlan.move : 0,
      speed: clamp(movePlan.speed, 0, 1),
      aim: Number.isFinite(firePlan.aim) ? firePlan.aim : 0,
      fire: Boolean(firePlan.fire),
      why,
      forecast
    };
  } catch (err) {
    mem._lastError = String((err && err.message) || err);
    return {
      move: Number.isFinite(mem.lastMoveDeg) ? mem.lastMoveDeg : 0,
      speed: 0.85,
      aim: Number.isFinite(mem.lastAimDeg) ? mem.lastAimDeg : 0,
      fire: false,
      why: "应急机动"
    };
  }
}