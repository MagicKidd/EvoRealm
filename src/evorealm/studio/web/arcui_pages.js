import {angle,clamp,clock} from './fpv_player.js'
import {typeset,wrap,safeSourceWidth,ease,green,field} from './arcui_math.js'
import {voiceSurface} from './arcui_voice.js'
import {trUi} from './i18n.js'

// Cleanroom procedural Canvas2D vector waveguide glyphs (filled annular paths, zero external sprite binaries).
function fillRing(c,r,thickness,a0=0,a1=Math.PI*2){
  const ri=Math.max(.5,r-thickness/2),ro=r+thickness/2
  c.beginPath()
  c.arc(0,0,ro,a0,a1)
  if(a1-a0>=Math.PI*1.999){
    c.moveTo(ri,0)
    c.arc(0,0,ri,Math.PI*2,0,true)
  }else{
    c.arc(0,0,ri,a1,a0,true)
  }
  c.fill()
}

function fillBar(c,x1,y1,x2,y2,thickness){
  const dx=x2-x1,dy=y2-y1,len=Math.hypot(dx,dy)||1
  const nx=-dy/len*(thickness/2),ny=dx/len*(thickness/2)
  c.beginPath()
  c.moveTo(x1+nx,y1+ny);c.lineTo(x2+nx,y2+ny)
  c.lineTo(x2-nx,y2-ny);c.lineTo(x1-nx,y1-ny)
  c.fill()
}

function drawOrb(c,phase,x,y,w,h,ms=0){
  const cx=x+w/2,cy=y+h/2,r=Math.min(w,h)*.34,t=ms/1000
  c.save()
  c.translate(cx,cy)
  c.fillStyle=green
  const pulse=1+.07*Math.sin(t*3.2)
  c.save()
  c.globalAlpha=phase==='ERROR'?.45:.28+.1*Math.sin(t*2.6)
  fillRing(c,r*1.24*pulse,1.6)
  c.restore()

  if(phase==='THINKING'){
    for(let i=0;i<3;i++){
      const a=t*3.6+i*(Math.PI*2/3)
      c.save()
      c.globalAlpha=.35+.22*i
      fillRing(c,r*.95,2.4,a,a+1.05)
      c.restore()
    }
    c.beginPath();c.arc(0,0,r*.24,0,Math.PI*2);c.fill()
  }else if(phase==='LISTENING'||phase==='FOLLOW_UP'){
    for(let i=0;i<2;i++){
      const p=((t*1.15+i*.5)%1)
      c.save()
      c.globalAlpha=(1-p)*.65
      fillRing(c,r*(.45+p*.85),1.8)
      c.restore()
    }
    c.beginPath();c.arc(0,0,r*.42,0,Math.PI*2);c.fill()
  }else if(phase==='CAPTURING'){
    const s=r*.86,k=r*.34
    for(const [sx,sy] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
      fillBar(c,sx*(s-k),sy*s,sx*s,sy*s,2.2)
      fillBar(c,sx*s,sy*s,sx*s,sy*(s-k),2.2)
    }
    c.globalAlpha=.65+.35*Math.sin(t*9)
    fillRing(c,r*.36,2)
    c.beginPath();c.arc(0,0,r*.14,0,Math.PI*2);c.fill()
  }else if(phase==='ERROR'){
    fillRing(c,r*.88,2.2)
    const d=r*.36
    fillBar(c,-d,-d,d,d,2.2)
    fillBar(c,d,-d,-d,d,2.2)
  }else{
    const breathe=phase==='PLAY_END_STAY'?1:1+.05*Math.sin(t*2.4)
    fillRing(c,r*.86*breathe,2.2)
    c.save()
    c.globalAlpha=.62
    c.scale(1,.46+.12*Math.sin(t*1.8))
    fillRing(c,r*.86,2)
    c.restore()
    c.beginPath();c.arc(0,0,r*.28*breathe,0,Math.PI*2);c.fill()
  }
  c.restore()
}

function drawNavRail(c,side,x,y,w,h){
  const left=side==='left'
  c.save()
  c.fillStyle=green
  for(let i=0;i<=28;i++){
    const u=i/28,curve=Math.sin(u*Math.PI)
    const rx=left?x+w*(.22+.50*curve):x+w*(.78-.50*curve)
    const ry=y+10+u*(h-20)
    c.globalAlpha=.24+.52*curve
    c.fillRect(rx-1,ry-2,2.2,4.5)
  }
  for(let i=1;i<=5;i++){
    const u=i/6,curve=Math.sin(u*Math.PI)
    const rx=left?x+w*(.22+.50*curve):x+w*(.78-.50*curve)
    const ry=y+10+u*(h-20),len=i===3?10:6
    c.globalAlpha=.45
    c.fillRect(left?rx-len-2:rx+2,ry-.7,len,1.4)
  }
  c.restore()
}

function drawBattery(c,x,y,w,h,battery,charging){
  const pct=clamp((Number(battery)||0)/100,0,1)
  c.save()
  c.fillStyle=green
  const bx=x+1.5,by=y+5,bw=w-5,bh=h-10
  c.fillRect(bx,by,bw,1.5)
  c.fillRect(bx,by+bh-1.5,bw,1.5)
  c.fillRect(bx,by,1.5,bh)
  c.fillRect(bx+bw-1.5,by,1.5,bh)
  c.fillRect(x+w-3,y+h/2-2.5,2,5)
  const fillW=Math.max(0,(w-9)*pct)
  if(fillW>0){
    c.save();c.globalAlpha=charging?.55:.88
    c.fillRect(x+3.5,y+7,fillW,h-14)
    c.restore()
  }
  if(charging){
    c.beginPath()
    c.moveTo(x+w*.52,y+3.8)
    c.lineTo(x+w*.34,y+h*.52)
    c.lineTo(x+w*.48,y+h*.52)
    c.lineTo(x+w*.40,y+h-3.8)
    c.lineTo(x+w*.62,y+h*.46)
    c.lineTo(x+w*.48,y+h*.46)
    c.lineTo(x+w*.52,y+3.8)
    c.fill()
  }
  c.restore()
}

function drawWifi(c,x,y,w,h,connected,strength){
  const cx=x+w/2,cy=y+h-4
  c.save()
  c.translate(cx,cy)
  c.fillStyle=green
  for(let ring=1;ring<=3;ring++){
    c.save()
    c.globalAlpha=connected&&strength>ring?.92:.24
    fillRing(c,ring*4.2,1.6,-Math.PI*.76,-Math.PI*.24)
    c.restore()
  }
  c.save()
  c.globalAlpha=connected&&strength>=1?.95:.28
  c.beginPath();c.arc(0,-1,1.7,0,Math.PI*2);c.fill()
  c.restore()
  if(!connected){
    fillBar(c,-w/2+3,-h+8,w/2-3,1,1.7)
  }
  c.restore()
}

// Spatial main stage: status 593..620, gap 6, speech 420..587 (70+4+3*31).
const subtitleWidth=Math.min(...[518,542,566].map(y=>safeSourceWidth(24,456,y,12.5,1)))
export function mainPage(){
  let previous,age,voice,body,lines,seen=false,reference,lastYaw,direction=0,tilt=0
  let layer,heading,titleAge=0
  return (c,{device,draft,row,demo,dt,spoken,slice,walk,playing,card,live,yaw})=>{
    const speech=walk?device.speaking:!!slice||!!row?.speech_progress?.planned_s
    const question=draft??device.said??row?.said
    const listening=draft!=null||(!walk&&question&&!speech)
    const phase=listening?(seen?'FOLLOW_UP':'LISTENING'):device.photo?'CAPTURING':
      speech?'SPEAKING':device.waiting||row?.speech_progress?.startup_pending?'THINKING':
      row?.connected===false?'ERROR':(walk?card&&row?.heard?.ended:seen)?'PLAY_END_STAY':'IDLE'
    if(previous!==phase){age=0;previous=phase;if(speech)voice=voiceSurface()}
    else if(walk||playing||!speech)age+=dt*1000
    if(speech)seen=true
    // Head-yaw perspective tilt: preserve full projected width while shifting near/far edge depth.
    if(reference==null||Math.abs(angle(lastYaw,yaw))>=45)reference=yaw
    lastYaw=yaw
    const delta=angle(reference,yaw)
    if(Math.abs(delta)>8)direction=Math.sign(delta)
    else if(direction*delta<=5)direction=0
    const target=direction*Math.min(24,6+Math.max(0,Math.abs(delta)-8))
    tilt+=(target-tilt)*ease(dt/.14)
    const turn=Math.abs(tilt)>.1
    if(turn)layer??=new OffscreenCanvas(140,140)
    const face=turn?layer.getContext('2d'):c
    if(turn){face.setTransform(2,0,0,2,0,0);face.clearRect(0,0,70,70)}
    face.save();face.translate(turn?35:240,turn?35:455)
    if(phase==='SPEAKING'&&age>=792)voice(face,device.sample?.energy??0,playing?dt:0)
    else drawOrb(face,phase,-35,-35,70,70,age)
    face.restore()
    if(turn){
      const sine=Math.sin(tilt*Math.PI/180)
      const scale=x=>140/(140+(x-35)*sine)
      const left=-35*scale(0),span=35*scale(70)-left
      const project=x=>205+((x-35)*scale(x)-left)*70/span
      for(let x=0;x<70;x++){
        const h=70*scale(x+.5)
        c.drawImage(layer,x*2,0,2,140,project(x),455-h/2,project(x+1)-project(x)+.2,h)
      }
    }
    if(row?.show_entry_name_title&&card?.title&&!demo&&!listening&&(phase==='THINKING'||speech)){
      if(heading!==card.title){heading=card.title;titleAge=0}
      titleAge+=dt*1000
      if(titleAge<4400)entryTitle(c,trUi(heading),titleAge)
    }
    if(question&&(listening||phase==='THINKING')){
      c.font='400 16px "Arial Narrow",sans-serif'
      const width=clamp(c.measureText(question).width+40,36,320)
      c.beginPath();c.roundRect(456-width,364,width,44,16)
      c.fillStyle='#0e3d1615';c.fill();c.strokeStyle='#40ff5ea0';c.lineWidth=1.5;c.stroke()
      typeset(c,question,392,16,{left:476-width,right:436,align:1,tail:true,q:0})
    }
    // The recording's full transcript must not jump ahead of actual playback.
    const text=demo?'':live&&card?card.text:row?.heard?.text||''
    const en=typeof window!=='undefined'&&window.EVOREALM_LANG==='en'
    const hint=(en?{IDLE:'Look toward any exhibit and tap the touchpad—I will guide you in real time.',
      THINKING:device.progress||'Got it—thinking for a moment...',LISTENING:'Listening—go ahead...',
      FOLLOW_UP:'Ask me anything directly—I am listening.'}:
      {IDLE:'你只需要看向展品后点击“触控板”，我就可以为你讲解展品啦！',THINKING:device.progress||'收到！让我想一想...',LISTENING:'我正在听，您请说...',
      FOLLOW_UP:'你有问题可以直接问我哦，我在听着呢~'})[phase]
    const visible=hint||(speech||!walk||phase==='PLAY_END_STAY'?text:'')
    if(visible!==body){
      body=visible
      lines=wrap(c,visible,subtitleWidth,12.5)
    }
    const cursor=!hint&&speech&&live?spoken:visible.length
    const current=lines.findLastIndex(line=>line.start<cursor)
    const first=Math.max(0,current-(hint?1:2))
    for(let i=first;i<=current;i++){
      const line=lines[i],s=line.text.slice(0,cursor-line.start)
      if(s)typeset(c,s,518+24*(i-first),12.5,{q:1,align:0})
    }
    if(phase==='FOLLOW_UP')typeset(c,en?'Follow-up ready':'继续提问',611,13,{q:0})
    else if(row?.operation_hint)typeset(c,row.operation_hint,611,13,{q:0})
    return phase
  }
}

// Right reading viewport, pitch-driven scroll controller, and 6-band voice equalizer.
export function rightPage(){
  let text,rows,offset,target,lastRow,entry,direction,gain,armed
  const levels=new Float32Array(6)
  return (c,card,spoken,played,pitch,age,dt,sample,playing)=>{
    const ink='#48F582',box={left:74,right:428,color:ink}
    if(card.text!==text){
      text=card.text;rows=wrap(c,text,354,16,.06)
      lastRow=null
    }
    const row=Math.max(0,rows.findLastIndex(line=>line.start<spoken))
    const max=Math.max(0,rows.length-17)*24,centre=clamp((row-8)*24,0,max)
    if(age===0||lastRow===null){
      offset=target=centre;entry=pitch;armed=false;direction=gain=0;levels.fill(0)
    }else if(!playing){
      target=offset
    }else if(lastRow!==row){
      const relative=row-target/24
      if(relative<0||relative>17)target=centre
      else if(relative>=10)target=Math.min(max,target+(relative>=12?48:24))
    }
    lastRow=row
    const magnitude=Math.abs(pitch)
    armed||=magnitude<=3.5||Math.sign(entry)!==Math.sign(pitch)||entry>3.5&&pitch>=entry+4
    const previous=direction
    if(!armed||magnitude<=3.5)direction=0
    else if(magnitude>=5)direction=Math.sign(pitch)
    else if(direction!==Math.sign(pitch))direction=0
    if(previous!==direction)gain=0
    if(direction>0||direction<0&&!playing){
      gain=Math.min(1,gain+dt/.1)
      const speed=magnitude<=8?(magnitude-3.5)/3:1.5+(Math.min(20,magnitude)-8)*5.5/12
      target=offset=clamp(offset-direction*speed*24*gain*dt,0,max)
    }else{
      const limit=24*Math.min(1,dt*12)
      offset+=clamp((target-offset)*(1-Math.exp(-dt/.18)),-limit,limit)
    }
    typeset(c,trUi(card.title).replace(/[\r\n]/g,' '),114,28,{...box,weight:700,align:1})
    c.save()
    c.beginPath();c.rect(70,158,362,414);c.clip()
    const first=Math.floor(offset/24)
    for(let i=first;i<Math.min(rows.length,first+18);i++){
      const {text,start,justify}=rows[i]
      typeset(c,text,179+i*24-offset,16,{...box,tracking:.06,justify,align:0,bright:spoken-start})
    }
    c.restore()
    const bands=sample?.bands
    for(let i=0;i<6;i++){
      const input=bands?.[i]||0
      levels[i]+=(input-levels[i])*(1-Math.exp(-Math.min(dt,.08)/(input>levels[i] ? .1 : .24)))
    }
    const alpha=Math.min(1,Math.max(...levels)*5)
    if(alpha){
      c.save();c.fillStyle=c.strokeStyle='#41FF5E';c.globalAlpha=alpha/2
      c.beginPath();c.roundRect(340.5,54.5,87,25,4);c.stroke()
      c.globalAlpha=alpha
      levels.forEach((v,i)=>c.fillRect(344+i*(72.5/6+1.5),77,72.5/6,-Math.round(v*40)/2))
      c.restore()
    }
    // Studio transport, outside the 17-row reading viewport.
    c.fillStyle=ink;c.fillRect(44,580,392*played,3)
  }
}

export function leftPage(c,media,card,demo){
  const en=typeof window!=='undefined'&&window.EVOREALM_LANG==='en'
  const options={left:36,right:456,align:0}
  typeset(c,trUi(card?.title),140,22,{...options,weight:800,color:green+'cc'})
  typeset(c,demo?(en?'Live Preview · Current Wearer View':'试演 · 当前展厅画面'):trUi(media.title),162,14,{...options,color:green+'99'})
  const w=444,h=Math.min(358,w*(media.videoHeight||media.height)/(media.videoWidth||media.width))
  c.save();c.translate(24,182)
  c.beginPath();c.roundRect(0,0,w,h,105);c.clip()
  // Sample source columns in the horizontal media field. Feather all four edges.
  const sw=media.videoWidth||media.width,sh=media.videoHeight||media.height
  const x=i=>w/2+(i-w/2)*field(i+24,182,.1,.8,.4,'horizontal')
  for(let i=0;i<w;i+=2)c.drawImage(media,i*sw/w,0,2*sw/w,sh,x(i),0,x(i+2)-x(i)+.5,h)
  c.globalCompositeOperation='destination-in'
  for(const [dx,dy] of [[w,0],[0,h]]){
    const fade=c.createLinearGradient(0,0,dx,dy),edge=Math.min(.5,90/(dx+dy))
    for(let i=0;i<=16;i++){
      const color='rgba(0,0,0,'+(i/16)**1.25+')'
      fade.addColorStop(i/16*edge,color);fade.addColorStop(1-i/16*edge,color)
    }
    c.fillStyle=fade;c.fillRect(0,0,w,h)
  }
  c.restore()
}

// Tall navigation slot (52% at 1% inset), 32px top padding. Studio supplies
// venue geometry in metres for the live top-down route map.
export function upPage(c,venue,zone,route,p,t,trail,walk,age){
  const mid=6.4+16+.26*640,dx=139*(1-clamp(age/320,0,1))**3
  if(age>0){
    drawNavRail(c,'left',dx,mid-93.5,42,187)
    drawNavRail(c,'right',438-dx,mid-93.5,42,187)
  }
  const {width,depth}=venue.bounds_m
  const zoom=236/Math.max(width,depth),x=240-width*zoom/2,y=mid-depth*zoom/2
  const xy=a=>[x+a.x_m*zoom,y+a.y_m*zoom]
  c.save();c.globalAlpha*=ease((age-100)/260)
  c.beginPath()
  for(const [l,n,r,s] of venue.walkable_corridors)c.rect(x+l*zoom,y+n*zoom,(r-l)*zoom,(s-n)*zoom)
  c.fillStyle='#0e3d1670';c.fill()
  c.strokeStyle='#001d0ca8';c.lineWidth=3.4;c.stroke()
  c.fillStyle=c.strokeStyle=green;c.lineWidth=1.4;c.stroke()
  const points=walk?trail||[]:route.waypoints
  c.beginPath()
  let remaining=0,last=p
  for(const a of points){
    if(!walk&&a.t_s>t){remaining+=Math.hypot(last.x_m-a.x_m,last.y_m-a.y_m);last=a}
    c.lineTo(...xy(a))
  }
  c.stroke();c.beginPath();c.arc(...xy(p),5,0,2*Math.PI);c.fill()
  c.restore()
  const en=typeof window!=='undefined'&&window.EVOREALM_LANG==='en'
  const vName=en?({pit1:'Terracotta Pit 1',asian_art_sf:'3-Gallery Museum'}[venue.venue_id]||trUi(venue.name)):venue.name
  const zName=trUi(zone?.name||vName)
  const rows=[[zName,en?'Time Left':'剩余时间',walk?'—':clock(Math.max(0,route.duration_s-t))],
    [walk?(en?'Live Walk':'实走轨迹'):vName,en?'Remaining':'剩余距离',walk?'—':Math.round(remaining)+(en?' m':' 米')]]
  rows.forEach(([name,label,value],i)=>{
    const progress=i?ease((age-320)/300):ease((age-220)/260)
    const baseline=mid-35+82*i+8*(1-progress)
    c.save();c.globalAlpha*=progress
    const lines=wrap(c,name,88,14)
    lines.slice(0,2).forEach((line,j)=>typeset(c,line.text,baseline+20*j,14,{left:18,right:108,weight:700}))
    typeset(c,label,baseline-12,13,{left:372,right:462})
    typeset(c,value,baseline+12,16,{left:372,right:462,weight:700})
    c.restore()
  })
}

export function downPage(c,venue,zone,row,yaw,age){
  const en=typeof window!=='undefined'&&window.EVOREALM_LANG==='en'
  const line=ease(age/280),sides=ease((age-120)/240),location=ease((age-220)/260)
  c.save();c.translate(0,448+28.8*(1-line));c.globalAlpha*=line
  const centre=240+115.2*clamp(yaw/36,-1,1)
  c.beginPath()
  for(let i=0;i<=112;i++)c.lineTo(16+i*4,157.04-36*Math.abs(i/56-1)**3)
  c.lineWidth=1.25;c.strokeStyle=green;c.stroke()
  const glow=c.createLinearGradient(centre-129.6,0,centre+129.6,0)
  glow.addColorStop(0,green+'00');glow.addColorStop(.5,green);glow.addColorStop(1,green+'00')
  c.strokeStyle=glow
  for(const w of [4.5,12]){c.globalAlpha*=.42;c.lineWidth=w;c.stroke()}
  c.restore()

  const date=new Date(),battery=row?.battery_percent
  const pct=Number.isFinite(battery)&&battery>=0&&battery<=100?battery+'%':''
  c.save();c.translate(0,448+10*(1-sides));c.globalAlpha*=sides
  const time=date.toTimeString().slice(0,5)
  c.font='30px sans-serif'
  const dateX=20+c.measureText(time).width
  typeset(c,time,102.4,30,{left:14,right:dateX,align:0})
  const label=en?date.toLocaleDateString('en-US',{month:'short',day:'numeric'}):(date.getMonth()+1)+'月'+date.getDate()+'日'
  typeset(c,label,88.96,12,{left:dateX,right:dateX+58,align:0})
  typeset(c,date.toLocaleDateString(en?'en-US':'zh-CN',{weekday:en?'short':'long'}),102.4,12,{left:dateX,right:dateX+58,align:0})
  c.font='16px sans-serif'
  const bx=451-c.measureText(pct).width
  if(pct){
    typeset(c,pct,102.4,16,{left:bx+10,right:466,align:1})
    drawBattery(c,bx-10,86,20,20,battery,!!row.is_charging)
  }
  if(row?.connected!=null){
    const rssi=row.wifi_rssi
    const strength=Number.isFinite(rssi)?[-100,-88,-66,-55].filter(x=>rssi>=x).length:4
    drawWifi(c,bx-36,86,20,20,!!row.connected,strength)
  }
  c.restore()
  c.save();c.translate(0,448+10*(1-location));c.globalAlpha*=location
  const half=Math.min(235.2-dateX-68,bx-46-235.2)
  const box={left:235.2-half,right:235.2+half}
  const vTitle=en?({pit1:'Terracotta Pit 1',asian_art_sf:'3-Gallery Museum'}[venue.venue_id]||trUi(venue.name)):venue.name
  const zTitle=zone?.name&&zone.name!==venue.name?trUi(zone.name):null
  typeset(c,vTitle,zTitle?88.4:102.4,18,{...box,weight:800,color:green+'eb'})
  if(zTitle)typeset(c,zTitle,108.4,14,{...box,color:green+'ad'})
  c.restore()
}

// Only a first-recognition title explicitly marked for display participates.
function entryTitle(c,title,age){
  const enter=ease(age/2400),exit=ease((age-3400)/1000)
  const alpha=clamp((enter-.74)/.26,0,1)*(1-exit)
  c.save();c.globalAlpha=alpha
  typeset(c,title,326,22,{left:30,right:450,weight:700,q:1})
  c.fillStyle=green;c.font='700 22px sans-serif'
  const width=Math.min(420,c.measureText(title).width)
  c.fillRect(240-width/2,337,width*(1-exit),1.5)
  if(alpha<1){
    for(let i=0;i<220;i++){
      const x=(i/220-.5)*width,travel=1-enter+exit
      c.globalAlpha=(1-alpha)*(1-travel)*.85
      c.fillRect(240+x+180*travel*Math.cos(i*17),337+220*travel*Math.sin(i*13),1.5,1.5)
    }
  }
  c.restore()
}
