import {activity,photoLabel} from './activity.js'
import {replayOffset} from './redlines.js'
import {clock} from './fpv_player.js'
import {locationLabel} from './hud_pip.js'

const $=id=>document.getElementById(id)

export function replayScene(m,t){
  return !m.case_sha256&&t<(m.takeover_at_s??0)?undefined:m.scene_version
}

export function routeClock(session,zero){
  return Number.isFinite(zero)?Math.max(0,session-zero):0
}

export function reconcile(run){
  const m=run.manifest,zero=m.route_started_at_s
  const ledger=new Map((m.event_ledger||[]).map(row=>[row.index,row]))
  return (m.planned_route?.events||[]).map((event,i)=>{
    const row=ledger.get(i),actual=row?.actual_s,rid=row?.requestId,key='pilot:'+i
    const actions=m.actions?.filter(a=>a.key===key)??[]
    const pair=event.kind==='photo_capture'?m.planned_route.events.findIndex(e=>e.t_s===event.t_s&&e.with_photo):-1
    const photos=run.frames_index?.filter(f=>f.key===key||pair>=0&&f.key==='pilot:'+pair||rid&&f.requestId===rid)??[]
    const observed=Number.isFinite(actual)
    const at=row?.status!=='not_covered'&&Number.isFinite(zero)?zero+(observed?actual:event.t_s):null
    const evidence=[key,rid,...actions.map(a=>a.type+' '+a.ms+' ms'),
      ...photos.map(f=>[f.image_source,f.status,f.capture_stable===false?'未停稳':''].filter(Boolean).join(' '))].filter(Boolean)
    if(rid){
      const reply=m.playback?.find(p=>p.requestId===rid&&Number.isFinite(p.playing_at_ms))
      evidence.push(reply?'起播 '+reply.playing_at_ms+' ms':'未观测到关联起播')
    }
    if(event.kind==='network_disconnect'&&actions[0]?.offline){
      const restore=m.actions.find(a=>a.type==='network'&&a.ms>actions[0].ms&&a.offline===false)
      const online=restore&&Number.isFinite(m.offset_ms)&&run.trace?.find(p=>p.connected&&p.t_s>=(restore.ms-m.offset_ms)/1000)
      evidence.push('断网生效',restore?'复网请求 '+restore.ms+' ms':'未见复网请求',online?'在线采样 '+online.t_s+'s':'未观测到恢复在线')
    }
    if(event.kind==='crowd_shuffle')evidence.push('遮挡须复查画面')
    return {at,label:['#'+i,event.kind,'计划 '+event.t_s+'s',
      observed?'实际 '+actual.toFixed(2)+'s · 偏差 '+(actual-event.t_s).toFixed(2)+'s':'未观测',
      row?.status==='not_covered'?'未覆盖':row?.status??'未知',row?.reason,...evidence].filter(Boolean).join(' · ')}
  }).concat((m.injected_actions??[]).map(a=>({
    at:a.actual_s??a.at_s,
    label:['临场',a.actor,a.persona,a.kind,a.params?.text,a.status,a.reason,a.requestId].filter(Boolean).join(' · ')
  })))
}

// Join by message ID before sorting. Trace spans are a fallback, never a second
// copy of an exact command or an excuse to play a command the device rejected.
export function replayEvents(run){
  const m=run.manifest,wire=run.wire||[],events=[],commands=new Map(),spans=new Map()
  const add=(at,type,data)=>{if(Number.isFinite(at))events.push({at,type,data})}
  const history=new Map((m.playback||run.playback||[]).map(r=>[r.messageId,r]))
  const offset=replayOffset(m,wire)
  const seconds=ms=>Math.max(0,(ms-(offset??0))/1000)
  const noise=new Set((m.acoustic_events||run.summary?.anomalies||[]).map(a=>a.requestId).filter(Boolean))
  const sent=new Set()
  const perceptions=[]
  for(const w of wire){
    const at=Number.isFinite(w.ms)&&offset!=null?seconds(w.ms):w.t_s
    const frame=w.frame||w
    if(frame.type==='world_perception'&&w.direction!=='up'){
      const data=frame.payload??frame
      perceptions.push({at:w.at??frame.at??data.at??at,data})
      continue
    }
    if(!w.frame)continue
    const {type,messageId,payload:p={}}=w.frame
    if(['demo','custom_ws'].includes(m.track)&&['device.get_frame','presentation.command','presentation.command.reply','user.event','environment.event'].includes(type))
      add(at,'twin_wire',w)
    if(w.direction==='up'&&type==='user.event'&&p.text){
      sent.add(Math.floor(at)+'/'+p.text)
      add(at,noise.has(p.requestId)?'ambient':'sent',p)
    }else if(w.direction==='down'){
      if(type==='presentation.command'){
        if(!commands.has(messageId)){
          commands.set(messageId,{...p,at})
          add(at,'wire',w.frame)
        }
      }else if(type==='bluetooth.location'){
        const loc=locationLabel(p),outside=!loc&&p.area===null&&p.hall==null&&p.floor==null
        add(at,'area',{text:outside?'已走出入口蓝牙圈（空扫）':loc||'云端未定位',outside})
      }else if(/^(assistant\.|llm\.stream\.|task\.|error$)/.test(type))add(at,'wire',w.frame)
    }
  }
  let previous,said,connected
  for(const row of run.trace||[]){
    const {t_s:t,heard:h}=row
    if(row.connected!=null&&row.connected!==connected)add(t,'connection',connected=row.connected)
    if(typeof row.said==='string'&&row.said&&row.said!==said&&!sent.has(t+'/'+row.said))
      add(t,'sent',{requestId:'trace-'+t,text:row.said})
    said=row.said
    if(!h?.text||row.speech_progress?.startup_pending){previous=null;continue}
    const id=h.message_id??row.speech_progress?.message_id??(
      previous?.text===h.text&&previous.end===t?previous.id:'heard-'+t)
    const span=spans.get(id)||{id,start:t,text:h.text,source:h.source,planned:row.speech_progress?.planned_s}
    span.end=t+1
    spans.set(id,span)
    previous=span
  }
  for(const id of new Set([...commands.keys(),...spans.keys(),...history.keys()])){
    const cmd=commands.get(id),r=history.get(id),span=spans.get(id)
    const start=Number.isFinite(r?.playing_at_ms)?seconds(r.playing_at_ms):r?.playing_at_ms===null?null:span?.start
    const end=Number.isFinite(r?.ended_at_ms)?seconds(r.ended_at_ms):span?.end
    const at=cmd?.at??(Number.isFinite(r?.received_at_ms)?seconds(r.received_at_ms):start)
    const requestId=r?.requestId||cmd?.requestId
    if(r?.reply?.phase==='rejected'){
      add(at,'rejected',{type:'audio.rejected',requestId,reason:r.reject_reason||r.reply.reason||'设备拒播'})
      continue
    }
    const text=cmd?.text||span?.text||r?.text
    if(!text)continue
    const expert=r?.expert||cmd?.responseMeta?.expert||({'导览':'tour','蓝牙':'proactive_guide'})[span?.source]
    add(at,'command',{type:'presentation.command',play_id:id,text,expert,requestId})
    if(start==null){
      add(end??at,'clear',{type:'audio.clear',play_id:id,reason:r?.reply?.phase||(r?.error?'failed':'cancelled')})
      continue
    }
    const planned=Number.isFinite(r?.ended_at_ms)?end-start:span?.planned??(end-start)
    add(start,'playing',{id,start,planned})
    add(end,'clear',{type:'audio.clear',play_id:id,reason:r?.reply?.phase||'finished'})
  }
  // Apply any connection change at the same timestamp before the observation.
  for(const {at,data} of perceptions)add(at,'world_perception',data)
  for(const p of m.perception_events||run.perception_events||[])add(p.at??p.at_s??p.t_s,'world_perception',p)
  for(const d of m.twin_events||[])add(d.at_s,'twin',d)
  for(const d of run.decisions||[])add(d.at_s??d.t_s,'director',d)
  for(const a of m.actions||[]){
    const at=Number.isFinite(a.ms)?seconds(a.ms):a.t_s
    if(a.type==='signal')add(at,'signal',a)
    if(a.type==='wear_toggle')add(at,'device',{type:'unworn',value:!a.wearing})
    if(['unworn','background'].includes(a.type))add(at,'device',a)
  }
  for(const f of run.frames_index||[]){
    const shot={...f,capture_id:f.capture_id||f.frame_path}
    if(f.result_s>f.t_s){
      add(f.t_s,'capture',{capture_id:shot.capture_id,frame_path:f.frame_path,trigger:f.trigger,status:'uploading',
        image_source:f.image_source,photo_id:f.photo_id,photo_tags:f.photo_tags,photo_fallback:f.photo_fallback})
      add(f.result_s,'result',shot)
    }else add(f.t_s,'capture',shot)
  }
  return events.sort((a,b)=>a.at-b.at)
}

export function createReplay(run,showShot,levels){
  const events=replayEvents(run),titles=run.manifest.beat_titles
  let cursor,at,previous=Infinity,speech,online,scan,scanOutside,blocked
  const feed=activity(()=>at,{replay:true})
  function status(){
    const state=online==null?'':online?'在线':'断连'
    $('wifi').dataset.state=online==null?'idle':online?'online':'offline'
    $('wifi').textContent=state||'连接无记录'
    $('scanStatus').title=$('scanStatus').textContent=scan
    $('scanStatus').toggleAttribute('data-outside',scanOutside)
    feed.status({online:online!==false,state,scan,blocked,phase:speech?'播报中':''})
    $('capsule').textContent=online===false?'断连':speech?'播报中':feed.ended?'导览已结束':feed.muted?'已静音':'安静中'
  }
  return time=>{
    const rewind=time<previous
    if(rewind){
      at=cursor=0
      speech=online=null;scan='';scanOutside=false;blocked={}
      feed.reset(run.manifest.track)
      feed.message({type:'ready',beat_titles:titles})
      showShot()
      const cfg=run.manifest.config?.signal
      levels(cfg||run.manifest.signal?{ble:cfg?.ble||'standard',wifi:cfg?.wifi||'full'}:{})
    }
    let end=cursor
    while(end<events.length&&events[end].at<=time)end++
    // On a long seek only request images that will survive in the filmstrip.
    let first=end,count=0
    while(first>cursor&&count<6)if(events[--first].type==='capture')count++
    const changed=cursor!==end||Math.floor(time)!==Math.floor(previous)
    const log=$('spoken')
    let follow=rewind||cursor<end&&log.scrollHeight-log.clientHeight-log.scrollTop<24
    for(;cursor<end;cursor++){
      const e=events[cursor],d=e.data
      at=e.at
      switch(e.type){
        case 'sent':feed.sent(d.requestId,d.text);break
        case 'ambient':feed.note('路人串音 · '+d.text,'warn');break
        case 'wire':feed.wire(d.type,d.payload||{});break
        case 'twin_wire':feed.message({type:'wire',data:d});break
        case 'twin':
        case 'world_perception':feed.message({...d,type:e.type});break
        case 'director':feed.message({...d,type:'director'});break
        case 'command':speech=null;feed.message(d);break
        case 'rejected':feed.message(d);break
        case 'playing':speech=d;feed.playing();follow=true;break
        case 'clear':
          if(speech?.id===d.play_id)speech=null
          feed.message(d)
          break
        case 'device':
          blocked[d.type]=d.value
          feed.message({type:'device',blocked})
          break
        case 'signal':levels(d);break
        case 'connection':
          online=d
          feed.message({type:'connection',state:d?'online':'offline'})
          status()
          break
        case 'area':scan=d.text;scanOutside=d.outside;status();break
        case 'capture':
        case 'result':{
          const info=photoLabel(d,titles)
          feed.note(info.label,info.failed?'err':'env')
          if(cursor>=first&&d.frame_path){
            const url='/api/runs/'+encodeURIComponent(run.run_id)+'/frames/'+encodeURIComponent(d.frame_path.split('/').pop())
            showShot(e.type==='capture'?url:null,{...info,capture_id:d.capture_id})
          }
          break
        }
      }
    }
    at=previous=time
    if(changed){
      status()
      $('elapsed').textContent=clock(time)
      $('speechCadence').textContent=speech?'本段已讲 '+Math.floor(time-speech.start)+'s':''
      if(follow)log.scrollTop=log.scrollHeight
      for(const line of document.querySelectorAll('#activityLog .current'))line.classList.remove('current')
      for(const line of document.querySelectorAll('#activityLog [data-second="'+Math.floor(time)+'"]'))
        line.classList.add('current')
    }
    if(speech)feed.progress({played_s:time-speech.start,planned_s:speech.planned})
  }
}
