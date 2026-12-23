'use strict';
// v35 候选。只接收主办已审批的八席源文本。没有选手、联网、赛程、计分、重试或替补入口。
// 从 arena/scripts.cjs 保留 Playwright、传输、Worker 封锁与资源边界。不可使用旧版 40 ms 停车逻辑。
const path = require('node:path');
const crypto = require('node:crypto');
const { cleanForecast } = require('../../../arena/race.js');
const SEATS = 'ABCDEFGH';
const DEFAULTS = Object.freeze({
  watchdogMs: 30000, initWatchdogMs: 30000,
  sourceLimitBytes: 512 * 1024, memoryLimitBytes: 256 * 1024,
  actionLimitBytes: 8192, squadActionLimitBytes: 64 * 1024
});

class ScriptPause extends Error {
  constructor(code, tick, team, phase, reviewable = false) {
    if (!Number.isInteger(team) || team < 0 || team >= 8) team = -1;
    const seat = SEATS[team] || 'ALL';
    super('暂停复核 · ' + code + ' · 第 ' + tick + ' 步 · ' + seat + ' · ' + phase);
    Object.assign(this, { name: 'ScriptPause', code, tick, seat, team, phase, reviewable });
    Object.freeze(this);
  }
  toJSON() {
    const { name, code, tick, seat, team, phase, reviewable } = this;
    return { name, code, tick, seat, team, phase, reviewable };
  }
}

// Pass the public numeric snapshots in one string instead of encoding every
// property separately through Playwright. Keep -0 (atan2) and fall back to
// structured transport for any state that cannot round-trip as JSON.
const minusZero = typeof JSON.rawJSON==='function' ? JSON.rawJSON('-0') : null;
function pack(states) {
  const first=states.find(Boolean);
  // Preserve the shape of each observation. Compact only physically shared
  // arrays supplied by the referee, never player-specific observations.
  let snapshot=states;
  if(first&&first.walls&&first.polygon&&first.rules&&first.bullets&&states.every(s=>!s||
      (s.walls===first.walls&&s.polygon===first.polygon&&s.bullets===first.bullets&&s.rules===first.rules))){
    const {walls,polygon,bullets,rules}=first;
    // Hundreds of nested objects per car cost more to clone than a single
    // exact copy of their numeric fields. Unknown layouts use the old path.
    const flat=Array.isArray(bullets)&&bullets.length>=48&&bullets.every(b=>b&&
       Object.keys(b).join(',')==='id,x,y,vx,vy,owner,team,bounces,age'&&
       Object.values(b).every(Number.isFinite));
    let samples=bullets;
    if(flat){
      samples=new Array(9*bullets.length);
      let j=0;
      for(const b of bullets){
        samples[j++]=b.id;samples[j++]=b.x;samples[j++]=b.y;samples[j++]=b.vx;samples[j++]=b.vy;
        samples[j++]=b.owner;samples[j++]=b.team;samples[j++]=b.bounces;samples[j++]=b.age
      }
    }
    snapshot={flat,shared:{bullets:samples,walls,polygon,rules},seats:states.map(s=>{
      if(!s)return null;
      const {bullets,walls,polygon,rules,...seat}=s;return seat
    })};
  }
  let safe = true;
  const data = JSON.stringify(snapshot, (_,v) => {
    if (typeof v==='number') {
      if (!Number.isFinite(v)) safe=false;
      if (Object.is(v,-0)) {
        if (!minusZero) safe=false;
        else return minusZero;
      }
    } else if (v===undefined) safe=false;
    return v;
  });
  return safe ? data : states;
}

function chromium() {
  return require('playwright').chromium;
}

// 裁判为静态自包含函数，选手代码只经独立 Blob 导入。捕获的引用、端口和身份不进入选手作用域。
function referee(_forecast) {
  'use strict';
  const _self = self;
  const _Object = Object;
  const _defineProperty = _Object.defineProperty;
  const _getPrototypeOf = _Object.getPrototypeOf;
  const _hasOwn = _Object.prototype.hasOwnProperty;
  const _freeze = _Object.freeze;
  const _isArray = Array.isArray;
  const _isFinite = Number.isFinite;
  const _stringify = JSON.stringify;
  const _parse = JSON.parse;
  const _Promise = Promise;
  const _charCodeAt = Function.prototype.call.bind(String.prototype.charCodeAt);
  const _encoder = new TextEncoder();
  const _encode = TextEncoder.prototype.encode.bind(_encoder);
  const _post = _self.postMessage.bind(_self);
  const _import = _self.importScripts.bind(_self);
  const _addEventListener = _self.addEventListener.bind(_self);

  // 下一轮消息任务在所有本轮微任务之后执行。端口与令牌都不交给选手。
  const channel = new MessageChannel();
  const defer = channel.port2.postMessage.bind(channel.port2);
  const keys = Reflect.ownKeys;
  const descriptor = _Object.getOwnPropertyDescriptor;
  const own = _Object.hasOwn;
  const FORBIDDEN = [
    'postMessage', 'onmessage', 'onmessageerror',
    'addEventListener', 'removeEventListener', 'dispatchEvent', 'close',
    'importScripts', 'fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport',
    'EventSource', 'BroadcastChannel', 'Worker', 'SharedWorker',
    'indexedDB', 'caches', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
    'queueMicrotask', 'Date', 'performance', 'crypto', 'navigator', 'location',
    'FileReaderSync', 'Atomics', 'SharedArrayBuffer', 'URL', 'Blob',
    'webkitRequestFileSystem', 'webkitRequestFileSystemSync',
    'MessageChannel', 'MessagePort', 'onunhandledrejection', 'onerror'
  ];

  function lockProp(target, prop) {
    try {
      _defineProperty(target, prop, { value: undefined, writable: false, configurable: false });
    } catch {}
  }

  let proto = _self;
  while (proto && proto !== _Object.prototype) {
    for (let i = 0; i < FORBIDDEN.length; i++) {
      const p = FORBIDDEN[i];
      if (_hasOwn.call(proto, p)) lockProp(proto, p);
    }
    proto = _getPrototypeOf(proto);
  }
  for (let i = 0; i < FORBIDDEN.length; i++) lockProp(_self, FORBIDDEN[i]);

  const _noop = _freeze(function () {});
  try {
    _defineProperty(_self, 'console', {
      value: _freeze({ log: _noop, warn: _noop, error: _noop, info: _noop, debug: _noop }),
      writable: false,
      configurable: false
    });
  } catch {}

  lockProp(Math, 'random');
  _freeze(Math);
  _freeze(JSON);
  _freeze(_Promise);
  _freeze(_Promise.prototype);
  _freeze(_Object.prototype);
  _freeze(Array.prototype);
  _freeze(String.prototype);
  _freeze(Number.prototype);
  _freeze(Boolean.prototype);

  function validWhy(why) {
    if (typeof why !== 'string' || why.length > 48) return false;
    let points = 0;
    for (let i = 0; i < why.length; i++) {
      const code = _charCodeAt(why, i);
      if (code < 32) return false;
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < why.length) {
        const next = _charCodeAt(why, i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) i++;
      }
      points++;
      if (points > 24) return false;
    }
    return true;
  }


  let token, decideFn, memory = {}, squad, memLimit, actionLimit, queued, rejected = false;
  _addEventListener('unhandledrejection', function (e) {
    e.preventDefault();
    rejected = true;
  });
  channel.port1.onmessage = function (event) {
    // 浏览器在微任务检查点之后才排入 unhandledrejection 通知。
    // 先跨过检查点再排一次提交，避免把本步异步异常记在下一步。
    if (event.data === 0) { defer(1); return; }
    const out = queued;
    queued = null;
    if (rejected) _post({ token, kind: out.kind, seq: out.seq, code: 'ASYNC_ERROR' });
    else _post(out);
  };
  function reply(kind, seq, code, value) {
    queued = { token, kind, seq, code, value };
    defer(0);
  }

  function plain(x, accepted) {
    if (!x || typeof x !== 'object' || _isArray(x)) return false;
    const proto = _getPrototypeOf(x);
    if (proto !== _Object.prototype && proto !== null) return false;
    const list = keys(x);
    for (let i = 0; i < list.length; i++) {
      const key = list[i];
      if (typeof key !== 'string' || !own(accepted, key)) return false;
      const field = descriptor(x, key);
      if (!field?.enumerable || !own(field, 'value')) return false;
    }
    return true;
  }
  function action(raw, vehicle) {
    const allowed = vehicle ? { id:1, move:1, speed:1, aim:1, fire:1, why:1 } :
      { move:1, speed:1, aim:1, fire:1, why:1, forecast:1 };
    if (!plain(raw, allowed)) return null;
    const { move, speed, aim, fire, why } = raw;
    if (!_isFinite(move) || !_isFinite(aim) || !_isFinite(speed) ||
        speed < 0 || speed > 1 || typeof fire !== 'boolean') return null;
    const clean = { move, speed, aim, fire };
    if (why !== undefined) {
      if (!validWhy(why)) return null;
      clean.why = why;
    }
    return clean;
  }
  function collective(raw, ids, n) {
    if (!plain(raw, { orders:1, why:1 })) return null;
    const { orders, why } = raw;
    if (!_isArray(orders) || orders.length !== n || keys(orders).length !== n+1 ||
        (why !== undefined && !validWhy(why))) return null;
    const list = [];
    for (let i = 0; i < n; i++) {
      const field = descriptor(orders, i);
      if (!field || !own(field, 'value')) return null;
      const row = field.value, clean = action(row, true);
      if (!clean) return null;
      const id = row.id;
      if (!_isFinite(id) || ids[id] !== true) return null;
      ids[id] = false;
      list[i] = { id, ...clean };
    }
    return { orders: list, why: why === undefined ? '' : why };
  }

  _addEventListener('message', function (event) {
    const msg = event.data;
    if (!token) {
      if (msg.kind !== 'init') return;
      token = msg.token;
      squad = msg.squad;
      memLimit = msg.memoryLimitBytes;
      actionLimit = msg.actionLimitBytes;
      try {
        _import(msg.url);
        decideFn = typeof decide === 'function' ? decide : null;
        reply('init', 0, decideFn ? null : 'NO_DECIDE');
      } catch { reply('init', 0, 'LOAD_ERROR'); }
      return;
    }
    if (msg.kind !== 'turn' || msg.token !== token) return;
    const { state, seq } = msg;
    const fail = code => reply('turn', seq, code);
    let code = 'INVALID_STATE';
    try {
      if (msg.flat) {
        const b = state.bullets, expanded = [];
        for (let i = 0; i < b.length; i += 9) expanded[expanded.length] = {
          id:b[i],x:b[i+1],y:b[i+2],vx:b[i+3],vy:b[i+4],owner:b[i+5],team:b[i+6],bounces:b[i+7],age:b[i+8]
        };
        state.bullets = expanded;
      }
      // 用调用前的归属和数量验令，篡改 units 不能更改车权。
      const ids = {}, n = squad ? state.units.length : 0;
      for (let i = 0; i < n; i++) ids[state.units[i].id] = true;
      const { width, height } = state;
      code = 'PLAYER_THROW';
      const raw = decideFn(state, memory);
      code = 'MEMORY_JSON';
      const encoded = _stringify(memory);
      if (typeof encoded !== 'string') return fail(code);
      if (_encode(encoded).length > memLimit) return fail('MEMORY_LIMIT');
      const next = _parse(encoded);
      if (!next || typeof next !== 'object' || _isArray(next)) return fail('MEMORY_TYPE');
      code = squad ? 'INVALID_ORDERS' : 'INVALID_ACTION';
      const clean = squad ? collective(raw, ids, n) : action(raw, false);
      if (!clean) return fail(code);
      let answer = _stringify(clean);
      if (_encode(answer).length > actionLimit) return fail('ACTION_LIMIT');
      // 与 race.js 相同，可选观众图层损坏时只舍弃图层，不得替换车辆的有效指令。
      if (!squad && raw.forecast !== undefined) {
        const forecast = _forecast(raw.forecast, width, height, _isArray, _isFinite);
        if (forecast) {
          const extra = _stringify({ ...clean, forecast });
          if (_encode(extra).length <= actionLimit) answer = extra;
        }
      }
      memory = next;
      reply('turn', seq, null, answer);
    } catch { fail(code); }
  });
}

// 这段只在无外网的裁判页执行。超时只返回警示，不结束仍在计算的 Worker。
// 一次只启动一席。警示出现时保留该承诺和整批原始输入，后续席位必须等显式复核。
async function install({ sources, tokens, policy, workerSource }) {
  const blob = parts => URL.createObjectURL(new Blob(parts, { type:'application/javascript' }));
  const refUrl = blob([workerSource]);
  const workers = [], seqs = Array(8).fill(0);
  let batch = null, broken = null;
  function request(i, kind, data) {
    const worker = workers[i], token = tokens[i], seq = kind === 'init' ? 0 : ++seqs[i];
    return new Promise(resolve => {
      const started = performance.now();
      const idleError = e => { e?.preventDefault(); broken ??= { i, code:'WORKER_CRASH' }; };
      function done(code, action) {
        worker.onmessage = () => { broken ??= { i, code:'PROTOCOL' }; };
        worker.onerror = worker.onmessageerror = idleError;
        resolve({ i, code, action, elapsed: performance.now() - started });
      }
      worker.onerror = e => { e.preventDefault(); done('WORKER_CRASH'); };
      worker.onmessageerror = () => done('PROTOCOL');
      worker.onmessage = e => {
        const d = e.data;
        if (!d || d.token !== token || d.seq !== seq || d.kind !== kind ||
            (d.code !== null && typeof d.code !== 'string')) return done('PROTOCOL');
        if (d.code) return done(d.code);
        if (kind === 'init') return done(null);
        if (typeof d.value !== 'string' || d.value.length > policy.actionLimitBytes) return done('PROTOCOL');
        try {
          const action = JSON.parse(d.value);
          if (!action || typeof action !== 'object' || Array.isArray(action)) return done('PROTOCOL');
          done(null, action);
        } catch { done('PROTOCOL'); }
      };
      try { worker.postMessage({ token, kind, seq, ...data }); }
      catch { done('TRANSFER'); }
    });
  }
  async function observe(pending, ms, i) {
    let timer;
    try {
      return await Promise.race([pending, new Promise(resolve => {
        timer = setTimeout(() => resolve({ i, code:'WATCHDOG' }), ms);
      })]);
    } finally { clearTimeout(timer); }
  }

  window.stopAll = () => {
    for (const worker of workers) worker.terminate();
    URL.revokeObjectURL(refUrl);
    batch = null;
  };
  for (let i = 0; i < 8; i++) {
    const url = blob(["'use strict';\n", sources[i], '\n']);
    try {
      workers[i] = new Worker(refUrl);
      const result = await observe(request(i, 'init', { url, ...policy }), policy.initWatchdogMs, i);
      if (result.code || broken) return broken || result;
    } catch { return { i, code:'WORKER_START' }; }
    finally { URL.revokeObjectURL(url); }
  }
  window.runBatch = async function (input) {
    if (broken) return broken;
    if (input) {
      if (batch) return { i:batch.order[batch.pos], code:'OVERLAP' };
      const { snapshots, order } = input;
      const p = typeof snapshots === 'string' ? JSON.parse(snapshots) : snapshots;
      if (p.flat === true) p.shared.bullets = new Float64Array(p.shared.bullets);
      const states = Array.isArray(p) ? p : p.seats.map(s => s && Object.assign(s, p.shared));
      batch = { states, order, pos:0, pending:null, results:Array(8).fill(null) };
    }
    if (!batch) return { i:-1, code:'NO_PENDING_BATCH' };
    const b = batch;
    while (b.pos < b.order.length) {
      const i = b.order[b.pos], state = b.states[i];
      if (broken) return broken;
      // 已发出的本次调用只观察、不再发。尚未执行的席位也保留原步快照。
      b.pending ??= request(i, 'turn', { state, flat:state.bullets instanceof Float64Array });
      const result = await observe(b.pending, policy.watchdogMs, i);
      if (broken || result.code) return broken || { i, code:result.code };
      b.results[i] = result;
      b.pending = null;
      b.pos++;
    }
    batch = null;
    return { results:b.results };
  };
  return { ready:true };
}

function settings(opts, squad) {
  if (!opts || typeof opts !== 'object' || Array.isArray(opts) ||
      Object.getPrototypeOf(opts) !== Object.prototype ||
      Reflect.ownKeys(opts).some(k => !['watchdogMs','initWatchdogMs'].includes(k))) {
    throw new ScriptPause('INVALID_POLICY', 0, -1, 'init');
  }
  const { watchdogMs = DEFAULTS.watchdogMs, initWatchdogMs = DEFAULTS.initWatchdogMs } = opts;
  if (![watchdogMs, initWatchdogMs].every(ms => Number.isSafeInteger(ms) && ms > 0 && ms <= 2147483647)) {
    throw new ScriptPause('INVALID_POLICY', 0, -1, 'init');
  }
  return Object.freeze({ squad, watchdogMs, initWatchdogMs, sourceLimitBytes:DEFAULTS.sourceLimitBytes,
    memoryLimitBytes:DEFAULTS.memoryLimitBytes,
    actionLimitBytes:squad ? DEFAULTS.squadActionLimitBytes : DEFAULTS.actionLimitBytes });
}

function snapshots(states, squad, expected, count) {
  const tick = Array.isArray(states) ? states.find(s => Number.isSafeInteger(s?.tick))?.tick : null;
  const fail = (i, code = 'INVALID_STATE') => { throw new ScriptPause(code, tick ?? expected ?? 0, i, 'input'); };
  if (!Array.isArray(states) || states.length !== 8 || tick == null || tick < 0) fail(-1);
  if ((expected !== null && tick !== expected) || (squad && tick % 4)) fail(-1, 'STEP_SEQUENCE');
  const active = Array(8).fill(null), ids = new Map();
  for (let i = 0; i < 8; i++) {
    const s = states[i];
    // 单车淘汰用显式 null。军团淘汰用相应队号的空 units。
    if (!squad && s === null) continue;
    if (!s || s.tick !== tick || (squad ? s.team !== i || !Array.isArray(s.units) : s.me?.team !== i)) fail(i);
    const cars = squad ? s.units : [s.me];
    for (const t of cars) {
      if (t?.team !== i || !Number.isSafeInteger(t.id) || t.id <= 0 || ids.has(t.id) ||
          !Number.isFinite(t.hp) || !(t.hp > 0)) fail(i);
      ids.set(t.id, i);
    }
    if (cars.length) active[i] = s;
  }
  // 单车的全场可见表与军团的局部可见表都不能引用未列入本步的活车。
  for (const s of active) if (s && Array.isArray(s.enemies)) {
    for (const e of s.enemies) if (!e || !ids.has(e.id) || ids.get(e.id) !== e.team) fail(e?.team);
  }
  const order = Array.from({ length:8 }, (_, k) => (count + k) % 8).filter(i => active[i]);
  if (!order.length) fail(-1);
  return { tick, order, snapshots:pack(active) };
}

async function launch(sources, opts, squad) {
  const policy = settings(opts, squad);
  if (!Array.isArray(sources) || sources.length !== 8) throw new ScriptPause('SOURCE_COUNT', 0, -1, 'init');
  const scripts = [];
  for (let i = 0; i < 8; i++) {
    const text = sources[i];
    if (typeof text !== 'string' || !text.trim() || text.includes('\0') ||
        Buffer.byteLength(text) > policy.sourceLimitBytes || Buffer.from(text).toString('utf8') !== text) {
      throw new ScriptPause('SOURCE_INVALID', 0, i, 'init');
    }
    scripts.push(text);
  }
  let browser, page, closing, frame, issue;
  let busy = false, count = 0, expected = null;
  const stats = scripts.map(() => ({
    calls:0, attempts:0, failed:0, alerts:0, ms:0, lastOrder:-1,
    // 与旧回放统计兼容。v35 没有这些处罚或重建操作。
    timeouts:0, disabled:false, disabledReason:null, rebuilds:0, memoryResets:0
  }));
  function currentTick() { return frame?.tick ?? expected ?? 0; }
  function close() {
    if (!closing) closing = (async () => {
      if (!browser) return;
      try {
        if (page && !page.isClosed() && !busy) await page.evaluate(() => window.stopAll?.());
      } catch { /* 若裁判页失联仍须关闭自己启动的浏览器 */ }
      try { await browser.close(); }
      catch { throw new ScriptPause('SHUTDOWN', currentTick(), -1, 'close'); }
      if (browser.isConnected()) throw new ScriptPause('SHUTDOWN', currentTick(), -1, 'close');
    })();
    return closing;
  }
  try {
    browser = await chromium().launch({ headless:true, chromiumSandbox:true,
      args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run'] });
    const context = await browser.newContext({ serviceWorkers:'block', permissions:[], acceptDownloads:false, offline:true });
    const origin = 'http://127.0.0.1:19866/';
    await context.route('**/*', route => {
      const req = route.request();
      if (req.isNavigationRequest() && req.url() === origin) return route.fulfill({
        contentType:'text/html', body:'<!doctype html><title>v35</title>',
        headers:{'Content-Security-Policy':"default-src 'none'; child-src blob:; worker-src blob:; connect-src 'none'; script-src blob:"}
      });
      return route.abort();
    });
    page = await context.newPage();
    await page.goto(origin);
    const ready = await page.evaluate(install, {
      sources:scripts, policy, tokens:scripts.map(() => crypto.randomBytes(16).toString('hex')),
      workerSource:'(' + referee.toString() + ')(' + cleanForecast.toString() + ');'
    });
    if (!ready?.ready) throw new ScriptPause(ready?.code || 'PROTOCOL', 0, ready?.i ?? -1, 'init');
  } catch (e) {
    await close();
    if (e instanceof ScriptPause) throw e;
    throw new ScriptPause('SANDBOX_START', 0, -1, 'init');
  }

  async function run(states, review) {
    if (closing) throw new ScriptPause('CLOSED', currentTick(), -1, 'decide');
    if (busy) {
      issue = new ScriptPause('OVERLAP', currentTick(), -1, 'decide');
      throw issue;
    }
    if (issue && !(review && issue.reviewable)) throw issue;
    if (review && !issue) throw new ScriptPause('NO_PENDING_BATCH', currentTick(), -1, 'review');
    issue = null;
    busy = true;
    let phase = 'input';
    try {
      if (!review) frame = snapshots(states, squad, expected, count);
      const { tick, order } = frame;
      phase = 'decide';
      const response = await page.evaluate(input => window.runBatch(input), review ? null : frame);
      if (issue) throw issue;
      if (closing) throw new ScriptPause('CLOSED', tick, -1, phase);
      if (response?.code) {
        const { i, code } = response;
        if (stats[i]) {
          if (code === 'WATCHDOG') stats[i].alerts++;
          else stats[i].failed++;
        }
        throw new ScriptPause(code, tick, i, phase, code === 'WATCHDOG');
      }
      const results = response?.results;
      if (!Array.isArray(results) || results.length !== 8)
        throw new ScriptPause('PROTOCOL', tick, -1, phase);
      for (const i of order) {
        const r = results[i];
        if (r?.i !== i || r.code !== null || !r.action || !Number.isFinite(r.elapsed) || r.elapsed < 0)
          throw new ScriptPause('PROTOCOL', tick, i, phase);
      }
      // 仅在全部活跃席合法后一次性交出整步；未完成的动作不落入统计或下一步。
      const output = Array(8).fill(null);
      for (const [pos, i] of order.entries()) {
        const { action, elapsed } = results[i];
        output[i] = squad ? action : { ...action, latency:elapsed };
        stats[i].ms += elapsed;
        stats[i].calls++;
        stats[i].attempts++;
        stats[i].lastOrder = pos;
      }
      expected = tick + (squad ? 4 : 1);
      count++;
      frame = null;
      return output;
    } catch (e) {
      issue ??= e instanceof ScriptPause ? e : new ScriptPause(phase === 'input' ? 'INVALID_STATE' :
        closing ? 'CLOSED' : 'TRANSPORT', currentTick(), -1, phase);
      throw issue;
    } finally { busy = false; }
  }
  return Object.freeze({
    policy, get stats() { return structuredClone(stats); }, get paused() { return issue ?? null; },
    decide:states => run(states, false), waitForReview:() => run(null, true), close
  });
}

const open = (sources, opts = {}) => launch(sources, opts, false);
const openSquads = (sources, opts = {}) => launch(sources, opts, true);
module.exports = { open, openSquads, DEFAULTS, ScriptPause };
