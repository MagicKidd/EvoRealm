import {examineRun,speechSource,substantiveAnswer} from './redlines.js'
import {worldBounds} from './collision.js'
import {isObservation,observationLabel,twinSummary} from './twin.js'
import {photoLabel,photoOrigin,directorLabel,tourControl} from './activity.js'
import {visibleAnchors} from './virtual_camera.js'
import {angle,audioSource,channel,clock,gaitIndex,traceAt,tracks} from './fpv_player.js'
import {roomBounds} from './scene_builder.js'
import {trUi} from './i18n.js'

const $=id=>document.getElementById(id)
const colors=['#69ddbd','#ffcf6d','#69a9ff','#fc756c']
const motionColor=s=>colors[gaitIndex(s)]||'#587180'
const percent=x=>x==null?'—':Math.round(x*100)+'%'
const metres=x=>x==null?'—':Math.round(x)+' m'
const phases={unknown:'无法确认',idle:'等待',capturing:'抓拍',matching:'比对中',matched:'命中',unsuitable:'不适合',
  mismatched:'未命中',failed:'失败',discarded:'人已走开，旧图作废'}
export function floorMap(canvas,venue,padding=10){
  const c=canvas.getContext('2d'),w=canvas.width,h=canvas.height
  const [l,n,r,s]=worldBounds(venue,[...venue.walkable_corridors,...venue.zones.map(z=>z.bounds)])
  const k=Math.min((w-padding*2)/(r-l),(h-padding*2)/(s-n))
  const dx=(w-k*(r+l))/2,dy=(h-k*(s+n))/2
  const {width,depth}=venue.bounds_m
  c.clearRect(0,0,w,h)
  const xy=(x,y)=>[dx+k*x,dy+k*y]
  function rect([x,y,X,Y],color){
    c.fillStyle=color
    c.fillRect(...xy(x,y),(X-x)*k,(Y-y)*k)
  }
  function dot(x,y,r,color){
    c.fillStyle=color
    c.beginPath();c.arc(...xy(x,y),r,0,Math.PI*2);c.fill()
  }
  rect([0,0,width,depth],'#0E1322')
  for(const room of venue.scene_3d.rooms||[]) rect(roomBounds(room),'#0E1322')
  for(const area of venue.walkable_corridors) rect(area,'#1D2638')
  const plaza=z=>z.id==='east_plaza'||z.id==='west_plaza'
  for(const z of venue.zones)if(plaza(z))rect(z.bounds,'#405972')
  if(venue.scene_3d.pit_rect) rect(venue.scene_3d.pit_rect,'#2B241F')
  for(const wall of venue.scene_3d.partition_walls||[]) rect(wall,'#463E38')
  for(const mark of venue.scene_3d.landmarks) dot(mark.x_m,mark.y_m,4,'#ffc774')
  if(canvas.id==='plan'){
    c.font='bold 22px system-ui';c.textAlign='center';c.textBaseline='middle'
    for(const zone of venue.zones){
      const [l,n,r,s]=zone.bounds
      if(!zone.is_target_area&&!plaza(zone))rect(zone.bounds,'#82543a')
      c.save()
      const [x,y]=xy((l+r)/2,(n+s)/2)
      const narrow=(r-l)*k<130
      c.translate(narrow&&zone.is_target_area&&l>0?dx+k*l-18:x,narrow?y:(n===0?dy-20:y))
      if(narrow)c.rotate(-Math.PI/2)
      c.fillStyle='#e4f8f1';c.fillText(trUi(zone.name),0,0)
      c.restore()
    }
  }
  return {c,xy,dot,world:(x,y)=>[(x-dx)/k,(y-dy)/k]}
}

export function miniMap(venue,run,p,t,dots,fov,route,canvas=$('map'),reference,events=[]){
  const {c,xy,dot}=floorMap(canvas,venue)
  if(reference?.length){
    c.strokeStyle='rgba(242,246,244,.32)';c.lineWidth=4;c.beginPath()
    for(const point of reference)c.lineTo(...xy(point.x_m,point.y_m))
    c.stroke()
  }
  let last,color
  const items=run?.trace||route.waypoints
  c.lineWidth=5
  for(const row of items){
    if(row.t_s>t)break
    const a=row.pos||row
    if(last){
      const next=motionColor(last.motion||last.gait)
      if(color!==next){
        if(color)c.stroke()
        c.strokeStyle=color=next
        c.beginPath();c.moveTo(...xy(last.x_m,last.y_m))
      }
      c.lineTo(...xy(a.x_m,a.y_m))
    }
    last=a
  }
  if(color)c.stroke()
  for(let i=0;i<items.length-1&&!(items[i+1].t_s>t);i++){
    const a=items[i].pos||items[i]
    if((a.motion||a.gait)==='STOPPED')dot(a.x_m,a.y_m,12,'#fbca6608')
  }
  for(const [x,y] of dots) dot(x,y,3.5,'#f19d77')
  const loc=xy(p.x_m,p.y_m),rad=Math.PI/180
  c.beginPath();c.moveTo(...loc);c.arc(...loc,65,(p.yaw_deg-fov/2)*rad,(p.yaw_deg+fov/2)*rad)
  c.fillStyle='rgba(107,255,79,.28)';c.fill()
  for(const e of events)dot(e.x_m,e.y_m,10,e.done?'#55e2bc':'#ffbc4a')
  dot(p.x_m,p.y_m,7,'#fff')
}

function signals(run,t,m,live,localOnly=false){
  const c=$('chart').getContext('2d')
  c.clearRect(0,0,540,108)
  const series=live||run?.motion_telemetry?.slice(Math.max(0,t-59),t+1)||[]
  const studio=live||run?.manifest?.live_walk
  const at=(v,i)=>live?Math.max(0,59.9-(t-v.time)):60-series.length+i
  for(const [key,color,gain] of [['rms','#6BFF4F',m?.preview?11:studio?18:37],['gyro_peak','#60A5FA',48],['capture_stable','#819aa9',90]]){
    c.strokeStyle=color;c.lineWidth=3;c.beginPath()
    series.forEach((sample,i)=>c.lineTo(at(sample,i)*9,102-Math.min(96,(sample?.sensor?.[key]||0)*gain)))
    c.stroke()
  }
  const legacy=run?.manifest?.condition?.device_profile==='v10_legacy'
  const reading=x=>x==null?'未知':x.toFixed(2)
  $('rms').textContent='RMS '+reading(m?.sensor?.rms)
  $('gyro').textContent='Gyro '+reading(m?.sensor?.gyro_peak)
  const root=$('bands'),mode=localOnly?'local':studio?'walk':legacy?'legacy':'play'
  if(root.dataset.mode!==mode){
    root.replaceChildren()
    root.dataset.mode=mode
    if(localOnly)root.textContent='本地传感参考 · 现网未上行'
  }
  const bands=localOnly?[]:[['物理真态',v=>v?.true_motion],[studio?'模拟端侧':'adult_v46m3',v=>v?.device_engine?.trusted_state]]
  if(!studio)bands.push(['PhysicalWorld',v=>v?.cloud_world?.motion_state])
  for(const [index,[label,value]] of bands.entries()){
    let el=root.children[index]
    if(!el){
      el=document.createElement('div')
      root.append(el)
      if(legacy&&label!=='物理真态'){
        el.textContent=(label==='PhysicalWorld'?'云端 · ':'端侧 · ')+'端侧未上行（现网基线）'
      }else{
        const band=document.createElement('canvas')
        band.width=300;band.height=20
        el.append(label,band,document.createElement('span'))
      }
    }
    const band=el.firstElementChild
    if(!band)continue
    const ctx=band.getContext('2d')
    ctx.clearRect(0,0,300,20)
    series.forEach((v,i)=>{
      ctx.fillStyle=motionColor(value(v))
      ctx.fillRect(at(v,i)*5,0,5,20)
    })
    const state=m?value(m):null
    const text=studio?['停步','慢走','常走','快走'][gaitIndex(state)]:state?.split('_')[0]
    if(el.lastChild.textContent!==(text||'—'))el.lastChild.textContent=text||'—'
  }
  $('captureState').textContent=(m?.sensor?.capture_stable?'已稳':'未稳')+' · 60s'
  $('captureState').classList.toggle('on',!!m?.sensor?.capture_stable)
  const d=legacy?null:m?.device_engine
  const flags=$('flags')
  let index=0
  for(const [text,title,on] of [['疑似慢走','suspectedSlowMoving',d?.suspected_slow_moving],
    ['移动证据','movementEvidence',d?.movement_evidence],['拍摄稳态','captureStable',m?.sensor?.capture_stable]]){
    const el=flags.children[index++]||flags.appendChild(document.createElement('span'))
    const status=on==null?text+' 未知':(on?'● ':'○ ')+text
    if(el.textContent!==status)el.textContent=status
    el.title=title
    el.classList.toggle('on',!!on)
  }
  if(live){
    $('rates').textContent=(m?.type==='telemetry'?'端侧遥测':'实走估算')+' · RMS m/s² · Gyro rad/s'
    return
  }
  const s=run?.summary?.motion_scorecard
  const rates=legacy?'L1 / L2 未上行':s?'L1 转化 '+percent(s.l1_conversion?.accuracy)+' · L2 同步 '+percent(s.l2_sync?.sync_rate):'暂无传感数据'
  $('rates').textContent=rates
}

// Local display estimates only. Never write these samples into a saved route or replay.
export function walkMeter(){
  const series=[]
  let last,start,distance=0,filtered=0,steady=0,repositioned=false
  return (p,t,jump=false)=>{
    start??={x:p.x_m,y:p.y_m}
    if(jump){last=null;repositioned=true;steady=filtered=0}
    const displacement=Math.hypot(p.x_m-start.x,p.y_m-start.y)
    const dt=last?t-last.t:0
    if(last)distance+=Math.hypot(p.x_m-last.x,p.y_m-last.y)
    const gyro=dt>0?Math.hypot(angle(last.yaw,p.yaw_deg),p.pitch_deg-last.pitch)*Math.PI/(180*dt):0
    last={t,x:p.x_m,y:p.y_m,yaw:p.yaw_deg,pitch:p.pitch_deg}
    const speed=p.true_speed_mps
    filtered+=(speed-filtered)*(1-Math.exp(-dt/.18))
    steady=speed<.1&&gyro<=.15?steady+dt:0
    const state=filtered<.1?'STOPPED':filtered<.9?'SLOW_WALK':filtered<1.5?'NORMAL_WALK':'FAST_WALK'
    // Cycle RMS of the vertical acceleration from fpv_player's sinusoidal gait.
    const omega=2*Math.PI*(1.1+speed*.62)
    const rms=.036*Math.min(1,speed/1.8)*omega**2/Math.SQRT2
    const sample={time:t,true_motion:p.gait,preview:true,
      sensor:{rms,gyro_peak:gyro,capture_stable:steady>=.3},
      device_engine:{trusted_state:state,movement_evidence:filtered>=.1,suspected_slow_moving:state==='SLOW_WALK'}}
    while(series.length&&series[0].time<=t-60)series.shift()
    const refresh=!series.length||t-series.at(-1).time>=.1||series.at(-1).true_motion!==p.gait
    if(refresh)series.push(sample)
    return {sample,series,distance,refresh,displacement,repositioned}
  }
}

export function locationLabel({location,area,hall}){
  for(const value of [location,area,hall]){
    for(const item of [value,value?.name,value?.nodeId]){
      if(typeof item==='string'&&item.trim())return item.trim()
    }
  }
  return ''
}

export function syncSeek(time){
  const seek=$('seek')
  seek.value=time
  seek.setAttribute('aria-valuenow',seek.value)
  seek.setAttribute('value',seek.value)
}

function showBeacon(site,beacons,b){
  const en=typeof window!=='undefined'&&window.EVOREALM_LANG==='en'
  const zoneId=beacons.find(v=>v.sn===b?.sn)?.zone_id
  const zoneObj=site.zones?.find(z=>z.id===zoneId)
  const name=en?(zoneId||zoneObj?.name):zoneObj?.name
  $('beacon').textContent=b?'#'+b.sn+' · '+b.distance_m.toFixed(1)+' m · '+(name||(en?'unknown':'未知区域')):(en?'Scanning BLE…':'等待物理信标')
  $('beacon').title=b?(en?'Nearest beacon · '+(b.in_range?'in-range':'out-of-range')+' · ':'最近信标直线距 · '+(b.in_range?'圈内':'圈外')+' · ')+$('beacon').textContent:''
  $('rssi').textContent=b?.rssi==null?(en?'No Signal':'无信号'):b.rssi.toFixed(1)+' dBm'
  $('rssi').dataset.state=b?.rssi==null?'none':
    $('bleSignal').querySelector('[aria-pressed=true]')?.dataset.signal||'standard'
}

export function walkHUD(site,p,eye,t,people,fov,trail,reference,beacons,reading,live){
  const en=typeof window!=='undefined'&&window.EVOREALM_LANG==='en'
  const {sample,series,distance}=reading
  const zone=site.zones.find(({bounds:[l,n,r,s]})=>p.x_m>=l&&p.x_m<=r&&p.y_m>=n&&p.y_m<=s)
  $('odometer').textContent=distance.toFixed(1)+' m'
  $('distance').textContent=(en?'Walked ':'累计 ')+distance.toFixed(1)+' m'
  $('displacement').textContent=(en?'Net offset ':'起点净位移 ')+(reading.displacement==null?'—':reading.displacement.toFixed(1)+' m')+
    (reading.repositioned?(en?' · repositioned':' · 含重定位'):'')
  $('walkArea').textContent=en?(zone?.id?.replaceAll('_',' ')||site.venue_id):(zone?.name||site.name)
  const running=p.running&&p.true_speed_mps>1.78
  if(reference||running){
    const hint=document.createElement('small')
    hint.textContent=running?(en?'Manual jog':'手动慢跑'):(en?'Faint line = reference route':'淡线为参考路线')
    $('walkArea').append(hint)
  }
  if($('mapPanel').open)miniMap(site,null,p,Infinity,people,fov,{waypoints:trail},$('walkMap'),reference,live?.events)
  const aspect=$('photoSize')?.value==='720×720'?1:480/270
  const anchorEn={'东端':'East Overlook','阵列前锋':'Vanguard Ranks','前排陶俑':'Front Warriors','纵队':'Battle Columns',
    '隔梁':'Partitions','过洞':'Trenches','修复区':'Restoration','修复台':'Conservation Bench','拼对作业台':'Reassembly Bench',
    '彩绘保护台':'Pigment Bench','拼接工作台':'Joinery Bench','北侧俑阵':'North Ranks','南侧俑阵':'South Ranks',
    '跪射俑':'Kneeling Archer','将军俑':'General','四马战车':'Chariot','陶器厅':'Ceramics','青釉罐展柜':'Celadon Jar',
    '织物厅':'Textiles','织锦展柜':'Silk Brocade','书画厅':'Paintings','山水画展柜':'Landscape'}
  const labels=[...new Set(visibleAnchors(site,eye,45,aspect).map(a=>en?(anchorEn[a.label]||anchorEn[a.node_id]||a.node_id||a.label):(a.label||a.node_id)))]
  const near=people.filter(([x,y])=>Math.hypot(x-p.x_m,y-p.y_m)<3&&
    Math.abs(angle(p.yaw_deg,Math.atan2(y-p.y_m,x-p.x_m)*180/Math.PI))<32)
  $('sight').textContent=(en?'FOV · ':'视野 · ')+(near.length>=3?(en?'Crowd occlusion ahead':'前方人群可能遮挡'):labels.join(' / ')||(en?'clear view':'未见地标'))
  // Samples use the animation clock, which keeps running across session starts.
  signals(null,sample?.time??0,sample,series,live?.active&&$('realProfile').value==='glasses_v10_live')
  if(live?.active){
    const data=live.last
    if(!data)return
    const {row,t_s:i}=data
    $('phase').textContent=$('capsule').textContent
    $('coords').textContent=clock(i)+' · '+p.x_m.toFixed(1)+' / '+p.y_m.toFixed(1)+' m'
    showBeacon(site,beacons,sample?.physical_beacon)
    subtitle(row,p,t,t)
    return
  }
  $('coords').textContent=p.x_m.toFixed(1)+' m / '+p.y_m.toFixed(1)+' m · '+(en?'Yaw ':'朝向 ')+Math.round(p.yaw_deg)+'°'
  let nearest,gap=Infinity
  for(const b of beacons){
    const d=Math.hypot(p.x_m-b.x_m,p.y_m-b.y_m)
    if(d<gap){nearest=b;gap=d}
  }
  const name=nearest&&(en?(nearest.zone_id||nearest.sn):(nearest.name||site.zones.find(z=>z.id===nearest.zone_id)?.name||''))
  showBeacon(site,beacons,null)
  $('beacon').textContent=(en?'Nearest · ':'直线距 · ')+(nearest?name+' #'+nearest.sn+' · '+gap.toFixed(1)+' m':(en?'No BLE beacons in venue':'本场地暂无信标数据'))
}

let photoFocusTimer
export function timeline(run,route,jump){
  const level=run?.summary?.motion_scorecard?.l3_execution
  const starts=level?.walking_starts??level?.walking_violations
  $('violations').textContent='L3 走动违规 '+(starts??'未知')
  $('violations').classList.toggle('alert',starts>0)
  $('seek').max=route.duration_s
  const result=examineRun(run)
  const legacy=[...(run?.summary?.anomalies||route.events||[])]
  for(const issue of run?.summary?.ux_audit?.issues||[]){
    if(!legacy.some(p=>p.kind===issue.kind&&p.t_s===issue.t_s))legacy.push(issue)
  }
  const pins=result.issues.concat(legacy.map(p=>({...p,severity:result.applicable?'info':p.severity==='red'?'red':'amber'})))
    .sort((a,b)=>a.t_s-b.t_s)
  const filters={red:$('pinRed'),amber:$('pinAmber'),info:$('pinInfo')}
  const labels={red:'红',amber:'黄',info:'提示'}
  const enabled=level=>filters[level].getAttribute('aria-pressed')==='true'
  const title=p=>clock(p.t_s)+' · '+labels[p.severity]+' · '+(p.detail||p.kind)+' · 归属：'+(p.owner||'原回放记录')
  let visible=[],selected=-1,selectedAt
  function select(i){
    selected=i
    const pin=visible[i]
    selectedAt=result.applicable&&pin.rule!=='photo_dropped'?Math.max(0,pin.t_s-2):pin.t_s
    jump(selectedAt,title(pin))
    if(pin.rule==='photo_dropped'){
      const cards=[$('visionCard'),$('perceptionCard')]
      clearTimeout(photoFocusTimer)
      cards.forEach(card=>card.setAttribute('data-focus',''))
      photoFocusTimer=setTimeout(()=>cards.forEach(card=>card.removeAttribute('data-focus')),2500)
    }
  }
  $('seek').onchange=()=>{selected=-1}
  for(const [id,step] of [['prevPin',-1],['nextPin',1]]){
    $(id).onclick=()=>{
      if(!visible.length)return
      const t=Number($('seek').value)
      if(selected>=0&&Math.abs(t-selectedAt)<=1.5)return select((selected+step+visible.length)%visible.length)
      const i=step>0?visible.findIndex(p=>p.t_s>=t):visible.findLastIndex(p=>p.t_s<t)
      select(i<0?(step>0?0:visible.length-1):i)
    }
  }
  function draw(){
    const current=visible[selected]
    visible=pins.filter(p=>enabled(p.severity))
    selected=visible.indexOf(current)
    $('prevPin').disabled=$('nextPin').disabled=!visible.length
    const c=$('track').getContext('2d'),scale=2000/route.duration_s
    c.fillStyle=tracks['沉默'];c.fillRect(0,0,2000,16)
    for(const row of run?.trace||[]){
      c.fillStyle=tracks[channel(row)]||tracks['沉默']
      c.fillRect(row.t_s*scale,0,Math.ceil(scale),16)
    }
    $('pins').replaceChildren()
    const seen=new Map()
    for(const [i,pin] of visible.entries()){
      if(pin.end_s>pin.t_s){
        c.fillStyle=pin.severity==='red'?'#ff655f80':'#ffd25e80'
        c.fillRect(pin.t_s*scale,0,(pin.end_s-pin.t_s)*scale,16)
      }
      const btn=document.createElement('button')
      const bucket=Math.round(pin.t_s/route.duration_s*160)
      const stack=seen.get(bucket)||0
      seen.set(bucket,stack+1)
      btn.style.left='clamp(0px, calc('+pin.t_s/route.duration_s*100+'% + '+(stack*12)+'px), 100%)'
      btn.className=pin.severity
      btn.title=title(pin);btn.setAttribute('aria-label',btn.title)
      btn.onclick=()=>select(i)
      $('pins').append(btn)
    }
  }
  for(const [level,button] of Object.entries(filters)){
    button.setAttribute('aria-pressed',String(level!=='info'))
    button.onclick=()=>{button.setAttribute('aria-pressed',String(!enabled(level)));draw()}
  }
  draw()
  $('legend').replaceChildren()
  for(const [name,color] of Object.entries(tracks)){
    const el=document.createElement('span'),key=document.createElement('i')
    key.style.background=color;el.append(key,name);$('legend').append(el)
  }
  $('fault').textContent=''
  return {result,focus(pin){
    if(!enabled(pin.severity))filters[pin.severity].click()
    select(visible.indexOf(pin))
  }}
}

const directorMethod=run=>/^(?:v1\.1|v2\.[01]|tour-[a-z0-9-]+-\d+\.\d+(?:\.\d+)?)$/.test(run?.manifest?.method_version)
function directorContext(run,t,row){
  if(!directorMethod(run)||!run.decisions)return []
  const active=[]
  const state=run.decisions.findLast(d=>d.stage==='state'&&d.at_s<t+1)
  if(state&&directorLabel(state))active.push(state)
  if(row?.heard?.source==='导览'){
    const id=row.heard.message_id
    const started=(id&&run.decisions.findLast(d=>d.stage==='started'&&d.message_id===id))||
      run.decisions.findLast(d=>d.stage==='started'&&(!id||!d.message_id)&&d.at_s<t+1)
    if(started)active.push(started)
  }
  return active
}

export function evidence(run,t,shot){
  const row=traceAt(run?.trace,t)
  const id=row?.speech_progress?.message_id??row?.heard?.message_id
  const frame=row?.visual_state?.frame_path||shot?.frame_path
  const wire=run?.wire?.filter(e=>e.t_s===t||(id!=null&&(e.id===id||e.messageId===id||
    e.frame?.messageId===id||e.frame?.payload?.messageId===id)))
  const decisions=run?.decisions?.filter(e=>Math.floor(e.at_s??e.t_s)===t&&
    (e.stage!=='started'||!id||!e.message_id||e.message_id===id))
  for(const d of directorContext(run,t,row)){
    if(!decisions.includes(d))decisions.push(d)
  }
  const calls=run?.visual_calls?.filter(e=>e.t_s===t||(frame&&e.frame_path===frame))
  return {命令与回执:wire??'未知',专家决策:decisions??'未知',视觉调用:calls??'未知',
    关联帧:shot??'未知',观察:row?.saw??'未知',游客:row?.said??'未知',决策:row?.decision??'未知',
    连接:row?.connected??'未知',视觉:row?.visual_state??'未知',执行:run?.motion_telemetry?.[t]?.execution??'未知'}
}

export function showHUD(venue,route,run,p,time,dots,fov,preview){
  const t=Math.min(route.duration_s-1,Math.floor(time))
  const row=traceAt(run?.trace,t),m=run?.motion_telemetry?.[t],v=row?.visual_state
  $('clock').textContent=clock(time)+' / '+clock(route.duration_s)
  syncSeek(time)
  $('place').textContent=(p.note||row?.saw||'')+'　'+Math.round(p.yaw_deg)+'°'
  const distance=p.true_distance_m??m?.distance_m,speed=m?.true_speed_mps??p.true_speed_mps
  const cloud=m?.cloud_world?.distance_m??m?.cloud_world?.estimated_distance_m
  $('distance').textContent=(p.reference_only?'参考原点':distance==null?'里程无记录':distance.toFixed(1)+' m')+
    (cloud==null?'':' / 云 '+metres(cloud))
  $('odometer').textContent=distance==null?'里程无记录':distance.toFixed(1)+' m'
  $('speed').textContent=speed==null?'速度无记录':speed.toFixed(2)+' m/s'
  $('speed').classList.toggle('running',!!p.running)
  $('motionStatus').textContent=$('speed').title=['静止','慢走','常走','快走'][gaitIndex(m?.true_motion||p.motion||p.gait)]||'步态无记录'
  showBeacon(venue,run.manifest.beacons||venue.beacons||[],m?.physical_beacon)
  if($('mapPanel').open)miniMap(venue,run,p,t,dots,fov,route)
  signals(run,t,m,undefined,run.manifest.condition?.device_profile==='glasses_v10_live')
  const shot=run?.frames_index?.find(i=>i.frame_path&&i.frame_path===v?.frame_path&&i.t_s<=t)??run?.frames_index?.findLast(i=>i.t_s<=t)
  $('audio').textContent=audioSource(run,time,preview)
  if($('fault').dataset.second!==String(t))$('fault').textContent=''
  $('proofFrame').hidden=!shot?.frame_path
  $('frame').hidden=!shot?.frame_path
  if(shot?.frame_path){
    const src='/api/runs/'+run.run_id+'/frames/'+encodeURIComponent(shot.frame_path.split('/').pop())
    if($('frame').getAttribute('src')!==src)$('proofFrame').src=$('frame').src=src
  }
  const decision=directorMethod(run)&&(
    directorContext(run,t,row).find(d=>d.stage==='started'&&d.message_id)||
    run.decisions?.findLast(d=>(d.stage!=='started'||!row?.heard?.message_id||!d.message_id)&&Math.floor(d.at_s)===t&&['state','decision','started','decision_v1','director_call_v1'].includes(d.stage)&&directorLabel(d))||
    directorContext(run,t,row)[0])
  $('phase').textContent=(decision&&directorLabel(decision,run.manifest.beat_titles))||phases[v?.phase]||v?.phase||'等待'
  $('still').textContent=shot?clock(shot.t_s)+' · '+(shot.capture_stable==null?'未知':shot.capture_stable?'稳态':'未稳')+' · 遮挡 '+percent(shot.occlusion):'等待抓拍'
  if(shot?.trigger)$('still').textContent=clock(shot.t_s)+' · '+photoLabel(shot).label
  if($('diagnosisDialog').open){
    const proof=evidence(run,t,shot)
    $('instant').textContent=clock(t)
    $('pose').textContent=['x_m','y_m','yaw_deg','pitch_deg'].map(k=>k+' '+(row?.pos?.[k]?.toFixed(2)??'未知')).join(' · ')
    $('proofSource').textContent=[photoOrigin(shot),$('audio').textContent].filter(Boolean).join(' · ')+' · 锚点 '+(shot?.anchors?shot.anchors.join('、')||'无':'未知')
    $('links').textContent=['命令与回执','专家决策','视觉调用'].map(k=>k+' '+(Array.isArray(proof[k])?proof[k].length:'未知')).join(' · ')
    const raw=JSON.stringify(proof,null,2)
    if($('details').textContent!==raw)$('details').textContent=raw
  }
  if(row?.acoustic_events?.length&&!$('fault').textContent){
    $('fault').dataset.second=String(t)
    $('fault').textContent=row.acoustic_events.map(e=>e.detail).join(' · ')
  }
  subtitle(row,p,time,t)
}

function subtitle(row,p,time,t){
  $('hud').classList.toggle('safe',$('view').value!=='45')
  $('badge').textContent=(row?(row.connected?'已连接':'断连')+' · '+channel(row):'路线预览')+'　'+$('phase').textContent
  const text=row?.said?'游客　'+row.said:row?.heard?.text||p.note||''
  if($('subtitle').textContent!==text)$('subtitle').textContent=text
  const g=row?.speech_progress
  const pending=g?.startup_pending===true
  $('hud').classList.toggle('pending',pending)
  $('progress').hidden=!pending&&!g?.planned_s
  if(pending){
    $('badge').textContent+=' · 等待设备起播'
    $('progress').firstChild.style.width='100%'
    $('progress').lastChild.hidden=true
  }else if(g?.planned_s){
    $('progress').firstChild.style.width=percent(Math.min(1,(g.played_s+time-t)/g.planned_s))
    $('progress').lastChild.hidden=g.interrupted_at_s==null
    $('progress').lastChild.style.left=percent(g.interrupted_at_s/g.planned_s)
  }
}


// Report only recorded observations. An absent stream does not mean zero events.
export function closingMissed({manifest:m={},decisions}){
  // Older recordings only expose the closing state in the director log.
  const status=m.closing_status??decisions?.findLast(d=>d.stage==='state')?.closing_status
  return m.end_reason==='closing_missed'||status==='missed'
}

export function buildExaminerSummary(run={}){
  const m=run.manifest||{},missing='无记录',twin=run.manifest&&twinSummary(run)
  const records=m.playback??run.playback
  const history=Array.isArray(records)?records:null
  const played=history?.filter(r=>Number.isFinite(r.playing_at_ms))
  const tours=played?.filter(r=>r.expert==='tour')
  const warm=history?.filter(r=>typeof r.tts_warm_hit==='boolean')
  const starts=played?.filter(r=>Number.isFinite(r.received_at_ms)).map(r=>r.playing_at_ms-r.received_at_ms)
  const noise=m.acoustic_events||m.acoustics||run.summary?.anomalies
  const ambient=new Set(Array.isArray(noise)?noise.map(e=>e?.requestId).filter(Boolean):[])
  const {silence_report:air,delivery_ledger:ledger}=examineRun(run)
  const remaining=new Set(),controls=new Set(),lookup=new Set(),texts=new Map(),sent=new Map(),answers=new Map()
  for(const {direction,ms,frame} of run.wire||[]){
    const id=frame?.payload?.requestId
    if(frame?.type==='presentation.command')texts.set(frame.messageId,frame.payload)
    if(frame?.type==='assistant.tool'&&/^(knowledge\.|venue\.knowledge|qa\.)/.test(frame.payload?.name))lookup.add(id)
    if(direction==='down'&&frame?.type==='assistant.tool'&&(frame.payload?.name==='venue.tour_control'||frame.payload?.name==='tour.control')&&id)controls.add(id)
    if(direction!=='up'||frame?.type!=='user.event'||!id||frame.payload.scene==='stop'&&['motion','local_auto'].includes(frame.payload.origin))continue
    const text=frame.payload.text||''
    if(tourControl(text,true,true)==='remaining')remaining.add(id)
    if(tourControl(text,true,true)||/^(简短|详细|剩余时间|改时长)$/.test(text.trim()))controls.add(id)
    if(Number.isFinite(ms))sent.set(id,ms)
  }
  // The Studio submit timestamp also includes any photo upload and simulated uplink wait.
  const actions=Array.isArray(m.actions)?m.actions:undefined
  for(const a of actions||[]){
    if(a.type==='submit'&&a.requestId&&Number.isFinite(a.ms))sent.set(a.requestId,a.ms)
  }
  for(const r of played||[]){
    if(['tour','proactive_guide','ble_guide'].includes(r.expert)||!r.requestId||ambient.has(r.requestId))continue
    const payload=texts.get(r.messageId)??{},speech_source=speechSource(r)??speechSource(payload)
    if(speech_source==='control'||controls.has(r.requestId)&&!substantiveAnswer({...r,speech_source,text:payload.text??r.text},lookup.has(r.requestId),remaining.has(r.requestId)?'remaining':null))continue
    if(!answers.has(r.requestId))answers.set(r.requestId,r.playing_at_ms)
  }
  const waits=[...answers].filter(([id])=>sent.has(id)).map(([id,t])=>t-sent.get(id))
  function median(values){
    if(!values?.length)return missing
    const ordered=[...values].sort((a,b)=>a-b),half=ordered.length/2
    return Math.round((ordered[Math.floor(half)]+ordered[Math.ceil(half)-1])/2)+' ms'
  }
  const count=(list,test)=>Array.isArray(list)?list.filter(test).length:undefined
  const ratio=(list,test)=>list?.length?count(list,test)+'/'+list.length:missing
  const decisions=twin?twin.rows:run.decisions?.filter(d=>d.stage==='decision')
  const calls=twin?twin.rows:m.director_calls_log
  const measured=calls||decisions
  const timings=measured?.map(d=>d.llm_ms).filter(Number.isFinite)
  const shots=m.capture_results||run.frames_index
  function photos(auto){
    const rows=shots?.filter(r=>r.status&&r.trigger&&(['script','ambient','motion','requested'].includes(r.trigger)||r.trigger.startsWith('auto_'))===auto)
    if(!rows||(!m.capture_results&&!shots.some(r=>r.status)))return missing
    return count(rows,r=>r.status==='delivered')+' 送达 · '+count(rows,r=>r.status==='failed')+' 失败'
  }
  const duration=m.duration_s??m.route?.duration_s
  const version=[m.method_version,m.script_version].filter(Boolean).join(' / ')
  const fallback=r=>r.fallback??r.fallback_reason
  const extra=[]
  if(m.control_mode){
    const modes={manual:'手动实走',autopilot_foreground:'前台自动测试',autopilot_background:'后台自动批测'}
    const reasons={normal_closing:closingMissed(run)?'告别未完整确认':'正常收尾',
      closing_missed:'告别未完整确认',closing_timeout:'收尾超时',manual_stop:'手动结束',
      takeover_stop:'接管后结束',ws_disconnect:'浏览器断连',session_terminated:'会话终止',
      webgl_lost:'渲染中断',watchdog_timeout:'运行超时',start_failed:'开场失败',
      auto_start_missed:'未观测到自动开团',ready_timeout:'定位超时',path_blocked:'路线受阻',cancelled:'任务取消',fatal:'运行异常',
      pose_timeout:'位姿上报超时',restart:'服务重启'}
    extra.push(['控制方式',modes[m.control_mode]||missing],
      ['完成情况',isObservation(m)&&m.completion==='complete'?observationLabel:(m.completion==='complete'?'完整':m.route_completed?'路线已走完':'未完残场')+' · '+(reasons[m.end_reason]||m.end_reason||missing)])
    if(m.takeover_at_s!=null)extra.push(['接管时刻',clock(m.takeover_at_s)])
    if(m.event_ledger)extra.push(['预设事件',['executed','missed','unsupported','failed','not_covered'].map((status,i)=>
      ['执行','跳过','不支持','失败','未覆盖'][i]+' '+m.event_ledger.filter(e=>e.status===status||status==='missed'&&e.status==='skipped').length).join(' · ')])
    const f=m.fidelity
    if(f){
      extra.push(['采样缺口',f.sensor_gaps+' 次 · 最大间隔 '+f.max_pose_gap_ms+' ms'])
      if(m.control_mode!=='manual')extra.push(['页面隐藏',(f.hidden_ms/1000).toFixed(1)+' 秒'],
        ['最大路线偏差',f.max_path_deviation_m.toFixed(2)+' m'],['渲染器',f.gl_renderer||missing])
    }
  }
  const groups=[
    ['行程概览',[
      ...extra,
      ['实走时长',Number.isFinite(duration)?clock(duration):missing],
      ['实走里程',Number.isFinite(m.distance_m)?m.distance_m.toFixed(2)+' m':missing],
      ['真实智能体',m.evidence==='real_agent'?'是':m.fixture||m.evidence?'否':missing],
      [twin?'导览版本':'协议版本',version||missing]]],
    ...(twin?[['数字孪生 · 单统筹',[
      ['入场',({east_arrival:'东门外走入',mid_visit_wear:'中途戴镜'})[m.config?.entry_mode]],
      ['信标布局',({dense_future:'未来密集 · 未标定压力场景',venue_default:'现网出入口 · 580 / 585'})[twin.beacon_layout]??missing],
      ['跨坑混入 / 最近码命中',twin.ble_stats?percent(twin.ble_stats.cross_pit_rate)+' / '+percent(twin.ble_stats.nearest_hit_rate):missing],
      ...[['到达起点',twin.arrival_at_s],['首次馆内高置信定位',twin.perception_credible_at_s],
        ['自动开团',twin.auto_activated_at_s],['导览首声',twin.first_audio_at_s]].map(([k,t])=>[k,Number.isFinite(t)?t.toFixed(2)+' 秒':'未知']),
      ['开团前走过的路线',twin.unactivated_route_windows?.map(w=>w.start_s+'–'+w.end_s.toFixed(1)+' 秒').join('、')||
        (twin.unactivated_route_windows?'无':missing)],
      ['途中补开',twin.late_activation_recovery==null?missing:twin.late_activation_recovery?'是':'否'],
      ['版本',version],['首个馆内信标至开团',twin.delay==null?missing:twin.delay.toFixed(2)+' 秒'],
      ['同拍迎宾（30 秒筛查）',twin.welcome],['统筹决策',twin.decisions],['复评',twin.reviews],
      ['协议下行请求',twin.frame_protocol?.total??twin.requests],
      ['协议终态',twin.frame_protocol?Object.entries(twin.frame_protocol.terminal_status).map(([k,v])=>k+' '+v).join(' · ')||'无':missing],
      ['抓拍任务送达 / 总数',twin.frame_tasks?twin.frame_tasks.delivered+'/'+twin.frame_tasks.total:missing],
      ['抓拍任务送达率',percent(twin.frame_tasks?.delivery_rate)],['命中（含搭车）',twin.hits],['搭车',twin.shared],
      ['拒拍或失败',twin.failed],['超时',twin.expired],['未见回执',twin.pending],
      ['起播中抑制 / 停稳观测',twin.starting?twin.startSuppressed+'/'+twin.starting:missing],
      ['起播中发出',twin.startSent],['在播发出',twin.playingSent],
      ['在播抑制 / 停稳观测',twin.speaking?twin.suppressed+'/'+twin.speaking:missing],
      ['静默发出 / 停稳观测',twin.idle?twin.idleSent+'/'+twin.idle:missing]]]]:[]),
    ['游客听感与交付',[
      ['实际无声 / 最长连续',air?air.silence_s.toFixed(3)+' / '+air.longest_s.toFixed(3)+' 秒':missing],
      ['主线中断（含前景覆盖）',air?air.main_interruption_s.toFixed(3)+' 秒':missing],
      ['无声归因',air?.needs_review?'待核'+(air.screening_clue_40s?' · 含 40 秒筛查线索':''):missing],
      ['初始委托',m.commission_s?m.commission_s+' 秒 · '+m.commission_source:missing],
      ['方法默认时长',m.method_default_s?m.method_default_s+' 秒':missing],
      ['计划 / 起播 / 完播段数',ledger?[ledger.planned_rate==null?'缺证':ledger.counts.planned,ledger.counts.started,ledger.counts.finished].join(' / ')+'（剧本共 '+ledger.total+' 段）':missing]]],
    ['讲解完成度',[
      ['导览起播',tours?.length],['完播',count(tours,r=>r.reply?.phase==='finished')],
      ['被打断',count(tours,r=>r.reply?.phase==='interrupted')],
      ['出入口蓝牙播报',count(played,r=>['proactive_guide','ble_guide'].includes(r.expert))],
      ['问答次数',played?answers.size:missing],['提问到起播中位（含传图）',median(waits)]]],
    ['语音流畅度',[
      ['热备命中',ratio(warm,r=>r.tts_warm_hit)],['起播中位延迟',median(starts)],
      ['起播最慢延迟',starts?.length?Math.max(...starts)+' ms':missing],
      ['失败音轨',count(history,r=>r.reply?.phase==='failed'||!!r.error)]]],
    [twin?'统筹调用':'多模态导演表现',[
      ['总调用',calls?.length],['带图占比',ratio(twin?measured?.filter(d=>typeof d.had_photo==='boolean'):measured,r=>r.photo??r.had_photo)],
      ...(twin?[
        ['视觉落地 / 可判断',ratio(decisions?.filter(d=>typeof d.visual_grounded==='boolean'),d=>d.visual_grounded)],
        ['暂缓',twin.holds],['限流',twin.limited],['降级',twin.fallbacks]
      ]:[['视觉落地',count(decisions,r=>r.visual_grounded)],['画面不适暂缓',count(decisions,r=>r.speak_decision==='hold_unsuitable')]]),
      ['平均推理耗时',timings?.length?(timings.reduce((a,b)=>a+b,0)/timings.length/1000).toFixed(2)+' 秒':missing],
      ['过期',count(measured,r=>fallback(r)==='expired')],
      ['其他降级',count(measured,r=>fallback(r)&&fallback(r)!=='expired')]]],
    ['抓拍与网络',[
      ...(m.image_sources?[['3D 渲染',m.image_sources.render_3d],['实拍集',m.image_sources.real_photo],
        ['本地实拍',m.image_sources.local_photo]]:[]),
      ['自动及剧本抓拍',photos(true)],['手动及带图提问',photos(false)],
      ['模拟断网',m.signal||actions?.some(a=>a.offline!=null)?count(actions,a=>a.type==='network'&&a.offline):missing],
      ['成功重连',m.reconnects],['信号调整',count(actions,a=>a.type==='signal')]]],
    ['状态收口',[
      ['待补回执',m.pending_reports],['声音干扰',noise?.length],['异常提示',m.warning_count??m.warnings?.length]]]
  ]
  return groups.map(([name,rows])=>[name,rows.map(([label,value])=>[label,String(value??missing)])])
}
