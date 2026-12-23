/* 离线推演：Codex 的引擎、第一轮规则和封闭运行环境原样使用，八队程序各占一个线程同时算。 */
const Sim=(()=>{'use strict';
const SRC=JSON.parse(document.getElementById('bots').textContent);
const refSource='('+Referee.toString()+')('+Race.cleanForecast.toString()+');';
// 双击打开的网页里，线程读不到页面的 blob 地址，选手程序改用 data 地址交给它
const dataUrl=s=>{const b=new TextEncoder().encode(s);let t='';for(let i=0;i<b.length;i+=8192)t+=String.fromCharCode(...b.subarray(i,i+8192));return 'data:text/javascript;charset=utf-8;base64,'+btoa(t)};
const blob=s=>URL.createObjectURL(new Blob(s,{type:'application/javascript'}));
async function open({seed,position,on,tactics}){
 const names=Show.TEAM.map(t=>t[0]),game=Rules35.makeGame({names,sources:SRC,seed,position,eligible:on,label:'离线体验'}),refUrl=blob([refSource]),W=Array(8).fill(null);let closed=false;
 const ask=(w,msg)=>new Promise(ok=>{w.wait=ok;w.w.postMessage({token:w.token,...msg})});
 await Promise.all(on.map(async i=>{const url=dataUrl("'use strict';\n"+SRC[i]+'\n'),w={w:new Worker(refUrl),token:'t'+i+Math.random(),seq:0,bad:0};W[i]=w;w.w.onmessage=e=>w.wait?.(e.data);w.w.onerror=e=>{e.preventDefault();w.bad=9;w.wait?.({code:'CRASH'})};
  const r=await ask(w,{kind:'init',seq:0,url,squad:false,memoryLimitBytes:262144,actionLimitBytes:8192});if(r.code)w.bad=9}));
 URL.revokeObjectURL(refUrl);
 // 走一步：同一时刻的战况同时发给在场各队，全部答完才一起执行
 async function step(){const st=game.states();const acts=await Promise.all(st.map(async(s,i)=>{if(!s)return null;s.tactic=tactics[i]||{};const w=W[i],halt={move:s.me.angle||0,speed:0,aim:s.me.aim||0,fire:false,why:'程序出错，停车'};if(w.bad>=9)return halt;const r=await ask(w,{kind:'turn',seq:++w.seq,state:s,flat:false});if(r.code){w.bad++;return halt}return JSON.parse(r.value)}));
  if(closed)return false;game.step(acts);game.r.decisions.length=0;return true}
 return{r:game.r,w:game.w,step,close(){closed=true;W.forEach(w=>w?.w.terminate())},faults:()=>W.map(w=>w?w.bad:0)}}
return{open}})();
