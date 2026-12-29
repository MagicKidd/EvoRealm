import {spectrum} from './arcui_spectrum.js'

export const clamp=(x,min,max)=>Math.max(min,Math.min(max,x))
export const clock=t=>[Math.floor(t/60),Math.floor(t%60)].map(x=>String(x).padStart(2,'0')).join(':')
export const angle=(a,b)=>((b-a)%360+540)%360-180
export const gaitIndex=s=>['STOPPED','SLOW','NORMAL','FAST'].indexOf(s?.split('_')[0])
export const speeds=[0,.58,1.2,1.78]

export function traceIndex(points,t){
  let i=-1,end=(points?.length||0)-1
  while(i<end){
    const m=Math.ceil((i+end)/2)
    if((points[m].t_s??m)<=t)i=m
    else end=m-1
  }
  return i
}
// Missing seconds have no observation. Only pose interpolates across gaps.
export function traceAt(points,t){
  const i=traceIndex(points,t)
  if(i>=0&&Math.floor(points[i].t_s??i)===Math.floor(t))return points[i]
}

export function pose(route,t,trace){
  const points=trace?.length?trace:route.waypoints
  const i=Math.max(0,traceIndex(points,t))
  const a=points[i],b=points[i+1]||(trace?.length&&a.t_s===route.duration_s-1?route.waypoints.at(-1):a)
  const f=a===b?0:clamp((t-a.t_s)/(b.t_s-a.t_s),0,1)
  const p={...a.pos||a},q=b.pos||b
  for(const k of ['x_m','y_m','pitch_deg']) p[k]+=(q[k]-p[k])*f
  p.yaw_deg+=angle(p.yaw_deg,q.yaw_deg)*f
  if(!trace?.length){
    p.true_speed_mps=a===b?0:Math.hypot(a.x_m-b.x_m,a.y_m-b.y_m)/(b.t_s-a.t_s)
    for(const e of route.events){
      if(t<e.t_s||t>=e.t_s+(e.duration_s??1)) continue
      if(e.kind==='crowd_shuffle') p.crowd_density=e.crowd_density??p.crowd_density
      if(e.kind==='turn_head'&&e.t_s!==a.t_s&&e.yaw_deg!=null){
        const w=Math.min(1,2*(t-e.t_s),2*(e.t_s+(e.duration_s??1)-t))
        p.yaw_deg+=angle(p.yaw_deg,e.yaw_deg)*w
        p.pitch_deg+=((e.pitch_deg??p.pitch_deg)-p.pitch_deg)*w
      }
    }
  }
  return p
}

// Integrate wall-clock frame deltas, never multiply the absolute route
// time by a changing sensor frequency. A paused redraw advances zero.
export function advancePhase(phase,dt,p,sensor){
  const speed=p.true_speed_mps??speeds[gaitIndex(p.motion||p.gait)]??0
  if(speed<.01)return phase
  return (phase+dt*2*Math.PI*(sensor?.cadence_hz||1.1+speed*.62))%(2*Math.PI)
}

export function cameraPose(p,phase,sensor,rate=1,enabled=true,stride){
  if(stride){
    // The 0.45 m body sweep leaves 0.28 m even at the inset east rail.
    // A 0.15 m eye sphere plus 12 mm sway stays inside that clearance.
    const a=enabled?stride.amplitude:0,yaw=p.yaw_deg*Math.PI/180
    const sway=Math.min(.012,.45-.17-.15)*a*Math.sin(stride.phase)
    const step=2*stride.phase
    return {...p,x_m:p.x_m-sway*Math.sin(yaw),y_m:p.y_m+sway*Math.cos(yaw),
      z_m:1.65+a*(.020*Math.sin(step)+.003*Math.sin(2*step)),
      pitch_deg:p.pitch_deg+.25*a*Math.cos(step)}
  }
  const speed=p.true_speed_mps??speeds[gaitIndex(p.motion||p.gait)]??0
  const amp=!enabled||speed<.01?0:Math.min(1,(sensor?.rms??speed)/1.8)/Math.max(1,rate)
  return {...p,z_m:1.65+.036*amp*Math.sin(phase),pitch_deg:p.pitch_deg+.42*amp*Math.cos(phase)}
}

export function pairedEvents(events){
  const result=events.slice()
  const shots=new Set(events.filter(e=>e.kind==='photo_capture').map(e=>e.t_s))
  for(const e of events){
    if(e.kind==='user_question'&&e.with_photo&&!shots.has(e.t_s)){
      result.push({kind:'photo_capture',t_s:e.t_s})
      shots.add(e.t_s)
    }
  }
  return result.sort((a,b)=>a.t_s-b.t_s)
}

export const tracks={'蓝牙':'#6a9bff','导览':'#61d99c','问答':'#c2a2fc','沉默':'#384e5a','走动压后':'#e4ab55','静音':'#86929b'}
export function channel(row){
  if(!row) return '沉默'
  const h=row.heard
  if(h?.text) return h.source
  const reason=[h?.reason,row.decision?.reason].join(' ')
  if(/quiet|mute|安静|静音/.test(reason)) return '静音'
  if(/walk|mov|走动/.test(reason)) return '走动压后'
  return '沉默'
}

export const currentSlice=(run,t)=>run?.audio_slices?.find(s=>s.source_type==='minimax'&&
  s.path?.endsWith('.mp3')&&t>=s.start_s&&t<s.end_s)

export function audioSource(run,t){
  return currentSlice(run,t)?'录制语音':'本段无录制音频'
}

export function sound(report){
  const audio=new Audio()
  let ref='',context,meter,blob,pending
  function unlock(){
    if(!globalThis.AudioContext)return
    context??=new AudioContext()
    context.resume().catch(()=>report('请允许音频播放'))
  }
  function stop(){
    audio.pause()
    if(pending){pending.abort();pending=null;ref=''}
  }
  // Studio FileResponse can return HTTP 200 to byte-range requests. Repeated
  // seeks on that stream restart it at zero. Buffer one local slice for seeking.
  async function loadSlice(url){
    const controller=pending=new AbortController()
    try{
      const response=await fetch(url,{signal:controller.signal})
      if(!response.ok)throw Error(response.statusText)
      const file=await response.blob()
      if(pending===controller)audio.src=blob=URL.createObjectURL(file)
    }catch(error){
      if(pending===controller)report('本段录制音频读取失败 · '+error.message)
    }finally{
      if(pending===controller)pending=null
    }
  }
  function sync(run,t,speed){
    const slice=currentSlice(run,t)
    if(!slice)return stop()
    const url='/api/runs/'+run.run_id+'/audio/'+encodeURIComponent(slice.path.split('/').pop())
    if(ref!==url){
      stop()
      if(blob){URL.revokeObjectURL(blob);blob=null}
      ref=url
      audio.removeAttribute?.('src')
      if(context)loadSlice(url)
      else audio.src=url
      audio.onerror=()=>report('本段录制音频读取失败')
    }
    if(pending||!audio.src)return
    meter??=voiceMeter(context,audio)
    audio.playbackRate=speed
    const offset=t-slice.start_s
    if(!audio.seeking&&Math.abs(audio.currentTime-offset)>.3)audio.currentTime=offset
    if(audio.paused&&!audio.error)audio.play().catch(e=>{if(e.name!=='AbortError')report(e.message)})
  }
  return {sync,stop,unlock,sample:()=>meter?.read()}
}

// Local media only. Keep audio on the native path when Web Audio is suspended.
export function voiceMeter(context,audio){
  if(context?.state!=='running')return
  const analyser=context.createAnalyser(),source=context.createMediaElementSource(audio)
  source.connect(context.destination)
  source.connect(analyser)
  analyser.fftSize=2048
  const samples=new Float32Array(analyser.fftSize),analyse=spectrum(context.sampleRate)
  let energy=0
  return {
    close(){source.disconnect()},
    read(){
      if(audio.paused||audio.ended||audio.readyState<2)return
      analyser.getFloatTimeDomainData(samples)
      let sum=0
      for(const x of samples)sum+=x*x
      const rms=Math.sqrt(sum/samples.length)
      const level=clamp((rms-.004)/.096,0,1)**.7 // Perceptual RMS speech energy curve
      energy=Math.max(level,energy*.72+level*.28)
      // Only RIGHT reads bands, synchronously before the next sample.
      return {energy,get bands(){return analyse(samples,rms)},time:audio.currentTime,duration:audio.duration}
    }
  }
}
