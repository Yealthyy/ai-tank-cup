
/* —— 以上是参赛原文，一字未改。以下只为提速：够不着的墙不再细算，结果逐步核对与原文相同 —— */
var rectHit=(slow=>function(px,py,vx,vy,w,r,dt){
  const R=(w.w+w.h)/2+2*r+1, dx=px-(w.x+w.w/2), dy=py-(w.y+w.h/2);
  if(Math.abs(dx)>R+Math.abs(vx)*dt||Math.abs(dy)>R+Math.abs(vy)*dt)return null;
  return slow(px,py,vx,vy,w,r,dt);
})(rectHit);
var carBlocked=(slow=>{const near=[];return function(x,y,walls,edges,carR){
  near.length=0;
  for(let i=0;i<walls.length;i++){const w=walls[i],R=(w.w+w.h)/2+2*carR+1;
    if(!(Math.abs(x-(w.x+w.w/2))>R||Math.abs(y-(w.y+w.h/2))>R))near.push(w);}
  return slow(x,y,near,edges,carR);
}})(carBlocked);
var stepBullet=(slow=>{let W=null,Q=0,n=0;const cx=[],cy=[],cr=[];return function(b,dt,r,maxBounces,edges,walls){
  if(walls!==W||r!==Q){W=walls;Q=r;n=walls.length;for(let i=0;i<n;i++){const w=walls[i];cx[i]=w.x+w.w/2;cy[i]=w.y+w.h/2;cr[i]=(w.w+w.h)/2+2*r+1;}}
  if(b.dead||!(dt>1e-9))return b;
  const x=b.x,y=b.y,ax=Math.abs(b.vx)*dt,ay=Math.abs(b.vy)*dt,far=ax+ay+0.001;
  for(let i=0;i<n;i++)if(!(Math.abs(x-cx[i])>cr[i]+ax||Math.abs(y-cy[i])>cr[i]+ay))return slow(b,dt,r,maxBounces,edges,walls);
  for(let i=0;i<edges.length;i++){const e=edges[i];if(!((x-e.x)*e.nx+(y-e.y)*e.ny>far))return slow(b,dt,r,maxBounces,edges,walls);}
  b.x+=b.vx*dt;b.y+=b.vy*dt;return b;
}})(stepBullet);
