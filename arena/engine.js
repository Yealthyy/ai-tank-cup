/**
 * AI 坦克世界杯 · 八角笼
 * Same seeded Mulberry32 stream and degree convention as llm-tank-arena
 * e6d5e25/packages/engine/src/math.ts, 20 Hz (and optional 60 Hz for R1 open mode).
 * MIT, Copyright (c) 2026 LLM Tank Arena Contributors. See ../赛事资料/上游许可证.txt.
 * New map, trajectories, collision resolver, navigation and local drivers.
 * No I/O. decide() is for a trusted host adapter, never untrusted bot source.
 */
(function (root) {
  'use strict';
  const DEG = Math.PI / 180, BASE_HZ = 20, EPS = 1e-8;
  const R = 14, B = 4, SPEED = 100, SHOT = 270, BASE_RELOAD = 20, HP = 1;
  // Per-tick reflection guard when total bounces are unlimited (prevents numerical corner lock).
  const MAX_STEP_BOUNCES = 32;
  // Matches the renderer's 27-unit barrel at scale radius / 18 before recoil.
  const MUZZLE = R * 27 / 18;
  const mod = (n, m) => ((n % m) + m) % m;
  const angle = (x,y) => mod(Math.atan2(y,x) / DEG,360);
  const clamp = (x,a,b) => Math.min(Math.max(x,a),b);
  const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
  const vector = a => ({x:Math.cos(a*DEG), y:Math.sin(a*DEG)});
  const local = (origin,dir,x,y) =>
    ({x:origin.x+x*dir.x-y*dir.y, y:origin.y+x*dir.y+y*dir.x});
  const clone = o => ({...o});
  function random(seed) {
    let s = (seed >>> 0) || 0x1337beef;
    return () => {
      s = (s+0x6d2b79f5) | 0;
      let u = Math.imul(s ^ (s>>>15),s|1);
      u ^= u + Math.imul(u^(u>>>7),u|61);
      return ((u^(u>>>14))>>>0) / 4294967296;
    };
  }

  function scaledGeometry(scale,seed,withBlades=true) {
    const cos=Math.cos(22.5*DEG), sin=Math.sin(22.5*DEG);
    const c=550*scale, center={x:c,y:c}, walls=[], polygon=[], edges=[], rng=random(seed);
    // Leave 100*scale normal clearance between each diagonal divider tip and the outer octagon edges.
    const rOut=((550 - 100 - 7*sin) / cos)*scale;
    const bend=30+rng()*35, blade=(60+14*rng())*scale, orbit=(210+rng()*20)*scale;
    function bar(a,d,w,h,turn=0) {
      const p=local(center,vector(a),d,0);
      walls.push({x:p.x-w/2,y:p.y-h/2,w,h,angle:mod(a+turn,360)});
    }
    for (let i=0;i<8;i++) {
      const a=i*45;
      polygon.push(local(center,vector(a+22.5),c/cos,0));
      edges.push(vector(a));
      bar(a,398*scale,14*scale,112*scale);
      bar(a+22.5,(340*scale+rOut)/2,rOut-340*scale,14*scale);
      if (withBlades) bar(a,orbit,blade,14*scale,bend);
    }
    const rects=walls.map(({x,y,w,h,angle})=>{
      const u=vector(angle);
      return {x:x+w/2,y:y+h/2,u,a:w/2,b:h/2,
        ex:(w*Math.abs(u.x)+h*Math.abs(u.y))/2,
        ey:(w*Math.abs(u.y)+h*Math.abs(u.x))/2};
    });
    return {map:{width:2*c,height:2*c,polygon,walls},rects,edges,center,c};
  }

  function packSlots(scale) {
    const g=scaledGeometry(scale,2026,false), {c}=g;
    const tan225=Math.tan(22.5*DEG), step=56, dx=step*Math.sqrt(3)/2;
    const xStart=405*scale+43, xEnd=550*scale-15;
    const pairs=[];
    for (let row=0; ; row++) {
      const x=xStart+row*dx;
      if (x>xEnd) break;
      const shift=(row%2)?step/2:0;
      const maxY=x*tan225-7*scale-15;
      for (let k=0; ; k++) {
        const y=shift+k*step;
        if (y>maxY) break;
        if (y>0 && 2*y<step-1e-6) continue;
        if (!valid(g,{x:c+x,y:c+y},R+0.5)) continue;
        pairs.push({x,y});
      }
    }
    pairs.sort((a,b)=>(a.x-b.x)||(a.y-b.y));
    const accepted=[];
    for (const p0 of pairs) {
      const checkPts=p0.y===0?[p0]:[p0,{x:p0.x,y:-p0.y}];
      let ok=true;
      for (const pt of checkPts) {
        const pA={x:c+pt.x,y:c+pt.y};
        for (const q0 of checkPts) {
          for (let s=1;s<=4;s++) {
            const ang=s*45*DEG, cs=Math.cos(ang), sn=Math.sin(ang);
            if (clear(g,pA,{x:c+q0.x*cs-q0.y*sn,y:c+q0.x*sn+q0.y*cs},B)) { ok=false; break; }
          }
          if (!ok) break;
        }
        if (!ok) break;
        for (const acc of accepted) {
          for (const q0 of (acc.y===0?[acc]:[acc,{x:acc.x,y:-acc.y}])) {
            for (let s=1;s<=4;s++) {
              const ang=s*45*DEG, cs=Math.cos(ang), sn=Math.sin(ang);
              if (clear(g,pA,{x:c+q0.x*cs-q0.y*sn,y:c+q0.x*sn+q0.y*cs},B)) { ok=false; break; }
            }
            if (!ok) break;
          }
          if (!ok) break;
        }
        if (!ok) break;
      }
      if (ok) accepted.push(p0);
    }
    const slots=[];
    for (const p of accepted) {
      if (p.y===0) slots.push({x:p.x,y:0});
      else slots.push({x:p.x,y:p.y},{x:p.x,y:-p.y});
    }
    return slots;
  }

  const layoutCache=new Map();
  function layoutFor(capacity) {
    if (capacity<=1) return {scale:1,slots:[{x:448,y:0}]};
    let hit=layoutCache.get(capacity);
    if (hit) return hit;
    let lo=1, slots1=packSlots(1);
    if (slots1.length>=capacity) {
      hit={scale:1,slots:slots1.slice(0,capacity)};
      layoutCache.set(capacity,hit);
      return hit;
    }
    let hi=Math.max(1.5,Math.ceil(Math.sqrt(capacity)*0.6*10)/10);
    while (packSlots(hi).length<capacity) { lo=hi; hi*=1.35; }
    while (hi-lo>0.002) {
      const mid=(lo+hi)/2;
      if (packSlots(mid).length>=capacity) hi=mid;
      else lo=mid;
    }
    let c=Math.ceil(550*hi), scale=c/550, slots=packSlots(scale);
    while (slots.length<capacity) { c++; scale=c/550; slots=packSlots(scale); }
    hit={scale,slots:slots.slice(0,capacity)};
    layoutCache.set(capacity,hit);
    return hit;
  }

  // Eight equal sectors. Multi-vehicle arenas scale uniformly from the 1100 base map.
  // Keep the map independent of which team has the largest formation.
  function field(capacity,seed) {
    const {scale,slots}=layoutFor(capacity);
    const {map,rects,edges,center,c}=scaledGeometry(scale,seed,true);
    const step=capacity>1?56:34;
    const columns=capacity>1?Math.min(capacity,capacity>=120?9:capacity>24?7:3):1;
    const x0=slots[0].x;
    return {map,rects,edges,center,c,scale,slots,columns,step,x0};
  }

  // Sweep a disk along p + t * v. The Minkowski sum of a box and a disk
  // has four straight sides and four circular arcs. Check both, in box space.
  function circle(x,y,vx,vy,r,max) {
    const q=x*x+y*y-r*r, d=x*vx+y*vy;
    if(q<=0) return 0;
    if(d>=0) return Infinity;
    const a=vx*vx+vy*vy, disc=d*d-a*q;
    if(disc<0) return Infinity;
    const t=q/(-d+Math.sqrt(disc));
    return t<=max+EPS?t:Infinity;
  }
  function boxHit(rect,p,vx,vy,r,hit) {
    const dx=p.x-rect.x,dy=p.y-rect.y;
    if(Math.abs(dx)>rect.ex+r+Math.abs(vx) || Math.abs(dy)>rect.ey+r+Math.abs(vy)) return;
    const {u,a,b}=rect, x=u.x*dx+u.y*dy, y=u.x*dy-u.y*dx;
    const m=u.x*vx+u.y*vy, n=u.x*vy-u.y*vx;
    let best=hit.t, nx=0,ny=0;
    if(Math.abs(m)>EPS) {
      const s=m<0?1:-1, t=(s*(a+r)-x)/m;
      if(t>=-EPS && t<best && Math.abs(y+t*n)<=b+EPS) {
        best=t; nx=s;
      }
    }
    if(Math.abs(n)>EPS) {
      const s=n<0?1:-1, t=(s*(b+r)-y)/n;
      if(t>=-EPS && t<best && Math.abs(x+t*m)<=a+EPS) {
        best=t; ny=s; nx=0;
      }
    }
    for(let i=-1;i<=1;i+=2) for(let j=-1;j<=1;j+=2) {
      const hx=x-i*a,hy=y-j*b,t=circle(hx,hy,m,n,r,best);
      if(t>=best) continue;
      const cx=hx+t*m,cy=hy+t*n;
      if(i*cx>=-EPS && j*cy>=-EPS && cx*m+cy*n<0) {
        const len=Math.hypot(cx,cy);
        if(len>EPS) {best=t; nx=cx/len; ny=cy/len;}
      }
    }
    if(best<hit.t) {
      hit.t=Math.max(0,best); hit.nx=u.x*nx-u.y*ny; hit.ny=u.y*nx+u.x*ny;
      hit.wall=rect;
    }
  }
  // Short sweeps start in a 96-unit tile. Cache only walls and bounds
  // that can touch that tile expanded by radius + maximum displacement.
  // Long line-of-sight queries keep the full geometry.
  function tileFor(g,p) {
    const cx=Math.floor(p.x/96),cy=Math.floor(p.y/96);
    const key=cy*1024+cx;
    const cache=g.tiles||(g.tiles=Object.create(null));
    if(cache[key])return cache[key];
    const x=cx*96+48,y=cy*96+48,pad=48+32+R+1;
    const edges=g.edges.filter(u=>(x-g.c)*u.x+(y-g.c)*u.y+pad*(Math.abs(u.x)+Math.abs(u.y))>=g.c);
    const rects=g.rects.filter(w=>Math.abs(x-w.x)<=w.ex+pad&&Math.abs(y-w.y)<=w.ey+pad);
    return cache[key]={edges,rects};
  }
  function trace(g,p,vx,vy,r) {
    const hit={t:1+EPS,nx:0,ny:0};
    const tile=r<=R&&Math.abs(vx)<=32&&Math.abs(vy)<=32 ? tileFor(g,p) : g;
    for(const u of tile.edges) {
      const speed=u.x*vx+u.y*vy;
      if(speed<=EPS) continue;
      const t=(g.c-r-(p.x-g.c)*u.x-(p.y-g.c)*u.y)/speed;
      if(t>hit.t+EPS) continue;
      if(Math.abs(hit.t-t)<EPS && hit.t<=1) {
        // A regular octagon vertex has a bisecting normal.
        const x=hit.nx-u.x,y=hit.ny-u.y,k=Math.hypot(x,y);
        hit.nx=x/k; hit.ny=y/k;
      } else {
        hit.t=Math.max(0,t); hit.nx=-u.x; hit.ny=-u.y;
      }
    }
    for(const rect of tile.rects) boxHit(rect,p,vx,vy,r,hit);
    return hit;
  }
  function clear(g,p,q,r) {
    const hit={t:1+EPS};
    for(const rect of g.rects) {
      boxHit(rect,p,q.x-p.x,q.y-p.y,r,hit);
      if(hit.t<=1) return false;
    }
    return true;
  }
  function valid(g,p,r) {
    for(const u of g.edges)
      if((p.x-g.c)*u.x+(p.y-g.c)*u.y>g.c-r+EPS) return false;
    for(const {x,y,a,b,u} of g.rects) {
      const dx=p.x-x,dy=p.y-y;
      const w=Math.max(0,Math.abs(u.x*dx+u.y*dy)-a);
      const h=Math.max(0,Math.abs(u.x*dy-u.y*dx)-b);
      if(w*w+h*h<r*r-EPS) return false;
    }
    return true;
  }
  function slide(g,t,dx,dy) {
    const p={x:t.x,y:t.y};
    for(let i=0;i<3;i++) {
      const h=trace(g,p,dx,dy,R);
      if(h.t>1) {p.x+=dx; p.y+=dy; break;}
      p.x+=dx*h.t+h.nx*1e-6; p.y+=dy*h.t+h.ny*1e-6;
      const dot=dx*h.nx+dy*h.ny;
      dx=(dx-dot*h.nx)*(1-h.t); dy=(dy-dot*h.ny)*(1-h.t);
    }
    return p;
  }

  // Local steering for the shared tactical handset. The tank's swept disk,
  // not a single sample point, determines the tangent. A fixed request never
  // produces a turn back against that request. The outer boundary is solid.
  function steer(g,t,degree,reach) {
    const u=vector(degree);
    const hit=trace(g,t,u.x*reach,u.y*reach,R);
    if(hit.t>1 || !hit.wall) return degree;
    const x=-hit.ny,y=hit.nx;
    const along=x*u.x+y*u.y;
    const off=(t.x-hit.wall.x)*x+(t.y-hit.wall.y)*y;
    // A perpendicular approach takes the nearest exit. Exact ties break in
    // the local wall basis, so rotating the map never changes the choice.
    const side=Math.abs(along)>1e-7?Math.sign(along):off < -1e-7?-1:1;
    return angle(side*x,side*y);
  }

  // Navigation graph is built lazily for the demo only. Vehicle-sized
  // corridors are checked with the same sweep used by the referee.
  function navigation(g) {
    const nodes=[g.center];
    for(const rect of g.rects) for(const a of [-1,1]) for(const b of [-1,1]) {
      const p=local(rect,rect.u,a*(rect.a+R+3),b*(rect.b+R+3));
      if(valid(g,p,R+1)) nodes.push(p);
    }
    const n=nodes.length, cost=Array.from({length:n},()=>new Float64Array(n).fill(Infinity));
    for(let i=0;i<n;i++) {
      cost[i][i]=0;
      for(let j=0;j<i;j++) if(clear(g,nodes[i],nodes[j],R+1))
        cost[i][j]=cost[j][i]=distance(nodes[i],nodes[j]);
    }
    for(let k=0;k<n;k++) for(let i=0;i<n;i++) for(let j=0;j<n;j++) {
      const d=cost[i][k]+cost[k][j];
      if(d<cost[i][j]) cost[i][j]=d;
    }
    return {nodes,cost};
  }
  function route(g,t,goal,tick,hz) {
    if(clear(g,t,goal,R)) return goal;
    if(t.nav && tick<t.navUntil && distance(t,t.nav)>6 && clear(g,t,t.nav,R)) return t.nav;
    const {nodes,cost}=g.graph ||= navigation(g);
    const ends=[];
    if(goal===g.center) ends.push([0,0]);
    else for(let j=0;j<nodes.length;j++) if(clear(g,goal,nodes[j],R))
      ends.push([j,distance(goal,nodes[j])]);
    if(!ends.length) return goal;
    let best=Infinity, point=goal;
    for(let i=0;i<nodes.length;i++) {
      const len=distance(t,nodes[i]);
      if(len<5 || len>=best || !clear(g,t,nodes[i],R)) continue;
      for(const [j,extra] of ends) {
        const d=len+cost[i][j]+extra;
        if(d<best) {best=d; point=nodes[i];}
      }
    }
    t.nav=point; t.navUntil=tick+Math.round(0.8*hz);
    return point;
  }

  // Eight offline sparring profiles. All use ordinary legal commands, without
  // access to other vehicles' pending decisions. No profile in manual games.
  // Columns: stand-off, lateral bias, predictive lead, evade horizon, aim noise
  const profiles=[
    [250,.88,.74,.82,7], [285,.96,.62,.88,8], [210,.76,.56,.76,6], [305,.78,.82,.82,5],
    [235,.98,.52,.86,7], [280,.82,.68,.80,6], [220,.70,.62,.88,8], [265,.92,.80,.82,7]
  ];
  function shotSafe(g,t,dir) {
    const u=vector(dir), h=trace(g,t,u.x*140,u.y*140,B);
    if(h.t>1) return true;
    const dist=h.t*140;
    if(dist<32) return false;
    const dot=2*(u.x*h.nx+u.y*h.ny), rx=u.x-dot*h.nx, ry=u.y-dot*h.ny;
    const bx=-u.x*dist, by=-u.y*dist;
    return !(bx*rx+by*ry>0 && Math.abs(bx*ry-by*rx)<32);
  }
  // The local exhibition bots alone have momentum. A new dodge/target
  // cannot turn a pursuit into an immediate U-turn every 200 ms. Look
  // ahead with the same collision envelope used for real movement.
  function cruise(g,t,wanted,tick,hz) {
    const reach=SPEED*4/BASE_HZ;
    const desired=steer(g,t,wanted,reach*1.3);
    if(!tick) return desired;
    const delta=mod(desired-t.angle+180,360)-180;
    const side=Math.abs(delta)>150 && t.bend ? t.bend : delta<0?-1:1;
    const maxTurn=48*BASE_HZ/hz;
    const halfTurn=24*BASE_HZ/hz;
    const turn=Math.min(maxTurn,Math.abs(delta));
    let best=t.angle, bestScore=-Infinity;
    for(const step of [turn,0,halfTurn,maxTurn,-halfTurn,-maxTurn,-turn]) {
      const a=t.angle+step*side, u=vector(a);
      const h=trace(g,t,u.x*reach*1.5,u.y*reach*1.5,R);
      const plan=1.3*Math.cos((a-wanted)*DEG)+.38*Math.cos(step*DEG);
      const score=plan-3.5*(1-Math.min(1,h.t));
      if(score>bestScore+1e-8){bestScore=score;best=a;}
    }
    if(Math.abs(best-t.angle)>5*BASE_HZ/hz)t.bend=best<t.angle?-1:1;
    return best;
  }
  function drive(g,t,live,bullets,tick,round,hz,maxBounces) {
    const [baseRange,strafe,lead,horizon,noise]=profiles[(t.team+round-1)%8];
    const range=t.hp===1?baseRange+75:baseRange;
    const rand=t.rng, side=t.side*(Math.floor((tick+t.phase)/Math.round(1.9*hz))%2?1:-1);
    let near, close2=Infinity, target, dist2=Infinity, threats=0;
    const crowded=live.length>16;
    for(const e of live) if(e.team!==t.team) {
      const dx=e.x-t.x, dy=e.y-t.y, d2=dx*dx+dy*dy;
      if(d2<close2) {close2=d2; near=e;}
      if(d2<300*300) threats++;
      if(d2<dist2 && (!crowded || d2<520*520) && clear(g,t,e,B)) {dist2=d2; target=e;}
    }
    if(!near) return {};
    const close=Math.sqrt(close2), dist=Math.sqrt(dist2);
    let aim,fire=false,why,move,speed=1;
    if(target) {
      const sec=Math.min(dist/SHOT,.85)*lead;
      aim=angle(target.x-t.x+target.vx*sec,target.y-t.y+target.vy*sec)+(2*rand()-1)*noise;
      fire=t.cooldown<=0 && dist<460 && shotSafe(g,t,aim);
      const toward=angle(target.x-t.x,target.y-t.y);
      const pressure=threats>=2?1.25:1;
      const radial=clamp((dist-range*pressure)/75,-1,1);
      const turn=Math.atan2(strafe*(t.hp===1?1.15:1),radial)/DEG;
      move=toward+side*turn;
      why=t.hp===1?'残血拉扯，伺机反击':dist<range-20?'拉开射距，侧翼拉扯':dist>range+65?'绕切逼近，预判射击':'蛇形走位，交叉压制';
      if(!clear(g,t,local(t,vector(move),42,0),R)) {
        move=toward-side*turn;
        if(!clear(g,t,local(t,vector(move),42,0),R)) {
          const p=route(g,t,target,tick,hz);
          move=angle(p.x-t.x,p.y-t.y);
        }
      }
    } else {
      let goal=near;
      const dCenter=distance(t,g.center);
      if(live.length>4 && tick<17*hz) {
        const orbitA=angle(t.x-g.center.x,t.y-g.center.y)+t.side*34;
        const rRing=t.hp===1?300:255;
        const ringPt=local(g.center,vector(orbitA),rRing,0);
        goal=dCenter>320 && valid(g,ringPt,R+2) ? ringPt : (dCenter>265 ? g.center : near);
      } else if(live.length>3 && dCenter>275) {
        goal=g.center;
      }
      const p=route(g,t,goal,tick,hz);
      move=angle(p.x-t.x,p.y-t.y);
      aim=angle(near.x-t.x,near.y-t.y);
      why=goal===near?'绕墙切角，寻找射界':'沿掩体机动，抢占侧翼';
      // Deliberately bank a few shots off angled cover, never straight
      // into a close wall. Check the reflected path before committing.
      if(t.cooldown<=0 && close<520 && !crowded) {
        for(const offset of [28,-28,48,-48,70,-70]) {
          const u=vector(aim+offset),dx=u.x*560,dy=u.y*560;
          const h=trace(g,t,dx,dy,B);
          if(h.t>=.85 || h.t<.12) continue;
          const p={x:t.x+dx*h.t,y:t.y+dy*h.t};
          const dot=2*(u.x*h.nx+u.y*h.ny),x=u.x-dot*h.nx,y=u.y-dot*h.ny;
          const ex=near.x-p.x,ey=near.y-p.y;
          const sx=t.x-p.x,sy=t.y-p.y;
          if(sx*x+sy*y>0 && Math.abs(sx*y-sy*x)<34) continue;
          if(ex*x+ey*y>0 && Math.abs(ex*y-ey*x)<36 && clear(g,p,near,B)) {
            aim+=offset; fire=true; why='借墙反弹，封锁出口'; break;
          }
        }
      }
    }
    // Anticipate closest approach of incoming shells (including imminent wall bounces);
    // sidestep early enough to clear R+B, checking walls so we don't dodge blocked shells.
    let soon=horizon, dodge, dodgeSide=0;
    const reach=SHOT*horizon+50;
    for(const b of bullets) {
      if(b.owner===t.id && !b.bounces) continue;
      const dx=t.x-b.x,dy=t.y-b.y;
      if(Math.abs(dx)>reach || Math.abs(dy)>reach) continue;
      const dt=(dx*b.vx+dy*b.vy)/(SHOT*SHOT);
      if(dt>0 && dt<soon) {
        const cross=(dy*b.vx-dx*b.vy)/SHOT;
        if(Math.abs(cross)<=32) {
          const hit=trace(g,b,b.vx*dt,b.vy*dt,B);
          if(hit.t>=1) {
            soon=dt;
            dodgeSide=cross===0?side:(cross>0?1:-1);
            dodge=angle(b.vx,b.vy)+dodgeSide*90;
          }
        }
      }
      if(!crowded && (maxBounces===null || b.bounces<maxBounces) && soon>0.25) {
        const h=trace(g,b,b.vx*soon,b.vy*soon,B);
        if(h.t<1 && h.t>0) {
          const rem=soon*(1-h.t), px=b.x+b.vx*soon*h.t, py=b.y+b.vy*soon*h.t;
          const dot=2*(b.vx*h.nx+b.vy*h.ny), rvx=b.vx-dot*h.nx, rvy=b.vy-dot*h.ny;
          const rdx=t.x-px, rdy=t.y-py;
          const rdt=(rdx*rvx+rdy*rvy)/(SHOT*SHOT);
          if(rdt>0 && rdt<rem) {
            const rcross=(rdy*rvx-rdx*rvy)/SHOT;
            if(Math.abs(rcross)<=30) {
              soon=soon*h.t+rdt;
              dodgeSide=rcross===0?side:(rcross>0?1:-1);
              dodge=angle(rvx,rvy)+dodgeSide*90;
            }
          }
        }
      }
    }
    if(dodge!==undefined) {
      const a1=dodge, a2=dodge+180, a3=dodge+dodgeSide*30;
      move=clear(g,t,local(t,vector(a1),34,0),R)?a1
        :clear(g,t,local(t,vector(a2),34,0),R)?a2
        :clear(g,t,local(t,vector(a3),24,0),R)?a3:a2;
      speed=1;
      why=fire?'横移躲弹，同步还击':'提前侧闪，避开来弹';
    } else if(g.columns>1) {
      // Soft formation spacing, without introducing any allied collision.
      let x=0,y=0;
      for(const e of live) if(e.team===t.team && t!==e) {
        const dx=t.x-e.x, dy=t.y-e.y;
        if(Math.abs(dx)>=42 || Math.abs(dy)>=42) continue;
        const d2=dx*dx+dy*dy;
        if(d2<42*42 && d2>0) {const d=Math.sqrt(d2); x+=dx*(42-d)/d; y+=dy*(42-d)/d;}
      }
      if(x || y) {
        const u=vector(move);
        move=angle(u.x+x/30,u.y+y/30);
      }
    }
    move=cruise(g,t,move,tick,hz);
    return {move,speed,aim,fire,why};
  }

  const tankView=({id,team,x,y,angle,aim,hp,cooldown})=>({id,team,x,y,angle,aim,hp,cooldown});
  const bulletView=({id,x,y,owner,team,bounces,vx,vy})=>({id,x,y,owner,team,bounces,vx,vy});
  function command(t,a) {
    if(!a || ![a.move,a.speed,a.aim].every(Number.isFinite) || typeof a.fire!=='boolean'
       || a.speed<0 || a.speed>1) {
      return {move:t.angle,speed:0,aim:t.aim,fire:false,why:''};
    }
    return {move:mod(a.move,360),speed:a.speed,aim:mod(a.aim,360),fire:a.fire,
      why:typeof a.why==='string'?Array.from(a.why).slice(0,24).join(''):''};
  }
  function buildVGrid(g,live) {
    const CELL=56, cols=Math.ceil(g.map.width/CELL);
    let grid=g.vGrid;
    if(!grid || grid.cols!==cols) {
      grid={CELL,cols,cells:Array.from({length:cols*cols},()=>[]),used:[]};
      g.vGrid=grid;
    } else {
      for(const idx of grid.used) grid.cells[idx].length=0;
      grid.used.length=0;
    }
    for(const t of live) {
      const cx=clamp(Math.floor(t.x/CELL),0,cols-1), cy=clamp(Math.floor(t.y/CELL),0,cols-1);
      const idx=cy*cols+cx;
      if(!grid.cells[idx].length) grid.used.push(idx);
      grid.cells[idx].push(t);
      t._cx=cx; t._cy=cy;
    }
    return grid;
  }
  function nearTanks(grid,t,out) {
    out.length=0;
    const {cols,cells}=grid, x0=Math.max(0,t._cx-1), x1=Math.min(cols-1,t._cx+1);
    const y0=Math.max(0,t._cy-1), y1=Math.min(cols-1,t._cy+1);
    for(let cy=y0;cy<=y1;cy++) for(let cx=x0;cx<=x1;cx++) {
      const bucket=cells[cy*cols+cx];
      for(let k=0;k<bucket.length;k++) {
        const o=bucket[k];
        if(o!==t) out.push(o);
      }
    }
    return out;
  }
  function moveVehicles(g,live,hz) {
    const grid=buildVGrid(g,live), lim=2*R, lim2=lim*lim-EPS, near=[];
    const minMove=4/hz, slipTTL=Math.round(0.4*hz), hullStep=320/hz;
    // Only cars within a two-step envelope can meet. Reuse the same
    // potential contacts for steering, projection and the final check.
    const pairs=g.pairs||(g.pairs=[]);pairs.length=0;
    const pairR2=(lim+2*SPEED/hz+.01)**2;
    for(const t of live) {
      nearTanks(grid,t,near);
      for(const other of near)if(other.id<t.id && (t.x-other.x)**2+(t.y-other.y)**2<pairR2)pairs.push(t,other);
      const a=t.lastAction, u=vector(a.move);
      t.angle=a.move; t.aim=a.aim; t.why=a.why;
      const maxStep=a.speed*SPEED/hz;
      t._ux=u.x; t._uy=u.y; t._step=maxStep; t._stat=maxStep<=EPS; t._rev=false;
      if(t._stat) { t.next={x:t.x,y:t.y}; continue; }
      const p0=slide(g,t,u.x*maxStep,u.y*maxStep);
      const look2=(lim+maxStep+18)*(lim+maxStep+18);
      let crowded=false;
      const candNear=[];
      for(const o of near) {
        const dx=o.x-t.x, dy=o.y-t.y, d2=dx*dx+dy*dy;
        if(d2>=look2) continue;
        candNear.push(o);
        if(crowded) continue;
        const ox=o.x+(o.vx/hz)*0.5, oy=o.y+(o.vy/hz)*0.5;
        const fwd=dx*u.x+dy*u.y;
        const d0x=p0.x-o.x, d0y=p0.y-o.y;
        const dEx=p0.x-ox, dEy=p0.y-oy;
        if(d0x*d0x+d0y*d0y<(lim+0.5)*(lim+0.5) ||
           (fwd>-2 && dEx*dEx+dEy*dEy<(lim+2.5)*(lim+2.5))) crowded=true;
      }
      if(!crowded) {
        if(t._slipTTL>0) t._slipTTL--; else t._slipSide=0;
        t.next=p0;
        continue;
      }
      // Crowded or blocked by another vehicle: actively slip around while
      // staying in the forward hemisphere and respecting walls.
      const pref=t._slipSide||1;
      const pvLen=Math.hypot(t.vx,t.vy)/hz;
      const pvx=pvLen>1e-4 ? t.vx/(hz*pvLen) : 0, pvy=pvLen>1e-4 ? t.vy/(hz*pvLen) : 0;
      const offsets=[0, 22*pref, -22*pref, 45*pref, -45*pref, 70*pref, -70*pref, 90*pref, -90*pref];
      let bestPc=p0, bestOff=0, bestScore=-Infinity;
      for(const off of offsets) {
        const uc=off===0?u:vector(a.move+off);
        const pc=off===0?p0:slide(g,t,uc.x*maxStep,uc.y*maxStep);
        const dxm=pc.x-t.x, dym=pc.y-t.y;
        const mLen=Math.hypot(dxm,dym);
        const prog=(dxm*u.x+dym*u.y)/maxStep;
        const moved=mLen/maxStep;
        let minD=Infinity, crowdPen=0;
        for(const o of candNear) {
          const rx=o.x-t.x, ry=o.y-t.y;
          const dCurr=Math.hypot(pc.x-o.x,pc.y-o.y);
          const ox=o.x+(o.vx/hz)*0.5, oy=o.y+(o.vy/hz)*0.5;
          const dEst=Math.hypot(pc.x-ox,pc.y-oy);
          const dSafe=(rx*uc.x+ry*uc.y<-1) ? dCurr : Math.min(dCurr,dEst);
          if(dSafe<minD) minD=dSafe;
          if(dSafe<lim+4) crowdPen+=(lim+4-dSafe)/4;
        }
        let revPen=0, sideBonus=0;
        if(pvLen>minMove && mLen>minMove) {
          const align=(dxm*pvx+dym*pvy)/mLen;
          if(align<-0.3) revPen=8.0*(-align);
          else if(align>0.3) sideBonus+=0.4*align;
        }
        if(off!==0 && t._slipTTL>0 && Math.sign(off)===pref) sideBonus+=0.35;
        if(off>0) sideBonus+=0.01;
        let score;
        if(minD<lim-0.1) {
          score=-100-(lim-minD)*20+0.5*prog-revPen+sideBonus;
        } else {
          score=2.0*prog+1.2*moved-1.5*crowdPen-revPen+sideBonus;
        }
        if(score>bestScore+1e-8) { bestScore=score; bestPc=pc; bestOff=off; }
      }
      // Never execute a 180-degree lateral ping-pong in one tick; pause 1 tick before switching slip side.
      if(pvLen>minMove) {
        const bdx=bestPc.x-t.x, bdy=bestPc.y-t.y, bm=Math.hypot(bdx,bdy);
        if(bm>minMove && (bdx*pvx+bdy*pvy)/bm<-0.5) {
          bestPc={x:t.x,y:t.y};
          bestOff=0;
          t._slipSide=-(t._slipSide||1);
          t._slipTTL=slipTTL;
        }
      }
      if(bestOff!==0) { t._slipSide=Math.sign(bestOff); t._slipTTL=slipTTL; }
      else if(t._slipTTL>0) t._slipTTL--; else t._slipSide=0;
      t.next=bestPc;
    }
    // Hard non-overlapping projection passes across all live vehicles (allies & enemies).
    // Stationary tanks are never pushed; moving tanks keep tangential slip and never teleport.
    const fixes=new Map();
    for(let pass=0;pass<6;pass++) {
      fixes.clear();
      function pushFix(t,fx,fy) {
        let f=fixes.get(t);
        if(!f) {f={x:0,y:0}; fixes.set(t,f);}
        f.x+=fx; f.y+=fy;
      }
      for(let k=0;k<pairs.length;k+=2) {
        const a=pairs[k],b=pairs[k+1], p=a.next;
        {
          if(a._stat && b._stat) continue;
          const q=b.next, dx=q.x-p.x, dy=q.y-p.y, d2=dx*dx+dy*dy;
          if(d2>=lim2) continue;
          let nx,ny,dCurr=Math.sqrt(d2);
          if(dCurr>EPS) { nx=dx/dCurr; ny=dy/dCurr; }
          else {
            const ds=distance(a,b);
            if(ds>EPS) { nx=(b.x-a.x)/ds; ny=(b.y-a.y)/ds; }
            else { nx=1; ny=0; }
          }
          const pen=lim+1e-4-dCurr;
          let wa,wb;
          if(a._stat) { wa=0; wb=1; }
          else if(b._stat) { wa=1; wb=0; }
          else {
            const av=Math.max(0,(p.x-a.x)*nx+(p.y-a.y)*ny);
            const bv=Math.max(0,(b.x-q.x)*nx+(b.y-q.y)*ny);
            if(av+bv>EPS) { wa=av/(av+bv); wb=bv/(av+bv); }
            else { wa=0.5; wb=0.5; }
          }
          const scale=0.85;
          if(wa>0) pushFix(a,-nx*pen*wa*scale,-ny*pen*wa*scale);
          if(wb>0) pushFix(b,nx*pen*wb*scale,ny*pen*wb*scale);
        }
      }
      if(!fixes.size) break;
      for(const [t,f] of fixes) {
        let dx=t.next.x+f.x-t.x, dy=t.next.y+f.y-t.y;
        const len=Math.hypot(dx,dy);
        if(len>t._step) { const s=t._step/len; dx*=s; dy*=s; }
        t.next=slide(g,t,dx,dy);
      }
    }
    // Last-resort guarantee: zero residual overlap between moving pairs, never moving stationary tanks.
    let changed;
    do {
      changed=false;
      for(let k=0;k<pairs.length;k+=2) {
        const a=pairs[k],b=pairs[k+1];
        {
          if((a._stat||a._rev) && (b._stat||b._rev)) continue;
          const dx=a.next.x-b.next.x, dy=a.next.y-b.next.y;
          if(dx>=lim || dx<=-lim || dy>=lim || dy<=-lim) continue;
          if(dx*dx+dy*dy<lim2) {
            if(!a._stat && !a._rev) { a.next={x:a.x,y:a.y}; a._rev=true; }
            if(!b._stat && !b._rev) { b.next={x:b.x,y:b.y}; b._rev=true; }
            changed=true;
          }
        }
      }
    } while(changed);
    for(const t of live) {
      t.vx=(t.next.x-t.x)*hz; t.vy=(t.next.y-t.y)*hz;
      // The renderer follows actual tread motion. A reverse manoeuvre
      // uses reverse gear, without spinning the chassis or changing aim.
      if(t.vx*t.vx+t.vy*t.vy>1e-6) {
        const travel=angle(t.vx,t.vy);
        let diff=mod(travel-t.hull+180,360)-180;
        if(Math.abs(diff)>115) diff-=Math.sign(diff)*180;
        t.hull=mod(t.hull+clamp(diff,-hullStep,hullStep),360);
      }
      t.x=t.next.x; t.y=t.next.y; t.next=null;
    }
  }

  function create(options={}) {
    const {seed=2026,round=1,counts=Array(8).fill(1),rotation=0,seconds=60,
      manual=false,decide,capacity=0,scriptHz}=options;
    if(!Array.isArray(counts) || counts.length<1 || counts.length>8 ||
       ![...counts,capacity].every(n=>Number.isInteger(n)&&n>=0&&n<=512)) throw RangeError('counts / capacity');
    if(!Number.isSafeInteger(seed) || !Number.isSafeInteger(rotation) || ![1,2,3].includes(round)
      || !Number.isFinite(seconds) || seconds<=0 || seconds>3600) throw RangeError('seed / rotation / round / seconds');
    const hz = scriptHz === undefined ? BASE_HZ : scriptHz;
    if(hz !== BASE_HZ && !(round === 1 && hz === 60)) throw RangeError('scriptHz');
    const open60 = round === 1 && hz === 60;
    // Both single-car rounds use this clock, including tactical pauses.
    // v7 is only for reconstructing previously sealed games.
    const legacy = options.weaponSet === 'v7';
    if (options.weaponSet !== undefined && !(legacy && open60)) throw RangeError('weaponSet');
    const bounded = open60 && !legacy;
    const reloadTicks = bounded ? 12 : legacy ? 6 : BASE_RELOAD;
    const bulletLife = legacy ? 10 : 5;
    const maxBounces = bounded ? 6 : legacy ? null : 4;
    const maxTicks=Math.ceil(seconds*hz), size=Math.max(1,capacity,...counts);
    const g=field(size,seed), {map}=g, tanks=[], events=[];
    const rules=Object.freeze({radius:R,bulletRadius:B,speed:SPEED,bulletSpeed:SHOT,reload:reloadTicks/hz,
      hp:HP,hz,decisionTicks:round===1?1:4,maxBounces,bulletLife,...(bounded ? {maxLiveShells:8} : {}),seconds:maxTicks/hz,
      friendlyFire:true,selfHitOnBounce:true,muzzleOffset:MUZZLE,solidVehicles:true});
    const sectors=options.spreadTrial?counts.map((n,i)=>n?i:-1).filter(i=>i>=0):null;
    const phaseSpan = hz === BASE_HZ ? 46 : Math.round(2.3 * hz);
    for(let team=0;team<counts.length;team++) {
      if(!counts[team])continue;
      const sector=mod(Math.floor(sectors?8*sectors.indexOf(team)/sectors.length:8*team/counts.length)+rotation,8);
      const a=45*sector-90, u=vector(a), aim=mod(a+180,360);
      for(let slot=0;slot<counts[team];slot++) {
        const sp=g.slots[slot];
        const p=local(g.center,u,sp.x,sp.y);
        const rng=random(seed ^ Math.imul(team+1,982451653) ^ Math.imul(slot+1,123456789));
        const t={id:tanks.length+1,team,...p,angle:aim,hull:aim,aim,hp:HP,cooldown:0,why:'',
          vx:0,vy:0,ready:0,rng,phase:Math.floor(rng()*phaseSpan),side:rng()<.5?1:-1,memory:{}};
        t.lastAction=command(t,null);
        tanks.push(t);
      }
    }
    let bulletId=0;
    const world={seed,round,rotation,map,tanks,events,rules,tick:0,bullets:[],
      done:counts.filter(n=>n>0).length<2,step,state,frame,
      steer:(t,degree,reach)=>steer(g,t,degree,reach)};
    function state(id) {
      const me=tanks[id-1];
      if(!me || me.id!==id) throw RangeError('vehicle id');
      const enemies=[], allies=[];
      for(const t of tanks) if(t!==me && t.hp>0) (me.team===t.team?allies:enemies).push(tankView(t));
      return {t:world.tick/hz,tick:world.tick,width:map.width,height:map.height,
        me:tankView(me),enemies,allies,bullets:world.bullets.map(bulletView),
        walls:map.walls.map(clone),polygon:map.polygon.map(clone),rules:{...rules}};
    }
    function frame() {
      return {tick:world.tick,tanks:tanks.map(t=>({...tankView(t),hull:t.hull,why:t.why})),
        bullets:world.bullets.map(bulletView)};
    }
    function event(type,b,target=null) {
      events.push({tick:world.tick+1,type,x:b.x,y:b.y,owner:b.owner,target,bullet:b.id,team:b.team});
    }
    function fire(t) {
      // Check the common start-of-step snapshot. A full rack consumes no
      // cooldown or id. A hit/expiry in this step frees a slot next step.
      // Count by shooter, even when more than one vehicle shares a team.
      if (bounded) {
        let count=0;
        for (const b of world.bullets) {
          if (b.owner===t.id && ++count>=rules.maxLiveShells) return;
        }
      }
      const u=vector(t.lastAction.aim);
      // The barrel cannot tunnel through an adjacent car or a thin wall.
      // Only shorten the launch offset, never cancel or retarget the shot.
      const dx = u.x*MUZZLE, dy = u.y*MUZZLE;
      let limit = trace(g,t,dx,dy,B).t;
      for (const other of tanks) {
        if (other === t || other.hp <= 0) continue;
        const x=t.x-other.x, y=t.y-other.y;
        if (x*x+y*y > (MUZZLE+R+B)**2) continue;
        const contact = circle(x,y,dx,dy,R+B,limit);
        if (contact < limit) limit=contact;
      }
      const fraction=limit<=1 ? Math.max(0,limit-1e-8) : 1;
      const b={id:++bulletId,x:t.x+dx*fraction,y:t.y+dy*fraction,owner:t.id,team:t.team,bounces:0,
        vx:u.x*SHOT,vy:u.y*SHOT,born:world.tick};
      t.ready=world.tick+reloadTicks;
      world.bullets.push(b);
      event('shot',b);
    }

    // Spatial index for multi-vehicle bullet sweeps (exact same hit math).
    const CELL=96, cols=Math.ceil(map.width/CELL), cells=Array.from({length:cols*cols},()=>[]);
    const usedCells=[];
    function indexTanks(live) {
      for(const idx of usedCells) cells[idx].length=0;
      usedCells.length=0;
      for(const e of live) {
        const cx=clamp(Math.floor(e.x/CELL),0,cols-1), cy=clamp(Math.floor(e.y/CELL),0,cols-1);
        const idx=cy*cols+cx;
        if(!cells[idx].length) usedCells.push(idx);
        cells[idx].push(e);
      }
    }
    function flight(b,live,hits,useGrid,bounceMap) {
      const sx=b.x, sy=b.y, svx=b.vx, svy=b.vy, sb=b.bounces;
      let left=1/hz, stepBounces=0;
      while(left>EPS) {
        const dx=b.vx*left,dy=b.vy*left,h=trace(g,b,dx,dy,B);
        let best=h.t, victim;
        const pad=R+B+(SPEED+SHOT)*left;
        // Sweep against moving centers over the same fraction of the tick.
        if(useGrid) {
          const minX=clamp(Math.floor((Math.min(b.x,b.x+dx)-pad)/CELL),0,cols-1);
          const maxX=clamp(Math.floor((Math.max(b.x,b.x+dx)+pad)/CELL),0,cols-1);
          const minY=clamp(Math.floor((Math.min(b.y,b.y+dy)-pad)/CELL),0,cols-1);
          const maxY=clamp(Math.floor((Math.max(b.y,b.y+dy)+pad)/CELL),0,cols-1);
          for(let cy=minY;cy<=maxY;cy++) for(let cx=minX;cx<=maxX;cx++) {
            const bucket=cells[cy*cols+cx];
            for(let k=0;k<bucket.length;k++) {
              const e=bucket[k];
              if(e.hp<=0 || (b.owner===e.id && !b.bounces)) continue;
              const x=b.x-e.x+e.vx*left, y=b.y-e.y+e.vy*left;
              if(x>pad || x<-pad || y>pad || y<-pad) continue;
              const t=circle(x,y,dx-e.vx*left,dy-e.vy*left,R+B,best);
              if(t<best || (t===best && victim && e.id<victim.id)) {best=t; victim=e;}
            }
          }
        } else {
          for(const e of live) {
            if(e.hp<=0 || (b.owner===e.id && !b.bounces)) continue;
            const x=b.x-e.x+e.vx*left, y=b.y-e.y+e.vy*left;
            if(x>pad || x<-pad || y>pad || y<-pad) continue;
            const t=circle(x,y,dx-e.vx*left,dy-e.vy*left,R+B,best);
            if(t<best) {best=t; victim=e;}
          }
        }
        b.x+=dx*Math.min(1,best); b.y+=dy*Math.min(1,best);
        if(victim) {
          hits.push({b,victim,time:1/hz-left*(1-best),snap:{x:sx,y:sy,vx:svx,vy:svy,bounces:sb}});
          return false;
        }
        if(best>1) break;
        if(rules.maxBounces!==null && b.bounces>=rules.maxBounces) return false;
        if(++stepBounces>MAX_STEP_BOUNCES) return false;
        const dot=2*(b.vx*h.nx+b.vy*h.ny);
        b.vx-=dot*h.nx; b.vy-=dot*h.ny;
        b.bounces++;
        let bs=bounceMap.get(b);
        if(!bs) {bs=[]; bounceMap.set(b,bs);}
        bs.push({tick:world.tick+1,type:'bounce',x:b.x,y:b.y,owner:b.owner,target:null,bullet:b.id,team:b.team});
        b.x+=h.nx*1e-6; b.y+=h.ny*1e-6;
        left*=1-best;
      }
      return world.tick+1-b.born<rules.bulletLife*hz;
    }
    function step(actions={}) {
      if(world.done) return world;
      const live=tanks.filter(t=>t.hp>0);
      for(const t of live) {
        if(Object.hasOwn(actions,t.id)) t.lastAction=command(t,actions[t.id]);
        else if(world.tick%rules.decisionTicks===0) {
          if(typeof decide==='function') {
            try {t.lastAction=command(t,decide(state(t.id),t.memory));}
            catch {t.lastAction=command(t,null);}
          } else if(!manual) t.lastAction=command(t,drive(g,t,live,world.bullets,world.tick,round,hz,rules.maxBounces));
        }
      }
      for(const t of live) {
        if(t.lastAction.fire && t.ready<=world.tick) fire(t);
        t.cooldown=Math.max(0,t.ready-world.tick-1)/hz;
      }
      moveVehicles(g,live,hz);
      const hits=[], bounceMap=new Map(), hitEvents=[], useGrid=live.length>16 && world.bullets.length>8;
      if(useGrid) indexTanks(live);
      const aliveBullets=new Set();
      for(const b of world.bullets) {
        if(flight(b,live,hits,useGrid,bounceMap)) aliveBullets.add(b);
      }
      while(hits.length) {
        hits.sort((a,b)=>a.time-b.time || a.b.id-b.b.id);
        const h=hits.shift();
        if(h.victim.hp>0) {
          hitEvents.push(['hit',h.b,h.victim.id]);
          if(--h.victim.hp===0) hitEvents.push(['death',h.b,h.victim.id]);
        } else {
          const {b,snap}=h;
          b.x=snap.x; b.y=snap.y; b.vx=snap.vx; b.vy=snap.vy; b.bounces=snap.bounces;
          bounceMap.delete(b);
          if(flight(b,live,hits,useGrid,bounceMap)) aliveBullets.add(b);
        }
      }
      for(const b of world.bullets) {
        const bs=bounceMap.get(b);
        if(bs) for(const rec of bs) events.push(rec);
      }
      for(const [type,b,target] of hitEvents) event(type,b,target);
      world.bullets=world.bullets.filter(b=>aliveBullets.has(b));
      world.tick++;
      world.done=world.tick>=maxTicks || new Set(live.filter(t=>t.hp>0).map(t=>t.team)).size<=1;
      return world;
    }
    return world;
  }
  const api=Object.freeze({create});
  root.Arena=api;
  if(typeof module!=='undefined' && module.exports) module.exports=api;
})(globalThis);
