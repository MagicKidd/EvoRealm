import './tour_sim_redlines.mjs'
import {periodicNoise} from '../src/evorealm/studio/web/acoustics.js'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {walkable,connected,slide,collision} from '../src/evorealm/studio/web/collision.js'
import {field,glyph,navigation,cardAt,overlay} from '../src/evorealm/studio/web/arcui_overlay.js'
import {crowds,scene} from '../src/evorealm/studio/web/scene_builder.js'
import {meshKit} from '../src/evorealm/studio/web/mesh_kit.js'
import {generateRoute,styles} from '../src/evorealm/studio/web/route_generator.js'
import {autopilot,pathFor,hardwareRenderer,unsupported} from '../src/evorealm/studio/web/autopilot.js'
import {batchReason,photoPackChoices} from '../src/evorealm/studio/web/batch.js'
import {editor} from '../src/evorealm/studio/web/route_editor.js'
import {createReplay,replayEvents} from '../src/evorealm/studio/web/replay.js'
import {activity,tourControl,directorLabel,photoLabel} from '../src/evorealm/studio/web/activity.js'
import {receipt,coldSilence,silenceAlarm,capsuleLabel,poseChanged} from '../src/evorealm/studio/web/live.js'
import {walkMeter,floorMap,miniMap,evidence,showHUD,buildExaminerSummary} from '../src/evorealm/studio/web/hud_pip.js'
import {visibleAnchors} from '../src/evorealm/studio/web/virtual_camera.js'
import {titles} from '../src/evorealm/studio/web/card_titles.js'

import {spectrum} from '../src/evorealm/studio/web/arcui_spectrum.js'
import {pose,traceAt} from '../src/evorealm/studio/web/fpv_player.js'
import {spokenAt} from '../src/evorealm/studio/web/arcui_math.js'
const read=f=>JSON.parse(readFileSync(f))
const site=id=>read('src/evorealm/venues/'+id+'/venue.json')
const pit=site('pit1'),gallery=site('asian_art_sf')
const at=(x_m,y_m)=>({x_m,y_m})
assert.equal(walkable(pit,243.44,33),false)
for(const x of [-27.55,.44,288.55])assert.ok(walkable(pit,x,36))
for(const [x,y] of [[-27.56,36],[288.56,36],[-2,16.44],[265,55.56],[-.4,24],[261.4,49]])
  assert.equal(walkable(pit,x,y),false)
for(const path of [
  [[280,36],[261,36],[256,32.3],[253,32.3],[248,32.3],[248,36]],
  [[280,36],[261,36],[256,36],[253,36],[248,36]],
  [[11.5,36],[8,36],[4,36],[0,36],[-20,36]],
  [[280,36],[248,36]],[[11.5,36],[-20,36]],
]){
  const points=path.map(([x,y])=>at(x,y))
  points.slice(1).forEach((b,i)=>assert.ok(connected(pit,points[i],b)&&connected(pit,b,points[i])))
}
for(const y of [31,33,39,41])assert.equal(connected(pit,at(-1,y),at(1,y)),false)
for(const y of [30.5,41])assert.equal(connected(pit,at(262,y),at(260.65,y)),false)
assert.equal(connected(pit,at(249,36),at(258,36)),true)
assert.equal(connected(pit,at(244,36),at(4,36)),false)
assert.equal(connected(pit,at(225,2.5),at(248,2.5)),true)
assert.equal(connected(gallery,at(8,10),at(55,10)),true)
assert.equal(connected(gallery,at(8,7.3),at(55,7.3)),false)
// The second chord used to cut the circle and leave the player stuck.
for(const [venue,x,y,dx,dy,edge] of [
  [pit,243.45,4.8,-.04,0,243],
  [pit,243.36,4.73,-.089,0,243], // exact contact at 1.78 m/s and 50 ms
  [gallery,19.55,7.2,.04,0,20],
  [gallery,40.65,12.8,-.04,-.01,40.2],
]){
  const p=at(x,y)
  for(let i=0;i<20;i++){
    const last={...p}
    assert.ok(slide(venue,p,p.x_m+dx,p.y_m+dy),'stuck on frame '+(i+1))
    assert.ok((p.x_m-last.x_m)*dx>0)
    assert.ok(walkable(venue,p.x_m,p.y_m)&&connected(venue,last,p))
  }
  assert.ok((p.x_m-edge)*dx>0)
}
// Isolate the physical cases from the narrower authoring corridor.
const open={...gallery,walkable_corridors:[[0,0,60,20]]}
assert.equal(connected(open,at(8,4),at(12,4)),false)
for(const {x_m:x,y_m:y} of gallery.scene_3d.landmarks){
  const p=at(x,y+2)
  for(let i=0;i<20;i++)slide(open,p,x,p.y_m-.15)
  assert.ok(Math.abs(p.y_m-y-1.125)<1e-8)
}
for(const [venue,p] of [[pit,at(244,36)],[pit,at(248,2.5)],[pit,at(10.5,69.5)],[gallery,at(20,7.6)],[open,at(10,6)]]){
  const agents=[p,at(134,33),at(10,4),at(2,7)].map(a=>({...a,count:12,radius_m:2}))
  for(let i=0;i<36;i++){
    const camera={...p,yaw_deg:10*i,crowd_density:1,note:'crowd_wall'}
    const {dots}=crowds(venue,camera,i/20,agents,24)
    assert.ok(dots.length>0)
    for(const [j,[x,y]] of dots.entries()){
      assert.ok(walkable(venue,x,y))
      assert.ok(Math.hypot(x-p.x_m,y-p.y_m)>=.78)
      for(const [u,v] of dots.slice(0,j))assert.ok(Math.hypot(x-u,y-v)>=.62)
    }
  }
}
assert.ok(Math.abs(field(120,320)-field(240,440))<1e-6)
assert.equal(field(240,320),1)
assert.equal(field(0,320),1.4)
assert.equal(field(0,320,.1),1.04)
assert.ok(Math.abs(field(120,320)-(2-Math.sqrt(.84)))<1e-9)
assert.equal(field(240,640,1,.8,.4,'ellipse'),field(120,320))
assert.deepEqual([0,33,34,67,68,102,110].map(ms=>spokenAt(7,ms,102)),[0,0,2,2,4,7,7])
for(const x of [50,120,240,330,411]){
  const g=glyph(x,489.6,12.5,10)
  assert.equal(g.y,489.6);assert.equal(g.rotation,0)
  assert.ok(Math.abs(g.size/12.5-g.advance/10)<1e-9)
  assert.ok(Math.abs(g.x+glyph(480-x,489.6,12.5,10).x-480)<1e-6)
}
const analyse=spectrum(48000)
assert.deepEqual(analyse(new Float32Array(2048),0),[0,0,0,0,0,0])
for(const [band,hz] of [120,250,500,1000,2000,4000].entries()){
  const pcm=Float32Array.from({length:2048},(_,i)=>.12*Math.sin(2*Math.PI*i*hz/48000))
  const bins=analyse(pcm,.12/Math.sqrt(2))
  assert.equal(bins.indexOf(Math.max(...bins)),band)
}
const row={heard:{source:'导览',text:'正文'}}
assert.equal(cardAt(row).title,'')
assert.equal(cardAt({...row,expert:'venue_info'}),null)
for(const pitch of [24,-30]){
  const advance=navigation()
  const tick=(elapsed,pitch,row)=>advance({row,yaw:0,pitch,moving:false,dt:.5,elapsed})
  tick(0,0,row)
  tick(4,0,null)
  assert.equal(tick(2,pitch,null).page,pitch>0?'UP':'DOWN')
  tick(.1,0,null)
  assert.equal(tick(4.99,0,null).card.text,'正文')
  assert.equal(tick(.02,0,null).card,null)
}
const gates=navigation()
const tilt=(pitch,dt=.016)=>gates({row,pitch,yaw:0,dt,elapsed:dt,moving:true})
// Directional HUD policy: preview and committed focus are distinct.
assert.equal(tilt(-19).page,'MAIN')
assert.equal(tilt(-19.01).page,'DOWN')
assert.equal(tilt(-18.1).page,'DOWN')
assert.equal(tilt(-18).page,'MAIN')
assert.equal(tilt(-23,.479).entered,false)
assert.equal(tilt(-22,.1).entered,false)
assert.equal(tilt(-23,.479).entered,false)
assert.equal(tilt(-23,.001).entered,true)
assert.equal(tilt(-16,.179).entered,true)
assert.equal(tilt(-16,.001).page,'MAIN')
assert.equal(tilt(16).page,'UP')
assert.equal(tilt(15).page,'UP')
assert.equal(tilt(14.5).page,'MAIN')
const horizontal=navigation()
const turn=(yaw,dt=.016)=>horizontal({row,pitch:0,yaw,dt,elapsed:dt,moving:false})
turn(0,.4)
// FastOutSlowIn cubic(.4,0,.2,1). 40 degrees fully reveals the page but
// the standard 480ms dwell has still only accumulated 48ms.
for(const [yaw,page,alpha] of [[29.99,'MAIN',1],[30.01,'MAIN',.999991637],[32.5,'MAIN',.224438689],
  [35,'MAIN',0],[37.5,'RIGHT',.775561311],[40,'RIGHT',1]]){
  const result=turn(yaw)
  assert.equal(result.page,page)
  assert.ok(Math.abs(result.alpha-alpha)<1e-6)
  assert.equal(result.entered,false)
}
assert.equal(turn(40,.431).entered,false)
assert.equal(turn(40,.001).entered,true)
assert.equal(turn(28).entered,true)
assert.equal(turn(26.25,.179).entered,true)
assert.equal(turn(26.25,.001).page,'MAIN')
assert.equal(turn(38,.479).entered,false)
assert.equal(turn(38,.001).entered,true)
turn(0,.18)
assert.equal(turn(33,.999).entered,false)
assert.equal(turn(33,.001).entered,true)
assert.equal(turn(33,.24).alpha,1)
const left=navigation()
const withMedia=(yaw,pitch,media)=>left({row,yaw,pitch,media,dt:.5,elapsed:.5})
withMedia(0,0,true)
assert.equal(withMedia(-42,24,true).page,'LEFT')
assert.equal(withMedia(-42,24,false).page,'UP')
const nav=navigation(),step=extra=>nav({row,yaw:0,pitch:0,dt:.5,elapsed:.5,...extra})
assert.equal(step({}).page,'MAIN')
assert.equal(step({yaw:-43}).page,'MAIN')
assert.equal(step({yaw:42}).page,'RIGHT')
assert.equal(step({yaw:42,row:null,elapsed:7}).page,'RIGHT')
assert.equal(step({row:null}).card.text,'正文')
assert.equal(step({row:null,elapsed:4.9}).card.text,'正文')
assert.equal(step({row:null,elapsed:.11}).card,null)
step({})
assert.equal(step({yaw:42}).page,'RIGHT')
const motion=step({moving:true,yaw:42})
assert.equal(motion.page,'MAIN');assert.equal(motion.horizontalAnchorReady,false)
assert.equal(step({moving:true,pitch:19}).page,'UP')
assert.equal(step({moving:true,pitch:-29}).page,'DOWN')
assert.equal(step({yaw:90,dt:.1}).horizontalAnchorReady,false)
assert.equal(step({yaw:90}).page,'MAIN')
assert.equal(step({yaw:132}).page,'RIGHT')
assert.equal(step({yaw:132,expertActive:false}).page,'MAIN')

// Drive the actual shortcut handler and observe the drawn glyphs.
global.Image=class {}
const glyphs=[],strokes=[]
const ctx={
  measureText(s){return {width:parseFloat(this.font.split(' ')[1])*Array.from(s).length}},
  clearRect(){glyphs.length=strokes.length=0},
  fillText(ch,x,y){glyphs.push({ch,x,y,size:parseFloat(this.font.split(' ')[1]),color:this.fillStyle})},
  stroke(){strokes.push([this.strokeStyle,this.lineWidth])},
  save(){},restore(){},clip(){},scale(){},translate(){},roundRect(){},createLinearGradient(){return {addColorStop(){}}},
  drawImage(){},strokeText(){},fillRect(){},setTransform(){},beginPath(){},arc(){},fill(){},rect(){},moveTo(){},lineTo(){}
}
global.OffscreenCanvas=class {getContext(){return {...ctx,clearRect(){}}}}
const canvas={clientWidth:480,width:480,height:640,dataset:{},style:{},getContext:()=>ctx}
const screen=overlay(canvas)
const frame={venue:pit,route:{waypoints:[at(244,36)]},p:{...at(244,36),pitch_deg:0,yaw_deg:0},
  run:{trace:[row]},t:0,dt:.5,now:0,playing:false}
const render=extra=>screen.draw({...frame,...extra})
screen.look('DOWN')
for(const yaw_deg of [0,30,-30])assert.equal(render({p:{...frame.p,yaw_deg}}).page,'DOWN')
assert.equal(render({p:{...frame.p,pitch_deg:18}}).page,'MAIN')
screen.reset()
render()
screen.look('RIGHT')
for(const pitch_deg of [20,-20])assert.equal(render({p:{...frame.p,pitch_deg}}).page,'RIGHT')
assert.equal(render({p:{...frame.p,yaw_deg:18}}).page,'MAIN')
screen.reset()
render()
screen.look('UP')
assert.equal(render().page,'UP')
assert.deepEqual(strokes,[['#001d0ca8',3.4],['#40FF5E',1.4],['#40FF5E',1.4]])
let message
screen.look('LEFT',text=>message=text)
assert.match(message,/没有视频/)
assert.equal(render().page,'UP')
screen.look('MAIN')
assert.equal(render().page,'MAIN')
assert.equal(render({p:{...frame.p,pitch_deg:-26}}).page,'DOWN')
screen.reset()
render()
screen.look('RIGHT')
for(const length of [256,302]){
  const speak={heard:{source:'导览',text:'俑'.repeat(length)},speech_progress:{played_s:1,planned_s:2}}
  assert.equal(render({run:{trace:[speak]}}).page,'RIGHT')
  assert.equal(glyphs.length,length)
  assert.equal(glyphs.filter(g=>g.color==='#48F58268').length,length/2)
  assert.equal(glyphs.filter(g=>g.color==='#48F582').length,length/2)
  assert.ok(glyphs.every(g=>g.y+g.size*.4<572&&g.x<428))
  assert.equal(glyphs[0].y,179)
  assert.equal(glyphs[20].y,203)
  for(const [i,g] of glyphs.entries())if(!i||g.y!==glyphs[i-1].y)
    assert.ok(Math.abs(g.x-g.size/2-74)<1e-6)
}
screen.reset()
const demo={walk:true,run:null,demo:true,dt:6}
assert.ok(render(demo).horizontalAnchorReady)
const faceRight={...demo,p:{...frame.p,yaw_deg:41},dt:.25}
assert.equal(render(faceRight).page,'MAIN')
assert.equal(render(faceRight).page,'RIGHT')
screen.reset()
assert.equal(render({run:null}).card,null)
assert.equal(canvas.dataset.phase,'IDLE')
const deviceFrame={walk:true,run:null,tick:{row:{connected:true}}}
render({...deviceFrame,draft:'头'.repeat(40)+'尾'})
assert.equal(canvas.dataset.phase,'LISTENING')
assert.ok(glyphs.some(g=>g.ch==='…')&&glyphs.some(g=>g.ch==='尾'))
render({...deviceFrame,device:{waiting:true,said:'刚才说了什么'}})
assert.equal(canvas.dataset.phase,'THINKING')
render({...deviceFrame,tick:{row},device:{speaking:true}})
assert.equal(canvas.dataset.phase,'SPEAKING')
screen.look('RIGHT')
assert.equal(render({...deviceFrame,tick:{row}}).page,'RIGHT')
const cleared=render(deviceFrame)
assert.equal(cleared.card,null)
assert.equal(cleared.page,'MAIN')
render({...deviceFrame,draft:'请继续'})
assert.equal(canvas.dataset.phase,'FOLLOW_UP')
render({...deviceFrame,device:{hidden:true}})
assert.equal(glyphs.length,0)
assert.equal(canvas.dataset.ready,'false')
// A real playback ends while reading from the east platform, facing down 14°.
screen.reset()
const transcript=Array.from({length:600},(_,i)=>String.fromCharCode(0x4e00+i)).join('')
const say=text=>({connected:true,heard:{text},speech_progress:{played_s:9,planned_s:9}})
let fft=0
const sample={get bands(){fft++;return []},time:9,duration:9}
const short=say(transcript.slice(0,80))
render({...deviceFrame,tick:{row:short},device:{speaking:true,sample}})
assert.equal(glyphs.map(g=>g.ch).join(''),short.heard.text)
assert.equal(fft,0)
const reading=say(transcript)
let ms=0
const readAt=(pitch_deg=-14)=>render({...deviceFrame,tick:{row:reading},device:reading.heard.ended?{}:{speaking:true,sample},
  p:{...frame.p,pitch_deg},dt:.1,now:ms+=100})
screen.reset()
for(let i=0;i<10;i++)readAt()
screen.look('RIGHT')
assert.equal(readAt().page,'RIGHT')
assert.equal(fft,1)
const position=()=>transcript.indexOf(glyphs[0].ch)/20*24+179-glyphs[0].y
const startOffset=position()
for(let i=0;i<15;i++)readAt(-8)
assert.ok(position()<startOffset-10)
reading.heard.ended=true
reading.speech_progress=null
for(let i=0;i<10;i++)readAt()
const settled=position()
for(let i=0;i<65;i++)assert.equal(readAt().page,'RIGHT')
assert.equal(position(),settled)
for(let i=0;i<15;i++)readAt(-20)
assert.ok(position()>settled+10)

// A late jump in the spoken cursor must not drag a reader back to the end.
screen.reset()
reading.heard.ended=false
sample.time=.85*sample.duration
for(let i=0;i<10;i++)readAt()
screen.look('RIGHT')
readAt()
assert.ok(position()>0)
for(let i=0;i<30;i++)assert.equal(readAt(6).page,'RIGHT')
for(let i=0;i<10;i++)readAt()
assert.equal(position(),0)
reading.heard.ended=true
for(let i=0;i<12;i++){
  assert.equal(readAt().page,'RIGHT')
  assert.equal(position(),0)
}
screen.look('MAIN')
assert.ok(readAt().card)
assert.equal(canvas.dataset.phase,'PLAY_END_STAY')
for(let i=0;i<51;i++)readAt()
assert.equal(readAt().card,null)
assert.equal(canvas.dataset.phase,'IDLE')
screen.reset()
render({...deviceFrame,tick:{row:short},device:{speaking:true}})
screen.look('RIGHT')
assert.equal(render({...deviceFrame,tick:{row:short}}).page,'RIGHT')
assert.equal(render({...deviceFrame,device:{hidden:true}}).page,'MAIN')
assert.equal(canvas.dataset.ready,'false')
assert.equal(glyphs.length,0)
const sparse=[{...short,t_s:0},{...say('下一段'),t_s:4}]
assert.equal(traceAt(sparse,2),undefined)
assert.equal(traceAt(sparse,4.2),sparse[1])
assert.equal(render({run:{trace:sparse},t:4}).card.text,'下一段')
screen.look('UP')
assert.equal(render().page,'UP')
assert.equal(render({p:{...frame.p,yaw_deg:18}}).page,'MAIN')
render({...deviceFrame,p:{...frame.p,running:true}})
assert.equal(canvas.style.opacity,.25)
assert.ok(glyphs.length>0)
delete global.Image
delete global.OffscreenCanvas

// Feed the real editor two half-second legs at a pit corner. The direct
// one-second chord crosses the safety radius even though both legs are legal.
const listeners={},controls=new Map()
global.window={addEventListener:(type,fn)=>listeners[type]=fn}
global.Option=class {}
let dialog=false
global.document={body:{hasAttribute:()=>false},querySelector:selector=>selector==='dialog[open]'&&dialog,getElementById:id=>{
  if(!controls.has(id))controls.set(id,{value:'',hidden:id!=='ask',querySelector:()=>({}),close(){},selectedIndex:1,blur(){document.activeElement=null},replaceChildren(){}})
  return controls.get(id)
}}
let recorded
const messages=[]
const edit=editor(msg=>{
  assert.match(msg,/已记录提问|已注入停留|已记录 (拍照|断连|简短点|后面讲详细点|安静|继续讲吧)/)
  messages.push(msg)
},spec=>recorded=spec)
edit.load(pit,null)
const event=controls.get('event')
for(const value of ['user_question','network_disconnect','photo_capture','detour_outside','crowd_shuffle','turn_head']){
  event.value=value
  event.onchange()
  assert.equal(controls.get('questionFields').hidden,value!=='user_question')
  assert.equal(controls.get('durationField').hidden,!['network_disconnect','crowd_shuffle','detour_outside'].includes(value))
}
for(const dwell of [0,30,120]){
  edit.walk(true,{...at(243.45,5.15),yaw_deg:270,pitch_deg:0})
  controls.get('record').onclick()
  for(const code of ['KeyW','KeyA']){
    listeners.keydown({code})
    for(let j=0;j<5;j++)edit.step(.1)
    listeners.keyup({code})
  }
  if(dwell){
    listeners.keydown({code:'KeyT',shiftKey:dwell===120})
    listeners.keyup({code:'KeyT'})
  }
  controls.get('record').onclick()
  assert.ok(recorded.waypoints.length>=3)
  assert.equal(connected(pit,recorded.waypoints[0],recorded.waypoints.at(-1)),false)
  recorded.waypoints.forEach((p,i,a)=>assert.ok(!i||connected(pit,a[i-1],p)))
  if(dwell){
    const start=recorded.waypoints.find(p=>p.x_m===recorded.waypoints.at(-1).x_m)
    assert.equal(recorded.duration_s-start.t_s,dwell+1)
  }
}

// Along the east railing, only the tangential component survives.
edit.walk(true,{...at(243.45,33),yaw_deg:150,pitch_deg:0})
controls.get('pace').selectedIndex=1
listeners.keydown({code:'KeyW'})
const sliding=edit.step(.1)
assert.ok(Math.abs(sliding.true_speed_mps-Math.hypot(sliding.x_m-243.45,sliding.y_m-33)/.1)<1e-9)
assert.equal(sliding.gait,'SLOW_WALK')
assert.ok(sliding.true_speed_mps>0&&sliding.true_speed_mps<.85)
listeners.keydown({code:'ShiftLeft'})
const sprintSlide=edit.step(.1)
assert.equal(sprintSlide.running,false)
assert.equal(sprintSlide.gait,'NORMAL_WALK')
listeners.keyup({code:'ShiftLeft'})
listeners.keyup({code:'KeyW'})
assert.ok(poseChanged({gait:'NORMAL_WALK',moving:true},edit.step(.1)))
assert.ok(poseChanged({gait:'STOPPED',moving:true},{gait:'STOPPED',true_speed_mps:0}))
assert.ok(!poseChanged({gait:'STOPPED',moving:false},edit.step(.1)))

// Stop on the very first diagonal frame. Both axis legs can be safe while
// the recorded straight segment would pass within 45 cm of the corner.
edit.walk(true,{...at(243.32,4.68),yaw_deg:54,pitch_deg:0})
controls.get('pace').selectedIndex=2
controls.get('record').onclick()
listeners.keydown({code:'KeyW'})
const diagonal=edit.step(.1)
listeners.keyup({code:'KeyW'})
controls.get('record').onclick()
assert.ok(diagonal.x_m>243.32&&diagonal.y_m>4.68)
assert.ok(connected(pit,at(243.32,4.68),diagonal))
assert.ok(recorded.waypoints.length>=2)
recorded.waypoints.forEach((p,i,a)=>assert.ok(!i||connected(pit,a[i-1],p)))

edit.walk(true,{...at(244,36),yaw_deg:180,pitch_deg:0})
controls.get('record').onclick()
const press=(code,props={})=>listeners.keydown({code,preventDefault(){},...props})
const release=code=>listeners.keyup({code})
press('KeyW')
dialog=true
listeners.focusin()
assert.equal(edit.step(.1).x_m,244)
release('KeyW');press('ArrowLeft')
dialog=false
for(const tagName of ['INPUT','TEXTAREA']){
  document.activeElement={tagName,matches:()=>true}
  press('KeyW');press('KeyE')
}
document.activeElement=null
press('KeyQ',{isComposing:true})
assert.equal(edit.step(.1).yaw_deg,180)
assert.equal(edit.step(.1).x_m,244)
const focus={tagName:'SELECT',matches:()=>false,blur(){document.activeElement=null}}
Object.assign(controls.get('pace'),focus)
document.activeElement=focus
controls.get('pace').onchange()
assert.equal(document.activeElement,null)
document.activeElement=focus
let prevented=false
press('ArrowDown',{repeat:true,preventDefault(){prevented=true}})
assert.ok(prevented&&!document.activeElement)
prevented=false
document.activeElement=focus
press('KeyS',{preventDefault(){prevented=true}})
assert.ok(prevented&&!document.activeElement)
assert.ok(edit.step(.05).x_m>244)
release('KeyS')
press('KeyQ')
assert.ok(Math.abs(edit.step(.05).yaw_deg-175.6)<1e-9)
release('KeyQ')
assert.ok(!controls.get('ask').hidden&&!document.activeElement)
press('KeyE')
assert.equal(edit.step(.05).yaw_deg,180)
release('KeyE')
const input=controls.get('utterance')
input.focus=()=>document.activeElement={tagName:'INPUT',matches:()=>true}
input.blur=()=>document.activeElement=null
press('KeyV')
assert.ok(!controls.get('ask').hidden&&document.activeElement?.tagName==='INPUT')
input.onkeydown({code:'Escape',isComposing:true})
assert.ok(!controls.get('ask').hidden&&document.activeElement?.tagName==='INPUT')
input.onkeydown({code:'Escape'})
assert.ok(!controls.get('ask').hidden&&!document.activeElement)
press('KeyV')
assert.ok(!controls.get('ask').hidden&&document.activeElement?.tagName==='INPUT')
input.value='哪里能看见过洞？'
controls.get('ask').onsubmit({preventDefault(){}})
controls.get('record').onclick()
assert.equal(recorded.events.length,1)
assert.equal(recorded.events[0].text,'哪里能看见过洞？')
assert.equal(input.value,'')
assert.match(messages.at(-1),/已记录提问/)
assert.ok(controls.get('markers').hidden)
const pace=controls.get('pace')
const tap=code=>{press(code);release(code)}
for(const [index,speed] of [[0,.45],[1,.70],[2,1.20]]){
  pace.selectedIndex=index
  for(const code of ['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown']){
    press(code)
    assert.ok(Math.abs(edit.step(.05).true_speed_mps-speed)<1e-10)
    press('ShiftLeft')
    const running=edit.step(.05)
    assert.ok(running.running)
    assert.ok(Math.abs(running.true_speed_mps-1.78)<1e-10)
    release('ShiftLeft')
    assert.ok(Math.abs(edit.step(.05).true_speed_mps-speed)<1e-10)
    assert.equal(pace.selectedIndex,index)
    release(code)
    assert.equal(edit.step(.05).gait,'STOPPED')
  }
}
tap('KeyC');tap('KeyC');tap('KeyC')
assert.equal(pace.selectedIndex,0)
press('ShiftRight');press('KeyW')
assert.ok(Math.abs(edit.step(.05).true_speed_mps-1.78)<1e-10)
release('KeyW');release('ShiftRight')
assert.equal(pace.selectedIndex,0)
for(const code of ['Digit4','KeyX','KeyT','KeyC','KeyP']){
  document.activeElement=focus
  prevented=false
  press(code,{preventDefault(){prevented=true}})
  assert.ok(prevented&&!document.activeElement)
  release(code)
}
const meter=walkMeter()
const still={...at(248,36),yaw_deg:359,pitch_deg:0,true_speed_mps:0,gait:'STOPPED'}
meter(still,0)
assert.ok(meter(still,.31).sample.sensor.capture_stable)
const moving=meter({...still,x_m:248.178,yaw_deg:1,true_speed_mps:1.78,gait:'FAST_WALK'},.41)
assert.ok(Math.abs(moving.distance-.178)<1e-6)
assert.ok(Math.abs(moving.sample.sensor.gyro_peak-Math.PI/9)<1e-6)
assert.ok(moving.sample.sensor.rms>0&&moving.sample.device_engine.movement_evidence)
assert.equal(moving.sample.sensor.capture_stable,false)
assert.equal(meter(still,61).series.length,1)
assert.ok(visibleAnchors(pit,{...still,yaw_deg:180}).some(mark=>mark.label==='阵列前锋'))
assert.equal(visibleAnchors(pit,{...still,yaw_deg:0}).length,0)
const paths=[]
const paint={clearRect(){},arc(){},beginPath(){},moveTo(){},lineTo(){},fillRect(){},fill(){},
  stroke(){paths.push(this.strokeStyle)}}
const liveMap={width:600,height:214,getContext:()=>paint}
const mapTransform=floorMap(liveMap,pit)
for(const x of [-20,274]){
  const point=mapTransform.xy(x,36)
  assert.ok(point[0]>0&&point[0]<liveMap.width)
  assert.ok(Math.abs(mapTransform.world(...point)[0]-x)<1e-8)
}
const trail={waypoints:[still,{...still,x_m:245},{...still,x_m:246}]}
miniMap(pit,null,still,Infinity,[],58,trail,liveMap,[still,at(244,10)])
assert.equal(paths.length,2)
assert.notEqual(paths[0],paths[1])
paths.length=0
miniMap(pit,null,still,Infinity,[],58,trail,liveMap)
assert.equal(paths.length,1)
// Compare mouse and keyboard recordings including both dwell lengths.
function markers(mouse){
  edit.walk(true,{...at(244,36),yaw_deg:180,pitch_deg:0})
  controls.get('record').onclick()
  const bar=controls.get('markers')
  assert.ok(!bar.hidden&&controls.get('runDraft').disabled)
  for(const key of ['KeyV','KeyP','KeyT','KeyX','Digit1','Digit2','Digit3','Digit4','Shift+KeyT']){
    const long=key==='Shift+KeyT',code=long?'KeyT':key
    if(mouse)bar.onclick({target:{blur(){document.activeElement=null},dataset:long?{code,long:''}:{code}}})
    else{press(code,{shiftKey:long});release(code)}
    if(code==='KeyV'){
      assert.ok(!controls.get('ask').hidden&&document.activeElement?.tagName==='INPUT')
      input.value='哪里可以看到陶俑？'
      controls.get('ask').onsubmit({preventDefault(){}})
    }
    for(let i=0;i<11;i++)edit.step(.1)
  }
  controls.get('record').onclick()
  assert.ok(bar.hidden&&!controls.get('runDraft').disabled)
  assert.ok(recorded.duration_s>=159)
  assert.deepEqual(recorded.events.map(e=>e.kind),['user_question','photo_capture','network_disconnect',
    'user_command','user_command','user_command','user_command'])
  assert.deepEqual(recorded.events.slice(-4).map(e=>e.text),['简短点','后面讲详细点','安静','继续讲吧'])
  return recorded.events
}
assert.deepEqual(markers(true),markers(false))

{
  const suite=['qa_burst_20min','surge_50min','westexit_45min'].map(name=>
    read('src/evorealm/venues/pit1/routes/pit1_reg_'+name+'.json'))
  assert.deepEqual(suite.map(r=>r.duration_s),[1200,3000,3060])
  for(const r of suite){
    assert.equal(r.task_profile.regression_suite,'s22')
    assert.ok(Number.isSafeInteger(r.task_profile.head_seed))
    pathFor(pit,r,true)
    for(const [i,p] of r.waypoints.slice(1).entries()){
      const prev=r.waypoints[i]
      assert.ok(connected(pit,prev,p))
      assert.ok(Math.hypot(p.x_m-prev.x_m,p.y_m-prev.y_m)/(p.t_s-prev.t_s)<=1.65)
    }
    assert.ok(r.events.every((e,i)=>e.t_s<r.duration_s&&(!i||e.t_s>r.events[i-1].t_s)))
  }
  const [burst,surge,west]=suite
  assert.deepEqual(suite.map(r=>r.events.filter(e=>e.with_photo).length),[4,2,0])
  assert.deepEqual(suite.map(r=>r.events.filter(e=>e.kind==='ambient_bleed').length),[2,3,0])
  assert.deepEqual(burst.events.filter((e,i,a)=>a[i+1]?.t_s-e.t_s===2).map(e=>!!e.with_photo),[false,true])
  for(const e of burst.events.filter(e=>e.with_photo)){
    const i=burst.waypoints.findLastIndex(p=>p.t_s<=e.t_s)
    assert.ok(burst.waypoints[i+1].t_s-burst.waypoints[i].t_s>=40)
  }
  const frozen=generateRoute(pit,'surge50',202602)
  assert.deepEqual(surge.waypoints,frozen.waypoints)
  assert.deepEqual(surge.crowd_agents,frozen.crowd_agents)
  assert.ok(pose(west,1320).x_m<0&&pose(west,1500).x_m>8)
  assert.equal(west.task_profile.start_command,'开始导览45分钟')
  const resume=west.events.find(e=>e.kind==='user_command'&&e.text==='继续导览')
  assert.equal(resume.t_s,1455)
  assert.ok(pose(west,resume.t_s).x_m>8)
  assert.equal(periodicNoise('peak',60,()=>0,true),undefined)
  assert.equal(periodicNoise('peak',60,()=>0).type,'ambient_asr_bleed')

  let t=0
  const from=burst.waypoints[0],events=[{kind:'ambient_bleed',fragment_id:'b6',after_speech_s:10,t_s:1},
    {kind:'user_question',text:'军阵',asr_profile:'heavy',with_photo:true,photo_tag:'backlit',t_s:3},{kind:'network_disconnect',min_remaining_s:12,t_s:4}]
  const calls=[],state={online:true,location:true,stable:true,speechSeconds:9,tourPlaying:true,tourRemaining:9}
  const pilot=autopilot({venue:pit,route:{...burst,events},player:{...from},path:pathFor(pit,burst,false),
    config:{commandless_start:true},now:()=>t,read:()=>state,step(){},progress(){},dispatch:e=>{calls.push(e);return true}})
  const advance=n=>{for(let i=0;i<n;i++){t+=.1;pilot.advance()}}
  advance(23)
  assert.equal(calls.length,0)
  state.speechSeconds=10
  advance(2)
  assert.deepEqual(calls[0],{...events[0],scripted:true,key:'pilot:0'})
  pilot.receive({type:'sent',key:'pilot:0'})
  assert.equal(pilot.ledger[0].status,'pending')
  pilot.receive({type:'acoustic',event:{scripted:true,key:'pilot:0',status:'sent',requestId:'bleed'}})
  assert.equal(pilot.ledger[0].status,'executed')
  assert.equal(pilot.ledger[0].requestId,'bleed')
  advance(30)
  assert.equal(calls.length,2)
  assert.equal(calls[1].event_index,1)
  assert.equal(calls[1].asr_profile,'heavy')
  assert.equal(calls[1].photo_tag,'backlit')
  state.tourRemaining=13
  advance(2)
  assert.equal(calls[2].kind,'network_disconnect')

  // Slow OSS spans a second question. Speech and sufficient remaining audio arrive much later.
  let now=0
  const queued=[],conditions={online:true,location:true,stable:true,tourPlaying:true,speechSeconds:0}
  const plan={...burst,events:[{kind:'user_question',t_s:1,with_photo:true,text:'图'},
    {kind:'user_question',t_s:3,text:'追问'},{kind:'ambient_bleed',t_s:12,after_speech_s:10,fragment_id:'b1'},
    {kind:'network_disconnect',t_s:13,min_remaining_s:12}]}
  const slow=autopilot({venue:pit,route:plan,player:{...from},path:pathFor(pit,plan,false),
    config:{commandless_start:true},now:()=>now,read:()=>conditions,step(){},progress(){},
    dispatch:e=>{queued.push(e);conditions.sending=true;return true}})
  const until=sec=>{while(now<sec){now+=.1;slow.advance()}}
  until(10)
  assert.deepEqual(queued.map(e=>e.text),['图'])
  conditions.sending=false
  until(11)
  assert.equal(queued[1].text,'追问')
  until(113)
  conditions.speechSeconds=10
  until(114)
  assert.equal(queued.length,2)
  conditions.speechSeconds=12
  conditions.sending=false
  until(115)
  assert.equal(queued[2].kind,'ambient_bleed')
  conditions.tourRemaining=13
  until(116)
  assert.equal(queued[3].kind,'network_disconnect')
}

// Exercise the browser controller against the same collision/turn integrator as the keyboard.
{
  const testSite=read('src/evorealm/venues/pit1/routes/pit1_fault_twin_20min.json')
  assert.equal(testSite.events.filter(e=>unsupported.has(e.kind)).length,6)
  const gl={isContextLost:()=>false,getExtension:()=>null,getParameter:()=>'ANGLE SwiftShader'}
  assert.throws(()=>hardwareRenderer(gl),/硬件加速/)
  assert.equal(hardwareRenderer(gl,true),'ANGLE SwiftShader')
  let driver,time=0
  const controls=editor(()=>{},()=>{},null,{takeOver:()=>driver.takeOver()})
  controls.load(pit,null)
  const from={...at(248,36),yaw_deg:180,pitch_deg:0,crowd_density:.2}
  const player=controls.walk(true,from)
  controls.step(2,{...from,x_m:260,yaw_deg:0,speed_mps:1.78})
  assert.ok(Math.abs(player.x_m-248.356)<1e-6&&Math.abs(player.yaw_deg-180)<=36)
  // R7 pace_scale can explicitly accelerate the target up to 1.8x fast walk.
  controls.step(2,{...from,x_m:260,yaw_deg:0,speed_mps:10})
  assert.ok(Math.abs(player.x_m-(248.356+1.78*1.8*.2))<1e-6&&Math.abs(player.yaw_deg-180)<=72)
  assert.equal(player.gait,'FAST_WALK')
  for(let i=0;i<30;i++)controls.step(.2,{...from,x_m:120,speed_mps:1.78})
  assert.ok(player.x_m>=243.45-1e-8&&player.gait==='STOPPED')
  const route={duration_s:40,waypoints:[{...from,t_s:0},{...from,t_s:40}],events:[
    {kind:'photo_capture',t_s:2,photo_tag:'clear'},{kind:'unworn',t_s:3,duration_s:2},
    {kind:'background',t_s:4,duration_s:2},{kind:'remaining_time',t_s:7},
    {kind:'packet_drop',t_s:8},{kind:'user_question',text:'问题',t_s:9,after_speech_s:2},
    {kind:'user_command',text:'简短点',t_s:10,during_startup:true},
    {kind:'detour_outside',t_s:11,duration_s:1},{kind:'user_command',text:'安静',t_s:22}]}
  const path=pathFor(pit,route,true),calls=[],updates=[],stops=[]
  const state={online:true,stable:true,location:'',uploading:true}
  const options={venue:pit,route,config:{},path,player:controls.walk(true,path.inbound[0]),step:controls.step,
    now:()=>time,read:()=>state,dispatch:e=>{calls.push(e);return true},
    progress:m=>updates.push(m),stop:reason=>stops.push(reason),report:()=>{}}
  driver=autopilot(options)
  const advance=n=>{for(let i=0;i<n;i++){time+=.1;driver.advance()}}
  advance(110)
  assert.equal(driver.phase,'APPROACH')
  assert.equal(calls.length,0)
  driver.visibility(true)
  time+=4
  const x=options.player.x_m
  driver.advance()
  assert.equal(options.player.x_m,x)
  assert.equal(options.player.gait,'STOPPED')
  driver.visibility(false)
  assert.equal(updates.at(-1).hidden_ms,4000)
  advance(130)
  assert.equal(driver.phase,'READY')
  assert.equal(driver.time,0)
  state.location='东端高台'
  advance(20)
  assert.equal(calls.length,1)
  assert.equal(calls[0].text,'开始导览1分钟')
  driver.receive({type:'sent',key:'opening',requestId:'order'})
  driver.receive({type:'wire',data:{direction:'down',frame:{type:'task.accepted',payload:{requestId:'order'}}}})
  advance(20)
  assert.equal(driver.phase,'START')
  driver.receive({type:'wire',data:{direction:'down',frame:{type:'task.completed',payload:{requestId:'order'}}}})
  advance(1)
  assert.equal(driver.time,0)
  advance(65)
  assert.deepEqual(calls.slice(1).map(e=>[e.kind,e.value]),[
    ['unworn',true],['background',true],['unworn',false],['background',false]])
  state.uploading=false
  advance(20)
  assert.equal(calls.filter(e=>e.kind==='photo_capture').length,1)
  assert.equal(calls.find(e=>e.kind==='photo_capture').photo_tag,'clear')
  assert.equal(calls.at(-1).text,'导览还剩多久')
  driver.receive({type:'sent',key:'pilot:3',requestId:'remaining'})
  assert.equal(driver.ledger[3].requestId,'remaining')
  assert.equal(driver.ledger[4].status,'unsupported')
  state.speechSeconds=2.1
  advance(12)
  assert.equal(calls.at(-1).text,'问题')
  state.starting=true
  advance(35)
  assert.equal(calls.at(-1).text,'简短点')
  assert.equal(driver.ledger[7].status,'missed')
  press('KeyW')
  release('KeyW')
  assert.ok(!driver.active&&updates.at(-1).takeover_at_s>0)
  advance(150)
  assert.ok(!calls.some(e=>e.text==='安静'))
  assert.equal(calls.filter(e=>e.key==='opening').length,1)
  assert.equal(driver.ledger.length,route.events.length)
  assert.ok(driver.ledger.every(e=>['executed','failed','missed','unsupported'].includes(e.status)))
  const offline={...route,duration_s:15,waypoints:[{...from,t_s:0},{...from,t_s:15,y_m:51}],
    events:[{kind:'user_question',t_s:1,text:'过期的问题'},{kind:'user_command',t_s:2,text:'开始导览'},
      {kind:'photo_capture',t_s:9,photo_tag:'occluded'},{kind:'user_question',t_s:9,text:'这是什么？',with_photo:true}]}
  const walker=controls.walk(true,from),sent=calls.length
  driver=autopilot({...options,route:offline,config:{commandless_start:true},
    path:pathFor(pit,offline,false),player:walker})
  advance(10)
  state.online=false
  advance(75)
  assert.ok(walker.y_m>43&&driver.time>7)
  assert.equal(calls.length,sent)
  state.online=true
  advance(20)
  assert.equal(calls.length,sent+1)
  assert.equal(calls.at(-1).text,'这是什么？')
  assert.equal(calls.at(-1).photo_tag,'occluded')
  driver.receive({type:'sent',key:'pilot:3',requestId:'photo-question'})
  assert.deepEqual(driver.ledger.map(e=>e.status),['missed','missed','executed','executed'])
  assert.equal(driver.ledger[2].requestId,'photo-question')
  const exit={...from,x_m:4}
  const short={duration_s:1,waypoints:[{...exit,t_s:0},{...exit,t_s:1}],events:[]}
  driver=autopilot({...options,route:short,config:{commandless_start:true},
    path:pathFor(pit,short,false),player:controls.walk(true,exit)})
  advance(30)
  assert.equal(driver.phase,'CLOSING')
  driver.receive({type:'director',ended:true})
  advance(150)
  assert.equal(driver.phase,'SAVE')
  assert.ok(Math.abs(driver.advance().x_m-(-12))<1e-9)
  assert.deepEqual(stops,['normal_closing'])
  assert.equal(calls.filter(e=>e.key==='opening').length,1)
  driver=autopilot(options)
  driver.context(true)
  advance(151)
  assert.equal(stops.at(-1),'webgl_lost')
  const summary=buildExaminerSummary({manifest:{control_mode:'autopilot_foreground',completion:'incomplete',
    end_reason:'ws_disconnect',event_ledger:driver.ledger,fidelity:{sensor_gaps:2,max_pose_gap_ms:300,
      max_path_deviation_m:1,hidden_ms:4000,gl_renderer:'test GPU'}}})
  const overview=Object.fromEntries(summary[0][1])
  assert.equal(overview['控制方式'],'前台自动测试')
  assert.equal(overview['页面隐藏'],'4.0 秒')
  assert.match(overview['完成情况'],/未完残场/)
  assert.match(overview['预设事件'],/不支持 1/)

  const visit=(spec,commandless_start=true)=>autopilot({...options,route:spec,config:{commandless_start},
    path:pathFor(pit,spec,false),player:controls.walk(true,spec.waypoints[0])})
  const pause={...short,waypoints:[{...from,t_s:0},{...from,t_s:1}]}
  const galleryPause={...pause,waypoints:pause.waypoints.map(p=>({...p,...at(8,10)}))}
  controls.load(gallery,null)
  driver=autopilot({...options,venue:gallery,route:galleryPause,config:{commandless_start:true},
    path:pathFor(gallery,galleryPause,true),player:controls.walk(true,galleryPause.waypoints[0])})
  advance(1)
  assert.equal(updates.at(-1).detail,'等待定位稳定…')
  advance(10)
  assert.match(updates.at(-1).detail,/按剧本停留 · 观景 · 剩 00:01/)
  controls.load(pit,null)
  driver=visit(pause)
  driver.receive({type:'director'})
  advance(80)
  assert.equal(driver.phase,'CLOSING')
  state.online=false
  advance(100)
  assert.equal(driver.phase,'CLOSING')
  state.online=true
  advance(70)
  assert.equal(driver.phase,'CLOSING')
  for(const field of ['busy','thinking','sending']){
    state[field]=true
    advance(10)
    state[field]=false
    advance(70)
    assert.equal(driver.phase,'CLOSING')
  }
  advance(12)
  assert.equal(driver.phase,'SAVE')
  assert.equal(stops.at(-1),'normal_closing')
  driver=visit(pause)
  driver.receive({type:'director',stage:'state',paused:false})
  advance(115)
  assert.equal(driver.phase,'CLOSING')
  driver.receive({type:'director',stage:'state',ended:true})
  advance(1)
  assert.equal(driver.phase,'SAVE')

  driver=visit(pause,false)
  advance(10)
  const openingFrame=(type,text)=>({type:'wire',data:{direction:'down',frame:{type,payload:{requestId:'reject',text}}}})
  driver.receive(openingFrame('presentation.command','暂不支持开启导览'))
  driver.receive(openingFrame('task.completed'))
  driver.receive({type:'sent',key:'opening',requestId:'reject'})
  assert.equal(driver.phase,'SAVE')
  assert.equal(stops.at(-1),'start_failed')

  const crowd=read('src/evorealm/venues/pit1/routes/pit1_crowd_40min.json')
  driver=visit(crowd)
  advance(11)
  assert.match(updates.at(-1).detail,/按剧本停留 · 人墙堵停 · 剩 02:18（00:00\/40:00）/)
  advance(550)
  assert.equal(driver.ledger.find(r=>r.kind==='turn_head').status,'executed')
  advance(4660)
  assert.equal(driver.ledger.find(r=>r.kind==='crowd_shuffle').status,'executed')
  const surge=generateRoute(pit,'surge50',0)
  driver=visit(surge)
  advance(11)
  assert.equal(driver.advance().note,'前排人墙堵停')
  advance(surge.waypoints.find(p=>p.note==='挤到栏杆前看展').t_s*10)
  assert.equal(driver.advance().note,'挤到栏杆前看展')
  driver.takeOver()
  assert.equal(driver.advance().note,'')
  assert.equal(driver.advance().facing,'沿线')
  const listening={duration_s:38,waypoints:[{...from,t_s:0},{...from,t_s:27},{...from,t_s:38,y_m:47}],
    events:[{kind:'turn_head',t_s:22,duration_s:2,yaw_deg:231,pitch_deg:-15}]}
  function headTrace(config){
    let now=0
    const pilot=autopilot({...options,route:listening,now:()=>now,config:{commandless_start:true,...config},
      path:pathFor(pit,listening,false),player:controls.walk(true,from)})
    const samples=[]
    for(let tick=0;tick<1000&&pilot.phase!=='CLOSING';tick++){
      now=tick/25
      const p=pilot.advance(),t=pilot.time,base=pose(listening,t)
      const yaw=p.yaw_deg-base.yaw_deg,pitch=p.pitch_deg-base.pitch_deg
      assert.ok(Math.hypot(p.x_m-base.x_m,p.y_m-base.y_m)<1e-6)
      if(pilot.phase!=='ROUTE'||(t>=21.2&&t<=25.5)||config.natural_head===false)
        assert.ok(Math.hypot(yaw,pitch)<1e-6)
      if(t>=27)assert.ok(Math.abs(yaw)<=15.00001&&Math.abs(pitch)<=5.00001)
      if(pilot.phase==='ROUTE'&&t<20)samples.push([yaw,pitch])
    }
    assert.equal(pilot.phase,'CLOSING')
    assert.equal(pilot.ledger[0].status,'executed')
    return samples
  }
  listening.task_profile={head_seed:0}
  const gaze=headTrace({head_seed:0})
  assert.deepEqual(gaze,headTrace({}))
  assert.deepEqual(gaze,headTrace({head_seed:0}))
  assert.notDeepEqual(gaze,headTrace({head_seed:1}))
  headTrace({natural_head:false})
  assert.ok(gaze.some(([y,p])=>Math.abs(y)>1&&Math.abs(p)>.5))
  let still=0,longest=0
  for(let i=1;i<gaze.length;i++){
    const [y,p]=gaze[i],[prevY,prevP]=gaze[i-1]
    still=Math.hypot(y-prevY,p-prevP)*25<3?still+1:0
    longest=Math.max(longest,still)
  }
  assert.ok(longest>=2*25)
  assert.equal(batchReason({end_reason:'runner_exit',error:'路线有无法通行的路段'}),'路线有无法通行的路段')
  assert.equal(batchReason({end_reason:'runner_exit',error:'renderer_unavailable'}),'图形上下文或贴图未就绪')
  assert.equal(batchReason({end_reason:'start_failed',error:'console_error'}),'导览开场失败')
}

{
  const waiting=[],busy=[]
  let locked=false
  const refresh=photoPackChoices(()=>new Promise(resolve=>waiting.push(resolve)),loading=>busy.push(loading),()=>locked)
  const ids=['photoPack','pilotPhotoPack','batchPhotoPack']
  const catalog={packs:[{pack_id:'one',consent:'no_people',count:1}],
    invalid:['a','b','c'].map(pack_id=>({pack_id,reason:'未通过'}))}
  let task=refresh('pit1')
  assert.ok(ids.every(id=>controls.get(id).disabled))
  waiting.shift()(catalog)
  await task
  for(const id of ids){
    const select=controls.get(id)
    select.value=select.value?'':'one'
    select.onchange()
    assert.ok(ids.every(other=>controls.get(other).value===select.value))
    assert.match(controls.get(id+'Hint').textContent,/c · 未通过/)
  }
  task=refresh('pit1')
  assert.equal(controls.get('photoPack').value,'one')
  const other=refresh('other')
  waiting.shift()(catalog)
  await task
  assert.equal(busy.at(-1),true)
  waiting.shift()({packs:[],invalid:[]})
  await other
  assert.equal(busy.at(-1),false)
  assert.ok(ids.every(id=>!controls.get(id).value))
  task=refresh('pit1')
  waiting.shift()(catalog)
  await task
  assert.ok(ids.every(id=>controls.get(id).value==='one'))
  for(const id of ids)controls.get(id).replaceChildren=function(...options){this.options=options}
  task=refresh('pit1')
  locked=true
  waiting.shift()(Promise.reject(Error('timeout')))
  await task
  assert.ok(ids.every(id=>controls.get(id).value===''&&controls.get(id).options.length===1))
  assert.equal(controls.get('photoPack').disabled,true)
  task=refresh('pit1')
  waiting.shift()(catalog)
  await task
  assert.ok(ids.every(id=>controls.get(id).value===''&&controls.get(id).disabled===(id==='photoPack')))
}
delete global.document
const kit=meshKit()
for(const name of ['box','bevelBox','cylinder','capsule','capsuleLow','warriorHead','topknot','crown','torsoArmor',
  'tunicTorso','tunicLow','horseTrunk','horseHeadNeck','spokedWheel','slopedRamp','shard','phoneHand','quad','coat','hair','pack','sleeve','longCrown','foliage']){
  const data=kit[name]
  assert.ok(data.length>=18&&data.length%18===0&&data.every(Number.isFinite),name)
  assert.ok(data.uv.length===data.length/3&&data.uv.every(Number.isFinite),name)
  for(let i=3;i<data.length;i+=6)assert.ok(Math.abs(Math.hypot(data[i],data[i+1],data[i+2])-1)<1e-5,name)
}
assert.equal(kit.cylinder.length/18,18*2+16*2)
assert.ok(kit.tunicLow.length<kit.tunicTorso.length)
const walls=scene(gallery).building
let trims=0
for(let i=0;i<walls.length;i+=12){
  const [,y,z,w,d,h]=walls.slice(i,i+6)
  if(z!==.12||w!==.06||h!==.24)continue
  trims++
  assert.ok(y+d/2<=6.82+1e-9||y-d/2>=13.18-1e-9)
}
assert.equal(trims,8)
const {building,groups:ranks}=scene(pit)
for(const geometry of [building,walls]){
  const signs=geometry.meshes.quad
  assert.ok(signs.length>0&&signs.length%12===0&&signs.every(Number.isFinite))
  for(let i=0;i<signs.length;i+=12){
    assert.equal(signs[i+5],1)
    assert.ok(signs[i+11]>=32&&signs[i+11]<32+geometry.labels.length)
  }
  for(const stream of [geometry,geometry.round,...Object.values(geometry.meshes)])
    for(let i=11;i<stream.length;i+=12)assert.notEqual(stream[i],4,'glass in opaque pass')
}
assert.equal(walls.glass.length/12,5*gallery.scene_3d.landmarks.length)
assert.deepEqual(read('src/evorealm/venues/pit1/beacons.json').map(b=>[b.sn,b.x_m,b.y_m,b.zone_id,b.radius_m]),
  [['580',249,36,'east',14],['585',4,36,'outside',3.8]])
assert.deepEqual(pit.scene_3d.pit_rect,[13,5,243,67])
assert.ok(connected(pit,at(10.5,36),at(4,36))&&connected(pit,at(4,36),at(.5,36)))
for(const y of [34.5,36,37.5])assert.ok(connected(pit,at(10.5,y),at(4,y)))
assert.ok(!connected(pit,at(10.5,33.8),at(4,33.8)))
for(const y of [31,33,39,41])assert.equal(walkable(pit,.5,y),false)
for(const [x,y] of [[8.4,25],[8.4,44],[252.6,18],[252.6,49],[4,30.4],[4,41.6],[256,29.4],[256,42.6]])
  assert.equal(walkable(pit,x,y),false)
assert.equal(pit.scene_3d.hall_walls.length,8)
for(const name of ['chaos_40min','crowd_40min','deep_55min','fast_15min','fault_twin_20min']){
  const route=read('src/evorealm/venues/pit1/routes/pit1_'+name+'.json')
  route.waypoints.forEach((p,i,a)=>assert.ok(connected(pit,a[i-1]||p,p),name+' at '+p.t_s))
  if(name==='chaos_40min')route.waypoints.slice(1).forEach((p,i)=>{
    const a=route.waypoints[i]
    assert.ok(Math.hypot(p.x_m-a.x_m,p.y_m-a.y_m)<=1.78*(p.t_s-a.t_s))
  })
  if(name.endsWith('_40min'))assert.ok(route.waypoints.some(p=>p.x_m===4&&p.y_m===36))
}
const samplePit=read('src/evorealm/studio/fixtures/venues/pit1/routes/sample_pit1.json')
samplePit.waypoints.forEach((p,i,a)=>assert.ok(connected(pit,a[i-1]||p,p),'sample_pit1 at '+p.t_s))
// Earlier 260 × 86 recordings have a full west walkway, no west lobby.
{
  const old=structuredClone(pit)
  old.bounds_m={width:260,depth:86,ceiling_h:18}
  old.zones=[{id:'outside',bounds:[252,0,260,86]},{id:'east',bounds:[238,0,252,86]}]
  old.scene_3d.pit_rect=[8,12,238,74]
  old.scene_3d.fixtures=[]
  delete old.scene_3d.hall_walls
  for(const row of old.scene_3d.warrior_ranks){row.x_m=60;row.y_m+=7;row.spacing_m=2.5}
  const legacy=scene(old).building
  assert.ok(!legacy.labels.some(([label])=>label.includes('西侧出口')))
  const pieces=Array.from({length:legacy.length/12},(_,i)=>legacy.slice(i*12,i*12+6))
  assert.ok(pieces.some(([x,y,z,w,d])=>x===4&&y===43&&w===8&&d===86&&z<0))
  const nitrogen=legacy.labels.findIndex(([label])=>label==='充氮保湿保护舱')
  assert.ok(nitrogen>=0&&legacy.meshes.quad.some((id,i,a)=>i%12===11&&id===32+nitrogen&&a[i-10]>12))
}
const fixtures=pit.scene_3d.fixtures
for(const [kind,count] of Object.entries({pier:3,rail:2,gate:8,door:6,facade:4,grove:4,stone_seat:8,bollard:4,wayfinding:1,
  beacon:2,kiosk:1,vending:2,fountain:1,bench:2,bin:1,guide:8}))
  assert.equal(fixtures.filter(f=>f.kind===kind).length,count,kind)
const parts=buffer=>Array.from({length:buffer.length/12},(_,i)=>buffer.slice(i*12,i*12+6))
const cylinders=parts(building.round),solids=[...parts(building),...cylinders]
for(const {bounds:[l,n,r,s],label} of fixtures){
  assert.equal(walkable(pit,(l+r)/2,(n+s)/2),false,label)
  assert.ok(solids.some(([x,y,z,w,d,h])=>x>=l&&x<=r&&y>=n&&y<=s&&z>0&&z-h/2<.05),label)
}
assert.equal(connected(pit,at(244,36),at(260,36)),true)
assert.equal(connected(pit,at(245,32),at(253,32)),true)
assert.equal(connected(pit,at(251,35),at(255,35)),false)
assert.equal(connected(pit,at(255,33),at(255,30)),false)
assert.equal(connected(pit,at(256,40),at(256,42.3)),false)
assert.equal(cylinders.filter(([x,y,z,w,d,h])=>x===239.7&&h===1.66).length,4)
assert.equal(cylinders.filter(([x,y,z,w,d,h])=>x===236&&w===1.5&&d===1.5).length,2)
assert.equal(cylinders.filter(([x,y,z,w,d,h])=>w===.087&&h===.2).length,40)
assert.ok(solids.some(([x,y,z,w,d,h])=>x===240&&y===31&&w===1.06&&h===.24))
assert.ok(cylinders.filter(([x,y,z])=>x>=21&&x<=23&&y===36.15&&z<0).length>=6)
let bases=0
for(let i=0;i<building.length;i+=12){
  const [x,y,z,w,d,h]=building.slice(i,i+6)
  if(w!==.74||d!==.74||h!==.13)continue
  bases++
  assert.equal(z-h/2,-5)
  assert.ok(x>28.5&&x<241.73&&y>6.27&&y<65.73)
  for(const [l,n,r,s] of pit.scene_3d.partition_walls)
    assert.ok(x+.37<l||x-.37>r||y+.37<n||y-.37>s)
}
assert.equal(bases,13*68+4)
{
  const profiles=name=>cylinders.filter((_,i)=>building.round.shapes.get(i*12)===name)
  const figures=name=>ranks.flatMap(({close})=>parts(close.meshes[name]||[]))
  assert.equal(figures('tunicTorso').filter(([x])=>x>233).length,180)
  assert.equal(figures('torsoArmor').length,bases)
  assert.equal(profiles('horseTrunk').length,7*4)
  assert.equal(profiles('spokedWheel').filter(([,y])=>y<28).length,8)
  assert.equal(profiles('spokedWheel').filter(([,y])=>y>53).length,4)
  const mound=parts(building.meshes.bevelBox).filter(([x,y])=>x===69&&y===36)
  assert.equal(mound.length,5)
  assert.ok(mound.every(([x,,,w])=>x+w/2<89))
  assert.ok(parts(building.meshes.slopedRamp).every(([x])=>x>=101))
  const benches=parts(building).filter(([,y,,,,h])=>y===10&&h===1.08)
  assert.equal(benches.length,4)
  assert.ok(benches.every(([x,,,w])=>x-w/2>=89.55&&x+w/2<=100.45))
  assert.equal(parts(building.meshes.torsoArmor).filter(([x,y])=>x>=103&&x<=155&&y<28).length,38)
  assert.equal(parts(building.meshes.bevelBox).filter(([x,y,z,w])=>x<35&&w===.72).length,24)
  assert.equal(profiles('shard').length,8*6)
  const westSign=building.labels.findIndex(([text])=>text.startsWith('西侧出口'))
  const signOffset=building.meshes.quad.findIndex((v,i)=>i%12===11&&v===32+westSign)-11
  assert.ok(westSign>=0&&signOffset>=0)
  const [sx,sy,sz,sw,sh]=building.meshes.quad.slice(signOffset,signOffset+5)
  const halfHeight=(10.5-sx)*Math.tan(Math.PI/8)
  assert.ok(Math.abs(sz-1.65)+sh/2<halfHeight&&Math.abs(sy-37)+sw/2<halfHeight*16/9)
  assert.equal(building.labels.length,22)
  for(const name of ['秦始皇帝陵博物院 · 一号坑入口','一号坑西侧出口','往三号坑 80m · 二号坑 150m','返回一号坑西出口'])
    assert.ok(building.labels.some(([title])=>title===name))
  assert.ok(building.labels.every(([title,en])=>title&&en))
  const wall={...at(244,36),yaw_deg:0,crowd_density:1,note:'人墙'}
  const {out,dots}=crowds(pit,wall,0,[],10)
  assert.equal(out.length%12,0)
  assert.equal(dots.length,10)
  assert.equal(out.meshes.phoneHand.length/12,4)
  const poseOnly=stream=>stream.meshes.capsule.filter((_,i)=>i%12>=2)
  assert.deepEqual(poseOnly(out),poseOnly(crowds(pit,wall,1,[],10).out))
  const stationary=t=>crowds(pit,{...at(244,36),crowd_density:0},t,[{...at(244,38),radius_m:2,count:1}],0).dots
  assert.deepEqual(stationary(0),[[244,38]])
  assert.deepEqual(stationary(3),stationary(0))
  const rail={...at(100,4.1),yaw_deg:90,crowd_density:.55,note:'挤到栏杆前看展'}
  const queue=crowds(pit,rail,0).dots
  assert.ok(queue.every(([x,y])=>y-4.1<=Math.cos(48*Math.PI/180)*Math.hypot(x-100,y-4.1)))
  assert.ok(queue.some(([x])=>x<99)&&queue.some(([x])=>x>101)&&queue.some(([,y])=>y<3.1))
  const aisle={...at(100,2.2),yaw_deg:0,crowd_density:.8}
  const traffic=crowds(pit,aisle,0).dots
  assert.equal(traffic.length,27)
  assert.ok(traffic.filter(([x,y])=>x-100>Math.abs(y-2.2)).length>=16)
  assert.equal(crowds(gallery,{...at(8,10),crowd_density:0},0).dots.length,0)
  const blocked=crowds(pit,{...at(100,1.6),yaw_deg:90,crowd_density:.92},0).dots
  assert.ok(blocked.filter(([,y])=>y>=2.48&&y<=5).length>=18)
}
assert.equal(collision(gallery).obstacles.length,7)
{
  const directions=[]
  for(const seed of [0,1]){
    const spec=generateRoute(pit,'surge50',seed)
    const {waypoints:points,events}=spec
    assert.equal(spec.duration_s,3000)
    assert.equal(points.at(-1).t_s,3000)
    assert.deepEqual([points.at(-1).x_m,points.at(-1).y_m],[4,36])
    assert.ok(points.slice(0,-1).every(p=>p.x_m>8))
    assert.equal(pathFor(pit,spec,true).outbound.at(-1).x_m,-12)
    const cycles=[]
    for(const [i,p] of points.slice(0,-1).entries()){
      const q=points[i+1],dt=q.t_s-p.t_s,d=Math.hypot(q.x_m-p.x_m,q.y_m-p.y_m)
      assert.ok(dt>0&&connected(pit,p,q)&&d/dt<=1.65)
      if(p.note==='前排人墙堵停'){
        assert.ok(!d&&dt>=35&&dt<=75&&q.gait==='SLOW_WALK')
        assert.ok(events.some(e=>e.kind==='photo_capture'&&e.t_s>=p.t_s&&e.t_s<q.t_s))
        assert.equal(points[i+2].note,'挤到栏杆前看展')
        cycles.push(p)
      }else if(p.note==='挤到栏杆前看展'){
        assert.ok(!d&&dt>=90&&dt<=160&&p.pitch_deg>=-14&&p.pitch_deg<=-10)
        assert.equal(q.note,'退回人群')
        assert.equal(points[i+3].note,'穿行密集人潮')
      }
    }
    assert.ok(cycles.length>=7&&cycles.length<=9)
    directions.push(cycles[1].y_m)
    const questions=events.filter(e=>e.kind==='user_question')
    assert.ok(questions.length>=3&&questions.length<=5)
    assert.equal(new Set(questions.map(e=>e.text)).size,questions.length)
    assert.equal(events.filter(e=>e.kind==='remaining_time').length,1)
    assert.ok(events.every((e,i)=>e.t_s<3000&&(!i||e.t_s>events[i-1].t_s)))
  }
  assert.deepEqual(directions,[1.6,70.4])
}
const routes=[]
for(const venue of [pit,gallery]){
  const script=read(venue.script_ref.startsWith('src/')?venue.script_ref:'src/evorealm/venues/asian_art_sf/script.json')
  assert.deepEqual(titles[script.version],Object.fromEntries(script.cards.map(c=>[c.id,c.title])))
  for(const style in styles)for(const seed of [0,4613,4294967295]){
    const spec=generateRoute(venue,style,seed)
    if(venue===pit)assert.ok(spec.waypoints.every(p=>p.pitch_deg>=-16&&p.pitch_deg<=-5))
    assert.equal(JSON.stringify(spec),JSON.stringify(generateRoute(venue,style,seed)))
    assert.equal(spec.waypoints.at(-1).t_s,spec.duration_s)
    if(style==='fast')assert.ok(spec.duration_s>=720&&spec.duration_s<=900)
    if(style==='deep')assert.ok(spec.duration_s>=2100&&spec.duration_s<=2700)
    if(style==='surge50')assert.equal(spec.duration_s,3000)
    if(style==='chaos')assert.equal(spec.events.some(e=>e.kind==='detour_outside'),venue===pit)
    for(const e of spec.events)assert.ok(e.t_s>=0&&e.t_s+(e.duration_s??1)<=spec.duration_s)
    spec.waypoints.forEach((p,i,a)=>assert.ok(!i||p.t_s>a[i-1].t_s&&connected(venue,a[i-1],p)))
    if(seed===4613)routes.push(spec)
  }
}
{
  for(const word of ['停','停一下','别讲了','先别讲了','不用讲了','先别说','闭嘴','安静一下','暂停导览','先 安静 啊！','STOP TALKING','hold on']){
    assert.equal(tourControl(word),'quiet')
    assert.deepEqual(receipt({text:word},'task.completed'),['ok','静默完成'])
  }
  for(const word of ['为什么暂停导览？','他让我们安静一下','详细点','继续']){
    assert.equal(tourControl(word),word==='详细点'?'detailed':null)
    assert.equal(receipt({text:word},'task.completed'),undefined)
  }
  assert.equal(tourControl('继续讲吧'),'advance')
  assert.equal(tourControl('继续',false,true),'advance')
  assert.equal(tourControl('继续',true),'resume')
  assert.equal(tourControl('后面讲详细点'),'detailed')
  assert.equal(tourControl('还有多久？'),'remaining')
  assert.equal(tourControl('导览改成30分钟'),'duration')
  assert.equal(tourControl('start tour 40 minutes'),'start')
  assert.equal(tourControl('keep it brief'),'shorter')
  assert.equal(tourControl('停止导览'),'end')
  assert.match(readFileSync('src/evorealm/studio/web/index.html','utf8'),/value="后面讲详细点">详细/)
  const saved=global.document,nodes=new Map()
  const element=()=>({dataset:{},style:{},children:[],scrollTop:0,scrollHeight:0,clientHeight:0,
    toggleAttribute(name,on){if(on)this[name]=true;else delete this[name]},
    classList:{toggle(){}},setAttribute(){},append(...values){this.children.push(...values)},
    appendChild(value){this.children.push(value);return value},
    getContext(){return {clearRect(){},beginPath(){},stroke(){},lineTo(){}}},
    prepend(...values){this.children.unshift(...values)},replaceChildren(){this.children=[]},textContent:''})
  global.document={createElement:element,querySelectorAll:()=>[],getElementById(id){
    if(!nodes.has(id))nodes.set(id,element())
    return nodes.get(id)
  }}
  let elapsed=1
  const feed=activity(()=>elapsed)
  const perceptionLine='一号坑|东端|前锋|停留3秒|有图'
  const slots=()=>['pHall','pSubzone','pExhibit','pMotion','pImage'].map(id=>nodes.get(id).textContent)
  feed.message({type:'world_perception',line:perceptionLine})
  assert.equal(nodes.get('perceptionState').dataset.state,'live')
  assert.equal(nodes.get('perceptionState').textContent,'实时')
  assert.equal(nodes.get('perceptionState').title,perceptionLine)
  assert.equal(nodes.get('perceptionProof').textContent,perceptionLine)
  assert.equal(nodes.has('perceptionLine'),false)
  assert.deepEqual(slots(),perceptionLine.split('|'))
  feed.reset()
  assert.equal(nodes.get('perceptionState').textContent,'待接入新版')
  assert.match(nodes.get('perceptionState').title,/未接入/)
  assert.deepEqual(slots(),Array(5).fill('—'))
  feed.message({type:'ready',track:'demo'})
  assert.equal(nodes.get('perceptionState').textContent,'等待感知')
  feed.message({type:'world_perception',line:perceptionLine})
  assert.deepEqual(slots(),perceptionLine.split('|'))
  feed.message({type:'connection',state:'offline'})
  assert.deepEqual(slots(),Array(5).fill('—'))
  assert.match(photoLabel({trigger:'script',status:'delivered'}).label,/剧本拍图/)
  assert.match(photoLabel({image_source:'real_photo',photo_id:'p001',photo_tags:['backlit']}).label,/实拍集 · p001 · backlit/)
  assert.match(photoLabel({photo_fallback:'no_tag_match'}).label,/回退 3D/)
  assert.equal(photoLabel({image_source:'real_photo',status:'delivered'}).short,'实拍·送达')
  assert.equal(photoLabel({image_source:'render_3d',status:'delivered'}).short,'3D·送达')
  const report=buildExaminerSummary({manifest:{image_sources:{render_3d:2,real_photo:3,local_photo:1}}})
  const photos=Object.fromEntries(report.find(([name])=>name==='抓拍与网络')[1])
  assert.deepEqual([photos['3D 渲染'],photos['实拍集'],photos['本地实拍']],['2','3','1'])
  assert.match(directorLabel({stage:'state',hold_kind:'bookmark'}),/暂离/)
  const status=()=>{
    feed.status({online:true,blocked:{},phase:'',scan:'',state:'在线'})
    return nodes.get('currentAction').textContent
  }
  feed.reset()
  status()
  const advice={type:'director',stage:'decision',at_s:4.5,had_photo:true,visual_grounded:true,
    speak_decision:'speak',suggested_beat:'M01-01'}
  feed.message(advice)
  assert.ok(feed.observed)
  assert.match(status(),/看过照片.*建议讲解「第1章第1段」/)
  assert.doesNotMatch(status(),/起播/)
  assert.match(photoLabel({trigger:'manual',status:'delivered'}).label,/已送达/)
  assert.match(directorLabel({stage:'started',reserved:'M02-01',variant:'default_seam'}),/开始讲.*第2章第1段.*衔接/)
  const closingTitle={'M33-01':'把喧嚣留给大厅，把回响带出坑口'}
  assert.deepEqual(['farewell','return_offer_bridge','scope_offer'].map(variant=>
    directorLabel({stage:'started',reserved:'M33-01',variant},closingTitle)),
    ['播报暂离提示','询问是否继续导览','确认是否仍在展厅'])
  assert.deepEqual(evidence({decisions:[advice]},4).专家决策,[advice])
  assert.equal(evidence({},4).专家决策,'未知')
  assert.equal(coldSilence(29,feed),false)
  assert.equal(coldSilence(30,feed),true)
  feed.message({...advice,speak_decision:'hold_unsuitable'})
  assert.equal(coldSilence(30,feed),true)
  feed.message({type:'presentation.command',expert:'tour',text:'导览',play_id:'now'})
  feed.playing()
  feed.message({...advice,speak_decision:'hold_unsuitable'})
  assert.equal(nodes.get('visionState').textContent,'下一段预审 · 暂缓')
  feed.message({type:'audio.clear',play_id:'now',reason:'finished'})
  feed.message({...advice,speak_decision:'hold_unsuitable'})
  assert.equal(nodes.get('visionState').textContent,'画面暂不适合 · 暂缓')
  for(const kind of ['transition','announced_free_view','free_view',null]){
    feed.message({type:'director',stage:'state',paused:false,hold_kind:kind,hold_unsuitable:!kind})
    assert.match(status(),/转场|自由看展|暂不适合/)
    assert.equal(coldSilence(45,feed),false)
    feed.sent('next','继续')
    feed.wire('task.completed',{requestId:'next'})
    assert.equal(status(),'已请求继续讲解')
    assert.equal(coldSilence(45,feed),true)
  }
  feed.sent('pause','先别讲了')
  feed.wire('task.completed',{requestId:'pause'})
  feed.sent('question','兵马俑多高？')
  feed.message({type:'presentation.command',requestId:'question',expert:'qa',text:'大约两米'})
  feed.wire('task.completed',{requestId:'question'})
  assert.ok(feed.muted)
  assert.equal(coldSilence(32,feed),false)
  feed.sent('resume','继续')
  feed.wire('task.completed',{requestId:'resume'})
  assert.equal(status(),'已恢复导览')
  assert.equal(feed.muted,false)
  feed.sent('welcome','开始导览40分钟')
  feed.wire('task.completed',{requestId:'welcome'})
  assert.equal(status(),'导览已静默启动，等待开讲')
  assert.equal(nodes.get('spoken').children.at(-1).children[1].textContent,'已静默启动')
  assert.deepEqual(receipt({text:'开始导览40分钟'},'task.completed'),['ok','静默启动导览'])
  feed.message({type:'presentation.command',expert:'qa',play_id:'a'})
  feed.message({type:'audio.clear',reason:'finished',play_id:'other'})
  assert.equal(feed.classify('继续'),null)
  feed.message({type:'audio.clear',reason:'finished',play_id:'a'})
  elapsed=11
  for(const text of ['继续','继续吧','继续！','继续。','continue!','continue','go on','keep going']){
    const control=feed.classify(text)
    assert.equal(control,'advance')
    assert.deepEqual(receipt({text,control},'task.completed'),['ok','静默完成'])
    feed.sent(text,text)
    feed.wire('task.completed',{requestId:text})
    assert.equal(status(),'已请求继续讲解')
  }
  elapsed=11.01
  assert.equal(feed.classify('继续'),null)
  feed.message({type:'presentation.command',expert:'tour',play_id:'b'})
  feed.message({type:'audio.clear',reason:'finished',play_id:'b'})
  assert.equal(feed.classify('继续'),null)

  feed.message({type:'presentation.command',expert:'qa',play_id:'qa2'})
  feed.message({type:'audio.clear',reason:'interrupted',play_id:'qa2'})
  assert.equal(feed.classify('继续吧'),'advance')
  const alarm=silenceAlarm()
  assert.equal(alarm(0,feed,true,'',false),false)
  assert.equal(alarm(30,feed,true,'',false),true)
  assert.equal(alarm(31,feed,true,'正在合成语音',false),false)
  assert.equal(alarm(63,feed,true,'',true),false)
  assert.equal(alarm(64,feed,true,'播报中',false),false)
  assert.equal(alarm(100,feed,true,'',false),false)
  feed.message({type:'director',stage:'state',hold_kind:'transition',paused:false})
  assert.equal(alarm(148,feed,true,'',false),false)
  feed.message({type:'director',stage:'state',hold_kind:null,paused:false})
  assert.equal(alarm(149,feed,true,'',false),false)
  assert.equal(alarm(178.99,feed,true,'',false),false)
  assert.equal(alarm(179,feed,true,'',false),true)
  assert.equal(alarm(180,feed,false,'',false),false)
  assert.equal(alarm(218,feed,true,'',false),false)
  assert.equal(alarm(248,feed,true,'',false),true)

  feed.message({type:'director',stage:'state',ended:true})
  assert.equal(status(),'导览已结束')
  feed.message({type:'presentation.command',expert:'qa',play_id:'bye',text:'导览结束'})
  feed.playing()
  feed.message({type:'audio.clear',play_id:'bye',reason:'finished'})
  assert.equal(status(),'导览已结束')
  assert.equal(coldSilence(99,feed),false)
  assert.equal(alarm(280,feed,true,'',false),false)
  assert.equal(nodes.get('spoken').children.at(-2).dataset.speaker,'系统')
  assert.equal(nodes.get('spoken').children.at(-1).dataset.speaker,'问答')
  assert.equal(capsuleLabel(true,false,'',{hold:'转场中，等你走稳'}),'转场中')
  assert.equal(capsuleLabel(false,true,'播报中',{hold:'转场中'}),'已模拟断网')
  assert.equal(capsuleLabel(false,false,'',{hold:'自由看展'}),'已断连')
  feed.message({type:'presentation.command',expert:'tour',play_id:'tour',text:'讲'.repeat(290)})
  assert.equal(feed.ended,false)
  const log=nodes.get('spoken'),speech=log.children.at(-1)
  const before=log.children.length
  for(const state of ['online','online','offline','offline','online','online']){
    feed.message({type:'connection',state,simulated_offline:state==='offline'})
  }
  assert.equal(log.children.length,before+2)
  assert.equal(speech.dataset.speaker,'导游')
  assert.equal(speech.children[2].textContent.length,290)
  feed.playing()
  feed.progress({planned_s:10,played_s:4})
  assert.equal(speech.children[3].style.width,'40%')
  assert.equal(speech.dataset.active,'true')
  feed.message({type:'audio.clear',reason:'finished',play_id:'tour'})
  assert.equal(speech.dataset.active,'false')
  feed.message({type:'presentation.command',expert:'proactive_guide',text:'欢迎'})
  assert.equal(log.children.at(-1).dataset.speaker,'蓝牙')
  log.scrollHeight=300;log.clientHeight=100;log.scrollTop=55
  feed.sent('photo','这是什么？',null,'data:image/jpeg;base64,AAAA')
  assert.equal(log.scrollTop,55)
  assert.equal(log.children.at(-1).dataset.speaker,'你')
  assert.equal(log.children.at(-1).children.at(-1).src,'data:image/jpeg;base64,AAAA')
  feed.wire('llm.stream.delta',{requestId:'photo',delta:'这是'})
  const stream=log.children.at(-1)
  assert.equal(stream.dataset.active,'true')
  feed.message({type:'presentation.command',requestId:'photo',expert:'qa',text:'这是战车'})
  assert.equal(stream,log.children.at(-1))
  assert.equal(stream.dataset.speaker,'问答')
  assert.equal(stream.children[2].textContent,'这是战车')
  feed.reset()
  feed.message({type:'ready',beat_titles:{'M01-01':'地下帝国'}})
  feed.message(advice)
  assert.equal(nodes.get('visionQuote').textContent,'暂无模型原话')
  assert.equal(nodes.get('visionLatency').textContent,'')
  feed.message({...advice,type:'director_insight',why:'看到俑阵',llm_ms:3500})
  assert.equal(nodes.get('visionState').textContent,'看清展品 · 视觉落地')
  assert.equal(nodes.get('visionLatency').textContent,'3.5s')
  assert.equal(nodes.get('visionQuote').textContent,'看到俑阵')
  feed.message({type:'director',stage:'started',reserved:'M01-01'})
  feed.message({type:'photo.status',trigger:'auto_stop',t_s:3,status:'delivered',elapsed_ms:5600})
  const thoughts=nodes.get('thoughtLog').children,actions=nodes.get('actionLog').children
  assert.equal(thoughts.length,1)
  assert.match(thoughts[0].children[1].textContent,/建议讲解「地下帝国」.*看到俑阵/)
  assert.equal(actions.length,2)
  assert.equal(actions[1].children[1].textContent,'开始讲「地下帝国」')
  assert.equal(actions[0].children[0].textContent,'00:03')
  assert.doesNotMatch(actions[0].children[1].textContent,/\d+:\d+/)
  const bundle={run_id:'saved',manifest:{offset_ms:3000,beat_titles:{'M01-01':'地下帝国'},
    track:'legacy_fixture',perception_events:[{at_s:2,hall:'一号坑',motion:'行走'}],
    actions:[{type:'signal',ms:4800,wifi:'weak',ble:'strong'}],signal:{wifi:'weak',ble:'strong'},
    playback:[{messageId:'intro',expert:'tour',received_at_ms:4100,playing_at_ms:4500,ended_at_ms:6500}]},
    wire:[{direction:'up',ms:3200,frame:{type:'user.event',payload:{requestId:'r',text:'开始导览'}}},
      {direction:'down',ms:4000,frame:{type:'world_perception',payload:{line:perceptionLine}}},
      {direction:'down',ms:4100,frame:{type:'presentation.command',messageId:'intro',payload:{text:'欢迎参观'}}}],
    decisions:[{stage:'started',at_s:1.6,reserved:'M01-01'},{...advice,at_s:2,why:'看到俑阵'}],
    frames_index:[{frame_path:'frames/01.jpg',t_s:1,result_s:2.2,status:'delivered',trigger:'manual'}],
    trace:[{t_s:0,connected:true},...[1,2,3].map(t_s=>({t_s,heard:{message_id:'intro',text:'欢迎参观'}})),
      {t_s:4,connected:false}]}
  const events=replayEvents(bundle)
  assert.equal(events.filter(e=>e.type==='command').length,1)
  assert.equal(events.find(e=>e.type==='playing').at,1.5)
  let signal,shot
  const replay=createReplay(bundle,(_,info)=>shot=info,level=>signal=level)
  replay(2.5)
  assert.equal(nodes.get('perceptionState').textContent,'回放')
  assert.deepEqual(slots(),['一号坑','—','—','行走','—'])
  assert.equal(signal.wifi,'weak')
  assert.match(shot.label,/已送达/)
  assert.equal(nodes.get('visionQuote').textContent,'看到俑阵')
  assert.ok(nodes.get('actionLog').children.some(li=>li.children[1].textContent==='开始讲「地下帝国」'))
  assert.deepEqual(log.children.map(b=>b.dataset.speaker),['你','导游'])
  assert.equal(log.children[1].dataset.active,'true')
  assert.equal(log.children[1].children[3].style.width,'50%')
  replay(4)
  assert.equal(nodes.get('perceptionState').dataset.state,'pending')
  assert.equal(log.children[1].dataset.active,'false')
  assert.equal(log.children.at(-1).dataset.speaker,'系统')
  replay(1)
  assert.deepEqual(slots(),perceptionLine.split('|'))
  assert.match(shot.label,/上传中/)
  assert.equal(signal.wifi,'full')
  assert.equal(log.children.length,1)
  assert.equal(nodes.get('visionQuote').textContent,'暂无模型原话')
  assert.equal(nodes.get('visionLatency').textContent,'')
  bundle.manifest.config={signal:{ble:'strong',wifi:'poor'}}
  replay(0)
  assert.deepEqual(signal,{ble:'strong',wifi:'poor'})
  assert.equal(nodes.get('perceptionState').dataset.state,'pending')
  assert.equal(log.children.length,0)
  assert.equal(shot,undefined)
  const refused={manifest:{offset_ms:0,playback:[
    {messageId:'a',playing_at_ms:null,reject_reason:'摘镜',reply:{phase:'rejected',cause:'notReady'}},
    {messageId:'b',playing_at_ms:null,ended_at_ms:4000,error:'TimeoutError'}]},
    wire:[
      {direction:'up',ms:100,frame:{type:'user.event',payload:{requestId:'q',text:'这是什么？'}}},
      {direction:'down',ms:500,frame:{type:'presentation.command',messageId:'a',payload:{requestId:'q',text:'战车'}}},
      {direction:'down',ms:1000,frame:{type:'bluetooth.location',payload:{area:null}}},
      {direction:'down',ms:2000,frame:{type:'bluetooth.location',payload:{area:'东端高台'}}},
      {direction:'down',ms:3000,frame:{type:'presentation.command',messageId:'b',payload:{text:'下一站'}}}]}
  assert.deepEqual(replayEvents(refused).filter(e=>['command','playing','clear','rejected'].includes(e.type))
    .map(e=>[e.at,e.type,e.data.reason]),[[.5,'rejected','摘镜'],[3,'command',undefined],[4,'clear','failed']])
  const revisit=createReplay(refused,()=>{},()=>{}),scan=nodes.get('scanStatus')
  revisit(1)
  assert.deepEqual(log.children.map(b=>b.dataset.speaker),['你','系统'])
  assert.equal(log.children[0].children[1].textContent,'已拒播')
  assert.equal(log.children[1].children[2].textContent,'已拒播 · 摘镜')
  assert.equal(scan.textContent,'已走出入口蓝牙圈（空扫）')
  assert.ok('data-outside' in scan)
  revisit(2)
  assert.equal(scan.textContent,'东端高台')
  assert.ok(!('data-outside' in scan))
  revisit(1)
  revisit(0)
  assert.equal(scan.textContent,'')
  assert.ok(!('data-outside' in scan))
  const run={manifest:{method_version:'v2.0'},trace:[],decisions:[]}
  const phaseAt=t=>{
    showHUD({}, {duration_s:100},run,{yaw_deg:0},t)
    return nodes.get('phase').textContent
  }
  for(const held of [{paused:true},{hold_kind:'transition'},{hold_kind:'announced_free_view'},{hold_unsuitable:true}]){
    const state={stage:'state',at_s:2.75,...held}
    run.decisions=[state,{stage:'state',at_s:30.1,paused:false}]
    assert.equal(phaseAt(22),directorLabel(state))
    assert.deepEqual(evidence(run,22).专家决策,[state])
    assert.equal(phaseAt(30),'等待')
    assert.deepEqual(evidence(run,31).专家决策,[])
    run.decisions.splice(1,0,advice)
    assert.equal(phaseAt(4),directorLabel(advice))
    assert.deepEqual(evidence(run,4).专家决策,[advice,state])
  }
  const playing={stage:'started',reserved:'M02-01',variant:'default_seam',at_s:31.5}
  run.trace=[31,51].map(t_s=>({t_s,connected:true,heard:{source:'导览',text:'讲解'}}))
  run.decisions.push(playing)
  for(const t of [31,51]){
    assert.equal(phaseAt(t),directorLabel(playing))
    assert.deepEqual(evidence(run,t).专家决策,[playing])
  }
  assert.equal(phaseAt(52),'等待')
  const exact={...playing,message_id:'mine',at_s:52.1}
  run.trace[1].heard.message_id='mine'
  run.decisions=[exact,{...playing,message_id:'wrong',at_s:51.8,reserved:'M03-01'}]
  assert.deepEqual(evidence(run,51).专家决策,[exact])
  assert.equal(phaseAt(51),directorLabel(exact))
  run.decisions=[playing]
  assert.deepEqual(evidence(run,51).专家决策,[playing])
  run.manifest.method_version='v1.1'
  assert.deepEqual(evidence(run,51).专家决策,[playing])
  assert.equal(phaseAt(51),directorLabel(playing))
  run.manifest.method_version='v1.1-invalid'
  assert.equal(phaseAt(51),'等待')
  assert.deepEqual(evidence(run,51).专家决策,[])
  global.document=saved
}
{
  const playback=['tour','tour','proactive_guide','qa'].map((expert,i)=>({
    expert,requestId:String(i),received_at_ms:100,playing_at_ms:200+i*100,
    tts_warm_hit:i%2===0,reply:{phase:i===1?'interrupted':'finished'}
  }))
  playback.push({reply:{phase:'failed'}})
  const groups=buildExaminerSummary({
    manifest:{track:'legacy_proxy',method_version:'v2.0',script_version:'v4.1',evidence:'real_agent',duration_s:2340,
      distance_m:123.4,playback,pending_reports:2,reconnects:1,warning_count:1,acoustic_events:[],
      actions:[{type:'submit',requestId:'3',ms:2},{type:'network',offline:true},{type:'network',offline:false},{type:'signal'}],
      director_calls_log:[{llm_ms:1200,photo:true,fallback:'expired'},{llm_ms:800,photo:false,fallback:'timeout'}]},
    decisions:[{stage:'decision',visual_grounded:true},{stage:'decision',speak_decision:'hold_unsuitable'}],
    wire:[{direction:'up',ms:10,frame:{type:'user.event',payload:{requestId:'3'}}}],
    frames_index:[{trigger:'auto_stop',status:'delivered'},{trigger:'manual',status:'failed'}]})
  assert.deepEqual(groups.map(([,rows])=>rows.map(([,v])=>v)),[
    ['39:00','123.40 m','是','v2.0 / v4.1'],
    ['0.200 / 0.200 秒','0.200 秒','待核','无记录','无记录','无记录'],
    ['2','1','1','1','1','498 ms'],
    ['2/4','250 ms','400 ms','1'],['2','1/2','1','1','1.00 秒','1','1'],
    ['1 送达 · 0 失败','0 送达 · 1 失败','1','1','1'],['2','0','1']])
  assert.equal(groups[2][1][3][0],'出入口蓝牙播报')
  const v3=buildExaminerSummary({manifest:{track:'legacy_fixture',method_version:'v2.1',script_version:'v4.2-elastic',
    capture_results:[{trigger:'script',status:'delivered'}]}})
  assert.equal(v3[0][1].at(-1)[1],'v2.1 / v4.2-elastic')
  assert.equal(v3.find(([name])=>name==='抓拍与网络')[1][0][1],'1 送达 · 0 失败')
  assert.match(readFileSync('src/evorealm/studio/web/studio.css','utf8'),/min-width:1400px\)\{#pilotState\{max-width:380px/)
  const words=['开始导览40分钟','简短点','后面讲详细点','安静','继续','结束导览','还有多久？','导览改为30分钟','这是谁？','你能把语速放慢一点吗？']
  const wire=words.map((text,i)=>({direction:'up',ms:100,frame:{type:'user.event',payload:{requestId:'q'+i,text}}}))
  wire.push({direction:'down',ms:300,frame:{type:'assistant.tool',payload:{requestId:'q9',name:'venue.tour_control'}}})
  const replies=words.map((_,i)=>({requestId:'q'+i,expert:'qa',playing_at_ms:200+i*100}))
  const qa=buildExaminerSummary({manifest:{playback:replies},wire}).find(([name])=>name==='讲解完成度')[1]
  assert.deepEqual(qa.slice(-2),[['问答次数','1'],['提问到起播中位（含传图）','900 ms']])
  assert.ok(buildExaminerSummary({manifest:{},decisions:null}).every(([,rows])=>rows.every(([,v])=>v==='无记录')))
}
console.log(JSON.stringify(routes))
