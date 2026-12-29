// Procedural Canvas2D harmonic voice ribbon for live waveguide speech energy.
import {clamp} from './fpv_player.js'
const {sin,cos,PI}=Math
export function voiceSurface(){
  let activity=0,velocity=0,flow=0
  const x=new Float32Array(3321),y=new Float32Array(3321),light=new Float32Array(3321)
  return (c,target,elapsed)=>{
    const dt=clamp(elapsed,0,.25),prev=activity,w=target>prev?14:10
    const d=prev-target,k=velocity+w*d,decay=Math.exp(-w*dt)
    activity=clamp(target+(d+k*dt)*decay,0,1)
    velocity=activity===0||activity===1?0:(velocity-w*k*dt)*decay
    flow+=dt*.65*(1+.7*(prev+activity))
    const t=flow*PI/2,turn=.08*sin(t),detail=.65*activity
    for(let j=0;j<=80;j++){
      const u=j*PI/40,b=u+.22*activity*sin(u-t),back=sin(u-t)
      const wave=(.08+.92*activity)*(.85+.15*sin(u-t+.6*activity))
      const fly=wave*Math.max(0,-sin(u))**4*(38+24*sin(3*b+t+.5*activity))
      const lower=.24+.38*(sin(u)+1),rim=.4+.6*Math.max(0,cos(u-t))**3
      const a=2*b+t+.65*activity
      for(let i=0;i<=40;i++){
        const v=i/20-1,n=i*81+j
        const s3=(1-detail)*sin(3*b-t+1.8*v)+detail*sin(5*b+2*t+.6*activity+1.8*v)
        const s4=(1-detail)*sin(4*b+2*t+2*v)+detail*sin(6*b-t+2*v)
        const radius=70+19*v+wave*(20*s3+4*s4)
        const theta=u+wave*(.32*sin(a+2.8*v)+.23*v*back)
        const px=radius*cos(theta)+wave*13*sin(a)*v,py=radius*sin(theta)-fly*((v+1)/2)**2
        const z=wave*(34*sin(a+3.8*v+.7)+v*21*back),rz=z*cos(turn)-px*sin(turn)
        const scale=420/(420-rz)
        x[n]=(px*cos(turn)+z*sin(turn))*scale
        y[n]=(py*cos(.25)-rz*sin(.25))*scale
        const glow=lower*(.45+.55*Math.abs(sin(3*b-t+2.8*v)))
        light[n]=(.32+.68*activity)*glow*((1-v*v)*rim+(.3+.7*(1-v*v))*(i===0||i===40?1:.5))
      }
    }
    c.save();c.scale(70/210,70/210);c.strokeStyle='#00ff00';c.lineWidth=1.35
    for(let i=0;i<=40;i++)for(let j=0;j<80;j+=4){
      const n=i*81+j
      c.globalAlpha=Math.min(1,light[n+2])
      c.beginPath();c.moveTo(x[n],y[n])
      for(let p=n+1;p<=n+4;p++)c.lineTo(x[p],y[p])
      c.stroke()
    }
    c.restore()
  }
}
