function decide(state, memory) {
    "use strict";
    /*
      A队指挥参数。所有字段均可省略，非空对象整体替换，{"reset":true}恢复默认。
      mode: "auto"自动，"hunt"追猎，"guard"保分，"center"抢中心。
      range: 交战距离，95至420，默认随局势调整。
      side: 1顺时针绕敌，-1逆时针，0自动选择。
      focus: 优先攻击的敌方team编号，0至7，-1自动。
      risk: 0至1，主动接敌程度，默认0.48。
      bank: 0至1，反射射击偏好，默认0.60。
      reserve: 近战预留弹位，0至3，默认1。
      spread: 0至1，封锁对手变向路线的力度，默认0.76。
      cover: 0至1，规避多敌交叉火力的程度，默认0.60。
      trap: 0至1，利用反射延迟组织交叉射击，默认0.72。
      领先可用guard，落后可用hunt并focus领先队。
      决斗可用range 140、reserve 1、trap 0.95。
    */
    const M=state.me,E=state.enemies,B=state.bullets,R=state.rules||{};
    const hz=R.hz||60,bs=R.bulletSpeed||270,life=R.bulletLife||5;
    const reload=R.reload||0.2,cap=R.maxLiveShells||8;
    const maxB=R.maxBounces==null?6:R.maxBounces;
    const tick=state.tick||0,t=state.t==null?tick/hz:state.t;
    const W=state.width||1100,H=state.height||1100;
    const PI=Math.PI,TAU=2*PI,DEG=180/PI;
    const sin=Math.sin,cos=Math.cos,abs=Math.abs,sqrt=Math.sqrt;
    const min=Math.min,max=Math.max,hypot=Math.hypot,atan2=Math.atan2;
    const clamp=(x,a,b)=>max(a,min(b,x)),sq=x=>x*x;
    const angle=(x,y)=>(atan2(y,x)*DEG+360)%360;
    const T=state.tactic&&!state.tactic.reset?state.tactic:{};
    const param=(k,d,a,b)=>typeof T[k]==="number"&&Number.isFinite(T[k])?clamp(T[k],a,b):d;
    const mode=typeof T.mode==="string"?T.mode:"auto";
    const risk=param("risk",0.48,0,1),bank=param("bank",0.60,0,1);
    const spread=param("spread",0.76,0,1),cover=param("cover",0.60,0,1);
    const trapBias=param("trap",0.72,0,1);
    const reserve=Math.round(param("reserve",1,0,3));
    const focus=Math.round(param("focus",-1,-1,7)),fixedSide=param("side",0,-1,1);
    const zone=state.zone||{},overtime=!!zone.active;
    const cx=Number.isFinite(zone.x)?zone.x:W/2,cy=Number.isFinite(zone.y)?zone.y:H/2;
    const zr=overtime&&Number.isFinite(zone.radius)?zone.radius:1e5;
    const remaining=overtime?max(1/hz,((zone.endTick||tick+1800)-tick)/hz):1e5;
    const shrink=overtime?zr/remaining:0;
    const centerDistance=hypot(M.x-cx,M.y-cy);
    const ringUrgent=overtime&&centerDistance>zr-max(58,shrink*2.65);
    const scores=state.scores||[],myScore=scores[M.team]||0;
    let high=-1,mine=0;
    const counts={};
    for(const e of E) high=max(high,scores[e.team]||0);
    for(const b of B) {
        counts[b.owner]=(counts[b.owner]||0)+1;
        if(b.owner===M.id) mine++;
    }
    const slots=cap-mine,canFire=M.cooldown<=0&&slots>0;
    const lead=myScore>high;
    const protect=!overtime&&(mode==="guard"||(mode==="auto"&&lead&&
        (t>36||E.length<=2||myScore>=high+2)));
    const hunt=mode==="hunt"||(!overtime&&!protect&&myScore<high&&t>43);
    const deadline=!overtime&&!protect&&myScore<high&&t>53;
    const centerMode=mode==="center"||overtime||(!protect&&t>55&&!lead&&!deadline);
    const wantedRange=param("range",clamp(142+E.length*16+(0.5-risk)*82+
        (protect?116:0)-(hunt?32:0)-(deadline?25:0),98,360),95,420);
    if(!E.length) return {move:0,speed:0,aim:0,fire:false,why:"确认战场"};

    if(!memory.init||tick<(memory.tick||0)) {
        memory.init=1;
        memory.history={};
        memory.shells={};
        memory.shots=0;
        memory.side=M.id%2?1:-1;
        memory.vx=0;
        memory.vy=0;
        memory.speed=0;
        memory.lastShot=-999;
        memory.target=-1;
        memory.navTick=-999;
        memory.stuck=0;
        memory.graph=null;
        memory.switchTick=-999;
        memory.wp=null;
        memory.x=null;
        memory.y=null;
        memory.lastAim=null;
        memory.lastVictim=-1;
    }
    const dt=max(1,tick-(memory.tick==null?tick-1:memory.tick))/hz;
    memory.tick=tick;

    // 外框和障碍的法线均指向可通行一侧。
    const faces=[],boxes=[],corners=[],poly=state.polygon||[];
    function face(ax,ay,bx,by,nx,ny,wall) {
        const dx=bx-ax,dy=by-ay,len=hypot(dx,dy);
        if(len<1e-7) return;
        faces.push({ax,ay,bx,by,nx,ny,tx:dx/len,ty:dy/len,len,wall,
            loX:min(ax,bx),hiX:max(ax,bx),loY:min(ay,by),hiY:max(ay,by)});
    }
    if(poly.length>=3) {
        let ar=0;
        for(let i=0;i<poly.length;i++) {
            const a=poly[i],b=poly[(i+1)%poly.length];
            ar+=a.x*b.y-a.y*b.x;
        }
        const sign=ar>=0?1:-1;
        for(let i=0;i<poly.length;i++) {
            const a=poly[i],b=poly[(i+1)%poly.length];
            const dx=b.x-a.x,dy=b.y-a.y,l=hypot(dx,dy)||1;
            face(a.x,a.y,b.x,b.y,-sign*dy/l,sign*dx/l,false);
        }
    } else {
        face(0,0,W,0,0,1,false);
        face(W,0,W,H,-1,0,false);
        face(W,H,0,H,0,-1,false);
        face(0,H,0,0,1,0,false);
    }
    const outer=faces.length;
    for(const w of state.walls||[]) {
        const a=(w.angle||0)/DEG,c=cos(a),s=sin(a);
        const x=w.x+w.w/2,y=w.y+w.h/2,hx=w.w/2,hy=w.h/2;
        const pts=[];
        for(let i=0;i<4;i++) {
            const u=i===0||i===3?-hx:hx,v=i<2?-hy:hy;
            const p={x:x+c*u-s*v,y:y+s*u+c*v};
            pts.push(p);corners.push(p);
        }
        boxes.push({x,y,c,s,hx,hy,r:hypot(hx,hy)});
        for(let i=0;i<4;i++) {
            const p=pts[i],q=pts[(i+1)%4],dx=q.x-p.x,dy=q.y-p.y;
            const l=hypot(dx,dy)||1;
            face(p.x,p.y,q.x,q.y,dy/l,-dx/l,true);
        }
    }
    function clearance(x,y) {
        let d=1e6;
        for(let i=0;i<outer;i++) {
            const f=faces[i];
            d=min(d,(x-f.ax)*f.nx+(y-f.ay)*f.ny);
        }
        for(let i=0;i<boxes.length;i++) {
            const b=boxes[i],dx=x-b.x,dy=y-b.y;
            if(abs(dx)>b.r+d||abs(dy)>b.r+d) continue;
            const u=abs(dx*b.c+dy*b.s)-b.hx,v=abs(dy*b.c-dx*b.s)-b.hy;
            const z=u>0&&v>0?sqrt(u*u+v*v):max(u,v);
            if(z<d) d=z;
        }
        return d;
    }
    function cast(x,y,ux,uy,lim,r) {
        let best=lim,nx=0,ny=0,id=-1;
        const ex=x+ux*lim,ey=y+uy*lim;
        const lx=min(x,ex)-r-0.03,hx=max(x,ex)+r+0.03;
        const ly=min(y,ey)-r-0.03,hy=max(y,ey)+r+0.03;
        for(let i=0;i<faces.length;i++) {
            const f=faces[i];
            if(f.loX>hx||f.hiX<lx||f.loY>hy||f.hiY<ly) continue;
            const vn=ux*f.nx+uy*f.ny;
            if(vn>=-1e-9) continue;
            const dx=x-f.ax,dy=y-f.ay,sd=dx*f.nx+dy*f.ny-r;
            if(sd<-(r>10?0.82:0.18)) continue;
            const q=max(0,-sd/vn);
            if(q>=best) continue;
            const u=(dx+ux*q)*f.tx+(dy+uy*q)*f.ty;
            if(u< -0.0001||u>f.len+0.0001) continue;
            best=q;nx=f.nx;ny=f.ny;id=i;
        }
        if(r>0) for(let i=0;i<corners.length;i++) {
            const p=corners[i];
            if(p.x<lx||p.x>hx||p.y<ly||p.y>hy) continue;
            const dx=x-p.x,dy=y-p.y,h=-(dx*ux+dy*uy);
            if(h<=0||h>best+r) continue;
            const cross=dx*uy-dy*ux,disc=r*r-cross*cross;
            if(disc<0) continue;
            const q=h-sqrt(disc);
            if(q<-(r>10?0.82:0.18)||q>=best) continue;
            best=max(0,q);
            const px=dx+ux*best,py=dy+uy*best,ll=hypot(px,py)||1;
            nx=px/ll;ny=py/ll;id=faces.length+i;
        }
        return {d:best,nx,ny,id};
    }
    function clearLine(x,y,xx,yy,r) {
        const dx=xx-x,dy=yy-y,l=hypot(dx,dy);
        return l<0.001||cast(x,y,dx/l,dy/l,l,r).id<0;
    }
    function roomAlong(x,y,vx,vy,d,r) {
        const l=hypot(vx,vy);
        return l<0.001?d:cast(x,y,vx/l,vy/l,d,r).d;
    }

    // 跟踪对手的瞬时运动、转向和变向频率。
    const opponents=[],hist={};
    let nearest=1e6,visibleCount=0;
    for(const e of E) {
        const old=memory.history[e.id];
        let ix=0,iy=0,vx=0,vy=0,turn=0,steady=0,noise=0,reverse=0;
        if(old) {
            ix=(e.x-old.x)/dt;iy=(e.y-old.y)/dt;
            const l=hypot(ix,iy);
            if(l>102) {ix*=100/l;iy*=100/l;}
            vx=old.vx*0.53+ix*0.47;
            vy=old.vy*0.53+iy*0.47;
            if(hypot(ix,iy)<2) {vx*=0.43;vy*=0.43;}
            const dot=old.ix*ix+old.iy*iy;
            const an=atan2(old.ix*iy-old.iy*ix,dot);
            turn=old.turn*0.8+clamp(an/dt,-5,5)*0.2;
            steady=dot>6500&&abs(an)<0.17?min(120,old.steady+1):0;
            noise=0.87*old.noise+0.13*hypot(ix-old.ix,iy-old.iy);
            reverse=(old.reverse||0)*0.96+(dot< -2500?1:0);
        }
        hist[e.id]={x:e.x,y:e.y,vx,vy,ix,iy,turn,steady,noise,reverse};
        const dx=e.x-M.x,dy=e.y-M.y,d=hypot(dx,dy)||0.01;
        const vis=clearLine(M.x,M.y,e.x,e.y,4.2);
        if(vis&&d<470) visibleCount++;
        const o={e,dx,dy,d,vis,vx,vy,ix,iy,turn,steady,noise,reverse,
            speed:hypot(vx,vy),score:scores[e.team]||0,full:(counts[e.id]||0)>=cap};
        o.priority=d+(vis?0:220)-(memory.target===e.id?33:0)
            -(focus===e.team?310:0)-min(3,o.score)*(hunt?46:15)
            -(vis&&d<165?70:0)+(vis?o.speed*0.19:0)
            -(hunt&&o.score===high&&myScore<high?65:0);
        if(vis&&d<94) o.priority-=450;
        opponents.push(o);
        nearest=min(nearest,d);
    }
    memory.history=hist;
    opponents.sort((a,b)=>a.priority-b.priority);
    const target=opponents[0],enemy=target.e,changed=memory.target!==enemy.id;
    memory.target=enemy.id;
    const ux=target.dx/target.d,uy=target.dy/target.d;
    const ownClear=clearance(M.x,M.y);
    const oldX=memory.x,oldY=memory.y;
    if(oldX!=null&&hypot(M.x-oldX,M.y-oldY)<0.18&&memory.speed>0.6)
        memory.stuck=min(90,memory.stuck+1);
    else memory.stuck=max(0,(memory.stuck||0)-2);
    memory.x=M.x;memory.y=M.y;

    // 每段弹道用全局相对时间表示，反射点处重建速度。
    function trace(x,y,dx,dy,speed,from,to,bounces) {
        const out=[];
        let time=from,ref=0;
        for(let n=0;n<=maxB+2&&time<to-1e-7;n++) {
            const h=cast(x,y,dx,dy,(to-time)*speed,4);
            const end=time+h.d/speed,vx=dx*speed,vy=dy*speed;
            if(end>time+1e-8) out.push({a:time,b:end,x:x-vx*time,y:y-vy*time,
                vx,vy,ref,hit:h.id,px:x,py:y,ex:x+dx*h.d,ey:y+dy*h.d});
            if(h.id<0||bounces+ref>=maxB) break;
            const dot=dx*h.nx+dy*h.ny;
            x+=dx*h.d+h.nx*0.012;
            y+=dy*h.d+h.ny*0.012;
            dx-=2*dot*h.nx;dy-=2*dot*h.ny;
            time=end;ref++;
        }
        return out;
    }
    const dangers=[],shellAge={},livePaths=[],allPaths=[];
    const horizon=1.13;
    function addDanger(s,extra) {
        const a=max(0,s.a),b=min(horizon,s.b);
        if(b<=a) return;
        const dx=s.x-M.x,dy=s.y-M.y;
        const k=clamp(-(dx*s.vx+dy*s.vy)/(sq(s.vx)+sq(s.vy)||1),a,b);
        const d2=sq(dx+s.vx*k)+sq(dy+s.vy*k);
        if(d2>sq(100*b+44)) return;
        const err=min(6,s.ref*1.45+extra);
        dangers.push({a,b,x:s.x,y:s.y,vx:s.vx,vy:s.vy,err,near:sqrt(d2),when:k});
    }
    for(const b of B) {
        const key=String(b.id);
        const first=memory.shells[key]==null?max(0,tick-1):memory.shells[key];
        shellAge[key]=first;
        const sp=hypot(b.vx,b.vy);
        if(sp<1e-5) continue;
        const rem=max(1/hz,life-(tick-first)/hz);
        const own=b.owner===M.id,dist=hypot(b.x-M.x,b.y-M.y);
        if(dist>(sp+100)*horizon+46&&!own&&!canFire) continue;
        const path=trace(b.x,b.y,b.vx/sp,b.vy/sp,sp,0,
            min(rem,own?1.95:canFire?1.35:horizon),b.bounces||0);
        if(own) livePaths.push(path);
        if(canFire) allPaths.push({owner:b.owner,bounces:b.bounces||0,path});
        for(const s of path) {
            if(own&&!b.bounces&&s.ref===0) continue;
            addDanger(s,0);
        }
    }
    memory.shells=shellAge;

    // 静态八邻接导航网，记录节点净空和相邻通道。
    const step=34,cols=max(1,Math.floor(W/step)),rows=max(1,Math.floor(H/step));
    const ox=(W-(cols-1)*step)/2,oy=(H-(rows-1)*step)/2,N=cols*rows;
    const gx=i=>ox+(i%cols)*step,gy=i=>oy+Math.floor(i/cols)*step;
    const dirs=[1,cols+1,cols,cols-1,-1,-cols-1,-cols,1-cols];
    if(!memory.graph||memory.graph.length!==N) {
        const g=new Array(N).fill(0);
        for(let i=0;i<N;i++) {
            const c=clearance(gx(i),gy(i));
            if(c>=15.4) g[i]=min(255,Math.floor(c))*256;
        }
        for(let i=0;i<N;i++) if(g[i]) {
            for(let j=0;j<4;j++) {
                const k=i+dirs[j];
                if(k<0||k>=N||!g[k]||abs(i%cols-k%cols)>1) continue;
                if(min(g[i]>>8,g[k]>>8)<41&&!clearLine(gx(i),gy(i),gx(k),gy(k),14.55)) continue;
                g[i]|=1<<j;g[k]|=1<<(j+4);
            }
        }
        memory.graph=g;
    }
    const graph=memory.graph;
    const needNav=!target.vis||protect||centerMode||target.d>wantedRange+100||
        memory.stuck>8||visibleCount>=3;
    const navKey=mode+"_"+focus+"_"+Math.round(wantedRange)+"_"+(protect?1:0)+"_"+(overtime?1:0);
    if(needNav&&(changed||tick-memory.navTick>=(ringUrgent?6:12)||!memory.wp||
        memory.navKey!==navKey||memory.stuck===9||
        hypot(memory.wp.x-M.x,memory.wp.y-M.y)<12)) {
        memory.navTick=tick;memory.navKey=navKey;
        const dist=new Array(N).fill(1e8),parent=new Array(N).fill(-1);
        const q=[],queued=new Array(N).fill(false);
        let root=-1,bestRoot=1e8;
        for(let i=0;i<N;i++) if(graph[i]) {
            const x=gx(i),y=gy(i),d=sq(x-M.x)+sq(y-M.y);
            if(d<bestRoot&&clearLine(M.x,M.y,x,y,14.02)) {root=i;bestRoot=d;}
        }
        if(root>=0) {
            dist[root]=sqrt(bestRoot);
            q.push(root);queued[root]=true;
            for(let pos=0;pos<q.length&&pos<N*12;pos++) {
                const i=q[pos];queued[i]=false;
                const mask=graph[i]&255;
                for(let j=0;j<8;j++) if(mask&(1<<j)) {
                    const k=i+dirs[j],margin=graph[k]>>8;
                    let val=dist[i]+step*(j%2?1.414214:1)+max(0,27-margin)*0.65;
                    if(overtime) val+=max(0,hypot(gx(k)-cx,gy(k)-cy)-zr+
                        shrink*dist[i]/95+8)*0.85;
                    if(val<dist[k]-0.001) {
                        dist[k]=val;parent[k]=i;
                        if(!queued[k]) {q.push(k);queued[k]=true;}
                    }
                }
            }
        }
        let best=1e10,goal=-1;
        const tx=enemy.x+target.vx*0.33,ty=enemy.y+target.vy*0.33;
        for(let i=0;i<N;i++) if(dist[i]<1e7) {
            const x=gx(i),y=gy(i),cl=graph[i]>>8;
            const ed=hypot(x-tx,y-ty),cd=hypot(x-cx,y-cy);
            let value=dist[i]*(hunt?0.39:0.50)+max(0,33-cl)*1.38;
            if(overtime) {
                const future=max(0,zr-shrink*(dist[i]/93+1.22));
                value+=cd*(ringUrgent?4.1:1.3)+max(0,cd-future)*8;
                if(!ringUrgent) value+=abs(ed-min(wantedRange,max(55,zr*0.58)))*0.28;
            } else if(protect) {
                value+=max(0,365-ed)*1.46+cd*0.08;
                for(const o of opponents) {
                    const d=hypot(x-o.e.x,y-o.e.y);
                    if(d<565) {
                        value+=max(0,240-d)*0.93;
                        if(clearLine(x,y,o.e.x,o.e.y,4.4)) value+=max(24,175-d*0.24);
                    }
                }
            } else {
                const vis=ed<650&&clearLine(x,y,enemy.x,enemy.y,4.35);
                value+=abs(ed-wantedRange)*(vis?1.04:0.69);
                if(ed<wantedRange-48) value+=(wantedRange-48-ed)*0.57;
                if(centerMode) value+=cd*1.38;
                if(vis) value-=hunt?255:192;
                else if(!target.vis) value+=ed*(hunt?0.62:0.37);
                if(E.length>1) {
                    for(let j=1;j<opponents.length;j++) {
                        const o=opponents[j],dd=hypot(x-o.e.x,y-o.e.y);
                        value+=max(0,202-dd)*(0.47+cover*0.68);
                        if(dd<330&&visibleCount>=2&&clearLine(x,y,o.e.x,o.e.y,4.3))
                            value+=(330-dd)*cover*0.24;
                    }
                }
            }
            if(value<best) {best=value;goal=i;}
        }
        let wp=null;
        if(goal>=0) {
            for(let i=goal,n=0;i>=0&&n<N;i=parent[i],n++) {
                if(clearLine(M.x,M.y,gx(i),gy(i),14.45)) {
                    wp={x:gx(i),y:gy(i),goalX:gx(goal),goalY:gy(goal)};
                    break;
                }
            }
        }
        memory.wp=wp;
    }

    function modelMiss(s,e,m,limit) {
        const start=max(0,s.a),end=min(s.b,limit);
        let best=1e10,when=end;
        if(end<start) return [best,when];
        if(start<=m.stop) {
            const dx=s.x-e.x,dy=s.y-e.y,vx=s.vx-m.vx,vy=s.vy-m.vy;
            const k=clamp(-(dx*vx+dy*vy)/(vx*vx+vy*vy||1),start,min(end,m.stop));
            best=sq(dx+vx*k)+sq(dy+vy*k);when=k;
        }
        if(end>m.stop) {
            const dx=s.x-e.x-m.vx*m.stop,dy=s.y-e.y-m.vy*m.stop;
            const k=clamp(-(dx*s.vx+dy*s.vy)/(s.vx*s.vx+s.vy*s.vy||1),max(start,m.stop),end);
            const d=sq(dx+s.vx*k)+sq(dy+s.vy*k);
            if(d<best) {best=d;when=k;}
        }
        return [best,when];
    }
    function intercept(sx,sy,e,m) {
        const dx=e.x-sx,dy=e.y-sy;
        const aa=bs*bs-m.vx*m.vx-m.vy*m.vy;
        const bb=dx*m.vx+dy*m.vy-bs*21,cc=dx*dx+dy*dy-441;
        let time=max(0,(bb+sqrt(max(0,bb*bb+aa*cc)))/max(1,aa));
        if(time>m.stop) time=max(0,(hypot(dx+m.vx*m.stop,dy+m.vy*m.stop)-21)/bs);
        const k=min(time,m.stop);
        return {x:e.x+m.vx*k,y:e.y+m.vy*k,time};
    }
    function models(o) {
        if(o.models) return o.models;
        const a=[],e=o.e,v=o.speed,nx=o.dx/o.d,ny=o.dy/o.d;
        const lateral=-ny*o.vx+nx*o.vy;
        const phase=(memory.shots+e.id*3)%7;
        const pattern=[0,1,-1,0,1,0,-1][phase];
        const direction=abs(lateral)>18?Math.sign(lateral):(memory.side||1);
        const confidence=clamp(o.steady/13,0,1);
        const unstable=clamp(o.noise/48+o.reverse*0.32,0,1);
        function add(vx,vy,w,fan) {
            const l=hypot(vx,vy);
            if(l>100) {vx*=100/l;vy*=100/l;}
            const speed=hypot(vx,vy);
            const stop=speed<0.1?5:roomAlong(e.x,e.y,vx,vy,speed*3.1,14.03)/speed;
            a.push({vx,vy,w,stop,fan:!!fan});
        }
        add(o.vx,o.vy,(0.30+0.19*confidence)*(1-0.39*unstable));
        add(o.ix,o.iy,0.10+0.065*confidence);
        add(o.vx*0.48,o.vy*0.48,0.15);
        add(0,0,v<15?0.37:0.105);
        const turn=clamp(o.turn*min(0.37,o.d/bs*0.54),-0.92,0.92);
        add(o.vx*cos(turn)-o.vy*sin(turn),o.vx*sin(turn)+o.vy*cos(turn),0.112);
        const sv=65+spread*31;
        add(-ny*sv*direction,nx*sv*direction,0.08+(pattern===1?0.27*spread:0));
        add(ny*sv*direction,-nx*sv*direction,0.067+(pattern===-1?0.39*spread:0));
        add(-o.vx*0.75,-o.vy*0.75,0.055+unstable*0.10+(phase===4?0.23*spread:0));
        const base=atan2(ny,nx);
        for(let i=0;i<16;i++) {
            const z=base+i*TAU/16,x=cos(z),y=sin(z);
            const alignment=(o.vx*x+o.vy*y)/100;
            const lat=abs(x*ny-y*nx);
            const w=(0.012+0.024*spread+0.017*unstable)*
                (0.74+0.48*lat+0.45*max(0,alignment));
            add(98*x,98*y,w,true);
        }
        const until=clamp((o.d-18)/bs+0.13,0.26,1.26);
        const threats=[];
        for(const p of allPaths) for(const s of p.path) {
            if(p.owner===e.id&&!p.bounces&&!s.ref) continue;
            if(s.a>until) break;
            const dx=s.x-e.x,dy=s.y-e.y;
            const k=clamp(-(dx*s.vx+dy*s.vy)/(sq(s.vx)+sq(s.vy)||1),s.a,min(s.b,until));
            if(sq(dx+s.vx*k)+sq(dy+s.vy*k)<sq(100*min(s.b,until)+35))
                threats.push(s);
        }
        let sum=0,blocked=0,original=0;
        for(const m of a) {
            original+=m.w;
            let escape=1;
            for(const s of threats) {
                const z=modelMiss(s,e,m,until);
                if(z[0]<sq(18.3)) {
                    escape=min(escape,0.085+0.14*min(1,z[1]));
                    if(z[1]<0.25) break;
                } else if(z[0]<sq(31)) {
                    escape=min(escape,0.38+0.62*(sqrt(z[0])-18.3)/12.7);
                }
            }
            blocked+=m.w*(1-escape);
            if(m.fan&&m.stop<0.27) escape*=0.57;
            if(overtime) {
                const k=min(until,m.stop);
                const dd=hypot(e.x+m.vx*k-cx,e.y+m.vy*k-cy);
                const radius=max(0,zr-shrink*until);
                if(dd>radius+2) escape*=0.10;
                else if(dd>radius-15) escape*=0.62;
            }
            m.w*=escape;
            sum+=m.w;
        }
        for(const m of a) m.w/=sum||1;
        o.pressure=blocked/(original||1);
        o.models=a;
        return a;
    }

    // 近身拦截优先瞄准整个可达区域的中心。
    let shot=null,shotValue=-1e9;
    const defaultModel={vx:target.vx,vy:target.vy,stop:target.speed<0.1?5:
        roomAlong(enemy.x,enemy.y,target.vx,target.vy,target.speed*3,14.03)/target.speed};
    const leadPoint=intercept(M.x,M.y,enemy,defaultModel);
    let aim=angle(leadPoint.x-M.x,leadPoint.y-M.y);
    const realDangerCount=dangers.length;
    if(canFire) {
        let close=null;
        for(const o of opponents) {
            if(o.vis&&o.d<=21+bs*0.165&&(!close||o.d<close.d)) close=o;
        }
        if(close) {
            const a=atan2(close.dy,close.dx),dx=cos(a),dy=sin(a);
            if(cast(M.x,M.y,dx,dy,21.1,4).id<0) {
                const path=trace(M.x+dx*21,M.y+dy*21,dx,dy,bs,0,min(life,1.2),0);
                shot={a,path,first:max(0,(close.d-21)/bs),ref:0,id:close.e.id,
                    coverage:1,d:close.d,certain:true};
                shotValue=100;
                aim=(a*DEG+360)%360;
            }
        }
    }
    if(canFire&&!shot) {
        const recent=t-memory.lastShot;
        const desperation=deadline||hunt&&t>54;
        const maxTime=min(life-0.02,desperation?2.9:
            slots<=reserve?0.66:slots<=reserve+1?1.08:slots<=reserve+2?1.55:2.42);
        const seen=new Set();
        function consider(a,o,kind,expected) {
            const key=o.e.id*10000+Math.round(((a%TAU+TAU)%TAU)*760);
            if(seen.has(key)) return;
            seen.add(key);
            const dx=cos(a),dy=sin(a);
            const head=cast(M.x,M.y,dx,dy,21.85,4);
            if(head.id>=0) return;
            const path=trace(M.x+dx*21,M.y+dy*21,dx,dy,bs,0,
                min(life,max(1.16,maxTime+0.14)),0);
            if(!path.length||(kind===1&&path[0].hit!==expected)) return;
            let selfCost=0;
            for(const s of path) if(s.ref>0&&s.a<1.03) {
                const rx=s.x-M.x,ry=s.y-M.y,vx=s.vx-memory.vx,vy=s.vy-memory.vy;
                const k=clamp(-(rx*vx+ry*vy)/(vx*vx+vy*vy||1),s.a,min(s.b,1.03));
                const d=hypot(rx+vx*k,ry+vy*k);
                if(d<21.5&&k<0.20) return;
                selfCost+=max(0,36-d)*0.024/(0.35+k);
            }
            const mm=models(o);
            let result=0,first=1e8,bestRef=0,hard=0;
            let main=0,mainTime=0,mainSeg=null,coverage=0;
            let fanWeight=0,fanHit=0;
            for(let i=0;i<mm.length;i++) {
                const m=mm[i];
                let best=0,covered=false;
                for(const s of path) {
                    if(s.a>maxTime||s.ref>3) break;
                    const z=modelMiss(s,o.e,m,maxTime),d2=z[0],tm=z[1];
                    if(d2>2304) continue;
                    const hit=d2<sq(17.5)?1-0.16*d2/306.25:
                        0.81*Math.exp(-(sqrt(d2)-17.5)/6.6);
                    const val=hit/(0.51+tm*0.88)*Math.pow(0.76+bank*0.18,s.ref);
                    if(val>best) best=val;
                    if(d2<sq(17.9)&&tm<first) {first=tm;bestRef=s.ref;}
                    if(d2<sq(16.8)) hard=max(hard,m.w);
                    if(d2<sq(18)) covered=true;
                    if(val*m.w>main) {main=val*m.w;mainTime=tm;mainSeg=s;}
                }
                if(covered) coverage+=m.w;
                if(m.fan) {
                    fanWeight+=m.w;
                    if(covered) fanHit+=m.w;
                }
                result+=m.w*best;
            }
            if(first>maxTime||hard===0||!mainSeg) return;
            let value=result*(1+0.062*min(3,o.score)+(o.e.team===focus?0.52:0)
                +(o.e.id===target.e.id?0.075:0)+(hunt&&o.score===high?0.16:0));
            value+=coverage*o.pressure*0.19;
            if(first<0.30) value+=0.29;
            if(o.d<125) value+=0.17;
            if(bestRef>0) value+=bank*0.032;
            if(bestRef===0&&o.vis&&first<0.72) value+=0.04;
            if(o.d<123&&o.vis&&bestRef===0) {
                const sideMiss=abs(o.dx*dy-o.dy*dx);
                const reach=max(0,(o.dx*dx+o.dy*dy-21)/bs)*100;
                const radius=sideMiss+reach;
                value+=max(0,30-radius)*0.017;
                if(fanWeight>0) value+=fanHit/fanWeight*0.21;
                if(radius<17.4) value+=1.8;
            }
            if(recent<reload*2.25&&memory.lastAim!=null&&memory.lastVictim===o.e.id) {
                const diff=abs(atan2(sin(a-memory.lastAim),cos(a-memory.lastAim)));
                if(diff<0.072&&first>0.37&&o.speed>12)
                    value-=spread*0.135*(1-diff/0.072);
            }
            // 计算同步抵达的火线方向、间距和时间差。
            if(mainTime<1.79&&livePaths.length) {
                const tx=mainSeg.x+mainSeg.vx*mainTime,ty=mainSeg.y+mainSeg.vy*mainTime;
                let overlap=0,trap=0;
                for(const p of livePaths) for(const s of p) {
                    if(s.a>mainTime+0.20||s.b<mainTime-0.20) continue;
                    const k=clamp(mainTime,s.a,s.b);
                    const rx=s.x+s.vx*k-tx,ry=s.y+s.vy*k-ty;
                    const d=hypot(rx,ry);
                    if(d>85) continue;
                    const dot=clamp((s.vx*mainSeg.vx+s.vy*mainSeg.vy)/(bs*bs),-1,1);
                    const lateral=abs(rx*mainSeg.vy-ry*mainSeg.vx)/bs;
                    const sameTime=max(0,1-abs(k-mainTime)/0.21);
                    if(d<42) overlap=max(overlap,(1-d/42)*max(0,dot)*sameTime);
                    const spacing=max(0,1-abs(lateral-31)/30);
                    const cross=sqrt(max(0,1-dot*dot));
                    const join=spacing*max(0,1-d/90)+cross*max(0,1-d/64);
                    trap=max(trap,join*sameTime);
                }
                value+=spread*(0.117*trap-0.205*overlap);
                if(E.length<=2&&!protect)
                    value+=trapBias*trap*(0.07+0.12*o.pressure);
            }
            if(bestRef>0&&o.vis&&slots>reserve+2) {
                const delay=mainTime-max(0,(o.d-21)/bs);
                if(delay>0.13&&delay<0.54)
                    value+=0.049*bank*max(0,1-abs(delay-0.30)/0.28);
                if(E.length<=2&&!protect&&o.d>110&&o.d<365&&
                    mainSeg.ref===1&&mainTime>reload&&mainTime<1.65&&
                    coverage>0.10&&recent>0.34) {
                    const ex=mainSeg.x+mainSeg.vx*mainTime;
                    const ey=mainSeg.y+mainSeg.vy*mainTime;
                    const sx=M.x+memory.vx*reload,sy=M.y+memory.vy*reload;
                    const tx=ex-sx,ty=ey-sy,l=hypot(tx,ty)||1;
                    const offset=mainTime-reload-max(0,(l-21)/bs);
                    const cross=abs(tx*mainSeg.vy-ty*mainSeg.vx)/(l*bs);
                    if(abs(offset)<0.17&&cross>0.30&&clearLine(sx,sy,ex,ey,4.2)) {
                        value+=0.18*trapBias*bank*cross*(1-abs(offset)/0.17);
                    }
                }
            }
            if(deadline&&first>60-t+0.02) value*=0.20;
            value-=selfCost;
            if(value>shotValue) {
                shotValue=value;
                shot={a,path,first,ref:bestRef,id:o.e.id,coverage,d:o.d,certain:false};
            }
        }
        let checked=0;
        for(const o of opponents) {
            if(o.d>bs*maxTime+100*maxTime+38) continue;
            if(checked>=4&&o.d>245) continue;
            checked++;
            const mm=models(o);
            for(let i=0;i<mm.length;i++) {
                if(i>=8&&i%2===1&&o.pressure<0.17) continue;
                const p=intercept(M.x,M.y,o.e,mm[i]);
                if(p.time>maxTime+0.12) continue;
                const a=atan2(p.y-M.y,p.x-M.x);
                consider(a,o,0,-1);
                if(i===0&&o.vis) {
                    const gap=clamp(12/max(50,o.d),0.012,0.155);
                    consider(a+gap,o,0,-1);consider(a-gap,o,0,-1);
                    if(recent<0.52&&spread>0.28) {
                        consider(a+gap*2.32,o,0,-1);consider(a-gap*2.32,o,0,-1);
                    }
                }
            }
            if(o.vis&&o.d<145) {
                const a=atan2(o.dy,o.dx);
                for(let i=-3;i<=3;i++) consider(a+i*5.5/o.d,o,0,-1);
            }
            // 利用本车在途炮弹所留下的两侧缺口。
            if(o.vis&&o.d<410&&trapBias>0.10&&livePaths.length&&
                (o.pressure>0.15||E.length<=2)) {
                const est=clamp((o.d-21)/bs,0.06,maxTime);
                for(const p of livePaths) for(const s of p) {
                    if(s.a>est+0.32||s.b<est-0.32) continue;
                    const dx=s.x-M.x,dy=s.y-M.y;
                    const aa=s.vx*s.vx+s.vy*s.vy-bs*bs;
                    const bb=2*(dx*s.vx+dy*s.vy-21*bs);
                    const cc=dx*dx+dy*dy-441;
                    let k=est;
                    if(abs(aa)<0.001) {
                        if(abs(bb)>0.001) k=-cc/bb;
                    } else {
                        const disc=bb*bb-4*aa*cc;
                        if(disc>=0) {
                            const z1=(-bb-sqrt(disc))/(2*aa);
                            const z2=(-bb+sqrt(disc))/(2*aa);
                            k=abs(z1-est)<abs(z2-est)?z1:z2;
                        }
                    }
                    k=clamp(k,s.a,s.b);
                    if(k>maxTime||abs(k-est)>0.37) continue;
                    const x=s.x+s.vx*k,y=s.y+s.vy*k;
                    const l=hypot(x-M.x,y-M.y);
                    if(l<40||abs(l-21-bs*k)>39) continue;
                    if(hypot(x-o.e.x,y-o.e.y)>min(145,100*k+42)) continue;
                    const a=atan2(y-M.y,x-M.x);
                    consider(a+29/l,o,0,-1);
                    consider(a-29/l,o,0,-1);
                    consider(a,o,0,-1);
                }
            }
            if(bank<=0||maxB<1||o.d>bs*maxTime+65) continue;
            for(let fi=0;fi<faces.length;fi++) {
                const f=faces[fi];
                const sd=(M.x-f.ax)*f.nx+(M.y-f.ay)*f.ny-4;
                if(sd<8||sd>bs*maxTime+22) continue;
                const ed=(o.e.x-f.ax)*f.nx+(o.e.y-f.ay)*f.ny-4;
                if(ed< -min(135,100*maxTime)) continue;
                const sx=M.x-2*sd*f.nx,sy=M.y-2*sd*f.ny;
                if(hypot(sx-o.e.x,sy-o.e.y)>bs*maxTime+maxTime*100+32) continue;
                for(const mi of [0,2,3,4,5,6,7]) {
                    const p=intercept(sx,sy,o.e,mm[mi]);
                    if(p.time>maxTime) continue;
                    const dest=(p.x-f.ax)*f.nx+(p.y-f.ay)*f.ny-4;
                    if(dest<=0) continue;
                    const ratio=sd/(sd+dest);
                    const bx=sx+(p.x-sx)*ratio,by=sy+(p.y-sy)*ratio;
                    const u=(bx-f.ax)*f.tx+(by-f.ay)*f.ty;
                    if(u<1.5||u>f.len-1.5) continue;
                    consider(atan2(by-M.y,bx-M.x),o,1,fi);
                }
            }
        }
        if((!shot||shotValue<0.16)&&bank>0.18&&slots>reserve+2&&
            maxB>=2&&!target.vis&&tick%3===0) {
            const offset=((tick*37+M.id*13)%17)/17;
            for(let i=0;i<108;i++) consider(TAU*(i+offset)/108,target,2,-1);
        }
        let threshold=(slots<=reserve?0.275:slots<=reserve+1?0.175:
            slots<=reserve+2?0.126:0.084)+(protect?0.073:0)-(hunt?0.043:0);
        if(shot&&shot.d<141) threshold*=0.54;
        if(shot&&shot.first>1.2&&recent<0.32&&slots<=reserve+3) threshold+=0.055;
        if(shot&&slots===1&&!deadline&&shot.d>155&&nearest<150) threshold+=0.36;
        if(shot&&overtime&&zr<120&&slots===1&&shot.d>120) threshold+=0.18;
        if(shot&&shotValue>=threshold) {
            aim=(shot.a*DEG+360)%360;
            for(const s of shot.path) if(s.ref>0) addDanger(s,0.55);
        } else shot=null;
    }

    // 选择绕行方向，抑制等价方向之间的反复切换。
    let side=fixedSide===0?memory.side:Math.sign(fixedSide);
    if(fixedSide===0&&(tick-memory.switchTick>24||memory.stuck>6)) {
        function sideQuality(s) {
            const dx=-uy*s,dy=ux*s;
            let v=roomAlong(M.x,M.y,dx,dy,125,14.45);
            const x=M.x+dx*min(v,52),y=M.y+dy*min(v,52);
            v+=min(48,clearance(x,y))*0.47;
            for(const d of dangers) {
                const k=clamp(0.44,d.a,d.b);
                v-=max(0,43-hypot(d.x+d.vx*k-x,d.y+d.vy*k-y))*1.9;
            }
            for(const o of opponents) if(o!==target&&o.d<320)
                v-=max(0,220-hypot(o.e.x-x,o.e.y-y))*cover*0.54;
            if(overtime) v-=max(0,hypot(x-cx,y-cy)-zr+65)*2.5;
            return v;
        }
        const now=sideQuality(side),other=sideQuality(-side);
        if(other>now+36||(now<30&&other>now+9)||memory.stuck>9) {
            side=-side;memory.switchTick=tick;
        }
    }
    memory.side=side;
    let radial=clamp((target.d-wantedRange)/88,-1,1);
    if(!target.vis) radial=0.92;
    if(protect&&target.vis) radial=min(radial,-0.55);
    if(hunt&&target.vis&&target.d>155) radial=max(0.36,radial);
    const charge=target.vis&&!protect&&!ringUrgent&&
        (deadline||E.length===1&&target.full&&slots>=2&&risk>=0.45&&target.d<215);
    if(charge&&target.d>92) radial=max(radial,deadline?1:0.62);
    const tangent=(target.vis?(charge?0.59:0.94):0.28)*side;
    let wx=ux*radial-uy*tangent,wy=uy*radial+ux*tangent;
    if(needNav&&memory.wp) {
        const dx=memory.wp.x-M.x,dy=memory.wp.y-M.y,l=hypot(dx,dy);
        if(l>6) {
            const weight=ringUrgent?3.15:!target.vis?2.3:protect?1.95:centerMode?1.7:
                visibleCount>=3?1.42:1.15;
            if(!target.vis||ringUrgent) {wx*=0.23;wy*=0.23;}
            wx+=dx/l*weight;wy+=dy/l*weight;
        }
    }
    const clearCenter=centerMode&&clearLine(M.x,M.y,cx,cy,14.2);
    if(centerMode&&centerDistance>1&&clearCenter) {
        const weight=ringUrgent?5.2:overtime?clamp(centerDistance/max(30,zr)*2.2,0.14,2.6):0.87;
        wx+=(cx-M.x)/centerDistance*weight;wy+=(cy-M.y)/centerDistance*weight;
    }
    for(const o of opponents) if(o.d<190&&o.vis) {
        const radius=o===target?(charge?88:hunt?133:164):190;
        const push=max(0,radius-o.d)/72*(o===target?0.85:1.03+cover*0.5);
        const f=ringUrgent?0.19:1;
        wx-=o.dx/o.d*push*f;wy-=o.dy/o.d*push*f;
    }
    const wl=hypot(wx,wy)||1;
    wx/=wl;wy/=wl;
    if(memory.stuck>10&&!ringUrgent) {
        const old=wx;wx=-wy*side;wy=old*side;
    }

    // 连续碰撞检测，保留反弹误差余量。
    function bulletCost(x,y,vx,vy,a,b,terminal) {
        const x0=x-vx*a,y0=y-vy*a;
        let cost=0;
        for(let i=0;i<dangers.length;i++) {
            const d=dangers[i],lo=max(a,d.a),hi=min(b,d.b);
            if(hi>=lo) {
                const rx=d.x-x0,ry=d.y-y0,dx=d.vx-vx,dy=d.vy-vy;
                const vv=dx*dx+dy*dy||1;
                const k=clamp(-(rx*dx+ry*dy)/vv,lo,hi);
                const px=rx+dx*k,py=ry+dy*k,dd=px*px+py*py;
                if(dd<sq(37+d.err)) {
                    const range=sqrt(dd),r=18.45+d.err*0.74;
                    const away=k<=lo+1e-7&&px*dx+py*dy>0;
                    if(range<r&&!(away&&lo<0.00001&&range>18.04)) {
                        const entry=max(lo,k-sqrt(max(0,r*r-dd)/vv));
                        const severity=range<18.06?1:0.52;
                        cost+=severity*(20500+max(0,r-range)*515)/(0.049+entry);
                    } else {
                        const gap=max(0,range-r),w=away?0.20:1;
                        cost+=w*sq(max(0,14-gap))*0.115/(0.076+k);
                        if(gap<2.7) cost+=w*(2.7-gap)*31/(0.115+k);
                    }
                }
            }
            if(terminal&&d.b>b&&d.a<b+0.34) {
                const xx=x+vx*(b-a),yy=y+vy*(b-a);
                const rx=d.x-xx,ry=d.y-yy;
                const k=clamp(-(rx*d.vx+ry*d.vy)/(sq(d.vx)+sq(d.vy)||1),max(b,d.a),min(d.b,b+0.34));
                const dd=hypot(rx+k*d.vx,ry+k*d.vy);
                const gap=dd+max(0,k-b-0.032)*76;
                if(gap<29+d.err) cost+=sq(29+d.err-gap)*0.47;
            }
        }
        return cost;
    }
    function zoneCost(x,y,time) {
        if(!overtime) return 0;
        const radius=max(0,zr-shrink*min(remaining,time));
        const d=hypot(x-cx,y-cy),gap=radius-d;
        if(gap< -0.00001) return (240000+(-gap)*4800)/(0.075+time);
        const pad=min(50,max(2,radius*0.25));
        return sq(max(0,pad-gap))*0.19+d*(radius<45?0.33:0.036);
    }
    const closeOpp=opponents.filter(o=>o.d<470);
    function tacticalCost(x,y,vx,vy,time,cl) {
        const speed=hypot(vx,vy);
        let c=(100-vx*wx-vy*wy)*0.115+(100-speed)*(target.vis?0.054:0.029);
        c+=sq(max(0,30-cl))*0.046+max(0,47-cl)*0.091;
        if(cl<15.12) c+=23;
        if(centerMode&&centerDistance>32)
            c+=(hypot(x-cx,y-cy)-centerDistance)*(ringUrgent?(clearCenter?0.68:0.21):0.072);
        for(const o of closeOpp) {
            const k=min(time,0.39);
            const dx=o.e.x+o.vx*k-x,dy=o.e.y+o.vy*k-y,d=hypot(dx,dy)||0.01;
            if(d<29.6) c+=14000+(29.6-d)*580;
            const checkCover=(protect||!o.vis||visibleCount>=2)&&d<270;
            const exposed=checkCover?clearLine(x,y,o.e.x,o.e.y,4.18):o.vis;
            if(exposed) {
                const ready=o.e.cooldown<=time+0.045;
                const charging=charge&&o===target;
                const dangerRadius=charging?93:118+(1-risk)*30+(o===target?0:13);
                const weight=ringUrgent?0.22:charging&&o.full?0.34:1;
                if(d<dangerRadius) {
                    c+=sq(dangerRadius-d)*0.014*weight;
                    if(d<86) c+=sq(86-d)*0.155*weight;
                }
                const cross=abs(dx*vy-dy*vx)/d;
                if(ready&&d<310) {
                    const gun=o.full?0.58:1;
                    c+=(100-min(100,cross))*0.042*(310-d)/170*gun*weight;
                    if(d<113&&!o.full) c+=sq(113-d)*0.026*weight;
                    if(!o.full&&d<150&&time<0.4&&o.e.cooldown<=0.05) {
                        const approach=(dx*vx+dy*vy)/d;
                        if(approach>0) c+=approach*(150-d)*0.0011*weight;
                    }
                }
                if(o!==target&&d<310) c+=(310-d)*0.055*cover*weight;
                if(protect) c+=max(0,350-d)*0.076+5.5;
                if(o===target&&!ringUrgent) c+=abs(d-(charging?92:wantedRange))*0.038;
            } else if(d<71) c+=(71-d)*0.41;
        }
        return c+zoneCost(x,y,time);
    }
    function travel(x,y,vx,vy,a,duration,terminal) {
        const speed=hypot(vx,vy);
        let run=duration,wall=false;
        if(speed>0.01) {
            const len=duration*speed;
            const h=cast(x,y,vx/speed,vy/speed,len+0.035,14.08);
            if(h.id>=0&&h.d<len+0.015) {
                run=clamp((h.d-0.13)/speed,0,duration);wall=true;
            }
        }
        const xx=x+vx*run,yy=y+vy*run;
        let c=0;
        if(run>0) c+=bulletCost(x,y,vx,vy,a,a+run,terminal&&!wall);
        if(wall) {
            c+=bulletCost(xx,yy,0,0,a+run,a+duration,terminal);
            c+=6+(duration-run)*81;
        }
        const cl=clearance(xx,yy);
        if(cl<13.93) c+=75000;
        c+=tacticalCost(xx,yy,wall?0:vx,wall?0:vy,a+duration,cl);
        if(overtime&&run>0.01)
            c+=zoneCost(x+vx*run*0.5,y+vy*run*0.5,a+run*0.5)*0.46;
        return {x:xx,y:yy,c,run,wall};
    }

    // 三段运动搜索。密集弹幕下增加候选方向和搜索宽度。
    const candidates=[],used=new Set();
    function velocity(a,speed) {
        const vx=cos(a)*speed,vy=sin(a)*speed;
        const key=Math.round(vx/1.5)*1000+Math.round(vy/1.5);
        if(!used.has(key)) {used.add(key);candidates.push({vx,vy});}
    }
    const wish=atan2(wy,wx);
    velocity(wish,100);
    if(hypot(memory.vx,memory.vy)>1) velocity(atan2(memory.vy,memory.vx),100);
    const crowded=dangers.length>0;
    let urgent=false,pressure=0;
    for(const d of dangers) {
        if(d.when<0.46&&d.near<38) urgent=true;
        if(d.when<0.86&&d.near<72) pressure++;
    }
    const deep=urgent||pressure>=2||ringUrgent;
    const samples=urgent?36:crowded?28:18;
    for(let i=0;i<samples;i++) velocity(wish+i*TAU/samples,100);
    if(crowded||ownClear<30||overtime) {
        const n=urgent?16:10;
        for(let i=0;i<n;i++) velocity(wish+i*TAU/n,54);
        for(const d of dangers) {
            if(d.when>0.62||d.near>68) continue;
            const a=atan2(d.vy,d.vx);
            velocity(a+PI/2,100);velocity(a-PI/2,100);
            if(d.near<30&&d.when<0.38) {
                velocity(a+PI/2,75);velocity(a-PI/2,75);
                velocity(a+PI*0.39,100);velocity(a-PI*0.39,100);
            }
        }
    }
    // 贴墙时补充切向与微向外侧的逃生方向。
    if(ownClear<34) {
        for(const f of faces) {
            const dx=M.x-f.ax,dy=M.y-f.ay;
            const sd=dx*f.nx+dy*f.ny,u=dx*f.tx+dy*f.ty;
            if(sd<12||sd>35||u< -22||u>f.len+22) continue;
            const a=atan2(f.ty,f.tx);
            velocity(a,100);velocity(a+PI,100);
            velocity(atan2(f.ty+0.12*f.ny,f.tx+0.12*f.nx),100);
            velocity(atan2(-f.ty+0.12*f.ny,-f.tx+0.12*f.nx),100);
        }
    }
    if(overtime&&centerDistance>0.01) {
        const a=atan2(cy-M.y,cx-M.x);
        velocity(a,100);
        velocity(a,min(100,centerDistance*hz));
        velocity(a,min(100,centerDistance/0.2));
    }
    velocity(0,0);
    let firstTime=urgent?0.185:crowded?0.235:0.30;
    let secondTime=deep?0.275:crowded?0.385:0.36;
    let thirdTime=deep?0.31:0;
    if(overtime&&zr<42) {
        firstTime=min(firstTime,max(1/hz,remaining*0.22));
        secondTime=min(secondTime,max(1/hz,remaining*0.27));
        thirdTime=min(thirdTime,max(1/hz,remaining*0.30));
        if(centerDistance>0.001)
            velocity(atan2(cy-M.y,cx-M.x),min(100,centerDistance/firstTime));
    }
    function makeStage(duration) {
        const stage=[];
        for(const v of candidates) {
            const p=travel(M.x,M.y,v.vx,v.vy,0,duration,false);
            let c=p.c+hypot(v.vx-memory.vx,v.vy-memory.vy)*0.017;
            if(p.wall&&p.run<0.045) c+=39;
            if(memory.stuck>3&&p.wall) c+=46;
            if(overtime&&(zr<70||ringUrgent))
                c+=zoneCost(M.x+v.vx*min(p.run,1/hz),M.y+v.vy*min(p.run,1/hz),1/hz);
            stage.push({v,p,c});
        }
        stage.sort((a,b)=>a.c-b.c);
        return stage;
    }
    let stage=makeStage(firstTime);
    if(stage[0].c>9000&&firstTime>0.085) {
        firstTime=0.075;
        for(let i=0;i<40;i++) {
            velocity(wish+(i+0.5)*TAU/40,100);
            if(i%2===0) velocity(wish+i*TAU/40,33);
        }
        stage=makeStage(firstTime);
        secondTime=0.205;
    }
    const branches=min(stage.length,urgent?32:crowded?23:9);
    const pool=[];
    let bestPair=1e15;
    for(let i=0;i<branches;i++) {
        const u=stage[i],v=u.v,p=u.p;
        if(u.c>bestPair+58&&bestPair<13000) break;
        let best=null,alt=null;
        const n=urgent?18:crowded?14:8;
        const base=hypot(v.vx,v.vy)>1?atan2(v.vy,v.vx):wish;
        for(let j=-3;j<n;j++) {
            let vx,vy;
            if(j===-3) {
                if(!overtime||zr>95) continue;
                const dx=cx-p.x,dy=cy-p.y,l=hypot(dx,dy)||1;
                const speed=min(100,l/secondTime);
                vx=dx/l*speed;vy=dy/l*speed;
            } else if(j===-2) {vx=0;vy=0;}
            else if(j===-1) {vx=wx*100;vy=wy*100;}
            else {
                const a=base+j*TAU/n;
                vx=cos(a)*100;vy=sin(a)*100;
            }
            const q=travel(p.x,p.y,vx,vy,firstTime,secondTime,!deep);
            const cost=q.c+0.018*hypot(vx-v.vx,vy-v.vy);
            const total=u.c+cost*(deep?0.76:0.79);
            const item={u,q,vx,vy,total};
            if(!best||total<best.total) {
                if(best) alt=best;
                best=item;
            } else if(!alt||total<alt.total) alt=item;
        }
        if(best) {
            pool.push(best);bestPair=min(bestPair,best.total);
            if(deep&&alt&&alt.total<best.total+90) pool.push(alt);
        }
    }
    pool.sort((a,b)=>a.total-b.total);
    let pair=pool[0],finish=null,bestCost=pair?pair.total:1e15;
    if(deep&&thirdTime>0) {
        bestCost=1e15;
        const n=urgent?14:10;
        const keep=min(pool.length,urgent?21:14);
        for(let i=0;i<keep;i++) {
            const z=pool[i],p=z.q;
            if(z.total>bestCost+47&&bestCost<14000) break;
            const base=hypot(z.vx,z.vy)>1?atan2(z.vy,z.vx):wish;
            let least=1e15,last=null;
            for(let j=-3;j<n;j++) {
                let vx,vy;
                if(j===-3) {
                    if(!overtime||zr>110) continue;
                    const dx=cx-p.x,dy=cy-p.y,l=hypot(dx,dy)||1;
                    const speed=min(100,l/thirdTime);
                    vx=dx/l*speed;vy=dy/l*speed;
                } else if(j===-2) {vx=0;vy=0;}
                else if(j===-1) {vx=wx*100;vy=wy*100;}
                else {
                    const a=base+j*TAU/n;
                    vx=cos(a)*100;vy=sin(a)*100;
                }
                const q=travel(p.x,p.y,vx,vy,firstTime+secondTime,thirdTime,true);
                const value=q.c+0.013*hypot(vx-z.vx,vy-z.vy);
                if(value<least) {least=value;last=q;}
            }
            const total=z.total+least*0.49;
            if(total<bestCost) {bestCost=total;pair=z;finish=last;}
        }
    }
    let choice=pair?pair.u:stage[0];
    let fire=!!shot&&canFire;
    let escapePath=null;

    // 常规搜索无安全解时，按短时间片保留空间上不同的逃生路径。
    function emergencySearch() {
        const times=[0,3/hz,7/hz,13/hz,21/hz,31/hz,44/hz];
        const vectors=[];
        for(let i=0;i<32;i++) {
            const a=wish+i*TAU/32;
            vectors.push({vx:cos(a)*100,vy:sin(a)*100});
            if(i%2===0) vectors.push({vx:cos(a)*55,vy:sin(a)*55});
        }
        vectors.push({vx:0,vy:0});
        for(const d of dangers) {
            if(d.when>0.50||d.near>60) continue;
            const a=atan2(d.vy,d.vx);
            for(const sign of [-1,1]) {
                const b=a+sign*PI/2;
                vectors.push({vx:cos(b)*100,vy:sin(b)*100});
            }
        }
        let beam=[{x:M.x,y:M.y,vx:memory.vx,vy:memory.vy,c:0,
            first:null,prev:null,time:0}];
        let lastSafe=null;
        for(let level=1;level<times.length;level++) {
            const start=times[level-1],end=times[level],dur=end-start;
            const list=[];
            for(const node of beam) {
                const n=vectors.length;
                for(let j=-1;j<n;j++) {
                    let vx,vy;
                    if(j===-1) {
                        if(!overtime) continue;
                        const dx=cx-node.x,dy=cy-node.y,l=hypot(dx,dy)||1;
                        const speed=min(100,l/dur);
                        vx=dx/l*speed;vy=dy/l*speed;
                    } else {
                        vx=vectors[j].vx;vy=vectors[j].vy;
                    }
                    const speed=hypot(vx,vy);
                    if(speed>0.1) {
                        const h=cast(node.x,node.y,vx/speed,vy/speed,speed*dur+0.001,14.025);
                        if(h.id>=0&&h.d<speed*dur-0.01) continue;
                    }
                    const x=node.x+vx*dur,y=node.y+vy*dur;
                    if(overtime&&hypot(x-cx,y-cy)>max(0,zr-shrink*end)+0.00001) continue;
                    let penalty=0,hit=false;
                    const x0=node.x-vx*start,y0=node.y-vy*start;
                    for(const d of dangers) {
                        const lo=max(start,d.a),hi=min(end,d.b);
                        if(hi<lo) continue;
                        const rx=d.x-x0,ry=d.y-y0,dx=d.vx-vx,dy=d.vy-vy;
                        const k=clamp(-(rx*dx+ry*dy)/(dx*dx+dy*dy||1),lo,hi);
                        const px=rx+dx*k,py=ry+dy*k;
                        const dd=px*px+py*py;
                        if(dd<sq(18.015)) {hit=true;break;}
                        if(dd<sq(31+d.err)) {
                            const gap=sqrt(dd)-18;
                            const away=k<=lo+1e-7&&px*dx+py*dy>0;
                            penalty+=(away?0.17:1)*sq(max(0,9+d.err-gap))*0.13;
                            if(gap<0.42+d.err*0.5)
                                penalty+=32*(0.42+d.err*0.5-gap);
                        }
                    }
                    if(hit) continue;
                    for(const o of closeOpp) {
                        if(o.d>190) continue;
                        const k=min(end,0.32);
                        const dd=sq(o.e.x+o.vx*k-x)+sq(o.e.y+o.vy*k-y);
                        if(dd<sq(27.95)) {hit=true;break;}
                        if(dd<sq(45)) penalty+=0.035*sq(45-sqrt(dd));
                    }
                    if(hit) continue;
                    const cl=clearance(x,y);
                    if(cl<13.98) continue;
                    penalty+=max(0,26-cl)*0.21;
                    penalty+=(100-vx*wx-vy*wy)*0.016;
                    penalty+=hypot(vx-node.vx,vy-node.vy)*0.005;
                    if(overtime) penalty+=zoneCost(x,y,end)*0.12;
                    const p={x,y,run:dur,wall:false,c:penalty};
                    const first=node.first||{v:{vx,vy},p,c:penalty};
                    const c=node.c+penalty;
                    let future=0;
                    for(const d of dangers) {
                        if(d.b<=end||d.a>end+0.26) continue;
                        const lo=max(end,d.a),hi=min(end+0.26,d.b);
                        const rx=d.x-x,ry=d.y-y;
                        const k=clamp(-(rx*d.vx+ry*d.vy)/(d.vx*d.vx+d.vy*d.vy||1),lo,hi);
                        const l=hypot(rx+d.vx*k,ry+d.vy*k);
                        const gap=l+max(0,k-end)*96;
                        if(gap<25+d.err) future+=sq(25+d.err-gap)*0.48;
                    }
                    list.push({x,y,vx,vy,c,rank:c+future,first,prev:node,time:end});
                }
            }
            if(!list.length) break;
            list.sort((a,b)=>a.rank-b.rank);
            const next=[],cells=new Set();
            const cell=level===1?1.8:level===2?3.0:5.0;
            for(const z of list) {
                const key=Math.round(z.x/cell)*4096+Math.round(z.y/cell);
                if(cells.has(key)) continue;
                cells.add(key);next.push(z);
                if(next.length>=24) break;
            }
            if(!next.length) break;
            beam=next;
            lastSafe=beam[0];
        }
        return lastSafe;
    }
    if(bestCost>6500&&(urgent||pressure>=2||ringUrgent)) {
        if(fire&&!shot.certain&&dangers.length>realDangerCount) {
            dangers.length=realDangerCount;
            fire=false;
        }
        const escape=emergencySearch();
        if(escape&&escape.first&&
            (escape.time>=0.34||choice.c>6500||escape.time>=firstTime+secondTime-0.04)) {
            choice=escape.first;
            pair=null;finish=null;
            firstTime=3/hz;
            escapePath=[];
            for(let p=escape;p;p=p.prev) escapePath.push([p.time,p.x,p.y]);
            escapePath.reverse();
        }
    }

    let v=choice.v;
    // 圈半径极小时优先精确停入中心，保留能够躲开当前实弹的动作。
    if(overtime&&zr<28&&clearCenter) {
        const l=centerDistance;
        const speed=min(100,l*hz);
        const vx=l>0.0001?(cx-M.x)/l*speed:0;
        const vy=l>0.0001?(cy-M.y)/l*speed:0;
        const nextRadius=max(0,zr-shrink/hz);
        const selected=hypot(M.x+v.vx/hz-cx,M.y+v.vy/hz-cy);
        const alternative=hypot(M.x+vx/hz-cx,M.y+vy/hz-cy);
        const cost=bulletCost(M.x,M.y,vx,vy,0,1/hz,false);
        if((selected>nextRadius+0.00001&&alternative<selected-0.00001||
            l<2.1&&remaining<0.11&&alternative<0.01)&&cost<6000) {
            v={vx,vy};
            choice={v,p:{x:M.x+vx/hz,y:M.y+vy/hz,run:1/hz,wall:false},c:cost};
            firstTime=1/hz;pair=null;finish=null;escapePath=null;
        }
    }
    const sp=hypot(v.vx,v.vy);
    memory.vx=v.vx;memory.vy=v.vy;memory.speed=sp/100;
    const move=sp>0.01?angle(v.vx,v.vy):angle(wx,wy);

    // 对最终车令和拟发炮弹做独立的反弹碰撞复核。
    if(fire&&!shot.certain) {
        for(const s of shot.path) {
            if(!s.ref||s.a>0.46) continue;
            function intersects(x,y,vx,vy,a,b,r) {
                const lo=max(a,s.a),hi=min(b,s.b);
                if(hi<lo) return false;
                const rx=s.x-x+vx*a,ry=s.y-y+vy*a,dx=s.vx-vx,dy=s.vy-vy;
                const k=clamp(-(rx*dx+ry*dy)/(dx*dx+dy*dy||1),lo,hi);
                return sq(rx+dx*k)+sq(ry+dy*k)<r*r;
            }
            if(intersects(M.x,M.y,v.vx,v.vy,0,choice.p.run,21.7)||
                (choice.p.wall&&intersects(choice.p.x,choice.p.y,0,0,choice.p.run,firstTime,21.7))||
                (pair&&intersects(choice.p.x,choice.p.y,pair.vx,pair.vy,
                    firstTime,min(0.46,firstTime+pair.q.run),21.1))||
                (pair&&pair.q.wall&&intersects(pair.q.x,pair.q.y,0,0,
                    firstTime+pair.q.run,min(0.46,firstTime+secondTime),21.1))) {
                fire=false;break;
            }
        }
    }
    if(fire) {
        memory.shots++;memory.lastShot=t;memory.lastAim=shot.a;memory.lastVictim=shot.id;
    }
    let why;
    if(fire&&shot.certain) why="贴身直击";
    else if(ringUrgent) why="切入安全圈";
    else if(escapePath) why="穿越弹幕空隙";
    else if(urgent) why="横切弹道，抢占空隙";
    else if(fire&&shot.ref>0) why="借墙反射，封锁退路";
    else if(fire&&shot.d<125) why="近身截击";
    else if(fire) why="预判变向，交叉射击";
    else if(protect) why="依托掩体，守住优势";
    else if(!target.vis) why="绕过掩体寻找射界";
    else if(charge) why="压缩对手机动空间";
    else if(hunt) why="迫近目标，争取击毁";
    else if(target.d<wantedRange-38) why="拉开距离，侧向牵制";
    else if(centerMode) why="抢占中心机动空间";
    else why="侧翼游走，寻找射机";
    const path=escapePath||[[0,M.x,M.y],[firstTime,choice.p.x,choice.p.y]];
    if(pair) path.push([firstTime+secondTime,pair.q.x,pair.q.y]);
    if(finish) path.push([firstTime+secondTime+thirdTime,finish.x,finish.y]);
    const danger=[];
    dangers.sort((a,b)=>(a.when+a.near/165)-(b.when+b.near/165));
    for(const d of dangers) {
        if(danger.length>=14) break;
        if(d.near<100) danger.push([d.x+d.vx*d.when,d.y+d.vy*d.when,18.5+d.err]);
    }
    return {move,speed:clamp(sp/100,0,1),aim,fire,why,forecast:{path,danger}};
}