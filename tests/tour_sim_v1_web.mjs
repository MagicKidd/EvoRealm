import assert from 'node:assert/strict'
import {autopilot} from '../src/evorealm/studio/web/autopilot.js'
import {independentCapture} from '../src/evorealm/studio/web/live.js'
import {batchReason} from '../src/evorealm/studio/web/batch.js'
import {examineRun} from '../src/evorealm/studio/web/redlines.js'
import {twinSummary,twinObserver,observationLabel} from '../src/evorealm/studio/web/twin.js'
import {buildExaminerSummary,evidence} from '../src/evorealm/studio/web/hud_pip.js'
import {differences,compareRuns} from '../src/evorealm/studio/web/diff.js'
import {replayEvents,reconcile} from '../src/evorealm/studio/web/replay.js'
import {directorLabel} from '../src/evorealm/studio/web/activity.js'

assert.equal(independentCapture(true,'requested'),true)
assert.equal(independentCapture(true,'motion'),true)
assert.equal(independentCapture(true,'ambient'),false)
assert.equal(independentCapture(false,'requested'),false)
assert.equal(batchReason({end_reason:'auto_start_missed'}),'未观测到自动开团')

const activation={type:'director',stage:'activation',automatic:true,task_id:'tour',at_s:0}
function walk(confirmed){
  let t=0,reason
  const p={t_s:0,x_m:193,y_m:2.5,yaw_deg:90,pitch_deg:-10,crowd_density:.2}
  const route={waypoints:[p,{...p,t_s:10}],duration_s:10,events:[]}
  const pilot=autopilot({route,venue:{venue_id:'pit1'},path:{inbound:[p],outbound:[]},player:{...p},
    config:{scene_version:'pit1_s25',target:'demo',commandless_start:true,wait_for_activation:true,natural_head:false},
    now:()=>t,read:()=>({session:t,online:true,location:'',stable:true}),step(){},progress(){},
    dispatch:()=>assert.fail('unexpected command'),stop:r=>{reason=r}})
  function advance(time){t=time;pilot.advance();return pilot.phase}
  assert.equal(advance(1),'READY')
  assert.equal(advance(2),'START')
  pilot.receive({...activation,stage:'tour_root'})
  pilot.receive({...activation,automatic:false})
  pilot.receive({...activation,task_id:null})
  pilot.receive({...activation,at_s:undefined})
  pilot.receive({type:'director',stage:'state',ended:true})
  assert.equal(advance(3),'START')
  if(confirmed){
    pilot.receive(activation)
    assert.equal(advance(4),'ROUTE')
    assert.equal(advance(14),'CLOSING')
    assert.equal(advance(23),'CLOSING')
    pilot.receive({type:'director',stage:'state',ended:true})
    assert.equal(advance(24),'SAVE')
    assert.equal(reason,'normal_closing')
  }else{
    assert.equal(advance(56),'START')
    assert.equal(advance(58),'SAVE')
    assert.equal(reason,'auto_start_missed')
  }
}
walk(false)
walk(true)

const state=(at_s,data)=>({stage:'state',at_s,...data})
function rules(decisions,obs){
  return examineRun({manifest:{track:'demo',evidence:'real_agent',duration_s:2000,offset_ms:0,
    playback:[{expert:'tour',playing_at_ms:10000,ended_at_ms:15000}],planned_route:{duration_s:3600},
    perception_events:obs?[{at_s:0,...obs}]:[]},decisions:[activation,...decisions]}).rules
}
const close=(t,commission_s)=>rules([state(1,{commission_s}),state(t,{ended:true})]).early_end
assert.equal(close(1920,2400).status,'green')
assert.equal(close(1919,2400).status,'red')
assert.equal(close(1919).status,'na')
for(const hold_kind of ['hold','standby','transition']){
  const gap=t=>rules([state(15,{hold_kind}),state(65,{hold_kind:null}),state(t,{ended:true})]).dead_air
  assert.equal(gap(70).worst,hold_kind==='transition'?5:55)
  if(hold_kind!=='transition')assert.equal(gap(70).status,'red')
  assert.equal(gap(125).status,'red')
}
assert.equal(rules([state(15,{hold_kind:'hold'}),state(40,{hold_kind:'standby'}),state(65,{ended:true})]).dead_air.status,'red')
assert.equal(rules([state(15,{hold_kind:'hold'}),state(25,{ended:true})]).dead_air.status,'na')
assert.equal(rules([state(15,{hold_kind:'bookmark'}),state(115,{ended:true})]).dead_air.status,'green')
const decision={stage:'decision_v1',at_s:3,llm_ms:1500,had_photo:false}
const call={...decision,stage:'director_call_v1'}
const photos=(obs,decisions=[decision])=>rules(decisions,obs).photo_dropped
assert.equal(photos({image_slot:'old',line:'一号坑｜现场图'}).status,'na')
assert.equal(photos({image_slot:'live',line:'一号坑｜无图'}).count,1)
assert.equal(photos({line:'一号坑｜区域｜展柜｜静止｜停稳｜现场图'}).status,'amber')
assert.equal(photos({image_slot:'live'},[call,decision]).samples,1)
assert.equal(photos({image_slot:'live'},[{...call,had_photo:true},decision]).status,'green')
console.log('V1 capture, commandless start, silence, duration and photo checks passed')


const logical={...call,logical:1,action:'speak',id:'M8',had_photo:true,rate_limited:false}
const detail={stage:'decision_v1',at_s:3.1,director_calls:1,action:'speak',id:'M8',match:true,
  expression:'authored',plan_delta:null,utterance:null,why:null}
const hold={...call,at_s:7,logical:2,action:'hold',rate_limited:true,fallback_reason:'rate_limit'}
const stopEvent=(speech_phase,status)=>({event:'stop',speech_phase,status})
const observed={
  manifest:{track:'demo',method_version:'tour-default-1.1',offset_ms:0,duration_s:360,
    head_yaw_enabled:false,walk_meter_enabled:true,walk_protocol_version:'walkV1+pathDelta',
    script_sha256:'script',map_sha256:'map',commission_s:2400,commission_source:'script',script_commission_s:2400,
    beacon_layout:'venue_default',
    evidence:'real_agent',completion:'complete',end_reason:'observation_complete',closing_status:'observation_window',
    control_mode:'autopilot_foreground',planned_route_sha256:'same',venue_id:'pit1',initial_auto_capture:false,
    vlm_domain:'3d_render_no_ref',config:{profile:'glasses_v1_digital_twin',signal:{},noise:'none',density:0,
      voice:'test',photo_size:640,approach_from_east:false,commandless_start:true},
    twin_events:[stopEvent('starting','sent'),stopEvent('starting','suppressed'),stopEvent('playing','sent'),
      stopEvent('playing','suppressed'),stopEvent('idle','sent')]},
  decisions:[activation,logical,detail,hold,{stage:'started',at_s:8,message_id:'tour',reserved:'M8',variant:'authored'}],
  trace:[{t_s:10,heard:{message_id:'tour',source:'导览'}}],
  wire:[{direction:'down',ms:7000,frame:{type:'presentation.command',messageId:'ble',
    payload:{responseMeta:{expert:'ble_guide'},text:'请从东门进入。'}}}]
}
assert.match(directorLabel(hold),/暂缓.*限流/)
assert.ok(evidence(observed,10).专家决策.some(d=>d.reserved==='M8'))
const tracked=twinSummary(observed)
assert.equal(tracked.duplicate,true)
assert.equal(tracked.decisions,2)
assert.equal(tracked.rows[0].visual_grounded,true)
assert.equal(tracked.rows[0].llm_ms,1500)
assert.deepEqual([tracked.holds,tracked.fallbacks,tracked.limited],[1,1,1])
assert.deepEqual([tracked.starting,tracked.startSent,tracked.startSuppressed,tracked.speaking,
  tracked.playingSent,tracked.suppressed,tracked.idle,tracked.idleSent],[2,1,1,2,1,1,1,1])
const observer=twinObserver()
for(const d of [detail,logical])observer.observe({...d,type:'director'})
observer.observe({type:'director',stage:'director_call_v1',logical:0,backend_calls:0,model:'writer',
  decision_origin:'llm_adopted',action:'speak',id:'M8',at_s:11})
observer.observe({type:'director',stage:'director_call_v1',logical:0,backend_calls:0,model:'writer',
  decision_origin:'rejected_plan_fallback',action:'standby',at_s:22})
assert.equal(observer.summary().decisions,1)
assert.equal(observer.summary().writer_decisions.length,2)
assert.equal(observer.decision.id,'M8')
assert.equal(observer.decision.llm_ms,1500)
assert.equal(replayEvents(observed).filter(e=>e.data.stage==='director_call_v1').length,2)
const report=Object.fromEntries(buildExaminerSummary(observed).flatMap(([,rows])=>rows))
assert.equal(report['完成情况'],observationLabel)
assert.equal(report['总调用'],'2')
assert.equal(report['视觉落地 / 可判断'],'1/1')
assert.equal(report['带图占比'],'1/2')
assert.equal(report['限流'],'1')
assert.equal(compareRuns(observed,observed).comparable,true)
for(const key of ['script_sha256','map_sha256','catalog_sha256','method_sha256']){
  const result=compareRuns(observed,{...observed,manifest:{...observed.manifest,[key]:'changed'}})
  assert.ok(result.changes.includes(key))
  assert.equal(result.comparable,['method_sha256','catalog_sha256'].includes(key))
}
const full={...observed,manifest:{...observed.manifest,end_reason:'normal_closing',closing_status:'finished'}}
assert.equal(compareRuns(observed,full).comparable,false)

const stop=(ms,requestId,origin='motion')=>({ms,direction:'up',frame:{type:'user.event',messageId:requestId+'-mid',
  payload:{origin,scene:'stop',requestId,text:''}}})
const owner={expert:'tour',received_at_ms:1000,playing_at_ms:3000,ended_at_ms:9000,messageId:'tour',reply:{phase:'finished'}}
const stopped={...owner,reply:{phase:'interrupted'}}
const answer={expert:'recognition',received_at_ms:10000,playing_at_ms:11500,ended_at_ms:12000,messageId:'a',requestId:'s'}
const coexist=(playback,wire,track='demo')=>examineRun({manifest:{track,evidence:'real_agent',offset_ms:0,
  duration_s:15,playback},wire}).rules.motion_stop_coexistence
assert.equal(coexist([stopped],[stop(4000,'s')]).status,'red')
assert.equal(coexist([stopped],[stop(3999,'s')]).count,0)
assert.equal(coexist([stopped],[stop(4000,'s'),{direction:'up',ms:8500,frame:{type:'user.event',payload:{text:'暂停'}}}]).count,0)
assert.equal(coexist([owner,answer],[stop(4000,'s','local_auto')]).status,'red')
assert.equal(coexist([owner,answer],[stop(4000,'s'),stop(9500,'new')]).count,0)
assert.equal(coexist([owner,{...answer,requestId:'other'}],[stop(4000,'s')]).count,0)
assert.equal(coexist([owner],[stop(2000,'s')]).starting,1)
assert.equal(coexist([owner],[stop(4000,'s')],'legacy_fixture'),undefined)
const idle=coexist([owner,answer],[stop(9100,'s'),stop(9500,'silent'),stop(13000,'lost'),
  {direction:'down',ms:9700,frame:{type:'message.ack',payload:{messageId:'silent-mid'}}}])
assert.deepEqual([idle.idle,idle.idle_delivered,idle.idle_responses,idle.idle_played],[3,2,1,1])
assert.equal(rules([state(15,{hold_kind:'bookmark',bookmark_remaining_s:180}),state(70,{ended:true})]).bookmark_misend.status,'red')
console.log('V1 call merging, observation, speaker phases, motion coexistence and bookmark checks passed')

const [entry]=reconcile({manifest:{injected_actions:[{kind:'pause_here',actor:'甲',at_s:5,actual_s:6}]}})
assert.equal(entry.at,6)
assert.match(entry.label,/甲.*pause_here/)
for(const injected_actions of [[],[{kind:'pause_here',status:'queued'}]]){
  const run={...observed,manifest:{...observed.manifest,allow_live_inject:true,injected_actions}}
  for(const [a,b] of [[run,observed],[observed,run]]){
    const result=compareRuns(a,b)
    assert.equal(result.comparable,false)
    assert.ok(result.reasons.includes('临场注入开关不同'))
    if(injected_actions.length)assert.ok(result.reasons.includes('含临场突发注入（非纯冻结回放）'))
    assert.equal(compareRuns(run,run).comparable,!injected_actions.length)
  }
}

for(const [left,right,reason] of [
  [{manual_interventions:[{type:'stop'}]}, {},'含未编排的手动操作'],
  [{beacon_radius_m:23},{beacon_radius_m:1.8},'信标距离门槛不同或缺失'],
  [{stray_hall_listed:true},{stray_hall_listed:false},'跨厅信标名单不同'],
  [{beacon_layout:'beacons'},{beacon_layout:'dense_future'},'信标布局不同或缺失'],
  [{execution_mode:'offline_sim'},{execution_mode:'studio_live'},'执行模式不同或缺失']
]){
  const run=fields=>({manifest:{...observed.manifest,...fields}})
  assert.ok(differences(run(left),run(right)).includes(reason))
  assert.ok(!differences(run({beacon_layout:'beacons_dense_future'}),run({beacon_layout:'dense_future'})).includes(reason))
}

for(const [text,tool,expert,wait] of [
  ['我下午要赶高铁，后面别讲太长，挑最核心的干货说就行！','venue.tour_control','qa',9699],
  ['麻烦讲细一点，多给我讲秦军军制。','knowledge.search','auto_knowledge',15398],
  ['等一下，你刚才说得不对吧？','knowledge.search','auto_knowledge',11819],
  ['详细点','venue.tour_control','qa',null]
]){
  const playback=[{requestId:'q',messageId:'m',playing_at_ms:1000+(wait??1000),ended_at_ms:20000,expert}]
  const run={manifest:{...observed.manifest,playback},wire:[
    {ms:1000,direction:'up',frame:{type:'user.event',payload:{text,requestId:'q'}}},
    {ms:1100,direction:'down',frame:{type:'assistant.tool',payload:{name:tool,requestId:'q'}}},
    {ms:1200,direction:'down',frame:{type:'presentation.command',messageId:'m',
      payload:{requestId:'q',text:wait?'先看队伍最前排的轻装步兵，再看后排的甲士，留意他们在军阵中的位置。':'好的。'}}}]}
  const rule=examineRun(run).rules.qa_latency
  assert.equal(rule.samples,wait?1:0)
  if(wait)assert.equal(Math.round(rule.questions[0].wait_s*1000),wait)
}
for(const change of [{commission_s:1200},{commission_s:null},{commission_source:'method_default'},{script_commission_s:1800}]){
  assert.equal(compareRuns(observed,{...observed,manifest:{...observed.manifest,...change}}).comparable,false)
}
{
  const m={...observed.manifest,playback:[owner],duration_s:110}
  const air=examineRun({manifest:m,decisions:[state(8,{hold_kind:'standby'})]}).silence_report
  assert.equal(air.silence_s,104)
  assert.equal(air.longest_s,101)
  assert.equal(air.gaps[1].needs_review,true)
  assert.equal(air.screening_clue_40s,true)
}

{
  const fixed=twinObserver()
  fixed.observe({type:'director',stage:'decision_v1',director_calls:1,action:'speak',match:true,had_photo:false})
  assert.equal(fixed.summary().rows[0].visual_grounded,false)
  const shadowed={...observed,manifest:{...observed.manifest,method_default_s:1800}}
  assert.equal(compareRuns(observed,shadowed).comparable,false)
}

{
  const manifest={...observed.manifest,offset_ms:500,beat_titles:{M01:'主线'},playback:[owner,stopped].map((r,i)=>({...r,messageId:'m'+i}))}
  const run={manifest,decisions:[
    state(0,{pending_withdrawn:{id:'E01',reason_code:'moved'}}),
    state(1,{pending_withdrawn:[{id:'E02',reason_code:'expired',unrelated:'omit'}]}),
    state(2,{pending_withdrawn:['E03']}),
    {stage:'decision_v1',at_s:3,plan_delta:{insert:['E04'],defer:['E05']}},
    {stage:'started',at_s:4,reserved:'M01',message_id:'m0'},
    {stage:'started',at_s:5,reserved:'M02',message_id:'m1'},
    {stage:'started',at_s:6,reserved:'M03',message_id:'missing'}
  ]}
  const ledger=examineRun(run).delivery_ledger
  assert.equal(ledger.source,'legacy_replay')
  const rows=new Map(ledger.segments.map(r=>[r.id,r]))
  assert.deepEqual(rows.get('M01').evidence.map(e=>e.at_s),[4,2.5,8.5])
  const comparison=compareRuns(run,run)
  assert.deepEqual(comparison.delivery_ledger.current,ledger)
  assert.ok(comparison.rows.find(r=>r.label==='交付 · M01').value.includes('完播✓'))
  assert.equal(ledger.total,8)
  assert.equal(ledger.counts.withdrawn_or_deferred,3)
  assert.deepEqual(['E01','E02','E03'].map(i=>rows.get(i).evidence[0].reason),['moved','expired','pending_withdrawn'])
  assert.ok(!JSON.stringify(ledger).includes('unrelated'))
  assert.equal(rows.get('E04').planned,true)
  assert.equal(rows.get('E05').withdrawn_or_deferred,'缺证')
  assert.equal(rows.get('M02').finished,false)
  assert.equal(rows.get('M03').started,'缺证')
  assert.deepEqual([ledger.planned_rate,ledger.started_rate,ledger.finished_rate],[1/8,2/8,1/8])
  const saved={source:'saved'}
  assert.equal(examineRun({...run,summary:{delivery_ledger:saved}}).delivery_ledger,saved)
  assert.equal(examineRun({manifest}).delivery_ledger,null)
}
for(const [field,value,category] of [
  ['hold_kind','announced_free_view','free_view'],
  ['standby_kind','llm_standby','standby'],
  ['standby_kind','future_enum','standby'],
  ['hold_reason_code','missing_visual_evidence','standby']
]){
  const manifest={...observed.manifest,playback:[],duration_s:60}
  const result=examineRun({manifest,decisions:[state(0,{[field]:value}),state(50,{paused:true,standby_kind:'await_photo'})]})
  const air=result.silence_report
  assert.equal(air.silence_s,60)
  assert.equal(air.timeline[0].reason,category)
  assert.equal(air.timeline[0].needs_review,true)
  assert.equal(air.timeline[1].needs_review,false)
  if(category==='standby'){
    assert.equal(air.observations[0][field],value)
    assert.equal(result.rules.dead_air.needs_review,true)
  }
}

// A replacement actor starts logical at 1 within the same connection.
{
  const calls=[1,1,2,3].map((logical,i)=>({...call,logical,connection_gen:1,at_s:[7,123,221,275][i],
    action:'speak',id:'M1',had_photo:i>=2,llm_ms:[5338,3501,3550,3792][i]}))
  const checkpoint={...detail,connection_gen:1,id:'M1',at_s:123.01,director_calls:1,why:'second'}
  const rows=[checkpoint,...calls,{...checkpoint,at_s:7.01,why:'first'},
    {...checkpoint,at_s:275,id:'wrong',why:'wrong'}]
  const s=twinSummary({...observed,decisions:rows})
  assert.equal(s.decisions,4)
  assert.deepEqual(s.rows.map(d=>d.why),['first','second',undefined,undefined])
  assert.equal(s.rows.reduce((v,r)=>v+r.llm_ms,0)/s.decisions,4045.25)
  assert.equal(s.rows.filter(d=>d.had_photo).length,2)
  const writer={...calls[0],source:'writer',model:'other',had_photo:true}
  const director={...calls[0],source:'director',model:'writer',logical:0,backend_calls:0}
  const mixed=twinSummary({...observed,decisions:[writer,director]})
  assert.equal(mixed.writer_decisions.length,1)
  assert.equal(mixed.rows[0].source,'director')
  assert.match(directorLabel(writer),/^写者/)
  assert.match(directorLabel(director),/^统筹/)
  assert.equal(photos([{at_s:0,image_slot:'live'}],[writer]).samples,0)
}

// Both missing the fault does not make the two frozen exams comparable.
{
  const exam=status=>({...observed,manifest:{...observed.manifest,case_sha256:'fixed',scene_version:'v1',
    lighting:'normal',route_started_at_s:0,planned_route:{events:[{kind:'stray_hall_beacon'}]},
    event_ledger:[{index:0,kind:'stray_hall_beacon',status}]}})
  const ok=exam('executed')
  assert.ok(compareRuns(ok,ok).comparable)
  for(const status of ['failed','missed','not_covered','skipped']){
    const bad=exam(status)
    assert.ok(!compareRuns(bad,bad).comparable)
    assert.ok(compareRuns(ok,bad).reasons.includes('冻结事件或执行状态不同'))
  }
  const lost=exam('executed')
  lost.manifest.event_ledger=[]
  assert.ok(!compareRuns(lost,lost).comparable)
}
{
  const gap=(hold_kind,length,transition_max_s)=>examineRun({
    manifest:{...observed.manifest,transition_max_s,playback:[owner],duration_s:9+length},
    decisions:[state(9,{hold_kind})]}).rules.dead_air
  assert.ok(Math.abs(gap('transition',60.1).worst-.1)<1e-6)
  assert.equal(gap('transition',65,45).worst,20)
  for(const k of ['standby','hold']){
    const short=gap(k,1)
    assert.equal(short.status,'green')
    assert.ok(short.needs_review)
    assert.equal(gap(k,8).status,'na')
  }
}

// V1.1 attribution uses the real call and actual playback, never the writer's wall clock.
{
  const writer={...call,log_source:'writer',source:'director',expression:'compose',llm_ms:9000,reject:'new_number'}
  const composed={...call,log_source:'director',source:'writer',model:'writer',logical:0,expression:'compose',
    llm_ms:2400,compose_retry:true,reject:'unhedged_number'}
  const authored={...call,expression:'authored',llm_ms:1000}
  const run={...observed,decisions:[writer,composed,authored,{...composed,stage:'decision_v1'}]}
  assert.match(directorLabel(writer),/^写者/)
  assert.match(directorLabel(composed),/^统筹.*重试/)
  assert.equal(twinSummary(run).decisions,2)
  const metric=Object.fromEntries(compareRuns(run,run).rows.map(r=>[r.label,r.value]))
  assert.deepEqual(['compose 调用次数','compose 平均耗时','authored 平均耗时','compose 护栏退回或降级','compose 重试']
    .map(k=>metric[k]),[1,2.4,1,1,1])
  for(const [key,value] of [['head_yaw_enabled',true],['walk_protocol_version','walkV1'],['walk_protocol_version',undefined]]){
    const diff=compareRuns(run,{...run,manifest:{...run.manifest,[key]:value}})
    assert.ok(!diff.comparable&&diff.changes.includes(key))
    if(key==='walk_protocol_version')assert.ok(diff.reasons.includes('行走轨迹协议版本不同或缺失'))
  }
}
{
  const input=(ms,text,requestId='q')=>({ms,direction:'up',frame:{type:'user.event',payload:{text,requestId}}})
  const turn=(source,text)=>({manifest:{...observed.manifest,duration_s:24,playback:[
    {expert:'tour',playing_at_ms:0,ended_at_ms:5000},
    {expert:'qa',messageId:'ack',requestId:'q',playing_at_ms:17000,ended_at_ms:18000},
    {expert:'qa',messageId:'answer',requestId:'q2',playing_at_ms:20000,ended_at_ms:24000,speech_source:'qa'}
  ]},wire:[input(5000,'讲给十岁孩子听'),
    {ms:5400,direction:'down',frame:{type:'assistant.tool',payload:{requestId:'q',name:'venue.tour_control'}}},
    {ms:15000,direction:'down',frame:{type:'presentation.command',messageId:'ack',
      payload:{requestId:'q',responseMeta:{speechSource:source},text}}},
    input(18000,'讲简单点，这是谁？','q2'),
    {ms:19000,direction:'down',frame:{type:'assistant.tool',payload:{requestId:'q2',name:'venue.tour_control'}}}]})
  for(const run of [turn('control','接下来的讲解会非常有趣。'),turn(undefined,'好嘞，后面挑好玩的说通俗点')]){
    const {qa_latency:q,control_ack_latency:a}=examineRun(run).rules
    assert.deepEqual([q.samples,q.worst,a.samples,a.worst,a.status],[1,2,1,12,'red'])
    const rows=Object.fromEntries(compareRuns(run,run).rows.map(r=>[r.label,r.value]))
    assert.deepEqual([rows['主动导览占比'],rows['前台问答占比'],rows['纯调节占比']],[.5,.4,.1])
  }
  const missing=turn('control','好的')
  missing.manifest.playback.splice(1,1)
  assert.equal(examineRun(missing).rules.control_ack_latency.status,'red')
  const closing=(...wire)=>examineRun({manifest:{...observed.manifest,duration_s:110,
    playback:[{expert:'tour',playing_at_ms:1000,ended_at_ms:10000}]},wire,
    decisions:[state(10,{hold_kind:'standby'}),state(100,{ended:true})]}).rules
  for(const text of ['我就剩一分钟，问完这题就撤','别再讲了','先到这里','结束吧']){
    const r=closing(input(10000,text))
    assert.equal(r.early_end.requested_close,true)
    assert.equal(r.dead_air.status,'green')
  }
  for(const r of [closing(),closing(input(10000,'讲短点')),closing(input(101000,'结束吧')),
      closing(input(10000,'别再讲了'),input(18000,'继续讲','next'))]){
    assert.equal(r.early_end.status,'red')
    assert.equal(r.dead_air.status,'red')
  }
  const noControl=closing(input(10000,'赶高铁，讲短点'))
  assert.equal(noControl.early_end.status,'red')
  assert.equal(noControl.qa_latency.status,'red')
  assert.equal(noControl.dead_air.worst,30) // first 60 seconds await an unclassified question
}
