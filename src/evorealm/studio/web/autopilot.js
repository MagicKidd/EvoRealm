import {angle,clamp,clock,pose,traceIndex} from './fpv_player.js'
import {connected,walkable} from './collision.js'
import {isActivation} from './twin.js'

export const unsupported=new Set(['tts_failure','tts_subtitle_fallback','packet_drop','terminal_drop','cxr_ble_suspend'])
const distance=(a,b)=>Math.hypot(a.x_m-b.x_m,a.y_m-b.y_m)
const inside=(p,z)=>{
  const [l,n,r,s]=z.bounds
  return p.x_m>=l&&p.x_m<=r&&p.y_m>=n&&p.y_m<=s
}
export const eastPlaza={x_m:274,y_m:36,yaw_deg:180,pitch_deg:-3,crowd_density:.2}
export function hardwareRenderer(gl,allowSoftware=false){
  if(!gl||gl.isContextLost())throw Error('图形上下文尚未就绪')
  const info=gl.getExtension('WEBGL_debug_renderer_info')
  const name=info&&gl.getParameter(info.UNMASKED_RENDERER_WEBGL)||gl.getParameter(gl.RENDERER)
  if(!name||(!allowSoftware&&/swiftshader|llvmpipe|software/i.test(name)))
    throw Error('自动测试需要硬件加速，请启用浏览器图形加速后重试')
  return name
}

// A photo marker paired with a question is sent once, on the question.
export function taggedEvent(e,events){
  if(e.kind!=='user_question'||!e.with_photo||e.photo_tag||e.when)return e
  const tag=events.find(p=>p.kind==='photo_capture'&&!p.when&&p.t_s===e.t_s)?.photo_tag
  return tag?{...e,photo_tag:tag}:e
}

export function pathFor(venue,route,approach){
  const first=route.waypoints[0],last=route.waypoints.at(-1)
  const pit=venue.venue_id==='pit1'&&venue.zones.some(z=>z.id==='east_plaza')
  const inbound=[first],outbound=[]
  if(pit&&approach&&venue.zones.some(z=>z.is_target_area&&inside(first,z))){
    inbound.unshift(eastPlaza,{...eastPlaza,x_m:261},{...eastPlaza,x_m:256})
  }
  if(pit&&venue.zones.some(z=>z.id==='outside'&&inside(last,z))){
    outbound.push({...eastPlaza,x_m:4},{...eastPlaza,x_m:0},{...eastPlaza,x_m:-12})
  }
  for(const path of [inbound,route.waypoints,[last,...outbound]]){
    if(!walkable(venue,path[0].x_m,path[0].y_m)||path.some((p,i)=>i&&!connected(venue,path[i-1],p)))
      throw Error('路线有无法通行的路段，请检查航点或取消从东门走入')
  }
  return {inbound,outbound}
}

// Derive a temporary suffix for ordinary routes. Frozen cases already start
// where the author specified and must never be rewritten.
export function midVisit(venue,route){
  const start=route.waypoints.find(p=>venue.zones.some(z=>z.is_target_area&&z.id!=='east'&&inside(p,z)))
  if(!start||start.t_s>=route.duration_s)throw Error('这条路线没有可戴镜的内区航点，请选择经过廊道或修复区的路线')
  if(!start.t_s)return route
  const shift=p=>Number.isFinite(p.t_s)?{...p,t_s:p.t_s-start.t_s}:p
  const suffix=rows=>rows.filter(p=>p.t_s>=start.t_s).map(shift)
  return {...route,title:route.title+' · 中途戴镜',duration_s:route.duration_s-start.t_s,
    waypoints:suffix(route.waypoints),events:suffix(route.events),
    crowd_agents:route.crowd_agents.map(agent=>{
      const copy={...shift(agent)}
      for(const key of ['waypoints','path'])if(agent[key])copy[key]=agent[key].map(shift)
      return copy
    })}
}

function smoothstep(x){
  x=clamp(x,0,1)
  return x*x*(3-2*x)
}

function naturalHead(route,config){
  const seed=config.head_seed??route.task_profile?.head_seed??config.seed??Math.random()
  let state=0
  for(const ch of [route.title,route.duration_s,seed].join('|'))state=Math.imul(state^ch.charCodeAt(0),16777619)
  const random=()=>((state=Math.imul(state,1664525)+1013904223)>>>0)/4294967296
  const guards=route.events.filter(e=>e.kind==='turn_head').map(e=>[e.t_s-.8,e.t_s+(e.duration_s??1)+1.5])
  let start=0,next=0,sweep=0,yaw=0,pitch=0,lastYaw=0,lastPitch=0
  let untilWide=3+Math.floor(random()*2),recenter=false
  return (t,ideal,player)=>{
    const walking=player.true_speed_mps>=.05||ideal.true_speed_mps>=.05
    // Route time drives both timer and animation ticks. Hold the exact target
    // between sweeps so the IMU can settle for a continuous 600 ms.
    while(t>=next){
      start=next
      sweep=1+random()
      next=start+sweep+3.5+3.5*random()
      lastYaw=yaw;lastPitch=pitch
      const wide=!walking&&--untilWide===0
      if(wide)untilWide=3+Math.floor(random()*2)
      const range=walking?15:recenter?10:24
      yaw=wide?(random()<.5?-1:1)*(24+12*random()):(2*random()-1)*range
      pitch=walking?10*random()-5:13*random()-6
      recenter=wide
    }
    // Narrow before stepping off. Keep the narrower target after stopping
    // until the next sweep, rather than snapping back to an earlier fixation.
    const i=traceIndex(route.waypoints,t),a=route.waypoints[i+1],b=route.waypoints[i+2]
    const leaving=b&&distance(a,b)>=.05*(b.t_s-a.t_s)
    const narrow=walking?1:leaving?smoothstep(1+t-a.t_s):0
    const limit=(value,max)=>value+narrow*(clamp(value,-max,max)-value)
    const f=smoothstep((t-start)/sweep)
    const dy=(1-f)*limit(lastYaw,15)+f*limit(yaw,15)
    const dp=(1-f)*limit(lastPitch,5)+f*limit(pitch,5)
    if(walking){
      lastYaw=limit(lastYaw,15);yaw=limit(yaw,15)
      lastPitch=limit(lastPitch,5);pitch=limit(pitch,5)
    }
    // Fade outside each protected interval, including overlapping turns.
    let gap=route.duration_s-t
    for(const [from,to] of guards)gap=Math.min(gap,Math.max(from-t,t-to))
    const weight=smoothstep(gap/1.2)
    ideal.yaw_deg+=weight*dy
    ideal.pitch_deg=clamp(ideal.pitch_deg+weight*dp,-78,72)
  }
}

// Both the animation loop and a wall-clock timer call advance. Neither owns a second pose.
export function autopilot({route,venue,config,allow_live_inject=false,path,player,step,read,dispatch,progress,stop,report,wake,
  now=()=>performance.now()/1000}){
  let routeStartedAt=null,degraded=false
  let phase='CONNECT',since=now(),last=since,zero=null,connectedAt=null,takeover=null
  let hiddenAt=null,hiddenMs=0,lostAt=null,deviation=0,heartbeat=-Infinity
  let opening=null,accepted=false,ended=false,cursor=1,approach=1,exit=0,settled=null
  let nextVoice=0,finishAt=null,directorSeen=false,quietSince=null
  const isTwin=['demo','custom_ws'].includes(config.target)
  const awaitActivation=isTwin&&config.commandless_start!==false
  const continuous=awaitActivation&&config.wait_for_activation!==true
  let unactivatedUntil=0
  let commission=0,tourMessage=null,finished=0,gapSince=null
  const requests=new Set(),triggerTimes=new Map()
  const early=new Map(),restore=new Map(),points=route.waypoints
  const look=config.natural_head===false?null:naturalHead(route,config)
  const command=route.task_profile?.start_command?.trim()||
    '开始导览'+Math.max(1,Math.round(route.duration_s/60))+'分钟'
  const ledger=route.events.map(({kind,t_s},index)=>({index,kind,planned_s:t_s,actual_s:null,
    requestId:null,status:unsupported.has(kind)?'unsupported':null}))
  // The editor records a matching photo marker for a question with an attached frame.
  const attached=new Map(route.events.flatMap((e,i)=>!e.when&&e.kind==='user_question'&&e.with_photo?[[e.t_s,i]]:[]))
  let routeClockT=0,clockAt=0,delay=0
  const overrides={}
  const routeTime=()=>routeClockT
  function tickRoute(time){
    if(phase!=='ROUTE'||time<=clockAt)return
    // Integrate only the overlap when a pause or a pace change ends between frames.
    const from=Math.max(clockAt,Math.min(time,overrides.pause_here?.until??clockAt))
    const pace=overrides.pace_scale
    const scaled=pace?Math.max(0,Math.min(time,pace.until)-from):0
    delay+=from-clockAt+scaled*Math.max(0,1-(pace?.scale??1))
    routeClockT=Math.min(route.duration_s,routeClockT+(time-from-scaled)+scaled*(pace?.scale??1))
    clockAt=time
    for(const [kind,o] of Object.entries(overrides))if(o.until<=time)delete overrides[kind]
  }
  function inject({kind,params,inject_id}){
    if(!active()||phase!=='ROUTE')return '当前不在自动行走阶段'
    const time=now()
    tickRoute(time)
    const o={...params,inject_id,until:time+params.duration_s}
    if(kind==='pause_here'||kind==='pace_scale'){
      // Reserve only the non-overlapping remainder, including a replacement override.
      const pauseEnd=kind==='pause_here'?o.until:overrides.pause_here?.until??time
      const pace=kind==='pace_scale'?o:overrides.pace_scale
      const slow=pace?Math.max(0,pace.until-pauseEnd)*Math.max(0,1-pace.scale):0
      if(delay+pauseEnd-time+slow>120+1e-6)return '本场累计暂停和慢走延迟上限为 120 秒'
    }
    if(kind==='turn_head')o.yaw_deg=params.yaw_deg??player.yaw_deg+params.yaw_delta_deg
    overrides[kind]=o
    sync()
    return ''
  }
  const active=()=>takeover===null&&phase!=='SAVE'
  function detail(){
    if(phase==='APPROACH')return '从东门外走入中…'
    if(phase==='READY'&&awaitActivation)return '等待停稳与到位信号…'
    if(phase==='READY')return path.inbound.length>1?'已上高台，等待定位稳定…':'等待定位稳定…'
    if(phase==='START'&&continuous)return '即将沿路线行走'
    if(phase==='START')return awaitActivation?'等待到位开团…':'等待导览开场…'
    if(phase==='CLOSING')return path.outbound[exit]?'走出西门中…':'收尾等待中…'
    if(phase==='SAVE')return '正在保存回放…'
    if(phase!=='ROUTE')return ''
    const t=routeTime(),i=Math.max(0,traceIndex(points,t)),current=points[i]
    const label=current.note==='crowd_wall'?'人墙堵停':current.note
    const total='（'+clock(t)+'/'+clock(route.duration_s)+'）'
    if(player.true_speed_mps<.05){
      const nextIdx=points.findIndex((p,j)=>j>i&&distance(p,current)>.25)
      const rem=Math.ceil((nextIdx>0?points[nextIdx-1].t_s:route.duration_s)-t)
      if(rem>(nextIdx<0?0:2))return '按剧本停留 · '+(label||'观景')+' · 剩 '+clock(rem)+total
    }
    return '自动行走'+(label?' · '+label:'')+total
  }
  function sync(events=[]){
    heartbeat=now()
    const active_overrides=Object.fromEntries(Object.entries(overrides).map(([k,{until,...o}])=>
      [k,{...o,remaining_s:Math.max(0,until-heartbeat)}]))
    progress({phase,detail:detail(),events,route_started_at_s:routeStartedAt,route_t_s:routeTime(),active_overrides,
      unactivated_until_s:awaitActivation?(accepted?unactivatedUntil:routeTime()):null,
      visual_degraded:degraded,hidden:hiddenAt!==null,webgl_lost:lostAt!==null,
      hidden_ms:Math.round(hiddenMs+(hiddenAt===null?0:(heartbeat-hiddenAt)*1000)),
      max_path_deviation_m:deviation,takeover_at_s:takeover})
  }
  function enter(state){
    phase=state;since=now()
    if(state!=='ROUTE')for(const k of Object.keys(overrides))delete overrides[k]
    if(state==='ROUTE'){
      zero=clockAt=since
      routeStartedAt=read().session??since-connectedAt
    }
    sync()
  }
  function mark(row,status,reason='',rid=null){
    if(row.status&&row.status!=='pending')return
    row.status=status;row.reason=reason;row.requestId=rid
    if(status==='pending'||status==='executed')row.actual_s??=zero===null?0:now()-zero
    sync([row])
    if(attached.get(row.planned_s)===row.index){
      const shot=ledger.find(r=>r.kind==='photo_capture'&&!route.events[r.index].when&&r.planned_s===row.planned_s)
      if(shot)mark(shot,status,reason,rid)
    }
  }
  function recover(force=false){
    for(const [kind,until] of restore)if(force||now()>=until){
      dispatch({kind,value:false,source:'auto_system'})
      restore.delete(kind)
    }
  }
  function finalize(reason){
    recover(true)
    for(const row of ledger){
      if(!row.status){
        const reached=zero!==null&&row.planned_s<=routeTime()
        const uncovered=isTwin&&(!reached||route.events[row.index].when)
        mark(row,uncovered?'not_covered':reason==='takeover'&&config.scene_version?'skipped':'missed',reason)
      }
      // The server drains in-flight jobs before it decides whether a receipt is missing.
      else if(row.status==='pending')Object.assign(row,{status:'failed',reason:'no_receipt'})
    }
  }
  function save(reason){
    if(!active())return
    finalize(reason)
    enter('SAVE')
    stop(reason)
  }
  function takeOver(){
    if(!active())return
    player.note='';player.facing='沿线'
    if(venue.venue_id==='pit1')player.crowd_density=.46
    takeover=read().session??now()-(connectedAt??since)
    zero??=now()
    finalize('takeover')
    sync()
  }
  function visibility(hidden){
    if(hidden&&hiddenAt===null)hiddenAt=now()
    if(!hidden&&hiddenAt!==null){
      hiddenMs+=(now()-hiddenAt)*1000;hiddenAt=null
      report('页面已恢复，切到后台的时长已记录在体检表')
    }
    sync()
  }
  function context(lost){
    lostAt=lost?(lostAt??now()):null
    sync()
  }
  function receive(m){
    if(!active())return
    if(m.type==='director'){
      if(m.stage||m.ended!=null||m.director_calls!=null)directorSeen=true
      if(awaitActivation&&isActivation(m)){
        if(!accepted){
          tickRoute(now())
          unactivatedUntil=routeTime()
        }
        accepted=true;ended=false;commission=0
        sync()
      }
      if(accepted&&Number.isFinite(m.commission_s))commission=m.commission_s
      if(m.ended&&(!awaitActivation||accepted))ended=true
    }
    if(isTwin){
      const frame=m.type==='wire'&&m.data.direction==='down'?m.data.frame:null
      const rid=m.type==='twin'&&m.event==='get_frame'?m.request_id:
        frame?.type==='device.get_frame'?frame.payload?.requestId:null
      if(rid&&!requests.has(rid)){
        requests.add(rid)
        for(const [i,e] of route.events.entries())if(e.when?.on_get_frame===requests.size){
          const ms=e.when.offset_ms??0
          triggerTimes.set(i,now()+ms/1000)
          wake?.(ms)
        }
      }
      if(m.type==='presentation.command'){
        gapSince=null
        tourMessage=m.expert==='tour'?m.messageId:null
      }
      if(m.type==='audio.clear'&&tourMessage&&m.messageId===tourMessage){
        tourMessage=null
        if(m.reason==='finished'){finished++;gapSince=now()}
      }
    }
    if(phase==='START'&&!awaitActivation){
      if(m.key==='opening'&&m.type==='warning')return save('start_failed')
      if(m.key==='opening'&&m.type==='sent')opening=m.requestId
      // A local send is not an Agent acceptance. The wire can beat the local sent receipt.
      const f=m.type==='wire'&&m.data.direction==='down'?m.data.frame:null
      const rid=f?.payload?.requestId
      if(rid&&early.get(rid)!==false){
        if(['task.failed','task.cancelled','task.expired','error'].includes(f.type))early.set(rid,false)
        if(f.type==='task.completed')early.set(rid,true)
        if(f.type==='presentation.command'){
          const text=f.payload.text||''
          early.set(rid,!(/(?:无法|不能|未能|暂不支持|未开启|开启失败)/.test(text)&&/导览/.test(text)))
        }
      }
      if(opening&&early.has(opening)){
        if(!early.get(opening))return save('start_failed')
        accepted=true
      }
    }
    if(m.type==='acoustic'&&m.event?.scripted){
      const e=m.event,row=ledger.find(r=>e.key==='pilot:'+r.index)
      if(row?.kind==='ambient_bleed'&&row.status==='pending')
        mark(row,e.status==='sent'?'executed':e.status,e.detail,e.requestId)
      return
    }
    if(!m.key?.startsWith('pilot:'))return
    const row=ledger[Number(m.key.slice(6))]
    if(!row||row.status!=='pending'||row.kind==='ambient_bleed')return
    if(m.type==='warning'||m.status==='failed'||(m.type==='stopped'&&!m.active))
      mark(row,'failed',m.reason||m.error||'未生效')
    else if(['device','sent','stopped'].includes(m.type)||m.status==='delivered'||m.type==='network.applied')
      mark(row,'executed','',m.requestId)
  }
  const waitingForSend=new Set()
  function triggerAge(when,index,state){
    if(when.on_get_frame)return now()-(triggerTimes.get(index)??Infinity)
    if(when.on_speech_end){
      if(finished!==when.on_speech_end||gapSince===null||state.busy||state.thinking)return -Infinity
      return now()-gapSince-(when.offset_s??0)
    }
    if(!state.tourPlaying)return -Infinity
    if(when.after_speech_s!=null)return state.speechSeconds-when.after_speech_s
    const [lo,hi]=when.tour_remaining_window_s
    return state.tourRemaining>=lo&&state.tourRemaining<=hi?0:-Infinity
  }
  function schedule(t,state,ideal){
    let sending=state.sending
    for(const row of ledger){
      const {kind,index,planned_s}=row,e=route.events[index]
      if(row.status||!ideal&&!e.when?.on_get_frame)continue
      const age=e.when?triggerAge(e.when,index,state):t-planned_s
      if(age<0)continue
      const duration=e.duration_s??1
      if(['turn_head','crowd_shuffle','detour_outside'].includes(kind)){
        const targetDensity=config.density??e.crowd_density??ideal.crowd_density
        const hit=kind==='detour_outside'?venue.zones.some(z=>!z.is_target_area&&inside(player,z)):
          kind==='turn_head'?Math.abs(angle(player.yaw_deg,e.yaw_deg??player.yaw_deg))<3&&
            Math.abs(player.pitch_deg-(e.pitch_deg??player.pitch_deg))<3:
          Math.abs(player.crowd_density-targetDensity)<.05&&
            (config.density!=null||e.crowd_density!=null||player.crowd_density>=.5)
        if(hit)mark(row,'executed')
        else if(kind==='turn_head'?age>duration+1:age>=duration)mark(row,'missed','未观测到目标状态')
        continue
      }
      const photo=kind==='photo_capture',voice=['user_question','user_command','remaining_time'].includes(kind)
      if(photo&&!e.when&&attached.has(planned_s))continue
      if(kind==='user_command'&&(e.text.trim()===command||/^开始导览(\d+分钟)?$/.test(e.text.trim()))){
        mark(row,'missed','开场由自动测试统一处理')
        continue
      }
      const bleed=kind==='ambient_bleed'
      const previous=route.events[index-1]
      const followup=kind==='user_question'&&previous?.kind==='user_question'&&!previous.when&&previous.with_photo&&planned_s-previous.t_s<=5
      const replay=kind==='gps_stale_replay'
      if(replay&&(!state.online||ledger.some(r=>r.kind==='network_disconnect'&&r.status==='pending')))continue
      // A late collision can't exercise the requested camera race. GPS explicitly waits through reconnection.
      const window=e.when?.on_get_frame?0.25:e.when?1:
        e.after_speech_s||e.min_remaining_s?120+(e.after_speech_s||0):
        e.during_startup?30:photo?12:followup?15:5
      if(!replay&&age>window){mark(row,'missed','触发窗口已过');continue}
      if(e.during_startup&&!state.starting)continue
      if(e.after_speech_s&&(state.speechSeconds==null||state.speechSeconds<e.after_speech_s||
        state.speechSeconds>=e.after_speech_s+1&&!waitingForSend.has(index)))continue
      if(bleed&&e.after_speech_s&&state.tourPlaying===false)continue
      if(e.min_remaining_s&&!(state.tourRemaining>=e.min_remaining_s))continue
      if((voice||photo||bleed||kind==='network_disconnect')&&!state.online)continue
      if(bleed&&sending){waitingForSend.add(index);continue}
      if(voice&&(sending||t<nextVoice))continue
      if(photo&&(state.uploading&&!isTwin||state.blocked||ledger.some(r=>r.kind===kind&&r.status==='pending')))continue
      const action={...taggedEvent(e,route.events),key:'pilot:'+index}
      if(bleed)action.scripted=true
      if(kind==='user_question'&&e.asr_profile)action.event_index=index
      if(kind==='remaining_time')Object.assign(action,{kind:'user_question',text:'导览还剩多久'})
      const device=kind==='unworn'||kind==='background'
      if(device)action.value=true
      mark(row,'pending')
      if(!dispatch(action)){mark(row,'failed','未发出');continue}
      if(device&&e.duration_s)restore.set(kind,Math.max(restore.get(kind)||0,now()+duration))
      if(voice||bleed)sending=true
      if(voice)nextVoice=t+1
    }
  }
  function advance(){
    const time=now(),dt=time-last
    if(!active())return player
    tickRoute(time)
    if(time-heartbeat>=1)sync()
    const state=read()
    if(lostAt!==null&&time-lostAt>=15){save('webgl_lost');return player}
    if(config.scene_version&&connectedAt!=null&&['APPROACH','READY'].includes(phase)&&time-connectedAt>=55){
      save('ready_timeout');return player
    }
    // Leave room to report auto_start_missed before the runner's 60s START watchdog.
    if(time-since>({CONNECT:config.background?120:60,APPROACH:300,READY:60,START:awaitActivation?55:60}[phase]??Infinity)){
      save(phase==='READY'?'ready_timeout':phase==='START'&&awaitActivation?'auto_start_missed':'watchdog_timeout');return player
    }
    if(dt<.001)return player
    last=time
    if(phase==='CONNECT'){
      if(!state.online)return player
      connectedAt=time
      enter(path.inbound.length>1?'APPROACH':'READY')
    }
    recover()
    const hold=()=>step(dt,{...player,speed_mps:0})
    if(lostAt!==null||(hiddenAt!==null&&dt>.3))return hold()
    if(triggerTimes.size&&['APPROACH','READY','START'].includes(phase))schedule(0,state,null)
    const walkTo=p=>step(dt,{...p,crowd_density:config.density??p.crowd_density??.2,speed_mps:1.2})
    if(phase==='APPROACH'){
      const goal=path.inbound[approach]
      walkTo(goal)
      if(distance(player,goal)<.001&&++approach===path.inbound.length)enter('READY')
    }else if(phase==='READY'){
      step(dt,{...points[0],crowd_density:config.density??points[0].crowd_density??.2,speed_mps:0})
      if(!state.online||(!state.location&&!awaitActivation)||!state.stable)settled=null
      else settled??=time
      if(settled!==null&&time-settled>=.6&&!state.sending){
        enter('START')
        if(!awaitActivation&&!config.commandless_start&&!dispatch({kind:'user_command',key:'opening',text:command}))save('start_failed')
      }
    }else if(phase==='START'){
      hold()
      // A route clock never implies that the Agent accepted the tour.
      if(continuous||accepted||(!awaitActivation&&config.commandless_start))enter('ROUTE')
    }
    if(phase==='ROUTE'){
      const t=routeTime(),ideal=pose(route,t)
      const turn=overrides.turn_head,scale=overrides.pace_scale?.scale??1
      if(turn){
        ideal.yaw_deg=turn.yaw_deg
        ideal.pitch_deg=turn.pitch_deg??ideal.pitch_deg
      }else if(ideal.gaze_offset_deg!=null&&ideal.true_speed_mps>0){
        const end=points[traceIndex(points,t)+1]
        ideal.yaw_deg=Math.atan2(end.y_m-ideal.y_m,end.x_m-ideal.x_m)*180/Math.PI+ideal.gaze_offset_deg
      }else look?.(t,ideal,player)
      // Preserve missed corners on a throttled tab. Never cut across a pit to catch up.
      while(cursor<points.length&&points[cursor].t_s<=t&&distance(player,points[cursor])<.001)cursor++
      const corner=points[cursor]
      const goal=corner&&corner.t_s<=t?corner:ideal
      step(dt,{...ideal,x_m:goal.x_m,y_m:goal.y_m,speed_mps:overrides.pause_here?0:1.78*scale,
        crowd_density:overrides.crowd_burst?.crowd_density??config.density??ideal.crowd_density})
      // Rendering and live camera capture both read the physical player pose.
      player.note=ideal.note||'';player.facing=ideal.facing||'沿线'
      deviation=Math.max(deviation,distance(player,ideal))
      schedule(t,state,ideal)
      if(t>=route.duration_s){
        finishAt??=time
        if(cursor===points.length)enter('CLOSING')
        else if(time-finishAt>60)save('path_blocked')
      }
    }else if(phase==='CLOSING'){
      player.note='';player.facing='沿线'
      const observation=awaitActivation&&accepted&&!config.wait_for_end&&commission>0&&route.duration_s<.8*commission
      const goal=!observation&&path.outbound[exit]
      if(goal){
        walkTo(goal)
        if(distance(player,goal)<.001){exit++;since=time;sync()}
        else if(time-since>60)save('path_blocked')
      }else{
        hold()
        const legacy=!isTwin&&!directorSeen
        const settled=state.online&&state.stable&&!state.blocked&&!state.sending
        if((observation||legacy)&&settled&&!state.busy&&!state.thinking)quietSince??=time
        else quietSince=null
        const quiet=quietSince!==null&&time-quietSince>=8
        const grace=(allow_live_inject||config.allow_live_inject)&&time-since<70&&
          (state.thinking||state.busy||state.injectPending)
        if(grace)quietSince=null
        if(grace)return player
        if(continuous&&!accepted&&!state.sending&&!state.busy&&time-since>=8)save('auto_start_missed')
        else if((ended&&state.stable)||(legacy&&quiet))save('normal_closing')
        else if(observation&&(quiet||settled&&!state.thinking&&time-since>=45))save('observation_complete')
        else if(time-since>=120)save('closing_timeout')
      }
    }
    return player
  }
  return {advance,receive,visibility,context,takeOver,save,sync,inject,ledger,route,
    get routeStartedAt(){return routeStartedAt},
    degraded(){if(!degraded){degraded=true;sync()}},get phase(){return phase},
    get active(){return active()},get time(){return routeTime()}}
}
