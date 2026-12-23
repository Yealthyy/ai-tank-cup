// 用正式录像里记录的每一步动作，让引擎重新算一遍第一轮，再和录像逐项比对。
// 不运行选手程序。用法：node replay.cjs（八局全查）或 node replay.cjs 3
// Feeds every recorded action back into the engine and compares the result with the recording.
// It does not run the bots. Usage: node replay.cjs --en (all games) or node replay.cjs 3 --en
'use strict';
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),crypto=require('node:crypto');
const sum=x=>crypto.createHash('sha256').update(x).digest('hex');
const exp=require('./expected.json'),Rules=require('./src/r1/rules/rules35.cjs');
const read=f=>fs.readFileSync(path.join(__dirname,f));
const EN=process.argv.includes('--en'),say=(zh,en)=>EN?en:zh;
const LIMIT=0.001; // 位置允许的最大偏差（场地单位，车身半径是 14）

function check(want){
  const raw=zlib.gunzipSync(read(`replays/R1-0${want.game}.gz`));
  if(sum(raw)!==want.replaySha256)return{game:want.game,pass:false,note:say('录像文件指纹不对','the recording does not match its SHA-256')};
  const o=JSON.parse(raw);
  if(JSON.stringify(o.drivers)!==JSON.stringify(exp.programs.map(v=>v.sha256)))return{game:want.game,pass:false,note:say('录像里登记的程序指纹和 seats/ 对不上','bot fingerprints in the recording do not match seats/')};
  const sources=exp.programs.map((v,i)=>{const s=read(`seats/${i}.js`);if(sum(s)!==v.sha256)throw Error(say(`seats/${i}.js 指纹不对`,`seats/${i}.js does not match its SHA-256`));return s.toString('utf8')});
  const acts=[];for(const d of o.decisions)(acts[d.tick]??=[])[d.team]=d;
  const game=Rules.makeGame({names:exp.programs.map(v=>v.name),sources,seed:o.seed,position:o.position,eligible:[0,1,2,3,4,5,6,7]});
  let missing=0,used=0;
  while(!game.r.done){
    const now=acts[game.w.tick]||[];
    const list=game.states().map((s,i)=>{if(!s)return null;if(now[i]){used++;return now[i]}missing++;return{move:0,speed:0,aim:0,fire:false}});
    if(missing)break;
    game.step(list);game.r.decisions.length=0;
  }
  const r=game.r;let events=0,frames=0,dev=0;
  const key=e=>JSON.stringify([e.tick,e.type,e.owner,e.target??null,e.bullet,e.team,e.cause??'']);
  for(let i=0;i<Math.max(r.events.length,o.events.length);i++){
    const a=r.events[i],b=o.events[i];if(!a||!b||key(a)!==key(b)){events++;continue}
    dev=Math.max(dev,Math.abs(a.x-b.x),Math.abs(a.y-b.y));
  }
  for(let i=0;i<Math.max(r.frames.length,o.frames.length);i++){
    const a=r.frames[i],b=o.frames[i];if(!a||!b||a.tick!==b.tick||a.tanks.length!==b.tanks.length){frames++;continue}
    b.tanks.forEach((t,k)=>{const u=a.tanks[k];if(u.id!==t.id||u.hp!==t.hp){frames++;return}dev=Math.max(dev,Math.abs(u.x-t.x),Math.abs(u.y-t.y))});
  }
  const winner=r.outcome?.winner===o.outcome.winner&&r.outcome?.reason===o.outcome.reason;
  const pass=!missing&&used===o.decisions.length&&!events&&!frames&&winner&&dev<LIMIT;
  return{game:want.game,pass,ticks:r.ticks,actions:used,eventCount:o.events.length,eventDiff:events,frameDiff:frames,maxDeviation:dev,sameOutcome:winner,missing};
}

const pick=process.argv.slice(2).find(v=>v!=='--en'),games=pick?exp.games.filter(g=>g.game===Number(pick)):exp.games;
if(!games.length){console.error(say('用法：node replay.cjs [1-8]','Usage: node replay.cjs [1-8] --en'));process.exit(2)}
let bad=0;
for(const g of games){
  let x;try{x=check(g)}catch(e){x={game:g.game,pass:false,note:String(e.message)}}
  if(!x.pass)bad++;
  const dev=x.note?'':x.maxDeviation.toExponential(1);
  console.log(EN?(x.note?`Game ${x.game}: ${x.note}`:`Game ${x.game}: ${x.pass?'match':'MISMATCH'}. ${x.ticks} steps, ${x.actions} actions, ${x.eventCount} events; event differences ${x.eventDiff}, frame differences ${x.frameDiff}, largest position error ${dev}, outcome ${x.sameOutcome?'same':'different'}`)
    :x.note?`第 ${x.game} 局：${x.note}`:`第 ${x.game} 局：${x.pass?'一致':'不一致'}。${x.ticks} 步，${x.actions} 条动作，${x.eventCount} 个事件；事件不同 ${x.eventDiff}，画面帧不同 ${x.frameDiff}，位置最大偏差 ${dev}，结局${x.sameOutcome?'相同':'不同'}`);
}
console.log(say(bad?`${bad} 局不一致`:`${games.length} 局全部一致`,bad?`${bad} game(s) do not match`:`${games.length} game(s) match`));
process.exitCode=bad?1:0;
