import {walkable,connected,slide,project} from './collision.js'
export {connected,slide}
import {angle,clamp,clock,gaitIndex,speeds,pairedEvents} from './fpv_player.js'
import {floorMap} from './hud_pip.js'

const $=id=>document.getElementById(id)
const gaits=['STOPPED','SLOW_WALK','NORMAL_WALK','FAST_WALK']
const freeSpeeds=[.45,.70,1.20,2.00]
const dist=(a,b)=>Math.hypot(a.x_m-b.x_m,a.y_m-b.y_m)
const round=x=>Math.round(x*100)/100
function action(value,text,photo){
  if(['简短点','后面讲详细点','安静','继续讲吧','Keep it brief','More detailed','Quiet please','Continue'].includes(value))
    return {kind:'user_command',text:value}
  if(value==='user_question')return {kind:value,text,with_photo:photo}
  if(value==='terminal_drop')return {kind:'packet_drop',packet:'terminal'}
  if(value==='network_disconnect')return {kind:value,duration_s:8}
  if(value==='crowd_shuffle')return {kind:value,duration_s:6,crowd_density:.86}
  return {kind:value}
}

export function compile(venue,nodes,base,title){
  if(!title.trim()||!nodes.length) throw Error('请填写路线名称并添加航点')
  const waypoints=[],events=[]
  let t=0
  for(const [idx,node] of nodes.entries()){
    const {hold,tags,travel,terminal,...p}=node,next=nodes[idx+1]
    if(!Number.isInteger(hold)||hold<0||Math.abs(p.pitch_deg)>90)throw Error('检查停留秒数和俯仰角')
    if(!connected(venue,p,next||p))throw Error('第 '+(idx+1)+' 点或下一段离开通道，请在转角补点')
    const append=(point,gait)=>waypoints.push({...point,t_s:t,gait})
    if(!next&&terminal&&!hold&&!tags.length&&t>0){append(p,p.gait);break}
    for(const {expand,previous,...tag} of tags){
      if(tag.kind==='user_question'&&!tag.text.trim())throw Error('提问需要原话')
      if(tag.kind==='detour_outside'&&!venue.zones.some(z=>{
        const [l,n,r,s]=z.bounds
        return !z.is_target_area&&p.x_m>=l&&p.x_m<=r&&p.y_m>=n&&p.y_m<=s
      }))throw Error('出坑绕路须放在坑外区域的航点')
      events.push({...tag,t_s:t})
    }
    const shuffle=tags.find(tag=>tag.kind==='crowd_shuffle'&&tag.expand)
    let start=p
    if(shuffle){
      if(!next||dist(p,next)<1) throw Error('走停需要至少 1 米的后续路段')
      append(p,'SLOW_WALK')
      t+=2
      start={...p,x_m:p.x_m+(next.x_m-p.x_m)/dist(p,next),y_m:p.y_m+(next.y_m-p.y_m)/dist(p,next)}
    }
    const outside=tags.find(tag=>tag.kind==='detour_outside'&&tag.expand)
    const wait=Math.max(hold,outside?.duration_s||0)+(shuffle?shuffle.duration_s-2:0)
    if(wait||!next){
      append(start,'STOPPED')
      t+=next?wait:Math.max(1,wait)
    }
    if(next){
      const length=dist(start,next)
      const speed=speeds[gaitIndex(p.gait)]||speeds[2]
      append(start,length?(p.gait==='STOPPED'?'NORMAL_WALK':p.gait):'STOPPED')
      t+=(!shuffle&&travel)||Math.max(1,Math.round(length/speed))
    }else append(start,'STOPPED')
  }
  return {...base,title,duration_s:t,waypoints,events:pairedEvents(events)}
}

function compress(venue,points,events){
  const keep=new Set(events.map(e=>e.t_s))
  const result=[]
  for(const p of points){
    const a=result.at(-2),b=result.at(-1)
    if(a&&!keep.has(b.t_s)&&a.gait===b.gait&&b.gait===p.gait){
      const f=(b.t_s-a.t_s)/(p.t_s-a.t_s)
      const expected={x_m:a.x_m+(p.x_m-a.x_m)*f,y_m:a.y_m+(p.y_m-a.y_m)*f}
      if(dist(b,expected)<.08 && Math.abs(angle(a.yaw_deg,b.yaw_deg)-f*angle(a.yaw_deg,p.yaw_deg))<1.5 &&
        Math.abs(b.pitch_deg-a.pitch_deg-(p.pitch_deg-a.pitch_deg)*f)<1.5 && connected(venue,a,p))result.pop()
    }
    result.push(p)
  }
  return result
}

// Only the Studio free-walk view opts in. Recorded and scheduled routes keep their clock.
export function freeStride(){
  let vx=0,vy=0,phase=0,amplitude=0,brake=0,settle=0
  return {
    reset(){vx=vy=phase=amplitude=brake=settle=0},
    get phase(){return phase},
    get amplitude(){return amplitude},
    move(venue,p,dt,x,y){
      let distance=0
      for(let left=dt;left>1e-9;){
        const braking=!(x||y)
        if(!braking)brake=settle=0
        else if(!brake){
          brake=Math.hypot(vx,vy)/.11
          settle=amplitude/.17
        }
        const delta=Math.hypot(x-vx,y-vy)
        const rate=braking?brake:Math.hypot(x,y)/.28
        // Release uses a fixed deceleration so the last centimetres don't drift.
        const h=Math.min(left,.04,delta&&rate?delta/rate:Infinity)
        const f=delta?Math.min(1,h*rate/delta+1e-12):1
        const ax=p.x_m,ay=p.y_m
        slide(venue,p,ax+h*(vx+(x-vx)*f/2),ay+h*(vy+(y-vy)*f/2))
        if(f===1){vx=x;vy=y}
        else{vx+=(x-vx)*f;vy+=(y-vy)*f}
        if(p.x_m===ax)vx=0
        if(p.y_m===ay)vy=0
        const ds=Math.hypot(p.x_m-ax,p.y_m-ay),speed=ds/h
        const w=clamp((speed-.45)/1.55,0,1)
        const stepLen=.36+.46*w
        phase=(phase+Math.PI*ds/stepLen)%(2*Math.PI)
        const target=Math.min(1,speed/1.78)
        if(braking)amplitude=Math.max(0,amplitude-h*settle)
        else amplitude+=clamp(target-amplitude,-h/.17,h/.17)
        distance+=ds
        left-=h
      }
      return distance
    }
  }
}

export function editor(report,deliver,onDraft,live,stride){
  let venue,base,original,nodes=[],index=-1,projection,drag=false,player,recording=false
  let turnX=0,turnY=0,unsaved=false
  let elapsed=0,samples=[],events=[],turning=false,active=false
  let trail=[]
  const pressed=new Set(),plan=$('plan'),canvas=$('world')
  function fresh(title){
    return {schema_version:'tour_sim.route.v1',venue_id:venue.venue_id,route_id:'custom_'+crypto.randomUUID().slice(0,12),
      title,task_profile:{},crowd_agents:[],events:[],waypoints:[]}
  }
  function load(site,route,dirty=false){
    unsaved=dirty
    venue=site
    original=route?.route_id==='preview'?null:route
    base={...fresh('自定义路线'),task_profile:route?.task_profile||{},crowd_agents:route?.crowd_agents||[]}
    $('title').value=route?.title||base.title
    nodes=[]
    // Insert event points on their original seconds when opening a preset.
    if(route){
      if(route.route_id.startsWith('custom_'))base.route_id=route.route_id
      const times=new Set([...route.waypoints,...route.events].map(p=>p.t_s))
      const sorted=[...times].sort((a,b)=>a-b)
      for(const [i,t] of sorted.entries()){
        const a=route.waypoints.findLast(p=>p.t_s<=t),b=route.waypoints.find(p=>p.t_s>t)||a
        const f=b===a?0:(t-a.t_s)/(b.t_s-a.t_s)
        const tags=route.events.filter(e=>e.t_s===t).map(({t_s,...e})=>e)
        const {t_s,...p}=a
        for(const k of ['x_m','y_m','pitch_deg'])p[k]+=(b[k]-a[k])*f
        p.yaw_deg+=angle(a.yaw_deg,b.yaw_deg)*f
        nodes.push({...p,tags,hold:0,travel:sorted[i+1]-t||0})
      }
      // A terminal pose has no span of its own.
      nodes.at(-1).terminal=true
    }
    select(nodes.length-1)
  }
  let handles=[]
  function draw(){
    if(!venue||plan.hidden)return
    plan.width=plan.clientWidth*2;plan.height=plan.clientHeight*2
    projection=floorMap(plan,venue,50)
    const {xy,c,dot}=projection
    c.lineWidth=5;c.font='bold 21px system-ui';c.textAlign='center'
    const groups=[]
    nodes.forEach((n,i)=>{
      const [x,y]=xy(n.x_m,n.y_m)
      const group=groups.find(g=>Math.hypot(x-g.x,y-g.y)<37)
      if(group)group.ids.push(i)
      else groups.push({x,y,ids:[i]})
      const prev=nodes[i-1]
      if(prev){
        c.beginPath();c.moveTo(...xy(prev.x_m,prev.y_m));c.lineTo(...xy(n.x_m,n.y_m))
        c.strokeStyle=connected(venue,prev,n)?'#90f7cc':'#ff6262';c.stroke()
      }
    })
    handles=[]
    for(const {ids} of groups){
      const selected=ids.includes(index)
      const i=selected?index:ids[0],n=nodes[i]
      handles.push(i)
      dot(n.x_m,n.y_m,selected?19:15,selected?'white':n.tags.length?'#ffbf72':'#84dfc3')
      const [x,y]=xy(n.x_m,n.y_m)
      c.fillStyle='#112633';c.fillText(i+1,x,y,34)
      if(ids.length>1){
        c.fillStyle='#fff';c.fillText('×'+ids.length,x,y-31)
      }
    }
  }
  function draft(){
    const title=$('title').value.trim()
    if(!title)throw Error('请填写路线名称')
    // Preserve off-waypoint events and exact engine interpolation on an
    // unchanged import. Editor-only handles must not change a replay.
    if(original?.route_id.startsWith('custom_')&&original.waypoints.some((p,i,all)=>i&&!connected(venue,all[i-1],p)))
      throw Error('录制转角跨越障碍，请在地图补点调整')
    if(original)return {...original,route_id:base.route_id,title,events:pairedEvents(original.events)}
    return compile(venue,nodes,base,title)
  }
  function check(){
    let spec
    try{
      spec=draft()
      $('validation').textContent=clock(spec.duration_s)+' · '+spec.events.length+' 个事件'
    }catch(e){$('validation').textContent=e.message}
    if(unsaved)onDraft?.(spec)
    for(const id of ['save','download','runDraft'])$(id).disabled=!spec||(id==='runDraft'&&(recording||document.body.hasAttribute('data-running')))
    draw()
  }
  function select(i){
    index=i
    $('pointCount').textContent=(i+1)+' / '+nodes.length
    $('tag').textContent=i<0?'添加事件':'添加事件到 #'+(i+1)
    $('point').replaceChildren(...nodes.map((n,j)=>new Option('#'+(j+1)+'　'+round(n.x_m)+', '+round(n.y_m),j)))
    $('point').selectedIndex=i
    const p=nodes[i]
    $('fields').disabled=!p
    $('events').replaceChildren()
    if(p){
      $('gait').value=gaits[gaitIndex(p.gait)]
      $('hold').value=p.hold;$('yaw').value=round(p.yaw_deg);$('pitch').value=round(p.pitch_deg)
      p.tags.forEach((e,j)=>{
        const el=document.createElement('button')
        el.textContent=(e.text||e.kind)+(e.duration_s?' '+e.duration_s+'s':'')+' ×'
        el.onclick=()=>{
          unsaved=true;original=null
          p.tags.splice(j,1)
          if(e.kind==='turn_head'&&e.previous)Object.assign(p,e.previous)
          select(i)
        }
        $('events').append(el)
      })
    }
    check()
  }
  $('title').oninput=()=>{unsaved=true;check()}
  $('point').onchange=()=>select($('point').selectedIndex)
  $('reset').onclick=()=>{
    if(!unsaved||confirm('新建将替换未保存的草稿，继续？'))load(venue,null,true)
  }
  $('remove').onclick=()=>{unsaved=true;original=null;nodes.splice(index,1);if(index)nodes[index-1].travel=0;select(Math.min(index,nodes.length-1))}
  for(const id of ['gait','yaw','pitch','hold'])$(id).oninput=()=>{
    const p=nodes[index]
    unsaved=true;original=null
    if(id==='gait'){
      p.gait=$('gait').value;p.travel=0
      if(p.gait==='STOPPED'&&!p.hold)$('hold').value=4
    }
    p.hold=Number($('hold').value);p.yaw_deg=Number($('yaw').value);p.pitch_deg=Number($('pitch').value)
    check()
  }
  $('event').onchange=()=>{
    const seconds={unworn:10,background:10,cxr_ble_suspend:20,network_disconnect:8,crowd_shuffle:6,detour_outside:30}[$('event').value]
    $('questionFields').hidden=$('event').value!=='user_question'
    $('durationField').hidden=!seconds
    $('eventDuration').min=$('event').value==='crowd_shuffle'?3:1
    if(seconds)$('eventDuration').value=seconds
  }
  $('tag').onclick=()=>{
    if(!$('durationField').hidden&&!$('eventDuration').checkValidity())return report('请检查事件时长')

    unsaved=true;original=null
    const tag=action($('event').value,$('question').value,$('withPhoto').checked),p=nodes[index]
    if(tag.kind==='turn_head'){
      tag.previous={yaw_deg:p.yaw_deg,pitch_deg:p.pitch_deg,facing:p.facing,hold:p.hold}
      p.yaw_deg=(p.yaw_deg+180)%360;p.pitch_deg=0;p.facing='背对坑';p.hold=Math.max(2,p.hold)
      Object.assign(tag,{yaw_deg:p.yaw_deg,pitch_deg:0,duration_s:p.hold})
    }
    if(!$('durationField').hidden)tag.duration_s=Number($('eventDuration').value)
    if(['crowd_shuffle','detour_outside'].includes(tag.kind))tag.expand=true
    p.tags.push(tag);select(index)
  }
  const position=e=>projection.world(e.offsetX*2,e.offsetY*2).map(round)
  plan.onpointerdown=e=>{
    const [x_m,y_m]=position(e)
    const hit=n=>n&&Math.hypot(...projection.xy(n.x_m,n.y_m).map((v,j)=>v-2*[e.offsetX,e.offsetY][j]))<23
    const i=handles.findLast(j=>hit(nodes[j]))??-1
    if(e.button===2||e.ctrlKey){
      // The static editor hint covers blank space. Opening a status bar here
      // would move the canvas under the pointer before the next click.
      if(i<0)return
      select(i)
      $('tag').focus()
      return
    }
    if(e.button!==0)return
    if(i>=0) select(i)
    else if(walkable(venue,x_m,y_m)){
      unsaved=true;original=null
      nodes.push({x_m,y_m,yaw_deg:180,pitch_deg:-9,gait:'NORMAL_WALK',crowd_density:.2,facing:'沿线',note:'',tags:[],hold:0})
      select(nodes.length-1)
    }else return report('请在浅色通道上添加航点')
    drag=true;plan.setPointerCapture(e.pointerId)
  }
  plan.oncontextmenu=e=>e.preventDefault()
  plan.onpointermove=e=>{
    if(!drag)return
    const [x_m,y_m]=position(e)
    if(!walkable(venue,x_m,y_m))return
    unsaved=true;original=null
    Object.assign(nodes[index],{x_m,y_m,travel:0})
    if(index)nodes[index-1].travel=0
    check()
  }
  plan.onlostpointercapture=()=>{drag=false;select(index)}
  canvas.onpointerdown=e=>{if(active){turning=true;canvas.setPointerCapture(e.pointerId)}}
  canvas.onlostpointercapture=()=>turning=false
  canvas.onpointermove=e=>{
    if(active&&(turning||document.pointerLockElement===canvas)){
      turnX+=e.movementX*.21
      turnY-=e.movementY*.17
    }
  }
  $('lock').onclick=()=>{
    $('lock').blur()
    canvas.requestPointerLock()
  }
  const typing=()=>document.querySelector('dialog[open]')||document.activeElement?.matches('input:not([type=checkbox]):not([type=range]),textarea,[contenteditable=true]')
  function releaseKeys(){
    pressed.clear()
    stride?.reset()
  }
  $('pace').onchange=()=>$('pace').blur()
  window.addEventListener('blur',releaseKeys)
  window.addEventListener('focusin',()=>{if(active&&typing())releaseKeys()})
  window.addEventListener('keyup',e=>{
    if(!active)return
    if(e.isComposing||typing())return releaseKeys()
    if(!e.shiftKey){pressed.delete('ShiftLeft');pressed.delete('ShiftRight')}
    pressed.delete(e.code)
  })
  function closeQuestion(){
    $('utterance').blur()
    $('utterance').value=''
  }
  $('utterance').onkeydown=e=>{
    if(e.code==='Escape'&&!e.isComposing)closeQuestion()
  }
  $('dismiss').onclick=closeQuestion
  $('ask').onsubmit=e=>{
    e.preventDefault()
    const text=$('utterance').value.trim()
    if(!text)return report('请输入问题')
    if(live?.active){
      if(live.enqueue({...action('user_question',text,$('askPhoto').checked),draft:text})){
        $('askPhoto').checked=false
        closeQuestion()
      }
      return
    }
    if(!recording)return report('请先开始导览，或开始录制路线')
    if(!addEvent(action('user_question',text,false)))return
    closeQuestion()
    report('已记录提问 · '+clock(elapsed))
  }
  function addEvent(tag){
    const t_s=Math.floor(elapsed)
    if(tag.kind.startsWith('user_')&&events.some(e=>e.t_s===t_s&&e.kind.startsWith('user_'))){
      report('本秒已有语音，下一秒再记录')
      return false
    }
    events.push({t_s,...tag})
    return true
  }
  window.addEventListener('keydown',e=>{
    if(!active)return
    if(e.isComposing||typing())return releaseKeys()
    if(e.ctrlKey||e.metaKey||e.altKey)return
    if(e.code==='Space'&&document.activeElement?.matches('input[type=checkbox],button,select'))return
    if(e.code.startsWith('Arrow')&&document.activeElement?.matches('#noiseVolume,#spoken,#thoughtLog,#actionLog'))return
    const blur=/^(Key[WASDQEVCPTX]|Digit[1-4]|Arrow)/.test(e.code)&&['SELECT','BUTTON'].includes(document.activeElement?.tagName)
    if(blur)document.activeElement.blur()
    if(blur||e.code.startsWith('Arrow'))e.preventDefault()
    if(e.repeat)return
    if(/^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(e.code))live?.takeOver?.()
    if(e.code==='KeyC')$('pace').selectedIndex=Math.max(0,$('pace').selectedIndex-1)
    if(e.code==='KeyR'&&$('perspective').value==='arc'){
      live.expand()
      return
    }
    if(live?.active&&['Space','KeyB'].includes(e.code)){
      e.preventDefault()
      return live.interrupt()
    }
    if(e.shiftKey&&!e.code.startsWith('Shift'))pressed.add('ShiftLeft')
    pressed.add(e.code)
    if(!recording&&!live?.active)return
    if(e.code==='KeyV')e.preventDefault()
    mark(e.code,e.shiftKey)
  })
  $('quick').onclick=$('markers').onclick=e=>{
    e.target.blur()
    const {code,long}=e.target.dataset
    if(!code)return
    if(recording||live?.active)mark(code,long!==undefined)
    else report('请先开始导览')
  }
  function mark(code,long){
    if(code==='KeyV'){
      releaseKeys()
      if(document.pointerLockElement)document.exitPointerLock()
      $('setupDialog').close()
      $('utterance').focus()
      return
    }
    if(code==='KeyT'){
      if(live?.active)return
      const seconds=long?120:30
      // injectStop replaces the last sample. Preserve a necessary corner
      // before starting the dwell, just as in the movement sampler.
      if(samples.length>1&&!connected(venue,samples.at(-2),player)){
        samples.push(sample(samples.length))
        elapsed=samples.length-1
      }
      injectStop(samples,sample(samples.length),seconds)
      elapsed+=seconds
      report('已注入停留 '+seconds+' 秒')
      return
    }
    const en=typeof window!=='undefined'&&window.EVOREALM_LANG==='en'
    const label=(en?{KeyP:'photo_capture',KeyX:'network_disconnect',Digit1:'Keep it brief',Digit2:'More detailed',Digit3:'Quiet please',Digit4:'Continue'}:
      {KeyP:'photo_capture',KeyX:'network_disconnect',Digit1:'简短点',Digit2:'后面讲详细点',Digit3:'安静',Digit4:'继续讲吧'})[code]
    if(!label)return
    if(live?.active)return live.enqueue(action(label,'',false))
    if(!addEvent(action(label,'',false)))return
    const name={photo_capture:'拍照',network_disconnect:'断连'}[label]||label
    report('已记录 '+name+' · '+clock(elapsed))
  }
  function sample(t){
    const {x_m,y_m,yaw_deg,pitch_deg,gait,crowd_density,facing,note}=player
    return {t_s:t,x_m,y_m,yaw_deg,pitch_deg,gait,crowd_density,facing,note}
  }
  $('record').onclick=()=>record(false)
  $('direct').onclick=()=>record(true)
  function record(direct){
    $(direct?'direct':'record').blur()
    if($('utterance').value.trim())return report('请先处理输入框中的文字')
    if(!recording&&unsaved&&nodes.length&&!confirm('录制完成会替换未保存的路线，继续录制？'))return
    stride?.reset()
    recording=!recording
    $('ask').querySelector('button').textContent=recording?'记录':'发送'
    $('chariot').disabled=recording
    $('autoTest').disabled=$('liveStart').disabled=recording||!!live?.batchBusy
    $('eastPlaza').disabled=$('westExit').disabled=recording
    $('direct').hidden=$('markers').hidden=!recording
    $('venue').disabled=$('route').disabled=recording
    $('runDraft').disabled=recording||document.body.hasAttribute('data-running')
    $('random').disabled=recording
    $('record').textContent=recording?'停止并进入编排':'开始录制'
    if(recording){
      if(stride&&venue.venue_id==='pit1')report('录制中 · 跑步限为快走 1.78 m/s，保证自动驾驶可复跑')
      elapsed=0;events=[];samples=[sample(0)]
    }else{
      const duration_s=events.reduce((end,e)=>Math.max(end,e.t_s+(e.duration_s||1)),samples.length)
      if(duration_s>samples.length)samples.push({...sample(samples.length),gait:'STOPPED'})
      samples.push({...sample(duration_s),gait:'STOPPED'})
      const waypoints=compress(venue,samples,events)
      const route={...fresh('实走 '+clock(duration_s)),events,waypoints,duration_s}
      deliver(route,direct)
    }
  }
  function step(dt,target){
    dt=clamp(dt,0,.2)
    const left=pressed.has('ArrowLeft')||pressed.has('KeyQ')
    const right=pressed.has('ArrowRight')||pressed.has('KeyE')
    turnX+=(Number(right)-Number(left))*dt*88
    if(target){
      turnX=angle(player.yaw_deg,target.yaw_deg)
      turnY=target.pitch_deg-player.pitch_deg
      player.crowd_density=target.crowd_density
    }
    const limit=Math.max(1,Math.hypot(turnX,turnY)/(Math.max(dt,1e-9)*180))
    player.yaw_deg=(player.yaw_deg+turnX/limit+360)%360
    player.pitch_deg=clamp(player.pitch_deg+turnY/limit,-78,72)
    if(target)turnX=turnY=0
    else{turnX-=turnX/limit;turnY-=turnY/limit}
    const sprint=$('runToggle').checked||pressed.has('ShiftLeft')||pressed.has('ShiftRight')
    const pace=$('pace').selectedIndex
    const free=stride&&venue.venue_id==='pit1'&&!target&&!recording
    const speed=target?clamp(target.speed_mps,0,1.78*1.8):
      sprint?(free?freeSpeeds[3]:speeds[3]):freeSpeeds[pace]
    let x,y,travel
    if(target){
      const fraction=Math.min(1,speed*dt/Math.max(1e-9,dist(player,target)))
      x=player.x_m+(target.x_m-player.x_m)*fraction
      y=player.y_m+(target.y_m-player.y_m)*fraction
    }else{
      const f=Number(pressed.has('KeyW')||pressed.has('ArrowUp'))-Number(pressed.has('KeyS')||pressed.has('ArrowDown'))
      const side=Number(pressed.has('KeyD'))-Number(pressed.has('KeyA'))
      const a=player.yaw_deg*Math.PI/180
      const scale=speed/Math.max(1,Math.hypot(f,side))
      x=scale*(Math.cos(a)*f-Math.sin(a)*side)
      y=scale*(Math.sin(a)*f+Math.cos(a)*side)
      if(!free){x=player.x_m+dt*x;y=player.y_m+dt*y}
    }
    const previous=recording?sample(samples.length):null
    const prevX=player.x_m,prevY=player.y_m
    if(free)travel=stride.move(venue,player,dt,x,y)
    else slide(venue,player,x,y)
    const actualDist=travel??Math.hypot(player.x_m-prevX,player.y_m-prevY)
    const moved=actualDist>1e-8
    const actualSpeed=dt>1e-4?Math.min(free?freeSpeeds[3]:speed,actualDist/dt):0
    player.gait=gaits[actualDist<=1e-4?0:actualSpeed<.85?1:actualSpeed<1.5?2:3]
    player.true_speed_mps=actualSpeed
    player.running=free?actualSpeed>1.5:actualSpeed>=1.5&&sprint&&!recording
    if(moved&&(dist(trail.at(-1),player)>.25||!connected(venue,trail.at(-1),player)))trail.push(sample(trail.length))
    if(recording){
      // Integer-second RouteSpec cannot represent a sub-second corner.
      // Retain the last safe pose and shift subsequent events together.
      if(moved&&!connected(venue,samples.at(-1),player)){
        samples.push(previous)
        elapsed=samples.length-1
      }
      elapsed+=dt
      if(elapsed>=samples.length)samples.push(sample(samples.length))
      $('elapsed').textContent=clock(elapsed)+' · '+events.length+' 事件'
    }
    return player
  }
  return {load,draw,draft,step,check,get trail(){return trail},get count(){return nodes.length},get empty(){return !nodes.length},get dirty(){return unsaved},get recording(){return recording},walk(on,p,facing){
    active=on;releaseKeys()
    turnX=turnY=0
    turning=false
    if(on){
      player=walkStart(p,facing)
      ;[player.x_m,player.y_m]=project(venue,p.x_m,p.y_m)
      player.motion=undefined
      trail=[sample(0)]
      $('elapsed').textContent=''
      return player
    }
    else if(document.pointerLockElement===canvas)document.exitPointerLock()
  }}
}

export function walkStart(p,facing=p.facing??'沿线'){
  return {...p,facing,note:p.note??'',crowd_density:Number.isFinite(p.crowd_density)?p.crowd_density:.2,gait:'STOPPED',true_speed_mps:0}
}
export function injectStop(samples,p,seconds){
  const stationary={...p,gait:'STOPPED'}
  // Quantize the start to the current route second and keep both ends
  // of the dwell, even when the wearer resumes immediately afterwards.
  samples[samples.length-1]={...stationary,t_s:samples.length-1}
  for(let i=0;i<seconds;i++)samples.push({...stationary,t_s:samples.length})
}
