// Circular spatial waveguide projection field in the 480 x 640 reference canvas.
// All inputs are in the same 480 x 640 reference space, including nested slots.
import {clamp} from './fpv_player.js'

export function field(x,y,q=1,k=.80,delta=.40,shape='circle'){
  const dy=shape==='horizontal'?0:(y-320)/(shape==='ellipse'?640:240)
  const r=Math.min(1,Math.hypot((x-240)/240,dy))
  return 1+q*delta*(1-Math.sqrt(1-(k*r)**2))/(1-Math.sqrt(1-k*k))
}
export function glyph(x,baseline,size,advance,q=1,shape='circle'){
  const y=baseline-size/2,h=(x-240)/24
  const sample=u=>field(u,y,q,.8,.4,shape)
  const scale=sample(x)
  let integral=sample(240)+scale
  for(let i=1;i<24;i++)integral+=(i%2?4:2)*sample(240+i*h)
  return {x:240+h*integral/3,y:baseline,size:size*scale,advance:advance*scale,rotation:0}
}

// Invert the integral at the two physical edges. Do not stretch a rasterized line.
const sources=new Map()
function sourceX(edge,baseline,size,q){
  if(!q)return edge
  const key=[edge,baseline,size,q].join(',')
  if(sources.has(key))return sources.get(key)
  let lo=0,hi=480
  for(let i=0;i<32;i++){
    const mid=(lo+hi)/2
    if(glyph(mid,baseline,size,0,q,'ellipse').x<edge)lo=mid
    else hi=mid
  }
  const value=(lo+hi)/2
  // Scrolling baselines vary continuously. Bound the cache over long walks.
  if(sources.size>=512)sources.clear()
  sources.set(key,value)
  return value
}
export function safeSourceWidth(left,right,y,size,q){
  return sourceX(right,y,size,q)-sourceX(left,y,size,q)-2
}
export const green='#40FF5E'
const segmenter=new Intl.Segmenter('zh',{granularity:'grapheme'})
const font=(size,weight)=>weight+' '+size+'px "Arial Narrow",sans-serif'
export function wrap(c,text,width,size,tracking=0){
  c.font=font(size,400)
  const measure=s=>Array.from(segmenter.segment(s)).reduce((acc,{segment})=>acc+c.measureText(segment).width+tracking*size,0)
  let start=0,line='',w=0
  const lines=[]
  for(const {segment:ch,index} of segmenter.segment(text)){
    const advance=c.measureText(ch).width+tracking*size
    if(ch==='\n'||(line&&w+advance>width)){
      if(ch!=='\n'&&/[A-Za-z0-9]/.test(ch)){
        const sp=line.lastIndexOf(' ')
        if(sp>0){
          const head=line.slice(0,sp),rest=line.slice(sp+1)
          lines.push({text:head,start,justify:false})
          start=index-rest.length
          line=rest+ch
          w=measure(line)
          continue
        }
      }
      lines.push({text:line,start,justify:ch!=='\n'})
      start=index;line='';w=0
      if(ch==='\n'){start++;continue}
    }
    line+=ch;w+=advance
  }
  if(line)lines.push({text:line,start})
  return lines
}

export function typeset(c,text,y,size,{left=24,right=456,align=.5,weight=400,q=.1,
  tracking=0,justify=false,bright=Infinity,color=green,tail=false}={}){
  if(!text)return
  const a=sourceX(left,y,size,q),b=sourceX(right,y,size,q)
  c.font=font(size,weight)
  const atoms=Array.from(segmenter.segment(text),({segment,index})=>({
    ch:segment,index,width:c.measureText(segment).width
  }))
  let gap=tracking*size
  let width=atoms.reduce((w,ch)=>w+ch.width+gap,-gap)
  if(width>b-a&&!justify&&!tracking){
    const mark={ch:'…',width:c.measureText('…').width,index:0}
    while(atoms.length&&width+mark.width>b-a)width-=(tail?atoms.shift():atoms.pop()).width
    if(tail)atoms.unshift(mark)
    else atoms.push(mark)
    width+=mark.width
  }
  if((justify||width>b-a)&&atoms.length>1){
    gap+=(b-a-width)/(atoms.length-1)
    width=b-a
  }
  let x=a+(b-a-width)*align
  // Anchor the edge of the actual projected glyph, including its scaled
  // advance. The integral at its source edge differs by a sub-pixel amount.
  let offset=0
  if(atoms.length&&align!==.5){
    const w=atoms[align===0?0:atoms.length-1].width
    const edge=glyph(align===0?x+w/2:x+width-w/2,y,size,w,q,'ellipse')
    offset=align===0?left-edge.x+edge.advance/2:right-edge.x-edge.advance/2
  }
  for(const {ch,index,width:w} of atoms){
    const g=glyph(x+w/2,y,size,w,q,'ellipse')
    c.font=font(g.size,weight)
    c.fillStyle=index<bright?color:color+'68'
    c.fillText(ch,g.x+offset,g.y)
    x+=w+gap
  }
}

export function ease(progress,x1=.4,x2=.2){
  if(progress<=0||progress>=1)return clamp(progress,0,1)
  let lo=0,hi=1
  for(let i=0;i<24;i++){
    const t=(lo+hi)/2,u=1-t
    if(3*u*u*t*x1+3*u*t*t*x2+t**3<progress)lo=t
    else hi=t
  }
  return lo*lo*(3-2*lo)
}

// Subtitle highlight schedule uses UTF-16 offsets, not glyph counts.
export function spokenAt(length,time,duration){
  if(!length||!duration)return 0
  const steps=Math.min(length,Math.max(1,Math.floor(duration/34)))
  const delay=Math.max(34,Math.floor(duration/steps))
  return time>=duration?length:Math.floor(length*Math.floor(time/delay)/steps)
}
