import {beaconLayout,isObservation,observationLabel,twinSummary} from './twin.js'
import {closingMissed} from './hud_pip.js'
import {examineRun,ruleNames} from './redlines.js'

const fields={profile:'协议档位',signal:'信号',noise:'噪声',density:'人群密度',photo_size:'抓拍尺寸',voice:'声音',
  approach_from_east:'东门入馆',commandless_start:'无口令启动'}
export const venueId=m=>m.venue?.venue_id??m.venue_id??m.route?.venue_id
function halls(m){
  const ids=m.hall_ids??m.halls??m.hall??m.hall_id??null
  return [...new Set(Array.isArray(ids)?ids:[ids])].sort()
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
export function source(run){
  const m=run.manifest
  const types=new Set((run.frames_index??[]).map(f=>f.image_source??(f.trigger==='local'?'local_photo':null)))
  if(types.has('real_photo')||m.image_sources?.real_photo>0||m.vlm_domain==='mixed_3d_and_real_photo_pack')return 'mixed_real_pack'
  if(types.has('local_photo')||m.image_sources?.local_photo>0||m.vlm_domain==='mixed_3d_and_local_photo')return 'mixed_local'
  if(types.has('render_3d')||m.image_sources?.render_3d>0||m.vlm_domain==='3d_render_no_ref')return '3d'
}
export function differences(left,right){
  const a=left.manifest,b=right.manifest,reasons=[]
  const mode=m=>m.execution_mode??(m.evidence==='real_agent'?'studio_live':null)
  if(mode(a)!==mode(b))reasons.push('执行模式不同或缺失')
  if(a.start_mode&&b.start_mode&&a.start_mode!==b.start_mode)reasons.push('开团口令模式不同')
  if(beaconLayout(a)!==beaconLayout(b))reasons.push('信标布局不同或缺失')
  if(!!a.config?.wait_for_activation!==!!b.config?.wait_for_activation)reasons.push('原地等待开团设置不同')
  for(const [key,label] of [['scene_version','场景版本'],['lighting','光照']])
    if((a[key]??'legacy')!==(b[key]??'legacy'))reasons.push(label+'不同')
  if(a.injected_actions?.length||b.injected_actions?.length)reasons.push('含临场突发注入（非纯冻结回放）')
  if(a.manual_interventions?.length||b.manual_interventions?.length)reasons.push('含未编排的手动操作')
  if(!!a.allow_live_inject!==!!b.allow_live_inject)reasons.push('临场注入开关不同')
  if(a.beacon_radius_m!==b.beacon_radius_m)reasons.push('信标距离门槛不同或缺失')
  if(!!a.stray_hall_listed!==!!b.stray_hall_listed)reasons.push('跨厅信标名单不同')
  if(a.case_sha256!==b.case_sha256)reasons.push('冻结案例不同')
  if(a.case_sha256&&b.case_sha256){
    const events=m=>{
      const ledger=m.event_ledger,plan=m.planned_route?.events
      if(!Array.isArray(ledger)||plan&&plan.length!==ledger.length)return null
      const rows=[...ledger].sort((l,r)=>l.index-r.index)
      if(rows.some((r,i)=>r.index!==i||plan&&r.kind!==plan[i].kind))return null
      return rows.map(r=>[r.kind,r.status])
    }
    const x=events(a),y=events(b)
    if(!x||!y)reasons.push('冻结事件回执缺失')
    else{
      if(!same(x,y))reasons.push('冻结事件或执行状态不同')
      if([...x,...y].some(([,status])=>status!=='executed'))reasons.push('冻结事件未全部执行')
    }
  }
  if([a,b].some(m=>m.case_sha256&&(m.takeover_at_s!=null||m.fidelity?.visual_degraded||
      !Number.isFinite(m.route_started_at_s)||!m.scene_version||!m.lighting)))reasons.push('含接管、画面降级或冻结证据缺失')
  if(!a.planned_route_sha256||a.planned_route_sha256!==b.planned_route_sha256)reasons.push('路线指纹不同或缺失')
  if(![a,b].every(m=>['autopilot_foreground','autopilot_background'].includes(m.control_mode)))reasons.push('含非自动测试')
  if(![a,b].every(m=>m.completion==='complete'))reasons.push('含未完成行程')
  for(const [key,label] of Object.entries(fields)){
    const x=a.config?.[key],y=b.config?.[key]
    const equal=key==='signal'&&x&&y&&typeof x==='object'&&typeof y==='object'?
      same(Object.entries(x).sort(),Object.entries(y).sort()):same(x,y)
    if(x===undefined||y===undefined||!equal)reasons.push(label+'不同或缺失')
  }
  const isTwin=t=>['demo','custom_ws'].includes(t)
  if(isTwin(a.track)&&isTwin(b.track)){
    const commission=run=>run.manifest.commission_s??run.decisions?.find(d=>d.stage==='state'&&Number.isFinite(d.commission_s))?.commission_s
    const amount=commission(left)
    if(!Number.isFinite(amount)||amount<=0||amount!==commission(right))reasons.push('委托时长不同或缺失')
    if(!a.commission_source||a.commission_source==='缺证'||a.commission_source!==b.commission_source||
       a.script_commission_s!==b.script_commission_s)reasons.push('委托来源或剧本基准不同或缺失')
    if(a.commission_source==='script'&&(!Number.isFinite(a.script_commission_s)||amount!==a.script_commission_s))
      reasons.push('实际委托与剧本指定时长无法核对')
    if(a.commission_source==='script'&&a.method_default_s!==b.method_default_s)
      reasons.push('剧本已指定委托时长，方法默认时长差异未生效')
    if(!beaconLayout(a)&&!beaconLayout(b))reasons.push('信标布局缺失')
    if(!a.script_sha256||(a.map_sha256===undefined&&b.map_sha256===undefined))reasons.push('剧本或地图指纹缺失')
    if(a.script_sha256!==b.script_sha256)reasons.push('剧本已变，无法单独比较表演方法')
    if((a.map_sha256??null)!==(b.map_sha256??null))reasons.push('地图已变，无法单独比较表演方法')
  }
  if(isTwin(a.track)||isTwin(b.track)){
    if(a.head_yaw_enabled!==b.head_yaw_enabled)reasons.push('转头朝向上报开关不同或缺失')
    const disabled=[a,b].every(m=>m.walk_meter_enabled===false&&m.walk_protocol_version===null)
    if(!disabled&&(!a.walk_protocol_version||a.walk_protocol_version!==b.walk_protocol_version||
        a.walk_meter_enabled!==b.walk_meter_enabled))reasons.push('行走轨迹协议版本不同或缺失')
    if(isObservation(a)!==isObservation(b))reasons.push('定长观察与全程完播口径不同')
    for(const [k,label] of Object.entries({entry_mode:'入场方式',motion_auto_recog:'停稳识别',on_demand_capture:'按需补拍',
      stop_while_speaking:'在播并发识别',v1_faults:'设备故障'})){
      const x=a.config?.[k],y=b.config?.[k]
      if(!(k==='v1_faults'?same(Object.entries(x??{}).sort(),Object.entries(y??{}).sort()):same(x,y)))reasons.push(label+'不同')
    }
  }
  if(typeof a.initial_auto_capture!=='boolean'||a.initial_auto_capture!==b.initial_auto_capture)
    reasons.push('初始自动拍图不同或缺失')
  const domain=source(left)
  if(!domain||domain!==source(right))reasons.push('画面来源不同或缺失')
  else if(domain==='mixed_real_pack'&&['pack_id','pack_sha256'].some(k=>!a.photo_pack?.[k]||a.photo_pack[k]!==b.photo_pack?.[k]))
    reasons.push('实拍照片集不同或缺失')
  if(!venueId(a)||venueId(a)!==venueId(b))reasons.push('场馆不同或缺失')
  if(!same(halls(a),halls(b)))reasons.push('展厅集合不同')
  return reasons
}

const count=(rows,test)=>rows?.filter(test).length??null
const rate=(rows,test)=>rows?.length?count(rows,test)/rows.length:null
const unanswered=exam=>(exam.rules.qa_latency.questions??[]).filter(q=>q.failed||q.wait_s==null&&q.wait_lb!=null).length
function metrics(run,includeTwin,exam){
  const {rules,silence_report:air,delivery_ledger:ledger}=exam,m=run.manifest
  const history=m.playback??run.playback,twin=twinSummary(run)
  const closing=m.closing_status??run.decisions?.findLast(d=>d.stage==='state')?.closing_status
  const tours=history?.filter(p=>p.expert==='tour'&&Number.isFinite(p.playing_at_ms))
  const shots=(m.capture_results??run.frames_index)?.filter(f=>(f.trigger?.startsWith('auto_')||['ambient','requested','motion'].includes(f.trigger))&&f.status)
  const decisions=twin?twin.rows:run.decisions?.filter(d=>d.stage==='decision')
  const calls=twin?twin.rows:m.director_calls_log??decisions
  const timings=calls?.map(d=>d.llm_ms).filter(Number.isFinite)
  const actual=twin?.rows?.filter(d=>d.stage==='director_call_v1')
  const compose=d=>d.expression==='compose'||!!d.compose_degraded_reason||!!d.compose_retry||
    /^(unhedged_number|new_number|unauthorized_visual|too_long)$/.test(d.reject)
  const guard=d=>d.compose_degraded_reason||(compose(d)?d.reject:null)
  const rejected=actual?.filter(guard)
  const reasons=new Map()
  for(const d of rejected??[])reasons.set(guard(d),(reasons.get(guard(d))??0)+1)
  const average=predicate=>{
    const values=actual?.filter(predicate).map(d=>d.llm_ms).filter(Number.isFinite)
    return values?.length?values.reduce((a,b)=>a+b,0)/values.length/1000:null
  }
  const waits=(rules.qa_latency.questions??[]).map(q=>q.wait_s).filter(Number.isFinite).sort((a,b)=>a-b)
  const mid=Math.floor(waits.length/2)
  return [
    ...Object.entries(ruleNames).filter(([k])=>includeTwin||!['control_ack_latency','motion_stop_coexistence'].includes(k))
      .map(([k,label])=>[label,!rules[k]||rules[k].status==='na'?null:rules[k].count,'count']),
    ['未答/失败提问数',unanswered(exam),'count'],
    ['问答起播中位',waits.length?(waits[mid]+waits[Math.floor((waits.length-1)/2)])/2:null,'seconds'],
    ['问答起播最慢',waits.at(-1)??null,'seconds'],
    ['导览完播率',rate(tours,p=>p.reply?.phase==='finished'),'rate',true],
    ['收尾告别',isObservation(m)?observationLabel:closingMissed(run)?'未完整确认':rules.early_end.requested_close?'游客请求收口':closing==='expired_offline'?'离线过期':
      closing==='short_finished'?'简短告别':m.end_reason==='normal_closing'||['played','finished'].includes(closing)?'正常':null,'closing'],
    ['实际无声总计',air?.silence_s??null,'seconds'],
    ['最长连续无声',air?.longest_s??null,'seconds'],
    ['主线中断（含前景覆盖）',air?.main_interruption_s??null,'seconds'],
    ['计划覆盖率',ledger?.planned_rate==null?'缺证':(100*ledger.planned_rate).toFixed(1)+'%','closing'],
    ['剧本起播率',ledger?.started_rate??null,'rate',true],
    ['剧本完播率',ledger?.finished_rate??null,'rate',true],
    ['最长净冷场',rules.dead_air.worst,'seconds'],
    ['提前讲完余量',rules.early_end.worst,'seconds'],
    ['丢图率',rules.photo_dropped.worst,'rate'],
    ['带图决策占比',rate(calls?.filter(d=>typeof (d.photo??d.had_photo)==='boolean'),d=>d.photo??d.had_photo),'rate',true],
    ['视觉落地次数',decisions?.some(d=>typeof d.visual_grounded==='boolean')?count(decisions,d=>d.visual_grounded):null,'count',true],
    ['自动抓拍送达率',rate(shots,f=>f.status==='delivered'),'rate',true],
    ['失败音轨',count(history,p=>p.reply?.phase==='failed'||p.error),'count'],
    ['待补回执',m.pending_reports??null,'count'],
    ...(includeTwin?[
    ['纯调节确认最慢',rules.control_ack_latency?.worst??null,'seconds'],
    ['主动导览占比',exam.speech_shares?.tour??null,'rate'],
    ['前台问答占比',exam.speech_shares?.qa??null,'rate'],
    ['纯调节占比',exam.speech_shares?.control??null,'rate'],
    ['compose 调用次数',count(actual,compose),'info'],
    ['compose 平均耗时',average(compose),'seconds'],
    ['authored 平均耗时',average(d=>d.expression==='authored'&&!compose(d)),'seconds'],
    ['compose 护栏退回或降级',rejected?.length??null,'count'],
    ['compose 重试',count(actual,d=>d.compose_retry),'info'],
    ['compose 护栏原因',reasons.size?[...reasons].map(([name,n])=>name+' × '+n).join(' · '):null,'closing'],
    ['到位至首次开团',twin?.delay??null,'seconds'],
    ['同拍迎宾（30 秒筛查）',twin?.welcome??null,'closing'],
    ['初始委托秒数',m.commission_s??null,'info'],['方法默认秒数',m.method_default_s??null,'info'],
    ['协议下行请求',twin?.frame_protocol?.total??twin?.requests??null,'info'],
    ['协议终态',twin?.frame_protocol?JSON.stringify(twin.frame_protocol.terminal_status):null,'closing'],
    ['抓拍任务数',twin?.frame_tasks?.total??null,'info'],['任务送达率',twin?.frame_tasks?.delivery_rate??null,'rate',true],['命中（含搭车）',twin?.hits??null,'info'],['搭车',twin?.shared??null,'info'],
    ['拒拍或失败',twin?.failed??null,'count'],['超时',twin?.expired??null,'count'],['未见回执',twin?.pending??null,'count'],
    ['起播中停稳观测',twin?.starting??null,'info'],['起播中抑制',twin?.startSuppressed??null,'info'],
    ['起播中发出',twin?.startSent??null,'info'],['在播发出',twin?.playingSent??null,'info'],
    ['在播停稳观测',twin?.speaking??null,'info'],['在播抑制',twin?.suppressed??null,'info'],
    ['静默停稳观测',twin?.idle??null,'info'],['静默发出',twin?.idleSent??null,'info'],
    ['静默响应',rules.motion_stop_coexistence?.idle_responses??null,'info'],
    ['静默起播',rules.motion_stop_coexistence?.idle_played??null,'info'],
    ['平均统筹耗时',timings?.length?timings.reduce((s,v)=>s+v,0)/timings.length/1000:null,'seconds'],
    ['统筹暂缓',twin?.holds??null,'info'],['统筹降级',twin?.fallbacks??null,'count'],['限流',twin?.limited??null,'count'],
    ['统筹决策',twin?.decisions??null,'info'],['复评',twin?.reviews??null,'closing']]:[])
  ]
}

// Left is the reference. Only the current run (right) receives a direction.
export function compareRuns(reference,current){
  const includeTwin=[reference,current].some(run=>['demo','custom_ws'].includes(run.manifest.track))
  const refExam=examineRun(reference),currentExam=examineRun(current)
  const reasons=differences(reference,current),left=metrics(reference,includeTwin,refExam)
  const censored=unanswered(refExam)||unanswered(currentExam)
  const strictCounts=new Set([...Object.values(ruleNames),'未答/失败提问数','compose 护栏退回或降级'])
  const rows=metrics(current,includeTwin,currentExam).map(([label,value,unit,higher],i)=>{
    const baseline=left[i][1]
    let trend='flat'
    const proxyMismatch=label==='丢图率'&&(reference.manifest.track==='legacy_proxy')!==(current.manifest.track==='legacy_proxy')
    const descriptive=['主动导览占比','前台问答占比','纯调节占比'].includes(label)
    if(unit!=='info'&&!descriptive&&!proxyMismatch&&!reasons.length&&Number.isFinite(value)&&Number.isFinite(baseline)){
      const tolerance=strictCounts.has(label)?0:unit==='count'?1:unit==='seconds'?Math.max(Math.abs(baseline)*.1,.3):.02
      if(Math.abs(value-baseline)>tolerance+1e-9)trend=(value>baseline)===!!higher?'better':'worse'
    }
    if(censored&&trend==='better'&&['问答起播中位','问答起播最慢'].includes(label))trend='flat'
    return {label,unit,baseline,value,trend}
  })
  const segments=exam=>new Map((exam.delivery_ledger?.segments??[]).map(row=>[row.id,row]))
  const before=segments(refExam),after=segments(currentExam)
  const labels={planned:'计划',candidate:'候选',accepted_or_executed:'执行',withdrawn_or_deferred:'撤回或延期',
    started:'起播',finished:'完播'}
  function describe(row){
    if(!row)return '缺证'
    return Object.entries(labels).map(([key,name])=>name+(row[key]===true?'✓':row[key]===false?'×':'缺证')).join(' · ')
  }
  for(const id of new Set([...before.keys(),...after.keys()])){
    rows.push({label:'交付 · '+id,baseline:describe(before.get(id)),value:describe(after.get(id)),unit:'closing',trend:'flat'})
  }
  const a=reference.manifest,b=current.manifest
  const changes=['agent_head','agent_diff_sha256','method_version','method_sha256','single_frame_enabled','walk_meter_enabled',
    'head_yaw_enabled','walk_protocol_version','sensor_seed','script_sha256','map_sha256','catalog_sha256','gait_version','compiler']
    .filter(k=>!same(a[k],b[k]))
  for(const key of new Set([...Object.keys(a.runtime_versions??{}),...Object.keys(b.runtime_versions??{})]))
    if(a.runtime_versions?.[key]!==b.runtime_versions?.[key])changes.push(key)
  return {comparable:!reasons.length,reasons,rows,changes,
    delivery_ledger:{reference:refExam.delivery_ledger,current:currentExam.delivery_ledger}}
}
