// Shared referee. This module never evaluates players' code or contacts a model.
(function (root, make) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const api = make(node ? require('./engine.js') : root.Arena);
  if (node) module.exports = api;
  root.Race = api;
})(globalThis, function (Arena) {
  'use strict';
  const version='CUP-08-v4';
  // Continuous orders and uniformly scaled arenas must not mix with v13 scores.
  const liveVersion='CUP-08-v5';
  const scriptVersion='CUP-08-v6'; // Only R1 changes. Preserve v4 archives at their original cadence.
  const openVersion='CUP-08-v8', classicVersion='CUP-08-v7';
  const isFreeScript=v=>v===openVersion||v===classicVersion;
  function scriptStride(r) {
    if(r?.round!==1||r.rules?.hz!==r.hz)return 0;
    if(r.version===openVersion)return r.hz===60&&r.rules.decisionTicks===1&&r.rules.reload===0.2&&
      r.rules.bulletSpeed===270&&r.rules.bulletLife===5&&r.rules.maxBounces===6&&r.rules.maxLiveShells===8?1:0;
    if(r.version===classicVersion)return r.hz===60&&r.rules.decisionTicks===1&&r.rules.reload===0.1&&
      !Object.hasOwn(r.rules,'maxLiveShells')&&
      r.rules.bulletLife===10&&r.rules.maxBounces===null?1:0;
    if(r.hz!==20)return 0;
    const n=r.version===scriptVersion?1:r.version===version?4:0;
    return r.rules.decisionTicks===n?n:0;
  }
  // Also embedded verbatim in the isolated worker. Copy only numbers; no caller
  // objects, toJSON hooks or annotations enter game state or future inputs.
  function cleanForecast(input,width,height,isArray=Array.isArray,finite=Number.isFinite) {
    if(!input||typeof input!=='object'||isArray(input)||!finite(width)||!finite(height)||width<=0||height<=0)return;
    const result={};
    function read(a,line) {
      if(!isArray(a))return;
      const n=a.length;
      if(!finite(n)||n%1!==0||n<(line?2:1)||n>4294967295)return;
      // Only the number of marks on screen is bounded. Keep both time endpoints.
      const limit=line?64:16, count=n<limit?n:limit;
      const out=[];
      let last=-1;
      for(let i=0;i<count;i++){
        const index=count===n?i:Math.round(i*(n-1)/(count-1));
        const p=a[index];
        if(!isArray(p)||p.length!==3)return;
        const v=p[0],w=p[1],z=p[2];
        if(!finite(v)||!finite(w)||!finite(z))return;
        const x=line?w:v,y=line?z:w;
        if(x<0||x>width||y<0||y>height)return;
        if(line?(v<0||v<=last):(z<=0||z>(width>height?width:height)))return;
        // Sub-pixel coordinates are enough for the spectator layer. Do not
        // round time (strict order, even across very long forecasts).
        const px=n=>Math.round(n*1000)/1000;
        last=v;out[i]=line?[v,px(w),px(z)]:[px(v),px(w),px(z)||z];
      }
      return out;
    }
    const path=read(input.path,true),danger=read(input.danger,false);
    if(path)result.path=path;
    if(danger)result.danger=danger;
    if(path||danger)return result;
  }
  function validScriptLog(r) {
    const stride=scriptStride(r);
    if(!stride||!Number.isInteger(r.ticks)||r.ticks<=0||r.frames?.length!==r.ticks+1||!Array.isArray(r.decisions))return false;
    let idx=0;
    for(let tick=0;tick<r.ticks;tick+=stride){
      const frame=r.frames[tick];
      if(frame?.tick!==tick||frame.tanks?.length!==8)return false;
      for(const t of frame.tanks)if(t.hp>0){
        const d=r.decisions[idx++];
        if(!d||d.tick!==tick||d.id!==t.id||d.team!==t.team||d.source!=='脚本记录'||
           d.applied!==(isFreeScript(r.version)?!d.fault:true)||
           d.windowIndex!==Math.floor(tick/(5*r.hz))||Object.hasOwn(d,'next'))return false;
        if(isFreeScript(r.version)&&(typeof d.fault!=='boolean'||d.fault&&(d.speed!==0||d.fire!==false)))return false;
        if(Object.hasOwn(d,'forecast')&&(stride!==1||d.fault||
           JSON.stringify(cleanForecast(d.forecast,r.map?.width,r.map?.height))!==JSON.stringify(d.forecast)))return false;
      }
    }
    return idx===r.decisions.length;
  }
  const N = 8, HZ = 20, WINDOW = 100, STEP = 1000 / HZ, LIMIT = STEP * WINDOW;
  const PRICES = [50,25,1,10,5,10,25,5];
  const DELAYS = [370,945,550,1300,240,2080,760,1510];
  const TEAMS = [
    {name:'黑曜',color:'#394554'},{name:'电光',color:'#2868fd'},
    {name:'紫罗兰',color:'#9b45ee'},{name:'碧海',color:'#00a796'},
    {name:'极地',color:'#08a3dc'},{name:'日冕',color:'#ff642f'},
    {name:'赤焰',color:'#ea3855'},{name:'琥珀',color:'#e5a008'}
  ];
  const list = f => Array.from({length:N}, (_,i) => f(i));
  const num = Number.isFinite;
  const int = (x, a, b) => Number.isSafeInteger(x) && x >= a && x <= b;
  const angle = a => ((a % 360) + 360) % 360;
  const point = (x,y) => Math.atan2(y,x) * 180 / Math.PI;
  const dist2 = (a,b) => (a.x-b.x)**2 + (a.y-b.y)**2;
  function nearest(xs, me, n) {
    if (xs.length <= n) return xs.slice().sort((a,b) => dist2(me,a)-dist2(me,b) || a.id-b.id);
    const top = [];
    for (let i=0; i<xs.length; i++) {
      const x = xs[i], d = dist2(me, x);
      if (top.length === n) {
        const last = top[n-1];
        if (d > last.d || (d === last.d && x.id >= last.x.id)) continue;
      }
      let k = top.length;
      while (k > 0 && (d < top[k-1].d || (d === top[k-1].d && x.id < top[k-1].x.id))) k--;
      top.splice(k, 0, {x, d});
      if (top.length > n) top.pop();
    }
    return top.map(e => e.x);
  }
  function check(ok, msg) { if (!ok) throw new RangeError(msg); }
  // A subset can only ever be an explicitly unranked live transport test.
  // Preserve the registered seat numbers and never manufacture opponents.
  function trialRoster(key){
    check(typeof key==='string'&&key.length>=2&&key.length<=8&&
      [...'ABCDEFGH'].filter(x=>key.includes(x)).join('')===key,'试车名单须按 A 到 H 顺序选取至少两席，不得重复');
    return [...key].map(x=>'ABCDEFGH'.indexOf(x));
  }
  function eight(a, valid, key) {
    check(Array.isArray(a) && a.length === N && list(i=>valid(a[i])).every(Boolean), key);
    return a.slice();
  }

  // Fixed-point ledger. No binary floating-point residues enter a budget decision.
  const SCALE = 1e6;
  const amount = x => x / SCALE;
  function units(x) {
    const u = Math.round(x * SCALE);
    return num(x) && x >= 0 && Number.isSafeInteger(u) && amount(u) === x ? u : NaN;
  }
  const positive = x => units(x) > 0;
  // Prices are quoted in millionths. Keep the original numerator and divisor
  // for the fleet ratio; rounding the average first can cost a team a car.
  const ceilDiv=(a,b)=>Number((BigInt(a)+BigInt(b)-1n)/BigInt(b));
  function calibrate(samples) {
    const rows = eight(samples, a=>Array.isArray(a) && a.length>0, '八队均需提交校准记录');
    const priceBasis=rows.map(row=>{
      check(row.length === rows[0].length, '校准样本数不一致');
      let cost=0, valid=0;
      for (const s of row) {
        check(s && num(units(s.cost)) && typeof s.valid==='boolean', '校准回执缺失或金额非法');
        cost += units(s.cost);  // failed requests also cost money
        valid += +s.valid;
      }
      check(valid && cost && Number.isSafeInteger(cost), '无有效校准价');
      check(units(amount(cost))===cost,'校准金额超出精度');
      return Object.freeze({total:amount(cost),valid});
    });
    const prices=priceBasis.map(p=>amount(ceilDiv(units(p.total),p.valid)));
    // Preserve the numerical price-list API. Rooms and replays also pass
    // priceBasis explicitly so a JSON round trip keeps the original fractions.
    return Object.freeze(Object.defineProperty(prices,'priceBasis',{value:Object.freeze(priceBasis)}));
  }
  function budgetPlan(input,seconds=5,basis=input?.priceBasis){
    const prices=eight(input,positive,'八队单价须为正数且最多六位小数');
    check(num(seconds)&&seconds>0&&seconds<=3600,'比赛时长非法');
    const priceBasis=eight(basis===undefined?prices.map(total=>({total,valid:1})):basis,
      p=>p&&positive(p.total)&&Number.isSafeInteger(p.valid)&&p.valid>0,'校准计数或总价非法')
      .map(({total,valid})=>({total,valid}));
    const ratios=priceBasis.map(({total,valid},i)=>{
      const n=units(total);
      check(ceilDiv(n,valid)===units(prices[i]),'校准均价与回放不符');
      return {n:BigInt(n),d:BigInt(valid)};
    });
    const top=ratios.reduce((a,b)=>a.n*b.d>=b.n*a.d?a:b);
    const counts=ratios.map(p=>Number((top.n*p.d)/(top.d*p.n)));
    const base=Math.max(...prices.map(units)),cap=base*Math.ceil(seconds/5);
    const total=counts.reduce((n,x)=>n+x,0);
    check(Number.isSafeInteger(cap)&&Number.isSafeInteger(total)&&units(amount(cap))===cap,'军费或车数超出精度');
    return {prices,priceBasis,counts,total,base,cap};
  }
  function checkRoomBudget(input,seconds,maxCosts,limit,basis){
    const plan=budgetPlan(input,seconds,basis);
    check(plan.total<=256,'阵容 '+plan.total+' 辆，超出本机 256 辆上限，不会自动缩编');
    const max=eight(maxCosts,positive,'八队预留上限非法');
    check(plan.prices.every((p,i)=>max[i]>=p&&units(max[i])<=plan.base),'单次预留上限须在本队单价与单窗军费之间');
    check(positive(limit)&&BigInt(plan.cap)*BigInt(N)<=BigInt(units(limit)),'全场预留超过安全限额或限额精度非法');
    return plan;
  }
  // All times are integer milliseconds. A response exactly at the deadline
  // cannot steer. Concurrency must be reserved for this seat on its channel.
  function capacityPlan(plan,maxCosts,profiles) {
    const cap=eight(profiles,p=>p&&int(p.concurrency,1,256)&&int(p.maxPerWindow,1,1e9)&&
      int(p.p95Ms,1,1e9)&&int(p.overheadMs,0,LIMIT-1),'第三轮需提供八席实测容量、单窗请求限额与延迟');
    return cap.map(({concurrency,maxPerWindow,p95Ms,overheadMs},i)=>{
      const need=Math.min(plan.counts[i],Math.floor(plan.base/units(maxCosts[i])));
      const waves=Math.floor((LIMIT-1-Math.max(100,overheadMs))/p95Ms);
      const available=Math.min(concurrency*waves,maxPerWindow);
      return {concurrency,maxPerWindow,p95Ms,overheadMs,need,available,
        minConcurrency:waves?Math.ceil(need/waves):null,ready:available>=need};
    });
  }
  function checkCapacity(plan,maxCosts,profiles) {
    const result=capacityPlan(plan,maxCosts,profiles);
    const errors=result.flatMap((p,i)=>p.ready?[]:[
      'ABCDEFGH'[i]+' 席首窗需要 '+p.need+' 次，预计仅能完成 '+p.available+' 次'+
      (p.maxPerWindow<p.need?'，单窗请求限额不足':p.minConcurrency?'，所需并发至少 '+p.minConcurrency:'，延迟超过窗口')]);
    check(!errors.length,'第三轮容量不足，禁止启动。'+errors.join('。'));
    return result.map(({concurrency,maxPerWindow,p95Ms,overheadMs})=>({concurrency,maxPerWindow,p95Ms,overheadMs}));
  }
  function rate(ratings, standings) {
    const before=eight(ratings,num,'八队赛前分');
    const order=eight(standings,s=>s && int(s.team,0,N-1) && int(s.rank,1,N),'八队排名')
      .sort((a,b)=>a.team-b.team);
    check(order.every((s,i)=>s.team===i), '缺席或重复队伍');
    // One match. Each pair contributes once, using the same frozen ratings.
    return before.map((r,i)=>{
      let delta=0;
      for(let j=0;j<N;j++) if (j!==i) {
        const score=0.5+0.5*Math.sign(order[j].rank-order[i].rank);
        delta += score - 1/(1+10**((before[j]-r)/400));
      }
      return r + 32*delta/(N-1);
    });
  }
  function rotations(opts={}) { return list(rotation=>({...opts,rotation,...(opts.id ? {id:opts.id+'-'+rotation} : {})})); }
  function rateSet(ratings, games) {
    const all=eight(games,g=>g && g.trialSeats===undefined && !g.skipF && int(g.rotation,0,N-1) && g.standings?.length===N,'需要同图八局');
    const first=all[0];
    check(new Set(all.map(g=>g.rotation)).size===N && all.every(g=>
      (first.round!==3||JSON.stringify(g.dispatch?.capacity)===JSON.stringify(first.dispatch?.capacity))&&
      ['version','control','round','editionRound','seed','seconds','sync','demo','counts','teams','prices',
        ...(first.editionRound!==undefined?['mode','drivers','formationIds']:[]),
        ...(first.round===3?['unit','cnyPerUnit','billingVersion','priceBasis','maxCosts']:[])].every(k=>JSON.stringify(g[k])===JSON.stringify(first[k]))),
      '轮换缺失或混用赛制');
    const results=all.sort((a,b)=>a.rotation-b.rotation).map(g=>rate(ratings,g.standings));
    return list(i=>results.reduce((sum,row)=>sum+row[i],0)/N);
  }
  function parse(a) {
    if (!a || !num(a.move) || !num(a.aim) || !num(a.speed) || a.speed<0 || a.speed>1 ||
        typeof a.fire!=='boolean' || (a.why!==undefined && (typeof a.why!=='string' ||
        a.why.length>48 || [...a.why].length>24 || /[\u0000-\u001f]/.test(a.why)))) return null;
    return {move:angle(a.move),speed:a.speed,aim:angle(a.aim),fire:a.fire,why:a.why || '未提供'};
  }
  // A single order may plan four additional one-second movements. Never poll
  // the model for these or count the steps as separate billable decisions.
  function plan(a) {
    const first=parse(a);
    if(!first || a.next===undefined) return first;
    if(!Array.isArray(a.next) || a.next.length>4) return null;
    const next=Array.from(a.next,b=>b?.next===undefined?parse(b):null);
    if(next.some(b=>!b)) return null;
    return next.length?{...first,next}:first;
  }
  const stop = (t,why) => ({move:t.angle,speed:0,aim:t.aim,fire:false,why});
  const pickTank = ({id,team,x,y,angle,aim,hp,cooldown}) => ({id,team,x,y,angle,aim,hp,cooldown});
  function visible(world,id,local) {
    if(!local) {
      const s=world.state(id);
      const born=s.rules.hz===60?new Map(world.bullets.map(b=>[b.id,b.born])):null;
      return {t:s.t,tick:s.tick,width:s.width,height:s.height,me:pickTank(s.me),
        enemies:s.enemies.map(pickTank),allies:s.allies.map(pickTank),
        bullets:s.bullets.map(({id,x,y,vx,vy,owner,team,bounces})=>({id,x,y,vx,vy,owner,team,bounces,
          ...(born?{age:(s.tick-born.get(id))/s.rules.hz}:{})})),
        walls:s.walls.map(w=>({...w})),polygon:world.map.polygon.map(p=>({...p})),rules:{...s.rules}};
    }
    const me=world.tanks[id-1];
    if(!me || me.id!==id) throw RangeError('vehicle id');
    const enemies=[], allies=[];
    for(const t of world.tanks) if(t!==me && t.hp>0) (t.team===me.team?allies:enemies).push(t);
    return {t:world.tick/HZ,tick:world.tick,width:world.map.width,height:world.map.height,me:pickTank(me),
      enemies:nearest(enemies,me,6).map(pickTank),allies:nearest(allies,me,6).map(pickTank),
      bullets:nearest(world.bullets,me,12).map(({id,x,y,vx,vy,owner,team,bounces})=>({id,x,y,vx,vy,owner,team,bounces})),
      walls:world.map.walls.map(w=>({...w})),polygon:world.map.polygon.map(p=>({...p})),rules:{...world.rules}};
  }

  // Local films only. A five-step plan is made from one snapshot. There is
  // no per-tick teammate detector in the referee, even in a crowded battle.
  function formationPlan(world, me, aim, d, move, speed, raySafe) {
    const mates=nearest(world.tanks.filter(t=>t.team===me.team&&t.id!==me.id&&t.hp>0),me,6);
    const toRad=Math.PI/180, u=Math.cos(aim*toRad), v=Math.sin(aim*toRad);
    const obstructed=mates.some(t=>{
      const x=t.x-me.x,y=t.y-me.y,along=Math.max(0,Math.min(x*u+y*v,d,190));
      return (x-u*along)**2+(y-v*along)**2 < (world.rules.radius+world.rules.bulletRadius+5)**2;
    });
    const clear=!obstructed && raySafe(me.x,me.y,aim,Math.min(d,195));
    const urgent=d<110, inRange=d<=485;
    // Spread the approaches and take deliberate shots instead of holding the trigger.
    const first=urgent?0:Math.min(3,Math.floor(d/145));
    const steps=Array.from({length:5},(_,i)=>{
      const fire=clear && inRange && (i===first || (i===first+2 && d<245));
      return {move,speed,aim,fire,why:fire?'锁定近敌，单发射击':obstructed?'前方有友车，换位':'沿掩体移动，观察射界'};
    });
    return {...steps[0],next:steps.slice(1)};
  }
  // A local demonstration only. One independent tactical choice per vehicle per window.
  function demoOrder(world, me, windowIndex, enemies, raySafe) {
    if (!enemies.length) return stop(me,'守住阵地');
    const enemy=nearest(enemies,me,1)[0], d=Math.sqrt(dist2(me,enemy));
    const cx=world.map.width/2, cy=world.map.height/2;
    const dc=Math.hypot(me.x-cx,me.y-cy);
    const aim=angle(point(enemy.x-me.x,enemy.y-me.y));
    const center=point(cx-me.x,cy-me.y);
    const side=((windowIndex+me.id)%2 ? 1 : -1);
    if (world.round===3 && world.tanks.length>8) {
      // Split on the two sides of the spawn shield, then converge inward.
      const radial=90+me.team*45+world.rotation*45;
      const lateral=-(me.x-cx)*Math.sin(radial*Math.PI/180)+(me.y-cy)*Math.cos(radial*Math.PI/180);
      const lane=Math.abs(lateral)<1 ? (me.id%2?1:-1) : Math.sign(lateral);
      const scale=world.map.width/1100;
      const depth=-(me.x-cx)*Math.cos(radial*Math.PI/180)-(me.y-cy)*Math.sin(radial*Math.PI/180);
      const entry=depth>387*scale && Math.abs(lateral)<112*scale;
      // A large shield can take more than one turn to clear. Keep heading for
      // the same end while the car is behind it, instead of reversing each turn.
      const gap=Math.max(0,56*scale+46-Math.abs(lateral));
      // At close range move predominantly along the shield. Front and rear
      // ranks then have room to emerge in parallel without piling up.
      const angleOut=Math.max(4,Math.min(65,point(Math.max(65,depth-405*scale),gap)));
      const move=entry ? angle(radial+lane*angleOut) :
        angle(d<160 ? aim+side*73 : dc>315*scale ? center+lane*12 : d>425 ? center+lane*15 : aim+side*27);
      return formationPlan(world,me,aim,d,move,entry?0.9:d<160?0.7:0.86,raySafe);
    }
    if (dc>365 && windowIndex===0) {
      // Give the demo formation separate approach lanes; this does not
      // touch the orders submitted by an external commander.
      const spread=world.tanks.length>8 ? ((me.id*3)%7-3)*2.5 : 0;
      const flank=angle(center+side*(52+spread));
      return {move:flank,speed:0.95,aim:angle(center),fire:false,why:'绕出掩体，展开阵型'};
    }
    const close=d < world.rules.radius*11;
    // An opening flank is only for leaving the spawn cover. Repeating it
    // at the rim can trap a bot behind that cover for the whole match.
    const advance=dc>300 ? center+side*18 : aim+side*12;
    const move=angle(close ? aim+side*88 : d>world.rules.speed*3 ? advance : aim+side*38);
    const safeFire=raySafe(me.x,me.y,aim,Math.min(d,160));
    return {move,speed:close?0.72:0.92,aim,fire:safeFire,
      why:close?'侧移还击':d>world.rules.speed*3?(dc>300?'向中场推进':'迂回接近敌车'):'压近最近敌车'};
  }
  // Shared low-level wall avoidance. No inferred targets and no autonomous fire.
  function driver(map,rules,steer,external) {
    const r=rules.radius, r2=r*r;
    const obstacles=map.walls.map(w=>{
      const a=(w.angle||0)*Math.PI/180, c=Math.cos(a), s=Math.sin(a);
      return {x:w.x+w.w/2,y:w.y+w.h/2,u:w.w/2,v:w.h/2,c,s,
        ex:(w.w*Math.abs(c)+w.h*Math.abs(s))/2,ey:(w.w*Math.abs(s)+w.h*Math.abs(c))/2};
    });
    const edges=map.polygon.map((p,i)=>{
      const q=map.polygon[(i+1)%map.polygon.length], dx=q.x-p.x,dy=q.y-p.y;
      const sign=Math.sign(dx*(map.height/2-p.y)-dy*(map.width/2-p.x));
      const len=sign*Math.hypot(dx,dy);
      return {x:p.x,y:p.y,nx:-dy/len,ny:dx/len};
    });
    function clear(x,y,pad=r,pad2=r2) {
      for (let i=0;i<edges.length;i++) {
        const e=edges[i];
        if ((x-e.x)*e.nx+(y-e.y)*e.ny < pad) return false;
      }
      for (let i=0;i<obstacles.length;i++) {
        const w=obstacles[i], dx=x-w.x, dy=y-w.y;
        if (dx>=w.ex+pad || dx<=-w.ex-pad || dy>=w.ey+pad || dy<=-w.ey-pad) continue;
        const u=Math.max(0,Math.abs(dx*w.c+dy*w.s)-w.u);
        const v=Math.max(0,Math.abs(dy*w.c-dx*w.s)-w.v);
        if (u*u+v*v<pad2) return false;
      }
      return true;
    }
    const muzzle=r*3.5;
    const raySafe=(x,y,deg,dist)=>{
      const rad=deg*Math.PI/180, vx=Math.cos(rad), vy=Math.sin(rad);
      const b=rules.bulletRadius, b2=b*b, step=14;
      for(let s=step;s<dist;s+=step) if(!clear(x+vx*s,y+vy*s,b,b2)) return false;
      return clear(x+vx*dist,y+vy*dist,b,b2);
    };
    const drive=(t,a)=>{
      // Real entrants decide when to shoot. Physics, including ricochets, is shared.
      const fire=a.fire && (external || raySafe(t.x,t.y,a.aim,muzzle));
      if(!a.speed) return fire===a.fire?a:{...a,fire};
      const move=steer(t,a.move,Math.max(r*0.65,rules.speed*a.speed*0.14));
      return move===a.move && fire===a.fire ? a : {...a,move,fire};
    };
    drive.raySafe=raySafe;
    return drive;
  }

  function create(opts={}) {
    const {seed=2026,round=1,rotation=0,seconds=60,external=false,now=()=>performance.now()}=opts;
    check(int(round,1,3) && int(rotation,0,7) && num(seconds) && seconds>0 && seconds<=3600, '赛制或时长非法');
    const prices=eight(opts.prices??PRICES,positive,'八队单车模拟价');
    const maxCosts=eight(opts.maxCosts??prices,positive,'八队单次预留上限');
    const latencies=eight(opts.latencies??DELAYS,x=>num(x)&&x>=0,'八队模拟延迟 ms');
    const teams=eight(opts.teams??TEAMS,t=>t && typeof t.name==='string' && typeof t.color==='string','八队名称与颜色')
      .map(({name,color})=>({name,color}));
    const budget=round===3?budgetPlan(prices,seconds,opts.priceBasis??opts.prices?.priceBasis):null;
    const base=budget?.base??Math.max(...prices.map(units));
    const expected=budget?.counts??list(()=>1);
    const continuous=round===2 && !opts.sync && !opts.legacyWindow;
    const skipF=opts.skipF===true;
    check(!skipF || (continuous && opts.rehearsal===true),'F 席仅可在第二轮连续联调中留空');
    const counts=eight(opts.counts??expected,n=>int(n,1,round===3?512:1),'每队车数超出范围');
    if(skipF)counts[5]=0;
    const trial=opts.trialSeats===undefined?null:trialRoster(opts.trialSeats);
    if(trial){
      check(skipF===!trial.includes(5)&&external&&continuous&&opts.rehearsal===true&&opts.counts===undefined,'指定席位仅供不计分的外部连续试车');
      counts.forEach((_,i)=>{counts[i]=Number(trial.includes(i))});
    }
    const cap=budget?.cap??0;
    check(Number.isSafeInteger(cap) && (external || round!==3 || prices.every((p,i)=>p<=maxCosts[i])), '预算或预留上限非法');
    const sync=round===3 || (round===2 && !!opts.sync);
    const live=external && round===2 && !sync;
    const openScript=round===1&&opts.scriptHz!==20;
    check(round!==1||opts.scriptHz===undefined||[20,60].includes(opts.scriptHz),'脚本频率无效');
    const world=Arena.create({seed,round,rotation,counts:counts.slice(),seconds,manual:round>1||external,spreadTrial:!!trial,scriptHz:openScript?60:undefined,weaponSet:opts.weaponSet});
    const hz=world.rules.hz;
    check(hz===(openScript?60:20),'引擎与裁判时钟不符');
    const drive=driver(world.map,world.rules,world.steer,external);
    const byId=new Map(world.tanks.map(t=>[t.id,t]));
    check(byId.size===counts.reduce((a,b)=>a+b) && counts.every((n,i)=>world.tanks.filter(t=>t.team===i&&t.hp>0).length===n),'首帧阵容不完整');
    const revised=continuous||round===3;
    const id=opts.id??((openScript?(opts.weaponSet==='v7'?'v24-r':'v36-r'):round===1?'v23-r':revised?'v14-r':'v13-r')+round+'-'+seed+'-'+rotation+(sync?'-s':'')+(external?'-external':'-demo'));
    const ledger=list(()=>({spent:0,reserved:0,credit:0}));
    const budgets=list(()=>({}));
    function balance(team) {
      const b=ledger[team];
      Object.assign(budgets[team],{cap:amount(cap),spent:amount(b.spent),reserved:amount(b.reserved),
        remaining:amount(cap-b.spent-b.reserved),credit:amount(b.credit),paid:amount(b.spent-b.credit)});
    }
    ledger.forEach((_,i)=>balance(i));
    const replay={id,version:openScript?(opts.weaponSet==='v7'?classicVersion:openVersion):round===1?scriptVersion:revised?liveVersion:version,seed,round,rotation,seconds,external,demo:!external||skipF||!!trial,sync,teams,prices,counts,maxCosts,
      latencies:external?null:latencies,customCounts:counts.some((n,i)=>n!==expected[i]),
      map:world.map,rules:world.rules,frames:[world.frame()],events:world.events,decisions:[],standings:[],
      windows:[],receipts:[],budgets,unit:'模拟单位（非真实报价或扣款）',base:amount(base),hz,windowMs:LIMIT,
      source:external?'外部提交':'本地模拟',rejected:0};
    const idleTicks=10*HZ;  // Per-car loss of control, never a command window.
    if(continuous)Object.assign(replay,{control:'continuous',windowMs:null,skipF,idleMs:idleTicks*STEP});
    if(trial)Object.assign(replay,{trialSeats:opts.trialSeats,source:'同场试车 · 不计分'});
    const constrained=!!budget&&external&&counts.some((n,i)=>BigInt(n)*BigInt(units(maxCosts[i]))>BigInt(base));
    const lastGranted=list(()=>0);
    if(budget)Object.assign(replay,{billingVersion:constrained?3:2,priceBasis:budget.priceBasis});
    // In guarded rooms every adapter must receive a permit before contacting
    // a provider. A missing bill for an issued permit is never auto-released.
    const guard=round===3&&external&&opts.meterSeats ?
      eight(opts.meterSeats,b=>typeof b==='boolean','计量席位非法').slice() : null;
    // Replay protocol 2 orders equal clock readings with a referee sequence.
    // No timing fields supplied by the controller are used for settlement.
    let dispatchSeq=0;
    if(guard?.some(Boolean))replay.dispatch={protocol:2,seats:guard,claims:[],releases:[],
      ...(opts.meterLimits?{limits:opts.meterLimits.slice()}:{}),
      ...(opts.capacity?{capacity:checkCapacity(budget,maxCosts,opts.capacity)}:{})};
    const stats=list(team=>({team,kills:0,alive:counts[team],lostAt:null,hits:0,selfHits:0,friendlyKills:0,selfKills:0,
      faults:0,orders:0,timeouts:0,skipped:0,delays:[]}));
    const active=new Map(), queued=new Map(), slots=new Map(), pendingRes=new Map();
    const inFlight=list(()=>0),permitsByCar=new Map();
    const permitCount=vehicle=>permitsByCar.get(vehicle)??0;
    let eventIndex=0, windowIndex=0, opened=0, windowRow, resolved=0, released=false, done=false;
    const start=now();
    const elapsed=()=>Math.max(0,now()-start);
    const age=()=>external ? Math.max(0,elapsed()-opened) : (world.tick-windowIndex*WINDOW)*STEP;
    const available=()=>Math.max(0,LIMIT-age());
    function fail(reason) { replay.rejected++; return {ok:false,reason,windowIndex}; }
    // In R2 the wire field windowIndex is the per-car reply number. It is
    // unrelated to the budget clock. A repeated observe cannot reset the timer.
    function dispatch(tank,seq,issuedMs) {
      const slot={tank,seq,issuedMs,issuedTick:world.tick};
      if(!external){
        const foes=world.tanks.filter(t=>t.hp>0&&t.team!==tank.team);
        slot.intent=demoOrder(world,tank,seq,foes,drive.raySafe);
        slot.due=issuedMs+Math.max(STEP,latencies[tank.team]);
      }
      slots.set(tank.id,slot);
    }
    function receive(slot,action,receivedMs) {
      const {tank,seq,issuedMs,issuedTick}=slot,{id,team}=tank;
      const latency=receivedMs-issuedMs, tick=world.tick+1;
      const row={id,team,tick,windowIndex:seq,issuedTick,issuedMs,receivedMs,
        latency,cost:0,...action,applied:false,source:replay.source};
      // If two replies fit inside a single physical step, apply the newest.
      // Record both without inventing an intermediate movement in the replay.
      const previous=queued.get(id);
      if(previous)previous.row.superseded=true;
      queued.set(id,{action,row});
      replay.decisions.push(row);
      stats[team].orders++;stats[team].delays.push(latency);
      dispatch(tank,seq+1,receivedMs);
      return {ok:true,acceptedIndex:seq,windowIndex:seq+1,latency,tick};
    }
    function continuousOrder(vehicle,index,command,receivedMs) {
      const slot=slots.get(vehicle);
      if(!slot || slot.tank.hp<=0)return fail('车辆不在场');
      const reject=reason=>({...fail(reason),windowIndex:slot.seq});
      if(index!==slot.seq)return reject('请读取本车最新序号，禁止重发和预交');
      const action=command && !Array.isArray(command) && !Object.hasOwn(command,'next') && parse(command);
      if(!action){
        stats[slot.tank.team].faults++;
        return reject('实时指令仅允许一个合法动作，不支持 next');
      }
      return receive(slot,action,receivedMs);
    }
    function claim(vehicle,index,requestId) {
      const slot=slots.get(vehicle), time=age();
      if(done||released||time>=LIMIT||!slot||!guard?.[slot.tank.team]||index!==windowIndex||
        !slot.reservation||slot.reservation.requestId!==requestId||slot.claimed||slot.settled)
        return {ok:false,reason:'调用许可未签发'};
      const team=slot.tank.team,limit=replay.dispatch.capacity?.[team]?.concurrency??replay.dispatch.limits?.[team];
      if(limit&&inFlight[team]>=limit)return {ok:false,reason:'本席并发已满'};
      slot.claimed=true;
      inFlight[team]++;
      permitsByCar.set(vehicle,permitCount(vehicle)+1);
      replay.dispatch.claims.push({id:vehicle,team:slot.tank.team,windowIndex:index,requestId,atMs:time,seq:++dispatchSeq});
      return {ok:true,requestId};
    }
    function returnUnused(){
      if(!replay.dispatch)return;
      for(const slot of slots.values()){
        const {id,team}=slot.tank,h=slot.reservation;
        if(!h||!guard[team]||slot.claimed||slot.settled)continue;
        check(pendingRes.get(h.requestId)===slot,'未发起的预留记录冲突');
        ledger[team].reserved-=units(h.maxCost);
        pendingRes.delete(h.requestId);
        slot.settled=true;
        balance(team);
        replay.dispatch.releases.push({id,team,windowIndex:slot.windowIndex,...h,reason:'no-permit'});
      }
    }
    function settle(slot, receipt, settledMs) {
      const h=slot.reservation;
      if(!h || !receipt || receipt.requestId!==h.requestId || slot.settled ||
         (guard?.[slot.tank.team]&&!slot.claimed)) return false;
      const cost=units(receipt.cost), credit=units(receipt.credit??0);
      if(!num(cost) || !num(credit) || credit>cost || cost>units(h.maxCost)) return false;
      const {team,id}=slot.tank, b=ledger[team];
      b.reserved-=units(h.maxCost); b.spent+=cost; b.credit+=credit;
      if(slot.claimed)inFlight[team]--;
      slot.settled=true; slot.cost=amount(cost);
      pendingRes.delete(h.requestId);
      balance(team);
      if(done) {
        const row=replay.standings.find(s=>s.team===team);
        if(row) row.cost=budgets[team].spent;
      }
      replay.receipts.push({id,team,windowIndex:slot.windowIndex,...h,cost:amount(cost),credit:amount(credit),paid:amount(cost-credit),
        ...(slot.claimed?{settledMs:settledMs??elapsed(),seq:++dispatchSeq}:{})});
      return true;
    }
    function settleLate(vehicle, index, receipt) {
      if(round!==3 || !receipt || typeof receipt.requestId!=='string') return false;
      const old=pendingRes.get(receipt.requestId);
      return !!old && old.tank.id===vehicle && old.windowIndex===index && settle(old,receipt);
    }
    function accept(slot, action, latency) {
      const {id,team}=slot.tank;
      const tick=windowIndex*WINDOW+(sync?0:Math.ceil(latency/STEP));
      const row={id,team,tick,windowIndex,latency,cost:slot.cost??0,...action,applied:false,
        issuedTick:windowIndex*WINDOW,receivedMs:opened+latency,source:replay.source};
      slot.submitted=true;
      replay.decisions.push(row);
      queued.set(id,{action,row});
      windowRow.received++;
      resolved++;
      stats[team].orders++; stats[team].delays.push(latency);
      return {ok:true,windowIndex,latency,tick};
    }
    function reserve(slot,windowLeft) {
      const {id:vehicle,team}=slot.tank;
      const b=ledger[team], maxCost=maxCosts[team];
      if (units(maxCost)>windowLeft || units(maxCost)>cap-b.spent-b.reserved) {
        slot.skipped=true;
        stats[team].skipped++;
        return;
      }
      slot.reservation={requestId:id+'/'+windowIndex+'/'+vehicle,maxCost};
      pendingRes.set(slot.reservation.requestId,slot);
      b.reserved+=units(maxCost);
      balance(team);
    }
    function open() {
      windowIndex=Math.floor(world.tick/WINDOW);
      opened=external&&sync ? elapsed() : windowIndex*LIMIT;
      released=false;
      resolved=0;
      windowRow={windowIndex,tick:world.tick,openedMs:opened,expected:0,received:0,timeouts:0};
      replay.windows.push(windowRow);
      slots.clear();
      const byTeam=list(()=>[]), alive=[];
      for(const t of world.tanks) if(t.hp>0) { byTeam[t.team].push(t); alive.push(t); }
      for(let team=0;team<N;team++) {
        const cars=byTeam[team];
        let windowLeft=base;
        const foes=!external ? alive.filter(t=>t.team!==team) : null;
        // If the window cannot cover everyone, continue after the last funded
        // vehicle. IDs remain ordered when a tank leaves the match.
        const first=constrained?Math.max(0,cars.findIndex(t=>t.id>lastGranted[team])):windowIndex;
        for(let i=0;i<cars.length;i++) {
          const tank=cars[(i+first)%cars.length];
          const slot={tank,windowIndex,submitted:false,faulted:false,reservation:null};
          slots.set(tank.id,slot);
          if(round===3) reserve(slot,windowLeft);
          if(slot.skipped) continue;
          if(constrained)lastGranted[team]=tank.id;
          if(round===3)windowLeft-=units(external?slot.reservation.maxCost:prices[team]);
          windowRow.expected++;
          if(!external) {
            slot.intent=demoOrder(world,tank,windowIndex,foes,drive.raySafe);
            slot.latency=latencies[team];
            if(round===3) settle(slot,{requestId:slot.reservation.requestId,cost:prices[team]});
          }
        }
      }
    }
    function release() {
      if(released) return true;
      if(!external) for(const slot of slots.values()) {
        if(!slot.submitted && !slot.skipped && slot.tank.hp>0 && slot.latency<LIMIT &&
            (sync || slot.latency<=age())) accept(slot,slot.intent,slot.latency);
      }
      if(!sync) return true;
      if(external && resolved<windowRow.expected && age()<LIMIT) return false;
      released=true;
      returnUnused();
      windowRow.waitMs=external ? age() : Math.min(LIMIT,Math.max(0,...Array.from(slots.values(),s=>s.latency??0)));
      return true;
    }
    function close() {
      for (const slot of slots.values()) {
        if(slot.skipped || slot.submitted || slot.faulted) continue;
        if(sync || (slot.tank.hp>0 && world.tick>=(windowIndex+1)*WINDOW)) {
          stats[slot.tank.team].timeouts++;
          windowRow.timeouts++;
        }
      }
    }
    function submit(vehicle,index,command,receipt) {
      if(!external || round===1) return fail('非外部指挥局');
      const receivedMs=elapsed();
      catchUpTo(receivedMs);
      if(done) {
        const settled=settleLate(vehicle,index,receipt);
        return {...fail('已完赛'),...(round===3?{settled}:{})};
      }
      if(continuous)return continuousOrder(vehicle,index,command,receivedMs);
      if(index!==windowIndex) return {...fail('窗口已过期或尚未开放'),...(round===3?{settled:settleLate(vehicle,index,receipt)}:{})};
      const slot=slots.get(vehicle);
      if(!slot || slot.tank.hp<=0) return {...fail('车辆不在场'),...(round===3?{settled:settleLate(vehicle,index,receipt)}:{})};
      if(slot.skipped) return fail('预算不足');
      if(slot.submitted || slot.settled) return fail('本窗已提交或结算');
      const action=plan(command);
      const latency=age();
      if(round===3 && !settle(slot,receipt,opened+latency)) return fail('预留编号或费用回执无效');
      // Even failed or late decisions can incur cost, but never control a car retroactively.
      if(released || latency>=LIMIT) return {...fail('超时'),...(round===3?{settled:true}:{})};
      if(!action) {
        stats[slot.tank.team].faults++;
        if(round===3) { slot.faulted=true; resolved++; }
        return {...fail('动作不合法'),...(round===3?{settled:true}:{})};
      }
      return accept(slot,action,latency);
    }
    function state(vehicle) {
      catchUp();
      const tank=byId.get(vehicle), slot=slots.get(vehicle);
      if(!tank || done || tank.hp<=0) return {done,alive:false,windowIndex};
      // No wall-clock side channel or submission/reservation fields in R1.
      if(round===1)return visible(world,vehicle,false);
      if(continuous)return {...visible(world,vehicle,false),done:false,alive:true,control:'continuous',
        windowIndex:slot.seq,remainingMs:Math.max(0,seconds*1000-elapsed()),submitted:false};
      const rem=released?0:available();
      return {...visible(world,vehicle,round===3),done:false,alive:true,windowIndex,
        remainingMs:rem,submitted:!!slot?.submitted,
        reservation:slot?.reservation && !slot.settled && !slot.claimed && rem>0 ? {...slot.reservation} : null};
    }

    // The referee sends a single snapshot to the browser. Each worker then
    // gets a separate structured clone. No strategy can mutate a rival's view.
    function scriptStates(){
      check(round===1&&!done,'仅脚本赛在场车辆可取同帧快照');
      const alive=world.tanks.filter(t=>t.hp>0);
      const common=visible(world,alive[0].id,false);
      const cars=[common.me,...common.enemies];
      return world.tanks.map(t=>!t.hp?null:{...common,me:cars.find(p=>p.id===t.id),
        enemies:cars.filter(p=>p.id!==t.id),allies:[]});
    }
    function scriptRecord(t, action) {
      const {id,team}=t;
      const a=parse(action);
      // Canonicalize wrap-around once more before recording. Negative source
      // angles can otherwise differ by one ulp when the engine normalizes them.
      if(a&&openScript){a.aim=angle(a.aim);a.move=angle(a.move)}
      const failure=openScript&&!a?(['timeout','disabled'].includes(action?.faultKind)?action.faultKind:'invalid'):null;
      if(!a){
        stats[team].faults++;
        if(failure==='timeout')stats[team].timeouts++;
        if(failure==='disabled')stats[team].skipped++;
      }
      const actual=a??stop(t,'脚本故障停车');
      const forecast=a&&external&&cleanForecast(action.forecast,world.map.width,world.map.height);
      replay.decisions.push({...actual,...(forecast?{forecast}:{}),...(failure?{faultKind:failure}:{}),id,team,tick:world.tick,windowIndex:Math.floor(world.tick/(5*hz)),
        source:'脚本记录',latency:num(action?.latency) && action.latency>=0 ? action.latency : 0,
        cost:0,applied:openScript?!!a:true,fault:!a});
      if(a||!openScript)stats[team].orders++;
      return actual;
    }
    function execute(t) {
      const pending=queued.get(t.id);
      if(continuous){
        if(pending){
          pending.row.applied=true;
          pending.row.effectiveTick=world.tick+1;
          pending.row.effectiveMs=(world.tick+1)*STEP;
          active.set(t.id,pending);queued.delete(t.id);
        }
        const current=active.get(t.id);
        if(!current)return stop(t,'等待首条指令');
        if(world.tick+1-current.row.effectiveTick>=idleTicks){
          stats[t.team].timeouts++;
          current.row.stoppedTick=world.tick+1;
          active.delete(t.id);
          return stop(t,'失联停车');
        }
        const actual=drive(t,current.action);
        if(pending)pending.row.initialAction={...actual};
        return actual;
      }
      if (pending && pending.row.tick<=world.tick) {
        pending.row.applied=true;
        pending.row.effectiveTick=world.tick;
        pending.row.effectiveMs=external ? elapsed() : world.tick*STEP;
        active.set(t.id,pending);
        queued.delete(t.id);
      }
      const last=active.get(t.id);
      if(!last || last.row.windowIndex<windowIndex-1) return stop(t,'基础驾驶待命');
      const since=world.tick-last.row.effectiveTick;
      const index=Math.min(Math.floor(since/HZ),last.action.next?.length??0);
      const intent=index ? last.action.next[index-1] : last.action;
      // A late successor may leave movement active, but cannot extend a firing order.
      const actual=drive(t,since>=WINDOW&&intent.fire ? {...intent,fire:false} : intent);
      if(last.action.next && index!==last.index) {
        last.index=index;
        (last.row.stepTicks??=[]).push(world.tick);
      }
      if(last===pending) last.row.initialAction={...actual};
      return actual;
    }
    function observe() {
      for(;eventIndex<world.events.length;eventIndex++) {
        const e=world.events[eventIndex];
        if(e.type!=='hit' && e.type!=='death') continue;
        const victim=byId.get(e.target), attacker=byId.get(e.owner);
        if(!victim) continue;
        e.cause=!attacker?'unknown':attacker.id===victim.id?'self':attacker.team===victim.team?'friendly':'enemy';
        if(e.type==='hit') {
          if(e.cause==='self') stats[victim.team].selfHits++;
          if(e.cause==='enemy') stats[attacker.team].hits++;
        } else {
          if(e.cause==='enemy') stats[attacker.team].kills++;
          if(e.cause==='friendly') stats[victim.team].friendlyKills++;
          if(e.cause==='self') stats[victim.team].selfKills++;
          if(--stats[victim.team].alive===0) stats[victim.team].lostAt=e.tick;
        }
      }
    }
    function finish() {
      done=true;
      const pct=(xs,f)=>xs.length ? xs[Math.ceil(xs.length*f)-1] : null;
      const order=stats.filter(s=>counts[s.team]>0).sort((a,b)=>(b.lostAt??Infinity)-(a.lostAt??Infinity) || a.team-b.team);
      let rank=1;
      replay.standings=order.map((s,i)=>{
        if(i && s.lostAt!==order[i-1].lostAt) rank=i+1;
        const {delays,...line}=s;
        delays.sort((a,b)=>a-b);
        const n=delays.length;
        const median=n ? (delays[(n-1)>>1]+delays[n>>1])/2 : null;
        const outcome=rank!==1?'loss':order[1].lostAt===s.lostAt?'draw':'win';
        return {...line,rank,outcome,median,p95:pct(delays,0.95),timeoutRate:s.timeouts/Math.max(1,s.orders+(openScript?s.faults-s.skipped:s.timeouts)),
          cost:budgets[s.team].spent};
      });
      replay.ticks=world.tick;
      replay.done=true;
    }
    function step(actions={}) {
      if(done || (live && elapsed()<(world.tick+1)*STEP)) return false;
      const script=round===1 && world.tick%world.rules.decisionTicks===0;
      const commands={};
      if(round!==1) {
        if(continuous){
          if(!external)for(const slot of slots.values()){
            // At an exact 50 ms boundary the live clock already committed this
            // step. The same response in a simulation belongs to the next step.
            if(slot.tank.hp>0&&slot.due<(world.tick+1)*STEP)receive(slot,slot.intent,slot.due);
          }
        }else if(!release()) return false;
        for(const t of world.tanks) if(t.hp>0) commands[t.id]=execute(t);
      } else if(script && external) {
        for(const t of world.tanks) if(t.hp>0) commands[t.id]=scriptRecord(t,actions?.[t.id]);
      }
      const entrants=script && !external ? world.tanks.filter(t=>t.hp>0) : null;
      world.step(commands);
      if(entrants) for(const t of entrants) {
        scriptRecord(t,t.lastAction);
        const row=replay.decisions.at(-1);
        row.tick--;
        row.windowIndex=Math.floor(row.tick/(5*hz));
      }
      const frame=world.frame();
      if(round!==1) for(const t of frame.tanks) {
        const order=active.get(t.id);
        if(order?.action.next) t.step=order.index+1;
        t.firing=t.hp>0 && !!byId.get(t.id).lastAction.fire;
      }
      replay.frames.push(frame);
      observe();
      if(round!==1 && !continuous && (world.done || world.tick%WINDOW===0)) {
        close();
        if(!world.done) open();
      }
      if(world.done) finish();
      return true;
    }
    function catchUpTo(ms) {
      if(live) {
        const target=Math.floor(ms/STEP);
        while(!done && world.tick<target && step()) { /* no delayed order can alter past ticks */ }
      }
      return world.tick;
    }
    function catchUp(){return catchUpTo(elapsed())}
    if(continuous)for(const t of world.tanks)dispatch(t,0,0);
    else if(round!==1) open();
    return {world,replay,step,submit,claim,permitCount,state,scriptStates,catchUp,get done(){return done;},get windowIndex(){return windowIndex;}};
  }
  function simulate(opts={}) {
    check(!opts.external,'外部局请用 create 与 step 驱动');
    const r=create(opts);
    while(!r.done) r.step();
    return r.replay;
  }
  // Rebuild from the seed and the recorded public actions. No player code,
  // timestamps, future positions or claimed standings are inputs to physics.
  function checkScriptReplay(r) {
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    check(isFreeScript(r?.version)&&r.round===1&&r.done===true&&r.sync===false&&
      typeof r.external==='boolean'&&typeof r.demo==='boolean'&&(r.demo||r.external)&&
      !r.control&&!r.skipF&&!r.customCounts&&!r.trialSeats&&r.windows?.length===0&&
      r.receipts?.length===0&&r.rejected===0&&r.windowMs===5000&&
      int(r.ticks,1,3600)&&r.seconds>0&&r.seconds<=60&&Number.isSafeInteger(r.seed)&&validScriptLog(r),
      '逐帧记录无效或第一轮规则不符');
    const game=create({round:1,scriptHz:60,seed:r.seed,rotation:r.rotation,seconds:r.seconds,
      weaponSet:r.version===classicVersion?'v7':undefined,
      teams:r.teams,external:r.external,now:()=>0});
    const rebuilt=game.replay;
    for(const field of ['counts','map','rules','hz'])check(same(rebuilt[field],r[field]),'复算不符 '+field);
    check(same(rebuilt.frames[0],r.frames[0]),'首帧或出生区不符');
    let idx=0;
    for(let tick=0;tick<r.ticks;tick++){
      check(!game.done,'完局后仍有指令');
      const actions={},start=idx;
      for(const t of game.world.tanks)if(t.hp){
        const row=r.decisions[idx++];
        check(row?.id===t.id&&row.tick===tick&&num(row.latency)&&row.latency>=0,'动作缺漏或错车');
        if(r.external)actions[t.id]=row.fault?{faultKind:row.faultKind}:row;
      }
      game.step(actions);
      for(let i=start;i<idx;i++)check(same(rebuilt.decisions[i],r.decisions[i]),'动作或停车与裁判不符，步 '+tick);
      check(same(rebuilt.frames[tick+1],r.frames[tick+1]),'动作与位置或炮弹不符，步 '+tick);
    }
    check(game.done&&idx===r.decisions.length&&rebuilt.ticks===r.ticks,'结束时刻不符');
    check(same(rebuilt.events,r.events)&&same(rebuilt.standings,r.standings),'击毁事件或胜负与逐步复算不符');
    if(r.runtime||r.external&&!r.demo){
      check(Array.isArray(r.runtime)&&r.runtime.length===8,'缺少八席执行统计');
      for(const s of rebuilt.standings){
        const x=r.runtime[s.team],calls=s.orders+s.faults;
        check(x&&x.calls===calls&&x.attempts===calls-s.skipped&&x.failed===s.faults&&
          x.timeouts===s.timeouts&&(!s.skipped||x.disabled),'执行统计与停车或超时不符，席位 '+s.team);
      }
    }
    return true;
  }
  // A full minute at ten shots/sec can accumulate more than 2.6 million
  // bullet samples. Store an id only if one exact IEEE-754 flight step from
  // the preceding sample recreates every field. Births, turns and exceptions
  // are full records. This leaves all commands and forecasts unchanged.
  const codec='straight-flight-60-v1';
  function packReplay(r) {
    if(!isFreeScript(r?.version)||r.round!==1||!r.done||r.hz!==60||r.frameEncoding||
       !Array.isArray(r.frames)||r.frames.reduce((n,f)=>n+f.bullets.length,0)<=350000)return r;
    let last=new Map();
    const frames=r.frames.map(f=>{
      const next=new Map();
      const bullets=f.bullets.map(b=>{
        const p=last.get(b.id);next.set(b.id,b);
        if(p&&b.owner===p.owner&&b.team===p.team&&b.vx===p.vx&&b.vy===p.vy&&b.bounces===p.bounces&&
          b.x===p.x+p.vx*(1/60)&&b.y===p.y+p.vy*(1/60)&&Object.keys(b).length===8)return b.id;
        return b;
      });
      last=next;return {...f,bullets};
    });
    return {...r,frames,frameEncoding:codec};
  }
  function unpackReplay(r) {
    if(!r||!Object.hasOwn(r,'frameEncoding'))return r;
    const {frameEncoding,...plain}=r;
    check(frameEncoding===codec&&isFreeScript(r.version)&&r.done===true&&r.round===1&&r.hz===60&&
      Array.isArray(r.frames)&&r.frames.length<=3601&&r.frames.length===r.ticks+1,'未知或不完整的回放格式');
    let last=new Map();
    plain.frames=r.frames.map((f,i)=>{
      check(f.tick===i&&Array.isArray(f.bullets)&&f.bullets.length<=800,'炮弹数量或顺序异常');
      const next=new Map();
      const bullets=f.bullets.map(b=>{
        if(typeof b==='number'){
          const p=last.get(b);
          check(p,'炮弹缺失上一帧');
          b={...p,x:p.x+p.vx*(1/60),y:p.y+p.vy*(1/60)};
        }
        check(b&&int(b.id,1,4800)&&!next.has(b.id)&&int(b.owner,1,8)&&int(b.team,0,7)&&
          Object.keys(b).length===8&&int(b.bounces,0,19200)&&[b.x,b.y,b.vx,b.vy].every(num),'炮弹记录异常');
        next.set(b.id,b);return b;
      });
      last=next;return {...f,bullets};
    });
    return plain;
  }
  return Object.freeze({version,liveVersion,scriptVersion,openVersion,classicVersion,isFreeScript,scriptStride,validScriptLog,checkScriptReplay,cleanForecast,packReplay,unpackReplay,trialRoster,create,simulate,rate,rateSet,rotations,calibrate,budgetPlan,checkRoomBudget,capacityPlan,checkCapacity});
});
