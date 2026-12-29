import {clock} from './fpv_player.js'

const $=id=>document.getElementById(id)
const fmt=value=>value===undefined?(isEn()?'n/a':'未提供'):typeof value==='string'?value:JSON.stringify(value)
const axes=['1/3','1/2','2/3']
const keys=['action','id','match','expression','utterance','plan_delta','why']
const stamp=at=>Number.isFinite(at)?clock(at):'—'

export function isActivation(m){
  return m.stage==='activation'&&m.automatic===true&&!!m.task_id&&Number.isFinite(m.at_s)
}

export const observationLabel='定长观察收口（非全程完播）'
export const isObservation=m=>m.end_reason==='observation_complete'||m.closing_status==='observation_window'

export const isWriter=d=>(d.log_source??d.source??d.model)==='writer'
const isEn=()=>typeof window!=='undefined'&&window.EVOREALM_LANG==='en'

export function callSummary(d){
  if(isEn()){
    return [isWriter(d)?'Writer':'Director',d.action==='hold'?'hold':d.action,d.id,
      d.expression,d.compose_retry?'retry':'',d.reject&&'reject '+d.reject,
      d.compose_degraded_reason&&'degraded '+d.compose_degraded_reason,
      d.had_photo===true?'with-photo':d.had_photo===false?'no-photo':'',
      d.fallback_reason&&'fallback '+d.fallback_reason,d.rate_limited?'rate-limited':''].filter(Boolean).join(' · ')
  }
  return [isWriter(d)?'写者':'统筹',d.action==='hold'?'hold 暂缓':d.action,d.id,
    d.expression,d.compose_retry?'改写重试':'',d.reject&&'退回 '+d.reject,
    d.compose_degraded_reason&&'改写降级 '+d.compose_degraded_reason,
    d.had_photo===true?'带图':d.had_photo===false?'未带图':'',
    d.fallback_reason&&'降级 '+d.fallback_reason,d.rate_limited?'限流':''].filter(Boolean).join(' · ')
}

function speechPhase(row){
  return row.speech_phase??(row.speaking?'playing':'idle')
}

// Observe wire evidence without sending synthetic acknowledgements. A returned
// photo is a device hit, not proof the Agent actually attached it to a prompt.
export function twinObserver(){
  const requests=new Map(),foreground=new Set(),stops=[],reviews=new Map(),welcomes=new Map()
  const calls=[],details=[],writerDecisions=[]
  let arrival,activation,merged
  function rowsForCalls(){
    if(merged)return merged
    // A new actor can restart logical in the same connection. Only log rows count
    // when present. Older recordings may have checkpoints alone.
    const rows=(calls.length?calls:details).map(d=>({...d}))
    const available=new Set(rows)
    if(calls.length)for(const detail of details){
      let nearest,delta=Infinity
      for(const row of available){
        if(row.connection_gen!=null&&detail.connection_gen!=null&&row.connection_gen!==detail.connection_gen)continue
        if(row.action!==detail.action||(row.id??null)!==(detail.id??null))continue
        const distance=Math.abs(row.at_s-detail.at_s)
        if(distance<delta){nearest=row;delta=distance}
      }
      if(!nearest)continue
      available.delete(nearest)
      for(const k of keys)if(k in detail&&!(k==='expression'&&nearest.expression))nearest[k]=detail[k]
      for(const k of ['had_photo','llm_ms','fallback_reason','rate_limited','director_calls'])nearest[k]??=detail[k]
    }
    for(const row of rows)if('match' in row)row.visual_grounded=(row.match===true||row.match==='true')&&row.had_photo===true
    return merged=rows
  }
  function observe(m,at){
    if(m.type==='twin'){
      if(m.event==='arrival')arrival??=m.at_s
      else if(m.event==='stop')stops.push(m)
      else return false
    }else if(m.type==='director'){
      if(isActivation(m))activation??=m
      else if(m.stage==='checkpoint'){
        for(const axis of [m.due].flat())if(axes.includes(axis)&&!reviews.has(axis))reviews.set(axis,'待复评 '+stamp(m.at_s))
        for(const axis of [m.reviewed].flat())if(axes.includes(axis)&&!reviews.get(axis)?.startsWith('已复评'))
          reviews.set(axis,'已复评 '+stamp(m.at_s))
      }else if(m.stage==='decision_v1'||m.stage==='director_call_v1'){
        if(isWriter(m))writerDecisions.push(m)
        else{
          const target=m.stage==='director_call_v1'?calls:details
          target.push(m)
          merged=null
        }
      }
      else return false
    }else if(m.type==='wire'&&m.data.frame){
      const {type,messageId,payload:p={}}=m.data.frame
      const id=p.requestId
      if(type==='device.get_frame'&&id){
        if(!requests.has(id))requests.set(id,{at,ttl:p.ttlMs})
      }else if(type==='user.event'&&p.captureId)foreground.add(p.captureId)
      else if(type==='environment.event'&&requests.has(id)){
        const row=requests.get(id)
        if(p.event==='photo_capture_result')Object.assign(row,{status:p.status,reason:p.reason})
        else if(p.event==='photo_capture'&&p.origin==='requested')
          Object.assign(row,{status:'hit',capture:p.captureId,age:p.sampleElapsedMs-p.captureElapsedMs})
        else return false
      }else if(type==='presentation.command'&&messageId){
        const expert=p.responseMeta?.expert
        if((['proactive_guide','ble_guide'].includes(expert)||expert==='tour'&&/欢迎|welcome/i.test(p.text))&&!welcomes.has(messageId))
          welcomes.set(messageId,{at,expert})
      }else if(type==='presentation.command.reply'&&p.phase==='started'&&welcomes.has(p.messageId))
        welcomes.get(p.messageId).started=true
      else return false
    }else return false
    return true
  }
  function summary(){
    const rows=Array.from(requests.values()),hit=rows.filter(r=>r.status==='hit')
    const delay=activation?.activation_delay_s??(activation?.at_s-arrival)
    const nearby=[...welcomes.values()].filter(w=>Math.abs(w.at-activation?.at_s)<=30)
    const duplicate=nearby.some(a=>a.expert!=='tour')
    const count=(phase,status)=>stops.filter(r=>speechPhase(r)===phase&&(!status||r.status===status)).length
    const rowsV1=rowsForCalls()
    return {duplicate,delay:Number.isFinite(delay)&&delay>=0?delay:null,
      welcome:activation?duplicate?'疑似重复 · 需复核':'未见双迎宾指令':'未判定',
      requests:rows.length,hits:hit.length,shared:hit.filter(r=>foreground.has(r.capture)).length,
      expired:rows.filter(r=>r.status==='expired').length,
      failed:rows.filter(r=>r.status&&!['expired','hit'].includes(r.status)).length,
      pending:rows.filter(r=>!r.status).length,decisions:rowsV1.length,rows:rowsV1,
      writer_decisions:writerDecisions,
      holds:rowsV1.filter(d=>d.action==='hold').length,
      fallbacks:rowsV1.filter(d=>d.fallback_reason).length,limited:rowsV1.filter(d=>d.rate_limited).length,
      starting:count('starting'),startSuppressed:count('starting','suppressed'),startSent:count('starting','sent'),
      speaking:count('playing'),suppressed:count('playing','suppressed'),playingSent:count('playing','sent'),
      idleSent:count('idle','sent'),idle:count('idle'),
      reviews:axes.map(axis=>axis+' '+(reviews.get(axis)??'—')).join(' · ')}
  }
  function draw(){
    const s=summary(),decision=s.rows.at(-1),en=isEn()
    $('activationStatus').classList.toggle('amber',s.duplicate)
    if(en){
      const wStatus=!activation?'Pending':s.duplicate?'Duplicate suspected':'Clean (no double-welcome)'
      $('activationStatus').textContent='First indoor beacon '+stamp(arrival)+' · Activated '+stamp(activation?.at_s)+
        ' · Delay '+(s.delay==null?'pending':s.delay.toFixed(2)+'s')+'\nWelcome guard (30s) · '+wStatus
      $('frameCounts').textContent='On-demand frames '+s.requests+' · Hit '+s.hits+' (shared '+s.shared+') · Failed '+s.failed+
        ' · Expired '+s.expired+' · Pending '+s.pending
      $('frameLog').textContent=Array.from(requests,([id,r])=>[
        stamp(r.at),id,r.ttl+' ms',foreground.has(r.capture)?'shared':r.status||'pending',r.reason,r.capture,
        Number.isFinite(r.age)?'age '+r.age+' ms':''].filter(Boolean).join(' · ')).join('\n')
      $('stopCounts').textContent='Motion-stop · Starting '+s.starting+' (suppressed '+s.startSuppressed+', sent '+s.startSent+')'+
        ' · Speaking '+s.speaking+' (suppressed '+s.suppressed+', sent '+s.playingSent+') · Idle sent '+s.idleSent+'/'+s.idle
      $('stopLog').textContent=stops.map(r=>[stamp(r.at_s),speechPhase(r),r.status,r.reason,r.capture_id].filter(Boolean).join(' · ')).join('\n')
      $('checkpoints').textContent='Checkpoints · '+s.reviews
      $('decisionV1').textContent=decision?'Director '+s.decisions+' calls · Hold '+s.holds+' · Fallback '+s.fallbacks+' · Rate-lim '+s.limited+
        '\n'+stamp(decision.at_s)+' · '+callSummary(decision)+(decision.llm_ms==null?'':' · '+decision.llm_ms+' ms')+'\n'+
        keys.map(k=>k+'  '+(k==='why'&&decision[k]==null?'none':fmt(decision[k]))).join('\n'):'Waiting for director decisions'
      return
    }
    $('activationStatus').textContent='首个馆内信标 '+stamp(arrival)+' · 开团 '+stamp(activation?.at_s)+
      ' · 耗时 '+(s.delay==null?'待测':s.delay.toFixed(2)+' 秒')+'\n同拍迎宾（30 秒筛查） · '+s.welcome+
      [...welcomes.values()].filter(w=>Math.abs(w.at-activation?.at_s)<=30).map(w=>
        '\n'+stamp(w.at)+' '+w.expert+(w.started?' 已起播':' 收到指令')).join('')
    $('frameCounts').textContent='按需补拍 '+s.requests+' · 命中 '+s.hits+'（搭车 '+s.shared+'） · 拒拍或失败 '+s.failed+
      ' · 超时 '+s.expired+' · 无回执 '+s.pending
    $('frameLog').textContent=Array.from(requests,([id,r])=>[
      stamp(r.at),id,r.ttl+' ms',foreground.has(r.capture)?'搭车':r.status||'未回',r.reason,r.capture,
      Number.isFinite(r.age)?'图龄 '+r.age+' ms':''].filter(Boolean).join(' · ')).join('\n')
    $('stopCounts').textContent='停稳识别 · 起播中 '+s.starting+'（抑制 '+s.startSuppressed+'，发出 '+s.startSent+'）'+
      ' · 在播 '+s.speaking+'（抑制 '+s.suppressed+'，发出 '+s.playingSent+'） · 静默发出 '+s.idleSent+'/'+s.idle
    $('stopLog').textContent=stops.map(r=>[stamp(r.at_s),({starting:'起播中',playing:'在播',idle:'静默'})[speechPhase(r)],r.status,r.reason,r.capture_id].filter(Boolean).join(' · ')).join('\n')
    $('checkpoints').textContent='复评 · '+s.reviews
    $('decisionV1').textContent=decision?'统筹 '+s.decisions+' 次 · 暂缓 '+s.holds+' · 降级 '+s.fallbacks+' · 限流 '+s.limited+
      '\n'+stamp(decision.at_s)+' · '+callSummary(decision)+(decision.llm_ms==null?'':' · '+decision.llm_ms+' ms')+'\n'+
      keys.map(k=>k+'  '+(k==='why'&&decision[k]==null?'未提供':fmt(decision[k]))).join('\n'):'等待统筹决策'
  }
  return {observe,draw,summary,get decision(){return rowsForCalls().at(-1)}}
}

export function beaconLayout(m){
  const layout=m.beacon_layout??m.catalog_beacon_layout??m.ble?.beacon_layout??m.condition?.ble?.beacon_layout
  if(layout==='beacons_dense_future')return 'dense_future'
  if(layout==='beacons')return 'venue_default'
  if(layout)return layout
  const dense=m.config?.v1_faults?.dense_beacons
  return dense===true?'dense_future':dense===false?'venue_default':null
}

export function twinSummary(run){
  const m=run.manifest
  if(!['demo','custom_ws'].includes(m.track))return null
  const observer=twinObserver()
  for(const data of run.wire??[])observer.observe({type:'wire',data},data.t_s??(data.ms-m.offset_ms)/1000)
  for(const row of m.twin_events??[])observer.observe({...row,type:'twin'})
  for(const row of run.decisions??[])observer.observe({...row,type:'director'})
  if(!run.decisions?.some(d=>d.stage==='director_call_v1'))for(const row of m.director_calls_log??[])
    observer.observe({...row,type:'director',stage:'director_call_v1',had_photo:row.photo,fallback_reason:row.fallback})
  const s=observer.summary()
  s.beacon_layout=beaconLayout(m)
  s.frame_protocol=m.frame_protocol??null
  s.frame_tasks=m.frame_tasks??null
  if(!s.frame_tasks&&Array.isArray(m.capture_results)){
    const tasks=m.capture_results.filter(x=>x.trigger==='requested')
    const delivered=tasks.filter(x=>x.status==='delivered').length
    s.frame_tasks={total:tasks.length,delivered,delivery_rate:tasks.length?delivered/tasks.length:null}
  }
  for(const k of ['arrival_at_s','perception_credible_at_s','auto_activated_at_s','first_audio_at_s',
    'late_activation_recovery','unactivated_route_windows','ble_stats'])s[k]=m[k]??null
  if(!Array.isArray(run.wire))for(const key of ['requests','hits','shared','expired','failed','pending','welcome'])s[key]=null
  if(!Array.isArray(m.twin_events))s.starting=s.startSuppressed=s.startSent=s.playingSent=s.speaking=s.idle=s.suppressed=s.idleSent=null
  if(!Array.isArray(run.decisions))s.reviews=null
  if(!Array.isArray(run.decisions)&&!Array.isArray(m.director_calls_log))s.decisions=s.holds=s.fallbacks=s.limited=s.rows=null
  return s
}

export function accounts(p){
  const labels={local:'本区本次',zone_total:'区累计',pending:'待归属',visit:'全场',overall:'全局',route:'沿线',gate:'门区',extras:'环境'}
  const unit={seconds:'秒',duration_s:'秒',distance_m:'米',walk_m:'米',walk_distance_m:'米',gap_s:'秒缺口',visit_no:'次到访'}
  function describe(value){
    if(typeof value!=='object'||Array.isArray(value))return fmt(value)
    return Object.entries(value).map(([k,v])=>unit[k]&&Number.isFinite(v)?
      Number(v.toFixed(2))+' '+unit[k]:k+' '+fmt(v)).join(' · ')
  }
  return Object.entries(labels).filter(([key])=>p?.[key]!=null).map(([key,label])=>label+'  '+describe(p[key])).join('\n')
}
