import {isWriter} from './twin.js'
import {tourControl} from './activity.js'

export const REDLINE_THRESHOLDS={
  qa_latency:{text:[5,8],image:[8,12],timeout:60},
  control_ack_latency:8,
  restart_after_interrupt:{played:6,gap:600,minChars:8},
  dead_air:{limits:[30,45],leisurelyLimits:[38,42],reconnect:15},
  early_end:{minimum:2400,limits:[300,600]},
  photo_dropped:{minimum:5,rate:.2,proxyAge:40,proxyDistance:2}
}
export const ruleNames={
  qa_latency:'问答慢',control_ack_latency:'纯调节确认慢',restart_after_interrupt:'打断后复读或跳段',dead_air:'异常冷场',
  early_end:'提前讲完',photo_dropped:'现场图漏用',bookmark_misend:'暂离误终结',motion_stop_coexistence:'停稳识别与导览冲突'
}
const owners={qa_latency:'问答链路 / 首包 TTS',control_ack_latency:'前台调节确认',restart_after_interrupt:'导演续讲',dead_air:'导演排程',
  early_end:'节奏与时长预算',photo_dropped:'现场抓拍锚点 / 导演取图',bookmark_misend:'出口暂离处理',motion_stop_coexistence:'停稳识别 / 播报并发'}
const limits=REDLINE_THRESHOLDS
const num=Number.isFinite
const list=value=>Array.isArray(value)?value:[]
const rank=(value,[amber,red])=>value>red?'red':value>amber?'amber':null
const overlap=(spans,a,b)=>spans.some(([l,r])=>l<=b&&r>a)
const seconds=s=>s.toFixed(1)+' 秒'

export function replayOffset(m,wire){
  if(num(m.offset_ms))return m.offset_ms
  let offset
  for(const w of wire)if(w.t_s>0&&num(w.ms))offset=Math.min(offset??Infinity,w.ms-w.t_s*1000)
  return offset
}

// Convert state changes to half-open intervals without assuming a regular sampling rate.
function intervals(rows,flag,end){
  const spans=[]
  let start
  for(const row of rows){
    const on=flag(row)
    if(on==null||!num(row.at))continue
    if(on)start??=row.at
    else if(start!=null){spans.push([start,row.at]);start=null}
  }
  if(start!=null)spans.push([start,end])
  return spans
}

export function speechSource(p){
  const meta=p.responseMeta??p.response_meta
  return p.speech_source??p.speechSource??meta?.speech_source??meta?.speechSource??((p.expert??meta?.expert)==='control'?'control':undefined)
}

function context(run){
  const m=run.manifest,wire=list(run.wire),trace=list(run.trace)
  const duration=m.duration_s??m.route?.duration_s??(trace.at(-1)?.t_s+1)
  const offset=replayOffset(m,wire)
  const time=ms=>Math.max(0,(ms-(offset??0))/1000)
  const at=r=>num(r.ms)?time(r.ms):r.t_s
  const decisions=list(run.decisions).filter(d=>num(d.at_s)).map(d=>({...d,at:d.at_s})).sort((a,b)=>a.at-b.at)
  const states=decisions.filter(d=>d.stage==='state')
  const texts=new Map(),taskReq=new Map(),completed=new Map(),failed=new Map(),failures=new Map(),controlIds=new Set(),knowledge=new Set(),users=[],shutters=[]
  for(const w of wire){
    const f=w.frame??w,p=f.payload??{},id=p.requestId
    if(f.type==='task.created'&&p.taskId&&p.requestId)taskReq.set(p.taskId,p.requestId)
    if(f.type==='presentation.command'&&f.messageId)texts.set(f.messageId,p)
    if(w.direction==='up'&&num(at(w))){
      if(num(p.captureElapsedMs)&&num(p.sampleElapsedMs)&&p.captureElapsedMs<=p.sampleElapsedMs)
        shutters.push({at:at(w),capture:at(w)-(p.sampleElapsedMs-p.captureElapsedMs)/1000})
      if(f.type==='user.event'&&!(p.scene==='stop'&&['motion','local_auto'].includes(p.origin))){
        const text=p.text||''
        const command=tourControl(text,true,true)||(/^改为\s*[1-9]\d{0,2}\s*分钟[。！!]?$/u.test(text.trim())?'duration':null)
        users.push({...p,at:at(w),command})
      }
    }
    if(!id||w.direction==='up')continue
    if(f.type==='task.completed'&&num(at(w)))completed.set(id,at(w))
    if(['error','task.failed','task.cancelled','task.expired'].includes(f.type)&&num(at(w))){
      if(!failed.has(id))failed.set(id,at(w))
      if(f.type!=='task.cancelled'&&!failures.has(id))failures.set(id,at(w))
    }
    if(f.type==='assistant.tool'&&(p.name==='venue.tour_control'||p.name==='tour.control'))controlIds.add(id)
    if(f.type==='assistant.tool'&&/^(knowledge\.|venue\.knowledge|qa\.)/.test(p.name))knowledge.add(id)
  }
  const history=m.playback??run.playback
  const played=list(history).filter(p=>num(p.playing_at_ms)).map(p=>{
    const cmd=texts.get(p.messageId)??{}
    const ackFiller=Boolean(p.ack_filler||p.ackFiller||cmd.ack_filler||cmd.ackFiller||cmd.metadata?.ack_filler||cmd.metadata?.ackFiller)
    const reqId=p.requestId??(ackFiller?(cmd.requestId??(cmd.taskId?taskReq.get(cmd.taskId):undefined)):undefined)
    return {...p,requestId:reqId,at:time(p.playing_at_ms),
      end:num(p.ended_at_ms)?time(p.ended_at_ms):null,text:cmd.text??p.text??'',
      ack_filler:ackFiller,
      speech_source:speechSource(p)??speechSource(cmd)}
  }).sort((a,b)=>a.at-b.at)
  const tours=played.filter(p=>(p.expert==='tour'||(!p.expert&&p.speech_source==='proactive'))&&p.speech_source!=='control')
  const actions=list(m.actions).map(r=>({...r,at:at(r)})).sort((a,b)=>a.at-b.at)
  const end=duration||Infinity
  const offline=[...intervals(trace.map(r=>({at:r.t_s,connected:r.connected})),r=>r.connected==null?null:!r.connected,end),
    ...intervals(actions,r=>r.type==='network'?r.offline:null,end)]
  const blocked=['unworn','background'].flatMap(type=>intervals(actions,r=>r.type===type?r.value:
    type==='unworn'&&r.type==='wear_toggle'?!r.wearing:null,end))
  const v1=['demo','custom_ws'].includes(m.track),quiet=[]
  const noise=list(m.acoustic_events??m.acoustics??run.summary?.anomalies).map(e=>({...e,at:at(e)}))
  const noiseIds=new Set(noise.map(e=>e.requestId))
  const visitorTurns=users.filter(u=>!noiseIds.has(u.requestId)&&!['ambient_bleed','ambient_asr_bleed'].includes(u.origin))
  if(v1)for(const u of visitorTurns){
    const text=u.text?.trim()??''
    if(['start','resume','advance'].includes(u.command)||/继续讲|接着讲|不用停|别停/.test(text)){
      if(quiet.at(-1)?.[1]===end)quiet.at(-1)[1]=u.at
    }else if(u.command==='end'||/问完(?:这个|这题|这道题|这个问题)?(?:我就|就)(?:走|撤|离开)|问完这个[。！!]*$|这题就走|就撤[了吧。！!]*$|不用再[讲说]了|别再[讲说]了|先到这里|结束吧|^(?:闭嘴|再见|别讲了|不用讲了|静音)[。！!]*$/.test(text)){
      if(quiet.at(-1)?.[1]!==end)quiet.push([u.at,end])
      u.requestedClose=true
    }
  }
  for(const u of users){
    const id=u.requestId
    if(!id)continue
    const replies=played.filter(p=>p.requestId===id&&p.at>=u.at)
    const control=v1&&replies.find(p=>p.speech_source==='control')
    if(!control&&!u.command&&!controlIds.has(id)&&!u.requestedClose)continue
    const actual=replies.find(p=>substantiveAnswer(p,knowledge.has(id),u.command))
    if(actual||!control&&knowledge.has(id)&&(!controlIds.has(id)||v1)){
      u.answer=actual
      u.answeredAsQuestion=true
    }else if(v1){
      const ack=control||replies.find(p=>!['tour','ble_guide','proactive_guide'].includes(p.expert))
      if(ack||controlIds.has(id)&&(!u.command||['shorter','normal','detailed','duration'].includes(u.command))){
        u.controlAck=true
        u.ack=ack
        if(ack)ack.speech_source='control'
      }
    }
  }
  const accepted=users.filter(u=>u.command&&(!u.answeredAsQuestion||controlIds.has(u.requestId))&&completed.has(u.requestId)).map(u=>({...u,at:completed.get(u.requestId)}))
    .sort((a,b)=>a.at-b.at)
  return {m,trace,duration,decisions,records:run.decisions,states,users,accepted,controlIds,completed,failed,failures,played,tours,actions,offline,quiet,
    wire,history:list(history),at,time,
    perceptions:list(m.perception_events??run.perception_events),
    noise,visitorTurns,
    blocked,shutters,frames:list(run.frames_index??run.frames),hasHistory:Array.isArray(history),
    director:['demo','custom_ws','legacy_fixture','legacy_proxy'].includes(m.track),userEnd:users.some(u=>u.command==='end'),waiting:[]}
}

// A control can also lead to a substantive foreground answer. Do not
// reclassify a short acknowledgement merely because the speaker was QA.
export function substantiveAnswer(play,lookup,command){
  if(play?.ack_filler||speechSource(play)==='ack_filler')return false
  if(speechSource(play)==='control')return false
  if(speechSource(play)==='qa')return true
  if(!['qa','auto_knowledge','explain','knowledge'].includes(play.expert))return false
  const text=play.text?.trim()??''
  if(command==='remaining'&&!lookup&&/剩余时间|剩余时长|还剩|导览.{0,12}(?:结束|没有|分钟)|minutes? left/i.test(text))return false
  if(!lookup&&text.length<=24&&/^(?:好嘞|没问题|行|收到|明白|那我|咱们|我会|后面|接下来).*(?:通俗|好玩|简短|短点|重点|简单|孩子|小朋友|少讲|多讲|慢点)/.test(text))return false
  if(/^(?:好的?|收到|明白|没问题|可以)[，,。!！ ]*(?:我会|接下来|后面|我)?(?:讲|说|介绍)?(?:得)?(?:详细|简短|慢|快|短|细|少)?(?:一点|点)?[。!！ ]*$/.test(text))return false
  if(lookup||['auto_knowledge','explain'].includes(play.expert))return true
  if(!text)return play.char_count>24
  return text.length>24||!/^(?:好|行|可以|收到|明白|没问题|接下来|已经|已为|我会|暂停|导览|讲解|OK|Sure)/i.test(text)
}

function controlAcks(c,r,issue){
  r.control_acks=[]
  for(const u of c.visitorTurns){
    if(!u.controlAck)continue
    const stop=u.ack?.at??c.duration
    if(!num(stop)||stop<u.at||!c.hasHistory)continue
    const wait=stop-u.at
    const failed=c.failures.get(u.requestId)<=stop
    r.control_acks.push({requestId:u.requestId,wait_s:u.ack?wait:null,wait_lb:u.ack?null:wait,failed})
    r.samples++
    if(u.ack)r.worst=Math.max(r.worst??0,wait)
    if(failed||wait>limits.control_ack_latency)
      issue('red',u.at,failed?'纯调节失败':(u.ack?'纯调节确认 ':'纯调节未确认 · 至少 ')+seconds(wait),{requestId:u.requestId})
    else if(!u.ack)issue('amber',u.at,'纯调节未见起播',{requestId:u.requestId})
  }
}

function speechShares(c){
  const duration={tour:0,qa:0,control:0}
  for(const p of c.played){
    const kind=p.speech_source==='control'?'control':p.expert==='tour'?'tour':
      p.speech_source==='qa'||['qa','auto_knowledge','explain','knowledge'].includes(p.expert)?'qa':null
    if(!kind)continue
    const seconds=p.actual_audio_s>0?p.actual_audio_s:p.end!=null?p.end-p.at:0
    if(seconds>0)duration[kind]+=seconds
  }
  const total=duration.tour+duration.qa+duration.control
  return total?Object.fromEntries(Object.entries(duration).map(([k,v])=>[k,v/total])):null
}

function qa(c,r,issue){
  const {m,visitorTurns:turns,completed,actions}=c,threshold=limits.qa_latency
  Object.assign(r,{superseded:0,offline:0,weak:0,questions:[],late_failures:[]})
  const question=u=>u?.requestId&&u.text?.trim()&&!u.controlAck&&(u.answeredAsQuestion||(!u.command&&!c.controlIds.has(u.requestId)&&
    (!u.requestedClose||/[?？]|为什么|怎么|多少|什么/.test(u.text))))
  let chain=null
  for(const [i,u] of turns.entries()){
    const id=u.requestId
    if(!question(u)){chain=null;continue}
    const play=u.answeredAsQuestion?u.answer:c.played.find(p=>p.requestId===id&&p.at>=u.at&&!p.ack_filler&&!['tour','ble_guide','proactive_guide'].includes(p.expert))
    const filler=c.played.find(p=>p.requestId===id&&p.at>=u.at&&p.ack_filler)
    const firstAudio=filler&&(!play||filler.at<play.at)?filler:play
    const next=turns[i+1]?.at??Infinity
    const failure=c.failures.get(id)
    const failed=num(failure)&&!(play?.at<failure)
    if(num(failure)&&!failed)r.late_failures.push({requestId:id,at_s:failure,played_at_s:play.at})
    if(!c.hasHistory&&!failed)continue
    const end=num(c.duration)?c.duration:play?.at??c.failed.get(id)??completed.get(id)
    const stop=Math.min(next,end,firstAudio?.at??Infinity)
    if(!num(stop)||stop<u.at)continue
    const superseded=next<Math.min(end,firstAudio?.at??Infinity)
    if(superseded)r.superseded++
    const answered=!!firstAudio&&firstAudio.at<=stop
    c.waiting.push([u.at,Math.min(stop,u.at+threshold.timeout,c.failed.get(id)??Infinity,answered?Infinity:completed.get(id)??Infinity)])
    const offline=overlap(c.offline,u.at,stop)||overlap(c.blocked,u.at,stop)
    if(offline)r.offline++
    const wifi=actions.findLast(a=>a.at<=u.at&&a.type==='signal'&&a.wifi)?.wifi??m.config?.signal?.wifi??m.signal?.wifi
    const weak=['weak','poor'].includes(wifi)
    const key=actions.find(a=>a.requestId===id)?.key
    const frame=c.frames.find(f=>f.requestId===id||key!=null&&f.key===key)
    const photoFallback=Boolean(actions.find(a=>a.requestId===id)?.photo_fallback_to_text||
      (frame&&frame.status==='failed'&&!u.imageUrl&&!u.captureMode&&u.scene!=='intention'))
    const image=Boolean(!photoFallback&&(u.imageUrl||u.captureMode||u.scene==='intention'||(frame&&frame.status!=='failed')))
    const wait=stop-u.at,upload=frame?.oss?.elapsed_ms
    const bounds=image?threshold.image:threshold.text
    // A rapid re-ask continues the same unanswered wait. Stop at a control, answer or failure.
    if(!play&&!failed&&superseded&&wait<=threshold.text[1]&&question(turns[i+1])){
      chain??={at:u.at,requestId:id,image,weak,limit:bounds[1]}
      continue
    }
    if(chain){
      const lb=stop-chain.at
      const blocked=overlap(c.offline,chain.at,stop)||overlap(c.blocked,chain.at,stop)
      if(lb>chain.limit){
        r.samples++
        if(chain.weak)r.weak++
        r.questions.push({requestId:chain.requestId,wait_s:null,wait_lb:lb,superseded:true,
          failed:false,offline:blocked,weak:chain.weak,image:chain.image,upload_ms:null})
        issue(blocked||chain.weak?'amber':'red',chain.at,'连续追问无回应 · 至少 '+seconds(lb),{requestId:chain.requestId})
      }
      chain=null
    }
    const overdue=!answered&&wait>bounds[1]
    if(!failed&&!overdue&&(offline||(!answered&&!completed.has(id))))continue
    const severity=failed||overdue?'red':answered?rank(wait,bounds):'amber'
    r.samples++
    if(weak)r.weak++
    r.questions.push({requestId:id,wait_s:answered?wait:null,wait_lb:answered?null:wait,
      substantive_wait_s:play&&play.at>=u.at?play.at-u.at:null,has_ack_filler:!!filler,
      superseded,failed,offline,weak,image,photo_fallback:photoFallback,upload_ms:upload??null})
    if(answered)r.worst=Math.max(r.worst??0,wait)
    const detail=failed?'提问失败':answered?(wait>threshold.timeout?'提问超时后起播 ':'问答 ')+seconds(wait):
      (completed.has(id)?'任务完成但未播报':'提问无回应')+' · 至少 '+seconds(wait)
    if(severity)issue(weak||offline?'amber':severity,u.at,detail+(offline?' · 断连或设备受限':'')+' · '+(image?'带图':'文字')+
      (weak?' · 弱网档':'')+(num(upload)?' · 上传 '+seconds(upload/1000):''),{requestId:id})
  }
}

const normalize=text=>text.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
const bridge=/^(?:(?:咱们|我们)?接着刚才说[，,]|(?:(?:(?:咱们|我们)?(?:接着|继续)|(?:咱们|我们)(?:先把|把|顺着))[^。！？.!?]{0,36}|(?:let['’]s |we(?:'ll| will) )?(?:continue|resume|pick(?:ing)? up|carry on|back to)\b[^。！？.!?]{0,80})[。！？.!?])\s*/i
function restart(c,r,issue){
  const limit=limits.restart_after_interrupt
  const rates=c.tours.filter(p=>p.reply?.phase==='finished'&&p.text&&p.end>p.at)
    .map(p=>p.text.length/(p.end-p.at)).sort((a,b)=>a-b)
  const mid=Math.floor(rates.length/2)
  const cps=rates.length?(rates[mid]+rates[Math.floor((rates.length-1)/2)])/2:null
  const starts=new Map(c.decisions.filter(d=>d.stage==='started'&&d.message_id).map(d=>[d.message_id,d]))
  r.cps=cps
  r.comparisons=[]
  for(const [i,p] of c.tours.entries()){
    const q=c.tours[i+1]
    if(!q||p.reply?.phase!=='interrupted'||p.end==null||p.end-p.at<limit.played||q.at<p.end)continue
    if(c.users.some(u=>u.at>=p.at&&u.at<=q.at&&/再讲一遍|再说一遍|没听清|重新讲|\brepeat\b|say (?:it|that) again/i.test(u.text)))continue
    const a=starts.get(p.messageId),b=starts.get(q.messageId)
    const same=c.director&&a?.reserved&&a.reserved===b?.reserved&&b.variant&&b.variant!=='resume'&&!b.variant.startsWith('resume_tail')
    const sentence=normalize(q.text.trim().replace(bridge,'').split(/[。！？.!?]/)[0])
    const chars=cps?Math.min(p.text.length,Math.floor((p.end-p.at)*cps)):0
    const heard=normalize(p.text.slice(0,chars))
    const comparable=heard.length&&sentence.length>=limit.minChars
    // Prefer the actual interrupted owner. Old logs have only the injection clock.
    const bleed=c.director&&a?.reserved&&b?.reserved&&a.reserved!==b.reserved&&
      c.noise.find(e=>e.kind==='ambient_asr_bleed'&&e.requestId&&
        (e.interrupted_message_id?e.interrupted_message_id===p.messageId:Math.abs(e.at-p.end)<1))
    const nearlyDone=(p.text.length>0&&chars>=p.text.length*.8)||a?.extended||a?.variant?.startsWith('short_closing')
    const skipped=bleed&&!nearlyDone&&c.tours.slice(i+1).every(t=>{
      const beat=starts.get(t.messageId)?.reserved
      return beat&&beat!==a.reserved
    })
    if(!same&&!comparable&&!skipped)continue
    const index=comparable?heard.indexOf(sentence):-1
    const pos=comparable?normalize(p.text).indexOf(sentence):-1
    const overlap_chars=pos<0?0:Math.max(0,Math.min(sentence.length,heard.length-pos))
    r.samples++
    r.comparisons.push({message_id:q.messageId,heard_chars:chars,sentence_chars:sentence.length,
      overlap_chars,index,same_beat_restart:!!same})
    if(skipped)issue('amber',q.at,'串音后跳段未续讲',
      {message_id:q.messageId,previous_message_id:p.messageId,requestId:bleed.requestId})
    if(!same&&index<0)continue
    const gap=q.at-p.end
    r.worst=Math.max(r.worst??0,p.end-p.at)
    issue(gap>limit.gap?'amber':'red',q.at,'打断后复读 · '+(index===0?'首句重念':index>0?'已听句重念':'同段重新起播')+
      (gap>limit.gap?' · 间隔超过 10 分钟':''),{message_id:q.messageId,previous_message_id:p.messageId})
  }
}

function holdCategory(d){
  const kind=d.hold_kind
  if(['bookmark','transition','free_view','announced_free_view'].includes(kind))
    return kind==='announced_free_view'?'free_view':kind
  if(['free_view','announced_free_view','transition'].includes(d.standby_kind))
    return d.standby_kind==='transition'?'transition':'free_view'
  return d.standby_kind||d.hold_reason_code?'standby':kind
}

const holdFields=['standby_kind','hold_reason_code','trigger_reason','reused_standby']
function withdrawals(value){
  return [value].flat().flatMap(item=>{
    const id=typeof item==='string'?item:item?.id
    if(typeof id!=='string'||!id)return []
    return [typeof item?.reason_code==='string'&&item.reason_code?{id,reason_code:item.reason_code}:id]
  })
}
function observations(records,keys){
  const rows=[]
  for(const d of records){
    const row={at_s:d.at_s??null}
    for(const k of keys)if(k in d)row[k]=d[k]
    if('pending_withdrawn' in row&&typeof row.pending_withdrawn!=='boolean')
      row.pending_withdrawn=withdrawals(row.pending_withdrawn)
    if(Object.keys(row).length>1)rows.push(row)
  }
  return rows
}

// Mirror pacing.delivery_ledger for saved runs that predate the ledger.
// Keep proposals separate from execution and join the player by message ID.
function legacyDeliveryLedger(c){
  const titles=c.m.beat_titles
  if(!titles||typeof titles!=='object'||!Array.isArray(c.records)||!c.hasHistory)return null
  const stages=['planned','candidate','accepted_or_executed','withdrawn_or_deferred','started','finished']
  const empty=Object.fromEntries(stages.map(k=>[k,'缺证']))
  const rows=new Map()
  function include(id){
    if(typeof id!=='string'||!id)return
    if(!rows.has(id))rows.set(id,{id,...empty,evidence:[]})
    return rows.get(id)
  }
  Object.keys(titles).forEach(include)
  const receipts=new Map(c.history.filter(p=>p.messageId).map(p=>[p.messageId,p]))
  const records=observations(c.records,['queue_ids','authorized_ids','pending_withdrawn',...holdFields])
  let planned=false
  for(const d of c.records){
    const at_s=d.at_s??null
    function mark(id,stage,reason,at=at_s){
      const row=include(id)
      if(!row)return
      row[stage]=true
      row.evidence.push({stage,reason,at_s:at,message_id:d.message_id??null})
    }
    include(d.id)
    include(d.reserved)
    if('queue_ids' in d||'mandatory_ids' in d||Object.keys(d.plan_delta??{}).length)planned=true
    for(const id of list(d.mandatory_ids))mark(id,'planned','mandatory_script')
    for(const id of list(d.queue_ids))mark(id,'planned','queue')
    for(const id of list(d.authorized_ids))mark(id,'candidate','authorized')
    for(const item of withdrawals(d.pending_withdrawn))
      mark(item.id??item,'withdrawn_or_deferred',item.reason_code??'pending_withdrawn')
    for(const op of ['insert','prefer','defer','omit']){
      for(const id of list(d.plan_delta?.[op])){
        if(op==='omit'||op==='defer')include(id)?.evidence.push({stage:'proposal',reason:op,at_s})
        else mark(id,'planned',op)
      }
    }
    if(['speak','play','candidate'].includes(d.action))mark(d.id,'candidate','proposal')
    if(d.stage==='accepted')mark(d.id,'accepted_or_executed','device_command')
    if(d.stage!=='started')continue
    const id=d.reserved,p=receipts.get(d.message_id)
    mark(id,'accepted_or_executed','started_receipt')
    if(!num(p?.playing_at_ms)||(p.expert??'tour')!=='tour'||!rows.has(id))continue
    mark(id,'started','player',c.time(p.playing_at_ms))
    if(p.reply?.phase==='finished')mark(id,'finished','finished_receipt',num(p.ended_at_ms)?c.time(p.ended_at_ms):null)
    else if(['failed','interrupted'].includes(p.reply?.phase)&&rows.get(id).finished!==true)rows.get(id).finished=false
  }
  const segments=[...rows.values()],total=segments.length
  const counts=Object.fromEntries(stages.map(k=>[k,segments.filter(row=>row[k]===true).length]))
  return {source:'legacy_replay',denominator:'script_items',total,segments,counts,observations:records,
    planned_rate:total&&planned?counts.planned/total:null,started_rate:total?counts.started/total:null,
    finished_rate:total?counts.finished/total:null}
}

// Older recordings have no server-side timeline. Keep the historical net
// dead-air rule separate from elapsed silence, including both session edges.
function legacySilence(c){
  const end=c.duration
  if(!num(end)||end<0)return null
  const spans=[],gaps=[],timeline=[]
  const add=(a,b,k)=>{if(num(a)&&num(b)&&b>a&&b>0&&a<end)spans.push([Math.max(0,a),Math.min(end,b),k])}
  for(const p of c.played)add(p.at,p.end??end,p.end==null?'unknown_audio':p.expert==='tour'?'tour':'foreground')
  for(const p of c.history)if(num(p.received_at_ms)&&num(p.playing_at_ms))add(c.time(p.received_at_ms),c.time(p.playing_at_ms),'startup')
  for(const [i,d] of c.states.entries()){
    const b=c.states[i+1]?.at??end
    if(d.paused)add(d.at,b,'paused')
    const kind=holdCategory(d)
    if(kind)add(d.at,kind==='bookmark'&&num(d.bookmark_remaining_s)?Math.min(b,d.at+d.bookmark_remaining_s):b,kind)
  }
  for(const d of c.decisions)if(d.llm_ms&&!isWriter(d)&&['decision','director_call_v1'].includes(d.stage))add(d.at-d.llm_ms/1000,d.at,'model')
  for(const [kind,rows] of Object.entries({offline:c.offline,blocked:c.blocked,question:c.waiting,
    paused:intervals(c.accepted,u=>u.command==='quiet'?true:['resume','advance'].includes(u.command)?false:null,end)}))
    for(const [a,b] of rows)add(a,b,kind)
  const order=['tour','foreground','unknown_audio','paused','offline','blocked','bookmark','startup','capture','recognition','model','question','transition','free_view','standby','hold']
  const points=[...new Set([0,end,...spans.flatMap(([a,b])=>[a,b])])].sort((a,b)=>a-b)
  let main=0,foreground=0,unknown=0
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i]
    const active=new Set(spans.filter(([x,y])=>x<=a&&y>=b).map(v=>v[2]))
    const context=order.filter(k=>active.has(k)),reason=context[0]??'unknown'
    const silent=!['tour','foreground','unknown_audio'].includes(reason)
    const needs_review=silent&&!['offline','blocked','paused','bookmark'].includes(reason)
    timeline.push({start_s:a,end_s:b,reason,context,silent,needs_review})
    if(reason==='tour')main+=b-a
    if(reason==='foreground')foreground+=b-a
    if(reason==='unknown_audio')unknown+=b-a
    if(!silent)continue
    if(gaps.at(-1)?.end_s!==a)gaps.push({start_s:a,needs_review:false})
    const g=gaps.at(-1)
    g.end_s=b;g.needs_review||=needs_review;g.duration_s=+(b-g.start_s).toFixed(6)
    g.screening_clue_40s=g.duration_s>=40
  }
  return {source:'legacy_playback',duration_s:end,timeline,gaps,observations:observations(list(c.records),holdFields),
    foreground_s:foreground,unknown_audio_s:unknown,
    main_interruption_s:+(end-main-unknown).toFixed(6),silence_s:+gaps.reduce((n,g)=>n+g.duration_s,0).toFixed(6),
    longest_s:Math.max(0,...gaps.map(g=>g.duration_s)),screening_clue_40s:gaps.some(g=>g.screening_clue_40s),
    needs_review:gaps.some(g=>g.needs_review)}
}

function silence(c,r,issue){
  const start=c.tours[0]?.at,end=c.states.find(d=>d.ended)?.at??c.duration
  r.longest_hold_s=null
  if(!num(start)||!num(end)||start>=end||c.played.some(p=>p.at<end&&(p.end==null||p.end<p.at)))return
  // V1 proposals can be superseded before execution. Only the applied
  // state opens or closes a deliberate silence, never a model suggestion.
  const isTwinTrack=t=>['demo','custom_ws'].includes(t)
  const holds=intervals(c.states,d=>{
    if(!isTwinTrack(c.m.track))return !!(d.hold_kind||d.hold_unsuitable)
    return d.hold_unsuitable===true||['hold','standby','transition','bookmark','free_view'].includes(holdCategory(d))
  },end)
  if(c.states.length)r.longest_hold_s=Math.max(0,...holds.map(([a,b])=>Math.min(b,end)-Math.max(a,start)))
  // Alternating hold and standby does not restart the silence allowance.
  const cap=num(c.m.transition_max_s)&&c.m.transition_max_s>=0?c.m.transition_max_s:60
  const exempt=!isTwinTrack(c.m.track)?holds:[
    ...intervals(c.states,d=>['bookmark','free_view'].includes(holdCategory(d)),end),
    ...intervals(c.states,d=>holdCategory(d)==='transition',end).map(([a,b])=>[a,Math.min(b,a+cap)]),
    ...intervals(c.states,d=>d.hold_unsuitable===true||['hold','standby'].includes(holdCategory(d)),end)
      .filter(([a,b])=>b-a<=limits.dead_air.limits[0])]
  const spans=[...c.played.map(p=>[p.at,p.end]),...exempt,...c.waiting,...c.blocked,...c.quiet,
    ...intervals(c.states,d=>d.paused,end),
    ...intervals(c.accepted,u=>u.command==='quiet'?true:['resume','advance'].includes(u.command)?false:null,end),
    ...c.offline.map(([a,b])=>[a,b+limits.dead_air.reconnect]),[end,end]]
  const limited=!c.director||!c.states.length
  r.limited=limited
  const leisurelySpans=[]
  if(isTwinTrack(c.m.track)){
    const paceEvents=[]
    if(num(c.m.commission_s)&&c.m.commission_s>=2700)paceEvents.push({at:0,on:true})
    for(const d of c.states){
      if(typeof d.pace==='string'&&d.pace)paceEvents.push({at:d.at,on:d.pace==='leisurely'})
      else if(num(d.commission_s)){
        if(d.commission_s>=2700)paceEvents.push({at:d.at,on:true})
        else if(d.commission_s<1800)paceEvents.push({at:d.at,on:false})
      }
    }
    for(const u of c.visitorTurns){
      const text=u.text?.trim()??''
      if(!text)continue
      if(/(?:(?<![不别没])赶时间|(?<![不别没])快点|只剩|缩短到|简短|精简|加速|快节奏|紧凑)/u.test(text)||u.command==='shorter')
        paceEvents.push({at:u.at,on:false})
      else if(/(?:慢逛|慢慢逛|放慢|松快点|多留点喘气|多留点空|留白多|不赶时间|慢慢走|从容一点|节奏慢)/u.test(text))
        paceEvents.push({at:u.at,on:true})
    }
    paceEvents.sort((a,b)=>a.at-b.at)
    let onSince=null
    for(const e of paceEvents){
      if(e.on&&onSince==null)onSince=e.at
      else if(!e.on&&onSince!=null){leisurelySpans.push([onSince,e.at]);onSince=null}
    }
    if(onSince!=null)leisurelySpans.push([onSince,end])
  }
  r.leisurely_breathing_count=0
  let cursor=start
  for(const [a,b] of spans.sort(([a],[b])=>a-b)){
    if(cursor>=end)break
    const gapEnd=Math.min(a,end),length=gapEnd-cursor
    if(length>0){
      r.samples++
      r.worst=Math.max(r.worst??0,length)
      const leisurely=leisurelySpans.some(([l,h])=>l<=cursor&&h>=gapEnd)
      const bounds=leisurely?limits.dead_air.leisurelyLimits:limits.dead_air.limits
      if(leisurely&&length>limits.dead_air.limits[0]&&length<=bounds[0])r.leisurely_breathing_count++
      const severity=rank(length,bounds)
      if(severity)issue(limited?'amber':severity,cursor,'冷场 '+seconds(length)+
        (limited?' · 无法排除设计留白':leisurely?(severity==='red'?' · 超出慢逛留白上限':' · 慢逛留白逼近上限'):''),
        {},{end_s:gapEnd})
    }
    cursor=Math.max(cursor,b)
  }
  r.samples=Math.max(1,r.samples)
  r.worst??=0
}

function early(c,r,issue){
  const v1=['demo','custom_ws'].includes(c.m.track),ended=c.states.find(d=>d.ended)
  const start=(v1?c.decisions.find(d=>d.stage==='activation'||d.stage==='tour_root')?.at:null)??c.tours[0]?.at
  if(!c.director||!num(start)||!ended||ended.at<start||!v1&&c.userEnd)return
  if(v1&&ended.closing_status!=='expired_offline'&&c.quiet.some(([a,b])=>a>=start&&a<=ended.at&&ended.at<=b)){
    r.samples=1
    r.requested_close=true
    r.reason='游客请求收口'
    return
  }
  const plan=c.m.planned_route?.waypoints
  const outside=zoneAt(c.m,c.trace.findLast(t=>t.t_s<=ended.at)?.pos)?.is_target_area===false
  if(outside&&zoneAt(c.m,plan?.at(-1))?.is_target_area===false&&
    !plan.some(p=>p.t_s>ended.at&&zoneAt(c.m,p)?.is_target_area)&&
    !c.trace.some(t=>t.t_s>ended.at&&zoneAt(c.m,t.pos)?.is_target_area))return
  if(v1){
    // Route duration is the scripted walk, not the Agent's time budget.
    const commission=c.states.findLast(d=>d.at<=ended.at&&num(d.commission_s))?.commission_s??c.m.commission_s
    if(!num(commission)||commission<=0)return
    r.samples=1
    r.floor_s=commission*.8
    r.worst=Math.max(0,r.floor_s-(ended.at-start))
    if(ended.closing_status==='expired_offline')issue('amber',ended.at,'断网过期结束',{decision_at_s:ended.at})
    else if(r.worst>0)issue('red',ended.at,'提前讲完 · 距弹性下沿 '+seconds(r.worst),{decision_at_s:ended.at})
    return
  }
  const command=c.accepted.findLast(u=>u.at<=ended.at&&['start','duration'].includes(u.command)&&/\d+/.test(u.text))
  const planned=command?Number(command.text.match(/\d+/)[0])*60:
    c.m.config?.commandless_start?(c.m.planned_route?.duration_s??c.m.route?.duration_s):null
  if(!num(planned)||planned<limits.early_end.minimum)return
  r.samples=1
  r.worst=start+planned-ended.at
  const expired=ended.closing_status==='expired_offline'
  const severity=expired?'amber':rank(r.worst,limits.early_end.limits)
  if(severity)issue(severity,ended.at,expired?'断网过期结束':'提前讲完 · 剩余 '+seconds(r.worst),{decision_at_s:ended.at})
}

function zoneAt(m,p){
  if(!num(p?.x_m)||!num(p.y_m))return
  return list(m.venue?.zones).find(z=>{
    const [l,n,r,s]=z.bounds||[]
    return p.x_m>=l&&p.x_m<=r&&p.y_m>=n&&p.y_m<=s
  })
}

function proxyPhoto(c,at){
  const limit=limits.photo_dropped
  const shutter=c.shutters.findLast(s=>s.at<=at)
  if(!shutter||at-shutter.capture>limit.proxyAge||overlap(c.offline,shutter.capture,at))return
  const frame=c.frames.findLast(f=>f.trigger!=='question'&&f.status==='delivered'&&num(f.result_s)&&Math.abs(f.result_s-shutter.at)<1)
  if(!frame)return
  let zone,previous,distance=0
  for(let t=Math.floor(shutter.capture);t<=Math.floor(at);t++){
    const row=c.trace.find(r=>r.t_s===t)
    const id=zoneAt(c.m,row?.pos)?.id
    if(!id||row.connected!==true||zone&&id!==zone)return
    zone=id
    if(previous)distance+=Math.hypot(row.pos.x_m-previous.x_m,row.pos.y_m-previous.y_m)
    if(distance>=limit.proxyDistance)return
    previous=row.pos
  }
  return frame
}

function photos(c,r,issue){
  const {m}=c,proxy=m.track==='legacy_proxy'
  Object.assign(r,{by_source:{},proxy,obstructed:0})
  if(!c.director)return
  const observations=c.perceptions.filter(p=>num(p.at_s))
  // The model call and its later checkpoint can describe the same photo.
  const calls=['demo','custom_ws'].includes(m.track)?c.decisions.filter(d=>d.stage==='director_call_v1'&&!isWriter(d)):[]
  const rows=calls.length?calls:c.decisions.filter(d=>!isWriter(d)&&['decision','decision_v1'].includes(d.stage))
  for(const d of rows){
    if(!num(d.llm_ms)||typeof d.had_photo!=='boolean')continue
    if(d.fallback_reason==='cooldown'||d.audio_only===true||d.llm_ms===0&&!d.had_photo)continue
    const at=d.at-d.llm_ms/1000
    if(d.had_photo&&d.speak_decision==='hold_unsuitable')r.obstructed++
    let frame
    if(proxy){
      frame=proxyPhoto(c,at)
      if(!frame)continue
    }else{
      const observation=observations.findLast(p=>p.at_s<=at)
      const line=observation?.line
      const image=observation?.image_slot??(line?.includes('｜')?line.split('｜').at(-1).trim():
        observation?.image??line?.split('|')[4]??observation?.perception_image)
      if(!observation||at-observation.at_s>45||observation.present===false||!/^(现场图|live image|live|current)$/i.test(image)||overlap(c.offline,observation.at_s,at))continue
      frame=c.frames.findLast(f=>f.trigger!=='question'&&f.status==='delivered'&&(f.result_s??f.t_s)<=at)
    }
    const source=frame?.image_source??(frame?.trigger==='local'?'local_photo':
      frame||m.vlm_domain==='3d_render_no_ref'?'render_3d':'unknown')
    const bucket=r.by_source[source]??={samples:0,dropped:0}
    bucket.samples++;r.samples++
    if(!d.had_photo){
      bucket.dropped++
      issue('amber',d.at,'现场图未带入导演判断'+(proxy?' · 代理口径':''),
        {decision_at_s:d.at,capture_id:frame?.capture_id},{image_source:source})
    }
  }
  if(r.samples)r.worst=r.count/r.samples
  if(!proxy&&r.samples>=limits.photo_dropped.minimum&&r.worst>=limits.photo_dropped.rate)r.status='red'
}

function bookmark(c,r,issue){
  if(!c.director||c.userEnd)return
  const starts=c.decisions.filter(d=>d.stage==='started')
  const variants=new Map(starts.filter(d=>d.message_id).map(d=>[d.message_id,d.variant]))
  const formal=variant=>!/^(return_offer|farewell|scope_offer)(_|$)/.test(variant||'')
  const planned=list(c.m.planned_route?.waypoints)
  const destination=zoneAt(c.m,planned.at(-1)??c.trace.at(-1)?.pos)
  for(const [i,b] of c.states.entries()){
    if(b.hold_kind!=='bookmark'||c.states[i-1]?.hold_kind==='bookmark')continue
    const e=c.states.find(s=>s.ended&&s.at>b.at)
    const cleared=c.states.find(s=>s.at>b.at&&s.at<(e?.at??Infinity)&&s.hold_kind!=='bookmark'&&!s.ended)
    const back=c.trace.find(t=>t.t_s>b.at&&zoneAt(c.m,t.pos)?.is_target_area)?.t_s
    const plannedReturn=planned.find(p=>p.t_s>b.at&&zoneAt(c.m,p)?.is_target_area)
    if(destination?.is_target_area===false&&back==null&&!plannedReturn)continue
    const expiry=num(b.bookmark_remaining_s)?b.at+b.bookmark_remaining_s:null
    const end=e?.at??c.duration
    const early=!cleared&&e&&expiry!=null&&e.at<expiry
    const late=e&&expiry!=null&&(back??plannedReturn?.t_s)>end
    const returned=back!=null&&back<=end
    const resumedTour=returned&&(starts.some(d=>d.at>=back&&d.at<=end&&formal(d.variant))||
      c.tours.some(p=>{
        const variant=variants.get(p.messageId)??p.variant
        if(['demo','custom_ws','legacy_fixture'].includes(c.m.track)&&starts.length&&!variant&&p.at<(cleared?.at??Infinity))return false
        return p.at>=back&&p.at<=end&&formal(variant)
      }))
    const silent=returned&&!resumedTour&&(e||end>=back+60)&&(!cleared||c.hasHistory||starts.length)
    if(!early&&!late&&!silent&&!resumedTour)continue
    r.samples++
    r.worst=Math.max(r.worst??0,(cleared?.at??back??end)-b.at)
    if(early||silent||late)issue(early||silent?'red':'amber',b.at,
      early?'书签未到期即结束':silent?(e?'回馆后未续讲即结束':'回馆超过 60 秒未续讲'):'书签到期结束后回馆',
      {decision_at_s:e?.at},{end_s:end})
  }
}

function motionStops(c,r,issue){
  const stops=[],acks=new Set(),delivered=new Set(),responses=new Set()
  for(const w of c.wire){
    const f=w.frame??w,p=f.payload??{},at=c.at(w)
    if(w.direction==='up'&&f.type==='user.event'&&p.scene==='stop'&&
      ['motion','local_auto'].includes(p.origin)&&num(at)){
      stops.push({at,requestId:p.requestId,mid:f.messageId})
    }else if(w.direction==='down'){
      if(f.type==='message.ack'&&p.messageId)acks.add(p.messageId)
      if(!p.requestId)continue
      if(f.type==='presentation.command')responses.add(p.requestId)
      if(f.type==='presentation.command'||f.type?.startsWith('task.')||f.type==='error')delivered.add(p.requestId)
    }
  }
  Object.assign(r,{sent:stops.length,playing:0,starting:0,idle:0,idle_delivered:0,idle_responses:0,idle_played:0})
  if(!c.hasHistory)return
  for(const {at,requestId,mid} of stops){
    const owner=c.history.findLast(p=>{
      const begin=p.received_at_ms??p.playing_at_ms
      return num(begin)&&c.time(begin)<=at&&(!num(p.ended_at_ms)||at<c.time(p.ended_at_ms))
    })
    const reply=requestId&&c.played.find(p=>p.requestId===requestId&&p.at>=at)
    if(!owner){
      r.idle++
      if(acks.has(mid)||delivered.has(requestId)||reply)r.idle_delivered++
      if(responses.has(requestId)||reply)r.idle_responses++
      if(reply)r.idle_played++
      continue
    }
    if(!num(owner.playing_at_ms)||c.time(owner.playing_at_ms)>at){r.starting++;continue}
    r.playing++
    if(owner.expert!=='tour'||!num(owner.ended_at_ms))continue
    const end=c.time(owner.ended_at_ms),phase=owner.reply?.phase
    if(!['interrupted','finished'].includes(phase))continue
    r.samples++
    const refs={message_id:owner.messageId,requestId}
    if(phase==='interrupted'&&end-at<=5){
      // Explicit input or a different incoming command can also replace the owner.
      const intervened=c.users.some(u=>at<=u.at&&u.at<=end)||
        c.actions.some(a=>at<=a.at&&a.at<=end&&['user_stop_tap','interrupt','unworn','wear_toggle'].includes(a.type))||
        c.history.some(p=>p!==owner&&p.requestId!==requestId&&num(p.received_at_ms)&&
          at<c.time(p.received_at_ms)&&c.time(p.received_at_ms)<=end)
      if(!intervened)issue('red',at,'在播停稳识别后 5 秒内导览被打断',refs,{end_s:end})
    }else if(phase==='finished'&&reply&&reply.at>=end&&!stops.some(s=>at<s.at&&s.at<=reply.at)){
      issue('red',reply.at,'导览播完后旧停稳识别起播',{...refs,previous_message_id:owner.messageId,message_id:reply.messageId})
    }
  }
}

const checks={qa_latency:qa,restart_after_interrupt:restart,dead_air:silence,early_end:early,
  photo_dropped:photos,bookmark_misend:bookmark}
const reasons={qa_latency:'无可判定提问',control_ack_latency:'无纯调节确认',restart_after_interrupt:'无可核实的打断续讲',dead_air:'无完整可判定间隔',
  early_end:'未满足长逛及结束条件',photo_dropped:'无可核实现场图',bookmark_misend:'无可判定暂离记录',motion_stop_coexistence:'无可核实的在播停稳样本'}

export function examineRun(run){
  const applicable=run?.manifest?.evidence==='real_agent'
  const rules={},issues=[],c=applicable?context(run):null
  const applicableChecks=['demo','custom_ws'].includes(run?.manifest?.track)?{...checks,control_ack_latency:controlAcks,motion_stop_coexistence:motionStops}:checks
  for(const [rule,check] of Object.entries(applicableChecks)){
    const r=rules[rule]={status:'na',count:0,worst:null,samples:0,na_reason:null}
    if(c)check(c,r,(severity,t_s,detail,refs,extra)=>{
      issues.push({rule,severity,t_s,detail,owner:owners[rule],refs,hall_id:null,...extra})
      r.count++
      if(r.status!=='red')r.status=severity
    })
    if(!r.samples)r.na_reason=!applicable?'离线回放':rule==='early_end'&&['demo','custom_ws'].includes(c.m.track)?
      '委托时长或结尾证据不足，或提前离场':reasons[rule]
    else if(!r.count)r.status='green'
  }
  const silence_report=run.manifest?.silence_report??run.summary?.silence_report??(c?.hasHistory?legacySilence(c):null)
  if(silence_report){
    const r=rules.dead_air
    r.actual_silence_s=silence_report.silence_s
    r.longest_silence_s=silence_report.longest_s
    let start,last,longest=0
    for(const t of silence_report.timeline){
      if(!t.needs_review||!t.context.some(k=>k==='standby'||k==='hold'))continue
      let cursor=t.start_s
      for(const [a,b] of [...(c?.quiet??[]),[t.end_s,t.end_s]]){
        if(b<=cursor)continue
        if(a>cursor){
          if(last!==cursor)start=cursor
          last=Math.min(a,t.end_s)
          longest=Math.max(longest,last-start)
        }
        cursor=Math.max(cursor,b)
        if(cursor>=t.end_s)break
      }
    }
    r.needs_review=longest>0
    if(longest>=8&&r.status==='green'){
      r.status='na'
      r.na_reason='暂缓或待命期间仍有无声，原因待核'
    }
  }
  const statuses=Object.values(rules).map(r=>r.status)
  const verdict=statuses.includes('red')?'red':statuses.includes('amber')?'amber':statuses.includes('na')?'partial':'green'
  const bleeds=c?.noise.filter(e=>e.kind==='ambient_asr_bleed')??[]
  const answered=new Set(bleeds.filter(e=>e.requestId&&c.played.some(p=>p.requestId===e.requestId)).map(e=>e.requestId))
  const asr_trials=(c?.actions??[]).filter(a=>['light','heavy'].includes(a.asr?.profile)).map(a=>{
    const u=c.users.find(u=>a.requestId&&u.requestId===a.requestId)
    const replies=c.played.filter(p=>a.requestId&&p.requestId===a.requestId)
    return {...a.asr,t_s:u?.at??a.at,wait_s:u&&replies.length?replies[0].at-u.at:null,
      answer:replies.map(p=>p.text).join('')}
  })
  const delivery_ledger=run.manifest?.delivery_ledger??run.summary?.delivery_ledger??(c?legacyDeliveryLedger(c):null)
  return {silence_report,delivery_ledger,speech_shares:c?speechShares(c):null,examiner_version:'s22b.4',applicable,verdict,rules,issues:issues.sort((a,b)=>a.t_s-b.t_s),
    bleed_count:bleeds.length,bleed_answered:answered.size,asr_trials}
}
