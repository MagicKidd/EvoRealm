// Sound pressure is relative, not calibrated SPL. No microphone or speech service.
const $=id=>document.getElementById(id)
const fragments=['这边走别挤','嗯？','导游在那边']

export function disturbance(kind,periodic=false){
  if(kind==='vad_false_trigger')return {type:kind,periodic,text:''}
  return {type:'ambient_asr_bleed',periodic,text:fragments[Math.floor(Math.random()*fragments.length)]}
}

export function periodicNoise(level,elapsed,random=Math.random,automatic=false){
  if(automatic)return
  const interval={hall:45,peak:15}[level]
  if(!interval||elapsed<interval)return
  return disturbance(random()<(level==='peak'?.45:.2)?'ambient_asr_bleed':'vad_false_trigger',true)
}

// Decoded loops use the audio clock, independent of frame rate and timers.
export function acoustics(send,report,canHear){
  let ctx,volume,revision=0,nextFrom=0,bleedUntil=0,automatic=false
  const cache=new Map(),beds=new Set()
  function enable(){
    if(!ctx){
      ctx=new AudioContext()
      volume=ctx.createGain()
      volume.gain.value=$('noiseVolume').valueAsNumber/100
      volume.connect(ctx.destination)
    }
    return ctx.resume()
  }
  function load(name){
    if(!cache.has(name)){
      const audio=ctx
      cache.set(name,fetch('/assets/'+name+'.mp3').then(r=>{
        if(!r.ok)throw Error('音频不可用')
        return r.arrayBuffer()
      }).then(data=>audio.decodeAudioData(data)).catch(error=>{cache.delete(name);throw error}))
    }
    return cache.get(name)
  }
  function fade(seconds){
    // A mute during crossfade must silence both loops.
    for(const layer of beds){
      if(layer.fading&&seconds===.4)continue
      layer.fading=true
      const now=ctx.currentTime
      layer.gain.cancelAndHoldAtTime(now)
      layer.gain.linearRampToValueAtTime(0,now+seconds)
      layer.source.stop(now+seconds)
    }
  }
  async function sound(){
    const rev=++revision
    const level=$('noise').value
    if(!$('bed').checked||level==='quiet')return fade(.035)
    try{
      await enable()
      if(rev!==revision)return
      const buffer=await load('crowd_'+level)
      if(rev!==revision)return
      fade(.4)
      const source=ctx.createBufferSource(),gain=ctx.createGain()
      source.buffer=buffer;source.loop=true
      source.connect(gain).connect(volume)
      gain.gain.setValueAtTime(0,ctx.currentTime)
      gain.gain.linearRampToValueAtTime(1,ctx.currentTime+.4)
      source.start()
      const layer={gain:gain.gain,source}
      beds.add(layer)
      source.onended=()=>beds.delete(layer)
    }catch{
      if(rev!==revision)return
      fade(.035);$('bed').checked=false
      report('展厅人声加载失败，请重新打开人声')
    }
  }
  async function trigger(msg){
    send(msg)
    const index=msg.fragment_id?['b1','b2','b3'].indexOf(msg.fragment_id):fragments.indexOf(msg.text)
    const name=msg.type==='vad_false_trigger'?'cough':['pass','hmm','guide'][index]
    if(!name)return
    try{
      const ready=enable(),audio=ctx
      await ready
      if(ctx!==audio)return
      const buffer=await load(name)
      if(ctx!==audio)return
      const source=ctx.createBufferSource()
      source.buffer=buffer;source.connect(volume);source.start()
    }catch{if(ctx)report('本地干扰音效未能播放')}
  }
  $('bed').onchange=sound
  $('noiseVolume').oninput=()=>{
    const n=$('noiseVolume').valueAsNumber
    $('volumeLabel').textContent=n+'%'
    if(ctx)volume.gain.setTargetAtTime(n/100,ctx.currentTime,.02)
  }
  function syncLevel(){
    const level=$('noise').value
    for(const button of $('noiseSeg').children)button.setAttribute('aria-pressed',String(button.dataset.level===level))
    $('bed').disabled=level==='quiet'
    $('bed').checked=level!=='quiet'
    $('periodic').disabled=automatic||level==='quiet'
    if(automatic||level==='quiet')$('periodic').checked=false
    $('periodic').onchange()
  }
  $('periodic').onchange=()=>{
    nextFrom=performance.now()
    $('noiseHint').textContent=automatic?'仅剧本串音':$('periodic').checked?($('noise').value==='peak'?'每 15 秒':'每 45 秒'):'仅手动触发'
  }
  $('noiseSeg').onclick=e=>{
    const level=e.target.dataset.level
    if(!level||$('noise').disabled||level===$('noise').value)return
    $('noise').value=level
    $('noise').dispatchEvent(new Event('change'))
  }
  $('noise').onchange=()=>{
    nextFrom=performance.now()
    syncLevel()
    sound()
    send({type:'noise',value:$('noise').value})
  }
  $('voice').onchange=()=>send({type:'voice',value:$('voice').value})
  for(const [id,kind] of [['cough','vad_false_trigger'],['bleed','ambient_asr_bleed']]){
    $(id).onclick=()=>{
      if(!canHear())return report('当前已摘镜/切后台/断网，未收音')
      if(id==='bleed'){
        const now=performance.now()
        if(now<bleedUntil)return report('串音已提交，请稍候')
        bleedUntil=now+1500
      }
      trigger(disturbance(kind))
    }
  }
  function stop(){
    revision++
    if(ctx)ctx.close()
    beds.clear()
    ctx=volume=null
    automatic=false
    $('noise').value='quiet'
    syncLevel()
  }
  window.addEventListener('pagehide',stop)
  return {
    unlock(){enable().catch(()=>report('请允许音频播放'))},
    start(scripted=false){
      automatic=scripted
      if(automatic){
        $('periodic').disabled=true
        $('periodic').checked=false
        $('periodic').onchange()
      }
      nextFrom=performance.now();bleedUntil=0
    },
    stop,
    trigger,
    tick(){
      if(!$("periodic").checked)return
      const now=performance.now()
      const msg=periodicNoise($('noise').value,(now-nextFrom)/1000,Math.random,automatic)
      if(msg){nextFrom=now;trigger(msg)}
    }
  }
}
