import {clamp} from './fpv_player.js'

export const BODY_RADIUS=.45
export const CASE_HALF=.675
const models=new WeakMap()
const inside=(x,y,[l,n,r,s])=>x>=l&&x<=r&&y>=n&&y<=s
const gap=(x,y,[l,n,r,s])=>Math.hypot(x-clamp(x,l,r),y-clamp(y,n,s))

export function worldBounds(venue,areas=venue.walkable_corridors){
  const {width,depth}=venue.bounds_m
  return [Math.min(0,...areas.map(a=>a[0])),Math.min(0,...areas.map(a=>a[1])),
    Math.max(width,...areas.map(a=>a[2])),Math.max(depth,...areas.map(a=>a[3]))]
}

// Corridors describe allowed centres. Only solids have thickness at junctions.
export function collision(venue){
  if(models.has(venue))return models.get(venue)
  const {pit_rect,hall_walls=[],partition_walls=[],landmarks=[]}=venue.scene_3d||{}

  const obstacles=pit_rect?[pit_rect,...hall_walls,...(venue.scene_3d.fixtures||[]).map(f=>f.bounds)]:[...partition_walls]
  if(!pit_rect)for(const {x_m:x,y_m:y} of landmarks){
    obstacles.push([x-CASE_HALF,y-CASE_HALF,x+CASE_HALF,y+CASE_HALF])
  }
  let corridors=venue.walkable_corridors
  if(venue.bounds_m){
    const [left,top,right,bottom]=worldBounds(venue)
    corridors=corridors.map(([l,n,r,s])=>{
      // The plaza's long edges are exposed. The join to the lobby is open.
      const exterior=r<=0||l>=venue.bounds_m.width
      return [Math.max(l,left+BODY_RADIUS),Math.max(n,(exterior?n:top)+BODY_RADIUS),
        Math.min(r,right-BODY_RADIUS),Math.min(s,(exterior?s:bottom)-BODY_RADIUS)]
    })
  }
  const model={corridors,obstacles}
  models.set(venue,model)
  return model
}
export function walkable(venue,x,y){
  const {corridors,obstacles}=collision(venue)
  return corridors.some(rect=>inside(x,y,rect))&&obstacles.every(rect=>gap(x,y,rect)>=BODY_RADIUS-1e-9)
}

// Minimum segment-to-box distance occurs at an endpoint, a projected
// corner, or an intersection. Check the entire sweep, including long steps.
function interval(x,y,dx,dy,[l,n,r,s]){
  let start=0,end=1
  for(const [a,d,min,max] of [[x,dx,l,r],[y,dy,n,s]]){
    if(!d){if(a<min||a>max)return null;continue}
    const i=(min-a)/d,j=(max-a)/d
    start=Math.max(start,Math.min(i,j));end=Math.min(end,Math.max(i,j))
  }
  return end>=start?[start,end]:null
}
export function connected(venue,a,b){
  const {corridors,obstacles}=collision(venue)
  const x=a.x_m,y=a.y_m,dx=b.x_m-x,dy=b.y_m-y,len2=dx*dx+dy*dy
  if(!len2)return walkable(venue,x,y)
  const clip=rect=>interval(x,y,dx,dy,rect)
  let covered=0
  for(const [start,end] of corridors.map(clip).filter(Boolean).sort((a,b)=>a[0]-b[0])){
    if(start>covered+1e-8)break
    covered=Math.max(end,covered)
  }
  if(covered<1-1e-8)return false
  const radius=BODY_RADIUS-1e-9
  for(const rect of obstacles){
    if(clip(rect)||gap(x,y,rect)<radius||gap(b.x_m,b.y_m,rect)<radius)return false
    const [l,n,r,s]=rect
    for(const u of [l,r])for(const v of [n,s]){
      const t=clamp(((u-x)*dx+(v-y)*dy)/len2,0,1)
      if(Math.hypot(x+dx*t-u,y+dy*t-v)<radius)return false
    }
  }
  return true
}

// Project onto each corridor, pushing out along the nearest surface normal.
export function project(venue,x,y){
  if(walkable(venue,x,y))return [x,y]
  const {corridors,obstacles}=collision(venue)
  let best,distance=Infinity
  for(const [l,n,r,s] of corridors){
    const u=clamp(x,l,r),v=clamp(y,n,s)
    function consider(a,b){
      const d=Math.hypot(a-x,b-y)
      if(d<distance&&walkable(venue,a,b)){distance=d;best=[a,b]}
    }
    consider(u,v)
    for(const rect of obstacles){
      const d=gap(u,v,rect)
      if(d>=BODY_RADIUS)continue
      const [L,N,R,S]=rect,cx=clamp(u,L,R),cy=clamp(v,N,S)
      if(d){
        // Allow the chord to clear the rounded corner on the next frame.
        // Flat faces stay exactly at the body radius.
        const radius=BODY_RADIUS+(u!==cx&&v!==cy ? .004 : 0)
        const a=cx+(u-cx)*radius/d,b=cy+(v-cy)*radius/d
        if(walkable(venue,a,b)){consider(a,b);continue}
      }
      consider(L-BODY_RADIUS,v);consider(R+BODY_RADIUS,v)
      consider(u,N-BODY_RADIUS);consider(u,S+BODY_RADIUS)
    }
  }
  return best
}

export function slide(venue,p,x,y){
  const ox=p.x_m,oy=p.y_m
  const start={x_m:ox,y_m:oy}
  // Recording joins frame endpoints directly, including on diagonal turns.
  const clear=q=>connected(venue,p,q)&&((p.x_m===ox&&p.y_m===oy)||connected(venue,start,q))
  // A corner normal may already move the other axis. Apply the requested
  // delta from the new contact point instead of steering back into the wall.
  for(const [key,delta] of [['x_m',x-ox],['y_m',y-oy]]){
    if(!delta)continue
    const value=p[key]+delta
    const q={...p,[key]:value}
    if(clear(q))p[key]=value
    else if(Math.abs(delta)<=BODY_RADIUS){
      // A low frame rate can produce a chord longer than the clearance
      // permits. Shorten just this step, never weaken the swept test.
      for(let i=0;i<5;i++){
        const hit=project(venue,q.x_m,q.y_m)
        if(hit&&clear({x_m:hit[0],y_m:hit[1]})){
          ;[p.x_m,p.y_m]=hit
          break
        }
        q[key]=(q[key]+p[key])/2
      }
    }
  }
  return Math.hypot(p.x_m-ox,p.y_m-oy)>1e-8
}
