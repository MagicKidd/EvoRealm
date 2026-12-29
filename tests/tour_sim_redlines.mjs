import assert from 'node:assert/strict'
import {examineRun} from '../src/evorealm/studio/web/redlines.js'
import {timeline} from '../src/evorealm/studio/web/hud_pip.js'

const real=(fields={},extras={})=>({manifest:{evidence:'real_agent',track:'legacy_fixture',offset_ms:0,
  playback:[],duration_s:90,...fields},...extras})
const user=(t,text='看什么',requestId='a')=>({ms:t*1000,direction:'up',frame:{type:'user.event',payload:{requestId,text}}})
const done=(t,requestId='a')=>({ms:t*1000,direction:'down',frame:{type:'task.completed',payload:{requestId}}})
const play=(start,end,fields={})=>({expert:'tour',playing_at_ms:start*1000,ended_at_ms:end*1000,...fields})
const state=(at_s,fields)=>({stage:'state',at_s,...fields})
const rules=r=>examineRun(r).rules
const blank=examineRun(real())
assert.equal(blank.verdict,'partial')
assert.equal(Object.keys(blank.rules).length,6)
for(const r of Object.values(blank.rules))assert.ok(r.status==='na'&&r.samples===0&&r.na_reason)
assert.equal(examineRun({manifest:{}}).applicable,false)

// R1. Upstream receipt to first playback, with upload and simulated faults separated.
const qa=(m={},wire=[user(2)])=>rules(real(m,{wire})).qa_latency
const answer=play(12,14,{requestId:'a',expert:'qa'})
assert.equal(qa({playback:[answer]}).status,'red')
assert.equal(qa({playback:[answer],signal:{wifi:'weak'}}).status,'amber')
assert.equal(qa({playback:[answer],acoustic_events:[{requestId:'a'}]}).status,'na')
assert.equal(qa({},[user(1,'开始导览 40 分钟')]).status,'na')
assert.equal(qa({playback:[answer]},[user(2,'详细点')]).status,'na')
assert.equal(qa({duration_s:6},[user(2),done(4)]).status,'amber')
assert.equal(qa({},[user(2),done(4)]).status,'red')
const failed=done(3)
failed.frame.type='task.failed'
assert.equal(qa({duration_s:4},[user(2),failed]).status,'red')
const cancelled=done(3)
cancelled.frame.type='task.cancelled'
assert.equal(qa({duration_s:5},[user(2),cancelled,user(4,'追问','b')]).samples,0)
assert.equal(qa({duration_s:5},[user(2),failed,user(4,'追问','b')]).status,'red')
assert.equal(qa({duration_s:10}).samples,0)
assert.equal(qa({duration_s:10.01}).status,'red')
const again=qa({duration_s:13},[user(2),user(12,'为什么','b')])
assert.equal(again.status,'red')
assert.deepEqual([again.samples,again.questions[0].wait_lb,again.questions[0].superseded],[1,10,true])
const bleedQA=qa({duration_s:12,acoustic_events:[{requestId:'b',kind:'ambient_asr_bleed'}]},[user(2),user(4,'路人','b')])
assert.deepEqual([bleedQA.status,bleedQA.superseded,bleedQA.questions[0].wait_lb],['red',0,10])
assert.equal(qa().status,'red')
for(const phrase of ['跳过','下一个','skip','我回来了','安静一会儿','少讲点','还剩多久？','接着讲',
  'keep talking','continue speaking','resume the tour'])assert.equal(qa({},[user(1,phrase)]).samples,0,phrase)
assert.equal(qa({playback:[answer]},[user(2),user(4,'pause','b')]).superseded,1)
for(const type of ['unworn','background','network']){
  const actions=[{type,ms:3000,value:true,offline:true}]
  assert.equal(qa({actions,duration_s:6}).status,'na')
  assert.equal(qa({actions}).status,'amber')
}
const image=user(2)
image.frame.payload.captureMode='normal'
assert.equal(qa({duration_s:14},[image]).samples,0)
assert.equal(qa({duration_s:14.01},[image]).status,'red')
const photoQA=rules(real({playback:[answer]},{wire:[image],frames_index:[{requestId:'a',oss:{elapsed_ms:6000}}]})).qa_latency
assert.equal(photoQA.status,'amber')
assert.equal(photoQA.questions[0].upload_ms,6000)
assert.equal(qa({offset_ms:undefined,playback:[answer]},[{...user(2),t_s:1}]).worst,10)

// R2. Median speed is 5 chars/s. Only a whole heard sentence qualifies for B.
const opening='先看第一排的军阵。',second='第二排的战士穿着铠甲。'
function resume(text,variant='resume_tail',wire=[],track='legacy_fixture',at=10){
  const playback=[play(0,6,{messageId:'p',text:opening+second+'还有后面的内容',reply:{phase:'interrupted'}}),
    play(at,at+4,{messageId:'q',text}),play(at+5,at+7,{text:'1234567890',reply:{phase:'finished'}})]
  const decisions=['p','q'].map((message_id,i)=>({at_s:i*at,stage:'started',message_id,reserved:'M01',variant}))
  return rules(real({track,playback},{wire,decisions})).restart_after_interrupt
}
assert.equal(resume('咱们接着往下听。'+second).status,'red')
assert.equal(resume('接着刚才说，'+second).status,'red')
assert.equal(resume('咱们接着往下听，拆解最前排轻装弓弩手的齐射战术。'+opening).status,'red')
assert.equal(resume('咱们先把目光收拢过来，看看秦军排兵布阵。'+opening).status,'red')
assert.equal(resume('Picking up where we left off. '+opening).status,'red')
assert.equal(resume("Let's continue. "+opening,'resume_tail',[],'b').status,'red')
assert.equal(resume('接下来看看身后的车马。').status,'green')
assert.equal(resume('接下来看看身后的车马。','resume',[],'demo').status,'green')
assert.equal(resume(opening,'resume',[],'demo').status,'red')
assert.equal(resume(opening,'resume',[user(6,'重新讲')],'demo').status,'na')
assert.equal(resume('接下来看看身后的车马。','opening').status,'red')
assert.equal(resume(opening,'opening',[user(6,'没听清')]).status,'na')
assert.equal(resume(opening,'resume_tail',[],'b',620).status,'amber')

// R3. Each legal span breaks a silent interval. Reconnection adds 15 seconds.
const air=(decisions=[],m={},wire=[])=>rules(real({playback:[play(0,5)],duration_s:70,...m},
  {decisions:[state(0,{}),...decisions],wire})).dead_air
assert.equal(air().status,'red')
assert.equal(air([],{track:'b'}).status,'amber')
for(const hold of [{hold_kind:'bookmark'},{hold_unsuitable:true},{hold_kind:'transition'},
  {hold_kind:'announced_free_view'},{hold_kind:'free_view'},{paused:true}]){
  assert.equal(air([state(10,hold),state(65,{paused:false})]).worst,5)
}
assert.equal(air([],{},[user(8,'quiet'),done(10),user(62,'resume','b'),done(65,'b')]).worst,5)
assert.equal(air([],{actions:[{type:'network',ms:9000,offline:true},{type:'network',ms:25000,offline:false}]}).worst,30)
assert.equal(air([],{},[user(8)]).count,0)
assert.equal(air([],{duration_s:200},[user(8)]).worst,132)
for(const type of ['error','task.failed']){
  const failure=done(10)
  failure.frame.type=type
  assert.equal(air([],{},[user(8),failure]).worst,60)
}
const perfect=air([],{duration_s:5})
assert.deepEqual([perfect.status,perfect.samples,perfect.worst],['green',1,0])

// R4. The budget starts at first speech, not at the start of the recording.
const early=(duration_s,closing_status,wire=[])=>rules(real({playback:[play(20,30)],config:{commandless_start:true},
  planned_route:{duration_s}},{wire,decisions:[state(1800,{ended:true,closing_status})]})).early_end
assert.equal(early(2400).worst,620)
assert.equal(early(2400).status,'red')
assert.equal(early(2400,'expired_offline').status,'amber')
assert.equal(early(2400,null,[user(40,'结束导览')]).status,'na')
assert.equal(early(2399).status,'na')
assert.equal(early(3000,null,[user(2,'改为 3 分钟'),done(4)]).status,'na')
assert.equal(early(3000,null,[user(2,'start tour 3 minutes'),done(4)]).status,'na')

// R5. Choose the image at call start. A red aggregate still has amber individual pins.
const decision=(at_s,had_photo)=>({stage:'decision',at_s,llm_ms:1000,had_photo})
const scene=real({perception_events:[{at_s:0,image:'live image'},{at_s:5.5,image:'旧图'}]},
  {decisions:Array.from({length:6},(_,i)=>decision(i+2,i>0)),frames_index:[{status:'delivered',result_s:1,image_source:'local_photo'}]})
const seen=examineRun(scene)
assert.equal(seen.rules.photo_dropped.status,'red')
assert.deepEqual(seen.rules.photo_dropped.by_source.local_photo,{samples:5,dropped:1})
assert.equal(seen.issues[0].severity,'amber')
assert.equal(JSON.stringify(seen),JSON.stringify(examineRun(scene)))
assert.equal(rules(real({perception_events:[{at_s:0,image:'旧图'}]},{decisions:[decision(3,false)]})).photo_dropped.status,'na')
const venue={zones:[{id:'hall',bounds:[0,0,9,9],is_target_area:true},{id:'exit',bounds:[10,0,20,9],is_target_area:false}]}
const point=(t_s,x_m)=>({t_s,connected:true,pos:{x_m,y_m:1}})
const proxy=x=>rules(real({track:'legacy_proxy',venue},{decisions:[decision(3,false)],trace:[point(1,1),point(2,x)],
  frames_index:[{status:'delivered',result_s:1}],wire:[{ms:1000,direction:'up',frame:{type:'environment.event',
    payload:{captureElapsedMs:1000,sampleElapsedMs:1000}}}]})).photo_dropped
assert.equal(proxy(1).status,'amber')
assert.equal(proxy(3.5).status,'na')

const candidate=real({perception_events:[{at_s:0,image:'现场图'}]},{
  decisions:[{...decision(4,false),fallback_reason:'cooldown'},{...decision(5,false),audio_only:true},
    {...decision(6,false),llm_ms:0},decision(46,true),decision(47,false)],
  frames_index:[{status:'delivered',result_s:1,image_source:'real_photo'},
    {status:'delivered',result_s:2,trigger:'question',image_source:'render_3d'}]})
assert.deepEqual(rules(candidate).photo_dropped.by_source,{real_photo:{samples:1,dropped:0}})
const departure=real({venue,playback:[play(0,15)],config:{commandless_start:true},
  planned_route:{duration_s:2700,waypoints:[{t_s:2700,x_m:12,y_m:1}]}},
  {trace:[point(5,1),point(60,12)],decisions:[state(70,{ended:true})]})
assert.equal(rules(departure).early_end.status,'na')
departure.manifest.planned_route.waypoints.unshift({t_s:120,x_m:2,y_m:1})
assert.equal(rules(departure).early_end.status,'red')

// R6. A legacy bookmark has no reliable expiry clock.
function book(remaining,back,playback=[],wire=[]){
  const trace=[point(5,12)]
  if(back)trace.push(point(back,1))
  return rules(real({venue,playback},{wire,trace,decisions:[state(5,{hold_kind:'bookmark',bookmark_remaining_s:remaining}),
    state(25,{ended:true})]})).bookmark_misend.status
}
assert.equal(book(30,30),'red')
assert.equal(book(15,30),'amber')
assert.equal(book(15,10),'red')
assert.equal(book(undefined,10),'red')
assert.equal(book(undefined,30),'na')
assert.equal(book(30,null),'na')
assert.equal(book(15,10,[play(11,15)]),'green')
assert.equal(book(15,10,[],[user(12,'end tour')]),'na')

const away=state(5,{hold_kind:'bookmark',bookmark_remaining_s:7200})
const returned=(extra,variant,duration_s=180)=>rules(real({venue,duration_s,
  playback:[play(15,18,{messageId:'p'})]}, {trace:[point(5,12),point(10,1)],
  decisions:[away,{stage:'started',at_s:15,message_id:'p',variant},...extra]})).bookmark_misend
const restored=returned([state(12,{hold_kind:null}),state(170,{ended:true})],'resume_tail')
assert.equal(restored.status,'green')
assert.equal(restored.worst,7)
for(const variant of ['farewell','return_offer_bridge','scope_offer']){
  assert.equal(returned([],variant,69).status,'na')
  assert.equal(returned([],variant,70).status,'red')
  assert.equal(returned([state(12,{}),state(30,{ended:true})],variant).status,'red')
}
assert.equal(returned([state(20,{ended:true})],'default').status,'red')
const oldNotice=real({venue,playback:[play(15,18,{messageId:'unmarked'})]},{
  trace:[point(5,12),point(10,1)],decisions:[{stage:'started',at_s:1,message_id:'intro',variant:'default'},away]})
assert.equal(rules(oldNotice).bookmark_misend.status,'red')
oldNotice.decisions.push(state(12,{hold_kind:null}))
assert.equal(rules(oldNotice).bookmark_misend.status,'green')

// Filtered navigation keeps its own selection even when the playhead is two seconds behind.
const saved=global.document,nodes=new Map(),jumps=[],rects=[]
const node=()=>({style:{},children:[],classList:{toggle(){}},getContext:()=>({fillRect(...args){rects.push(args)}}),
  append(...items){this.children.push(...items)},replaceChildren(){this.children=[]},click(){this.onclick()},
  removeAttribute(name){delete this[name]},getAttribute(name){return this[name]},setAttribute(name,v){this[name]=v}})
const get=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)}
global.document={getElementById:get,createElement:node}
try{
  const route={duration_s:90,events:[]}
  const jump=t=>{get('seek').value=t;jumps.push(t)}
  const panel=timeline(real({playback:[play(16,18,{expert:'qa',requestId:'a'}),play(48,49,{expert:'qa',requestId:'b'})]},
    {wire:[user(6),user(42,'next question','b')],summary:{anomalies:[{t_s:30,kind:'noise'}]}}),route,jump)
  get('seek').value=0
  assert.deepEqual(get('pins').children.map(n=>n.className),['red','amber'])
  assert.match(get('pins').children[0].title,/00:06 · 红 · .*归属/)
  for(const id of ['nextPin','nextPin','nextPin','prevPin'])get(id).click()
  assert.deepEqual(jumps,[4,40,4,40])
  get('pinInfo').click()
  get('pinRed').click()
  assert.deepEqual(get('pins').children.map(n=>n.className),['info','amber'])
  get('nextPin').click()
  assert.equal(jumps.at(-1),28)
  panel.focus(panel.result.issues[0])
  assert.equal(jumps.at(-1),4)
  assert.equal(get('pinRed')['aria-pressed'],'true')
  get('seek').value=36
  get('nextPin').click()
  assert.equal(jumps.at(-1),40)
  get('seek').value=43
  get('prevPin').click()
  assert.equal(jumps.at(-1),40)
  timeline(scene,route,jump)
  get('pins').children[0].click()
  assert.equal(jumps.at(-1),seen.issues[0].t_s)
  assert.equal(get('visionCard')['data-focus'],'')
  timeline({summary:{anomalies:[{t_s:100},{t_s:102}]}},{duration_s:3000},jump)
  assert.match(get('pins').children[1].style.left,/12px/)
  timeline(real({playback:[play(0,5)]},{decisions:[state(0,{})]}),route,jump)
  assert.ok(rects.at(-1)[0]>0&&rects.at(-1)[2]<2000)
  timeline({summary:{ux_audit:{issues:[{t_s:12,severity:'yellow',kind:'legacy'}]}}},route,jump)
  get('pins').children[0].click()
  assert.equal(jumps.at(-1),12)
}finally{global.document=saved}

// S22b: acoustic answers are informational. Attribute skips only to an interrupted beat.
const bleed={kind:'ambient_asr_bleed',requestId:'noise',ms:10000,interrupted_message_id:'intro'}
const skipped=real({duration_s:40,acoustic_events:[bleed],playback:[
  play(1,10,{messageId:'intro',reply:{phase:'interrupted'}}),
  play(20,24,{messageId:'response',expert:'qa',requestId:'noise'}),
  play(25,30,{messageId:'next'})
]},{wire:[user(10,'这个就是那个将军俑吧','noise')],decisions:[
  {at_s:1,stage:'started',message_id:'intro',reserved:'M01-01'},
  {at_s:25,stage:'started',message_id:'next',reserved:'M01-02'}
]})
const check=examineRun(skipped)
assert.equal(check.bleed_answered,1)
assert.equal(check.rules.qa_latency.status,'na')
assert.deepEqual(check.issues.map(p=>[p.severity,p.detail]),[['amber','串音后跳段未续讲']])
const nearTail=structuredClone(skipped)
nearTail.manifest.playback[0].text='1234567890'
Object.assign(nearTail.manifest.playback[2],{text:'12345',reply:{phase:'finished'}})
assert.equal(examineRun(nearTail).issues.length,0)
const extra=structuredClone(skipped)
extra.decisions[0].extended=true
assert.equal(examineRun(extra).issues.length,0)
skipped.manifest.playback.push(play(31,40,{messageId:'back'}))
skipped.decisions.push({at_s:31,stage:'started',message_id:'back',reserved:'M01-01'})
assert.equal(examineRun(skipped).issues.length,0)
const asr={profile:'heavy',intended:'彩绘是什么？',sent:'嗯菜会',ops:['彩绘→菜会']}
const trial=real({actions:[{ms:1000,requestId:'a',asr}],playback:[{...answer,text:'彩绘是…'}]},
  {wire:[user(2,asr.sent)]})
assert.deepEqual(examineRun(trial).asr_trials,[{...asr,t_s:2,answer:'彩绘是…',wait_s:10}])
assert.equal(rules(trial).qa_latency.status,'red')

import {compareRuns,source} from '../src/evorealm/studio/web/diff.js'
const base=real({venue_id:'pit1',control_mode:'autopilot_background',planned_route_sha256:'route',completion:'complete',
  vlm_domain:'3d_render_no_ref',initial_auto_capture:true,config:{profile:'full',noise:'quiet',voice:'v',density:null,photo_size:'720',signal:{ble:'strong',wifi:'full'},
    approach_from_east:true,commandless_start:false},pending_reports:3,playback:[answer]},
  {wire:[user(2)],decisions:[decision(3,false)]})
const diff=other=>compareRuns(base,other)
assert.ok(diff(base).comparable&&diff(base).rows.every(r=>r.trend==='flat'))
const current=structuredClone(base)
current.manifest.control_mode='autopilot_foreground'
current.manifest.pending_reports=1
current.manifest.playback[0].playing_at_ms=14000
current.decisions[0].had_photo=true
const trend=(obj,key)=>diff(obj).rows.find(r=>r.label===key).trend
assert.equal(trend(current,'待补回执'),'better')
assert.equal(trend(current,'问答起播最慢'),'worse')
assert.equal(trend(current,'带图决策占比'),'better')
assert.equal(trend(current,'丢图率'),'flat')
const close=structuredClone(base)
close.manifest.playback[0].playing_at_ms=13000
close.manifest.pending_reports=2
assert.ok(diff(close).rows.every(r=>r.trend==='flat'))
for(const change of [{initial_auto_capture:false},{planned_route_sha256:'other'},{control_mode:'manual'},{completion:'incomplete'},
  ...Object.keys(base.manifest.config).map(k=>({config:{...base.manifest.config,[k]:'other'}})),
  {vlm_domain:'mixed_3d_and_local_photo'},{vlm_domain:'mixed_3d_and_real_photo_pack'},{venue_id:'other'},{hall_ids:['other']}]){
  const result=diff({...current,manifest:{...current.manifest,...change}})
  assert.equal(result.comparable,false)
  assert.equal(result.reasons.length,1)
  assert.ok(result.rows.every(r=>r.trend==='flat'))
}
const mixed=real({perception_events:[{at_s:0,image:'现场图'}]},{
  decisions:[decision(3,true),decision(5,false)],frames_index:[
    {result_s:1,status:'delivered',image_source:'render_3d'},
    {result_s:3,status:'delivered',image_source:'real_photo'}]})
assert.deepEqual(rules(mixed).photo_dropped.by_source,{render_3d:{samples:1,dropped:0},real_photo:{samples:1,dropped:1}})
assert.equal(source(base),'3d')
assert.equal(source(scene),'mixed_local')
assert.equal(source(mixed),'mixed_real_pack')
const packDiff=diff({...current,frames_index:mixed.frames_index})
assert.deepEqual(packDiff.reasons,['画面来源不同或缺失'])
assert.ok(!packDiff.comparable&&packDiff.rows.every(r=>r.trend==='flat'))
const mismatch=diff(real({initial_auto_capture:true,config:base.manifest.config,venue_id:'different',control_mode:'manual'}))
assert.equal(mismatch.reasons.length,5)
const packed=(pack_id,pack_sha256)=>({...current,frames_index:mixed.frames_index,
  manifest:{...current.manifest,photo_pack:{pack_id,pack_sha256}}})
assert.equal(compareRuns(packed('a','1'),packed('a','1')).comparable,true)
for(const other of [packed('b','1'),packed('a','2')]){
  const result=compareRuns(packed('a','1'),other)
  assert.ok(!result.comparable&&result.rows.every(r=>r.trend==='flat'))
}
const proportion=n=>({...current,decisions:Array.from({length:100},(_,i)=>decision(i,i<n))})
assert.equal(trend(proportion(2),'带图决策占比'),'flat')
assert.equal(trend(proportion(3),'带图决策占比'),'better')
const v2={...base,manifest:{...base.manifest,track:'legacy_proxy',venue_id:'pit1',venue},trace:[point(1,1),point(2,1)],
  frames_index:[{status:'delivered',result_s:1}],wire:[{ms:1000,direction:'up',
    frame:{type:'environment.event',payload:{captureElapsedMs:1000,sampleElapsedMs:1000}}}]}
const v3={...current,manifest:{...current.manifest,perception_events:[{at_s:0,image:'现场图'}]}}
const across=compareRuns(v2,v3)
assert.ok(across.comparable)
const loss=across.rows.find(r=>r.label==='丢图率')
assert.deepEqual([loss.baseline,loss.value,loss.trend],[1,0,'flat'])

{
  const reference=structuredClone(base)
  reference.wire=[user(1),user(20,'第二问','b')]
  reference.manifest.playback=[play(13,15,{requestId:'a',expert:'qa'}),play(23,25,{requestId:'b',expert:'qa'})]
  const missed=structuredClone(reference)
  missed.manifest.playback.shift()
  const rows=compareRuns(reference,missed).rows
  assert.equal(rows.find(r=>r.label==='未答/失败提问数').trend,'worse')
  for(const label of ['问答起播中位','问答起播最慢'])assert.equal(rows.find(r=>r.label===label).trend,'flat')
  const fast=structuredClone(reference)
  fast.manifest.playback[0].playing_at_ms=4000
  assert.equal(compareRuns(fast,reference).rows.find(r=>r.label==='问答慢').trend,'worse')
  const chain=qa({duration_s:22},[user(1),user(8,'怎么回事','b'),user(15,'听得到吗','c')])
  assert.deepEqual([chain.status,chain.superseded,chain.questions[0].wait_lb],['red',2,21])
  for(const type of ['task.failed','error']){
    const late=done(7)
    late.frame.type=type
    const answered=qa({playback:[play(5,6,{requestId:'a',expert:'qa'})]},[user(2),late])
    assert.deepEqual([answered.status,answered.questions[0].failed,answered.worst],['green',false,3])
    assert.deepEqual(answered.late_failures,[{requestId:'a',at_s:7,played_at_s:5}])
  }
}

// Stage 4.5 calibration: contracted leisurely / 50m deep-stop breathing [38, 42] vs normal [30, 45].
{
  const gapRun=(gapS,m={},decisions=[state(0,{commission_s:2400})],wire=[])=>rules(real({
    track:'demo',playback:[play(0,5),play(5+gapS,10+gapS)],duration_s:15+gapS,...m
  },{decisions,wire})).dead_air
  // Normal run: 35s is amber, 46s is red.
  assert.equal(gapRun(35).status,'amber')
  assert.equal(gapRun(35).leisurely_breathing_count,0)
  assert.equal(gapRun(46).status,'red')
  // Contracted 50m (commission_s >= 2700): 35s allowed (tracked), 40s amber, 43s red!
  const long50=gapRun(35,{commission_s:3000},[state(0,{commission_s:3000})])
  assert.equal(long50.status,'green')
  assert.equal(long50.leisurely_breathing_count,1)
  assert.equal(long50.worst,35)
  assert.equal(gapRun(40,{commission_s:3000},[state(0,{commission_s:3000})]).status,'amber')
  assert.equal(gapRun(43,{commission_s:3000},[state(0,{commission_s:3000})]).status,'red')
  // Visitor requests "不赶时间慢慢逛" opens leisurely (must NOT match "赶时间" inside "不赶时间");
  // later "只剩三分钟赶回酒店" closes leisurely back to strict [30, 45].
  const openByText=gapRun(35,{},[state(0,{commission_s:2400}),state(20,{commission_s:2400})],
    [user(2,'我今天不赶时间，打算慢慢逛够五十分钟','u1'),done(4,'u1')])
  assert.equal(openByText.status,'green')
  assert.equal(openByText.leisurely_breathing_count,1)
  const closedByRush=gapRun(35,{commission_s:3000},[state(0,{commission_s:3000})],
    [user(4,'只剩三分钟赶回酒店开会，简短点','u2'),done(4.5,'u2')])
  assert.equal(closedByRush.status,'amber')
  assert.equal(closedByRush.leisurely_breathing_count,0)
}
