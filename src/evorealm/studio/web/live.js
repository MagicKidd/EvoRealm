import {autopilot,taggedEvent} from './autopilot.js'
import {activity,photoLabel,tourControl} from './activity.js'
import {locationLabel} from './hud_pip.js'
import {acoustics} from './acoustics.js'
import {clock,pose,voiceMeter} from './fpv_player.js'
import {cameraJPEG} from './virtual_camera.js'

const $=id=>document.getElementById(id)
const isEn=()=>typeof window!=='undefined'&&window.EVOREALM_LANG==='en'
const labels={tour_start_rejected:'启动被拒',duplicate_card:'重复讲解',wrong_zone:'蓝牙错区',
  late_welcome:'迟到欢迎语',control_miss:'口令漏识',control_silent_timeout:'口令五秒无响应',
  asr_noise_trigger:'噪音误触',followup_while_thinking:'思考期间追问',background_while_thinking:'思考期间抢播',
  finale_cut:'终章腰斩',false_settling:'已停稳仍等待',unnecessary_vlm:'多余视觉调用',subtitle_admission_timeout:'字幕准入超时'}

export function auditPanel(a,jump){
  $('audit').hidden=!a
  if(!a)return
  const rate=a.control_miss_rate==null?'无样本':Math.round(a.control_miss_rate*100)+'%'
  $('auditStats').textContent=[
    '启动被拒 '+(a.tour_start_rejected?'是':'否'),'重复讲解 '+a.duplicate_card_plays,
    '蓝牙错区播报 '+(a.ble_wrong_zone_speech_count??'未测'),'迟到欢迎语 '+(a.late_welcome_count??'未测'),
    '口令漏识率 '+rate+' ('+a.control_miss_count+'/'+a.control_attempt_count+')',
    '思考期竞态 '+a.thinking_race_conflicts,'终章腰斩 '+(a.finale_cut_mid_sentence?'是':'否')
  ].join(' · ')
  $('auditLinks').replaceChildren(...a.issues.map(issue=>{
    const button=document.createElement('button')
    const name=labels[issue.kind]||issue.kind
    button.textContent=clock(issue.t_s)+'　'+name+(issue.card_id?' · '+issue.card_id:'')
    button.onclick=()=>jump(issue.t_s,name)
    return button
  }))
}

const gap=(a,b)=>Math.hypot(a.x_m-b.x_m,a.y_m-b.y_m)
export function enter(events,p,t,gate,busy){
  let next
  for(const e of events){
    const d=gap(e,p)
    if(d>3.2)e.inside=e.edge=false
    if(!e.inside&&d<=2.5)e.inside=e.edge=true
    if(e.edge&&!e.status&&!next)next=e
  }
  if(!next||busy||gate.last&&(gap(gate.last,p)<3&&t-gate.time<15))return
  // One crossing buys at most one event, even for a cluster at the same point.
  for(const e of events)e.edge=false
  gate.last={...p};gate.time=t
  return next
}

export function receipt(e,kind,data={}){
  if(kind==='failed'||['task.failed','task.cancelled','task.expired','error'].includes(kind))
    return ['failed',data.reason||kind]
  if(kind==='sent')return ['sent',e.kind==='photo_capture'&&!data.requestId?'已送达云端，无业务回执':'等待回执']
  if(kind==='presentation.command'){
    if(/(?:无法|不能|未能|暂不支持|未开启|开启失败)/.test(data.text)&&/导览/.test(data.text))return ['failed',data.text]
    return ['ok','已收到回答']
  }
  if(kind==='task.completed'){
    const control=e.control??tourControl(e.text)
    if(control==='start')return ['ok','静默启动导览']
    if(['quiet','resume','advance'].includes(control))return ['ok','静默完成']
  }
  if(kind==='applied')return ['ok',data.reason]
}

export function speaker(send,phase,report){
  const ua=navigator.userAgent
  const safari=/Safari/i.test(ua)&&!/Chrome|Chromium|Edg|OPR|CriOS|FxiOS/i.test(ua)
  const startTimeout='语音合成起播超时（建议在 Chrome 打开并检查音频权限）'
  const stallTimeout='语音播放进度超时'
  let context,active
  function unlock(){
    context??=new AudioContext()
    context.resume().catch(()=>report('请允许音频播放'))
    const silent=new Audio('data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQIAAACAgA==')
    silent.muted=true
    silent.play().catch(()=>report('请检查浏览器音频权限'))
  }
  function clear(id,reason){
    if(!active||id&&active.id!==id)return
    const {audio,timer,meter,controller,blobUrl}=active
    active=null
    clearTimeout(timer)
    controller?.abort()
    meter?.close()
    audio.pause();audio.removeAttribute('src');audio.load()
    if(blobUrl)URL.revokeObjectURL(blobUrl)
    try{window.speechSynthesis?.cancel()}catch{}
    phase('')
    if(reason==='start_timeout')report(startTimeout)
    if(reason==='stall_timeout')report(stallTimeout)
  }
  async function play(m,row){
    clear()
    if(!m.url.startsWith('/api/studio/tts/'))return
    const audio=new Audio()
    if(context?.state==='suspended')context.resume().catch(()=>{})
    const a=active={audio,id:m.play_id,epoch:m.epoch,progress:-1,tour:m.expert==='tour',estimate:(m.text||'').length/4}
    if(context?.state==='running')a.meter=voiceMeter(context,audio)
    const signal=type=>{
      if(active!==a)return
      send({type:'audio.'+type,play_id:a.id,epoch:m.epoch,time:audio.currentTime})
      if(type==='ended'&&row?.heard?.message_id===m.messageId)row.heard.ended=true
      if(type!=='playing')clear(a.id)
    }
    function arm(ms,kind){
      clearTimeout(a.timer)
      a.timer=setTimeout(()=>{
        if(active!==a)return
        signal(kind)
        report(kind==='stalled'?stallTimeout:startTimeout)
      },ms)
    }
    function progress(){
      if(active!==a||a.progress>=audio.currentTime)return
      a.progress=audio.currentTime
      if(row?.heard?.message_id===m.messageId){
        // Streaming MP3 may expose Infinity. Keep one estimate for this utterance.
        const planned=row.speech_progress?.planned_s??(Number.isFinite(audio.duration)&&audio.duration>0?
          audio.duration:Math.max(1,Array.from(m.text||'').length/4))
        row.speech_progress={message_id:m.messageId,played_s:a.progress,planned_s:planned}
      }
      signal('playing');arm(10000,'stalled')
    }
    a.poll=()=>{
      if(!a.started)return
      if(context?.state==='suspended')context.resume().catch(()=>{})
      if(!audio.paused&&audio.currentTime>a.progress)progress()
    }
    audio.onplaying=()=>{
      if(active!==a)return
      phase('播报中',m.requestId)
      a.started=true
      if(m.speech_mode==='web_speech'&&m.text&&typeof window.speechSynthesis!=='undefined'){
        try{
          window.speechSynthesis.cancel()
          const u=new SpeechSynthesisUtterance(m.text)
          const hasCjk=/[\u4e00-\u9fff]/.test(m.text)
          u.lang=hasCjk?'zh-CN':'en-US'
          u.rate=1.04
          window.speechSynthesis.speak(u)
        }catch{}
      }
      progress()
    }
    audio.ontimeupdate=()=>{if(a.started)progress()}
    audio.onended=()=>signal('ended')
    function readFailed(){
      if(active!==a)return
      signal('error')
      report('本地语音流读取失败')
    }
    audio.onerror=readFailed
    phase('正在合成语音')
    arm(15000,'error')
    if(safari){
      // Safari can issue a second Range request against this single-use URL.
      a.controller=new AbortController()
      try{
        const response=await fetch(m.url,{signal:a.controller.signal})
        if(!response.ok)throw Error(response.statusText)
        const blob=await response.blob()
        if(active!==a)return
        a.blobUrl=URL.createObjectURL(blob)
        audio.src=a.blobUrl
      }catch{
        readFailed()
        return
      }
    }else audio.src=m.url
    audio.play().catch(()=>{if(active===a){signal('error');report('播放失败，请检查音频权限')}})
  }
  return {unlock,play,clear,poll:()=>active?.poll(),sample:()=>active?.started?active.meter?.read():null,get busy(){return !!active},
    get tourRemaining(){
      if(!active?.started||!active.tour)return null
      const {audio,estimate}=active
      return (Number.isFinite(audio.duration)?audio.duration:estimate)-audio.currentTime
    },
    get playedSeconds(){return active?.started?active.audio.currentTime:null},
    interrupt(){if(active)send({type:'audio.interrupted',play_id:active.id,epoch:active.epoch});clear()}}
}

const names={wear_toggle:'切换佩戴',gps_stale_replay:'重放旧定位',stray_hall_beacon:'异厅单次信标',camera_fault:'相机故障',ambient_bleed:'路人串音',photo_capture:'拍照',user_question:'提问',user_command:'口令',user_stop_tap:'打断',
  network_disconnect:'模拟断网',background:'切后台',unworn:'摘镜'}
const statuses={sent:'已发送',ok:'已生效',failed:'被拒或失败'}
const unavailable='黑盒不可见'
export function coldSilence(seconds,feed){
  return seconds>=30&&!feed.ended&&!feed.muted&&!feed.hold
}

// Keep total silence on the clock. Only uninterrupted idle time counts toward the warning.
export function silenceAlarm(){
  let unheldAt=null
  return (now,feed,available,phase,thinking)=>{
    if(!available||feed.ended||feed.muted||feed.hold||phase==='播报中'||phase==='正在合成语音'||thinking){
      unheldAt=null
      return false
    }
    unheldAt??=now
    return coldSilence(Math.floor(now-unheldAt),feed)
  }
}

export function capsuleLabel(online,simulated,status,feed){
  if(isEn()){
    if(!online)return simulated?'Link Cut':'Offline'
    const map={'播报中':'Speaking','正在合成语音':'Synthesizing…','上传图片中':'Uploading…'}
    const st=map[status]||status
    return st||(feed.ended?'Ended':feed.muted?'Muted':feed.hold||'Listening / Ready')
  }
  if(!online)return simulated?'已模拟断网':'已断连'
  const hold=feed.hold?.split('，')[0]
  return status||(feed.ended?'导览已结束':feed.muted?'已静音':hold||'等待交互')
}

export function poseChanged(previous,p){
  return !previous||previous.gait!==p.gait||previous.moving!==(p.true_speed_mps>0)
}

export function independentCapture(twin,trigger){
  return twin&&(trigger==='requested'||trigger==='motion')
}

export function liveWalk({report,current,camera,cameraReady,showWalkShot,openReplay,change}){
  let pilot,resolveRun,driveTimer,caseEnv
  let ws,online=false,started=false,closing=false,timer,events=[],last,gate,begin,auto
  let orders,used,request,phaseName,progress,location,firstWord,firstAudio,oss,blocked
  const now=()=>performance.now()/1000
  const elapsed=()=>started?now()-begin:0
  const send=msg=>{if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify(msg))}
  const feed=activity(elapsed)
  const series=[],uploads=new Set()
  let sampleChanged=false
  function signalLevels({ble,wifi}){
    for(const [channel,level] of Object.entries({ble,wifi})){
      const buttons=[...$(channel+'Signal').children]
      const active=buttons.findIndex(b=>b.dataset.signal===level)
      buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===active)))
      const bars=$(channel+'Bars').children
      for(let i=0;i<bars.length;i++)bars[i].classList.toggle('lit',active>=0&&i<buttons.length-active)
    }
    const hint=$('wifiHint'),en=isEn()
    hint.textContent=en?(({full:'Full · +0ms extra latency',good:'Uplink +120–220 ms',
      weak:'0.5–1.1s · ~10% photo drop',poor:'1.5–3s · ~35% photo drop'})[wifi]||'Unknown'):
      (({full:'满格 · 无额外延迟',good:'上行及传图 +120–220 ms',
      weak:'0.5–1.1s · 传图超时约 10%',poor:'1.5–3s · 传图超时约 35%'})[wifi]||'档位无记录')
    hint.title=hint.textContent
  }
  for(const channel of ['ble','wifi']){
    for(const b of $(channel+'Signal').children)b.onclick=()=>send({type:'signal',[channel]:b.dataset.signal})
  }
  function reading(){
    const sample=series.at(-1),refresh=sampleChanged
    sampleChanged=false
    return {sample,series,refresh,distance:sample?.distance_m??0,displacement:sample?.displacement_m,repositioned:sample?.repositioned}
  }
  function remember(jpeg,info){
    const label=photoLabel(info)
    if(info.image_source==='real_photo')label.label='3D 预览 · 上传'+label.label
    showWalkShot(jpeg,{...info,...label})
  }
  const twin=()=>['demo','custom_ws'].includes($('target').value)
  const options=['on_demand_capture','motion_auto_recog','stop_while_speaking']
  const faults=['camera_busy','silent_drop','cold_start_ms','upload_slow_ms']
  function cameraFaults(){
    const extra=$('upload_slow_ms')
    if(!extra.checkValidity())throw Error('上传延迟请填写 0 到 60000 之间的整数')
    return Object.fromEntries(faults.map(k=>[k,k.endsWith('_ms')?Number($(k).value):$(k).checked]))
  }
  function twinConfig(){
    return {commandless_start:$('commandless_start').checked,wait_for_end:false,wait_for_activation:false,
      ...Object.fromEntries(options.map(k=>[k,$(k).checked])),
      v1_faults:{...cameraFaults(),dense_beacons:$('dense_beacons').checked,unbound_first:$('unbound_first').checked,gps_stale_replay:$('gps_stale_replay').checked}}
  }
  function showTwinSettings(m){
    for(const id of [...options,'commandless_start'])if(typeof m[id]==='boolean')$(id).checked=m[id]
    for(const [id,value] of Object.entries(m.v1_faults??{})){
      if(![...faults,'dense_beacons','unbound_first','gps_stale_replay'].includes(id))continue
      if(typeof value==='boolean')$(id).checked=value
      else $(id).value=value
    }
  }
  for(const type of options)$(type).onchange=()=>{if(started)send({type,value:$(type).checked})}
  for(const id of faults)$(id).onchange=()=>{
    if(started)try{enqueue({kind:'camera_fault',v1_faults:cameraFaults()})}catch(e){report(e.message)}
  }
  let captureTrack,twinCapture=false
  function autoMode(reset=false){
    const enabled=twin()||$('realProfile').value==='glasses_stage2_full'
    $('autoCapture').disabled=!!caseEnv||!enabled||!!ws&&!started
    if((reset||captureTrack!==twin())&&!document.body.hasAttribute('data-frozen'))
      $('autoCapture').checked=twin()?twinCapture:enabled
    captureTrack=twin()
    $('captureLabel').textContent=isEn()?(twin()?'Spare Capture':enabled?'Auto Capture':'Manual Only'):(twin()?'低频备图':enabled?'自动拍图':'无自动拍图')
    $('captureLabel').parentElement.title=twin()?'机会备图间隔至少 12 秒，按需补拍和停稳识别独立控制':enabled?'停稳后自动拍图':'现网模式不支持自动拍图，可手动拍摄'
  }
  $('realProfile').addEventListener('change',()=>autoMode(true))
  $('autoCapture').onchange=()=>{
    if(twin())twinCapture=$('autoCapture').checked
    send({type:'auto_capture',value:$('autoCapture').checked})
  }
  autoMode(true)
  let speechStartAt=null,lastQuietAt=0,uploading=false
  const voice=speaker(send,phase,report)
  const canHear=()=>started&&!closing&&online&&!blocked.unworn&&!blocked.background
  const ambient=acoustics(send,report,canHear)
  const acousticByRequest=new Map()
  function acoustic(event){
    const badge=document.createElement('div')
    badge.dataset.status=event.status
    badge.textContent=clock(event.t_s)+' · '+event.detail
    $('acousticList').prepend(badge)
    if(event.kind==='ambient_asr_bleed'&&event.key)
      update(events.find(e=>e.key===event.key),event.status==='sent'?'applied':'failed',{reason:event.detail})
    if(event.status==='sent'&&event.requestId){
      acousticByRequest.set(event.requestId,badge)
      if(request&&!request.ambient||gate.sending)return report(event.detail)
      request={rid:event.requestId,at:now(),ambient:true}
      firstWord=firstAudio=null;progress=''
      display()
    }
    if(event.kind==='vad_false_trigger')gate.vadAt=now()
    report(event.detail)
  }
  function phase(name,rid){
    if(name==='播报中'&&speechStartAt==null){
      speechStartAt=now()
      feed.playing()
    }else if(name!=='播报中'&&speechStartAt!=null){
      lastQuietAt=now()
      speechStartAt=null
    }
    phaseName=name
    if(name==='播报中'&&acousticByRequest.has(rid)){
      const badge=acousticByRequest.get(rid)
      badge.textContent=badge.textContent.replace(/收到播报指令|已发送，待观察/,'已起播')
    }
    if(name==='播报中'&&rid&&request?.rid===rid)firstAudio??=Math.round((now()-request.at)*1000)
    if(!name&&request?.answered)request=null
    display()
  }
  function display(){
    const en=isEn()
    const rawStatus=phaseName||(uploading?(en?'Uploading frame':'上传图片中'):'')
    const status=en?({'播报中':'Speaking','正在合成语音':'Synthesizing…'}[rawStatus]||rawStatus):rawStatus
    const wait=request&&!request.answered?now()-request.at:0
    if(started){
      const talking=speechStartAt!=null
      const seconds=Math.floor(now()-(speechStartAt??lastQuietAt))
      const thinking=online&&request&&!request.answered
      const cold=gate.alarm(now(),feed,canHear(),phaseName,thinking)
      $('speechCadence').textContent=(en?(talking?'Speaking ':'Idle '):(talking?'本段已讲 ':'已沉默 '))+seconds+'s'
      $('speechCadence').classList.toggle('cold',cold)
      $('thinkTimer').textContent=thinking?(en?'Thinking ':'思考 ')+wait.toFixed(1)+'s':
        online&&!talking?$('speechCadence').textContent:''
      feed.status({online,blocked,phase:status,scan:$('scanStatus').textContent,state:$('state').textContent})
    }
    feed.progress(last?.row.speech_progress)
    const thinking=request?(en?(request.ambient?'Filtering bleed…':'Agent thinking…'):(request.ambient?'路人串音处理中':'导览思考中')):''
    $('capsule').title=online?(thinking&&progress||!status&&feed.hold||''):''
    $('capsule').textContent=started?capsuleLabel(online,gate.simulated,status||thinking,feed):(en?'Connecting…':'连接中')
    $('remaining').textContent=en?('Turns '+used.user_turns+' · Frames '+used.oss_uploads+' · TTS '+used.tts_chars+' chars'):
      ('已提问 '+used.user_turns+' 轮 · 已传图 '+used.oss_uploads+' 张 · 语音 '+used.tts_chars+' 字')
    const latency=n=>n==null?(en?'n/a':unavailable):n+' ms'
    $('budget').textContent=en?('Elapsed '+clock(elapsed())+' · TTFT '+latency(firstWord)+' · TTFA '+latency(firstAudio)+' · Frame '+latency(oss)):
      ('实走 '+clock(elapsed())+' · 首字 '+latency(firstWord)+' · 首音 '+latency(firstAudio)+
      ' · 传图 '+latency(oss)+(feed.observed?' · 导演已观测':' · 内部决策 '+unavailable))
  }
  const isPit=()=>['demo','custom_ws'].includes($('target').value)
  function target(connection){
    const t=$('target').value
    const v1=twin(),profile=$('realProfile')
    const start=$('autoStart')
    const wsRow=$('agentWsRow')
    if(wsRow)wsRow.hidden=t!=='custom_ws'
    if(v1&&!start.parentElement.hidden){
      start.dataset.legacy=String(start.checked)
      start.checked=false
    }else if(!v1&&start.parentElement.hidden)start.checked=start.dataset.legacy==='true'
    start.parentElement.hidden=v1
    $('twinSettings').hidden=!v1
    for(const o of profile.options)o.disabled=(o.value==='glasses_v1_digital_twin')!==v1
    if(profile.selectedOptions[0]?.disabled)profile.value='glasses_v1_digital_twin'
    profile.disabled=!!ws||v1
    autoMode()
    $('order').disabled=true
    $('order').hidden=true
    $('venueService').dataset.track=t
    const en=isEn()
    $('venueService').textContent=t==='demo'?(en?'Built-in Zero-Key Bilingual Demo Brain · Local Digital Twin':'内置零密钥双语演示脑 · 本地数字孪生'):
      (en?'Custom External WebSocket Agent · Open Protocol v2.0':'自定义外部 WebSocket Agent · 开放协议 v2.0')
    const customUrl=$('agentWs')?.value?.trim()||(en?'(set --agent-ws URL)':'（请填写外部 Agent WS 地址）')
    const url=t==='custom_ws'?customUrl:'ws://127.0.0.1 (builtin-demo)'
    $('protocol').textContent=(en?'Protocol · ':'协议 · ')+$('realProfile').value+' · evorealm_open_ws_v2'
    $('endpoint').textContent=(connection?.address||url)+' · '+(connection?.agent_head||(en?'ready':'等待连接'))+
      ' · EvoRealm 1.0.0'+(connection?' · session '+connection.order:'')
  }
  for(const id of ['target','realProfile'])$(id).addEventListener('change',()=>target())
  target()
  $('autoStart').onchange=()=>{$('autoStart').dataset.explicit='true';$('autoStart').blur()}
  function autoStartAt(venue,p){
    if(twin())return
    if(!$('autoStart').dataset.explicit)$('autoStart').checked=!venue.zones.some(z=>{
      const [l,n,r,s]=z.bounds
      return !z.is_target_area&&p.x_m>=l&&p.x_m<=r&&p.y_m>=n&&p.y_m<=s
    })
  }
  function controls(){
    const locked=!!ws
    document.body.toggleAttribute('data-connecting',locked)
    autoMode()
    document.body.toggleAttribute('data-live',started)
    $('origin').textContent=started?'真导览实走':locked?'导览连接中':'实走预览'
    $('autoTest').hidden=$('liveStart').hidden=locked
    $('pilotState').hidden=!pilot?.active&&pilot?.phase!=='SAVE'
    $('takeManual').hidden=!pilot?.active||closing
    $('takeManual').disabled=closing
    $('autoScript').disabled=!!pilot
    $('cough').disabled=!started||closing
    $('bleed').disabled=!!pilot||!started||closing
    $('chariot').disabled=locked
    $('eastPlaza').disabled=$('westExit').disabled=!!pilot?.active||locked&&(!started||closing)
    for(const button of document.querySelectorAll('[data-signal]'))button.disabled=!started||closing
    for(const button of $('noiseSeg').children)button.disabled=locked&&!started
    for(const id of ['voice','noise'])$(id).disabled=locked&&!started
    $('connection').hidden=!locked
    $('cancelLink').hidden=started
    for(const id of ['liveStop','discard','startTour','script'])$(id).hidden=!started
    for(const id of ['localPhoto','unworn','background','interrupt','network'])$(id).disabled=!started||closing
    for(const id of ['liveStop','discard','startTour','cancelLink'])$(id).disabled=closing
    for(const id of ['autoStart','record','route','venue','photoPack','random','runDraft','target','realProfile'])$(id).disabled=locked
    if(pilot){
      $('discard').hidden=$('script').hidden=true
      $('startTour').hidden=pilot.active||!started
    }
    $('realProfile').disabled=locked||twin()
    for(const id of ['commandless_start','dense_beacons','unbound_first','gps_stale_replay'])$(id).disabled=locked
    for(const id of [...options,...faults])$(id).disabled=!!caseEnv||locked&&(!started||closing)
    $('order').disabled=locked||isPit()
    $('demoCard').hidden=locked
    $('markers').hidden=!started&&!current().recording
    $('logs').hidden=$('packets').hidden=!locked
  }
  function update(e,kind,data){
    if(!e?.button)return
    const result=receipt(e,kind,data)
    if(!result||e.status==='failed')return
    const [status,reason]=result
    e.status=status;e.done=status==='ok'
    e.info.textContent=clock(e.t_s)+' · '+statuses[status]+' · '+reason
    e.item.className=e.done?'sent':status
    e.button.disabled=true
  }
  $('autoScript').onchange=$('triggerMode').onchange=()=>{gate.scriptFrom=elapsed()}
  function list(route){
    $('autoScript').checked=false
    events=route.events.map((e,index)=>({...e,index,...(e.kind==='remaining_time'?
      {kind:'user_question',text:'导览还剩多久'}:{})})).filter(e=>names[e.kind]&&!(e.kind==='photo_capture'&&!e.when&&route.events.some(q=>
      !q.when&&q.t_s===e.t_s&&q.with_photo&&q.kind==='user_question'))).map((e,i)=>{
      const {x_m,y_m}=pose(route,e.t_s)
      const item=document.createElement('article'),info=document.createElement('span')
      const button=document.createElement('button'),text=document.createElement('strong')
      const event={...taggedEvent(e,route.events),key:pilot?'pilot:'+e.index:String(i+1),x_m,y_m,info,item,button}
      text.textContent=names[e.kind]+' '+(e.text||'')+' · '+x_m.toFixed(1)+' / '+y_m.toFixed(1)+' m'
      info.textContent=clock(e.t_s)+' · 待触发'
      button.textContent='立即触发'
      button.onclick=()=>enqueue(event)
      item.append(info,button,text)
      return event
    }).sort((a,b)=>a.t_s-b.t_s)
    $('scriptList').replaceChildren(...events.map(e=>e.item))
    if(!events.length)$('scriptList').textContent='无预设事件，可随时提问或拍照'
  }
  function interrupt(key,source='manual'){
    send({type:'stop',key,source})
    voice.interrupt()
  }
  function restoreDraft(){
    if(gate.sending?.draft&&!$('utterance').value)$('utterance').value=gate.sending.draft
    gate.sending=null
  }
  function enqueue(e,jpeg,exposedAt,source='manual'){
    if(!started||closing)return false
    if(e.kind==='network_disconnect'&&($('network').disabled||gate.network||e.key&&!online))return false
    if(e.kind==='wear_toggle')clearTimeout(gate.rewear)
    const key=e.key||crypto.randomUUID()
    if(e.button){e.status='pending';e.button.disabled=true;e.info.textContent=clock(e.t_s)+' · 待触发 · 提交中'}
    if(e.kind==='ambient_bleed'){
      ambient.trigger({type:'ambient_asr_bleed',key,source,scripted:!!pilot&&!key.startsWith('inject:'),fragment_id:e.fragment_id})
    }else if(e.kind==='network_disconnect'){
      gate.reconnectAt=null
      gate.network=e.key?e:null
      send({type:'network',key,source})
    }else if(e.kind==='user_stop_tap')interrupt(key,source)
    else if(['wear_toggle','gps_stale_replay','stray_hall_beacon','camera_fault'].includes(e.kind))
      send({type:e.kind,source,wearing:e.wearing,v1_faults:e.v1_faults,key})
    else if(e.kind in blocked)send({type:e.kind,source,value:e.value??!blocked[e.kind],key})
    else{
      const photoOnly=e.kind==='photo_capture'&&!e.text&&!e.with_photo
      if(!online||(!photoOnly&&gate.sending)){
        const reason=online?'前一条尚未发出':'导览当前断连'
        update(e.key&&e,'failed',{reason});report(reason);return false
      }
      try{
        if(!jpeg&&(e.with_photo||e.kind==='photo_capture')){
          if(twin())send({type:'camera_user',source,key})
          const shot=camera(elapsed())
          jpeg=shot.jpeg_base64;exposedAt=shot.exposedAt
        }
        const capture_id=jpeg?crypto.randomUUID():undefined
        const scripted=e.trigger==='script'||e.index!=null||e.key?.startsWith('pilot:')
        const trigger=e.localPhoto?'local':!photoOnly?'question':scripted?'script':'manual'
        if(jpeg)remember(jpeg,{capture_id,trigger})
        if(!photoOnly){
          const text=e.text||'带图提问',control=feed.classify(text)
          if(e.key)e.control=control
          gate.sending={key,at:now(),text,control,jpeg,draft:e.draft}
        }
        send({type:photoOnly?'photo_upload':'submit',source,capture_id,trigger,text:e.text||'',jpeg,key,
          captureMode:twin()&&jpeg&&!e.localPhoto&&!scripted&&$('precisePhoto').checked?'precision':undefined,
          render_age_ms:jpeg&&!e.localPhoto&&twin()?Math.round(performance.now()-exposedAt):undefined,
          localPhoto:e.localPhoto,withPhoto:e.with_photo,photo_tag:e.photo_tag,
          asr_profile:pilot?e.asr_profile:undefined,event_index:e.event_index})
        if(e.localPhoto)$('askPhoto').checked=false
      }catch{
        if(!photoOnly)gate.sending=null
        update(e.key&&e,'failed',{reason:'相机未就绪'});report('相机未就绪');return false
      }
    }
    return true
  }
  function reposition(venue,p){
    if(!started){
      if(p.x_m>venue.bounds_m.width)delete $('autoStart').dataset.explicit
      autoStartAt(venue,p)
      return
    }
    auto=false
    transmitPose(p,true,true)
  }
  function transmitPose(p,periodic=false,repositioned=false){
    if(!started||closing||(!periodic&&!poseChanged(gate.pose,p)))return
    const at=now()
    if(!repositioned&&!pilot?.active&&at-gate.poseAt<.05)return
    gate.poseAt=at
    gate.pose={gait:p.gait,moving:p.true_speed_mps>0}
    send({type:'pose',pose:p,repositioned:repositioned||undefined})
  }
  function tick(){
    if(!started||closing)return
    voice.poll()
    if(gate.sending&&now()-gate.sending.at>20){
      update(events.find(e=>e.key===gate.sending.key),'failed',{reason:'发送超时'})
      restoreDraft()
      report('发送超时，已解锁重试')
    }
    const p=current().frame?.p
    if(!p)return
    const t=elapsed()
    if(canHear())ambient.tick()
    $('elapsed').textContent=clock(t)
    $('elapsed').title=gate.vadAt?'误触后 '+Math.floor(now()-gate.vadAt)+'s':''
    transmitPose(p,true)
    if(request&&now()-request.at>60&&!voice.busy){
      update(orders.get(request.rid),'failed',{reason:'60 秒未收到业务回执'})
      feed.note('等待回执已超时','warn')
      request=null
    }
    display()
    if(!online&&gate.reconnectAt&&now()>=gate.reconnectAt){
      gate.reconnectAt=null
      send({type:'network',source:'auto_system'})
    }
    if(!online)return
    if(auto&&t>=10){auto=false;report('尚未收到蓝牙区域，可手动开始导览')}
    if(pilot||!$('autoScript').checked)return
    const busy=!!(request||gate.sending||voice.busy||auto)
    const e=$('triggerMode').value==='position'?enter(events,p,t,gate,busy):
      events.find(e=>!e.status&&e.t_s>=gate.scriptFrom&&e.t_s<=t&&(!busy||!['user_command','user_question','photo_capture'].includes(e.kind)))
    if(e)enqueue(e)
  }
  function append(id,line){
    const log=$(id)
    log.append(document.createTextNode(JSON.stringify(line)+'\n'))
    if(log.childNodes.length>300)log.firstChild.remove()
    if(log.parentElement.open)log.scrollTop=log.scrollHeight
  }
  function wire(row){
    append('wire',row)
    if(row.replaced&&row.close_code===1000)$('takeover').hidden=false
    if(row.http_status||row.error)report('导览连接异常 · '+(row.http_status||row.error))
    if(!row.frame)return
    const {type,payload:p={}}=row.frame
    if(row.direction==='up'&&p.event==='motion'){
      const gait=isEn()?{STOPPED:'STOPPED',SLOW_WALK:'SLOW',NORMAL_WALK:'WALK',FAST_WALK:'FAST'}:{STOPPED:'静止',SLOW_WALK:'慢走',NORMAL_WALK:'常走',FAST_WALK:'快走'}
      $('motionStatus').textContent=(isEn()?'Sent ':'上报 ')+gait[p.trustedState]
    }
    if(row.direction!=='down')return
    if(type==='bluetooth.location'){
      location=locationLabel(p)
      const empty=!location&&p.area===null&&p.hall==null&&p.floor==null
      $('scanStatus').toggleAttribute('data-outside',empty)
      $('scanStatus').title=$('scanStatus').textContent=empty?(isEn()?'Outside entrance BLE range (empty scan)':'已走出入口蓝牙圈（空扫）'):location
      if(last)last.area=$('scanStatus').textContent
      if(auto&&online&&location){auto=false;$('startTour').click()}
    }
    if(type==='llm.stream.delta'&&(blocked.unworn||blocked.background))return
    feed.wire(type,p)
    const rid=p.requestId
    if(rid)update(orders.get(rid),type,p)
    const badge=acousticByRequest.get(rid)
    if(badge&&type==='presentation.command'){
      badge.textContent=badge.textContent.replace('已发送，待观察','收到播报指令')
    }else if(badge&&type==='task.completed'){
      badge.textContent=badge.textContent.replace('已发送，待观察','任务完成，未见播报指令')
    }else if(badge&&['task.failed','task.expired','task.cancelled','error'].includes(type)){
      badge.textContent+=' · '+type
    }
    if(rid&&request?.rid===rid){
      if(type==='assistant.progress')progress=p.text||p.phase||''
      if(type==='llm.stream.delta'||type==='presentation.command')firstWord??=Math.round((now()-request.at)*1000)
      if(type==='presentation.command')request.answered=true
      if(['task.completed','task.failed','task.cancelled','task.expired','error'].includes(type)&&!request.answered){
        const order=orders.get(rid)
        if(type==='task.completed'&&order&&!order.done)update(order,'failed',{reason:'任务结束，未收到回答'})
        request=null
      }
    }
    if(last&&type==='llm.stream.delta'&&!voice.busy&&canHear()){
      const id=rid||p.taskId
      last.row.heard={message_id:id,text:(last.row.heard?.message_id===id?last.row.heard.text:'')+(p.delta||''),source:'问答'}
    }
  }
  function connectionState(state,simulated=false,reason){
    const en=isEn()
    $('connection').dataset.state=$('wifi').dataset.state=state
    $('connection').dataset.simulated=$('wifi').dataset.simulated=String(!!simulated)
    $('connection').dataset.unexpected=$('wifi').dataset.unexpected=String(!!reason)
    $('wifi').textContent=en?(simulated?'Link Cut':reason?'Disconnected':
      ({online:'Connected',offline:'Disconnected',terminated:'Terminated',
      reconnecting:started?'Reconnecting':'Connecting',idle:'Standby'})[state]):
      (simulated?'已模拟断网':reason?'连接意外断开':
      ({online:'已连接',offline:'连接意外断开',terminated:'已终止',
      reconnecting:started?'重连中':'连接中',idle:'待连接'})[state])
  }
  const pendingInject=new Map()
  function ack(key,reason='',requestId=null,status=null){
    const action=pendingInject.get(key)
    if(!action)return
    pendingInject.delete(key)
    const finalStatus=status||(reason?'failed':'executed')
    send({type:'inject.ack',inject_id:action.inject_id,status:finalStatus,
      actual_s:elapsed(),requestId,reason})
    if(finalStatus==='executed'&&action.kind==='wear_toggle'&&!action.wearing&&action.duration_s){
      gate.rewear=setTimeout(()=>enqueue({kind:'wear_toggle',wearing:true,key:key+':restore'}),action.duration_s*1000)
    }
  }
  function message(m){
    if(m.type==='snapshot.request'){
      let jpeg
      try{jpeg=camera(elapsed()).jpeg_base64}catch{ /* server can return the last saved frame */ }
      send({type:'snapshot.reply',snapshot_id:m.snapshot_id,jpeg})
      return
    }
    if(m.type==='live.inject'){
      const key='inject:'+m.inject_id
      const e={...m.params,kind:m.kind,key,inject_id:m.inject_id}
      pendingInject.set(key,e)
      if(!pilot?.active||!started||closing)return ack(key,'当前没有进行中的自动测试')
      if(['pause_here','turn_head','pace_scale','crowd_burst'].includes(m.kind))return ack(key,pilot.inject(m))
      if(!enqueue(e))ack(key,online?'当前无法执行该动作':'导览当前断连')
      return
    }
    const receipt=m.type==='acoustic'?m.event:m
    if(pendingInject.has(receipt.key)){
      const key=receipt.key,pending=pendingInject.get(key)
      const isSpeechPhoto=pending&&pending.with_photo&&['user_question','user_command'].includes(pending.kind)
      const isPhotoFallbackWarn=isSpeechPhoto&&(m.type==='photo.status'&&m.status==='failed'||m.type==='warning'&&m.photo_fallback_to_text)
      if(isPhotoFallbackWarn){ /* wait for degraded text-only sent receipt */ }
      else if(m.type==='warning'||m.status==='failed')ack(key,m.reason||m.error||'执行失败')
      else if(m.type==='acoustic')ack(key,receipt.status==='sent'?'':receipt.detail||'未发出',receipt.requestId)
      else if(m.type==='stopped')ack(key,m.active?'':'当前无播放')
      else if(m.type==='sent'&&m.photo_fallback_to_text)ack(key,m.reason||'拍照上传失败，已降级纯语音发送',m.requestId,'degraded_text_only')
      else if(m.type==='sent'||m.type==='device'||m.type==='photo.status'&&m.status==='delivered'&&
        pending.kind==='photo_capture')ack(key,'',m.requestId)
    }
    if(m.type==='scene'&&m.status!=='probing')m.scene_verdict={beat_id:m.beat_id,matched:m.matched,failed_reason:m.failed_reason}
    pilot?.receive(m)
    feed.message(m)
    const e=events.find(e=>e.key===m.key)
    switch(m.type){
      case 'signal':signalLevels(m);break
      case 'director':if(started)display();break
      case 'ready':
        target(m)
        break
      case 'connection':{
        const en=isEn()
        gate.simulated=m.simulated_offline
        online=m.state==='online'
        if(!online&&gate.sending)restoreDraft()
        $('network').textContent=en?(m.simulated_offline?'Restore':online?'Cut Link':'Reconnect'):(m.simulated_offline?'恢复':online?'断网':'重连')
        $('network').title=en?(m.simulated_offline?'Restore link':online?'Simulate link drop':'Reconnect'):(m.simulated_offline?'恢复联网':online?'模拟断网':'重新连接')
        $('network').setAttribute('aria-pressed',String(m.simulated_offline))
        $('network').disabled=closing||m.state==='terminated'||!online&&!m.simulated_offline&&!m.disconnect_reason
        connectionState(m.state,m.simulated_offline,m.disconnect_reason)
        used=m.used
        $('state').textContent=en?(m.simulated_offline?'Link cut (press X to restore)':
          m.disconnect_reason?'Disconnected ('+m.disconnect_reason+') · press X to retry':
          ({online:'Connected',offline:'Handshake failed — check Agent WS',terminated:'Session terminated',
          reconnecting:started?'Reconnecting…':'Connecting…'})[m.state]):
          (m.simulated_offline?'已人为模拟断网 · X 恢复联网':
          m.disconnect_reason?'服务连接意外断开（'+m.disconnect_reason+'）· X 重连':
          ({online:'导览已连接',offline:'首连失败，请检查 Agent 连接设置后重试',terminated:'导览已终止',
          reconnecting:started?'导览重连中':'正在连接导览…'})[m.state])
        if(online&&!started){
          started=true;begin=lastQuietAt=now();ambient.start(!!pilot)
          last={row:{connected:true},area:$('scanStatus').textContent}
          controls();change(true)
          if(auto&&location){auto=false;$('startTour').click()}
        }
        if(last){last.row.connected=online;last.t_s=m.t_s}
        if(gate.network&&m.simulated_offline){
          ack(gate.network.key)
          pilot?.receive({type:'network.applied',key:gate.network.key})
          update(gate.network,'applied',{reason:'已人为模拟断网'})
          gate.reconnectAt=now()+(gate.network.duration_s||8)
          gate.network=null
        }
        if(online)gate.reconnectAt=null
        display()
        break
      }
      case 'telemetry':
        m.time=m.t_s
        while(series.length&&series[0].time<=m.time-60)series.shift()
        series.push(m);sampleChanged=true
        break
      case 'capture.request':{
        if(!started||closing||blocked.unworn||blocked.background)break
        // Only ambient / legacy captures are governed by the spare-frame switch.
        const trigger=m.trigger??m.origin
        if(!independentCapture(twin(),trigger)&&!(caseEnv?.auto_capture??($('autoCapture').checked&&!$('autoCapture').disabled)))break
        let jpeg,exposedAt,encode_ms
        uploads.add(m.capture_id)
        try{
          const shot=camera(elapsed(),series.at(-1)?.sensor.capture_stable)
          jpeg=shot.jpeg_base64;exposedAt=shot.exposedAt
          encode_ms=shot.encodeMs
          remember(jpeg,m)
        }catch{report('自动拍图未能获取当前画面')}
        send({type:'photo_upload',source:'auto_system',capture_id:m.capture_id,trigger,jpeg,encode_ms,
          render_age_ms:jpeg&&twin()?Math.round(performance.now()-exposedAt):undefined})
        break
      }
      case 'photo.status':
        if(m.status==='uploading')uploads.add(m.capture_id)
        else uploads.delete(m.capture_id)
        uploading=uploads.size>0
        if(m.elapsed_ms!=null)oss=m.elapsed_ms
        if(m.status==='failed')update(events.find(v=>v.key===m.key),'failed',{reason:m.error})
        remember(null,m);display()
        break
      case 'scene':remember(null,m);break
      case 'acoustic':acoustic(m.event);break
      case 'wire': wire(m.data);break
      case 'log': append('agentLog',m.data);break
      case 'sent':
        update(e,'sent',m)
        if(m.requestId){
          feed.sent(m.requestId,m.text||gate.sending?.text,gate.sending?.control,gate.sending?.jpeg)
          orders.set(m.requestId,e)
          request={rid:m.requestId,injected:m.key?.startsWith("inject:"),text:m.text||gate.sending?.text,at:gate.sending?.at??now()}
          firstWord=firstAudio=null;progress=''
        }
        if(gate.sending?.key===m.key)gate.sending=null
        if(!voice.busy)phase('')
        else display()
        break
      case 'presentation.command':
        if(last)last.row.heard={text:m.text,message_id:m.messageId,source:({tour:'导览',proactive_guide:'蓝牙'})[m.expert]||'问答'}
        if(m.requestId&&m.requestId===request?.rid){
          request.answered=true
          firstWord??=Math.round((now()-request.at)*1000)
        }
        if(last)last.row.speech_progress=null
        voice.play(m,last?.row)
        break
      case 'audio.rejected':{
        const reason='已拒播（'+m.reason+'）'
        update(orders.get(m.requestId),'failed',{reason})
        const badge=acousticByRequest.get(m.requestId)
        if(badge)badge.textContent+=' · '+reason
        if(m.requestId&&request?.rid===m.requestId){
          request=null
          if(!voice.busy)phase('')
        }
        if(last&&(!last.row.heard||last.row.heard.ended||last.row.heard.message_id===m.requestId||last.row.heard.message_id===m.messageId)){
          last.row.heard=null
          last.row.speech_progress=null
        }
        report(reason)
        break
      }
      case 'audio.clear':
        voice.clear(m.play_id,m.reason)
        if(last?.row.heard?.message_id===m.messageId){
          if(m.reason==='finished')last.row.heard.ended=true
          else last.row.heard=null
          last.row.speech_progress=null
        }
        break
      case 'device':
        if(twin())showTwinSettings(m)
        blocked=m.blocked
        $('unworn').textContent=isEn()?(blocked.unworn?'Put On':'Take Off'):(blocked.unworn?'重戴':'摘镜')
        if(last&&(blocked.unworn||blocked.background)){
          last.row.heard=null
          last.row.speech_progress=null
        }
        for(const k of Object.keys(blocked))$(k).setAttribute('aria-pressed',String(blocked[k]))
        update(e,'applied',{reason:'设备状态已更新'})
        display()
        break
      case 'stopped':update(e,m.active?'applied':'failed',{reason:m.active?'已打断':'当前无播放'});break
      case 'warning':
        if(gate.sending&&(gate.sending.key===m.key||(!m.key&&!['auto_stop','auto_turn','ambient_asr_bleed'].includes(m.trigger)))){
          restoreDraft();display()
        }
        update(e,'failed',m);report(m.reason);break
      case 'fatal':report(m.reason);reset(m);break
      case 'closed':
        reset(m)
        if(m.run_id)openReplay(m.run_id).catch(()=>report('已保存，回放加载失败'))
        else report('已结束，未保存回放')
    }
  }
  function clearLocation(){
    location=''
    $('scanStatus').title=$('scanStatus').textContent=''
    $('scanStatus').removeAttribute('data-outside')
  }
  function reset(result){
    clearInterval(driveTimer)
    clearTimeout(gate?.rewear)
    pendingInject.clear()
    pilot=null;caseEnv=null
    resolveRun?.(result||{run_id:null,end_reason:'ws_disconnect'})
    resolveRun=null
    const was=started
    clearLocation()
    clearInterval(timer);timer=null;voice.clear();ambient.stop()
    ws?.close()
    ws=last=null;started=online=closing=uploading=false
    connectionState('idle')
    signalLevels({ble:'standard',wifi:'full'})
    $('askPhoto').checked=false
    $('utterance').value=''
    $('elapsed').textContent=$('elapsed').title=$('speechCadence').textContent=$('thinkTimer').textContent=''
    $('speechCadence').classList.remove('cold')
    $('setupDialog').close()
    $('takeover').hidden=true
    $('capsule').textContent=isEn()?'Idle':'安静中'
    $('network').textContent=isEn()?'Cut Link':'断网'
    $('network').title=isEn()?'Simulate link drop':'模拟断网'
    $('network').setAttribute('aria-pressed','false')
    $('subtitle').textContent=''
    $('progress').hidden=true
    $('unworn').textContent=isEn()?'Take Off':'摘镜'
    for(const k of ['background','unworn'])$(k).setAttribute('aria-pressed','false')
    feed.reset($('target').value)
    $('remaining').textContent=$('budget').textContent=''
    events=[];controls();target()
    if(was)change(false)
  }
  function end(save,reason='manual_stop'){
    if(closing)return
    if(pilot?.active&&save)return pilot.save(reason)
    pilot?.sync()
    closing=true;controls()
    if(timer!=null&&ws.readyState===WebSocket.OPEN)send({type:'end',save,end_reason:reason})
    else reset()
  }
  function takeOver(){
    if(!pilot?.active||closing)return
    pilot.takeOver()
    controls()
    report('已接管，预设事件已停止')
  }
  $('takeManual').onclick=takeOver
  document.addEventListener('visibilitychange',()=>pilot?.visibility(document.hidden))
  function start(options){
    const {config,ticket,frozen}=options||{}
    const photoPack=$('photoPack').value||null
    let manual
    if(!config&&!frozen&&twin())try{manual=twinConfig()}catch(e){return report(e.message)}
    const {venue,frame,recording,route:baseRoute}=current()
    const route=options?.route??baseRoute
    if(ws||recording)return
    if(!frame?.eye)return report(isEn()?'Waiting for 3D scene to finish loading…':'请等待 3D 画面就绪')
    if(!frozen&&!$('order').disabled){
      $('order').value=$('order').value.trim()
      if(!$('order').value)return report('请填写已核实测试订单号')
      if(!/^[\w.-]{1,96}$/.test($('order').value))return report('请检查订单号格式')
    }
    feed.reset($('target').value)
    $('currentAction').textContent=isEn()?'Connecting to Agent…':'正在连接导览…'
    caseEnv=frozen?.env
    if(caseEnv){
      ambient.stop()
      $('noise').value=caseEnv.noise
      $('noise').dispatchEvent(new Event('change'))
      $('autoCapture').checked=caseEnv.auto_capture
    }
    voice.unlock();ambient.unlock()
    if(options){
      pilot=autopilot({...options,route,venue,report,now,
        wake:ms=>{
          const run=pilot
          setTimeout(()=>{if(pilot===run&&!closing)run.advance()},ms+1)
        },
        read:()=>({session:elapsed(),online,location,stable:series.at(-1)?.sensor?.capture_stable,
          uploading:uploads.size>0,blocked:blocked.unworn||blocked.background,
          sending:!!gate.sending,starting:phaseName==='正在合成语音',
          injectPending:[...pendingInject.values()].some(e=>e.kind==='user_question')||
            !!(request?.injected&&(!request.answered||phaseName==='正在合成语音')),
          busy:voice.busy,thinking:!!(request&&!request.answered),speechSeconds:voice.playedSeconds,
          tourPlaying:voice.tourRemaining!=null,tourRemaining:voice.tourRemaining}),
        dispatch:event=>{
          const item=events.find(e=>e.key===event.key)
          return enqueue(item?Object.assign(item,event):event,undefined,undefined,event.source??'pilot')
        },
        progress:({detail,...data})=>{
          window.__toursimReportProgress?.(data.phase)
          const stages={CONNECT:'连接中',APPROACH:'入馆中',READY:'等候定位',START:'等待开场',
            ROUTE:'自动行走',CLOSING:'收尾中',SAVE:'保存中'}
          $('pilotState').title=$('pilotState').textContent=detail||stages[data.phase]
          if(timer!=null)send({type:'pilot',...data})
        },
        stop:reason=>end(true,reason)})
      $('pilotState').title=$('pilotState').textContent='连接中'
    }
    list(route)
    series.length=0;uploads.clear();sampleChanged=true
    orders=new Map();gate={alarm:silenceAlarm()};blocked={unworn:false,background:false}
    for(const k of Object.keys(blocked))$(k).setAttribute('aria-pressed','false')
    phaseName=progress=''
    clearLocation()
    $('motionStatus').textContent=''
    request=firstWord=firstAudio=oss=null
    used={user_turns:0,oss_uploads:0,tts_chars:0}
    auto=!pilot&&(twin()?!manual.commandless_start:$('autoStart').checked)
    $('agentLog').textContent=''
    $('wire').textContent=$('acousticList').textContent=''
    acousticByRequest.clear()
    $('demoCard').setAttribute('aria-pressed','false')
    connectionState('reconnecting')
    $('state').textContent=isEn()?'Connecting…':'正在连接导览…'
    const socket=ws=new WebSocket('/api/studio/live/ws')
    controls();display()
    socket.onopen=async()=>{
      if(socket!==ws)return
      // Keep the session clock and the first automatic/manual photo behind the same asset barrier.
      let ready
      try{ready=await cameraReady()}catch{ready=false}
      if(socket!==ws||closing)return
      if(!ready){
        reset({run_id:null,end_reason:'renderer_unavailable'})
        report('图形上下文或贴图未就绪，请重新开始实走')
        return
      }
      const chosenTarget=options?.targetOverride||caseEnv?.target||$('target').value
      const explicitWs=options?.agentWsOverride||$('agentWs')?.value?.trim()||undefined
      const resolvedWs=chosenTarget==='custom_ws'?explicitWs:undefined
      send({type:'start',target:chosenTarget,profile:caseEnv?.profile??$('realProfile').value,
        agent_ws:resolvedWs,lang:window.EVOREALM_LANG||'en',
        order:frozen?'':$('order').value,voice:caseEnv?.voice??$('voice').value,
        noise:caseEnv?.noise??$('noise').value,auto_capture:caseEnv?.auto_capture??$('autoCapture').checked,
        ...(frozen?{case_sha256:frozen.case_sha256,studio_boot_id:frozen.studio_boot_id}:{}),
        route_id:route.route_id,venue_id:venue.venue_id,pose:options?{...(current().frame?.p??frame.p),...options.player}:current().frame?.p??frame.p,
        config:caseEnv||config||{...manual,photo_pack:photoPack,density:$('density').value===''?null:Number($('density').value),photo_size:$('photoSize').value},
        ...(pilot?{autopilot:true,ticket,planned_route:route,gl_renderer:options.renderer,allow_live_inject:options.allow_live_inject,
          allow_software:config.allow_software===true}:{})})
      timer=setInterval(tick,200)
      if(pilot){
        signalLevels(config.signal)
        pilot.visibility(document.hidden)
      }
    }
    socket.onmessage=e=>{if(socket===ws)message(JSON.parse(e.data))}
    socket.onclose=()=>{if(socket===ws){reset();report('Studio 连接已关闭')}}
    if(pilot){
      driveTimer=setInterval(()=>{if(!closing)pilot?.advance()},100)
      return new Promise(resolve=>{resolveRun=resolve})
    }
  }
  $('liveStart').onclick=()=>start()
  $('cancelLink').onclick=$('discard').onclick=()=>end(false)
  $('liveStop').onclick=()=>end(true)
  $('interrupt').onclick=()=>interrupt()
  $('network').onclick=()=>enqueue({kind:'network_disconnect'})
  for(const k of ['unworn','background'])$(k).onclick=()=>enqueue({kind:k})
  $('startTour').onclick=()=>{
    auto=false
    enqueue({kind:'user_command',text:$('task').value||current().route.task_profile?.start_command||'开始导览'})
  }
  $('localPhoto').onclick=()=>$('file').click()
  $('file').onchange=async()=>{
    const file=$('file').files[0],session=ws
    $('file').value=''
    if(!file)return
    try{
      const image=await createImageBitmap(file)
      const jpeg=cameraJPEG(image,$('photoSize').value)
      image.close()
      const text=$('utterance').value.trim()
      if(ws===session&&enqueue({kind:'photo_capture',localPhoto:true,text,draft:text,with_photo:$('askPhoto').checked},jpeg))
        $('utterance').value=''
    }catch{report('无法读取照片，请选择有效图片')}
  }
  window.addEventListener('beforeunload',e=>{if(ws){e.preventDefault();e.returnValue=''}})
  window.addEventListener('evorealm:lang',e=>{
    const lang=e?.detail?.lang
    if(started&&online&&(lang==='en'||lang==='zh'))send({type:'set_lang',lang})
    target()
    signalLevels({
      ble:$('bleSignal').querySelector('[aria-pressed=true]')?.dataset.signal||'standard',
      wifi:$('wifiSignal').querySelector('[aria-pressed=true]')?.dataset.signal||'full',
    })
    if(started)display()
    else{
      connectionState('idle')
      $('capsule').textContent=isEn()?'Idle':'安静中'
    }
  })
  function preview(){
    feed.reset($('target').value)
    signalLevels({ble:'standard',wifi:'full'})
    connectionState('idle')
    $('capsule').textContent=isEn()?'Idle':'安静中'
    $('elapsed').textContent=$('speechCadence').textContent=$('motionStatus').textContent=''
    clearLocation()
  }
  return {start,takeOver,twinConfig,showTwinSettings,get pilot(){return pilot},reading,transmitPose,reposition,preview,signalLevels,stopAmbient:ambient.stop,enqueue,interrupt,autoStartAt,get active(){return started},get locked(){return !!ws},
    arcState(){
      if(!started)return {}
      return {hidden:blocked?.unworn||blocked?.background,waiting:!!(gate.sending||request||voice.busy),
        said:gate.sending?.text||request?.text,progress,photo:uploading&&!voice.busy,
        speaking:phaseName==='播报中',sample:voice.sample()}
    },
    get last(){return last},get events(){return events},get time(){return elapsed()}}
}
