import {beaconLayout} from './twin.js'
import {compareRuns,venueId} from './diff.js'
import {ruleNames} from './redlines.js'
import {eastPlaza,hardwareRenderer,midVisit,pathFor,unsupported} from './autopilot.js'
import {batchPanel,photoPackChoices} from './batch.js'
import {liveWalk,auditPanel} from './live.js'
import {createReplay,replayScene,routeClock,reconcile} from './replay.js'
import {scene,crowds} from './scene_builder.js'
import {renderer} from './renderer.js'
import {advancePhase,cameraPose,clamp,clock,pairedEvents,pose,sound,traceAt} from './fpv_player.js'
import {capture,sampleRoute,stableAt} from './virtual_camera.js'
import {editor,freeStride} from './route_editor.js'
import {overlay} from './arcui_overlay.js'
import {generateRoute,styles} from './route_generator.js'
import {syncSeek,timeline,showHUD,walkMeter,walkHUD,buildExaminerSummary,closingMissed} from './hud_pip.js'

const $=id=>document.getElementById(id)
let engine,venues,routes,conditions,venue,route,run,mode='play',time=0,playing=false
let phase=0,packRevision=0,dirty=true,built=null,lastHUD=-1,pack=null,frames=[],messageTimer
function report(text){
  clearTimeout(messageTimer)
  const headerBottom=document.querySelector('header').getBoundingClientRect().bottom
  const batchBottom=$('batchStatus').hidden?0:$('batchStatus').getBoundingClientRect().bottom
  $('notice').style.top=(Math.max(headerBottom,batchBottom)+8)+'px'
  $('notice').hidden=false;$('notice').textContent=text
  messageTimer=setTimeout(()=>$('notice').hidden=true,5000)
}
function action(fn){
  return async event=>{
    try{await fn(event)}catch(e){report(e.message)}
  }
}
let supportsBatch=false,bootId,frozen=null,original=null,starting=false,revision=0,caseTime=0
const frozenEnv=()=>mode==='walk'?frozen?.env:null
const sceneMatches=()=>!frozen||($('world').dataset.look===frozen.env.scene_version&&$('world').dataset.light===frozen.env.lighting)
async function api(path,body,signal){
  const response=await fetch('/api/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{signal})
  if(response.headers.get('X-Studio-Batch')==='1'){
    supportsBatch=true
    bootId??=response.headers.get('X-Studio-Boot')
  }
  const data=await response.json()
  if(!response.ok)throw Object.assign(Error(Array.isArray(data.detail)?data.detail[0].msg:data.detail||'请求失败'),{status:response.status})
  return data
}
const refreshPhotoPacks=photoPackChoices(api,loading=>{
  $('pilotStart').disabled=loading
  $('execute').disabled=loading||live.locked||$('save').disabled||edit.recording||document.body.hasAttribute('data-running')
  $('liveStart').disabled=loading||!!live.batchBusy||edit.recording||!frame?.walk
},()=>live.locked,()=>!!frozen)
function options(id,items,label,key){
  $(id).replaceChildren(...items.map(item=>new Option(label(item),item[key])))
}
const soundTrack=sound(report)
const arc=overlay($('spatial'))
let replay,frame=null,meter,prevPerspective,selection
// Only the Studio snapshot carries the optional render setting. Keep the editor's
// player, sensor pose, and route waypoints independent of camera settings.
function liveFrame(){
  if(!frame?.walk||venue.venue_id!=='pit1'||live.pilot?.active&&!frozen)return frame
  return {...frame,p:{...frame.p,lighting:$('world').dataset.light,scene_version:$('world').dataset.look}}
}
const live=liveWalk({api,report,showWalkShot,current:()=>({venue,route,frame:liveFrame(),recording:edit.recording}),
  cameraReady:async()=>{
    const current=engine
    const timeoutMs=live.pilot?15000:5000
    current?.setLook(visualProfile(),lighting.value,{retry:!sceneMatches(),timeoutMs})
    const loaded=await current?.whenReady(timeoutMs)
    if(!current||current!==engine||live.pilot&&!loaded)return false
    drawFrame(performance.now())
    return sceneMatches()
  },
  camera:(t,stable=frame.stable)=>{
    const eye=live.pilot?.active?cameraPose(frame.p,phase,null,1,$('bob').checked):frame.eye
    return capture(engine,venue,live.pilot?.route??route,eye,live.pilot?.active?live.pilot.time:t,stable,null,frozenEnv()?.photo_size??$('photoSize').value,frame.crowdOpts)
  },
  openReplay:async id=>{if(frozen)leaveCase();await listRuns();if(await load(id))report('已保存实走 · 点击「体检总表」查看整场表现')},
  change:active=>{
    showWalkShot()
    if(active){
      $('profile').textContent=$('realProfile').selectedOptions[0].textContent
      $('source').textContent=route.title+' · '+$('target').selectedOptions[0].textContent
      $('badge').textContent='接入中';$('subtitle').textContent='';$('progress').hidden=true
    }else{
      profile()
      edit.check()
    }
    arc.reset()
  }})
live.expand=()=>arc.look($('spatial').dataset.page==='RIGHT'?'MAIN':'RIGHT',report)
const stride=freeStride()
const edit=editor(report,(draft,direct)=>{
  openRoute(venue,draft,true,'draw')
  if(direct)action(()=>execute(true))()
  else report('录制完成 · 可保存、导出或运行')
},spec=>{
  if(mode!=='draw')return
  if(pack)clearPack()
  $('source').textContent=spec?summary(spec):venue.name+' · '+$('validation').textContent
  $('route').options[0].textContent=(spec?routeLabel(spec):$('title').value.trim()||'未命名路线')+' · 草稿'
},live,stride)
// Playback always reads its immutable bundle. venue/route belong to the editor.
const preview=t=>pose(run.manifest.route,t,run.trace)
const siteBeacons=site=>site.beacons?.length?site.beacons:
  venues.find(v=>v.venue_id===site.venue_id&&v.bounds_m?.depth===site.bounds_m?.depth)?.beacons
const activeSite=()=>mode==='play'?run.manifest.venue:venue
const sameRoute=()=>!edit.dirty&&route===run.manifest.route
// The server serializes RouteSpec fields in schema order.
const canonical=spec=>JSON.stringify(spec,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
const density=()=>$('density').value===''?null:Number($('density').value)
function clearPack(){
  packRevision++
  pack=null
}
function play(on){
  playing=on
  $('play').textContent=on?'暂停':'播放'
  if(on)soundTrack.unlock()
  else soundTrack.stop()
  if(on&&time>=run.manifest.route.duration_s)seek(0)
  if(on)previous=performance.now()
}
function seek(t){
  $('fault').textContent=''
  phase=0;arc.reset()
  soundTrack.stop();time=clamp(t,0,run.manifest.route.duration_s);dirty=true
  syncSeek(time)
}
let authorView='walk'
function review(dialog){
  play(false)
  dirty=true
  if($('examinerDialog').open)$('examinerDialog').close()
  dialog.showModal()
  dialog.scrollTop=0
}
function routeLabel({duration_s:t,title,route_id}){
  return (route_id?.startsWith('custom_')?'[自定义] ':'')+(t%60?clock(t):t/60+' 分钟')+' · '+title
}
function routeOptions(){
  const rest=routes.filter(r=>r.venue_id===venue.venue_id&&r.route_id!==route.route_id)
  options('route',[route,...rest],r=>r===route&&edit.dirty?
    (edit.empty?'空白路线':routeLabel(r))+' · 草稿':routeLabel(r),'route_id')
}
function syncDraft(){
  if(frozen||!edit.dirty)return
  const draft=edit.draft()
  if(canonical(draft)!==canonical(route)){
    route=draft
    clearPack()
    routeOptions()
  }
}
function setMode(next){
  if(live.locked)return report('请先保存或放弃本次实走')
  if(edit.recording)return report('请先停止录制，保留这次路线')
  if(next==='author')next=authorView
  if(mode==='draw'&&next!=='draw'&&!edit.empty){
    try{syncDraft()}catch(error){
      if(next!=='play')return report(error.message)
    }
  }
  play(false)
  $('notice').hidden=true
  if(prevPerspective)$('perspective').value=prevPerspective
  prevPerspective=null
  $('demoCard').setAttribute('aria-pressed','false')
  const author=next==='walk'||next==='draw'
  if(author)authorView=next
  if(next==='walk'&&sameRoute()){
    const current=venues.find(v=>v.venue_id===venue.venue_id)
    if(current&&current!==venue){
      venue=current
      edit.load(venue,route)
    }
  }
  if(next!=='walk')live.stopAmbient()
  mode=next
  const tab=author?'author':next
  document.body.dataset.mode=tab
  document.body.dataset.authorView=author?next:''
  for(const b of document.querySelectorAll('[data-tab]')){
    b.classList.toggle('active',b.dataset.tab===tab)
    b.setAttribute('aria-pressed',String(b.dataset.tab===tab))
  }
  for(const b of document.querySelectorAll('[data-editor]'))
    b.setAttribute('aria-pressed',String(b.dataset.editor===next))
  $('playback').hidden=next!=='play'
  $('authorTools').hidden=!author
  $(next==='draw'?'headerContext':'routeTools').append($('authorTools'))
  $(next==='play'?'provenance':'identity').prepend($('origin'))
  showWalkShot()
  replay=null
  if(next==='play'){
    replay=createReplay(run,showWalkShot,live.signalLevels)
    for(const b of document.querySelectorAll('[data-signal]'))b.disabled=true
  }else live.preview()
  $('photo').hidden=next!=='play'||!!run.manifest.live_walk||run.manifest.evidence==='real_agent'
  $('subtitle').textContent=''
  $('progress').hidden=true
  $('runDraft').hidden=next!=='draw'
  $('plan').hidden=$('editor').hidden=next!=='draw'
  $('walkMap').hidden=next!=='walk'
  $('displacement').hidden=next!=='walk'
  $('walk').hidden=next==='draw'
  frame=null
  $('autoTest').disabled=$('liveStart').disabled=true
  $('world').hidden=next==='draw'
  $('place').textContent=$('walkArea').textContent=$('coords').textContent=''
  $('perspective').querySelector('[value=top]').disabled=next==='walk'
  if(next==='walk'&&$('perspective').value==='top')$('perspective').value='ar'
  cameraChanged()
  showArc(false)
  const site=activeSite()
  if(engine&&built!==site.scene_3d){
    engine.build(scene(site));built=site.scene_3d
  }
  profile()
  if(next==='walk'){
    $('chariot').hidden=site.venue_id!=='pit1'||!site.scene_3d.fixtures
    const hasPlaza=site.venue_id==='pit1'&&site.zones.some(z=>z.id==='east_plaza')
    $('eastPlaza').hidden=$('westExit').hidden=!hasPlaza
    meter=walkMeter()
    const basePose=frozen?pose(route,0):sameRoute()?preview(time):pose(route,0)
    const start=(!frozen&&!sameRoute()&&site.venue_id==='pit1'&&site.scene_3d?.pit_rect)?
      {...basePose,x_m:site.scene_3d.pit_rect[2]+.48,y_m:36,yaw_deg:180,pitch_deg:-21,crowd_density:.22,note:'栏杆前'}:basePose
    const player=edit.walk(true,start)
    meter(player,performance.now()/1000)
    delete $('autoStart').dataset.explicit
    live.autoStartAt(venue,start)
    routeOptions()
    if(edit.empty)$('source').textContent=venue.name+' · 空白路线 · 可直接录制'
  }
  else edit.walk(false)
  selectLighting()
  previous=performance.now()
  if(next==='draw')edit.check()
  dirty=true
}
const profiles={glasses_v1_digital_twin:'V1 数字孪生',glasses_v10_live:'现网真机模式',glasses_stage2_full:'增强运动模式',v10_legacy:'现网基线',v10_motion:'增强运动档',full_motion_ble:'满血增强档'}
function summary(spec){
  return [venue.name,clock(spec.duration_s),edit.count+' 个航点',pairedEvents(spec.events).length+' 个事件'].join(' · ')
}
function profile(){
  const recorded=mode==='play'&&run.manifest.condition
  const key=recorded?recorded.device_profile:$('realProfile').value
  $('profile').textContent=(recorded?'':'待运行 · ')+(profiles[key]||'档位未知')
  $('profile').classList.toggle('legacy',key==='v10_legacy')
  const en=typeof window!=='undefined'&&window.EVOREALM_LANG==='en'
  const minutes=route.duration_s/60
  const duration=Number.isInteger(minutes)?minutes+(en?' min':' 分钟'):clock(route.duration_s)
  const vTitle=en?({pit1:'Terracotta Pit 1',asian_art_sf:'3-Gallery Art Museum'}[venue.venue_id]||venue.venue_id):(venue.venue_id==='pit1'?'一号坑':venue.name)
  $('sceneName').textContent=vTitle+' · '+(edit.empty?(en?'Blank Route':'空白路线'):duration)
  $('routeName').textContent=edit.empty?'空白路线':route.title
  $('routeInfo').textContent=edit.empty?venue.name+' · 请先添加航点或录制路线':summary(route)
  const evidence=String(run?.manifest?.evidence??'')
  const original=run?.audio_slices?.some(s=>s.source_type==='minimax'&&s.path?.endsWith('.mp3'))
  $('origin').toggleAttribute('data-archive',mode==='play'&&evidence!=='real_agent')
  $('origin').textContent=mode==='draw'?'2D 路线编排':mode==='walk'?'实走预览':
    evidence==='real_agent'?'真导览回放 · '+(original?'原声':'无录音'):
    run.manifest.fixture?'历史离线样板':'历史仿真回放'
  const models=[evidence==='real_log_replay'?'实采日志回放 · 位置仅供参考':'',evidence.includes('live_llm')?'真语言模型':'',evidence.includes('live_vlm')?'真视觉模型':''].filter(Boolean)
  const layout=beaconLayout(run?.manifest??{})==='dense_future'?' · 未来密集信标（未标定压力场景）':''
  if(recorded&&evidence==='real_agent'){
    const {venue_service,deployment_observed,milvus_pool_c,vlm_domain,asr_coverage}=run.manifest
    const deployment=deployment_observed===true?'已获取部署标识':
      deployment_observed==='黑盒不可见'?'部署黑盒不可见':'部署未核实'
    const pool=milvus_pool_c==='track_a_only'?'依赖测试检索库':
      milvus_pool_c==='not_applicable_in_pit1_substitute'?'一号坑无检索索引':'索引未知'
    const images=vlm_domain==='mixed_3d_and_real_photo_pack'?'3D 与实拍照片集':
      vlm_domain==='mixed_3d_and_local_photo'?'3D 与本地实拍':
      vlm_domain==='3d_render_no_ref'?'3D 无参考图':'图片来源未知'
    const service=run.manifest.track==='demo'?'内置零密钥离线演示脑':
      run.manifest.track==='custom_ws'?'自定义外部 WebSocket Agent':
      venue_service==='builtin_demo_offline'?'内置零密钥离线演示脑':
      venue_service==='custom_ws_agent'?'自定义外部 WebSocket Agent':'本地数字孪生场馆'
    $('source').textContent=['真导览回放',service,deployment,pool,images,
      asr_coverage==='text_bypassed'?'文本输入，未经过语音识别':'语音识别情况未知'].join(' · ')+layout
  }else $('source').textContent=recorded?(run.manifest.fixture?'演示样板 · 离线':
    '仿真回放 · '+(models.join(' + ')||'离线')+layout):$('routeInfo').textContent
}
function openRoute(site,spec,unsaved=false,next=mode){
  clearPack()
  if(!frozen&&venue&&venue.venue_id!==site.venue_id)refreshPhotoPacks(site.venue_id)
  venue=site;route=spec
  $('venue').value=site.venue_id
  $('density').value=''
  edit.load(venue,route,unsaved)
  routeOptions()
  setMode(next)
}
const frozenControls=['target','realProfile','voice','noise','photoSize','density','view','bob','autoCapture','lighting','task',
  ...[...$('twinSettings').querySelectorAll('input,select')].map(el=>el.id)]
function lockCase(on){
  document.body.toggleAttribute('data-frozen',on)
  for(const el of document.querySelectorAll('#config > :not(h2,#caseTools,#realBar,#logs,#packets),#realBar > :not(#remaining,#technical),#plan,#editor,#noiseSeg,#noiseDetails,#autoCapture,#bleSignal,#wifiSignal,#chariot,#eastPlaza,#westExit,header nav'))el.inert=on
  for(const id of ['runCase','caseBadge','leaveCase','casePreview'])$(id).hidden=!on
  $('caseChoice').disabled=on
  $('refreshCases').disabled=on
}
function leaveCase(){
  if(live.locked)return
  ++revision
  if(!original)return
  const saved=original
  original=frozen=null
  lockCase(false)
  openRoute(saved.venue,saved.route,false,'walk')
  for(const [id,value,checked,disabled] of saved.controls){
    $(id).value=value;$(id).checked=checked;$(id).disabled=disabled
  }
  $('caseChoice').value=''
  $('caseHint').textContent=''
  const autoCapture=$('autoCapture').checked
  $('target').dispatchEvent(new Event('change'))
  $('autoCapture').checked=autoCapture
  $('noise').dispatchEvent(new Event('change'))
  selectLighting()
  refreshPhotoPacks(venue.venue_id)
  profile()
}
async function listCases(){
  const result=await api('studio/cases?venue_id=pit1')
  if(result.studio_boot_id!==bootId)throw Error('Studio 已重启，请刷新页面后重选')
  return result.items
}
async function refreshCases(){
  const cases=await listCases()
  if(frozen||starting)return
  $('caseChoice').replaceChildren(new Option('选择本地冻结剧本',''),...cases.map(c=>{
    const option=new Option([c.latest?'最新':'',c.short_code,c.title,c.diff,c.reason].filter(Boolean).join(' · '),'case:'+c.case_sha256)
    option.disabled=!c.ready
    return option
  }))
  $('caseHint').textContent=cases.length?'运行时会调用真实导览服务。':'本机暂无剧本，请先用项目 Skill 发布。'
}
const caseEventNames={
  stray_hall_beacon:'单窗异厅信标',wear_toggle:'切换佩戴',camera_fault:'相机故障',gps_stale_replay:'重放旧定位',
  turn_head:'转头背对坑',photo_capture:'拍照',user_question:'提问',user_command:'口令',
  network_disconnect:'断网',crowd_shuffle:'挤人群',ambient_bleed:'路人串音',unworn:'摘镜',
  background:'切后台',remaining_time:'问剩余时间',user_stop_tap:'打断',detour_outside:'暂时离馆'
}
function previewCase(t){
  if(t!==caseTime)meter(pose(route,t),performance.now()/1000,true)
  caseTime=t
  $('caseSeek').value=String(t)
  $('caseTime').textContent=clock(t)+' / '+clock(route.duration_s)
  dirty=true
}
function installCase(snapshot){
  if(edit.dirty||edit.recording||live.locked||mode!=='walk')throw Error('请先保存草稿并进入空闲的实走评估')
  const site=venues.find(v=>v.venue_id===snapshot.route.venue_id),env=snapshot.env
  pathFor(site,snapshot.route,env.approach_from_east)
  original??={route,venue,controls:frozenControls.map(id=>[id,$(id).value,$(id).checked,$(id).disabled])}
  const keepCustomWs=($('target').value==='custom_ws'||original.controls.find(([id])=>id==='target')?.[1]==='custom_ws')&&!!$('agentWs')?.value?.trim()
  frozen=snapshot
  caseTime=0
  ++loadRevision
  lockCase(true)
  live.stopAmbient()
  for(const [id,v] of Object.entries({target:keepCustomWs?'custom_ws':env.target,realProfile:env.profile,voice:env.voice,noise:env.noise,
    photoSize:env.photo_size,density:'',view:env.fov,task:''}))$(id).value=String(v)
  if(['demo','custom_ws'].includes(env.target))live.showTwinSettings(env)
  $('bob').checked=env.bob
  $('target').dispatchEvent(new Event('change'))
  $('autoCapture').checked=env.auto_capture
  openRoute(site,snapshot.route,false,'walk')
  live.signalLevels(env.signal)
  $('caseBadge').textContent='冻结 · '+snapshot.case_sha256.slice(0,10)+' · 真实调用'
  $('caseHint').textContent=[route.title,env.lighting,env.noise,env.photo_size,env.photo_pack||'3D 抓拍'].join(' · ')
  $('caseSeek').max=String(route.duration_s)
  $('caseEvents').replaceChildren(...route.events.map(e=>{
    const b=document.createElement('button')
    const w=e.when
    const time=!w?clock(e.t_s):w.on_get_frame?'第 '+w.on_get_frame+' 次补拍后 '+(w.offset_ms??0)+' ms':
      w.after_speech_s?'开讲满 '+w.after_speech_s+' 秒':w.on_speech_end?'第 '+w.on_speech_end+' 段播完后 '+(w.offset_s??0)+' 秒':
      '剩余 '+w.tour_remaining_window_s?.join('–')+' 秒'
    b.textContent=time+' · '+(caseEventNames[e.kind]??e.kind)+(e.text?' '+e.text:'')
    if(w)b.disabled=true
    else b.onclick=()=>previewCase(e.t_s)
    return b
  }))
  previewCase(0)
}
async function selectCase(key,start,ticket,routeId,allow_live_inject=false,targetOverride=undefined,agentWsOverride=undefined){
  if(starting||live.locked||live.batchBusy&&!ticket)throw Error('当前已有任务')
  starting=true
  const token=++revision
  $('caseChoice').disabled=$('runCase').disabled=true
  try{
    const snapshot=await api('studio/cases/'+encodeURIComponent(key)+'?studio_boot_id='+encodeURIComponent(bootId),null,AbortSignal.timeout(15000))
    if(token!==revision)return
    if(snapshot.case_sha256!==key||snapshot.studio_boot_id!==bootId||routeId&&routeId!==snapshot.route.route_id)
      throw Error('案例输入已改变，请刷新重选')
    installCase(snapshot)
    if(start){
      $('setupDialog').close()
      const uiCustom=$('target').value==='custom_ws'&&$('agentWs')?.value?.trim()
      const effTarget=targetOverride||(uiCustom?'custom_ws':undefined)
      const effWs=agentWsOverride||(effTarget==='custom_ws'?$('agentWs')?.value?.trim()||undefined:undefined)
      return start({...snapshot.env,route:snapshot.route,allow_live_inject,targetOverride:effTarget,agentWsOverride:effWs},ticket)
    }
  }finally{
    starting=false
    $('caseChoice').disabled=!!frozen
    $('runCase').disabled=false
  }
}
function bindTimeline(){
  const jump=(t,detail,open=false)=>{
    play(false);seek(t)
    $('fault').textContent=detail
    $('fault').dataset.second=String(Math.min(Math.floor(time),run.manifest.route.duration_s-1))
    if(open){
      review($('diagnosisDialog'))
      $('proof').scrollTop=0
    }else report(detail)
  }
  const reviewPins=timeline(run,run.manifest.route,jump)
  auditPanel(run.summary?.ux_audit,(t,detail)=>jump(t,detail,true))
  return reviewPins
}
function chooseRoute(){
  if(edit.recording||edit.dirty&&!confirm('切换将替换未保存的草稿，确定继续？')){
    $('venue').value=venue.venue_id;$('route').value=route.route_id
    if(edit.recording)report('请先停止录制')
    return
  }
  const site=venues.find(v=>v.venue_id===$('venue').value)
  const list=routes.filter(r=>r.venue_id===site.venue_id)
  let spec=list.find(r=>r.route_id===$('route').value)||list[0]
  if(!spec){
    const [l,n,r,s]=site.walkable_corridors[0]
    const start={x_m:(l+r)/2,y_m:(n+s)/2,yaw_deg:0,pitch_deg:0,gait:'STOPPED',facing:'沿线',note:'',crowd_density:.2}
    spec={route_id:'preview',venue_id:site.venue_id,duration_s:1,waypoints:[{...start,t_s:0},{...start,t_s:1}],events:[],crowd_agents:[],title:'新场地 · 请先画路线'}
  }
  openRoute(site,spec)
}
let references=[]
async function listRuns(){
  const items=await api('runs')
  references=items.filter(m=>m.evidence==='real_agent'&&m.has_trace!==false).map(m=>({
    id:m.run_id,venue:venueId(m),route:m.source_route_id,sha:m.planned_route_sha256,
    title:m.route?.title,track:m.track,date:new Date(m.modified_at*1000).toLocaleString('zh-CN')
  }))
  const current=$('run').value
  options('run',items,r=>{
    const title=r.fixture?'演示样板':r.route?.title||r.run_id
    const date=new Date(r.modified_at*1000).toLocaleString('zh-CN')
    if(r.has_trace===false||!r.route)return title+' · 轨迹未就绪'
    return [title,clock(r.route?.duration_s??r.duration_s),profiles[r.condition?.device_profile]||'未知',date].join(' · ')
  },'run_id')
  items.forEach((item,i)=>$('run').options[i].disabled=item.has_trace===false)
  if(current)$('run').value=current
  // The API returns descending manifest modification times.
  return items.filter(r=>!r.fixture&&r.has_trace!==false).map(r=>r.run_id)
}
function reportTable(head,rows){
  const table=document.createElement('table')
  table.className='reportTable'
  const tr=table.createTHead().insertRow()
  for(const label of head){
    const th=document.createElement('th')
    th.textContent=label
    tr.append(th)
  }
  const body=table.createTBody()
  for(const columns of rows){
    const row=body.insertRow()
    for(const value of columns)row.insertCell().textContent=value
  }
  return table
}
function showDiff(reference,current){
  const {reasons,rows,changes}=compareRuns(reference,current),panel=$('runDiff')
  panel.replaceChildren()
  if(reasons.length){
    const warning=document.createElement('p')
    warning.className='mismatch'
    warning.textContent='仅供查阅，无法直接比较 · '+reasons.join('、')
    panel.append(warning)
  }
  const version=({manifest:m,run_id},label)=>[label,...(m.case_sha256?[m.case_sha256.slice(0,10),m.scene_version,m.lighting,m.gait_version]:[]),m.track,m.agent_head?.slice(0,8),m.method_version,
    references.find(r=>r.id===run_id)?.date].map(v=>v||'未知').join(' · ')
  const format=(v,unit)=>unit==='closing'&&v!=null?v:!Number.isFinite(v)?'未判定':unit==='rate'?(100*v).toFixed(1)+'%':
    unit==='seconds'?v.toFixed(2)+' 秒':String(v)
  const table=reportTable(['指标',version(reference,'对照'),version(current,'当前')],
    rows.map(r=>[r.label,format(r.baseline,r.unit),format(r.value,r.unit)]))
  rows.forEach(({trend},i)=>{
    const cell=table.tBodies[0].rows[i].cells[2]
    cell.className=trend
    if(trend!=='flat')cell.append(trend==='better'?' ↑':' ↓')
  })
  const hint=document.createElement('p')
  hint.textContent='单场对比受真实模型波动影响，建议同套餐多轮对照'
  if(changes.length)hint.textContent+=' · 运行版本差异 '+changes.join('、')
  panel.append(table,hint)
}
function bindComparison(current,applicable){
  const select=$('compareRun'),panel=$('runDiff'),m=current.manifest
  $('compareLabel').hidden=!applicable
  $('examinerBody').hidden=false
  panel.hidden=true
  panel.replaceChildren()
  if(!applicable)return
  const priority=r=>r.sha&&r.sha===m.planned_route_sha256?2:r.route&&r.route===m.source_route_id?1:0
  const choices=references.filter(r=>r.id!==current.run_id&&r.venue===venueId(m)).sort((a,b)=>priority(b)-priority(a))
  select.replaceChildren(new Option('不对比',''),...choices.map(r=>
    new Option([r.title||r.route,r.track,r.date].join(' · '),r.id)))
  let revision=0
  select.onchange=async()=>{
    const token=++revision,id=select.value
    $('examinerBody').hidden=!!id
    panel.hidden=!id
    if(!id)return
    panel.textContent='正在读取对照回放…'
    try{
      const other=await api('runs/'+encodeURIComponent(id))
      if(run===current&&token===revision)showDiff(other,current)
    }catch(error){
      if(run===current&&token===revision)panel.textContent='无法读取对照回放 · '+error.message
    }
  }
}
function examiner(run,{result,focus}){
  const missed=closingMissed(run)
  $('examinerTitle').textContent='考官一页纸体检表'+(missed?' · ⚠ 告别未完整确认':'')
  $('examinerTitle').style.color=missed?'var(--st-warn)':''
  bindComparison(run,result.applicable)
  $('examinerBody').replaceChildren(...buildExaminerSummary(run).map(([name,rows])=>{
    const group=document.createElement('section'),title=document.createElement('h3')
    title.textContent=name
    group.append(title)
    for(const [label,value] of rows){
      const row=document.createElement('div'),metric=document.createElement('strong')
      metric.textContent=value
      row.append(label,metric)
      group.append(row)
    }
    return group
  }))
  if(run.manifest.case_sha256||run.manifest.planned_route&&'route_started_at_s' in run.manifest){
    const section=document.createElement('section'),heading=document.createElement('h3')
    heading.textContent='计划 vs 实际事件对账'+(run.manifest.route_started_at_s==null?' · 无路线零点':'')
    section.id='caseLedger'
    section.append(heading,'执行表示动作回执，回答、复网与画面效果须查当秒证据。')
    for(const {at,label} of reconcile(run)){
      const button=document.createElement('button')
      button.textContent=label
      button.disabled=at==null
      button.onclick=()=>{$('examinerDialog').close();play(false);seek(at)}
      section.append(button)
    }
    $('examinerBody').prepend(section)
  }
  if(!result.applicable)return
  const group=document.createElement('section'),title=document.createElement('h3')
  group.id='redlines'
  const badge=status=>{
    const label=document.createElement('span')
    label.className=status
    label.textContent={na:'未判定',red:'红',amber:'黄',green:'绿',partial:'部分未判定'}[status]
    return label
  }
  title.append('体验红线',badge(result.verdict))
  group.append(title)
  for(const [key,r] of Object.entries(result.rules)){
    const pin=result.issues.find(issue=>issue.rule===key)
    const row=document.createElement(pin?'button':'div'),value=document.createElement('span')
    const worst=r.worst==null?'':key==='photo_dropped'?'丢图 '+(100*r.worst).toFixed(1)+'%':
      ({restart_after_interrupt:'被打断前已播 ',early_end:'提前 ',bookmark_misend:'暂离 '}[key]||'最长 ')+r.worst.toFixed(1)+' 秒'
    value.textContent=r.na_reason||r.reason||[r.count+'/'+r.samples,worst||pin?.detail].filter(Boolean).join(' · ')
    row.className='metric'
    row.append(badge(r.status),ruleNames[key],value)
    if(pin){
      row.title='定位首例 · '+pin.detail
      row.onclick=()=>{$('examinerDialog').close();focus(pin)}
    }
    group.append(row)
  }
  const {dead_air:air,photo_dropped:photos,qa_latency:qa}=result.rules
  const sources={render_3d:'纯 3D',local_photo:'本地实拍',real_photo:'实拍集',unknown:'来源未知'}
  const notes=[air.limited?'无法排除设计留白':air.longest_hold_s!=null?'最长设计留白 '+air.longest_hold_s.toFixed(1)+' 秒':'']
  const stops=result.rules.motion_stop_coexistence
  if(stops)notes.push('停稳发出 '+stops.sent+' 次 · 起播中 '+stops.starting+' · 在播 '+stops.playing+
    ' · 静默 '+stops.idle+'（确认送达 '+stops.idle_delivered+'，播报指令 '+stops.idle_responses+'，实际起播 '+stops.idle_played+'）')
  if(result.rules.early_end.floor_s!=null)notes.push('提前讲完按委托时长的 80% 计算，下沿 '+clock(result.rules.early_end.floor_s))
  if(result.bleed_count)notes.push('串音获答 '+result.bleed_answered+' 次')
  if(qa.offline)notes.push('断网、摘镜或后台不计 '+qa.offline)
  if(qa.superseded)notes.push('被取代 '+qa.superseded)
  if(qa.weak)notes.push('弱网档 '+qa.weak)
  if(photos.proxy)notes.push('图像按代理口径')
  if(photos.obstructed)notes.push('遮挡留白 '+photos.obstructed)
  for(const [source,b] of Object.entries(photos.by_source))notes.push(sources[source]+' 丢图 '+b.dropped+'/'+b.samples)
  const note=document.createElement('div')
  note.textContent=notes.filter(Boolean).join(' · ')
  group.append(note)
  $('examinerBody').prepend(group)
  if(result.asr_trials.length){
    const trials=document.createElement('section'),heading=document.createElement('h3')
    trials.id='asrTrials'
    heading.textContent='口语压测'
    trials.append(heading,reportTable(['原意','实发','回答文本'],result.asr_trials.map(t=>[
      clock(t.t_s)+' · '+(t.profile==='heavy'?'重度':'轻度')+' · '+t.intended,t.sent,t.answer||'无起播文本'
    ])))
    group.after(trials)
  }
}

let loadRevision=0
async function load(id,initial=false){
  if(frozen||starting)return report('请先退出冻结剧本')
  if(edit.recording)return report('请先停止录制')
  const revision=++loadRevision
  try{
    const bundle=await api('runs/'+encodeURIComponent(id))
    if(revision!==loadRevision)return
    if(edit.recording)return report('请先停止录制')
    if(!bundle.trace?.length)throw Error('行程缺少轨迹，尚未完成')
    const {venue:site,route:spec,condition}=bundle.manifest
    if(!site?.scene_3d||!spec?.waypoints?.length||!condition)throw Error('行程清单尚未完成')
    if(!Object.keys(bundle.manifest.beat_titles||{}).length&&
      bundle.decisions?.some(d=>d.reserved||d.suggested_beat)){
      try{bundle.manifest.beat_titles=await api('studio/beat-titles'+(['demo','custom_ws'].includes(bundle.manifest.track)?'?track='+bundle.manifest.track:''))}
      catch{report('无法读取段名，将按讲解次序显示')}
      if(revision!==loadRevision||edit.recording)return
    }
    if(!bundle.manifest.beacons?.length)
      bundle.manifest.beacons=siteBeacons(site)||[]
    run=bundle
    seek(0)
    const reviewPins=bindTimeline()
    const walkReplay=bundle.manifest.live_walk||spec.route_id.startsWith('live_')
    if(initial){
      const first=routes.find(r=>r.route_id==='pit1_crowd_40min')||routes.find(r=>r.route_id==='sample_pit1')
      openRoute(venues.find(v=>v.venue_id==='pit1'),first,false,'walk')
    }else if(walkReplay&&route){
      setMode('play')
    }else if(!edit.dirty){
      $('condition').value=condition.source_condition_id||condition.condition_id
      if(!$('condition').value)$('condition').selectedIndex=0
      preset(condition)
      const catalog=routes.filter(r=>r.venue_id===site.venue_id)
      const source=walkReplay?catalog.find(r=>r.route_id===(bundle.manifest.source_route_id||spec.route_id))||catalog[0]:spec
      openRoute(site,source||spec,false,'play')
    }else{
      setMode('play')
      report('已加载回放，未保存的草稿保留在「实走评估」')
    }
    examiner(bundle,reviewPins)
    if($('result').dataset.run===id)$('job').hidden=true
    return true
  }finally{
    if(revision===loadRevision&&run)$('run').value=run.run_id
  }
}
function preset(c){
  $('device').value=c.device_profile in profiles&&!c.device_profile.startsWith('glasses_')?c.device_profile:'v10_legacy'
}
function tick(now){
  try{drawFrame(now)}
  catch(error){
    console.error(error)
    report('当前帧绘制失败 · '+error.message)
    dirty=false
  }finally{requestAnimationFrame(tick)}
}
// A/B comparison without moving the observer or changing the replay clock.
const lighting=$('lighting')
let lookParams=new URLSearchParams(location.hash.slice(1))
function selectLighting(){
  const recorded=mode==='play'?run?.manifest.lighting:null
  const override=lookParams.get('light')
  const pinned=frozenEnv()?.lighting??(mode==='play'&&run.manifest.case_sha256?recorded:null)
  lighting.value=pinned??override??recorded??'normal'
  if(mode==='play'&&!pinned&&override&&override!==recorded)report('当前回放使用网址指定的光照，记录未变')
  if(!lighting.value)lighting.value='normal'
  lighting.disabled=!!pinned||visualProfile()!=='pit1_s25'
}
function refreshLighting(){
  dirty=true
  clearPack()
  if(!run||!engine||mode==='draw')return
  engine.setLook(visualProfile(),lighting.value)
  if(live.active&&!live.pilot?.active&&frame?.walk)live.transmitPose(liveFrame().p,true)
}
lighting.onchange=()=>{
  if(frozenEnv()||mode==='play'&&run.manifest.case_sha256)return selectLighting()
  lookParams.set('light',lighting.value)
  history.replaceState(history.state,'','#'+lookParams)
  lighting.blur()
  refreshLighting()
}
function visualProfile(){
  const site=activeSite()
  if(site.venue_id!=='pit1'||site.bounds_m.width!==261||site.bounds_m.depth!==72)return
  if(frozenEnv())return frozen.env.scene_version
  if(mode==='play'&&run.manifest.case_sha256)return replayScene(run.manifest,time)
  if(lookParams.get('look')==='legacy')return
  if(mode==='play')return replayScene(run.manifest,time)
  if(mode==='walk'&&!live.pilot?.active&&!edit.recording)return 'pit1_s25'
}
window.addEventListener('hashchange',()=>{
  lookParams=new URLSearchParams(location.hash.slice(1))
  if(!run)return
  selectLighting()
  refreshLighting()
})

function drawFrame(now){
  if(!run||mode==='draw'||!engine)return
  const walk=mode==='walk'
  const site=activeSite(),spec=walk?(live.pilot?.route??route):run.manifest.route
  const override=!walk&&sameRoute()?density():null
  const dt=Math.max(0,(now-previous)/1000)
  previous=now
  if(playing){
    time=Math.min(spec.duration_s,time+dt*Number($('rate').value))
    if(time===spec.duration_s)play(false)
    else soundTrack.sync(run,time,Number($('rate').value))
  }
  const enable=$('perspective').value==='arc'
  if(dirty||playing||walk||time===spec.duration_s&&lastHUD!==time){
    const pilot=walk&&live.pilot?.active?live.pilot:null
    const p=pilot?pilot.advance():walk&&frozen&&!live.locked?pose(route,caseTime):walk?edit.step(Math.min(.2,dt)):preview(time)
    if(walk&&!pilot&&!frozen&&density()!=null)p.crowd_density=density()
    if(override!=null)p.crowd_density=override
    const sensor=walk?null:run?.motion_telemetry?.[Math.floor(time)]?.sensor
    const t=walk?(frozen?(live.locked?(pilot?.time??routeClock(live.time,live.pilot?.routeStartedAt)):caseTime):
      pilot?.time??(live.active?live.time:now/1000)):run.manifest.case_sha256?routeClock(time,run.manifest.route_started_at_s):time
    const manual=walk&&!pilot&&site.venue_id==='pit1'&&!edit.recording
    const version=visualProfile()
    const seed=walk?frozen?.env.crowd_seed??4613:run.manifest.crowd_seed
    const crowdOpts=version==='pit1_s25'?{version,seed,origin:p,time:t}:undefined
    const near=walk||override!=null?null:traceAt(run?.trace,time)?.crowd_near
    const people=crowds(site,p,t,walk&&!live.active?[]:spec.crowd_agents,near,crowdOpts)
    const top=$('perspective').value==='top',fov=top?90:Number($('view').value)
    const rate=walk?1:Number($('rate').value)
    if(walk||playing)phase=advancePhase(phase,Math.min(.2,dt),p,sensor)
    const finder=$('finder')
    finder.hidden=top||$('perspective').value==='pure'
    $('cropHint').hidden=true
    if(!finder.hidden){
      const height=$('world').clientHeight*Math.tan(Math.PI/8)/Math.tan(fov*Math.PI/360)
      const square=$('perspective').value==='ar'&&$('photoSize').value==='720×720'
      $('cropHint').hidden=square||height*16/9<=$('world').clientWidth+1
      finder.style.height=height+'px'
      finder.style.width=(square?height:Math.min($('world').clientWidth,height*16/9))+'px'
    }
    const eye=top?{...p,overhead:true,z_m:42,pitch_deg:-90,yaw_deg:270}:cameraPose(p,phase,sensor,rate,$('bob').checked,manual?stride:null)
    if(top){
      // A wearer marker with a short nose pointing along the optical axis.
      const a=p.yaw_deg*Math.PI/180
      people.out.push(p.x_m,p.y_m,1.3,1.6,1.6,2.6,.18,1.1,.8,0,0,0,
        p.x_m+1.4*Math.cos(a),p.y_m+1.4*Math.sin(a),2.4,1.4,.45,.28,1,1.1,1,a,0,0)
    }
    engine.setLook(visualProfile(),lighting.value)
    engine.render(eye,people.out,fov)
    if(frozen&&live.active&&!sceneMatches())live.pilot?.degraded()
    if(mode==='play'&&(dirty||Math.floor(time)!==Math.floor(lastHUD)||Math.abs(time-lastHUD)>.09||time===spec.duration_s)){
      const canvas=$('world')
      const horizontal=360/Math.PI*Math.atan(Math.tan((top?45:fov)*Math.PI/360)*canvas.width/canvas.height)
      replay(time)
      showHUD(site,spec,run,p,time,people.dots,horizontal)
      lastHUD=time
    }
    if(walk&&!frame&&!edit.recording){
      $('autoTest').disabled=!!live.batchBusy
      $('liveStart').disabled=!!live.batchBusy||$('photoPack').disabled
    }
    frame={venue:site,route:spec,run:walk&&(live.active||!sameRoute())?null:run,p,t,walk,crowdOpts,trail:edit.trail}
    if(walk){
      if(live.active)live.transmitPose(liveFrame().p)
      const reading=(live.active||frozen&&live.locked)?live.reading():meter(p,now/1000)
      frame.eye=eye
      frame.stable=reading.sample?.sensor.capture_stable??false
      if(reading.refresh||dirty){
        if(!live.locked)live.autoStartAt(site,p)
        const speed=p.true_speed_mps
        $('speed').textContent=speed.toFixed(2)+' m/s'
        $('speed').title=p.running?'手动慢跑':({SLOW_WALK:'慢走',NORMAL_WALK:'常走',FAST_WALK:'快走'})[p.gait]||'静止'
        $('speed').classList.toggle('running',p.running)
        const reference=edit.recording||edit.empty?null:route.waypoints
        const beacons=siteBeacons(site)
        const fallback=site.venue_id===run.manifest.venue.venue_id&&site.bounds_m?.depth===run.manifest.venue.bounds_m?.depth?run.manifest.beacons:null
        const canvas=$('world')
        const horizontal=360/Math.PI*Math.atan(Math.tan(fov*Math.PI/360)*canvas.width/canvas.height)
        walkHUD(site,p,eye,t,people.dots,horizontal,edit.trail,reference,beacons?.length?beacons:fallback||[],reading,live)
      }
    }
    dirty=false
  }
  showArc(enable)
  if(enable&&frame){
    const demo=walk&&!live.locked&&$('demoCard').getAttribute('aria-pressed')==='true'
    const input=walk&&!$('ask').hidden&&document.activeElement===$('utterance')
    const device=walk?live.arcState():{sample:soundTrack.sample()}
    const state=arc.draw({...frame,now,dt,playing:playing||live.active,entryTime:time,demo,tick:live.last,
      device,draft:input?$('utterance').value:null,media:demo?$('world'):null})
    $('simulation').classList.toggle('preview',demo&&state.page==='LEFT')
    for(const b of document.querySelectorAll('[data-look]'))
      b.setAttribute('aria-pressed',String(b.dataset.look===state.page))
  }
}
function cameraChanged(){
  const perspective=$('perspective').value
  $('view').disabled=$('bob').disabled=perspective==='top'
  if(perspective!=='arc'){
    if(prevPerspective)$('notice').hidden=true
    prevPerspective=null
    $('demoCard').setAttribute('aria-pressed','false')
  }
  arc.reset()
  dirty=true
}
function showArc(on){
  if($('spatial').hidden===on){
    $('spatial').hidden=$('directions').hidden=$('simulation').hidden=!on
  }
}
let previous=performance.now()
function shoot(t,size,along=false,stableStop=false){
  const {venue,route}=run.manifest
  const at=along?time=>pose(route,time):preview
  const i=Math.floor(t),p=at(t),sensor=along?null:run?.motion_telemetry?.[i]?.sensor
  const stable=stableStop||(sensor?.capture_stable??stableAt(at,t,route.duration_s))
  if(sameRoute()&&density()!=null)p.crowd_density=density()
  const near=!along&&(!sameRoute()||density()==null)?traceAt(run?.trace,t)?.crowd_near:null
  const eye=cameraPose(p,along?0:phase,sensor,along?1:Number($('rate').value),$('bob').checked)
  const version=replayScene(run.manifest,t)
  return capture(engine,venue,route,eye,t,stable,near,size,version==='pit1_s25'?{version,seed:run.manifest.crowd_seed,origin:p,time:run.manifest.case_sha256?routeClock(t,run.manifest.route_started_at_s):t}:undefined)
}
const shots=[]
let selectedShot
function showWalkShot(jpeg,info){
  const strip=$('shotStrip'),button=$('viewShot'),img=$('walkShot'),caption=button.querySelector('span')
  if(!info){
    shots.length=0;selectedShot=null
    strip.replaceChildren()
    button.disabled=img.hidden=!jpeg
    button.dataset.error='false'
    if(jpeg)img.src=jpeg
    else img.removeAttribute('src')
    const en=typeof window!=='undefined'&&window.EVOREALM_LANG==='en'
    caption.textContent=jpeg?(en?'Manual preview':'手动预览'):(en?'No frame captured yet':'暂无拍摄图')
    return
  }
  if(!info.capture_id)return
  if(jpeg){
    const item=document.createElement('button'),thumb=document.createElement('img')
    item.append(thumb,document.createElement('span'))
    thumb.src=jpeg;thumb.alt=''
    strip.prepend(item)
    if(shots.length===6)shots.pop().item.remove()
    selectedShot={item,jpeg,...info}
    shots.unshift(selectedShot)
    item.onclick=()=>{selectedShot=shots.find(s=>s.item===item);draw()}
  }
  const shot=shots.find(s=>s.capture_id===info.capture_id)
  if(!shot)return
  Object.assign(shot,info)
  shot.item.querySelector('span').textContent=shot.short
  shot.item.title=shot.label
  shot.item.setAttribute('aria-label',shot.label)
  shot.item.dataset.error=!!shot.failed
  draw()
  function draw(){
    for(const s of shots)s.item.setAttribute('aria-pressed',String(s===selectedShot))
    button.disabled=img.hidden=false
    if(img.getAttribute('src')!==selectedShot.jpeg)img.src=selectedShot.jpeg
    caption.textContent=button.title=selectedShot.label
    button.dataset.error=!!selectedShot.failed
  }
}
function displayFrame(){
  const frame=frames[$('sample').selectedIndex]
  $('jpeg').download='tour-'+frame.t_s+'.jpg'
  $('snapshot').onload=()=>{
    const {naturalWidth,naturalHeight}=$('snapshot')
    $('attributes').textContent=naturalWidth+' × '+naturalHeight+'　遮挡 '+Math.round(frame.occlusion*100)+'%　'+(frame.blur?'运动模糊':'稳定')+'　'+[...new Set(frame.anchors)].join(' / ')
  }
  $('jpeg').href=$('snapshot').src=frame.jpeg_base64
}
async function sample(all){
  const walk=mode==='walk'
  if($('pack').open||(walk&&live.locked))return
  if($('setupDialog').open)$('setupDialog').close()
  play(false)
  if(!engine)return report('等待图形上下文恢复')
  if(walk&&!frame?.walk)return report('等待实走画面就绪')
  const {route}=run.manifest
  const revision=packRevision,size=$('photoSize').value
  const current=engine,initialMode=mode
  current.setLook(visualProfile(),lighting.value)
  await current.whenReady()
  if(current!==engine||mode!==initialMode||revision!==packRevision||route!==run?.manifest.route||
    $('pack').open||(walk&&live.locked))return
  const auto=conditions.find(c=>c.condition_id===$('condition').value)?.auto_stop_recognition
  let stops=[],verified=$('device').value==='full_motion_ble'&&!auto
  if(all&&sameRoute()&&!verified&&route.route_id!=='preview'){
    const query=new URLSearchParams({stop_candidates:$('condition').value,device_profile:$('device').value})
    if(density()!=null)query.set('crowd_density',density())
    $('batch').disabled=true
    try{
      const spec=await api('routes/'+encodeURIComponent(route.route_id)+'?'+query)
      verified=Array.isArray(spec.stop_candidates)
      stops=spec.stop_candidates||[]
    }catch(error){
      if(error.status!==404)throw error
      report('草稿尚未保存，仅采样路线指定的拍照时刻')
    }finally{$('batch').disabled=false}
    if(!engine||revision!==packRevision||mode!=='play'||!sameRoute()||$('pack').open)return
  }
  if(!walk&&all&&auto){
    // A long stop can require hundreds of candidate frames. Keep controls responsive.
    const times=sampleRoute(route,t=>t,stops),pack=[]
    $('batch').disabled=true
    try{
      for(const t of times){
        if(pack.length&&pack.length%8===0){
          await new Promise(requestAnimationFrame)
          if(!engine||revision!==packRevision||mode!=='play'||route!==run.manifest.route||$('pack').open)return
        }
        pack.push(shoot(t,size,true))
      }
    }finally{$('batch').disabled=false}
    frames=pack
  }else frames=walk?[capture(engine,venue,{crowd_agents:[]},frame.eye,frame.t,frame.stable,null,size,frame.crowdOpts)]:
    all?sampleRoute(route,t=>shoot(t,size,true,stops.includes(t)),stops):[shoot(time,size)]
  if(!frames.length)return report('路线尚无拍照或带图提问事件')
  // Bind upload eligibility to what was captured, even across a late response.
  const cross=!sameRoute()
  selection={revision,all,verified,cross,route,frames}
  $('sampleSource').textContent=walk?'实走抓拍 · 仅预览和下载':
    '当前回放 · '+route.title+(cross?' · 与创作区路线不同，上传不会绑定到草稿':
      !all?' · 单帧不绑定仿真':!verified?' · 未取得停步时刻，帧包不可用于仿真':' · 沿线采样')
  if(walk)showWalkShot(frames[0].jpeg_base64)
  $('upload').hidden=walk
  options('sample',frames,f=>clock(f.t_s),'t_s')
  displayFrame()
  $('pack').showModal()
}
async function save(){
  const draft=edit.draft(),site=venue
  const spec=await api('routes',draft)
  routes=routes.filter(r=>r.route_id!==spec.route_id)
  routes.push(spec)
  // Do not replace edits made while the save request was in flight.
  if(!edit.recording&&site===venue&&edit.dirty&&!$('save').disabled&&JSON.stringify(edit.draft())===JSON.stringify(draft)){
    route=spec
    edit.load(site,spec)
    routeOptions()
    profile()
  }
  report('路线已保存 · '+spec.title)
  return spec
}
async function execute(saveFirst=false){
  if(edit.recording||document.body.hasAttribute('data-running'))return
  if(saveFirst)await save()
  if($('setupDialog').open)$('setupDialog').close()
  setMode('walk')
}

action(async()=>{
  document.body.inert=true
  engine=renderer($('world'),()=>{dirty=true})
  $('world').addEventListener('webglcontextlost',event=>{
    event.preventDefault()
    live.pilot?.context(true)
    engine?.dispose()
    engine=null;built=null
    play(false)
    report('图形上下文中断，等待浏览器恢复')
  })
  $('world').addEventListener('webglcontextrestored',()=>{
    try{
      engine=renderer($('world'),()=>{dirty=true})
      if(run){
        const site=activeSite()
        engine.build(scene(site))
        built=site.scene_3d
      }
      dirty=true
      live.pilot?.context(false)
      report('图形上下文已恢复')
    }catch(error){
      engine=null;built=null
      report('图形上下文恢复失败，请重新加载 · '+error.message)
    }
  })
  ;[venues,routes,conditions]=await Promise.all(['venues?with_beacons=true','routes','conditions'].map(path=>api(path)))
  options('venue',venues,v=>v.name,'venue_id')
  options('condition',conditions,c=>c.name,'condition_id')
  for(const b of document.querySelectorAll('[data-tab],[data-editor]'))b.onclick=()=>{
    if(frozen||starting)return
    const next=b.dataset.tab||b.dataset.editor
    if(!run||next===mode||next==='author'&&['walk','draw'].includes(mode))return
    loadRevision++
    $('run').value=run.run_id
    $('setupDialog').close()
    setMode(next)
  }
  $('sceneName').onclick=()=>$('openSetup').click()
  window.addEventListener('evorealm:lang',()=>{if(venue&&route)profile()})
  $('whyRun').onclick=()=>$('runHelp').textContent=$('source').textContent+' · '+$('profile').textContent
  $('mapPanel').querySelector('summary').onclick=e=>e.preventDefault()
  $('world').addEventListener('pointerdown',()=>$('utterance').blur())
  $('openSetup').onclick=action(()=>{
    play(false)
    if(document.pointerLockElement)document.exitPointerLock()
    const invalid=$('save').disabled
    if(!invalid&&!live.locked)syncDraft()
    if(!live.locked)profile()
    if(invalid&&!edit.empty)$('routeInfo').textContent=$('validation').textContent
    $('modify').disabled=live.locked||edit.recording
    $('execute').disabled=live.locked||invalid||edit.recording||document.body.hasAttribute('data-running')
    $('photoPack').disabled=live.locked
    if(!live.locked&&!frozen)refreshPhotoPacks(venue.venue_id)
    selectLighting()
    $('caseTools').hidden=!bootId||mode!=='walk'||(live.locked&&!frozen)
    $('setupDialog').showModal()
    $('setupDialog').scrollTop=0
  })
  for(const id of ['record','direct','demoCard','lock','discard','random']){
    $(id).addEventListener('click',()=>$('setupDialog').close(),true)
  }
  $('startTour').addEventListener('click',e=>{if(e.isTrusted)$('setupDialog').close()})
  $('setupDialog').addEventListener('close',()=>{if(starting&&!frozen)++revision})
  $('closeSetup').onclick=()=>$('setupDialog').close()
  $('modify').onclick=()=>{
    $('setupDialog').close()
    setMode('draw')
  }
  $('dismissJob').onclick=()=>$('job').hidden=true
  $('result').onclick=action(()=>load($('result').dataset.run))
  $('venue').onchange=$('route').onchange=chooseRoute
  $('condition').onchange=()=>{
    clearPack()
    preset(conditions.find(c=>c.condition_id===$('condition').value))
    profile()
  }
  $('run').onchange=action(()=>load($('run').value))
  $('density').oninput=()=>{dirty=true;clearPack()}
  $('realProfile').onchange=profile
  $('target').onchange=()=>{if(mode==='walk'&&!live.locked){profile();live.preview()}}
  $('device').onchange=()=>{clearPack();profile()}
  for(const control of document.querySelectorAll('#perspective,#configReal select,#walk select')){
    control.addEventListener('change',()=>{if(mode==='walk')control.blur()})
  }
  $('bob').onchange=$('view').onchange=$('photoSize').onchange=()=>dirty=true
  $('perspective').onchange=cameraChanged
  for(const b of document.querySelectorAll('[data-look]'))b.onclick=()=>arc.look(b.dataset.look,report)
  $('demoCard').onclick=()=>{
    $('demoCard').blur()
    const on=$('demoCard').getAttribute('aria-pressed')!=='true'
    if(on)prevPerspective=$('perspective').value
    $('perspective').value=on?'arc':prevPerspective
    if(!on)prevPerspective=null
    cameraChanged()
    $('demoCard').setAttribute('aria-pressed',String(on))
    if(!on)$('notice').hidden=true
    if(on)report('试演中 · 停稳后按 R 右看，左看预览当前 3D 画面')
  }
  for(const [key,label] of Object.entries(styles))$('strategy').add(new Option(label,key))
  $('random').onclick=()=>{
    if(edit.recording)return
    $('randomHint').textContent=venue.name+' · 同种子可复现'+(venue.scene_3d.pit_rect?'':' · 本馆无场外区域，跳过出坑')
    $('generator').showModal()
  }
  $('cancelRandom').onclick=()=>$('generator').close()
  $('reroll').onclick=()=>$('seed').value=crypto.getRandomValues(new Uint32Array(1))[0]
  $('generate').onsubmit=action(e=>{
    e.preventDefault()
    if(edit.recording||edit.dirty&&!confirm('生成将替换未保存的草稿，确定继续？'))return
    const draft=generateRoute(venue,$('strategy').value,$('seed').valueAsNumber)
    const saved=routes.find(r=>r.route_id===draft.route_id)
    if(saved&&canonical(saved)!==canonical(draft)&&
       !confirm('该种子的已存路线经过编辑。再次保存将覆盖原路线，继续？'))return
    $('generator').close()
    openRoute(venue,draft,true)
    report('已生成随机路线 · '+summary(draft)+' · 可直接 3D 试走、切 2D 微调或实走设置')
  })
  $('play').onclick=()=>play(!playing)
  $('rate').onchange=()=>{soundTrack.stop();dirty=true}
  $('prev').onclick=()=>{play(false);$('seek').onchange?.();seek(Math.ceil(time)-1)}
  $('next').onclick=()=>{play(false);$('seek').onchange?.();seek(Math.floor(time)+1)}
  $('seek').oninput=()=>seek(Number($('seek').value))
  // The button and a ticketed browser runner use this same path. No startup from URLs.
  $('caseTools').hidden=!bootId
  const reloadCases=()=>refreshCases().catch(e=>$('caseHint').textContent=e.message)
  if(bootId)reloadCases()
  $('refreshCases').onclick=reloadCases
  $('caseChoice').onchange=async()=>{
    const key=$('caseChoice').value.slice(5)
    if(!key)return
    try{await selectCase(key,false)}catch(e){$('caseChoice').value='';$('caseHint').textContent=e.message}
  }
  $('caseSeek').oninput=()=>previewCase($('caseSeek').valueAsNumber)
  $('caseView').onclick=()=>$('setupDialog').close()
  $('leaveCase').onclick=leaveCase
  $('runCase').onclick=action(()=>window.__toursimStartAutopilot({case_sha256:frozen.case_sha256}))
  window.__toursimStartAutopilot=(input={},ticket)=>{
    if(input.case_sha256)return selectCase(input.case_sha256,startPilot,ticket,input.route_id,input.allow_live_inject,input.target,input.agent_ws)
    if(frozen||starting)throw Error('请先退出冻结剧本')
    return startPilot(input,ticket)
  }
  function startPilot(input,ticket){
    if(!engine||!run||live.locked||edit.recording||mode!=='walk')throw Error('请先进入空闲的实走评估')
    const renderer=hardwareRenderer($('world').getContext('webgl2'),input.allow_software===true)
    let spec=input.route||(!input.route_id||input.route_id===route.route_id?route:
      routes.find(r=>r.route_id===input.route_id))
    const site=venues.find(v=>v.venue_id===spec?.venue_id)
    if(!site||!spec?.waypoints?.length||spec.route_id==='preview')throw Error('请先选择有效路线')
    if(edit.dirty&&spec!==route)throw Error('请先保存当前路线草稿')
    const baseRoute=spec,target=input.target??$('target').value,twin=['demo','custom_ws'].includes(target)
    const entry=input.entry_mode??(input.approach_from_east===false?'mid_visit_wear':'east_arrival')
    if(twin&&!frozen&&entry==='mid_visit_wear'){
      if(edit.dirty)throw Error('请先保存当前路线草稿')
      spec=midVisit(site,spec)
    }
    const approach=site.venue_id==='pit1'&&(twin?entry==='east_arrival':input.approach_from_east!==false)
    const path=pathFor(site,spec,approach)
    const settings=twin&&!frozen?live.twinConfig():{}
    const config=frozen?{...frozen.env,background:!!ticket}:{background:!!ticket,approach_from_east:path.inbound.length>1,
      ...(twin?{...Object.fromEntries(Object.keys(settings).map(k=>[k,input[k]??settings[k]])),target,entry_mode:entry}:
        {commandless_start:input.commandless_start===true}),
      natural_head:input.natural_head!==false,head_seed:input.head_seed??spec.task_profile?.head_seed??input.seed,
      photo_pack:input.photo_pack||null,photo_size:input.photo_size??$('photoSize').value,density:input.density??density(),
      signal:{ble:'standard',wifi:'full',...input.signal},allow_software:input.allow_software===true}
    if(!frozen)for(const [id,value] of Object.entries({target:input.target,realProfile:input.profile,voice:input.voice,
      noise:input.noise,photoSize:config.photo_size,density:config.density??''})){
      if(value==null||String(value)===$(id).value)continue
      if(![...$(id).options].some(o=>o.value===String(value)))throw Error('测试设置无效 · '+id)
      $(id).value=String(value)
      $(id).dispatchEvent(new Event('change'))
    }
    if(twin&&!frozen){
      live.showTwinSettings(config)
      if(input.auto_capture!=null)$('autoCapture').checked=input.auto_capture
    }
    if(input.order!=null)$('order').value=input.order
    if(baseRoute!==route){
      openRoute(site,baseRoute,false,'walk')
      $('density').value=config.density??''
    }
    const first=path.inbound[0]
    const player=edit.walk(true,{...first,crowd_density:config.density??first.crowd_density})
    meter=walkMeter()
    dirty=true
    drawFrame(performance.now())
    const result=live.start({config,ticket,renderer,player,path,step:edit.step,frozen,route:spec,
      allow_live_inject:input.allow_live_inject,targetOverride:input.targetOverride,agentWsOverride:input.agentWsOverride})
    if(!result)throw Error($('notice').textContent||'自动测试启动失败')
    return result
  }
  let choices
  function pilotPreview(){
    const spec=choices[$('pilotRoute').selectedIndex]
    const pit=spec.venue_id==='pit1'
    const twin=pit&&['demo','custom_ws'].includes($('target').value)
    $('pilotEntryRow').hidden=$('pilotDenseRow').hidden=!twin
    $('pilotApproach').parentElement.hidden=twin
    if(twin)$('pilotApproach').checked=$('pilotEntry').value==='east_arrival'
    $('pilotApproach').disabled=!pit
    if(!pit)$('pilotApproach').checked=false
    const count=spec.events.filter(e=>unsupported.has(e.kind)).length
    $('pilotWarning').hidden=!count
    $('pilotWarning').textContent=count+' 条底层离线故障注入不支持实走，将逐条记录为不支持。'
    let duration=spec.duration_s
    if(twin&&!$('pilotApproach').checked){
      try{duration=midVisit(venue,spec).duration_s}catch(e){$('pilotEstimate').textContent=e.message;return}
    }
    $('pilotEstimate').textContent='路线 '+clock(duration)+
      ($('pilotApproach').checked?' · 步行入场约 22 秒':'')+' · 收尾最多等 2 分钟'
    $('pilotSummary').textContent=['target','realProfile','voice'].map(id=>$(id).selectedOptions[0].textContent).join(' · ')+
      (!twin?'':$('pilotDense').checked?' · 未来密集信标（未标定压力场景）':
        ' · 现网出入口 580 / 585'+($('pilotApproach').checked?'':'，中途戴镜可能没有蓝牙到位证据'))
  }
  $('autoTest').onclick=action(()=>{
    if(live.locked||edit.recording)return
    const list=routes.filter(r=>r.venue_id===venue.venue_id&&r.route_id!==route.route_id)
    const seed=crypto.getRandomValues(new Uint32Array(1))[0]
    choices=[route,...list,generateRoute(venue,'mix',seed)]
    $('pilotRoute').replaceChildren(...choices.map(s=>new Option(routeLabel(s),s.route_id)))
    $('pilotApproach').checked=venue.venue_id==='pit1'
    $('pilotDense').checked=$('dense_beacons').checked
    $('pilotCommandless').checked=['demo','custom_ws'].includes($('target').value)&&$('commandless_start').checked
    pilotPreview()
    refreshPhotoPacks(venue.venue_id)
    $('autopilotDialog').showModal()
  })
  $('pilotRoute').onchange=$('pilotDense').onchange=$('pilotEntry').onchange=$('pilotApproach').onchange=pilotPreview
  $('pilotCancel').onclick=()=>$('autopilotDialog').close()
  $('pilotForm').onsubmit=action(e=>{
    e.preventDefault()
    if($('pilotStart').disabled)return
    $('autopilotDialog').close()
    return window.__toursimStartAutopilot({route:choices[$('pilotRoute').selectedIndex],
      photo_pack:$('pilotPhotoPack').value||null,
      ...(['demo','custom_ws'].includes($('target').value)?{v1_faults:{...live.twinConfig().v1_faults,dense_beacons:$('pilotDense').checked}}:{}),
      approach_from_east:$('pilotApproach').checked,commandless_start:$('pilotCommandless').checked})
  })
  $('openExaminer').onclick=()=>review($('examinerDialog'))
  $('openDiagnosis').onclick=()=>review($('diagnosisDialog'))
  function testEntrance(east){
    if(mode!=='walk'||edit.recording||live.locked&&!live.active)return
    const player=east?edit.walk(true,eastPlaza,'入口'):edit.walk(true,{x_m:11.5,y_m:36,yaw_deg:180,pitch_deg:-2})
    if(!live.active)meter(player,performance.now()/1000,true)
    if(frame)frame.p=player
    live.reposition(venue,player)
    dirty=true
    report(east?'已到东门外广场（馆外无信号）· 按 W 走进大门测真实入馆':
      '已到西出口前（馆内）· 按 W 穿闸机走出西门外广场测真实出坑')
  }
  $('eastPlaza').onclick=()=>testEntrance(true)
  $('westExit').onclick=()=>testEntrance(false)
  $('chariot').onclick=()=>{
    if(live.locked||edit.recording)return
    if($('perspective').value==='arc'){
      $('perspective').value='ar'
      cameraChanged()
      report('已切换到 AR 框，方便俯看战车')
    }
    const [,north,edge,south]=venue.scene_3d.pit_rect
    const player=edit.walk(true,{...frame?.p,x_m:edge+.45,y_m:(north+south)/2,yaw_deg:180,pitch_deg:-45})
    meter(player,performance.now()/1000,true)
    dirty=true
  }
  $('noiseToggle').onclick=()=>{
    const drawer=$('noiseDetails'),open=drawer.hidden
    drawer.hidden=!open
    $('noiseToggle').setAttribute('aria-expanded',String(open))
    if(open)drawer.scrollIntoView({block:'nearest'})
  }
  const judge=$('visionJudge'),quote=$('visionQuote')
  // Measure the unabridged text, including when a new decision arrives during a seek.
  const fitQuote=()=>{
    if(judge.getAttribute('aria-expanded')==='true')return
    judge.disabled=quote.offsetHeight<=quote.parentElement.clientHeight+1
    judge.title=judge.disabled?'':'点击展开或收起完整判断'
  }
  const quoteSize=new ResizeObserver(fitQuote)
  quoteSize.observe(quote)
  quoteSize.observe(quote.parentElement)
  judge.onclick=()=>{
    judge.setAttribute('aria-expanded',String(judge.getAttribute('aria-expanded')!=='true'))
    fitQuote()
  }
  $('viewShot').onclick=()=>{
    const dialog=$('shotPreview')
    dialog.querySelector('img').src=$('walkShot').src
    $('shotCaption').textContent=$('viewShot').querySelector('span').textContent
    dialog.showModal()
  }
  $('shootWalk').onclick=()=>live.active?live.enqueue({kind:'photo_capture'}):$('shoot').click()
  $('shoot').onclick=action(()=>sample(false))
  $('batch').onclick=action(()=>sample(true))
  $('sample').onchange=displayFrame
  $('close').onclick=()=>$('pack').close()
  $('upload').onclick=action(async()=>{
    $('pack').close()
    const shot=selection
    const data=await api('virtual-camera/upload',{frames:shot.frames})
    const available=new Map()
    for(const {t_s} of data.frames)available.set(t_s,(available.get(t_s)||0)+1)
    const complete=shot.frames.every(({t_s})=>{
      const count=available.get(t_s)||0
      available.set(t_s,count-1)
      return count>0
    })
    const saved='已保存 '+data.frames.length+' 帧 · '+data.pack_id
    if(shot.cross||!sameRoute()||shot.route!==route)
      return report(saved+' · 采样来自回放「'+shot.route.title+'」，未绑定创作区草稿')
    if(!shot.all||!shot.verified||!complete||shot.revision!==packRevision||shot!==selection)
      return report(saved+' · 未绑定，请按当前条件完整沿线采样')
    pack=data.frame_pack_dir
    report(saved+' · 帧包已存档，仅供检查')
  })
  $('save').onclick=action(save)
  $('download').onclick=action(()=>{
    const a=document.createElement('a'),spec=edit.draft()
    a.download=spec.route_id+'.json'
    a.href=URL.createObjectURL(new Blob([JSON.stringify(spec,null,2)],{type:'application/json'}))
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  })
  $('runDraft').onclick=$('execute').onclick=action(()=>execute(edit.dirty||route.route_id==='preview'))
  for(const panel of document.querySelectorAll('details'))panel.ontoggle=()=>dirty=true
  window.addEventListener('evorealm:lang',()=>{if(venue&&route)profile();dirty=true;edit.draw()})
  new ResizeObserver(()=>{dirty=true;edit.draw()}).observe($('stage'))
  requestAnimationFrame(tick)
  const ids=await listRuns()
  for(const id of [...ids,'sample_pit1_bundle']){
    try{
      await load(id,true)
      break
    }catch(error){
      if(id==='sample_pit1_bundle')throw error
      console.warn('跳过尚不可用的回放',id,error.message)
    }
  }
  if(supportsBatch&&!window.__toursimReportProgress)batchPanel({api,action,listRuns,load,live,refreshPhotoPacks,
    listCases,current:()=>({routes,venue,frame,recording:edit.recording})})
})().finally(()=>document.body.inert=false)
