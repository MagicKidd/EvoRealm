import {clock} from './fpv_player.js'
import {unsupported} from './autopilot.js'

const $=id=>document.getElementById(id)
const statuses={running:'运行中',queued:'排队中',paused:'已暂停',stopping:'正在停止',completed:'已完成',
  incomplete:'未完残场',failed:'失败',interrupted:'已中断',cancelled:'已取消'}
const phases={PAGE:'加载页面',CONNECT:'连接中',APPROACH:'入馆中',READY:'等候定位',START:'等待开场',
  ROUTE:'自动行走',CLOSING:'收尾中',SAVE:'保存中'}
const reasons={hardware_renderer_required:'需要浏览器硬件加速',pose_timeout:'位姿上报超时',
  closing_missed:'走完全程，但告别未完整确认',
  observation_complete:'定长观察收口（非全程完播）',
  watchdog_timeout:'运行阶段超时',closing_timeout:'等待导览收尾超时',start_failed:'导览开场失败',
  auto_start_missed:'未观测到自动开团',ready_timeout:'定位未能及时稳定',path_blocked:'路线受阻',webgl_lost:'图形渲染中断',
  renderer_unavailable:'图形上下文或贴图未就绪',no_run:'未生成回放',ws_disconnect:'浏览器连接中断',session_terminated:'导览会话终止',
  runner_exit:'后台浏览器提前退出',runner_error:'后台浏览器运行异常',fatal:'导览运行异常',
  pageerror:'页面运行异常',console_error:'浏览器报告错误'}

export function batchReason({end_reason,error}){
  if(error&&(!end_reason||['runner_exit','runner_error','fatal'].includes(end_reason)))return reasons[error]||error
  return reasons[end_reason]||reasons[error]||error||end_reason||'未收到运行结果'
}

// Each venue has one selection shared by all three entry points.
export function photoPackChoices(api,busy,locked=()=>false,frozen=()=>false){
  const ids=['photoPack','pilotPhotoPack','batchPhotoPack']
  let venue,revision=0
  const selections=new Map()
  for(const id of ids)$(id).onchange=()=>{
    const value=$(id).value
    selections.set(venue,value)
    for(const other of ids)$(other).value=value
  }
  return async site=>{
    const token=++revision
    for(const id of ids){
      if(site!==venue)$(id).replaceChildren(new Option('纯 3D（默认）',''))
      $(id).disabled=true
      $(id+'Hint').textContent='正在检查本地照片集…'
    }
    venue=site
    busy(true)
    try{
      const {packs,invalid}=await api('studio/photo-packs?venue_id='+encodeURIComponent(site),null,AbortSignal.timeout(15000))
      if(token!==revision||frozen())return
      const previous=selections.get(site)
      const value=packs.some(p=>p.pack_id===previous)?previous:''
      selections.set(site,value)
      const guide=packs.length?'匹配同区照片后上传，未匹配时使用 3D 画面。':
        '把 480×270 或 720×720（含人照将人脸简单打码）JPEG 与 pack.json 放入 logs/evorealm-studio/photo_packs/<名称>/ 后刷新'
      const hint=[previous&&!value?'原照片集已不可用，已切回纯 3D。':'',guide,
        ...invalid.map(p=>p.pack_id+' · '+p.reason)].filter(Boolean).join(' ')
      for(const id of ids){
        $(id).replaceChildren(new Option('纯 3D（默认）',''),...packs.map(p=>
          new Option(p.pack_id+' · '+p.count+' 张 · '+(p.consent==='no_people'?'无人':'人脸已打码'),p.pack_id)))
        $(id).value=value
        $(id+'Hint').textContent=hint
      }
    }catch{
      if(token===revision&&!frozen()){
        selections.set(site,'')
        for(const id of ids){
          $(id).replaceChildren(new Option('纯 3D（默认）',''))
          $(id).value=''
          $(id+'Hint').textContent='暂时无法读取照片集，仍可使用纯 3D。'
        }
      }
    }finally{
      if(token===revision){
        for(const id of ids)$(id).disabled=id==='photoPack'&&locked()
        busy(false)
      }
    }
  }
}

export function batchPanel({api,action,listRuns,load,live,current,refreshPhotoPacks,listCases}){
  let state={status:'idle',items:[]},choices=[],seen='',timer,revision=0,pending=false
  const dialog=$('batchDialog')
  const selected=()=>choices.filter(c=>c.box.checked).map(c=>c.route)
  function estimate(){
    const routes=selected(),n=routes.length
    const frozen=!!routes[0]?.case_sha256
    for(const {box,route} of choices)box.disabled=!!n&&frozen!==!!route.case_sha256||n>=3&&!box.checked
    for(const id of ['batchTarget','batchProfile','batchVoice','batchApproach','batchDense','batchAutoCapture','batchCommandless','batchOrder','batchPhotoPack'])
      $(id).inert=frozen
    $('batchCount').textContent='已选 '+n+' / 3 条'
    const total=routes.reduce((sum,r)=>sum+r.duration_s+($('batchApproach').checked?22:0),0)
    $('batchEstimate').textContent='共 '+n+' 条路线 · 预计真实总时长约 '+Math.ceil(total/60)+' 分钟 · 串行连接真导览并静音运行'
    $('batchStart').disabled=pending||!n||n>3||live.locked||!frozen&&$('batchPhotoPack').disabled
    $('batchOrderRow').hidden=true
    $('batchOrder').required=false
  }
  $('batchTarget').onchange=()=>{
    const twin=['demo','custom_ws'].includes($('batchTarget').value),profile=$('batchProfile')
    $('batchCommandless').checked=twin
    $('batchMid').hidden=$('batchDenseRow').hidden=!twin
    $('batchAutoCapture').parentElement.hidden=!twin
    for(const o of profile.options)o.disabled=(o.value==='glasses_v1_digital_twin')!==twin
    if(profile.selectedOptions[0]?.disabled)profile.value=twin?'glasses_v1_digital_twin':'glasses_stage2_full'
    profile.disabled=twin
  }
  function setup(){
    const {venue,routes}=current(),pit=venue.venue_id==='pit1'
    for(const [to,from] of [['batchTarget','target'],['batchProfile','realProfile'],['batchVoice','voice']]){
      $(to).replaceChildren(...[...$(from).options].map(o=>new Option(o.textContent,o.value)))
      $(to).value=$(from).value
    }
    if(!pit){
      for(const o of $('batchTarget').options)o.disabled=false
    }
    $('batchOrder').value=$('order').value
    refreshPhotoPacks(venue.venue_id).then(estimate)
    $('batchApproach').checked=pit
    $('batchApproach').disabled=!pit
    $('batchDense').checked=$('dense_beacons').checked
    $('batchAutoCapture').checked=false
    $('batchTarget').onchange()
    choices=routes.filter(r=>r.venue_id===venue.venue_id).map(route=>{
      const label=document.createElement('label'),box=document.createElement('input')
      box.type='checkbox';box.value=route.route_id
      const count=route.events.filter(e=>unsupported.has(e.kind)).length
      const prefix=route.route_id.startsWith('custom_')?'[自定义] ':''
      label.append(box,prefix+clock(route.duration_s)+' · '+route.title+(count?'（含 '+count+' 项离线专有故障将记为不支持）':''))
      return {box,route,label}
    })
    const currentChoices=choices
    if(pit&&listCases)listCases().then(items=>{
      if(currentChoices!==choices)return
      const ready=items.filter(c=>c.ready).map(route=>{
        const label=document.createElement('label'),box=document.createElement('input')
        box.type='checkbox';box.value='case:'+route.case_sha256
        label.append(box,'冻结 · '+route.short_code+' · '+clock(route.duration_s)+' · '+route.title)
        return {box,route,label}
      })
      choices.unshift(...ready)
      $('batchRoutes').prepend(...ready.map(c=>c.label))
      estimate()
    }).catch(e=>{$('batchError').hidden=false;$('batchError').textContent=e.message})
    const suite=choices.filter(({route})=>route.task_profile?.regression_suite==='s22'&&!route.route_id.startsWith('custom_'))
    $('batchS22').hidden=suite.length!==3
    $('batchS22').onclick=()=>{
      if(suite.length!==3)return
      for(const choice of choices)choice.box.checked=suite.includes(choice)
      estimate()
    }
    $('batchRoutes').replaceChildren(...choices.map(c=>c.label))
    estimate()
  }
  function show(data){
    state=data
    const {items,status}=data,paused=status==='paused',busy=['running','stopping'].includes(status)
    const active=items.find(i=>i.status==='running')
    if(!!live.batchBusy!==busy){
      live.batchBusy=busy
      const {frame,recording}=current()
      $('autoTest').disabled=busy||recording||!frame?.walk
      $('liveStart').disabled=$('autoTest').disabled||$('photoPack').disabled
    }
    $('batchStatus').hidden=!busy&&!paused
    $('batchBrief').textContent='后台批测 '+(active?
      (items.indexOf(active)+1)+'/'+items.length+' · '+active.route_title+' '+clock(active.duration_s)+' · 已跑 '+clock(active.elapsed_s):
      statuses[status]||'')
    $('batchForm').hidden=busy||paused
    $('batchProgress').hidden=!items.length
    $('batchHeading').textContent='队列 · '+(statuses[status]||'')
    $('batchResume').hidden=!paused||!items.some(i=>i.status==='queued')
    $('batchResume').disabled=pending||live.locked
    $('batchCancel').hidden=!busy&&!paused
    $('batchCancel').disabled=$('batchStop').disabled=pending||status==='stopping'
    // Keep completed replay buttons mounted while another item's clock advances.
    const queue=$('batchQueue')
    while(queue.children.length>items.length)queue.lastElementChild.remove()
    items.forEach((i,index)=>{
      const previous=queue.children[index]
      const fingerprint=JSON.stringify([i.item_id,i.status,i.phase,i.elapsed_s,i.error,i.end_reason,i.run_id,live.locked])
      if(previous?.dataset.fingerprint===fingerprint)return
      const row=document.createElement('div'),text=document.createElement('span')
      row.dataset.fingerprint=fingerprint
      row.className='controls'
      text.textContent=i.route_title+' · '+statuses[i.status]+(i.status==='running'?
        ' · '+phases[i.phase]+' · '+clock(i.elapsed_s):'')
      if(i.end_reason==='closing_missed'){
        text.textContent+=' · ⚠ '+batchReason(i)
        text.style.color='var(--st-warn)'
      }else if(i.end_reason==='observation_complete'||['failed','incomplete'].includes(i.status))
        text.textContent+=' · '+batchReason(i)
      text.title=i.error||i.end_reason||''
      row.append(text)
      if(i.run_id){
        const play=document.createElement('button')
        play.textContent='查看回放'
        play.disabled=live.locked
        play.onclick=action(async()=>{dialog.close();await listRuns();await load(i.run_id)})
        row.append(play)
      }
      if(previous)previous.replaceWith(row)
      else queue.append(row)
    })
    if(dialog.open)estimate()
  }
  async function refresh(command='',body){
    if(pending)return
    clearTimeout(timer)
    const token=++revision
    pending=!!body
    if(pending)show(state)
    try{
      const data=await api('studio/batch'+command,body)
      if(token!==revision)return
      if(body)$('batchError').hidden=true
      show(data)
      const ids=data.items.map(i=>i.run_id).filter(Boolean).join(',')
      if(ids&&ids!==seen){await listRuns();seen=ids}
    }catch(error){
      if(token!==revision)return
      $('batchError').textContent=error.message
      $('batchError').hidden=false
      if(body&&!dialog.open)throw error
    }finally{
      if(token===revision){
        pending=false
        show(state)
        timer=setTimeout(()=>refresh(),dialog.open||state.status==='running'||state.status==='stopping'?2500:15000)
      }
    }
  }
  $('openBatch').hidden=false
  $('openBatch').onclick=$('batchDetails').onclick=()=>{
    setup()
    $('batchError').hidden=true
    dialog.showModal()
    show(state)
    refresh()
  }
  $('batchForm').onchange=estimate
  $('batchForm').onsubmit=action(e=>{
    e.preventDefault()
    if($('batchStart').disabled)return
    const items=selected().map(({route_id,venue_id,case_sha256})=>({route_id,venue_id,case_sha256}))
    const wsUrl=$('agentWs')?.value?.trim()||undefined
    const wantsCustom=$('batchTarget').value==='custom_ws'||$('target').value==='custom_ws'
    if(wantsCustom&&!wsUrl)throw Error(window.EVOREALM_LANG==='en'?'Please set your external Agent WebSocket URL in Setup first.':'请先在设置中填写外部 Agent WebSocket 地址')
    if(items[0]?.case_sha256){
      return refresh('',wantsCustom?{items,config:{target:'custom_ws',agent_ws:wsUrl}}:{items})
    }
    const twin=['demo','custom_ws'].includes($('batchTarget').value)?live.twinConfig():null
    if(twin)twin.v1_faults.dense_beacons=$('batchDense').checked
    return refresh('',{items,config:{target:$('batchTarget').value,profile:$('batchProfile').value,
      lang:window.EVOREALM_LANG||'en',
      ...(wsUrl&&$('batchTarget').value==='custom_ws'?{agent_ws:wsUrl}:{}),
      photo_pack:$('batchPhotoPack').value||null,voice:$('batchVoice').value,order:$('batchOrder').value.trim(),
      ...(twin?{...twin,auto_capture:$('batchAutoCapture').checked,
        entry_mode:$('batchApproach').checked?'east_arrival':'mid_visit_wear'}:{}),
      approach_from_east:$('batchApproach').checked,commandless_start:$('batchCommandless').checked}})
  })
  $('batchClose').onclick=()=>dialog.close()
  $('batchResume').onclick=action(()=>refresh('/resume',{}))
  $('batchStop').onclick=$('batchCancel').onclick=action(()=>refresh('/cancel',{}))
  refresh()
}
