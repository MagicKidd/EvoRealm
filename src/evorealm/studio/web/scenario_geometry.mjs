import {readFileSync} from 'node:fs'
import {walkable, connected, BODY_RADIUS} from './collision.js'
import {pathFor} from './autopilot.js'
import {pose} from './fpv_player.js'
import {stableAt, visibleAnchors, blocked} from './virtual_camera.js'

const [major,minor]=process.versions.node.split('.').map(Number)
if(major<22||major===22&&minor<12){
  console.log(JSON.stringify({code:'E_RUNTIME',detail:'需要 Node ≥22.12.0'}))
  process.exit(0)
}
const {venue, route, env, targets}=JSON.parse(readFileSync(0,'utf8'))
if(![pathFor,walkable,connected,pose,stableAt,visibleAnchors].every(f=>typeof f==='function')||!(BODY_RADIUS>0))
  throw Error('geometry exports')
function validate(){
  try{pathFor(venue,route,env.approach_from_east)}
  catch(e){if(e.message.startsWith('路线有'))return {code:'E_NO_PATH',detail:'当前图无安全解'}
    throw e}
  const get=t=>pose(route,t), zones=[]
  for(const [i,event] of route.events.entries()){
    if(event.kind!=='photo_capture'||event.when)continue
    const p=get(event.t_s), target=targets.find(m=>m.x_m===p.x_m&&m.y_m===p.y_m)?.target
    const [x_m,y_m]=target||[]
    const zone=venue.zones.find(({bounds:[l,n,r,s]})=>p.x_m>=l&&p.x_m<=r&&p.y_m>=n&&p.y_m<=s)
    const mark=venue.scene_3d.visual_anchors.find(m=>m.x_m===x_m&&m.y_m===y_m)
    const camera=mark?venue:{...venue,scene_3d:{...venue.scene_3d,visual_anchors:[{x_m,y_m}]}}
    if(!zone||!target||!stableAt(get,event.t_s,route.duration_s)||
       blocked(p,{x_m,y_m},venue.scene_3d.hall_walls||[])||
       !visibleAnchors(camera,p,45,env.photo_size==='720×720'?1:480/270).some(m=>m.x_m===x_m&&m.y_m===y_m))
      return {code:'E_CONFLICT',path:'/events/'+i,detail:'照片未停稳或站位目标不可见'}
    zones.push([zone.id,event.photo_tag])
  }
  return {zones}
}
console.log(JSON.stringify(validate()))
