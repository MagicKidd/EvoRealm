import {accounts,callSummary,isWriter,twinObserver} from './twin.js'
import {clock} from './fpv_player.js'

const $=id=>document.getElementById(id)
const isEn=()=>typeof window!=='undefined'&&window.EVOREALM_LANG==='en'
const perceptionSlots=Object.entries({hall:'pHall',subzone:'pSubzone',exhibit:'pExhibit',motion:'pMotion',image:'pImage'})
const tools={'venue.guide_to':'引导前往目标','venue.resolve_target':'确认目的地','venue.tour_control':'调整导览','tour.control':'调整导览',
  'exhibit.resolve':'辨认展品','expert.read':'查阅讲解资料','knowledge.search':'检索知识库',
  'venue.search_exhibits':'查询展品名单','venue.search_operating_info':'查询场馆运营信息',
  'venue.get_visit_options':'查询推荐路线'}
// Mirror the deterministic tour phrases only. The Agent still decides whether to accept a command.
const phrases=new Map()
for(const [action,words] of Object.entries({
  quiet:'停|停止|停下|停一下|别讲了|先别讲了|不用讲了|先别说|闭嘴|安静一会儿|安静一下|先安静一下|静音|暂停静音|安静|先安静|先安静一会儿|暂停导览|暂停|stop|pause|be quiet|quiet|mute|stop talking|pause tour|hold on|wait a second',
  skip:'跳过|下一个|skip',
  resume:'我回来了|keep talking|continue speaking|resume the tour|继续讲|继续导览|恢复导览|继续|go on|keep going|continue|resume|resume tour',
  shorter:'少讲点|简短点|短一点|讲短点|后面少讲点|后面讲少点|后面讲少一点|shorter|keep it brief|shorter tour commentary',
  normal:'正常讲|恢复正常|正常讲解|normal tour commentary',
  detailed:'后面讲多点|后面讲多一点|后面讲详细点|后面多讲点|详细点|讲详细点|详细一点|多讲点|more detailed|more detailed tour',
  end:'结束导览|停止导览|stop tour|end tour',
  remaining:'还剩多久|还有多久|导览还剩多久|how much time is left',
  start:'开始导览|开启导览|start tour'
}))for(const word of words.split('|'))phrases.set(word,action)

export function tourControl(text='',paused=false,holding=false){
  const clean=text.toLowerCase().trim().replace(/\s+/g,' ')
  const trim=clean.replace(/^[ .!。！?？,，吧啊呀呢]+|[ .!。！?？,，吧啊呀呢]+$/g,'')
  if(phrases.get(trim)==='quiet'||phrases.get(trim.replaceAll(' ',''))==='quiet')return 'quiet'
  const question=/[?？]/.test(text)
  const word=/[a-z]/.test(clean)?clean.replace(/^[ .!?？]+|[ .!?？]+$/g,''):
    clean.replace(/^[ 吧啊。！!？?，,]+|[ 吧啊。！!？?，,]+$/g,'').replaceAll(' ','')
  if(/^(还剩|只剩|还有|再讲|再逛|再看)[1-9]\d{0,2}分钟$|^[1-9]\d{0,2} minutes? (left|remaining)$/.test(word))return 'remaining'
  if(/^我只剩[1-9]\d{0,2}分钟了?$/.test(word))return 'remaining'
  if(question)return phrases.get(word)==='remaining'?'remaining':null
  if(/^(开始导览|开启导览)[1-9]\d{0,2}分钟$|^start tour [1-9]\d{0,2} minutes?$/.test(word))return 'start'
  if(/^((导览|参观|逛|游览|讲解)(时长)?(改为|改成|缩短到|延长到)?|改成|改为|缩短到|延长到)[1-9]\d{0,2}分钟$|^(change|shorten|extend) tour to [1-9]\d{0,2} minutes?$/.test(word))return 'duration'
  const action=/^(?:回来|我回来了[，,]?)?(?:继续|接着)(?:往下)?[讲听]$/.test(word)?'resume':phrases.get(word)
  if(action!=='resume'||paused)return action||null
  if(!holding&&['继续','continue','resume','go on','keep going'].includes(word))return null
  return 'advance'
}

function beatName(id,titles){
  const code=/^M(\d+)-(\d+)$/.exec(id)
  return titles?.[id]||(code?'第'+Number(code[1])+'章第'+Number(code[2])+'段':id||'本段讲解')
}
export function directorLabel(m,titles={}){
  const title=id=>'「'+beatName(id,titles)+'」'
  if(m.stage==='activation')return '到位开团'
  if(['director_call_v1','decision_v1'].includes(m.stage))return callSummary(m)
  if(m.stage==='checkpoint')return '复评 · '+[m.due,m.reviewed].flat().filter(Boolean).join(' · ')
  if(m.stage==='state'){
    if(m.ended)return '导览已结束'
    if(m.hold_kind==='bookmark')return '暂离展厅，已保留导览进度'
    if(m.paused)return '导览已暂停'
    if(m.hold_kind==='hold')return '暂不适合讲解，等候恢复'
    if(m.hold_kind==='standby')return '等待讲解机会或收尾'
    if(m.hold_unsuitable)return '画面暂不适合讲解，稍候再看'
    if(m.hold_kind==='transition')return '转场中，等你走稳'
    if(['announced_free_view','free_view'].includes(m.hold_kind))return '自由看展，稍后继续'
    return ''
  }
  if(m.stage==='started'){
    if(m.variant?.startsWith('farewell'))return '播报暂离提示'
    if(m.variant?.startsWith('return_offer'))return '询问是否继续导览'
    if(m.variant?.startsWith('scope_offer'))return '确认是否仍在展厅'
    return '开始讲'+title(m.reserved)+
      (m.variant?.includes('seam')?' · 衔接讲解':m.variant?.startsWith('visual')?' · 结合画面':'')
  }
  if(m.stage==='unknown')return '没有收到这次选段的结果'
  if(m.stage!=='decision')return ''
  if(m.fallback_reason)return m.fallback_reason==='expired'?'建议已过期，按原计划讲解':'这次没有有效建议，沿用原计划'
  const action=m.speak_decision==='hold_unsuitable'?'画面暂不适合，先不讲':m.speak_decision==='brief_pause'?'准备稍作停顿':
    m.suggested_beat?'建议讲解'+title(m.suggested_beat):'尚未选定内容'
  return (m.had_photo?'看过照片，'+(m.visual_grounded?'画面清楚，':''):'按导览节奏，')+action
}

// Only user-visible progress and observed actions. Never render tool arguments or hidden reasoning.
export function photoOrigin(m){
  if(m?.image_source==='real_photo')return ['实拍集',m.photo_id,m.photo_tags?.join('、')].filter(Boolean).join(' · ')
  if(m?.photo_fallback==='no_zone_match')return '回退 3D · 无同区照片'
  if(m?.photo_fallback==='no_tag_match')return '回退 3D · 无同区匹配标签'
  return ''
}
export function photoLabel(m,titles){
  if(isEn()){
    const src=({requested:'On-demand',ambient:'Spare',motion:'Stop-recog',auto_stop:'Auto-stop',auto_turn:'Turn-settle',manual:'Manual',script:'Script',local:'Upload',question:'Q&A photo'})[m.trigger]||'Capture'
    const res=m.scene_verdict,ms=m.elapsed_ms??m.oss?.elapsed_ms,reason=res?.failed_reason
    const st=m.status==='probing'?'Probing':res?(reason?(/Timeout/.test(reason)?'VLM timeout':'VLM error'):res.matched?'Matched':'Unmatched'):
      ({uploading:'Uploading',delivered:'Delivered'+(ms==null?'':' '+(ms/1000).toFixed(1)+'s'),failed:'Failed'})[m.status]||'Captured'
    const pfx=m.image_source==='real_photo'?'Photo':m.image_source==='render_3d'?'3D':src.slice(0,3)
    const sh={Probing:'probe',Uploading:'up',Captured:'cap',Matched:'hit',Unmatched:'miss','VLM timeout':'t/o','VLM error':'err',Failed:'err'}[st]||'ok'
    return {short:pfx+'·'+sh,label:src+' · '+st,failed:!!reason||m.status==='failed'}
  }
  const origin=photoOrigin(m)
  const source=({requested:'按需补拍',ambient:'低频备图',motion:'停稳识别',auto_stop:'自动停稳',auto_turn:'转头重稳',manual:'手动',script:'剧本拍图',local:'实拍',question:'带图提问'})[m.trigger]||'拍图'
  const result=m.scene_verdict
  const ms=m.elapsed_ms??m.oss?.elapsed_ms
  const reason=result?.failed_reason
  const status=m.status==='probing'?'视觉比对中':result?(reason?(/Timeout/.test(reason)?'视觉超时':'视觉失败'):result.matched?'视觉已确认':'未确认匹配'):
    ({uploading:'上传中',delivered:'已送达'+(ms==null?'':' '+(ms/1000).toFixed(1)+' 秒'),failed:'上传失败'})[m.status]||'已拍摄'
  const suffix=result?.beat_id?' · '+beatName(result.beat_id,titles):m.error?' · '+m.error:''
  const prefix=m.image_source==='real_photo'?'实拍':m.image_source==='render_3d'?'3D':source.slice(0,2)
  return {short:prefix+'·'+({视觉比对中:'比对',上传中:'上传',已拍摄:'拍摄',视觉已确认:'命中',未确认匹配:'未中',视觉超时:'超时',视觉失败:'失败',上传失败:'失败'}[status]||'送达'),
    label:(origin?origin+' · ':'')+source+' · '+status+suffix,failed:!!reason||m.status==='failed'}
}

export function activity(elapsed,{replay=false}={}){
  const turns=new Map(),streams=new Map()
  let link='',connectedOnce=false,hold='',observed=false,lastForegroundEnd=-Infinity,foregroundPlay=null,ended=false
  let v3=false,playing=false,twin
  let muted=false,current='',kind='idle',area='',connection='',speaking='',titles={},active,latest
  function note(text,type='env',at=elapsed()){
    if(!text)return
    current=text;kind=type
    const line=document.createElement('li'),stamp=document.createElement('time'),body=document.createElement('span')
    line.dataset.second=Math.floor(at)
    line.dataset.kind=type
    stamp.textContent=clock(at)
    body.textContent=text
    line.append(stamp,body)
    const list=$(type==='think'||type==='tool'?'thoughtLog':'actionLog')
    list.prepend(line)
    if(!replay&&list.childElementCount>24)list.lastChild.remove()
    return body
  }
  function vision(summary,quote='',ms){
    $('visionState').title=$('visionState').textContent=summary
    $('visionLatency').textContent=ms==null?'':(ms/1000).toFixed(1)+'s'
    $('visionQuote').textContent=quote||(isEn()?'No model rationale':'暂无模型原话')
    $('visionJudge').setAttribute('aria-expanded','false')
  }
  function perception(event){
    if(event&&link&&link!=='online')return
    const en=isEn()
    const line=typeof event?.line==='string'?event.line:''
    const full=!!line&&(!!twin||line.includes('｜'))
    if(full||$('perceptionBox').hidden){
      $('perceptionLine').hidden=!full
      $('perceptionLine').textContent=full?line:''
      $('perceptionBox').hidden=full
    }
    $('spatialAccounts').textContent=accounts(event)
    const fields=line.split('|',6)
    let present=!!line.trim()
    perceptionSlots.forEach(([name,id],i)=>{
      const value=event?.[name]??(fields.length===perceptionSlots.length?fields[i]:'')
      const text=String(value)
      if(text.trim())present=true
      $(id).title=text
      $(id).textContent=text.trim()?text:'—'
    })
    const badge=$('perceptionState')
    badge.dataset.state=!present?'pending':replay?'replay':'live'
    badge.textContent=en?(present?(replay?'REPLAY':'LIVE'):'Pending'):(present?(replay?'回放':'实时'):(v3?'等待感知':'待接入新版'))
    badge.title=line||(en?'Waiting for spatial perception':(v3?'等待感知数据':'当前目标未接入公共感知层'))
    $('perceptionProof').textContent=badge.title
  }
  function reset(track){
    const en=isEn()
    twin=['demo','custom_ws'].includes(track)?twinObserver():null
    $('twinCard').hidden=!twin
    twin?.draw()
    v3=!!twin;playing=false
    turns.clear();streams.clear()
    observed=ended=muted=false
    lastForegroundEnd=-Infinity;foregroundPlay=active=latest=null
    link=hold='';connectedOnce=false;titles={}
    $('activity').dataset.state=kind='idle'
    current=area=connection=speaking=''
    for(const id of ['thoughtLog','actionLog','spoken'])$(id).replaceChildren()
    vision(en?'Waiting for VLM decision':'等待大模型判断')
    perception()
    $('currentAction').textContent=en?'Ready — click Start Session or walk inside':(twin?'等待到位开团':'等待你开始导览')
  }
  function follow(update){
    if(replay)return update()
    const log=$('spoken'),near=log.scrollHeight-log.clientHeight-log.scrollTop<24
    update()
    if(near)log.scrollTop=log.scrollHeight
  }
  function line(who,text,state='',jpeg){
    const bubble=document.createElement('span'),status=document.createElement('b'),head=document.createElement('strong')
    const body=document.createElement('em'),bar=document.createElement('i')
    bubble.dataset.speaker=who
    head.textContent=who+' · '+clock(elapsed())
    status.textContent=state
    body.textContent=text
    bubble.append(head,status,body,bar)
    if(jpeg){
      const thumb=document.createElement('img')
      thumb.src=jpeg
      thumb.alt='提问附图'
      bubble.append(thumb)
    }
    follow(()=>$('spoken').append(bubble))
    return {bubble,status,body,bar}
  }
  function mark(item,state=''){
    if(!item)return
    item.bubble.dataset.active=String(!!state)
    item.status.textContent=state
    if(!replay&&state==='播报中')item.bubble.scrollIntoView?.({block:'nearest'})
  }
  function classify(text){
    const normalized=text.trim().replace(/\s+/g,' ').replace(/^[ .!。！?？吧啊]+|[ .!。！?？吧啊]+$/g,'')
    const recent=elapsed()-lastForegroundEnd<=10&&/^(继续|continue|go on|keep going)$/i.test(normalized)
    return tourControl(recent?normalized:text,muted,!!hold||recent)
  }
  function sent(id,text,control=classify(text||''),jpeg){
    if(!id||!text)return
    const en=isEn()
    turns.set(id,{control,status:line(en?'You':'你',text,en?'Sent':'已发出',jpeg).status})
    note(en?'Sent your utterance':'已发送你的话')
  }
  function wire(type,p){
    if(type==='world_perception')return perception(p)
    const turn=turns.get(p.requestId),key=p.requestId||p.taskId||''
    if(type==='presentation.command'&&turn)turn.command=true
    if(type==='llm.stream.delta'&&p.delta&&!turn?.answered&&!turn?.command){
      let item=streams.get(key)
      if(!item){
        item=line('问答','')
        streams.set(key,item)
        mark(item,'生成中')
      }
      follow(()=>{item.body.textContent+=p.delta})
    }
    if(['llm.stream.end','task.completed','task.failed','task.expired','task.cancelled','error'].includes(type)){
      mark(streams.get(key))
      if(type!=='llm.stream.end'&&type!=='task.completed')streams.delete(key)
    }
    if(type==='assistant.progress')note(p.text||'正在处理请求','think')
    if(type==='llm.stream.start')note('正在组织回答','think')
    if(type==='assistant.tool'){
      const label=Object.hasOwn(tools,p.name)?tools[p.name]:'调用工具'
      if(p.status==='running')note('正在'+label,'tool')
      else if(p.status==='failed')note(label+'失败','err')
      else if(p.status==='returned')note(label+'完成')
      else note('收到工具状态更新','tool')
    }
    if(type==='task.waiting')note(p.condition?.description||'正在等待下一步','think')
    if(type==='task.completed'&&turn&&!turn.answered&&!turn.command){
      if(turn.control==='start'){
        turn.status.textContent='已静默启动'
        note('导览已静默启动，等待开讲')
      }else if(['quiet','resume','advance'].includes(turn.control)){
        muted=turn.control==='quiet'
        if(!muted)hold=''
        const label=muted?'已静音':turn.control==='resume'?'已恢复导览':'已请求继续讲解'
        turn.status.textContent=label
        note(label)
        line('系统',muted?'已按口令静音':label)
      }else if(['shorter','detailed','normal'].includes(turn.control)){
        const label={shorter:'已切为简短讲解',detailed:'已切为详细讲解',normal:'已恢复正常讲解'}[turn.control]
        turn.status.textContent='已调整'
        note(label)
      }else{
        turn.status.textContent='任务完成'
        note('任务完成，未收到播报')
      }
    }
    if(['task.failed','task.expired','task.cancelled','error'].includes(type)){
      if(turn)turn.status.textContent='未完成'
      note('请求未完成','err')
    }
  }
  function status({online,blocked,phase,scan,state}){
    const en=isEn()
    if(connection!==state){connection=state;note(state,online?'env':'warn')}
    if(scan!==area){area=scan;if(scan)note((en?'BLE · ':'蓝牙 · ')+scan)}
    const speakingNow=phase==='播报中'||phase==='Speaking'
    const info=!online?state:blocked.unworn?(en?'Glasses off — audio paused':'已摘镜，暂停播报'):blocked.background?(en?'Backgrounded — audio paused':'已切后台，暂停播报'):
      speakingNow?speaking:phase||(ended?(en?'Session ended':'导览已结束'):muted?(en?'Muted by your command':'已按你的口令保持安静'):hold||current)
    const visual=!online?'err':blocked.unworn||blocked.background?'warn':speakingNow?'speak':
      phase?'think':muted?'idle':kind
    if($('activity').dataset.state!==visual)$('activity').dataset.state=visual
    if($('currentAction').textContent!==info)$('currentAction').textContent=info
  }
  function message(m){
    if(twin?.observe(m,elapsed()))twin.draw()
    const turn=turns.get(m.requestId)
    switch(m.type){
      case 'world_perception':perception(m);break
      case 'ready':
        if(m.track){v3=!!twin||['demo','custom_ws'].includes(m.track);perception()}
        titles=m.beat_titles||{}
        vision(isEn()?'Waiting for VLM decision':(Object.keys(titles).length?'等待大模型判断':'等待可见的导览判断'))
        break
      case 'connection':{
        const en=isEn()
        const state=m.simulated_offline?'simulated':m.state
        if(link===state)break
        if(state!=='online'){playing=false;perception()}
        if(m.state!=='online'){
          foregroundPlay=null;lastForegroundEnd=-Infinity
          for(const item of streams.values())mark(item)
          streams.clear()
        }
        if(m.simulated_offline)line(en?'System':'系统',en?'Simulated network drop':'已模拟断网')
        else if(m.state==='offline'&&replay)line(en?'System':'系统',en?'Link disconnected':'连接已断开')
        else if(m.state==='online'){
          if(connectedOnce)line(en?'System':'系统',en?'Network restored':'已恢复联网')
          connectedOnce=true
        }
        link=state
        break
      }
      case 'director_insight':
      case 'director':{
        const label=directorLabel(m,titles)
        if(['director_call_v1','decision_v1'].includes(m.stage)){
          observed=true
          if(isWriter(m)){note(callSummary(m),'think',m.at_s);break}
          const decision=twin?.decision??m,summary=callSummary(decision)
          if(latest?.decision===decision||latest?.decision&&m.stage==='decision_v1'&&decision.stage==='director_call_v1'
              &&latest.decision.at_s===decision.at_s)latest.body.textContent=summary
          else latest={decision,body:note(summary,'think',decision.at_s)}
          vision(summary,decision.why||(isEn()?'Spatial match verified':'未提供原因'),decision.llm_ms)
        }else if(m.stage==='decision'){
          observed=true
          const key=[m.connection_gen,m.director_calls,m.at_s].join('/')
          const quote=[...new Set([m.why,m.notes].filter(Boolean))].join(' · ')
          const text=label+(quote?'（'+quote+'）':'')
          if(m.type==='director_insight'){
            if(latest?.key!==key)break
            latest.body.textContent=text
          }else latest={key,body:note(text,'think',m.at_s)}
          const summary=playing&&m.speak_decision==='hold_unsuitable'?'下一段预审 · 暂缓':
            m.fallback_reason?'未获得有效判断':!m.had_photo?'未带照片 · 按节奏选段':
            m.speak_decision==='hold_unsuitable'?'画面暂不适合 · 暂缓':m.speak_decision==='brief_pause'?'已参考照片 · 稍作停顿':
            m.visual_grounded?'看清展品 · 视觉落地':'已参考照片 · 建议讲解'
          vision(summary,quote,m.llm_ms)
        }else if(m.stage==='state'){
          ended=!!m.ended
          muted=!!m.paused
          hold=muted||ended?'':label
          if(ended){line('系统',label);latest=null}
          note(label||'导览进行中',ended||muted?'env':'think',m.at_s)
        }else if(label)note(label,m.stage==='started'?'speak':'think',m.at_s)
        break
      }
      case 'photo.status':
      case 'scene':{
        const en=isEn()
        const info=photoLabel(m,titles)
        if(en){
          note(info.label,info.failed?'err':m.type==='scene'?'think':'env',m.t_s??elapsed())
          break
        }
        const origin=({requested:'按需补拍',ambient:'低频备图',motion:'停稳识别',auto_stop:'停稳抓拍',auto_turn:'转头后抓拍',local:'实拍照片',manual:'手动拍照',script:'剧本拍图',question:'提问附图'})[m.trigger]||'照片'
        const seconds=m.elapsed_ms==null?'':'（'+(m.elapsed_ms/1000).toFixed(1)+' 秒）'
        const outcome=({delivered:'已传给云端'+seconds,uploading:'正在上传',failed:'上传失败'})[m.status]
        const detail=m.type==='scene'||!outcome?info.label:origin+outcome
        note(detail+(m.blackBox?' · 云端判断不可见':''),info.failed?'err':m.type==='scene'?'think':'env',m.t_s??elapsed())
        break
      }
      case 'presentation.command':{
        const en=isEn()
        playing=false
        foregroundPlay=m.expert==='tour'?null:m.play_id
        if(turn){turn.answered=true;turn.status.textContent=en?'Answered':'已回答'}
        const who=en?(({tour:'Guide',proactive_guide:'BLE'})[m.expert]||'Q&A'):(({tour:'导游',proactive_guide:'蓝牙'})[m.expert]||'问答')
        const key=m.requestId||m.taskId||''
        mark(active)
        active=(who==='问答'||who==='Q&A')?streams.get(key):null
        if(active){
          streams.delete(key)
          follow(()=>{active.body.textContent=m.text||active.body.textContent})
          mark(active)
        }else if(m.text)active=line(who,m.text)
        if(active)active.id=m.play_id
        if(m.expert==='tour'){muted=ended=false;hold=''}
        speaking=en?(m.expert==='tour'?'Speaking spatial narration':m.expert==='proactive_guide'?'Speaking BLE beacon cue':turn?'Answering your question':'Speaking'):
          (m.expert==='tour'?'正在讲解导览内容':m.expert==='proactive_guide'?'正在播报附近讲解':turn?'正在回答你的提问':'正在播报')
        note(en?'Audio stream ready':'已收到播报内容，正在准备语音')
        break
      }
      case 'audio.rejected':
        if(turn){turn.answered=true;turn.status.textContent=isEn()?'Rejected':'已拒播'}
        mark(streams.get(m.requestId))
        streams.delete(m.requestId)
        line(isEn()?'System':'系统',(isEn()?'Rejected · ':'已拒播 · ')+m.reason)
        note((isEn()?'Device rejected audio · ':'设备拒播 · ')+m.reason,'warn')
        break
      case 'audio.clear':
        if(foregroundPlay!=null&&foregroundPlay===m.play_id){
          if(['finished','interrupted'].includes(m.reason))lastForegroundEnd=elapsed()
          foregroundPlay=null
        }
        if(active&&active.id===m.play_id){mark(active);active=null;playing=false}
        if(m.reason!=='rejected'){
          const en=isEn()
          note(en?(({finished:'Segment finished',interrupted:'Interrupted',failed:'Playback failed'})[m.reason]||'Playback cleared'):
            (({finished:'这段讲完了',interrupted:'播报已打断',failed:'播报失败'})[m.reason]||'本段播报已取消'))
        }
        break
      case 'stopped':note(isEn()?(m.active?'Interrupted speech':'Nothing playing'):(m.active?'已打断播报':'当前没有播报'));break
      case 'device':note(isEn()?(m.blocked.unworn?'Glasses taken off':m.blocked.background?'Switched to background':'Glasses worn & foreground active'):
        (m.blocked.unworn?'已摘镜':m.blocked.background?'已切后台':'已恢复佩戴和前台状态'));break
      case 'acoustic':note(m.event.detail);break
      case 'warning':note(m.reason,'warn');break
    }
  }
  if(typeof window!=='undefined')window.addEventListener('evorealm:lang',()=>twin?.draw())
  return {wire,status,note,reset,sent,classify,message,get ended(){return ended},
    progress(g){
      if(active&&g?.planned_s)active.bar.style.width=Math.min(100,100*g.played_s/g.planned_s)+'%'
    },
    get muted(){return muted},get hold(){return hold},get observed(){return observed},playing(){playing=true;mark(active,isEn()?'Speaking':'播报中');note(speaking,'speak')}}
}
