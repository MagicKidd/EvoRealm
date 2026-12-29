import {crowds} from './scene_builder.js'

import {angle,pairedEvents} from './fpv_player.js'

const ANCHOR_RANGE_M=25.0

export function stableAt(getPose,t,duration){
  const p=getPose(t)
  if(p.true_speed_mps>=.1)return false
  for(const s of [Math.max(0,t-1),Math.min(duration,t+1)]){
    if(s===t)continue
    const q=getPose(s)
    const rate=Math.hypot(angle(p.yaw_deg,q.yaw_deg),q.pitch_deg-p.pitch_deg)*Math.PI/180/Math.abs(t-s)
    if(rate>.15)return false
  }
  return true
}

// Clip the sight line to each solid wall rectangle. Door openings have
// no segment, so rays through them still reach adjoining rooms.
export function blocked(p,mark,walls){
  return walls.some(([l,n,r,s])=>{
    let start=0,end=1
    for(const [a,b,lo,hi] of [[p.x_m,mark.x_m,l,r],[p.y_m,mark.y_m,n,s]]){
      if(a===b){if(a<lo||a>hi)return false;continue}
      const u=(lo-a)/(b-a),v=(hi-a)/(b-a)
      start=Math.max(start,Math.min(u,v))
      end=Math.min(end,Math.max(u,v))
    }
    return start<=end&&end>0&&start<1
  })
}

export function maskRatio(img){
  let masked=0
  for(let i=3;i<img.data.length;i+=4){
    if(img.data[i]<200)masked++
    img.data[i]=255
  }
  return masked*4/img.data.length
}

export function visibleAnchors(venue,p,fov=45,aspect=480/270){
  const anchors=[]
  const yaw=p.yaw_deg*Math.PI/180, pitch=p.pitch_deg*Math.PI/180, focal=135/Math.tan(fov*Math.PI/360)
  for(const mark of venue.scene_3d.visual_anchors){
    if(venue.scene_3d.archetype==='gallery_rooms'&&blocked(p,mark,venue.scene_3d.partition_walls||[]))continue
    const x=mark.x_m-p.x_m,y=mark.y_m-p.y_m,z=(mark.z_m??1)-(p.z_m??1.65)
    const edge=venue.scene_3d.pit_rect?.[2]
    if(p.x_m>edge&&mark.x_m<edge&&(p.z_m??1.65)+z*(edge-p.x_m)/x<=0)continue
    if(Math.hypot(x,y)>ANCHOR_RANGE_M)continue
    const forward=x*Math.cos(yaw)+y*Math.sin(yaw)
    const depth=forward*Math.cos(pitch)+z*Math.sin(pitch)
    if(depth<=0) continue
    const u=(y*Math.cos(yaw)-x*Math.sin(yaw))*focal/depth
    const v=(z*Math.cos(pitch)-forward*Math.sin(pitch))*focal/depth
    if(Math.abs(u)<135*aspect&&Math.abs(v)<135) anchors.push(mark)
  }
  return anchors
}

export function capture(engine,venue,route,p,t,stable,near,size,crowdOpts=undefined) {
  const fov=45
  const square=size==='720×720'
  const img=engine.render(p,crowds(venue,crowdOpts?.origin??p,crowdOpts?.time??t,route.crowd_agents,near,crowdOpts).out,fov,square?size:true)
  const exposedAt=performance.now()
  const occlusion=maskRatio(img)
  const marks=visibleAnchors(venue,p,fov,square?1:480/270)
  const anchors=[...new Set(marks.map(mark=>mark.node_id))]
  const anchor_labels=[...new Set(marks.map(mark=>mark.label).filter(Boolean))]
  const canvas=document.createElement('canvas')
  canvas.width=square?720:480; canvas.height=square?720:270
  const ctx=canvas.getContext('2d')
  ctx.putImageData(img,0,0)
  if(!stable){
    const src=document.createElement('canvas')
    src.width=canvas.width; src.height=canvas.height
    src.getContext('2d').putImageData(img,0,0)
    for(let i=1;i<=12;i++){
      ctx.globalAlpha=1/(i+1)
      const shift=i*canvas.height/270
      ctx.drawImage(src,shift,shift*.18)
    }
  }
  const encodeAt=performance.now()
  const shot={t_s:Math.floor(t),jpeg_base64:cameraJPEG(canvas,size),anchors,anchor_labels,
    occlusion,blur:stable?0:.8,capture_stable:stable}
  // Page-local clock only. Never persist a browser timestamp as the device clock.
  Object.defineProperty(shot,'encodeMs',{value:Math.round(performance.now()-encodeAt)})
  return Object.defineProperty(shot,'exposedAt',{value:exposedAt})
}

export function sampleRoute(route,shoot,stops=[]){
  const times=pairedEvents(route.events).filter(e=>e.kind==='photo_capture').map(e=>e.t_s)
  const explicit=new Set(times)
  for(const t of stops)if(!explicit.has(t))times.push(t)
  return times.sort((a,b)=>a-b).map(t=>shoot(t))
}

export function cameraJPEG(image,size){
  const square=size==='720×720'
  const width=square?720:480,height=square?720:270
  let canvas=image
  // Native captures already match. Only imported photos need a centre crop.
  if(!image.toDataURL||image.width!==width||image.height!==height){
    canvas=document.createElement('canvas')
    canvas.width=width;canvas.height=height
    const scale=Math.min(image.width/width,image.height/height)
    const w=width*scale,h=height*scale
    canvas.getContext('2d').drawImage(image,(image.width-w)/2,(image.height-h)/2,w,h,0,0,width,height)
  }
  for(const quality of [.80,.72,.62,.5,.35,.2]){
    const url=canvas.toDataURL('image/jpeg',quality)
    const bytes=(url.length-url.indexOf(',')-1)*.75
    if(bytes<=(quality===.80?295:300)*1000)return url
  }
  throw Error('照片压缩后仍超过 300 KB，请重新拍摄')
}
