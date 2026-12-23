'use strict';
// 本地规则试验。无选手通道、正式收件、收费或正式榜入口。
const assert=require('node:assert/strict');
const Arena=require('../../../arena/engine.js'),R=require('../../../arena/race.js');
const crypto=require('node:crypto');
const regular=3600,limit=5400, Hz=60, letters='ABCDEFGH';
const ids=()=>Array.from({length:8},(_,i)=>i);
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
function zone(map,tick){
 const x=map.width/2,y=map.height/2;
 const full=Math.max(...map.polygon.map(p=>Math.hypot(p.x-x,p.y-y)));
 return {active:tick>=regular,startTick:regular,endTick:limit,x,y,radius:full*Math.max(0,Math.min(1,(limit-tick)/(limit-regular)))};
}
function applyRing(w,stop=regular,end=limit){
 if(w.tick<=stop)return;
 const z=zone(w.map,regular);z.radius*=Math.max(0,(end-w.tick)/(end-stop));
 for(const v of w.tanks)if(v.hp>0&&Math.hypot(v.x-z.x,v.y-z.y)>z.radius+1e-9){
  v.hp=0;w.events.push({type:'death',cause:'zone',tick:w.tick,target:v.id,owner:null,team:null,bullet:null,x:v.x,y:v.y});
 }
}
function judge(tick,before,alive,kills,stop=regular,end=limit){
 assert(before.length>=2&&new Set(before).size===before.length&&new Set(alive).size===alive.length&&alive.every(x=>before.includes(x)));
 assert(kills.length===8&&kills.every(x=>Number.isSafeInteger(x)&&x>=0)&&before.every(i=>Number.isInteger(i)&&i>=0&&i<8));
 const final=(winner,reason,extra={})=>({winner,reason,overtime:tick>stop,kills:[...kills],...extra});
 if(alive.length===1)return final(alive[0],tick>stop?'overtime':'last-team');
 if(tick===stop||!alive.length){
  const pool=alive.length?alive:before,max=Math.max(...pool.map(i=>kills[i])),heads=pool.filter(i=>kills[i]===max);
  if(heads.length===1)return final(heads[0],alive.length?'kills':'mutual-kills');
  if(!alive.length)return final(null,'rematch',{contenders:heads});
 }
 if(tick>=end)throw Error('加时结束仍有多队，暂停复核');
 return null;
}
function makeGame({names,sources,seed,position,leg=0,eligible=ids(),label='试跑'}){
 assert.equal(names.length,8);assert.equal(new Set(names).size,8);
 assert.equal(new Set(sources).size,8);assert(eligible.length>=2&&new Set(eligible).size===eligible.length);
 const rotation=(position-1+leg)%8,counts=ids().map(i=>Number(eligible.includes(i)));
 const w=Arena.create({seed,round:1,counts,rotation,manual:true,seconds:90,scriptHz:Hz});
 const tag='preview35-'+seed+'-r1-p'+position+'-l'+leg;
 const r=R.create({id:tag,round:1,seed,rotation,scriptHz:60,seconds:90,external:true,now:()=>0}).replay;
 const teams=r.teams.map((v,i)=>({...v,name:names[i]}));
 Object.assign(r,{demo:true,simulated:true,realContest:false,external:false,scoringEligible:false,source:'本地练习程序',editionRound:1,
  mode:'rule-preview-v35',label,leg,position,teams,counts,customCounts:leg!==0,map:w.map,events:w.events,rules:w.rules,
  frames:[w.frame()],regularTicks:regular,limitTicks:limit,drivers:sources.map(hash),decisions:[],ticks:0,done:false});
 const stats=ids().map(i=>({team:i,kills:0,alive:counts[i],lostAt:null,hits:0,selfHits:0,selfKills:0,friendlyKills:0,
   orders:0,faults:0,skipped:0,zoneDeaths:0,timeouts:0,median:null,p95:null,cost:0,timeoutRate:0}));
 const byId=x=>w.tanks[x-1],live=()=>w.tanks.filter(v=>v.hp>0);
 const score=()=>stats.map(s=>s.kills);
 function states(){
  const a=live(),common=w.state(a[0].id),cars=[common.me,...common.enemies],out=Array(8).fill(null);
  const z=zone(w.map,w.tick),scores=score();
  for(const me of cars)out[me.team]={...common,me,enemies:cars.filter(c=>c.id!==me.id),
    zone:z,scores,tactic:{},rules:{...common.rules,seconds:60,regularSeconds:60,overtimeSeconds:30}};
  const rules=out.find(Boolean).rules;for(const v of out)if(v)v.rules=rules;
  return out;
 }
 function step(actions){
  assert(!r.done&&w.tick<limit&&!w.done);const a=live(),before=a.map(t=>t.team);
  assert.equal(actions.length,8);assert.equal(actions.filter(Boolean).length,a.length);
  const ctrl={},records=[];
  for(const v of a){
   const x=actions[v.team];
   assert(x&&Number.isFinite(x.speed)&&x.speed>=0&&x.speed<=1&&Number.isFinite(x.move)&&Number.isFinite(x.aim)&&typeof x.fire==='boolean');
   const cmd={move:x.move,speed:x.speed,aim:x.aim,fire:x.fire,why:x.why||'未提供'};
   const forecast=R.cleanForecast(x.forecast,w.map.width,w.map.height);
   ctrl[v.id]=cmd;
   records.push({...cmd,id:v.id,team:v.team,tick:w.tick,windowIndex:Math.floor(w.tick/300),latency:x.latency||0,
     cost:0,applied:true,fault:false,source:'脚本记录',...(forecast?{forecast}:{})});
  }
  const i0=w.events.length;
  w.step(ctrl);applyRing(w);
  r.decisions.push(...records);for(const v of a)stats[v.team].orders++;
  for(let i=i0;i<w.events.length;i++){
   const e=w.events[i];if(!['death','hit'].includes(e.type))continue;
   const victim=byId(e.target),owner=byId(e.owner);assert(victim&&(!owner?e.cause==='zone':owner.team===e.team));
   e.cause=!owner?'zone':owner.id===victim.id?'self':owner.team===victim.team?'friendly':'enemy';
   const v=stats[victim.team];
   if(e.type==='hit'){if(e.cause==='enemy')stats[owner.team].hits++;if(e.cause==='self')v.selfHits++;continue}
   if(e.cause==='enemy')stats[owner.team].kills++;
   if(e.cause==='self')v.selfKills++;
   if(e.cause==='friendly')v.friendlyKills++;
   if(e.cause==='zone')v.zoneDeaths++;
   assert.equal(v.alive,1);v.alive=0;v.lostAt=w.tick;
  }
  r.frames.push(w.frame());r.ticks=w.tick;
  const alive=live().map(t=>t.team);
  const final=judge(w.tick,before,alive,score());
  if(w.tick===regular)r.at60={alive, kills:score(),overtime:!final};
  if(!final)return;
  final.before=before;final.alive=alive;r.outcome=final;r.done=w.done=true;
  const priority=s=>s.team===final.winner?2:final.contenders?.includes(s.team)?1:0;
  const sort=(s,t)=>priority(t)-priority(s)||(t.lostAt??1e9)-(s.lostAt??1e9)||
    ((s.alive&&t.alive)?t.kills-s.kills:0);
  const order=stats.filter(x=>counts[x.team]).sort(sort);
  let rank=1;
  r.standings=order.map((s,i)=>{if(i&&sort(order[i-1],s))rank=i+1;
    return {...s,rank,outcome:rank!==1?'loss':final.winner===null?'pending':'win'};});
 }
 return {states,step,r,w};
}
module.exports={makeGame,zone,applyRing,judge,hash,ids,regular,limit};
