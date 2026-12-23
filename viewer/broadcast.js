/* AI 坦克世界杯 观众版画面。全部图形来自真实回放；同一时刻必得同一画面。 */
(function(root){'use strict';
const W=1920,H=1080,TAU=Math.PI*2,D=Math.PI/180;
const FF='"ShowSans","Noto Sans CJK SC","Microsoft YaHei",sans-serif';
const C={void:'#0b0f11',floor:'#212b30',grid:'#2a353b',edge:'#8b989f',wall:'#64727a',wallHi:'#9aa8af',ink:'#f3f5f2',dim:'#94a1a7',faint:'#4d5a60',lime:'#cdfb5a',red:'#ff4a4a'};
const TEAM=[['GPT-6.3 Astra','#f4f4ee'],['Gemini 4 Neon','#4b86ff'],['Gemini 4 Carbon','#b07bff'],['Gemini Helium','#35d08c'],['DeepSeek V4.1-Flash-1214','#2fd0f5'],['Claude Opus 5.5','#ff8447'],['Hy4 标准版','#ff4f78'],['豆包 2.1 Lite','#ffc93c']];
const SHORT=['Astra','Neon','Carbon','Helium','DeepSeek','Opus 5.5','Hy4','豆包'];
// 左侧表：完整型号放不下的队拆两行，返回主行宽度供划线
function rowName(c,i,x,y,size){const n=TEAM[i][0],m=/^DeepSeek (.+)$/.exec(n);if(!m){txt(c,n,x,y,size,C.ink,700,'left',230);c.font='700 '+size+'px '+FF;return Math.min(230,c.measureText(n).width)}const u=x<60?5:0;txt(c,'DeepSeek',x,y-9-u,size,C.ink,700);txt(c,m[1],x,y+11-u,18,C.ink,600);c.font='700 '+size+'px '+FF;return c.measureText('DeepSeek').width}
const ROUND={1:['第一轮','自由编程'],2:['第二轮','暂停指挥'],3:['第三轮','军团协作']};
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v)),lerp=(a,b,z)=>a+(b-a)*z,turn=(a,b,z)=>a+((b-a+540)%360-180)*z,ease=x=>{x=clamp(x);return x*x*(3-2*x)},out=x=>1-Math.pow(1-clamp(x),3);
const hash=n=>{n=Math.imul(n^0x9e3779b9,0x85ebca6b);n^=n>>>13;n=Math.imul(n,0xc2b2ae35);return((n^n>>>16)>>>0)/4294967296};
function txt(c,s,x,y,size,color=C.ink,wt=500,al='left',max){c.font=wt+' '+size+'px '+FF;c.fillStyle=color;c.textAlign=al;c.textBaseline='alphabetic';if(max)c.fillText(s,x,y,max);else c.fillText(s,x,y)}
const poly=(c,p)=>{c.beginPath();p.forEach((v,i)=>i?c.lineTo(v.x,v.y):c.moveTo(v.x,v.y));c.closePath()};
const upto=(l,t)=>{let a=0,b=l.length;while(a<b){const m=(a+b)>>1;if(l[m].tick<=t)a=m+1;else b=m}return a};

/* 预处理一局：弹道索引、阵亡表、比分、自动机位 */
function prep(r,meta={}){r.game??=r.position;
 const hz=r.hz||r.rules?.hz||20,round=r.editionRound||r.round,last=r.frames.length-1,m=r.map;
 const team=new Map(r.frames[0].tanks.map(t=>[t.id,t.team])),counts=Array(8).fill(0);r.frames[0].tanks.forEach(t=>counts[t.team]++);
 const bul=new Map();r.frames.forEach((f,k)=>{for(const b of f.bullets||[]){let q=bul.get(b.id);if(!q)bul.set(b.id,q={t0:k,p:[],team:b.team});q.p.push(b.x,b.y)}});
 const deaths=[];for(const e of r.events)if(e.type==='death'){const tt=team.get(e.target),st=e.cause==='zone'?null:team.get(e.owner);
   deaths.push({...e,tt,st,kind:e.cause||(st==null?'zone':e.owner===e.target?'self':st===tt?'friendly':'enemy')})}
 const outAt=Array(8).fill(null),left=counts.slice();for(const d of deaths)if(--left[d.tt]===0)outAt[d.tt]=d.tick;
 const reg=r.rules.regularSeconds||60,ot=r.rules.overtimeSeconds||(round===3?35:30);
 const S={r,hz,round,last,m,team,counts,bul,deaths,outAt,reg,ot,meta,dur:last/hz,fx:r.events.filter(e=>e.type!=='hit'),winner:meta.winner??r.outcome?.winner??r.standings?.find(s=>s.rank===1)?.team};
 S.R0=Math.max(...m.polygon.map(p=>Math.hypot(p.x-m.width/2,p.y-m.height/2)));
 // 第一轮只有最高同分才缩圈；是否真的进入加时以回放为准
 S.zone=S.dur>reg+.2;S.cam=round===3?director(S):null;return S}
const zoneR=(S,t)=>S.zone&&t>S.reg?S.R0*clamp(1-(t-S.reg)/S.ot):null;

function director(S){
 const {deaths,hz,m,dur}=S,cx=m.width/2,step=.25,n=Math.ceil(dur/step)+1,raw=[],full=[cx,cx,m.height*1.07];let cur=full,hold=0;
 const hot=(a,b)=>{const ev=deaths.filter(d=>d.tick/hz>=a&&d.tick/hz<b);if(!ev.length)return null;let best=null;
  for(const e of ev){let s=0,x=0,y=0;const near=[];for(const f of ev){if(Math.hypot(f.x-e.x,f.y-e.y)<700){const w=f.kind==='enemy'?3:f.kind==='zone'?.6:1;s+=w;x+=f.x*w;y+=f.y*w;near.push(f)}}if(!best||s>best.s)best={s,x:x/s,y:y/s,near}}
  const sp=Math.max(...best.near.map(f=>Math.hypot(f.x-best.x,f.y-best.y)));return{...best,h:clamp(sp*2.2+850,1150,2300)}};
 for(let i=0;i<n;i++){const t=i*step;
  if(t<3.4){raw.push(full);continue}
  if(t>=hold&&t<dur-3){const a=hot(t-.4,t+5);if(a){const old=cur!==full&&deaths.some(d=>d.tick/hz>=t&&d.tick/hz<t+3.5&&Math.hypot(d.x-cur[0],d.y-cur[1])<cur[2]*.42);
     if(!old||a.s>6){cur=[a.x,a.y,a.h];hold=t+5}else hold=t+1.5}else{cur=full;hold=t+3}}
  const z=zoneR(S,t);let v=cur;if(z!=null){const q=ease((t-S.reg-6)/12),h=clamp(z*2+500,1000,full[2]);v=[lerp(cur[0],cx,q),lerp(cur[1],cx,q),lerp(cur[2],Math.min(h,2900),q)]}
  raw.push(v)}
 const sig=.75/step,k=[];for(let j=-9;j<=9;j++)k.push(Math.exp(-j*j/(2*sig*sig)));
 return{step,p:raw.map((_,i)=>{let s=0,a=0,b=0,h=0;k.forEach((w,j)=>{const v=raw[clamp(i+j-9,0,raw.length-1)];s+=w;a+=v[0]*w;b+=v[1]*w;h+=Math.log(v[2])*w});return[a/s,b/s,Math.exp(h/s)]})}}
function view(S,t,over){
 if(over)return over;if(!S.cam)return{x:S.m.width/2,y:S.m.height/2,k:1030/S.m.height};
 const u=clamp(t,0,S.dur)/S.cam.step,i=Math.min(Math.floor(u),S.cam.p.length-1),a=S.cam.p[i],b=S.cam.p[i+1]||a,f=u-i;return{x:lerp(a[0],b[0],f),y:lerp(a[1],b[1],f),k:H/lerp(a[2],b[2],f)}}

function logo(c,x,y,s){c.save();c.translate(x,y);c.scale(s/56,s/56);c.fillStyle=C.lime;c.beginPath();c.roundRect(0,0,56,56,13);c.fill();c.translate(28,28);c.rotate(-Math.PI/4);c.fillStyle=C.void;for(const q of[[-15,-15,30,30],[-17,-19,34,6],[-17,13,34,6]])c.fillRect(...q);c.fillStyle=C.lime;c.beginPath();c.arc(-1,0,8,0,TAU);c.fill();c.fillRect(1,-5,26,10);c.fillStyle=C.void;c.fillRect(0,-2.5,26,5);c.beginPath();c.arc(-1,0,3,0,TAU);c.fill();c.restore()}
function floor(c,S,k){const m=S.m;c.fillStyle=C.floor;poly(c,m.polygon);c.fill();c.save();c.clip();
 const g=m.width/20;c.strokeStyle=C.grid;c.lineWidth=1.2/k;c.beginPath();for(let i=1;i<20;i++){c.moveTo(i*g,0);c.lineTo(i*g,m.height);c.moveTo(0,i*g);c.lineTo(m.width,i*g)}c.stroke();
 c.translate(m.width/2,m.height/2);const q=m.width/1100;c.scale(q,q);c.strokeStyle='#35424a';c.lineWidth=1.6;c.beginPath();c.arc(0,0,96,0,TAU);c.stroke();txt(c,'健康',0,-8,44,'#2b373d',900,'center');txt(c,'叔叔',0,44,44,'#2b373d',900,'center');c.restore();
 c.lineJoin='round';poly(c,m.polygon);c.strokeStyle='#39454b';c.lineWidth=Math.max(16*m.width/1100,7/k);c.save();c.beginPath();c.rect(-m.width,-m.width,m.width*3,m.width*3);poly2(c,m.polygon);c.clip('evenodd');poly(c,m.polygon);c.stroke();c.restore();poly(c,m.polygon);c.strokeStyle=C.edge;c.lineWidth=2.4/k;c.stroke()}
const poly2=(c,p)=>{p.forEach((v,i)=>i?c.lineTo(v.x,v.y):c.moveTo(v.x,v.y));c.closePath()};
function walls(c,S,k){for(const w of S.m.walls){c.save();c.translate(w.x+w.w/2,w.y+w.h/2);c.rotate((w.angle||0)*D);const r=Math.min(w.w,w.h)*.28;c.fillStyle='#0006';c.beginPath();c.roundRect(-w.w/2+5/k,-w.h/2+7/k,w.w,w.h,r);c.fill();c.fillStyle=C.wall;c.beginPath();c.roundRect(-w.w/2,-w.h/2,w.w,w.h,r);c.fill();c.strokeStyle=C.wallHi;c.lineWidth=1.5/k;c.stroke();c.restore()}}
function tank(c,x,y,rad,hull,aim,col,px,kick=0){c.save();c.translate(x,y);c.scale(rad/16,rad/16);c.rotate(hull*D);
 if(px<4.2){c.fillStyle=col;c.fillRect(-15,-13,30,26);c.rotate((aim-hull)*D);c.fillRect(0,-3.5,25,7);c.restore();return}
 c.fillStyle='#0007';c.beginPath();c.roundRect(-15,-11,34,30,5);c.fill();
 c.fillStyle='#0a0e10';for(const s of[-1,1]){c.beginPath();c.roundRect(-17,s*11-4.5,34,9,3);c.fill()}
 if(px>9){c.strokeStyle='#59666c';c.lineWidth=1.3;c.beginPath();for(const s of[-1,1])for(let j=-13;j<=13;j+=4.4){c.moveTo(j,s*11-3);c.lineTo(j,s*11+3)}c.stroke()}
 c.fillStyle=col;c.beginPath();c.roundRect(-14.5,-9.5,29,19,3.5);c.fill();c.fillStyle='#0003';c.fillRect(-14,2.5,28,6.5);c.fillStyle='#fff5';c.fillRect(-13,-8.6,25,2);
 c.rotate((aim-hull)*D);c.fillStyle='#0a0e10';c.beginPath();c.roundRect(2-kick*4,-4,25,8,2);c.fill();c.fillStyle=col;c.fillRect(3-kick*4,-2.4,22.5,4.8);c.fillStyle='#0a0e10';c.beginPath();c.arc(0,0,8.8,0,TAU);c.fill();c.fillStyle=col;c.beginPath();c.arc(0,0,7,0,TAU);c.fill();c.fillStyle='#0005';c.beginPath();c.arc(-1.5,0,2.8,0,TAU);c.fill();c.restore()}

function field(c,S,t,tail,v,o){
 const {r,hz,m}=S,raw=clamp(t,0,S.dur)*hz,n=Math.min(Math.floor(raw+1e-7),S.last),f=clamp(raw-n),A=r.frames[n],B=r.frames[Math.min(n+1,S.last)],k=v.k,now=n+f,clk=now/hz+tail,rad=r.rules.radius||14,px=rad*k;
 c.save();c.translate(960,540);c.scale(k,k);c.translate(-v.x,-v.y);floor(c,S,k);
 const hx=W/2/k+80,hy=H/2/k+80,vis=(x,y)=>Math.abs(x-v.x)<hx&&Math.abs(y-v.y)<hy;
 // 阵亡处留下焦痕，战局痕迹一直可见
 const dn=upto(S.deaths,n);for(let i=0;i<dn;i++){const d=S.deaths[i],q=out((clk-d.tick/hz)/.7);if(!vis(d.x,d.y))continue;c.save();c.translate(d.x,d.y);c.rotate(hash(d.target)*TAU);const s=Math.max(rad,3/k);c.globalAlpha=.75*q;c.fillStyle='#0a0d0e';c.beginPath();for(let j=0;j<9;j++){const a=j/9*TAU,l=s*(1.15+.55*hash(d.target*9+j));c.lineTo(Math.cos(a)*l,Math.sin(a)*l)}c.fill();c.globalAlpha=.55*q;c.strokeStyle=TEAM[d.tt][1];c.lineWidth=Math.max(s*.2,1/k);c.beginPath();c.moveTo(-s*.55,-s*.55);c.lineTo(s*.55,s*.55);c.moveTo(s*.55,-s*.55);c.lineTo(-s*.55,s*.55);c.stroke();c.restore()}
 walls(c,S,k);
 const z=zoneR(S,now/hz);if(z!=null){c.save();poly(c,m.polygon);c.clip();c.beginPath();c.rect(0,0,m.width,m.height);c.arc(m.width/2,m.height/2,z,0,TAU);c.fillStyle='rgba(214,38,48,.26)';c.fill('evenodd');c.strokeStyle=C.red;c.lineWidth=4/k;c.beginPath();c.arc(m.width/2,m.height/2,z,0,TAU);c.stroke();c.restore()}
 // 炮弹：尾迹沿真实走过的路径，反弹处自然折返
 c.lineCap='round';c.lineJoin='round';const len=Math.round(hz*.16),bw=Math.max(4,2.1/k);
 for(const b of A.bullets||[]){const q=S.bul.get(b.id),i=n-q.t0,nx=i+1<q.p.length/2?[q.p[2*i+2],q.p[2*i+3]]:null;let x=b.x,y=b.y;if(nx&&f){x=lerp(x,nx[0],f);y=lerp(y,nx[1],f)}if(!vis(x,y))continue;
  const col=TEAM[b.team??q.team][1];c.strokeStyle=col;for(const [L,al,w] of[[len,.22,1.5],[Math.ceil(len/2),.6,1]]){c.globalAlpha=al;c.lineWidth=bw*w;c.beginPath();c.moveTo(x,y);for(let j=i;j>=Math.max(0,i-L);j--)c.lineTo(q.p[2*j],q.p[2*j+1]);c.stroke()}
  c.globalAlpha=1;c.fillStyle='#fff';c.beginPath();c.arc(x,y,bw*.8,0,TAU);c.fill()}
 const live=[],kick={};const en=upto(r.events,n);for(let i=en-1;i>=0&&clk-r.events[i].tick/hz<.12;i--)if(r.events[i].type==='shot')kick[r.events[i].owner]=1-(clk-r.events[i].tick/hz)/.12;
 A.tanks.forEach((a,i)=>{if(a.hp<=0)return;const b=B.tanks[i]?.hp>0?B.tanks[i]:a,x=lerp(a.x,b.x,f),y=lerp(a.y,b.y,f);live.push({id:a.id,team:a.team,x,y});if(!vis(x,y))return;tank(c,x,y,Math.max(rad,2.9/k),turn(a.hull??a.angle,b.hull??b.angle,f),turn(a.aim,b.aim,f),TEAM[a.team][1],px,kick[a.id]||0)});
 // 特效：全部在 0.7 秒内结束，保证终局能完全静止
 c.globalCompositeOperation='lighter';const fn=upto(S.fx,n);for(let i=fn-1;i>=0;i--){const e=S.fx[i],a=clk-e.tick/hz;if(a>=.7)break;if(a<0||!vis(e.x,e.y))continue;const u=Math.max(1,3.4/px);
  if(e.type==='death'){const p=a/.7,s=rad*u;c.save();c.translate(e.x,e.y);c.globalAlpha=1-p;const R=s*(1.2+3.2*out(p));const g=c.createRadialGradient(0,0,0,0,0,R);g.addColorStop(0,'#fff6d8');g.addColorStop(.3,'#ffb03a');g.addColorStop(.7,'#d4381a88');g.addColorStop(1,'#d4381a00');c.fillStyle=g;c.beginPath();c.arc(0,0,R,0,TAU);c.fill();c.strokeStyle='#ffd9a0';c.lineWidth=2.5/k*(1-p);c.beginPath();c.arc(0,0,s*(1+5*out(p)),0,TAU);c.stroke();
   for(let j=0;j<12;j++){const an=hash(e.target*31+j)*TAU,l=s*(1.5+5*hash(e.target*17+j))*out(p);c.strokeStyle=j%3?'#ffb451':TEAM[team(S,e.target)][1];c.lineWidth=2.4/k;c.beginPath();c.moveTo(Math.cos(an)*l*.75,Math.sin(an)*l*.75);c.lineTo(Math.cos(an)*l,Math.sin(an)*l);c.stroke()}c.restore()}
  else if(e.type==='bounce'&&a<.2){const p=a/.2;c.globalAlpha=1-p;c.strokeStyle='#ffe7b0';c.lineWidth=2/k;for(let j=0;j<5;j++){const an=hash(e.bullet*7+j)*TAU,l=rad*u*(.4+1.1*p);c.beginPath();c.moveTo(e.x+Math.cos(an)*l*.5,e.y+Math.sin(an)*l*.5);c.lineTo(e.x+Math.cos(an)*l,e.y+Math.sin(an)*l);c.stroke()}}
  else if(e.type==='shot'&&a<.09){c.globalAlpha=1-a/.09;c.fillStyle='#fff0c0';c.beginPath();c.arc(e.x,e.y,rad*u*.55,0,TAU);c.fill()}}
 c.restore();c.globalAlpha=1;c.globalCompositeOperation='source-over';
 // 车名只给剩余不多的队，避免盖住战场
 const cnt=Array(8).fill(0);live.forEach(l=>cnt[l.team]++);
 if(!o.noNames){const used=[],seen=[];for(const l of live){if(cnt[l.team]>(S.round===3?3:1))continue;if(seen.some(q=>q.team===l.team&&Math.hypot(q.x-l.x,q.y-l.y)*k<150))continue;seen.push(l);const x=(l.x-v.x)*k+960,y=(l.y-v.y)*k+540;if(x<-20||x>W+20||y<-20||y>H+20)continue;const s=SHORT[l.team];let yy=y-Math.max(px*1.5,9)-9;if(used.some(u=>Math.abs(u[0]-x)<90&&Math.abs(u[1]-yy)<24))yy=y+Math.max(px*1.5,9)+25;used.push([x,yy]);c.lineWidth=5;c.strokeStyle='#0b0f11cc';c.lineJoin='round';c.font='700 21px '+FF;c.textAlign='center';c.strokeText(s,x,yy);txt(c,s,x,yy,21,TEAM[l.team][1],700,'center')}}
 return{n,now,live,cnt}}
const team=(S,id)=>S.team.get(id);

function hud(c,S,t,st,v,o){
 const {hz,round}=S,sec=st.now/hz;const g=(x0,x1)=>{const q=c.createLinearGradient(x0,0,x1,0);q.addColorStop(0,'rgba(11,15,17,.94)');q.addColorStop(.62,'rgba(11,15,17,.8)');q.addColorStop(1,'rgba(11,15,17,0)');return q};
 if(round===3){c.fillStyle=g(0,520);c.fillRect(0,0,520,H);c.fillStyle=g(W,W-470);c.fillRect(W-470,0,470,H)}
 logo(c,48,44,52);txt(c,'AI 坦克世界杯',116,82,32,C.ink,800);
 const [rn,rt]=ROUND[round];txt(c,rn+'　'+rt,48,148,27,C.ink,600);txt(c,round===2?'唯一一局':'第 '+S.r.game+' 局，共 8 局',48,184,22,C.dim,500);
 const zr=zoneR(S,sec),s=Math.floor(sec+1e-6);txt(c,Math.floor(s/60)+':'+String(s%60).padStart(2,'0'),44,282,92,zr!=null?C.red:C.ink,800);
 if(zr!=null)txt(c,'缩圈中',262,282,30,C.red,700);
 const kills=Array(8).fill(0),ff=Array(8).fill(0);for(const d of S.deaths){if(d.tick>st.n)break;if(d.kind==='enemy')kills[d.st]++;if(d.kind==='friendly')ff[d.tt]++}
 const y0=356,dy=round===3?82:66;txt(c,round===3?'兵力':'战队',48,y0-20,20,C.dim,500);txt(c,'击毁',398,y0-20,20,C.dim,500,'right');
 for(let i=0;i<8;i++){const y=y0+18+i*dy,a=st.cnt[i],dead=!a,col=TEAM[i][1];c.globalAlpha=dead?.42:1;
  if(round===3){rowName(c,i,48,y+10,24);txt(c,String(kills[i]),398,y+10,28,C.ink,700,'right');txt(c,a+' / '+S.counts[i],340,y+10,20,C.dim,500,'right');
   const w=350*Math.sqrt(S.counts[i]/76);c.fillStyle='#2b353a';c.fillRect(48,y+24,w,9);c.fillStyle=col;c.fillRect(48,y+24,w*a/S.counts[i],9)}
  else{tank(c,66,y+2,15,-24,-24,col,15);const nw=rowName(c,i,98,y+10,25);txt(c,String(kills[i]),398,y+11,30,C.ink,700,'right');if(dead){c.strokeStyle=C.ink;c.lineWidth=2;const ly=i===4?y-7:y+2;c.beginPath();c.moveTo(98,ly);c.lineTo(98+nw,ly);c.stroke()}}
  c.globalAlpha=1}
 // 战报：同一队连续误伤合并成一条，密集自伤时仍读得懂
 const feed=[];for(const d of S.deaths){if(d.tick>st.n)break;const L=feed[0],key=d.kind+d.st+'-'+d.tt;if(L&&L.key===key&&d.kind!=='enemy'&&d.tick-L.tick<hz*3){L.n++;L.tick=d.tick}else feed.unshift({key,...d,n:1,t0:d.tick})}
 const X=1872;feed.slice(0,round===3?6:7).forEach((d,i)=>{const age=sec-d.tick/hz,q=i===0?out((sec-d.t0/hz)/.25):1,y=72+i*66;c.globalAlpha=(i>3?.55:1)*(.35+.65*q);const a=d.st!=null?TEAM[d.st]:null,b=TEAM[d.tt];
  txt(c,b[0],X,y+(d.kind==='enemy'?26:0),23,b[1],700,'right');
  if(d.kind==='enemy'){c.font='500 23px '+FF;txt(c,a[0],X,y-2,23,a[1],700,'right');c.font='700 23px '+FF;const w=c.measureText(b[0]).width;txt(c,'击毁',X-w-12,y+26,21,C.dim,500,'right')}
  else txt(c,({friendly:'被队友击毁',self:'被自己的反弹炮击毁',zone:'出圈'})[d.kind]+(d.n>1?'　×'+d.n:''),X,y+27,21,d.kind==='zone'?C.dim:'#ff9f8a',600,'right');c.globalAlpha=1});
 if(round===3){const s=250,k=s/S.m.width,x=W-48-s,y=H-48-s;c.save();c.translate(x,y);c.scale(k,k);poly(c,S.m.polygon);c.fillStyle='#0b0f11e6';c.fill();c.strokeStyle=C.faint;c.lineWidth=2/k;c.stroke();c.clip();const z=zoneR(S,sec);if(z!=null){c.strokeStyle=C.red;c.beginPath();c.arc(S.m.width/2,S.m.height/2,z,0,TAU);c.stroke()}for(const l of st.live){c.fillStyle=TEAM[l.team][1];const q=st.cnt[l.team]>12?1.5:2.8;c.fillRect(l.x-q/k,l.y-q/k,2*q/k,2*q/k)}c.strokeStyle='#ffffffb0';c.lineWidth=1.6/k;c.strokeRect(v.x-W/2/v.k,v.y-H/2/v.k,W/v.k,H/v.k);c.restore()}}

function result(c,S,q){const w=S.winner,col=TEAM[w][1];c.globalAlpha=1;c.save();c.translate(0,336);c.fillStyle=C.void;c.fillRect(0,392,W,352);c.fillStyle=col;c.fillRect(0,392,W,6);
 txt(c,S.round===2?'本局获胜':'第 '+S.r.game+' 局获胜'+(S.round===1?(S.r.outcome?.reason==='kills'?'　60 秒到，存活队中击毁最多':'　缩圈后唯一存活'):''),960,466,34,C.dim,600,'center');txt(c,TEAM[w][0],960,572,104,col,900,'center');
 const ws=S.meta.series;if(ws&&S.round!==2){const n=8,g=56,x=960-(n-1)*g/2;for(let i=0;i<n;i++){const wi=i<S.r.game?ws[i]:null;c.globalAlpha=1;if(wi!=null)tank(c,x+i*g,636,i===S.r.game-1?17:13,-24,-24,TEAM[wi][1],15);else{c.strokeStyle=C.faint;c.lineWidth=2;c.beginPath();c.arc(x+i*g,636,8,0,TAU);c.stroke()}}}c.restore()}
/* time 为比赛秒；tail 为终局后的秒数；showResult 单独由剪辑控制 */
function draw(canvas,S,time,o={}){const c=canvas.getContext('2d',{alpha:false});c.setTransform(canvas.width/W,0,0,canvas.height/H,0,0);c.globalAlpha=1;c.globalCompositeOperation='source-over';c.fillStyle=C.void;c.fillRect(0,0,W,H);
 const v=view(S,time,o.view),st=field(c,S,time,o.tail||0,v,o);if(!o.noHud)hud(c,S,time,st,v,o);if(o.showResult)result(c,S);return st}
root.Show={prep,draw,view,TEAM,SHORT,C,FF,ROUND,logo,tank,txt,zoneR,floor,walls};
})(globalThis);
