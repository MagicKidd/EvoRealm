import assert from 'node:assert/strict'
import {autopilot} from '../src/evorealm/studio/web/autopilot.js'
import {batchReason} from '../src/evorealm/studio/web/batch.js'
import {liveWalk} from '../src/evorealm/studio/web/live.js'

function walk({events=[],config={},endX=100,gaze=null}={}){
  const point={x_m:100,y_m:2.5,t_s:0,yaw_deg:0,pitch_deg:-5,crowd_density:.2}
  const route={duration_s:360,events,waypoints:[
    {...point,gaze_offset_deg:gaze},{...point,t_s:15,x_m:endX},{...point,t_s:360,x_m:endX}]}
  const state={online:true,stable:true},player={...point},sent=[],saves=[]
  let t=0
  const pilot=autopilot({route,venue:{venue_id:'pit1'},path:{inbound:[point],outbound:[]},player,
    config:{target:'demo',commandless_start:true,...config},now:()=>t,read:()=>state,
    step:(_dt,p)=>Object.assign(player,p),dispatch:e=>{sent.push(e);return true},
    progress(){},stop:r=>saves.push(r)})
  function advance(s,updates={}){t=s;Object.assign(state,updates);pilot.advance();return pilot.phase}
  assert.equal(advance(1),'READY')
  assert.equal(advance(2),'START')
  pilot.receive({type:'director',stage:'activation',task_id:'r',at_s:2,automatic:true})
  const commission=n=>pilot.receive({type:'director',stage:'state',commission_s:n})
  commission(2400)
  assert.equal(advance(3),'ROUTE')
  return {pilot,advance,commission,sent,saves,player}
}

{
  const w=walk()
  assert.equal(w.advance(363),'CLOSING')
  w.advance(364)
  w.advance(369,{thinking:true})
  w.advance(370,{thinking:false})
  assert.equal(w.advance(377.9),'CLOSING')
  assert.equal(w.advance(378),'SAVE')
  assert.deepEqual(w.saves,['observation_complete'])
  assert.match(batchReason({end_reason:w.saves[0]}),/非全程完播/)
}
for(const [seconds,wait_for_end,expected] of [[2400,false,'observation_complete'],
  [450,false,'closing_timeout'],[300,false,'closing_timeout'],[2400,true,'closing_timeout']]){
  const w=walk({config:{wait_for_end}})
  w.advance(363,{busy:true})
  w.commission(seconds)
  assert.equal(w.advance(407),'CLOSING')
  w.advance(408)
  if(expected==='closing_timeout'){
    assert.equal(w.advance(473,{busy:false}),'CLOSING')
    w.advance(483)
  }
  assert.deepEqual(w.saves,[expected])
}
{
  const w=walk({events:[
    {t_s:0,kind:'wear_toggle',wearing:false,when:{on_get_frame:1,offset_ms:100}},
    {t_s:0,kind:'user_question',with_photo:true,text:'哪一尊',when:{on_get_frame:1,offset_ms:300}},
    {t_s:0,kind:'stray_hall_beacon',when:{on_get_frame:2,offset_ms:0}}]})
  assert.equal(w.sent.length,0)
  w.pilot.receive({type:'twin',event:'get_frame',request_id:'a'})
  const frame=id=>({type:'wire',data:{direction:'down',frame:{type:'device.get_frame',payload:{requestId:id}}}})
  w.pilot.receive(frame('a'))
  w.advance(3.09)
  assert.equal(w.sent.length,0)
  w.advance(3.1)
  assert.equal(w.sent[0].wearing,false)
  w.advance(3.3)
  assert.equal(w.sent[1].with_photo,true)
  assert.equal(w.sent.length,2)
  w.pilot.receive(frame('b'))
  w.advance(3.32)
  assert.equal(w.sent[2].kind,'stray_hall_beacon')
}
{
  const w=walk({events:[{t_s:0,kind:'camera_fault',when:{after_speech_s:25}},
    {t_s:0,kind:'user_stop_tap',when:{tour_remaining_window_s:[2,3]}},
    {t_s:0,kind:'wear_toggle',wearing:false,when:{on_speech_end:1,offset_s:2}}]})
  w.advance(28,{speechSeconds:25,tourPlaying:false})
  assert.equal(w.sent.length,0)
  w.advance(28.1,{tourPlaying:true,tourRemaining:4})
  w.advance(29,{tourRemaining:2.5})
  assert.deepEqual(w.sent.map(e=>e.kind),['camera_fault','user_stop_tap'])
  const speech=(expert,reason)=>{
    w.pilot.receive({type:'presentation.command',expert,messageId:'speech'})
    w.pilot.receive({type:'audio.clear',messageId:'speech',reason})
  }
  speech('tour','interrupted')
  speech('qa','finished')
  w.advance(31,{tourPlaying:false})
  assert.equal(w.sent.length,2)
  speech('tour','finished')
  w.advance(32.99)
  assert.equal(w.sent.length,2)
  w.advance(33)
  assert.equal(w.sent[2].kind,'wear_toggle')
}
{
  const w=walk({events:[{t_s:1,kind:'gps_stale_replay'}],endX:118,gaze:55})
  w.advance(4,{online:false})
  w.advance(10)
  assert.equal(w.player.yaw_deg,55)
  assert.equal(w.player.x_m,108.4)
  assert.equal(w.player.y_m,2.5)
  assert.equal(w.sent.length,0)
  w.advance(11,{online:true})
  assert.equal(w.sent[0].kind,'gps_stale_replay')
}

// Exercise the real change listeners without a connection or a running browser.
const controls={}
const el=id=>controls[id]??=Object.assign(new EventTarget(),{children:[],parentElement:{},dataset:{}})
globalThis.document={getElementById:el,body:{hasAttribute:()=>false},addEventListener(){}}
globalThis.window=new EventTarget()
globalThis.navigator??={userAgent:''}
globalThis.WebSocket??={OPEN:1}
const profile=el('realProfile')
profile.options=[{value:'glasses_stage2_full'},{value:'glasses_v1_digital_twin'}]
Object.defineProperty(profile,'selectedOptions',{get:()=>profile.options.filter(o=>o.value===profile.value)})
profile.value=profile.options[0].value
el('target').value='demo'
liveWalk({})
function select(track){
  el('target').value=track
  el('target').dispatchEvent(new Event('change'))
  return el('autoCapture').checked
}
assert.equal(select('demo'),false)
assert.equal(select('custom_ws'),false)
el('autoCapture').checked=true
el('autoCapture').onchange()
assert.equal(select('demo'),true)
assert.equal(select('custom_ws'),true)
console.log('V1 pilot timing, commandless windows, movement and ambient capture passed')

{
  const w=walk({config:{natural_head:false},endX:115,events:[{kind:'user_stop_tap',t_s:3}]})
  const inject=(kind,params)=>w.pilot.inject({kind,params,inject_id:kind})
  w.advance(4)
  assert.equal(inject('pause_here',{duration_s:8}),'')
  inject('turn_head',{duration_s:2,yaw_delta_deg:-60,pitch_deg:22})
  inject('crowd_burst',{duration_s:3,crowd_density:.93})
  w.advance(5)
  assert.deepEqual([w.player.speed_mps,w.player.x_m,w.player.yaw_deg,w.player.pitch_deg,w.player.crowd_density],
    [0,101,-60,22,.93])
  w.advance(11)
  assert.deepEqual([w.pilot.time,w.player.yaw_deg,w.player.pitch_deg,w.player.crowd_density,w.sent.length],[1,0,-5,.2,0])
  inject('pace_scale',{scale:1.5,duration_s:3})
  w.advance(13)
  assert.equal(w.pilot.time,2.5)
  assert.equal(w.player.speed_mps,1.78*1.5)
  w.advance(15)
  assert.equal(w.pilot.time,5)
  assert.equal(w.sent.length,1)
  assert.equal(w.pilot.active,true)
  w.advance(25) // reach the walking segment endpoint before the final dwell
  assert.equal(w.advance(370),'CLOSING')
  w.advance(371)
  w.advance(379)
  assert.deepEqual(w.saves,['observation_complete'])
}
{
  const w=walk()
  for(const t of [3,63]){
    w.advance(t)
    assert.equal(w.pilot.inject({kind:'pause_here',params:{duration_s:60}}),'')
  }
  w.advance(123)
  assert.match(w.pilot.inject({kind:'pause_here',params:{duration_s:1}}),/120/)
  w.advance(124)
  assert.equal(w.pilot.time,1)
}

const {walkStart}=await import('../src/evorealm/studio/web/route_editor.js')
for(const value of [.46,0,.95,NaN,undefined,null]){
  assert.equal(walkStart({crowd_density:value}).crowd_density,Number.isFinite(value)?value:.2)
}
for(const late of [true,false]){
  const p={t_s:0,x_m:182,y_m:2.5,yaw_deg:90,pitch_deg:-13,crowd_density:.46}
  const route={duration_s:210,waypoints:[p,{...p,t_s:210}],events:[
    {t_s:62,kind:'turn_head',yaw_deg:90},{t_s:90,kind:'crowd_shuffle',crowd_density:.86}]}
  let t=0,saved,progress
  const player={...p}
  const pilot=autopilot({route,venue:{venue_id:'pit1'},path:{inbound:[p],outbound:[]},player,
    config:{target:'demo',commandless_start:true,natural_head:false},now:()=>t,
    read:()=>({online:true,stable:true,session:t}),step:(_,goal)=>Object.assign(player,goal),
    progress:r=>{progress=r},dispatch:()=>assert.fail('synthetic command'),stop:r=>{saved=r}})
  function advance(at){t=at;pilot.advance()}
  advance(1);advance(2);advance(3);advance(65)
  assert.equal(pilot.phase,'ROUTE')
  assert.equal(pilot.ledger[0].status,'executed')
  if(late){
    pilot.receive({type:'director',stage:'activation',task_id:'r',at_s:t,automatic:true})
    pilot.receive({type:'director',stage:'state',commission_s:2400})
  }
  advance(93)
  assert.equal(pilot.ledger[1].status,'executed')
  advance(213);advance(214);advance(222)
  assert.equal(progress.route_t_s,210)
  assert.equal(progress.unactivated_until_s,late?62:210)
  assert.equal(saved,late?'observation_complete':'auto_start_missed')
}

// Pauses and slow pace share 120 s. Overlap consumes wall time only once.
{
  const w=walk()
  const slow=()=>w.pilot.inject({kind:'pace_scale',params:{scale:.3,duration_s:60}})
  const pause=duration_s=>w.pilot.inject({kind:'pause_here',params:{duration_s}})
  assert.equal(slow(),'')
  w.advance(63)
  assert.equal(slow(),'')
  w.advance(123)
  assert.match(pause(37),/120/)
  assert.equal(pause(36),'')
  assert.match(slow(),/120/)
  w.advance(159)
  assert.equal(w.pilot.time,36)
}
{
  const w=walk()
  for(const t of [3,63]){
    w.advance(t)
    assert.equal(w.pilot.inject({kind:'pause_here',params:{duration_s:60}}),'')
    assert.equal(w.pilot.inject({kind:'pace_scale',params:{scale:.3,duration_s:60}}),'')
  }
  w.advance(123)
  assert.equal(w.pilot.time,0)
}
for(const allow_live_inject of [false,true]){
  const w=walk({config:{allow_live_inject}})
  w.advance(363,{thinking:true})
  for(const t of [408,433,482])assert.equal(w.advance(t),'CLOSING')
  assert.equal(w.advance(483),'SAVE')
  assert.deepEqual(w.saves,['closing_timeout'])
}
for(const flag of ['busy','injectPending']){
  const w=walk({config:{allow_live_inject:true}})
  w.advance(363,{sending:true})
  assert.equal(w.advance(408,{sending:false,[flag]:true}),'CLOSING')
  assert.equal(w.advance(432.9),'CLOSING')
  assert.equal(w.advance(433),'SAVE')
  assert.deepEqual(w.saves,['observation_complete'])
}
{
  const w=walk({config:{allow_live_inject:true}})
  w.advance(363,{thinking:true})
  assert.equal(w.advance(408),'CLOSING')
  assert.equal(w.advance(411,{thinking:false,busy:true}),'CLOSING')
  assert.equal(w.advance(415,{busy:false}),'SAVE')
}
