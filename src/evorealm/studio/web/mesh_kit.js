// Unit meshes. Interleaved xyz + unit normal, triangles, local +X faces forward.
// A profile row is [height, x radius, y radius, x offset, y offset].
const tau=2*Math.PI
function unit(x,y,z){
  const r=Math.hypot(x,y,z)
  return [x/r,y/r,z/r]
}
function normal(a,b,c){
  const [x,y,z]=b.map((v,i)=>v-a[i]),[u,v,w]=c.map((t,i)=>t-a[i])
  return unit(y*w-z*v,z*u-x*w,x*v-y*u)
}
function face(out,a,b,c,d,panel=false){
  const n=normal(a,b,c)
  for(const v of d?[a,b,c,a,c,d]:[a,b,c]){
    out.push(...v,...n)
    if(panel)continue
    const [x,y,z]=v
    const [u,t]=Math.abs(n[2])>.7?[x,y]:Math.abs(n[0])>.7?[y,z]:[x,z]
    out.uv.push(u+.5,t+.5)
  }
  if(panel)out.uv.push(0,0,1,0,1,1,0,0,1,1,0,1)
}
function loft(out,rows,count=12,square=false,folds=0,warp){
  const rings=rows.map(([z,w,d=w,x=0,y=0],j)=>Array.from({length:count},(_,i)=>{
    const a=i*tau/count
    const pleat=1+folds*Math.cos(8*a+.22*j)*(1-j/rows.length)
    const [u,v]=square?[[1,-.8],[1,.8],[.8,1],[-.8,1],[-1,.8],[-1,-.8],[-.8,-1],[.8,-1]][i]:
      [Math.cos(a)*pleat,Math.sin(a)*pleat]
    return warp?warp(u,v,z,w,d,a):[x+w*u,y+d*v,z]
  }))
  // Tangents span both neighbouring rings. Duplicate the seam for UVs only.
  const normals=rings.map((ring,j)=>ring.map((v,i)=>{
    const back=ring[(i+count-1)%count],front=ring[(i+1)%count]
    const bottom=rings[Math.max(0,j-1)][i],top=rings[Math.min(j+1,rows.length-1)][i]
    return normal([0,0,0],front.map((x,k)=>x-back[k]),top.map((x,k)=>x-bottom[k]))
  }))
  function vertex(j,i){
    out.push(...rings[j][i%count],...normals[j][i%count])
    out.uv.push(i/count,(rows[j][0]-rows[0][0])/(rows.at(-1)[0]-rows[0][0]))
  }
  for(let j=1;j<rings.length;j++){
    const lo=rings[j-1],hi=rings[j]
    for(let i=0;i<count;i++){
      const k=(i+1)%count
      if(square)face(out,lo[i],lo[k],hi[k],hi[i])
      else{
        vertex(j-1,i);vertex(j-1,i+1);vertex(j,i+1)
        vertex(j-1,i);vertex(j,i+1);vertex(j,i)
      }
    }
  }
  for(let i=2;i<count;i++){
    face(out,rings[0][0],rings[0][i],rings[0][i-1])
    const top=rings.at(-1)
    face(out,top[0],top[i-1],top[i])
  }
}
function block(out,x,y,z,w,d,h,angle=0,top=1,panel=false){
  const c=Math.cos(angle),s=Math.sin(angle)
  const ring=t=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>{
    const depth=d*(t>0?top:1)
    return [x+(c*w*u-s*depth*v)/2,y+(s*w*u+c*depth*v)/2,z+t*h/2]
  })
  const a=ring(-1),b=ring(1)
  face(out,...b);face(out,...[...a].reverse())
  for(let i=0;i<4;i++)face(out,a[i],a[(i+1)%4],b[(i+1)%4],b[i],panel)
}
function wheel(out){
  const p=(i,r,z)=>[r*Math.cos(i*tau/40),r*Math.sin(i*tau/40),z]
  for(let i=0;i<40;i++){
    const j=i+1
    for(const z of [-.29,.29]){
      const q=[p(i,.45,z),p(i,.5,z),p(j,.5,z),p(j,.45,z)]
      face(out,...(z>0?q:q.reverse()))
    }
    for(const r of [.45,.5]){
      const q=[p(i,r,-.29),p(j,r,-.29),p(j,r,.29),p(i,r,.29)]
      face(out,...(r===.5?q:q.reverse()))
    }
    if(i%2===0)block(out,...p(i,.254,0),.412,.019,.24,i*tau/40)
  }
  loft(out,[[-.5,.072],[-.26,.093],[.26,.093],[.5,.072]],14)
}
function head(out){
  loft(out,[[-.5,.136,.19,.247],[-.45,.26,.32,.173],[-.34,.39,.435,.073],
    [-.205,.45,.463,.041],[-.075,.481,.49,.014],[.035,.428,.471],
    [.13,.472,.486],[.246,.457,.48,-.023],[.35,.421,.444,-.04],
    [.448,.292,.318,-.065],[.493,.118,.142,-.072]],24)
  loft(out,[[-.16,.042,.071,.476],[-.108,.092,.105,.496],[-.062,.099,.061,.488],
    [.055,.073,.052,.463],[.155,.035,.07,.444]],12)
  for(const s of [-1,1]){
    // Sloped brow, inset eye and cheek plane. Keep the ridge attached at the temples.
    loft(out,[[.058,.044,.085,.393,s*.17],[.094,.065,.149,.386,s*.183],[.132,.046,.115,.39,s*.164]],10)
    loft(out,[[-.019,.031,.068,.399,s*.169],[.008,.052,.104,.388,s*.178],
      [.047,.036,.075,.386,s*.169]],10)
    loft(out,[[-.147,.029,.026,.495,s*.073],[-.11,.059,.052,.48,s*.072],[-.077,.035,.025,.49,s*.066]],8)
    loft(out,[[-.21,.033,.026,0,s*.47],[-.125,.079,.06,-.018,s*.483],
      [.035,.117,.077,-.03,s*.476],[.133,.065,.043,-.055,s*.46]],10)
  }
  loft(out,[[-.311,.023,.076,.456],[-.273,.05,.109,.457],[-.254,.041,.124,.459],
    [-.228,.052,.113,.457],[-.207,.02,.08,.47]],12)
}
function garment(out,armored,low=false){
  if(low){
    loft(out,[[-.5,.46,.5],[.1,.34,.38],[.5,.46,.5]],6)
    return
  }
  loft(out,[[-.5,.5,.48],[-.29,.42,.42],[-.11,.35,.37],[.28,.47,.475],[.45,.38,.49],[.5,.31,.3]],24,false,armored?.031:.094)
  if(armored){
    for(const s of [-1,1])loft(out,[[.1,.38,.16,0,s*.455],[.39,.39,.152,0,s*.46],[.46,.26,.105,0,s*.398]],16)
    loft(out,[[-.16,.405,.437],[-.095,.39,.406]],20)
  }else{
    for(const s of [-1,1]){
      const a=[.36,s*.26,.476],b=[.482,-s*.04,.25]
      face(out,a,b,[b[0],b[1]+s*.1,b[2]],[a[0],a[1]+s*.1,a[2]])
    }
  }
}
// Overlapping rows follow the taper of the cuirass. One shared mesh per suit,
// with separate flared lames below the belt and a stepped shoulder silhouette.
function lamellar(out){
  for(const side of [-1,1]){
    for(const [z,r,n] of [[1.075,.158,5],[1.196,.179,5],[1.313,.173,4]]){
      for(let j=0;j<n;j++){
        const a=(side<0?Math.PI:0)+(j-(n-1)/2)*.43
        block(out,r*Math.cos(a),1.22*r*Math.sin(a),z,.044,.087,.114,a,.92,true)
      }
    }
    for(let j=0;j<2;j++){
      const start=out.uv.length
      loft(out,[[1.205+j*.091,.127,.103,0,side*.251],
        [1.227+j*.091,.133,.105,0,side*.25],
        [1.32+j*.091,.107,.081,0,side*.229]],10)
      for(let k=start;k<out.uv.length;k+=2)out.uv[k]*=8
    }
  }
  for(let j=0;j<12;j++){
    const a=j*tau/12,c=Math.cos(a),s=Math.sin(a)
    const p=(u,z,r)=>[r*c-u*s,1.18*r*s+u*c,z]
    const hem=.643+.026*Math.cos(a*4)
    face(out,p(-.05,hem,.196),p(.05,hem,.196),p(.04,.938,.148),p(-.04,.938,.148),true)
    for(let k=out.uv.length-11;k<out.uv.length;k+=2)out.uv[k]*=3
  }
}

const jacket=[[-.5,.39,.425],[-.47,.46,.48],[-.39,.495,.5],[-.12,.455,.44],
  [.15,.48,.478],[.29,.45,.5],[.39,.392,.469],[.47,.29,.32],[.5,.22,.21]]
// Cut narrow ribbons directly from the same elliptical rings as the jacket.
// The zipper and straps share its lean and breathing transform.
function trim(out,strap){
  for(const side of strap?[-1,1]:[0]){
    const strip=jacket.map(([z,w,d])=>{
      const x=side*(.64-.13*z)*w,half=strap?.039:.011
      const point=u=>[u,-d*Math.sqrt(1-(u/w)**2)-.009,z]
      return [point(x-half),point(x+half)]
    })
    for(let j=strap?3:1;j<strip.length;j++)
      face(out,strip[j-1][0],strip[j-1][1],strip[j][1],strip[j][0])
  }
}

export function meshKit(){
  const data={}
  function make(name,build){
    const out=[]
    out.uv=[]
    build(out)
    data[name]=new Float32Array(out)
    data[name].uv=new Float32Array(out.uv)
  }
  make('box',o=>block(o,0,0,0,1,1,1))
  make('bevelBox',o=>loft(o,[[-.5,.46],[-.44,.5],[.44,.5],[.5,.46]],8,true))
  make('cylinder',o=>loft(o,[[-.5,.5],[.5,.5]],18))
  make('capsule',o=>loft(o,[[-.5,.16],[-.45,.37],[-.34,.47],[.17,.5],[.38,.46],[.47,.33],[.5,.14]],12))
  // The face seam runs down the nape. A fuller jaw keeps the cheek paint visible in profile.
  make('portrait',o=>loft(o,[[-.5,.075,.12],[-.47,.25,.28],[-.39,.37,.399],
    [-.26,.46,.477],[-.13,.493,.5],[.04,.49,.493],[.19,.458,.47],[.34,.37,.38],
    [.45,.242,.25],[.5,.088,.09]],28,false,0,(u,v,z,w,d)=>[-u*w,-v*d,z]))
  // Sweep the hairline from fringe to nape without a helmet-like horizontal rim.
  make('locks',o=>loft(o,[[0,.43],[.06,.493],[.23,.513],[.47,.486],[.69,.423],
    [.86,.316],[.96,.18],[1,.048]],28,false,0,(u,v,t,w,d,a)=>{
    const edge=-.39+.63*Math.max(0,Math.min(1,(u+.23)*1.32))+.035*Math.sin(7*a+.7)
    const z=edge+(.55-edge)*t
    const radius=Math.sqrt(1-2.6*Math.min(z,0)**2)
    return [u*w*radius-.028,v*d*radius,z]
  }))
  make('pebble',o=>loft(o,[[-.5,.065],[-.45,.22],[-.32,.39],[-.16,.478],[0,.5],
    [.16,.478],[.32,.39],[.45,.22],[.5,.065]],14))
  make('jacket',o=>loft(o,jacket,20))
  make('zipper',o=>trim(o,false))
  make('straps',o=>trim(o,true))
  make('lamellar',lamellar)
  make('skirt',o=>loft(o,[[-.5,.462],[-.46,.5],[-.31,.49],[.31,.374],[.5,.328]],24,false,.038))
  make('trouser',o=>loft(o,[[-.5,.30],[-.47,.349],[-.39,.35],[-.13,.382],[.01,.43,.44,0,-.032],
    [.23,.484,.49],[.4,.519],[.5,.464]],12))
  // Short raised lace rows over the instep, aligned with the shoe's own yaw.
  make('laces',o=>{
    // Follow the trainer's tapered instep so the middle stays above the shoe.
    function point(y,z){
      const t=(z-.21)/.23
      const x=-.09-.08*t+(.38-.10*t)*Math.sqrt(1-(y/(.46-.025*t))**2)
      return [x+.009,y,z]
    }
    for(const z of [.185,.27,.355]){
      for(let j=-2;j<2;j++){
        const y=j*.112,v=y+.112
        face(o,point(y,z-.021),point(v,z-.021),point(v,z+.021),point(y,z+.021))
      }
    }
  })
  make('pocketStitch',o=>{
    for(let j=0;j<11;j++)block(o,0,-.385+j*.077,0,1,.045,1)
  })
  make('trainer',o=>loft(o,[[-.5,.39,.405],[-.4,.49,.498],[-.17,.496,.5],
    [.06,.47,.49,-.015],[.21,.38,.46,-.09],[.44,.28,.435,-.17],[.5,.197,.31,-.165]],16))
  make('softBox',o=>loft(o,[[-.5,.405],[-.478,.46],[-.40,.5],[.40,.5],[.478,.46],[.5,.405]],
    16,false,0,(u,v,z,w,d)=>[w*Math.sign(u)*Math.abs(u)**.38,d*Math.sign(v)*Math.abs(v)**.38,z]))
  make('foliage',o=>loft(o,[[-.5,.09],[-.4,.32],[-.19,.47],[.02,.5],[.24,.43],[.4,.29],[.5,.07]],16,false,.019))
  make('sleeve',o=>loft(o,[[-.5,.34],[-.41,.46],[-.34,.42],[-.23,.49],[.12,.51],[.4,.48],[.5,.31]],16,false,.046))
  make('coat',o=>loft(o,[[-.5,.45,.48],[-.43,.48,.49],[-.16,.426,.436],[.14,.48,.471],
    [.31,.457,.519],[.397,.372,.431],[.49,.269,.22]],24,false,.034))
  make('pack',o=>loft(o,[[-.5,.27,.32],[-.445,.45,.46],[-.28,.5,.5],[.23,.45,.48],
    [.394,.37,.413],[.49,.195,.287]],20))
  make('hair',o=>loft(o,[[-.5,.24,.41,-.24],[-.18,.35,.49,-.155],[.08,.483,.5],
    [.29,.448,.46],[.445,.31,.34,-.03],[.5,.143,.17,-.063]],24,false,.024))
  make('longCrown',o=>loft(o,[[-.5,.47,.45],[-.3,.49,.5],[.08,.38,.37,-.095],[.5,.34,.29,-.23]],16))
  make('capsuleLow',o=>loft(o,[[-.5,.34],[.12,.5],[.5,.36]],5))
  make('warriorHead',head)
  make('warriorHair',o=>loft(o,[[0,.51,.516],[.31,.487,.51],[.64,.41,.44],[.91,.278,.32],[1,.13,.15]],
    32,false,.032,(u,v,t,w,d,a)=>[u*w-.05,v*d,.51*t+(.245*u-.08)*(1-t)]))
  make('clayFist',o=>{
    loft(o,[[-.47,.19,.26],[-.38,.37,.43],[-.12,.44,.48],[.22,.41,.45],[.42,.22,.34]],10)
    for(let j=0;j<4;j++){
      const z=-.36+j*.211
      loft(o,[[z-.07,.085,.23,.317],[z,.144,.34,.342],[z+.087,.118,.291,.337]],8)
    }
    loft(o,[[.03,.073,.147,.34,-.184],[.21,.138,.178,.32,-.21],[.48,.127,.12,.006,-.24]],8)
  })
  make('collar',o=>loft(o,[[-.5,.416,.48],[-.23,.5,.49],[-.11,.5,.484],
    [.21,.428,.402],[.33,.437,.411],[.5,.396,.38]],20,false,0,
    (u,v,z,w,d)=>[u*w,v*d,z-.43*Math.max(0,u)**4]))
  make('puttee',o=>{
    const rings=[[-.5,.36],[-.44,.435]]
    for(let k=0;k<5;k++){
      const h=k*.157-.39,r=.45+k*.016
      rings.push([h,r-.035],[h+.032,r],[h+.141,r+.006])
    }
    loft(o,[...rings,[.43,.477],[.5,.35]],10)
  })
  make('clayBoot',o=>loft(o,[[-.5,.47,.44,.02],[-.43,.51,.5],[-.29,.505,.49],
    [-.19,.49,.48],[.076,.437,.454,-.036],[.24,.288,.419,-.14],[.5,.257,.394,-.156]],14))
  make('topknot',o=>loft(o,[[-.5,.27],[-.18,.5],[.17,.43,.46,0,.09],[.5,.27,.33,0,.15]],16))
  make('crown',o=>{
    loft(o,[[-.5,.48,.5],[-.25,.5,.45],[.09,.38,.39,-.1]],8,true)
    for(const s of [-1,1])loft(o,[[0,.34,.11,-.1,s*.21],[.32,.3,.09,-.19,s*.25],[.5,.19,.06,-.27,s*.32]],6)
  })
  make('torsoArmor',o=>{
    garment(o,true)
    for(let k=0;k<o.uv.length;k+=2){o.uv[k]*=14;o.uv[k+1]*=7}
  })
  make('tunicTorso',o=>garment(o,false))
  make('tunicLow',o=>garment(o,false,true))
  make('horseTrunk',o=>{
    loft(o,[[-.5,.23,.32,0,.06],[-.435,.439,.47,0,.03],[-.33,.505,.5,0,.024],[-.201,.433,.439],
      [.013,.49,.494,0,-.057],[.161,.491,.5,0,-.027],[.28,.45,.478,0,.046],
      [.386,.435,.48,0,.081],[.495,.261,.335,0,.07]],24)
    for(const side of [-1,1]){
      loft(o,[[-.47,.095,.195,.249*side,-.06],[-.365,.21,.44,.296*side,-.13],
        [-.299,.219,.44,.303*side,-.156],[-.217,.11,.22,.3*side,-.13]],16)
      loft(o,[[.164,.066,.144,.336*side,.147],[.27,.166,.41,.322*side,.011],
        [.351,.165,.456,.329*side,-.098],[.421,.09,.244,.292*side,-.16]],16)
    }
  })
  make('horseHeadNeck',o=>{
    loft(o,[[-.5,.32,.46,-.19],[-.32,.32,.43,-.149],[-.12,.252,.378,-.072],[.07,.202,.319,-.019],
      [.231,.181,.297,.003],[.373,.176,.273,.051],[.432,.139,.204,.11]],22)
    loft(o,[[-.09,.08,.159,.414],[-.038,.128,.237,.413],[.048,.146,.21,.38],
      [.168,.15,.255,.285],[.268,.197,.314,.23],[.38,.161,.28,.175],[.44,.13,.207,.128]],20)
    for(const s of [-1,1]){
      loft(o,[[.361,.063,.072,.099,s*.16],[.436,.054,.065,.097,s*.196],
        [.514,.043,.044,.105,s*.23],[.579,.009,.008,.131,s*.238]],12)
      loft(o,[[.221,.061,.045,.224,s*.276],[.284,.084,.067,.234,s*.292],[.323,.067,.039,.217,s*.267]],12)
      loft(o,[[-.045,.041,.031,.476,s*.178],[.006,.049,.061,.467,s*.181],[.041,.029,.027,.46,s*.17]],10)
    }
  })
  make('mane',o=>{
    const rows=[]
    for(let i=0;i<=22;i++){
      const t=i/22
      rows.push([t-.5,.073+(i%2)*.012,.054+.029*Math.sin(Math.PI*t),-.466+.48*t-.067*Math.sin(Math.PI*t)])
    }
    loft(o,rows,10)
  })
  make('spokedWheel',wheel)
  make('slopedRamp',o=>{
    // Eroded shoulders and a broken crest. The end sections match adjoining bays.
    const edge=[[-.5,-.5],[.5,-.5],[.46,-.36],[.418,-.09],[.389,.15],[.355,.353],
      [.33,.437],[.284,.476],[.18,.493],[-.153,.496],[-.282,.474],[-.337,.422],
      [-.356,.31],[-.4,.082],[-.439,-.162],[-.463,-.325]]
    let prev
    for(let j=0;j<=10;j++){
      const ring=edge.map(([y,z],i)=>{
        const f=j===0||j===10||z===-.5?0:1
        return [j/10-.5,y+f*.021*Math.sin(i*7+j*4.23),
          z-f*(.009+.012*Math.sin(i*3.53+j*2.7)+.016*Math.cos(j*.92+i*.6))]
      })
      if(prev)for(let i=0;i<ring.length;i++){
        const k=(i+1)%ring.length
        face(o,prev[i],prev[k],ring[k],ring[i])
      }
      if(j===0||j===10)for(let i=0;i<ring.length;i++){
        const k=(i+1)%ring.length
        face(o,[j/10-.5,0,0],ring[j?i:k],ring[j?k:i])
      }
      prev=ring
    }
  })
  make('shard',o=>{
    const p=(i,s)=>[(i-2)/4,s*(i===0?.23:.46)+.04*Math.sin(4*i),.09*(i-2)**2+.08*s]
    // A recessed fracture follows the curvature on both sides of the shard.
    const rows=[0,1,1.92,2,2.08,3,4].map(i=>[-1,1].map(side=>{
      const point=p(Math.abs(i-2)<.1?i+.28*side:i,side)
      if(i===2)point[2]-=.072
      return point
    }))
    for(let i=1;i<rows.length;i++){
      const [a,d]=rows[i-1],[b,c]=rows[i]
      face(o,a,b,c,d)
      face(o,a,d,c,b)
    }
  })
  make('phoneHand',o=>loft(o,[[-.5,.41],[-.44,.5],[.44,.5],[.5,.41]],8,true))
  make('quad',o=>face(o,[-.5,-.5,0],[.5,-.5,0],[.5,.5,0],[-.5,.5,0]))
  return data
}
