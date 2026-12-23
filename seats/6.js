// 八角笼 CUP-08-v8 · 选手 G 终稿
// ---------------- 自定 state.tactic 字段说明（第二轮指挥员用） ----------------
// 非空 params 整体替换；空对象或缺省沿用记忆中的当前参数。
// aggression 0..1  开火积极度：降低命中门槛、放宽可接受弹道      默认 0.7
// risk       0..1  冒险度：弱化撞墙/贴敌/出圈惩罚                默认 0.35
// lead       0..2  敌车速度提前量倍数，0=按静止目标打            默认 1
// bounce     0|1   是否允许反弹弹道参与选瞄与开火                默认 1
// approach   "left"|"right"|"center"|"hold" 走位偏好             默认 "center"
// focus      "nearest"|"leader"|车号(数字) 优先目标               默认 "nearest"
// reset      真值   一次性恢复全部默认值
// ---------------------------------------------------------------------------

function num(v,d){ v=Number(v); return isFinite(v)?v:d; }
function cl(v,lo,hi){ return v<lo?lo:(v>hi?hi:v); }
function clampNum(v,d,lo,hi){ return cl(num(v,d),lo,hi); }
function segDist2(ax,ay,sx,sy,cx,cy){
  const L=sx*sx+sy*sy; let t=0;
  if (L>1e-12) t=((cx-ax)*sx+(cy-ay)*sy)/L;
  t=t<0?0:(t>1?1:t);
  const dx=ax+t*sx-cx, dy=ay+t*sy-cy;
  return dx*dx+dy*dy;
}

function polyEdges(poly,r){
  const edges=[];
  if (!poly || poly.length<3) return edges;
  let cx=0,cy=0;
  for (let i=0;i<poly.length;i++){ cx+=poly[i].x; cy+=poly[i].y; }
  cx/=poly.length; cy/=poly.length;
  for (let i=0;i<poly.length;i++){
    const a=poly[i], b=poly[(i+1)%poly.length];
    const ex=b.x-a.x, ey=b.y-a.y;
    const L=Math.sqrt(ex*ex+ey*ey)||1;
    let nx=-ey/L, ny=ex/L;
    const mx=(a.x+b.x)/2, my=(a.y+b.y)/2;
    if ((cx-mx)*nx+(cy-my)*ny<0){ nx=-nx; ny=-ny; }
    edges.push({x:a.x+r*nx,y:a.y+r*ny,nx:nx,ny:ny});
  }
  return edges;
}

function edgeHit(px,py,vx,vy,edges,dt){
  let best=null;
  for (let i=0;i<edges.length;i++){
    const e=edges[i];
    const d0=(px-e.x)*e.nx+(py-e.y)*e.ny;
    const vn=vx*e.nx+vy*e.ny;
    if (vn < -1e-9){
      const t=-d0/vn;
      if (t>=0 && t<=dt && (best===null || t<best.t)) best={t:t,nx:e.nx,ny:e.ny};
    } else if (d0<0){
      if (best===null || best.t>0) best={t:0,nx:e.nx,ny:e.ny};
    }
  }
  return best;
}

function rectHit(px,py,vx,vy,w,r,dt){
  const a=num(w.angle,0)*Math.PI/180;
  const c=Math.cos(a), s=Math.sin(a);
  const cx=w.x+w.w/2, cy=w.y+w.h/2;
  const dx=px-cx, dy=py-cy;
  const lx=dx*c+dy*s, ly=-dx*s+dy*c;
  const wx=vx*c+vy*s, wy=-vx*s+vy*c;
  const hx=w.w/2+r, hy=w.h/2+r;
  let tEnter=-Infinity, tExit=Infinity, axis=-1, sign=0;
  for (let k=0;k<2;k++){
    const l=(k===0?lx:ly), v=(k===0?wx:wy), hf=(k===0?hx:hy);
    if (Math.abs(v)<1e-9){
      if (Math.abs(l)>hf) return null;
    } else {
      const t1=(-hf-l)/v, t2=(hf-l)/v;
      const tn=Math.min(t1,t2), tf=Math.max(t1,t2);
      if (tn>tEnter){ tEnter=tn; axis=k; sign=(v>0?-1:1); }
      if (tf<tExit) tExit=tf;
    }
  }
  if (tEnter>tExit || tExit<0 || tEnter>dt) return null;
  let nlx=0,nly=0;
  if (tEnter<0){
    const gx=hx-Math.abs(lx), gy=hy-Math.abs(ly);
    if (gx<gy) nlx=(lx>=0?1:-1); else nly=(ly>=0?1:-1);
  } else {
    if (axis===0) nlx=sign; else nly=sign;
  }
  return {t:(tEnter<0?0:tEnter), nx:nlx*c-nly*s, ny:nlx*s+nly*c};
}

function stepBullet(b,dt,r,maxBounces,edges,walls){
  let rem=dt, it=0;
  while (rem>1e-9 && it<6 && !b.dead){
    it++;
    let best=null;
    for (let i=0;i<walls.length;i++){
      const h=rectHit(b.x,b.y,b.vx,b.vy,walls[i],r,rem);
      if (h && (best===null||h.t<best.t)) best=h;
    }
    const eh=edgeHit(b.x,b.y,b.vx,b.vy,edges,rem);
    if (eh && (best===null||eh.t<best.t)) best=eh;
    if (best===null){ b.x+=b.vx*rem; b.y+=b.vy*rem; rem=0; }
    else {
      b.x+=b.vx*best.t; b.y+=b.vy*best.t; rem-=best.t;
      if (b.bounces>=maxBounces){ b.dead=true; break; }
      b.bounces++;
      const dot=b.vx*best.nx+b.vy*best.ny;
      b.vx-=2*dot*best.nx; b.vy-=2*dot*best.ny;
      b.x+=best.nx*0.02; b.y+=best.ny*0.02;
    }
  }
  return b;
}

function carBlocked(x,y,walls,edges,carR){
  for (let i=0;i<walls.length;i++){
    const w=walls[i];
    const a=num(w.angle,0)*Math.PI/180, c=Math.cos(a), s=Math.sin(a);
    const dx=x-(w.x+w.w/2), dy=y-(w.y+w.h/2);
    const lx=dx*c+dy*s, ly=-dx*s+dy*c;
    if (Math.abs(lx)<w.w/2+carR && Math.abs(ly)<w.h/2+carR) return true;
  }
  for (let i=0;i<edges.length;i++){
    const e=edges[i];
    if ((x-e.x)*e.nx+(y-e.y)*e.ny<0) return true;
  }
  return false;
}

function muzzle(me,enemies,walls,edges,aim){
  const ca=Math.cos(aim), sa=Math.sin(aim);
  let best=0;
  for (let d=3; d<=21; d+=3){
    const x=me.x+ca*d, y=me.y+sa*d;
    if (carBlocked(x,y,walls,edges,4)) break;
    let hitCar=false;
    for (let i=0;i<enemies.length;i++){
      const e=enemies[i], dx=e.x-x, dy=e.y-y;
      if (dx*dx+dy*dy<324){ hitCar=true; break; }
    }
    if (hitCar) break;
    best=d;
  }
  return {x:me.x+ca*best, y:me.y+sa*best, d:best};
}

function evalAim(ang,ctx){
  const mz=muzzle(ctx.me,ctx.enemies,ctx.walls,ctx.edgesB,ang);
  const b={x:mz.x,y:mz.y,vx:Math.cos(ang)*ctx.BS,vy:Math.sin(ang)*ctx.BS,bounces:0,dead:false};
  let hit=-1,hitEnemy=-1,selfHit=-1,hitBounces=0;
  for (let k=0;k<ctx.A;k++){
    const px=b.x, py=b.y, pb=b.bounces;
    stepBullet(b,ctx.dt,4,ctx.MB,ctx.edgesB,ctx.walls);
    if (b.dead) break;
    const sx=b.x-px, sy=b.y-py;
    const curved=(b.bounces!==pb);
    if (b.bounces>=1 && k<ctx.myPath.length){
      const p=ctx.myPath[k];
      const d2=curved?(b.x-p[0])*(b.x-p[0])+(b.y-p[1])*(b.y-p[1]):segDist2(px,py,sx,sy,p[0],p[1]);
      if (d2<324){ selfHit=k; break; }
    }
    for (let i=0;i<ctx.enemies.length;i++){
      const e=ctx.enemies[i], v=ctx.vel[e.id]||[0,0], t=(k+1)*ctx.dt, L=ctx.P.lead;
      const ex=e.x+v[0]*L*t, ey=e.y+v[1]*L*t;
      const d2=curved?(b.x-ex)*(b.x-ex)+(b.y-ey)*(b.y-ey):segDist2(px,py,sx,sy,ex,ey);
      if (d2<324){ hit=k; hitEnemy=e.id; hitBounces=b.bounces; break; }
    }
    if (hit>=0) break;
    if (ctx.P.bounce===0 && b.bounces>0) break;
  }
  let score=-20;
  if (hit>=0){
    score=100-hit*0.35;
    if (hitBounces===0) score+=18; else score-=10*hitBounces;
    if (ctx.focusId===hitEnemy) score+=25;
    const e=ctx.enemyById[hitEnemy];
    if (e){ const d=Math.sqrt((e.x-ctx.me.x)*(e.x-ctx.me.x)+(e.y-ctx.me.y)*(e.y-ctx.me.y)); score+=Math.max(0,18-d/45); }
  }
  if (selfHit>=0) score-=600;
  return {score:score,ang:ang,hit:hit,hitBounces:hitBounces};
}

function sanitize(t,D){
  if (!t || typeof t!=="object" || Array.isArray(t)) return D;
  if (t.reset) return D;
  const o={};
  o.aggression=clampNum(t.aggression,D.aggression,0,1);
  o.risk=clampNum(t.risk,D.risk,0,1);
  o.lead=clampNum(t.lead,D.lead,0,2);
  o.bounce=(t.bounce===0||t.bounce===false)?0:1;
  o.approach=(t.approach==="left"||t.approach==="right"||t.approach==="hold")?t.approach:"center";
  o.focus=(typeof t.focus==="number"&&isFinite(t.focus))?t.focus:((t.focus==="leader")?"leader":"nearest");
  return o;
}

function decide(state, memory) {
  const hz=clampNum(state.rules&&state.rules.hz,60,1,240);
  const dt=1/hz;
  const BS=clampNum(state.rules&&state.rules.bulletSpeed,270,1,5000);
  const BL=clampNum(state.rules&&state.rules.bulletLife,5,0.1,60);
  const MB=clampNum(state.rules&&state.rules.maxBounces,6,0,20);
  const MLS=clampNum(state.rules&&state.rules.maxLiveShells,8,1,64);
  const W=num(state.width,1100), H=num(state.height,1100);
  const me=state.me||{id:0,x:W/2,y:H/2,cooldown:0};
  const enemies=state.enemies||[];
  const bullets=state.bullets||[];
  const walls=state.walls||[];
  const poly=state.polygon||[];
  const zone=state.zone||{};
  const tick=num(state.tick,Math.round(num(state.t,0)*hz));
  const D={aggression:0.7,risk:0.35,lead:1,bounce:1,approach:"center",focus:"nearest"};
  const ts=state.tactic;
  let P;
  if (ts&&typeof ts==="object"&&!Array.isArray(ts)&&Object.keys(ts).length>0) P=sanitize(ts,D);
  else P=sanitize(memory.tactic,D);
  memory.tactic=P;

  const prev=memory.prev||{}, vel={}, enemyById={};
  for (let i=0;i<enemies.length;i++){
    const e=enemies[i]; enemyById[e.id]=e;
    const p=prev[String(e.id)];
    let vx=0,vy=0;
    if (p&&Array.isArray(p)&&(tick-p[2])>0&&(tick-p[2])<=4){
      vx=(e.x-p[0])/((tick-p[2])*dt); vy=(e.y-p[1])/((tick-p[2])*dt);
      const m=Math.sqrt(vx*vx+vy*vy);
      if (m>100){ vx*=100/m; vy*=100/m; }
      if (!isFinite(vx)||!isFinite(vy)){ vx=0; vy=0; }
    }
    vel[e.id]=[vx,vy];
  }
  memory.prev={};
  for (let i=0;i<enemies.length;i++){ const e=enemies[i]; memory.prev[String(e.id)]=[e.x,e.y,tick]; }

  const seen=memory.seen||{}, nseen={};
  const lifeSteps=Math.round(BL*hz);
  for (let i=0;i<bullets.length;i++){
    const id=String(bullets[i].id);
    nseen[id]=(seen[id]===undefined)?tick:seen[id];
  }
  memory.seen=nseen;

  const edgesB=polyEdges(poly,4), edgesC=polyEdges(poly,14);
  const Hd=50, tracks=[];
  for (let i=0;i<bullets.length;i++){
    const bl=bullets[i];
    const cap=Math.max(0,lifeSteps-(tick-num(nseen[String(bl.id)],tick)));
    const steps=Math.min(Hd,cap);
    if (steps<=0) continue;
    const own=(bl.owner===me.id)?1:0;
    const b={x:bl.x,y:bl.y,vx:bl.vx,vy:bl.vy,bounces:num(bl.bounces,0),dead:false};
    const arr=[];
    for (let k=0;k<steps;k++){
      stepBullet(b,dt,4,MB,edgesB,walls);
      if (b.dead) break;
      arr.push([b.x,b.y,b.bounces,own]);
    }
    if (arr.length) tracks.push(arr);
  }
  for (let i=0;i<enemies.length;i++){
    const e=enemies[i];
    if (num(e.cooldown,99)>0.25) continue;
    const dx=me.x-e.x, dy=me.y-e.y;
    const L=Math.sqrt(dx*dx+dy*dy)||1;
    let ax=dx/L, ay=dy/L;
    const a0=num(e.aim,0)*Math.PI/180;
    const cx=Math.cos(a0), cy=Math.sin(a0);
    if (cx*ax+cy*ay>0.75){ ax=cx; ay=cy; }
    const b={x:e.x+ax*21,y:e.y+ay*21,vx:ax*BS,vy:ay*BS,bounces:0,dead:false};
    const arr=[];
    for (let k=0;k<Hd;k++){
      stepBullet(b,dt,4,MB,edgesB,walls);
      if (b.dead) break;
      arr.push([b.x,b.y,b.bounces,0]);
    }
    if (arr.length) tracks.push(arr);
  }

  const centerX=zone.active?num(zone.x,W/2):W/2;
  const centerY=zone.active?num(zone.y,H/2):H/2;
  const zEnd=num(zone.endTick,tick+1800);
  const zSpan=Math.max(1,zEnd-num(zone.startTick,tick));
  const zR0=num(zone.radius,Math.sqrt(W*W+H*H)/2);
  const lastAng=memory.lastMove;
  const speeds=[0,0.5,1];
  const ND=24;
  let best=null;
  for (let d=0;d<ND;d++){
    const ang=d*2*Math.PI/ND;
    for (let si=0;si<speeds.length;si++){
      const sp=speeds[si];
      let x=me.x,y=me.y,death=Hd+1,wallPen=0,zonePen=0,enPen=0,blocked=false;
      const path=[];
      const vx=Math.cos(ang)*sp*100, vy=Math.sin(ang)*sp*100;
      for (let k=0;k<Hd;k++){
        if (!blocked){
          const nx=x+vx*dt, ny=y+vy*dt;
          if (carBlocked(nx,ny,walls,edgesC,14)){ blocked=true; wallPen+=(Hd-k); }
          else { x=nx; y=ny; }
        }
        path.push([x,y]);
        if (zone.active){
          const zr=zR0*Math.max(0,(zEnd-(tick+k))/zSpan);
          const dd=Math.sqrt((x-centerX)*(x-centerX)+(y-centerY)*(y-centerY));
          const over=dd-(zr-24);
          if (over>0) zonePen+=12+Math.min(over,60)*0.15;
        }
        for (let j=0;j<enemies.length;j++){
          const e=enemies[j], v=vel[e.id]||[0,0], t=(k+1)*dt;
          const ex=e.x+v[0]*P.lead*t, ey=e.y+v[1]*P.lead*t;
          const dd2=(x-ex)*(x-ex)+(y-ey)*(y-ey);
          if (dd2<784) enPen+=0.6; else if (dd2<4900) enPen+=0.05;
        }
        if (death>Hd){
          for (let q=0;q<tracks.length;q++){
            const arr=tracks[q];
            if (k>=arr.length) continue;
            const p=arr[k];
            if (p[3]&&p[2]===0) continue;
            const dx=x-p[0], dy=y-p[1];
            if (dx*dx+dy*dy<400){ death=k; break; }
          }
        }
      }
      let score=death*200;
      score-=wallPen*(1-0.5*P.risk);
      score-=zonePen*(1-0.3*P.risk)*3;
      score-=enPen*(1-0.7*P.risk);
      const fx=path.length?path[path.length-1][0]:me.x, fy=path.length?path[path.length-1][1]:me.y;
      score-=Math.sqrt((fx-centerX)*(fx-centerX)+(fy-centerY)*(fy-centerY))*0.02;
      if (P.approach==="left") score+=Math.cos(ang-Math.PI)*4;
      else if (P.approach==="right") score+=Math.cos(ang)*4;
      else if (P.approach==="hold") score+=(sp===0?6:0);
      else score+=Math.cos(ang-Math.atan2(centerY-me.y,centerX-me.x))*3;
      if (isFinite(lastAng)) score+=Math.cos(ang-lastAng)*1.5;
      if (best===null||score>best.score) best={ang:ang,sp:sp,score:score,path:path};
    }
  }
  if (best===null) best={ang:0,sp:0,score:0,path:[]};
  memory.lastMove=best.ang;

  const A=160, myFull=[];
  {
    let x=me.x,y=me.y,blocked=false;
    for (let k=0;k<A;k++){
      if (k<best.path.length){ x=best.path[k][0]; y=best.path[k][1]; }
      else if (!blocked){
        const nx=x+Math.cos(best.ang)*best.sp*100*dt, ny=y+Math.sin(best.ang)*best.sp*100*dt;
        if (carBlocked(nx,ny,walls,edgesC,14)) blocked=true; else { x=nx; y=ny; }
      }
      myFull.push([x,y]);
    }
  }

  let focusId=-1;
  if (typeof P.focus==="number") focusId=P.focus;
  else if (P.focus==="leader"){
    const sc=state.scores||[]; let bv=-1;
    for (let i=0;i<enemies.length;i++){ const e=enemies[i], v=num(sc[e.team],0); if (v>bv){ bv=v; focusId=e.id; } }
  } else {
    let bd=Infinity;
    for (let i=0;i<enemies.length;i++){ const e=enemies[i], dd=(e.x-me.x)*(e.x-me.x)+(e.y-me.y)*(e.y-me.y); if (dd<bd){ bd=dd; focusId=e.id; } }
  }

  const aims=[];
  for (let i=0;i<64;i++) aims.push(i*2*Math.PI/64);
  for (let i=0;i<enemies.length;i++){
    const e=enemies[i], v=vel[e.id]||[0,0];
    const ex=e.x-me.x, ey=e.y-me.y, L=P.lead;
    const avx=v[0]*L, avy=v[1]*L;
    const qa=avx*avx+avy*avy-BS*BS, qb=2*(ex*avx+ey*avy), qc=ex*ex+ey*ey;
    let t=-1;
    if (Math.abs(qa)<1e-9){ if (Math.abs(qb)>1e-9) t=-qc/qb; }
    else {
      const disc=qb*qb-4*qa*qc;
      if (disc>=0){ const sq=Math.sqrt(disc), t1=(-qb-sq)/(2*qa), t2=(-qb+sq)/(2*qa);
        const c1=t1>0?t1:Infinity, c2=t2>0?t2:Infinity;
        t=Math.min(c1,c2); if (!isFinite(t)) t=-1; }
    }
    const direct=Math.atan2(ey,ex);
    aims.push(direct,direct-0.015,direct+0.015,direct-0.035,direct+0.035);
    if (t>0&&t<3.5){
      const base=Math.atan2(ey+avy*t,ex+avx*t);
      aims.push(base,base-0.012,base+0.012,base-0.03,base+0.03,base-0.06,base+0.06);
    }
  }

  const ctx={me:me,enemies:enemies,vel:vel,walls:walls,edgesB:edgesB,dt:dt,BS:BS,MB:MB,A:A,myPath:myFull,P:P,focusId:focusId,enemyById:enemyById};
  let bestA={score:-1e9,ang:0,hit:-1,hitBounces:99};
  for (let i=0;i<aims.length;i++){
    const r=evalAim(aims[i],ctx);
    if (r.score>bestA.score) bestA=r;
  }
  const baseA=bestA.ang;
  for (let d=-8;d<=8;d++){
    const r=evalAim(baseA+d*0.01,ctx);
    if (r.score>bestA.score) bestA=r;
  }
  const fineA=bestA.ang;
  for (let d=-6;d<=6;d++){
    const r=evalAim(fineA+d*0.002,ctx);
    if (r.score>bestA.score) bestA=r;
  }

  let mine=0;
  for (let i=0;i<bullets.length;i++) if (bullets[i].owner===me.id) mine++;
  const canFire=num(me.cooldown,0)<=0 && mine<MLS;
  const gate=64-30*P.aggression;
  const maxB=(P.bounce===0)?0:1;
  const fire=canFire && bestA.hit>=0 && bestA.hit<=110 && bestA.hitBounces<=maxB && bestA.score>gate;
  let aimDeg=bestA.ang*180/Math.PI;
  if (!isFinite(aimDeg)) aimDeg=0;
  aimDeg=((aimDeg%360)+360)%360;
  let moveDeg=best.ang*180/Math.PI;
  if (!isFinite(moveDeg)) moveDeg=0;
  let why;
  if (zone.active) why="缩圈守中，直击避弹";
  else if (fire) why="直瞄提前量，稳中求杀";
  else why="预判来弹，避险游走";
  return {move:moveDeg,speed:best.sp,aim:aimDeg,fire:fire,why:why};
}