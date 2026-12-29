import {angle,clamp,currentSlice,traceAt,traceIndex} from './fpv_player.js'
import {titles} from './card_titles.js'
import {ease,spokenAt} from './arcui_math.js'
import {mainPage,rightPage,leftPage,upPage,downPage} from './arcui_pages.js'
export {field,glyph} from './arcui_math.js'

export function cardAt(row,includeBle=false){
  const h=row?.heard
  if(!h?.text||(!includeBle&&h.source==='蓝牙')||h.source==='venue_info'||row?.expert==='venue_info')return null
  return {text:row.speech_progress?.full_text||h.text,
    title:h.subject_name||h.title||titles[row.script]?.[h.card_id]||''}
}

// 5-way directional HUD focus state machine. Visual handoff
// is reversible even before the dwell timer commits navigation focus.
export function navigation(){
  let anchor=null,rest=0,lastYaw=null,card=null,grace=0,side=false
  let focus=null,preview=null,candidate=null,held=0,commit=0,completion=0
  return ({row,yaw,pitch,moving,dt,elapsed,shortcut,expertActive=true,includeBle=false,media=false,high=false,armed=true})=>{
    const live=expertActive&&!row?.heard?.ended?cardAt(row,includeBle):null
    if(live){card=live;grace=5}
    if(!expertActive||row?.expert==='venue_info'||row?.heard?.source==='venue_info'||row?.heard?.reason==='ended'){
      card=null;grace=0
    }
    if((!card&&!media)||moving){anchor=null;rest=0}
    else if(anchor===null){
      const steady=lastYaw===null||Math.abs(angle(lastYaw,yaw))<=Math.max(.2,dt*12)
      rest=steady?rest+dt:0
      if(rest>=.32)anchor=yaw
    }
    lastYaw=yaw
    const relative=anchor===null?0:angle(anchor,yaw),mag=Math.abs(relative)
    const available=dir=>anchor!==null&&(dir==='LEFT'?media:!!card)
    const horizontal=dir=>dir==='RIGHT'||dir==='LEFT'
    const dir=relative>0?'RIGHT':'LEFT'
    if(shortcut||horizontal(focus)&&!available(focus))focus=null
    const turn=available(dir)&&mag>(preview===dir?29:30)
    const up=high?20:18
    let intent=null,delay=.48
    if(focus){
      const leave=focus==='UP'?pitch<=up-1:focus==='DOWN'?pitch>=-16:
        (focus==='LEFT'?-relative:relative)<=26.25
      if(leave){intent='exit';delay=.18}
    }else if(turn&&mag>30){
      intent=dir
      if(mag<35)delay=1
    }else if(pitch>up)intent='UP'
    else if(pitch< -22)intent='DOWN'
    const band=intent+':'+delay
    held=armed&&intent&&!shortcut?(candidate===band?held+dt:dt):0
    candidate=band
    completion+=dt
    if(held+1e-9>=delay){
      focus=intent==='exit'?null:intent;held=0
      completion=0;commit=mag
    }

    let page='MAIN',alpha=1,shift=0,tilt=0
    if(shortcut)preview=horizontal(shortcut)&&!available(shortcut)?null:shortcut
    else if(focus)preview=focus
    else if(turn)preview=dir
    else if(pitch>(preview==='UP'?14.5:15.5))preview='UP'
    else if(-pitch>(preview==='DOWN'?18:19))preview='DOWN'
    else preview=null
    if(horizontal(preview)){
      const sign=preview==='RIGHT'?1:-1
      let degrees=shortcut?40:sign*relative
      if(focus&&commit<40){
        const mapped=30+10*clamp((degrees-26.25)/(commit-26.25),0,1)
        degrees+=(mapped-degrees)*ease(completion/.24)
      }
      if(degrees<=35)alpha=1-ease((degrees-30)/5)
      else{
        page=preview;alpha=ease((degrees-35)/5)
        const travel=1-ease((degrees-30)/10)
        shift=sign*.18*travel
        tilt=-sign*(8+4*travel)
      }
    }else if(preview){
      page=preview
      const u=page==='UP'
      const fraction=u?(pitch-15)/(high?8:4):(-pitch-18.5)/(86/3-18.5)
      alpha=shortcut||u&&focus==='UP'?1:ease(fraction,1/3,2/3)
      tilt=u?-8:8
    }
    if(!live&&card){
      if(side)grace=5
      else if(page==='MAIN')grace-=elapsed
      if(grace<=0){card=null;anchor=null;rest=0}
    }
    side=page!=='MAIN'
    return {page,alpha,shift,tilt,relative,card,horizontalAnchorReady:anchor!==null,
      entered:!!(focus||shortcut&&preview),live:!!live}
  }
}

function maskMain(c,up,progress){
  const gradient=c.createLinearGradient(0,0,0,640)
  for(let i=0;i<=32;i++){
    const distance=up?i/32:1-i/32
    const end=.6*ease(2*distance-1,1/3,2/3)
    gradient.addColorStop(i/32,'rgba(0,0,0,'+(1+(end-1)*progress)+')')
  }
  c.save();c.globalCompositeOperation='destination-in';c.fillStyle=gradient
  c.fillRect(0,0,480,640);c.restore()
}

const demoRow={heard:{title:'试演讲解卡',text:'停稳后向右转头，查看完整讲解。向左转头，可以预览当前展厅画面。回正后，继续向前走。'}}
export function overlay(canvas){
  const c=canvas.getContext('2d')
  let heading,shortcutOrigin,readingRefPitch,downYaw
  let navigate,shortcut,last,played,previousPage,begin,main,right,mediaReady,filteredYaw,filteredPitch,origin,centred,armed
  function reset(){
    navigate=navigation();shortcut=null;last=null;played=0;previousPage=null;mediaReady=false
    heading=filteredYaw=filteredPitch=origin=null;centred=0;armed=false
    main=mainPage();right=rightPage()
    canvas.dataset.ready='false'
  }
  reset()
  function draw({venue,route,run,p,t,now,dt,walk,playing,trail,entryTime,demo=false,tick=null,device={},draft=null,media}){
    const i=Math.floor(t),row=walk?tick?.row:traceAt(run?.trace,t)
    if(device.hidden){
      reset();c.clearRect(0,0,480,640);canvas.dataset.page='MAIN'
      return {page:'MAIN',horizontalAnchorReady:false}
    }
    const includeBle=!!tick||run?.manifest?.evidence==='real_agent'||!!run?.audio_slices?.length
    if(last===null&&run&&!tick&&!demo&&!cardAt(row,includeBle)){
      const start=traceIndex(run.trace,walk?entryTime:i-1)
      for(let j=start;j>=0;j--){
        const previous=run.trace[j],stamp=previous.t_s??j
        if(walk?stamp!==Math.floor(entryTime):t-stamp>=6)break
        if(previous?.heard?.reason==='ended'||previous?.expert==='venue_info')break
        if(cardAt(previous,includeBle)){
          navigate({row:previous,yaw:p.yaw_deg,pitch:0,moving:true,dt:0,elapsed:0,includeBle})
          const g=previous.speech_progress
          played=g?.planned_s?clamp((g.played_s||0)/g.planned_s,0,1):0
          last=stamp+1
          break
        }
      }
    }
    const moving=p.running||/^(NORMAL|FAST)/.test(p.motion||p.gait)||(p.true_speed_mps??0)>.6
    mediaReady=!!media&&(media.readyState==null||media.readyState>=2)
    if(moving&&['RIGHT','LEFT'].includes(shortcut)||shortcut==='LEFT'&&!mediaReady)shortcut=null
    heading={yaw:p.yaw_deg,pitch:p.pitch_deg}
    if(shortcut){
      shortcutOrigin??=heading
      const side=shortcut==='RIGHT'||shortcut==='LEFT'
      if((shortcut!=='DOWN'&&Math.abs(angle(shortcutOrigin.yaw,heading.yaw))>=18)||
        (!side&&Math.abs(heading.pitch-shortcutOrigin.pitch)>=18))shortcut=null
    }
    const elapsed=walk?dt:last==null?0:Math.max(0,t-last)
    last=t
    const k=1-Math.exp(-Math.min(dt,.25)/.18)
    filteredYaw=filteredYaw==null?p.yaw_deg:filteredYaw+angle(filteredYaw,p.yaw_deg)*k
    filteredPitch=filteredPitch==null?p.pitch_deg:filteredPitch+(p.pitch_deg-filteredPitch)*k
    // The Studio camera starts at the route's forward heading, not world north.
    origin??={yaw:filteredYaw,pitch:filteredPitch}
    if(!armed){
      const level=Math.abs(angle(origin.yaw,filteredYaw))<=4&&Math.abs(filteredPitch-origin.pitch)<=4
      centred=level?centred+dt:0
      if(!level)origin={yaw:filteredYaw,pitch:filteredPitch}
      armed=centred>=.8
    }
    const state=navigate({row:walk&&demo?demoRow:row,yaw:filteredYaw,pitch:p.running?0:filteredPitch,
      moving,dt,elapsed,shortcut,includeBle,armed,high:origin.pitch>=12.5,media:mediaReady,expertActive:!tick||!!row?.heard})
    if(p.running){state.page='MAIN';state.alpha=.25}
    const {page,alpha,card,live,tilt,shift}=state
    const slice=!walk&&currentSlice(run,t),sample=device.sample
    const progress=row?.speech_progress
    let duration=progress?.planned_s,seconds=(progress?.played_s||0)+(walk?0:t-i)
    if(slice){seconds=t-slice.start_s;duration=slice.end_s-slice.start_s}
    if(sample){
      seconds=sample.time
      if(Number.isFinite(sample.duration)&&sample.duration>0)duration=sample.duration
    }
    if(walk&&demo)played=0
    else if(row?.heard?.ended)played=1
    else if(live)played=duration?clamp(seconds/duration,0,1):0
    else if(!walk&&!progress?.startup_pending)played=1
    if(!card&&shortcut==='RIGHT')shortcut=null
    if(page!==previousPage){
      begin=now;previousPage=page
      if(page==='RIGHT')readingRefPitch=clamp(filteredPitch,-25,25)
      if(page==='DOWN')downYaw=filteredYaw
    }
    const age=now-begin
    const spoken=card&&row?.heard?.ended?card.text.length:card&&duration?spokenAt(card.text.length,played*duration*1000,duration*1000):0
    const vertical=page==='UP'||page==='DOWN',up=page==='UP'
    canvas.dataset.page=page
    canvas.dataset.ready=String(state.horizontalAnchorReady)
    canvas.style.transformOrigin=({LEFT:'right',RIGHT:'left',UP:'bottom',DOWN:'top',MAIN:'center'})[page]
    canvas.style.transform=page==='MAIN'?'none':'perspective('+canvas.clientWidth*8+'px) translateX('+shift*100+'%) rotate'+(vertical?'X':'Y')+'('+tilt+'deg)'
    canvas.style.opacity=vertical?1:alpha
    c.setTransform(canvas.width/480,0,0,canvas.height/640,0,0)
    c.clearRect(0,0,480,640)
    c.textAlign='center';c.fillStyle=c.strokeStyle='#40FF5E'
    if(page==='MAIN'||vertical){
      const phase=main(c,{device,draft,row,demo,dt,playing,spoken,slice,walk,card,live,yaw:filteredYaw})
      canvas.dataset.phase=phase
      if(vertical)maskMain(c,up,alpha)
    }else if(page==='RIGHT'&&card){
      right(c,card,demo?card.text.length:spoken,played,filteredPitch-readingRefPitch,age,dt,sample,
        walk?device.speaking:playing&&!!duration)
    }else if(page==='LEFT')leftPage(c,media,card,demo)
    if(vertical){
      c.save()
      c.globalAlpha=up?clamp((alpha-.25)/.75,0,1):alpha
      c.translate(0,(up?-1:1)*(1-alpha)*64)
      const zone=venue.zones.find(({bounds:[l,n,r,s]})=>p.x_m>=l&&p.x_m<=r&&p.y_m>=n&&p.y_m<=s)
      if(up)upPage(c,venue,zone,route,p,t,trail,walk,age)
      else downPage(c,venue,zone,row,angle(downYaw,filteredYaw),age)
      c.restore()
    }
    return state
  }
  function look(page,report){
    if(page==='LEFT'&&!mediaReady)return report('本次讲解没有视频')
    if(['RIGHT','LEFT'].includes(page)&&canvas.dataset.ready!=='true')return report('有讲解内容且停稳后可侧看')
    shortcutOrigin=heading
    shortcut=page==='MAIN'?null:page
  }
  return {draw,reset,look}
}
