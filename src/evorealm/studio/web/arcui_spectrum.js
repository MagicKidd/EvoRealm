// 6-band Hann-windowed 2048-point radix-2 FFT spectrum analyzer. Web Audio's built-in
// FFT uses a different window, so take the PCM samples before transforming.
const edges=[70,180,360,700,1400,2800,7000]
const norms=[20.20320176,37.88247836,18.25070398,12.96489189,4.19517128,1.78224929]
const hann=Float64Array.from({length:2048},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/2047))
export function spectrum(sampleRate){
  const real=new Float64Array(2048),imaginary=new Float64Array(2048)
  const limits=edges.map(hz=>Math.min(1025,Math.ceil(hz*2048/sampleRate)))
  return (samples,rms)=>{
    if(rms<=.002)return [0,0,0,0,0,0]
    imaginary.fill(0)
    for(let i=0,j=0;i<2048;i++){
      real[j]=samples[i]*hann[i]
      let bit=1024
      while(j&bit){j^=bit;bit>>=1}
      j^=bit
    }
    for(let length=2;length<=2048;length*=2){
      const angle=-2*Math.PI/length,wr0=Math.cos(angle),wi0=Math.sin(angle)
      for(let base=0;base<2048;base+=length){
        let wr=1,wi=0
        for(let a=base;a<base+length/2;a++){
          const b=a+length/2
          const vr=real[b]*wr-imaginary[b]*wi,vi=real[b]*wi+imaginary[b]*wr
          real[b]=real[a]-vr;imaginary[b]=imaginary[a]-vi
          real[a]+=vr;imaginary[a]+=vi
          const next=wr*wr0-wi*wi0
          wi=wr*wi0+wi*wr0;wr=next
        }
      }
    }
    return norms.map((norm,band)=>{
      let sum=0
      const start=limits[band],end=limits[band+1]
      for(let i=start;i<end;i++)sum+=real[i]**2+imaginary[i]**2
      return end===start?0:Math.min(1,Math.sqrt(sum/(end-start))/norm)**.65
    })
  }
}
